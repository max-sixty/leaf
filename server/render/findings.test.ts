import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { servedJson } from "./console";
import {
  dedupeFindings,
  elementAt,
  formatConsoleFinding,
  hasFinding,
  makeFinding,
  readProbeFinding,
} from "./findings";
import {
  PageNotReadyError,
  type ProbeTarget,
  tryPlaywright,
  waitUntilReady,
} from "./probes";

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

  it.effect(
    "fails immediately when servedJson gets HTTP 500 or waitUntilReady gets a missing state reading",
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
        assert.include(httpErr.message, "HTTP 500 from /api/state");
        assert.include(httpErr.message, "missing id");

        let waitCalled = false;
        const fakeTarget: ProbeTarget = Object.assign(Object.create(null), {
          waitForFunction: async () => {
            waitCalled = true;
            throw new Error("should not be called");
          },
        });
        const readyErr = yield* waitUntilReady(
          fakeTarget,
          { reading: undefined, taken: undefined },
          { timeoutMs: 60_000 },
        ).pipe(Effect.flip);
        assert.instanceOf(readyErr, PageNotReadyError);
        assert.strictEqual(readyErr.stage, "state");
        assert.isFalse(waitCalled);
      }),
  );
});
