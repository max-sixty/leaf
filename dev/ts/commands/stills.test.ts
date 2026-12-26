/** Stills report failed catalogue states and compare the captures that complete. */
import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { Cause, Effect, Exit } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { type Arm, DevToolError } from "../lib/arms.ts";
import {
  chosenWindow,
  formatTraceback,
  said,
  WINDOWS,
  type Window,
} from "../lib/browser.ts";
import type { RegionRect, StateInfo, StillsWorkerVisit } from "../lib/py-states.ts";
import { REPO_ROOT } from "../lib/repo.ts";
import {
  type CompareResult,
  geometryAdded,
  geometrySaid,
  runStills,
  type StillsDeps,
  STYLED,
} from "./stills.ts";

const execFileAsync = promisify(execFile);

const makeState = (
  name: string,
  opts?: Partial<Pick<StateInfo, "hasDrive" | "window" | "region" | "upgraded">>,
): StateInfo => ({
  name,
  source: "fixture",
  hasDrive: opts?.hasDrive ?? false,
  window: opts?.window ?? WINDOWS["macbook"]!,
  region: opts?.region ?? null,
  upgraded: opts?.upgraded ?? true,
});

const tempDirs: Array<string> = [];
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

const blankStyle = (color: string) => [
  color,
  ...Array<string>(STYLED.length - 1).fill(""),
];

const createHarness = () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "leaf-stills-test-"));
  tempDirs.push(root);
  const out = path.join(root, "stills");
  mkdirSync(out, { recursive: true });
  const arms: Record<string, Arm> = {
    base: { directory: path.join(root, "base"), commit: "b".repeat(40) },
    head: { directory: path.join(root, "head"), commit: "a".repeat(40) },
  };
  const h = {
    root,
    out,
    arms,
    visited: [] as Array<[string, string]>,
    windows: [] as Array<Window>,
    compared: [] as Array<string>,
    cropped: [] as Array<string>,
    lines: [] as Array<string>,
    compareFn: (_name: string): Effect.Effect<CompareResult, unknown> =>
      Effect.succeed({ changed: 1, regions: [] }),
    cropFn: (
      _name: string,
      folder: string,
      _r: ReadonlyArray<RegionRect>,
      _f: ReadonlyArray<RegionRect> | null,
    ): Effect.Effect<void, unknown> =>
      Effect.sync(() => {
        for (const f of ["base-crop.png", "head-crop.png", "diff.png"])
          writeFileSync(path.join(folder, f), "png");
      }),
    driveFn: (_state: StateInfo, _arm: string): Effect.Effect<void, unknown> =>
      Effect.void,
    makeDeps(states: ReadonlyArray<StateInfo>): StillsDeps {
      return {
        states,
        out: h.out,
        arms: h.arms,
        resolveSource: (name) => Effect.succeed(path.join(h.root, name)),
        writeLine: (line) =>
          Effect.sync(() => {
            h.lines.push(line);
          }),
        compare: (name) => {
          h.compared.push(name);
          return h.compareFn(name);
        },
        crop: (name, folder, regions, framing) => {
          h.cropped.push(path.basename(folder));
          return h.cropFn(name, folder, regions, framing);
        },
        visitState: ({ state, folder, window }) =>
          Effect.gen(function* () {
            const outArms: Record<string, StillsWorkerVisit> = {};
            for (const arm of ["base", "head"] as const) {
              h.windows.push(window);
              const exit = yield* Effect.exit(h.driveFn(state, arm));
              if (Exit.isFailure(exit)) {
                if (Cause.hasInterruptsOnly(exit.cause))
                  return yield* Effect.failCause(exit.cause);
                const err = Cause.squash(exit.cause);
                outArms[arm] = {
                  geometry: [],
                  region: null,
                  styles: null,
                  error: said(err),
                  traceback: formatTraceback(err),
                };
                continue;
              }
              writeFileSync(path.join(folder, `${arm}.png`), "png");
              outArms[arm] = {
                region: null,
                styles: { html: blankStyle(arm) },
                geometry: [],
                error: null,
                traceback: null,
              };
            }
            return {
              arms: outArms,
              declarations: (keys) =>
                Effect.succeed({
                  base: Object.fromEntries(
                    keys.map((k) => [k, [`${k} { color: base; }`]]),
                  ),
                  head: Object.fromEntries(
                    keys.map((k) => [k, [`${k} { color: head; }`]]),
                  ),
                }),
            };
          }),
      };
    },
  };
  return h;
};

