import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Path } from "effect";
import { TestClock } from "effect/testing";
import { elementAt, findingToJson, toSourceFinding } from "../platform/refusals";
import { servedJson } from "./console";
import {
  dedupeFindings,
  formatConsoleFinding,
  hasFinding,
  makeFinding,
  readProbeFinding,
} from "./findings";
import { formatRenderFinding, threadPartFindings } from "./format-finding";
import { outputFindings } from "./output-findings";
import { rendered, tryPlaywright, waitUntilReady } from "./probes";
import { formatScreensJson } from "./screens";

describe("render/findings", () => {
  it("names an open thread whose part id the visual now gives another part", () => {
    const thread = (part: string, label?: string) => ({
      id: "t1",
      resolved: null,
      anchor: { element: "bars", part, ...(label && { shown: { label } }) },
    });
    const bars = (...labels: ReadonlyArray<string>) => ({
      bars: {
        whole: false,
        items: [],
        parts: labels.map((label, at) => ({ id: `bar:${at}`, label })),
      },
    });
    const values = (
      part: string,
      label: string | undefined,
      drawn: ReturnType<typeof bars>,
    ) =>
      threadPartFindings([thread(part, label)], drawn).map((f) => [f.code, f.values]);

    assert.deepStrictEqual(values("bar:1", "Floor", bars("Roof", "Loft", "Floor")), [
      [
        "renamed-part",
        {
          thread: "t1",
          element: "bars",
          part: "bar:1",
          was: "Floor",
          now: "Loft",
          to: "bar:2",
        },
      ],
    ]);
    // The same part, one whose own words changed, words several parts have, and a part an
    // agent named without having seen it.
    assert.deepStrictEqual(values("bar:1", "Floor", bars("Loft", "Floor")), []);
    assert.deepStrictEqual(values("bar:1", "Floor", bars("Loft", "Floor, 240 W")), []);
    assert.deepStrictEqual(
      values("bar:1", "Floor", bars("Floor", "Loft", "Floor")),
      [],
    );
    assert.deepStrictEqual(values("bar:1", undefined, bars("Floor", "Loft")), []);
  });

  it("constructs, deduplicates order-independently via Effect Equal, and formats console summaries", () => {
    assert.strictEqual(elementAt("lf-callout", "note"), "<lf-callout id=note>");
    assert.strictEqual(elementAt("lf-callout"), "<lf-callout>");

    const a = makeFinding("unmarkable", {
      at: "<div id=ghost>",
      values: { w: 40, h: 18 },
    });
    const b = makeFinding("unmarkable", {
      at: "<div id=ghost>",
      values: { h: 18, w: 40 },
    });
    const c = makeFinding("past-column", {
      at: "<div id=wide>",
      values: { past: 74 },
      widths: [360, 400],
    });

    assert.strictEqual(dedupeFindings([a, b, c]).length, 2);
    assert.isTrue(hasFinding([a], b));
    assert.isFalse(hasFinding([a], c));

    const fromProbe = readProbeFinding(
      { code: "past-column", at: "<div id=wide>", past: 74, place: "#wide" },
      { widths: [360, 400], dropKeys: ["place"] },
    );
    assert.deepStrictEqual(fromProbe, c);

    assert.strictEqual(
      formatConsoleFinding(
        makeFinding("console-error", {
          values: { text: "boom", url: "http://127.0.0.1/app.js" },
        }),
      ),
      "boom — http://127.0.0.1/app.js",
    );
    assert.strictEqual(
      formatConsoleFinding(
        makeFinding("page-exception", { values: { text: "ReferenceError: x" } }),
      ),
      "ReferenceError: x",
    );
  });

  it.effect(
    "classifies only Playwright TimeoutError by name, not arbitrary errors mentioning Timeout",
    () =>
      Effect.gen(function* () {
        const timeout = Object.assign(new Error("waiting for function"), {
          name: "TimeoutError",
        });
        const timeoutErr = yield* tryPlaywright(() => Promise.reject(timeout)).pipe(
          Effect.flip,
        );
        assert.isTrue(timeoutErr.isTimeout);

        const typeErr = yield* tryPlaywright(() =>
          Promise.reject(new TypeError("requestTimeout is not a function")),
        ).pipe(Effect.flip);
        assert.isFalse(typeErr.isTimeout);

        const plainErr = yield* tryPlaywright(() =>
          Promise.reject(new Error("Timeout exceeded in page code")),
        ).pipe(Effect.flip);
        assert.isFalse(plainErr.isTimeout);
      }),
  );

  it.effect("gives up on a page whose script never lets it answer", () =>
    Effect.gen(function* () {
      const reading = yield* tryPlaywright(() => new Promise<string>(() => {})).pipe(
        Effect.flip,
        Effect.forkChild,
      );
      yield* TestClock.adjust("5 minutes");
      const stopped = yield* Fiber.join(reading);
      assert.isTrue(stopped.isTimeout);
      assert.strictEqual(stopped.message, "the page stopped answering");
    }),
  );

  it.effect(
    "fails immediately when servedJson gets HTTP 500 and disposes the response",
    () =>
      Effect.gen(function* () {
        let disposed = false;
        const fakePage = {
          request: {
            get: async () => ({
              ok: () => false,
              status: () => 500,
              text: async () => '{"error":"missing id"}',
              json: async () => ({ error: "missing id" }),
              dispose: async () => {
                disposed = true;
              },
            }),
          },
        };

        const httpErr = yield* servedJson(
          fakePage,
          "http://127.0.0.1:9999/",
          "/api/state",
        ).pipe(Effect.flip);
        assert.isTrue(disposed);
        assert.include(httpErr.message, "/api/state returned HTTP 500");
        assert.include(httpErr.message, "missing id");
      }),
  );

  it("attributes invalid widget outputs to page, package, or widget modules and preserves widths/samples", () => {
    const registry = {
      $modules: {
        "lf-page-widget": "page/widgets/lf-page-widget.js",
        "lf-pkg-widget": "widgets/lf-pkg-widget.js",
      },
      $data: {
        contracts: {
          count: {
            description: "A count.",
            schema: {
              type: "object",
              properties: { count: { type: "integer" } },
              required: ["count"],
              additionalProperties: false,
            },
          },
        },
      },
    } as never;

    const readings = [
      {
        tag: "lf-page-widget",
        id: "proof",
        output: "count",
        contract: "count",
        value: { count: "wrong" },
      },
      // Duplicate reading is deduplicated.
      {
        tag: "lf-page-widget",
        id: "proof",
        output: "count",
        contract: "count",
        value: { count: "wrong" },
      },
      {
        tag: "lf-pkg-widget",
        id: "pkg",
        output: "count",
        contract: "count",
        value: { count: "bad" },
      },
      {
        tag: "lf-unregistered",
        id: "anon",
        output: "count",
        contract: "count",
        value: { count: "bad" },
        document: "sample-1",
      },
    ];

    const found = outputFindings(readings, registry);
    assert.strictEqual(found.length, 3);

    assert.strictEqual(found[0]!.at, "<lf-page-widget id=proof>");
    assert.strictEqual(found[0]!.values?.["owner"], "page");
    assert.strictEqual(found[0]!.values?.["module"], "/page/widgets/lf-page-widget.js");
    assert.strictEqual(found[0]!.values?.["tag"], "lf-page-widget");
    assert.strictEqual(found[0]!.values?.["output"], "count");
    assert.strictEqual(found[0]!.values?.["contract"], "count");
    assert.include(String(found[0]!.values?.["error"] ?? ""), "$.count");

    assert.strictEqual(found[1]!.values?.["owner"], "package");
    assert.strictEqual(found[1]!.values?.["module"], "/widgets/lf-pkg-widget.js");

    assert.strictEqual(found[2]!.values?.["owner"], "widget");
    assert.strictEqual(found[2]!.values?.["module"], null);
    assert.strictEqual(found[2]!.values?.["document"], "sample-1");

    const sourceFinding = toSourceFinding(
      formatRenderFinding(
        makeFinding("past-column", {
          at: "<div id=wide>",
          values: { past: 40 },
          widths: [360, 400],
          samples: ["demo"],
        }),
      ),
    );
    assert.deepStrictEqual(sourceFinding.widths, [360, 400]);
    assert.deepStrictEqual(sourceFinding.samples, ["demo"]);
  });

  it("groups adjacent saved screens that share a view description", () => {
    const grouped = Effect.runSync(
      Effect.gen(function* () {
        const pathService = yield* Path.Path;
        return formatScreensJson(
          {
            directory: "/tmp/screens",
            files: [
              { file: "/tmp/screens/desktop-1280px-1.png", label: "desktop" },
              { file: "/tmp/screens/desktop-1280px-2.png", label: "desktop" },
              { file: "/tmp/screens/dark-1280px.png", label: "desktop, dark" },
              { file: "/tmp/screens/phone-390px-1.png", label: "phone" },
              { file: "/tmp/screens/phone-390px-2.png", label: "phone" },
            ],
          },
          pathService,
        );
      }).pipe(Effect.provide(BunServices.layer)),
    );
    assert.deepStrictEqual(grouped, {
      directory: "/tmp/screens",
      views: [
        {
          shows: "desktop",
          files: ["desktop-1280px-1.png", "desktop-1280px-2.png"],
        },
        { shows: "desktop, dark", files: ["dark-1280px.png"] },
        { shows: "phone", files: ["phone-390px-1.png", "phone-390px-2.png"] },
      ],
    });
  });

  it("renders a finding's words, JSON shape, and guarantee suffix from its fields", () => {
    const raw = makeFinding("past-column", {
      at: "<div id=wide>",
      values: { place: "#wide", past: 74 },
      widths: [360, 400],
    });
    const formatted = formatRenderFinding(raw);
    assert.strictEqual(
      formatted.text,
      "at 360–400px wide, <div id=wide> is set 74px past the column, out in the margin;" +
        ' to give it more room, mark it data-width="wide" or "available" rather than' +
        ' sizing it past the column, or scroll it sideways in a box of its own with class="lf-scroll"',
    );
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(findingToJson(formatted, { text: true }))),
      {
        code: "past-column",
        severity: "warning",
        at: "<div id=wide>",
        widths: [360, 400],
        values: { place: "#wide", past: 74 },
        text: formatted.text,
      },
    );

    const unmarkable = formatRenderFinding(
      makeFinding("unmarkable", { at: "<div id=ghost>", values: { w: 40, h: 18 } }),
    );
    assert.strictEqual(unmarkable.severity, "error");
    assert.isTrue(unmarkable.refuses);
    assert.strictEqual(
      unmarkable.text,
      "<div id=ghost> shows 40x18px of words, but neither it nor anything inside it" +
        " draws a box; put the words in an element that takes a box (fails the check so" +
        " that each comment marks and reaches the element or part it anchors to)",
    );

    const missing = formatRenderFinding(
      makeFinding("no-browser", { values: { error: "no browser launched: none." } }),
    );
    assert.isTrue(missing.unread);
    assert.isFalse(missing.refuses);
    assert.isTrue(missing.text.startsWith("no browser launched: none. "));
    assert.isTrue(
      missing.text.endsWith(
        " The browser checks did not run, so a failure only they would find shows" +
          " when a browser first draws the page",
      ),
    );
  });

  it("tells boxes built by a widget module to scroll through their package instead of lf-scroll", () => {
    const values = { across: 900, down: 0, past: 900 };
    for (const code of ["clipped-content", "past-column"] as const) {
      const pageText = formatRenderFinding(
        makeFinding(code, { at: "<div id=own>", values }),
      ).text;
      const builtText = formatRenderFinding(
        makeFinding(code, {
          at: "<div> in <lf-stages id=s>",
          values: { ...values, built: true },
        }),
      ).text;
      assert.include(pageText, 'class="lf-scroll"');
      assert.notInclude(pageText, "asReadingRegion");
      assert.notInclude(builtText, 'class="lf-scroll"');
      assert.include(builtText, 'asReadingRegion({ name: "" })');
      assert.include(builtText, "package's CSS");
    }
  });

  it("tailors past-column remedies to inline and non-root SVG elements", () => {
    const inline = formatRenderFinding(
      makeFinding("past-column", {
        at: "<a> in <section id=alerts>",
        values: { past: 8, kind: "inline" },
      }),
    ).text;
    assert.strictEqual(
      inline,
      "<a> in <section id=alerts> is set 8px past the column, out in the margin; " +
        "data-width does not widen an inline element — remove white-space: nowrap" +
        " (on it or its children) if set and set overflow-wrap: anywhere so long" +
        " tokens wrap, or fit a wide child, such as an image, to the column",
    );

    const svgChild = formatRenderFinding(
      makeFinding("past-column", {
        at: "<text> in <svg id=diagram>",
        values: { past: 3, kind: "svg-child" },
      }),
    ).text;
    assert.strictEqual(
      svgChild,
      "<text> in <svg id=diagram> is set 3px past the column, out in the margin; " +
        "data-width does not apply inside an <svg> — widen the enclosing <svg>'s" +
        " viewBox (or its width, if it has no viewBox) so the content fits; if the" +
        ' <svg> then needs more room, give it data-width="wide" or "available", or' +
        ' wrap it in a box that scrolls sideways with class="lf-scroll"',
    );

    const builtSvg = formatRenderFinding(
      makeFinding("past-column", {
        at: "<text> in <lf-chart id=c>",
        values: { past: 3, kind: "svg-child", built: true },
      }),
    ).text;
    assert.include(builtSvg, 'asReadingRegion({ name: "" })');
  });

  it.live(
    "ends waitUntilReady at its bound when arrivals only swing between counts",
    () =>
      Effect.gen(function* () {
        let step = 0;
        const swingingPage = {
          waitForFunction: async (_fn: unknown, arg: unknown) => {
            const reading =
              arg !== null && typeof arg === "object" && "last" in arg
                ? (["arrived", step++ % 2 === 0 ? 2 : 3] as const)
                : "arrived";
            return {
              jsonValue: async () => reading,
              dispose: async () => undefined,
            };
          },
        };
        const err = yield* waitUntilReady(swingingPage as never, null, {
          timeoutMs: 50,
        }).pipe(Effect.flip);
        assert.strictEqual(err._tag, "PageNotReadyError");
        if (err._tag === "PageNotReadyError") {
          assert.strictEqual(err.stage, "arrived");
        }
      }),
  );

  it.live("continues waitUntilReady across a document replacement mid-handoff", () =>
    Effect.gen(function* () {
      const readings = ["replaced", "ready"];
      const replacingPage = {
        waitForFunction: async () => {
          const reading = readings.shift();
          return {
            jsonValue: async () => {
              if (reading === "replaced") {
                throw new Error(
                  "JSHandle.jsonValue: Execution context was destroyed, " +
                    "most likely because of a navigation",
                );
              }
              return reading;
            },
            dispose: async () => undefined,
          };
        },
      };
      yield* waitUntilReady(replacingPage as never);
      assert.deepStrictEqual(readings, []);
    }),
  );

  it.live("names whether a frame arrived when rendered times out", () =>
    Effect.gen(function* () {
      const cases = [
        [[false], "no rendering update arrived within 50ms"],
        [null, "no rendering update arrived within 50ms"],
        [[true], "the page's rendering never settled within 50ms"],
      ] as const;

      for (const [presented, expected] of cases) {
        let waits = 0;
        const stubPage = {
          evaluate: async () => 7,
          waitForFunction: async () => {
            waits++;
            if (waits === 1) {
              throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
            }
            if (presented === null) {
              throw Object.assign(new Error("wedged"), { name: "TimeoutError" });
            }
            return {
              jsonValue: async () => presented,
              dispose: async () => undefined,
            };
          },
        };
        const err = yield* rendered(stubPage as never, { timeoutMs: 50 }).pipe(
          Effect.flip,
        );
        assert.strictEqual(err._tag, "ProbeTimeoutError");
        assert.include(err.message, expected);
        if (err._tag === "ProbeTimeoutError") {
          assert.strictEqual(
            err.cause instanceof Error ? err.cause.message : String(err.cause),
            "timed out",
          );
        }
      }
    }).pipe(Effect.provide(BunServices.layer)),
  );
});
