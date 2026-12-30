/**
 * Unit tests for `leaf-dev bench`: growth fitting, report formatting, traffic
 * attribution, page generation helpers, CPU/trace profiling, OS thread clock,
 * input error context, server report formatting, CLI plan resolution, and CI `jq`
 * schema compatibility read directly from `.github/workflows/ci.yaml`.
 */
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { BunServices } from "@effect/platform-bun";
import { Effect, Exit } from "effect";
import { describe, expect, it } from "vitest";
import { TRACE_FILE_ENV } from "../../../server/serving/tracer.ts";
import { armEnvironment } from "../lib/arms.ts";
import { makeNameResolver } from "../lib/bench-server.ts";
import { REPO_ROOT } from "../lib/repo.ts";
import { useTempDirs } from "../test-helpers.ts";
import { mainThread } from "../lib/visits.ts";
import { mainThreadMs } from "./_bench/clock.ts";
import {
  AXES,
  COLLECTIONS,
  collectionSources,
  documentText,
  WORD,
} from "./_bench/pages.ts";
import { runBenchInput } from "./_bench/passes.ts";
import {
  attribute,
  dominantPaths,
  formatGeckoProfile,
  formatMarks,
  formatProfile,
  functionName,
  GECKO_MEASURE_PREFIX,
  type GeckoProfile,
  owners,
  parseProfile,
  profileFunctions,
  type RawCpuProfile,
  readGeckoProfile,
} from "./_bench/profile.ts";
import {
  COUNT_FLOORS,
  createRecord,
  exponent,
  formatReport,
  held,
  interleaved,
  limit,
  lowestRuns,
} from "./_bench/report.ts";
import {
  benchServer,
  formatServerPage,
  overBudget,
  REFERENCE,
  SERVER_AXES,
  type ServerRow,
} from "./_bench/server.ts";
import { createTraffic, type Traffic, type TrafficWindow } from "./_bench/traffic.ts";
import { parseSizes, resolveBenchPlan, serializePageResults } from "./bench.ts";

const makeTemp = useTempDirs("leaf-bench-test-");

const sent = (
  traffic: Traffic,
  requestId: string,
  url: string,
  wallTime: number,
  options?: { readonly body?: string; readonly bytes?: number },
): void => {
  traffic.started({
    requestId,
    wallTime,
    timestamp: wallTime,
    request: {
      url,
      ...(options?.body !== undefined ? { postData: options.body } : {}),
    },
    initiator: {
      type: "script",
      stack: {
        callFrames: [
          {
            functionName: "",
            url: "http://127.0.0.1:1/runtime/transport/http.js",
            lineNumber: 22,
            columnNumber: 4,
          },
        ],
      },
    },
  });
  if (options?.bytes !== undefined) {
    traffic.ended({
      requestId,
      timestamp: wallTime + 0.01,
      encodedDataLength: options.bytes,
    });
  }
};