describe("leaf-dev stills", () => {
  it("preserves other states and both arm diagnostics when drivers fail, and propagates interrupts", async () => {
    const h = createHarness();
    const states = [
      makeState("assertions", { hasDrive: true }),
      makeState("partial", { hasDrive: true }),
      makeState("healthy", { hasDrive: true }),
    ];
    h.driveFn = (state, arm) =>
      Effect.gen(function* () {
        h.visited.push([state.name, arm]);
        if (state.name === "assertions") {
          return yield* new DevToolError(
            arm === "base"
              ? {
                  nameOverride: "AssertionError",
                  message: "Missing pasted image\nCall log: waiting for image",
                }
              : { nameOverride: "AssertionError", message: "" },
          );
        }
        if (state.name === "partial" && arm === "head") {
          return yield* new DevToolError({
            nameOverride: "RuntimeError",
            message: "Driver lost its target",
          });
        }
      });

    const res = await Effect.runPromise(
      runStills({ names: [], engine: "chromium" }, h.makeDeps(states)),
    );
    expect(res.failedCount).toBe(2);
    expect(h.visited).toEqual([
      ["assertions", "base"],
      ["assertions", "head"],
      ["partial", "base"],
      ["partial", "head"],
      ["healthy", "base"],
      ["healthy", "head"],
    ]);
    expect(h.compared).toEqual(["healthy"]);
    expect(
      readFileSync(path.join(h.out, "assertions", "base-error.txt"), "utf8"),
    ).toContain("Missing pasted image\nCall log: waiting for image");
    expect(
      readFileSync(path.join(h.out, "assertions", "head-error.txt"), "utf8"),
    ).toContain("AssertionError");
    expect(
      readFileSync(path.join(h.out, "partial", "head-error.txt"), "utf8"),
    ).toContain("Driver lost its target");
    expect(existsSync(path.join(h.out, "partial", "base-error.txt"))).toBe(false);
    expect(existsSync(path.join(h.out, "partial", "base.png"))).toBe(true);
    expect(existsSync(path.join(h.out, "partial", "head.png"))).toBe(false);
    for (const f of [
      "base.png",
      "head.png",
      "base-crop.png",
      "head-crop.png",
      "diff.png",
    ])
      expect(existsSync(path.join(h.out, "healthy", f))).toBe(true);
    expect(
      readdirSync(path.join(h.out, "healthy")).filter((f) => f.endsWith("-error.txt")),
    ).toEqual([]);
    expect(readFileSync(path.join(h.out, "healthy", "styles.txt"), "utf8")).toBe(
      "color: base -> head  x1\n    html\ndeclarations that differ, on each group's first element\n    html\n        - html { color: base; }\n        + html { color: head; }\n",
    );
    expect(h.lines.join("\n").replaceAll(h.out, "<stills>")).toBe(
      "base bbbbbbbbbb vs head aaaaaaaaaa\n  failed  assertions on base: Missing pasted image; on head: AssertionError\n  failed  partial on head: Driver lost its target\n  changed healthy: 1 px, 1 styles -> <stills>/healthy\n0 of 3 states unchanged\nfiles in <stills>",
    );

    expect(
      (
        await Effect.runPromise(
          runStills(
            { names: [], engine: "chromium" },
            h.makeDeps([makeState("clean")]),
          ),
        )
      ).failedCount,
    ).toBe(0);

    h.compared.length = 0;
    h.driveFn = () => Effect.interrupt;
    const exit = await Effect.runPromiseExit(
      runStills(
        { names: [], engine: "chromium" },
        h.makeDeps([makeState("interrupt", { hasDrive: true })]),
      ),
    );
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true);
    expect(h.compared).toEqual([]);
    expect(
      readdirSync(path.join(h.out, "interrupt")).filter((f) =>
        f.endsWith("-error.txt"),
      ),
    ).toEqual([]);
  });

  it.each(["comparison", "crop"] as const)(
    "preserves later comparisons and crops when %s fails",
    async (phase) => {
      const h = createHarness();
      const origCompare = h.compareFn,
        origCrop = h.cropFn;
      h.compareFn = (name) =>
        phase === "comparison" && name === "broken"
          ? Effect.fail(new DevToolError({ message: "Image decoding failed" }))
          : origCompare(name);
      h.cropFn = (name, folder, r, f) =>
        phase === "crop" && path.basename(folder) === "broken"
          ? Effect.fail(new DevToolError({ message: "Crop writing failed" }))
          : origCrop(name, folder, r, f);

      const res = await Effect.runPromise(
        runStills(
          { names: [], engine: "chromium" },
          h.makeDeps([makeState("broken"), makeState("healthy")]),
        ),
      );
      expect(res.failedCount).toBe(1);
      expect(h.compared).toEqual(["broken", "healthy"]);
      expect(h.cropped).toEqual(
        phase === "comparison" ? ["healthy"] : ["broken", "healthy"],
      );
      expect(existsSync(path.join(h.out, "healthy", "head-crop.png"))).toBe(true);
      expect(existsSync(path.join(h.out, "healthy", "diff.png"))).toBe(true);
      expect(existsSync(path.join(h.out, "broken", "diff.png"))).toBe(false);
      const message =
        phase === "comparison" ? "Image decoding failed" : "Crop writing failed";
      expect(
        readFileSync(path.join(h.out, "broken", "comparison-error.txt"), "utf8"),
      ).toContain(message);
      expect(h.lines.join("\n").replaceAll(h.out, "<stills>")).toBe(
        `base bbbbbbbbbb vs head aaaaaaaaaa\n  failed  broken on comparison: ${message}\n  changed healthy: 1 px, 1 styles -> <stills>/healthy\n0 of 2 states unchanged\nfiles in <stills>`,
      );
    },
  );

  it("opens each state in its own window unless overridden by viewport or touch", async () => {
    const short: Window = { width: 1440, height: 480, touch: false };
    const finger: Window = { width: 1440, height: 900, touch: true };
    const states = [
      makeState("anywhere"),
      makeState("short", { window: short }),
      makeState("finger", { window: finger }),
    ];
    const runWindows = async (opts: { viewport?: Window; touch?: boolean }) => {
      const h = createHarness();
      expect(
        (
          await Effect.runPromise(
            runStills({ names: [], engine: "chromium", ...opts }, h.makeDeps(states)),
          )
        ).failedCount,
      ).toBe(0);
      return [...new Set(h.windows.map((w) => JSON.stringify(w)))].sort();
    };
    expect(await runWindows({})).toEqual(
      [WINDOWS["macbook"]!, short, finger].map((w) => JSON.stringify(w)).sort(),
    );
    expect(
      await runWindows({ viewport: { width: 390, height: 844, touch: false } }),
    ).toEqual([JSON.stringify({ width: 390, height: 844, touch: false })]);
    expect(await runWindows({ viewport: WINDOWS["phone"]! })).toEqual([
      JSON.stringify(WINDOWS["phone"]!),
    ]);
    expect(await runWindows({ touch: true })).toEqual(
      [
        ...new Set(
          [
            chosenWindow(WINDOWS["macbook"]!, undefined, true),
            { ...short, touch: true },
            finger,
          ].map((w) => JSON.stringify(w)),
        ),
      ].sort(),
    );
  });

  it(
    "captures multiple driven states and a .data.json page end-to-end",
    { timeout: 180_000 },
    async () => {
      const states = ["plan-option-picked", "command-reference", "feature-gallery"];
      const { stdout, stderr } = await execFileAsync(
        path.join(REPO_ROOT, "dev", "leaf-dev"),
        ["stills", ...states.flatMap((s) => ["--state", s]), "--base", "HEAD"],
        { cwd: REPO_ROOT },
      );
      expect(stdout, stderr).not.toContain("  failed  ");
      expect(stdout, stderr).toMatch(/[0-3] of 3 states unchanged/);
      const outDir = stdout.match(/^files in (.+)$/m)?.[1]?.trim();
      expect(outDir).toBeTruthy();
      if (outDir) {
        tempDirs.push(outDir);
        for (const s of states) {
          expect(existsSync(path.join(outDir, s, "base.png"))).toBe(true);
          expect(existsSync(path.join(outDir, s, "head.png"))).toBe(true);
        }
      }
    },
  );

  it("deduplicates added geometry faults and formats descriptions", () => {
    const shared = { kind: "near", side: "top", box: "a", frame: "f", gap: 1 };
    const fresh = { kind: "ring", side: "", box: "b", frame: ".btn", said: "cut top" };
    expect(geometryAdded([shared], [{ ...shared, gap: 2 }, fresh])).toEqual([fresh]);
    expect(geometrySaid(fresh)).toBe("ring on b: cut top");
    expect(geometrySaid(shared)).toBe("near top 1px: a in f");
  });
});
