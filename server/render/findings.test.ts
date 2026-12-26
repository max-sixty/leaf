import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { elementAt } from "../platform/refusals";
import { servedJson } from "./console";
import {
  dedupeFindings,
  formatConsoleFinding,
  hasFinding,
  makeFinding,
  readProbeFinding,
} from "./findings";
import { formatRenderFinding, renderFindingToSource } from "./format-finding";
import { outputFindings } from "./output-findings";
import { tryPlaywright } from "./probes";

describe("render/findings", () => {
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

    const sourceFinding = renderFindingToSource(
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
});