describe("bench report", () => {
  it("shows a raise in a span's own count under a shared steeper function", () => {
    const blocks = {
      base: [22.0e6, 29.7e6, 42.6e6],
      head: [47.4e6, 79.9e6, 145.5e6],
    } as const;
    const sizes = [32, 64, 128] as const;
    const runs = [65, 126, 1473] as const;
    const records = (["base", "head"] as const).flatMap((arm) =>
      sizes.map((n, i) => {
        const rec = createRecord("seated", n, arm, 0, "chromium");
        rec.readings = { "load blocks": blocks[arm][i]!, "load styles": n * 10 };
        rec.functions = { load: { indexIn: runs[i]! } };
        return rec;
      }),
    );
    const lines = formatReport(records).join("\n").split("\n");
    expect(lines).toEqual([
      "seated (chromium), lowest of 1 rounds",
      "                 32 base     32 head     64 base     64 head" +
        "    128 base    128 head  base growth               head growth",
      "load blocks   22000000.0  47400000.0  29700000.0  79900000.0" +
        "  42600000.0 145500000.0  n^0.48, n^2.25 (> n^1.5)" +
        "  n^0.81, n^2.25 (> n^1.5)",
      "load styles        320.0       320.0       640.0       640.0" +
        "      1280.0      1280.0  n^1.00                    n^1.00",
      "  a cell with two values holds the reading's own growth, then its steepest" +
        " function's",
      "  base load: functions whose hottest block grows faster than n^1.5," +
        " runs by size",
      "         65      126     1473  n^2.25 (> n^1.5)  indexIn",
      "  head load: functions whose hottest block grows faster than n^1.5," +
        " runs by size",
      "         65      126     1473  n^2.25 (> n^1.5)  indexIn",
      "",
    ]);
  });

  it("fits growth exponents accurately and bounds jagged script counts", () => {
    expect(exponent([32, 64, 128, 256], [320, 640, 1280, 2560], 16)).toBeCloseTo(1, 6);
    expect(
      exponent(
        [32, 64, 128, 256],
        [100 + 32 ** 2, 100 + 64 ** 2, 100 + 128 ** 2, 100 + 256 ** 2],
        16,
      ),
    ).toBeCloseTo(2, 6);
    expect(exponent([32, 64], [320, 640], 16)).toBeNull();
    expect(exponent([32, 64, 128], [100, 110, 120], 16)).toBeNull();
    // Jagged linear script counts that took an extra pass at 32 and 256:
    const raw = exponent([32, 64, 128, 256], [531, 787, 1555, 4115], 24);
    const damped = exponent([32, 64, 128, 256], [531, 787, 1555, 4115], 24, true);
    expect(raw!).toBeGreaterThan(1.5);
    expect(damped!).toBeLessThan(1.1);
  });

  it("classifies held readings, interleaves rounds, and takes lowest function runs", () => {
    const withPost = new Set(["click blocks", "click event KB", "scroll blocks"]);
    expect(held("load passes", withPost)).toBe(true);
    expect(held("scroll blocks", withPost)).toBe(true);
    expect(limit("scroll blocks", withPost)).toBe(0.5);
    expect(held("click blocks", withPost)).toBe(false);
    expect(limit("click blocks", withPost)).toBe(1.5);
    expect(held("click KB", withPost)).toBe(true);
    expect(held("revision blocks", withPost)).toBe(false);
    expect(held("reply blocks", withPost)).toBe(false);

    expect(interleaved(2, ["a", "b", "c"])).toEqual([
      [0, "a"],
      [0, "b"],
      [0, "c"],
      [1, "c"],
      [1, "b"],
      [1, "a"],
    ]);

    const r0 = createRecord("asks", 32, "head", 0, "chromium");
    r0.functions = { load: { f: 100, g: 50 } };
    const r1 = createRecord("asks", 32, "head", 1, "chromium");
    r1.functions = { load: { f: 80 } };
    expect(lowestRuns([r0, r1])).toEqual({ load: { f: 80, g: 0 } });
  });

  it("reports unfitted sizes, missing inputs, budget overruns, and paint summaries", () => {
    const rec = createRecord("asks", 64, "head", 0, "chromium");
    rec.readings = {
      elements: 512,
      "load blocks": 50_000,
      "click shown": 140,
    };
    rec.missing = ["move"];
    rec.alone = { seconds: 2, requests: 0.5, bytes: 1500, starters: {} };
    rec.windows = [
      {
        input: "click",
        start: 0,
        opened: 0,
        closed: 100,
        shown: 140,
        owners: { "app.js click": [40, 12] },
        render: 8,
        install: "reload",
        sends: 1,
        asked: 1,
      },
    ];
    const text = formatReport([rec]).join("\n");
    expect(text).toContain("no growth column: growth is fitted over 3 sizes or more");
    expect(text).toContain("missing, with nothing on the page they need: move");
    expect(text).toContain(
      "head shows the server's reading in over 100 ms at 64: click 140",
    );
    expect(text).toContain("click reloaded the page in 1 of 1 windows");
    expect(text).toContain("64 head: 0.5 requests, 1.5 KB");
    expect(text).toContain("app.js click");
  });
});

describe("bench traffic", () => {
  it("counts an input's post through the shared transport as caused", () => {
    const page = "http://127.0.0.1:1/page/";
    const traffic = createTraffic();
    traffic.aloneSpans.push([0, 1000]);
    sent(traffic, "alone", `${page}api/reader`, 0.5);
    sent(traffic, "report", `${page}api/reader`, 1.5);
    sent(traffic, "post", `${page}api/event`, 1.6, {
      body: '{"attempt": "a"}',
      bytes: 250,
    });
    sent(traffic, "sample", `${page}api/samples/s1/`, 1.7, { bytes: 500 });
    const win: TrafficWindow = { opened: 1000, closed: 2000 };

    traffic.split([win]);

    const caused = win.entries!.filter((e) => !e.own).map((e) => e.url);
    expect(caused).toEqual([`${page}api/event`, `${page}api/samples/s1/`]);
    expect(win.own_requests).toBe(1);
    expect(win.requests).toBe(2);
    expect(win.bytes).toBe(750);
    expect(traffic.answered("a")).toBeCloseTo(1610, 6);
  });
});

describe("bench pages & input diagnostics", () => {
  it("numbers multi-version collection headings and rewrites documentText line 1", () => {
    for (const axis of [...AXES, ...SERVER_AXES]) {
      expect(COLLECTIONS[axis]).toBeDefined();
    }
    const revSources = collectionSources(COLLECTIONS["revisions"]!, 3);
    expect(revSources).toHaveLength(3);
    expect(revSources[0]).toContain(", version 1</h1>");
    expect(revSources[2]).toContain(", version 3</h1>");

    const first = "# custom header";
    const changed = documentText(0, first);
    expect(changed.startsWith(`${first}\n`)).toBe(true);
    expect(changed).toContain(WORD);
  });

  it("tags failing inputs with page, arm, size, pass, and input name", async () => {
    await expect(
      runBenchInput(
        { page: "drafts", size: 64, arm: "head" },
        "cpu",
        "edit",
        async () => {
          throw new Error("locator timed out");
        },
      ),
    ).rejects.toThrow("drafts (head, size 64) cpu input edit: locator timed out");
  });
});

describe("bench profile & clock", () => {
  it("parses V8 CPU profiles, attributes Chrome traces, and reads OS thread CPU", () => {
    expect(functionName("render", "http://127.0.0.1:8080/runtime/app.js?v=1", 42)).toBe(
      "render app.js:42",
    );
    expect(functionName("", "", 0)).toBe("(anon) :0");

    const rawProfile: RawCpuProfile = {
      startTime: 1_000_000,
      nodes: [
        {
          id: 1,
          callFrame: { functionName: "(root)", url: "", lineNumber: -1 },
          children: [2],
        },
        {
          id: 2,
          callFrame: {
            functionName: "outer",
            url: "http://host/runtime/a.js",
            lineNumber: 9,
          },
          children: [3],
        },
        {
          id: 3,
          callFrame: {
            functionName: "outer",
            url: "http://host/runtime/a.js",
            lineNumber: 9,
          },
        },
      ],
      samples: [3, 3, 2],
      timeDeltas: [0, 500, 1500],
    };
    const samples = parseProfile(rawProfile);
    expect(dominantPaths(samples, 1_000_000, 1_003_000)).toEqual([
      "outer a.js:10 > outer a.js:10",
      "outer a.js:10",
    ]);
    const { own, inclusive } = profileFunctions(samples, 1_000_000, 1_003_000);
    // Recursive frames are counted once per sample for inclusive time.
    expect(own.get("outer a.js:10")).toBe(2000);
    expect(inclusive.get("outer a.js:10")).toBe(2000);

    const trace = [
      {
        pid: 1,
        tid: 1,
        ts: 999_000,
        ph: "M",
        name: "thread_name",
        args: { name: "CrRendererMain" },
      },
      { pid: 1, tid: 1, ts: 1_000_000, dur: 5000, ph: "X", name: "RunTask" },
      { pid: 1, tid: 1, ts: 1_000_100, dur: 2000, ph: "X", name: "FunctionCall" },
      {
        pid: 1,
        tid: 1,
        ts: 1_000_200,
        dur: 1000,
        ph: "X",
        name: "UpdateLayoutTree",
        args: {
          elementCount: 42,
          beginData: { stackTrace: [{ functionName: "f", lineNumber: 7 }] },
        },
      },
      {
        pid: 1,
        tid: 1,
        ts: 1_001_500,
        ph: "I",
        name: "custom-mark",
        cat: "blink.user_timing",
      },
      {
        pid: 1,
        tid: 1,
        ts: 1_004_000,
        ph: "I",
        name: "lf-bench:painted",
        cat: "blink.user_timing",
      },
    ];
    const attributed = attribute({ trace, samples }, 1000, [
      { name: "painted", at: 1004 },
    ]);
    expect(attributed.window).toBe(4000);
    expect(attributed.forced.get("style")).toBe(1000);
    expect(attributed.userTiming.get("custom-mark")).toBe(1);
    expect(formatProfile([attributed]).join("\n")).toContain(
      "forced style recalculations",
    );
    expect(formatMarks({ head: [attributed] }).join("\n")).toContain(
      "custom-mark: head 1",
    );

    const mt = mainThread(
      [
        {
          start: 100,
          end: 200,
          render: 20,
          blocking: 50,
          scripts: [{ owner: "app.js click", start: 100, ms: 80, forced: 16 }],
        },
      ],
      120,
      190,
    );
    expect(mt.render).toBe(10);
    expect(mt.owners["app.js click"]).toEqual([60, 12]);
    expect(owners([mt])[0]).toContain("app.js click");

    // Current process main thread has spent non-negative CPU time (> 0 on darwin/linux).
    expect(mainThreadMs(process.pid)).toBeGreaterThan(0);
  });

  it("splits Gecko shutdown profile input windows by owner and CPU delta unit", () => {
    const makeProfile = (
      unit: string,
      scale: number,
      markers: ReadonlyArray<readonly [number, number, object]>,
    ): GeckoProfile => ({
      meta: { sampleUnits: { threadCPUDelta: unit } },
      processes: [
        {
          meta: {
            categories: [
              { name: "Idle" },
              { name: "Layout" },
              { name: "GC / CC" },
              { name: "Graphics" },
            ],
          },
          threads: [
            {
              name: "GeckoMain",
              processType: "tab",
              stringTable: [
                "RefreshDriver tick",
                "collect (http://127.0.0.1:1/abc/revisions/def/runtime/readings/passages.js:10:2)[9]",
                "Element.matches",
                "Element.getBoundingClientRect",
                "gc",
              ],
              markers: {
                schema: { startTime: 0, endTime: 1, data: 2 },
                data: markers,
              },
              frameTable: {
                schema: { location: 0, category: 1 },
                data: [
                  [0, 0],
                  [1, 1],
                  [2, 1],
                  [3, 1],
                  [4, 2],
                ],
              },
              stackTable: {
                schema: { prefix: 0, frame: 1 },
                data: [
                  [null, 1],
                  [0, 2],
                  [null, 3],
                  [null, 4],
                ],
              },
              samples: {
                schema: { stack: 0, time: 1, threadCPUDelta: 2 },
                data: [
                  // Element.matches inside passages.js (Layout category) credits passages.js.
                  [1, 1020, 5 * scale],
                  // Geometry read credits Geometry reads even inside script.
                  [2, 1060, 3 * scale],
                  // GC / CC credits GC / CC rather than JS.
                  [3, 1120, 2 * scale],
                  // Second window of the same input merges cleanly.
                  [1, 2020, 5 * scale],
                  // Outside any measure window: ignored.
                  [1, 5000, 99 * scale],
                ],
              },
            },
          ],
        },
      ],
    });

    const label = (samples: number) =>
      `${GECKO_MEASURE_PREFIX}${JSON.stringify({
        page: "document",
        arm: "head",
        size: 16,
        input: "walk",
        samples,
      })}`;
    const markers = [
      [1000, 1200, { type: "UserTiming", entryType: "measure", name: label(2) }],
      [2000, 2100, { type: "UserTiming", entryType: "measure", name: label(3) }],
    ] as const;

    for (const [unit, scale] of [
      ["µs", 1000],
      ["ns", 1_000_000],
    ] as const) {
      const windows = readGeckoProfile(makeProfile(unit, scale, markers));
      expect(windows).toHaveLength(1);
      expect(windows[0]).toEqual({
        page: "document",
        arm: "head",
        size: 16,
        input: "walk",
        steps: 5,
        owners: [
          ["passages.js", 2],
          ["Geometry reads, style and layout", 0.6],
          ["GC / CC", 0.4],
        ],
        top: [["collect (runtime/readings/passages.js:10:2)", 2]],
      });
      expect(formatGeckoProfile(windows).join("\n")).toContain(
        "document (head, size 16) walk (5 steps):",
      );
    }

    expect(() => readGeckoProfile(makeProfile("cycles", 1, markers))).toThrow(
      'unexpected Firefox threadCPUDelta unit: "cycles"',
    );
  });
});

describe("bench server formatting & CLI resolution", () => {
  it("flags server click paths over budget and formats server page tables", () => {
    const under: ServerRow = { n: REFERENCE, events: 512, append: 40, state: 50 };
    const over: ServerRow = { n: REFERENCE, events: 512, append: 60, state: 55 };
    expect(overBudget([under])).toBeNull();
    expect(overBudget([over])).toBe("append + state take 115 ms at 512, over 100 ms");

    const rows: Array<ServerRow> = [
      {
        n: 128,
        events: 128,
        append: 5,
        state: 10,
        "append blocks": 2000,
        "state blocks": 4000,
      },
      {
        n: 256,
        events: 256,
        append: 6,
        state: 20,
        "append blocks": 2500,
        "state blocks": 8000,
      },
      {
        n: 512,
        events: 512,
        append: 60,
        state: 55,
        "append blocks": 3000,
        "state blocks": 16000,
      },
    ];
    const lines = formatServerPage("widgets", rows, [{}, {}, {}]);
    const text = lines.join("\n");
    expect(text).toContain("widgets");
    expect(text).toContain("state blocks");
    expect(text).toContain("n^1.00");
    expect(text).toContain("click: append + state take 115 ms at 512, over 100 ms");
  });

  it("validates CLI flags and resolves default read modes", () => {
    expect(Effect.runSync(parseSizes("16,32,64"))).toEqual([16, 32, 64]);
    expect(Exit.isFailure(Effect.runSyncExit(parseSizes("0,32")))).toBe(true);
    expect(Exit.isFailure(Effect.runSyncExit(parseSizes("abc")))).toBe(true);

    const defaultHead = Effect.runSync(
      resolveBenchPlan({
        reads: [],
        chosenInputs: [],
        engine: "chromium",
        base: undefined,
        profile: false,
        namedPages: [],
        rounds: undefined,
      }),
    );
    expect([...defaultHead.reads]).toEqual(["count", "cpu", "paint"]);

    const withBase = Effect.runSync(
      resolveBenchPlan({
        reads: [],
        chosenInputs: [],
        engine: "chromium",
        base: "",
        profile: false,
        namedPages: [],
        rounds: undefined,
      }),
    );
    expect([...withBase.reads]).toEqual(["count"]);

    const firefox = Effect.runSync(
      resolveBenchPlan({
        reads: [],
        chosenInputs: ["click", "hover", "scroll"],
        engine: "firefox",
        base: undefined,
        profile: false,
        namedPages: [],
        rounds: 2,
      }),
    );
    expect([...firefox.reads]).toEqual(["cpu"]);
    // Filtered inputs preserve INPUTS' canonical pass order (`scroll` before `hover`).
    expect(firefox.inputs).toEqual(["click", "scroll", "hover"]);

    // Non-painting input drops default paint read silently, but explicit --read paint fails.
    const nonPaint = Effect.runSync(
      resolveBenchPlan({
        reads: [],
        chosenInputs: ["scroll"],
        engine: "chromium",
        base: undefined,
        profile: false,
        namedPages: [],
        rounds: 1,
      }),
    );
    expect(nonPaint.reads.has("paint")).toBe(false);
    expect(
      Exit.isFailure(
        Effect.runSyncExit(
          resolveBenchPlan({
            reads: ["paint"],
            chosenInputs: ["scroll"],
            engine: "chromium",
            base: undefined,
            profile: false,
            namedPages: [],
            rounds: 1,
          }),
        ),
      ),
    ).toBe(true);

    // Firefox allows --profile for Gecko shutdown attribution, and rejects Chromium-only reads.
    expect(
      Effect.runSync(
        resolveBenchPlan({
          reads: [],
          chosenInputs: [],
          engine: "firefox",
          base: undefined,
          profile: true,
          namedPages: [],
          rounds: 1,
        }),
      ).reads,
    ).toEqual(new Set(["cpu"]));
    expect(
      Exit.isFailure(
        Effect.runSyncExit(
          resolveBenchPlan({
            reads: ["count"],
            chosenInputs: [],
            engine: "firefox",
            base: undefined,
            profile: false,
            namedPages: [],
            rounds: 1,
          }),
        ),
      ),
    ).toBe(true);
    expect(
      Exit.isFailure(
        Effect.runSyncExit(
          resolveBenchPlan({
            reads: ["server"],
            chosenInputs: [],
            engine: "chromium",
            base: "",
            profile: false,
            namedPages: [],
            rounds: 1,
          }),
        ),
      ),
    ).toBe(true);
    expect(
      Exit.isFailure(
        Effect.runSyncExit(
          resolveBenchPlan({
            reads: ["server"],
            chosenInputs: [],
            engine: "chromium",
            base: undefined,
            profile: false,
            namedPages: ["review-a-plan"],
            rounds: 1,
          }),
        ),
      ),
    ).toBe(true);
  });

  it("emits results.json .lowest[] matching ci.yaml's jq query", () => {
    const ciYaml = readFileSync(
      path.join(REPO_ROOT, ".github", "workflows", "ci.yaml"),
      "utf8",
    );
    const match = /jq -s '([\s\S]*?)'\s*\\\s*\.tmp\/bench\/run-\*\/results\.json/.exec(
      ciYaml,
    );
    expect(match).not.toBeNull();
    const jqFilter = match![1]!;

    const chromeRec = createRecord("asks", 64, "head", 0, "chromium");
    chromeRec.readings = {
      "load cpu": 123.456,
      "click cpu": 12.345,
      "click shown": 45.678,
      "load blocks": 9000,
    };
    const ffRec = createRecord("asks", 64, "head", 0, "firefox");
    ffRec.readings = { "load cpu": 200.123, "scroll cpu": 5.555 };

    const dir = makeTemp();
    writeFileSync(
      path.join(dir, "r1.json"),
      JSON.stringify(serializePageResults("asks", "chromium", [chromeRec]), null, 1),
      "utf8",
    );
    writeFileSync(
      path.join(dir, "r2.json"),
      JSON.stringify(serializePageResults("asks", "firefox", [ffRec]), null, 1),
      "utf8",
    );

    const proc = Bun.spawnSync([
      "jq",
      "-s",
      jqFilter,
      path.join(dir, "r1.json"),
      path.join(dir, "r2.json"),
    ]);
    expect(proc.exitCode).toBe(0);
    const charted = JSON.parse(proc.stdout.toString()) as Array<{
      readonly name: string;
      readonly unit: string;
      readonly value: number;
    }>;
    expect(charted).toEqual([
      { name: "asks: load cpu", unit: "ms", value: 123.46 },
      { name: "asks: click cpu", unit: "ms", value: 12.35 },
      { name: "asks: click shown", unit: "ms", value: 45.68 },
      { name: "asks in Firefox: load cpu", unit: "ms", value: 200.12 },
      { name: "asks in Firefox: scroll cpu", unit: "ms", value: 5.56 },
    ]);
    expect(COUNT_FLOORS["blocks"]).toBe(1000);
  });

  it("resolves real coverage functions for $-prefixed names, hoisted classes, nested-paren defaults, and inner functions", () => {
    const dir = realpathSync(makeTemp());
    const filePath = path.join(dir, "sample.ts");
    const source = [
      "// const $foo = 1;",
      'const decoy = "function withDefaults() {}";',
      "const makeDefault = () => 1;",
      'export const $foo = (x: number = makeDefault(), y = "pad".repeat(40)) => {',
      "  const inner = () => x + y.length;",
      "  return inner();",
      "};",
      "export function withDefaults(a: number = makeDefault(), b = (1 + 2)) {",
      "  return a + b;",
      "}",
      "export class Box {",
      "  async compute(x = makeDefault()) {",
      "    return x + decoy.length;",
      "  }",
      "}",
      "",
    ].join("\n");
    writeFileSync(filePath, source, "utf8");

    const fileUrl = pathToFileURL(filePath).href;
    const captureScript = [
      'import inspector from "node:inspector";',
      "const session = new inspector.Session();",
      "session.connect();",
      "const post = (m, p) => new Promise((res, rej) => session.post(m, p, (e, r) => (e ? rej(e) : res(r))));",
      'await post("Profiler.enable");',
      'await post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });',
      `const mod = await import(${JSON.stringify(fileUrl)});`,
      'await post("Profiler.takePreciseCoverage");',
      "for (let i = 0; i < 11; i++) mod.$foo(1);",
      "for (let i = 0; i < 13; i++) mod.withDefaults(1);",
      "const box = new mod.Box();",
      "for (let i = 0; i < 17; i++) await box.compute(1);",
      "for (let i = 0; i < 19; i++) mod.withDefaults();",
      'const { result } = await post("Profiler.takePreciseCoverage");',
      `const script = result.find((entry) => entry.url === ${JSON.stringify(fileUrl)});`,
      "process.stdout.write(JSON.stringify(script));",
      'await post("Profiler.stopPreciseCoverage");',
      "session.disconnect();",
    ].join("\n");

    const proc = Bun.spawnSync([process.execPath, "-e", captureScript]);
    expect(proc.exitCode, proc.stderr.toString()).toBe(0);
    const script = JSON.parse(proc.stdout.toString()) as {
      readonly url: string;
      readonly functions: ReadonlyArray<{
        readonly ranges: ReadonlyArray<{
          readonly startOffset: number;
          readonly endOffset: number;
          readonly count: number;
        }>;
      }>;
    };

    const resolve = makeNameResolver();
    const labels = resolve(script.url, script.functions);
    const countsByLabel = new Map<string, number>();
    for (const fn of script.functions) {
      const first = fn.ranges[0];
      if (first === undefined) continue;
      const label = labels.get(first.startOffset);
      if (label !== undefined && first.count > 1) countsByLabel.set(label, first.count);
    }

    expect(countsByLabel.get("$foo sample.ts:4")).toBe(11);
    expect(countsByLabel.get("inner sample.ts:5")).toBe(11);
    expect(countsByLabel.get("withDefaults sample.ts:8")).toBe(32);
    expect(countsByLabel.get("compute sample.ts:12")).toBe(17);
    expect(countsByLabel.get("makeDefault sample.ts:3")).toBe(19);
  });

  it("writes server Effect spans when benchServer receives a traceDir and scrubs ambient LEAF_TRACE_FILE otherwise", async () => {
    const dir = makeTemp();
    const tracedDir = path.join(dir, "traced");

    await Effect.runPromise(
      benchServer(["widgets"], [8], 1, tracedDir).pipe(
        Effect.provide(BunServices.layer),
      ),
    );
    const traceFile = path.join(tracedDir, "widgets-server.trace.json");
    expect(existsSync(traceFile)).toBe(true);
    const trace = JSON.parse(readFileSync(traceFile, "utf8")) as {
      readonly traceEvents: ReadonlyArray<{
        readonly name: string;
        readonly args: { readonly parentSpanId?: string };
      }>;
    };
    expect(trace.traceEvents.length).toBeGreaterThan(0);
    expect(trace.traceEvents.some((e) => e.name === "Presence.presence")).toBe(true);
    expect(trace.traceEvents.some((e) => e.args.parentSpanId !== undefined)).toBe(true);

    // Passing `undefined` to `armEnvironment` clears any ambient `LEAF_TRACE_FILE`.
    const scrubbed = armEnvironment(
      { [TRACE_FILE_ENV]: undefined },
      { base: { PATH: "/usr/bin", [TRACE_FILE_ENV]: "/tmp/ambient-trace.json" } },
    );
    expect(scrubbed[TRACE_FILE_ENV]).toBeUndefined();
  });
});
