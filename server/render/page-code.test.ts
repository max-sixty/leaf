import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { consoleFinding, renderedRevision, servedJson, windowFinding } from "./console";
import { makeFinding } from "./findings";
import { saysAgain, unserved } from "./page-code";
import { waitUntilReady } from "./probes";

describe("render/page-code & console pure logic", () => {
  it("deduplicates console lines and exceptions against page-report findings", () => {
    const report = makeFinding("page-report", {
      values: {
        text: "TypeError: boom at blob:http://127.0.0.1:8080/11111111-2222-3333-4444-555555555555:1:5",
      },
    });
    const echoConsole = makeFinding("console-error", {
      values: {
        text: "leaf: TypeError: boom at blob:http://127.0.0.1:8080/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee:1:5",
      },
    });
    const plainConsole = makeFinding("console-error", {
      values: { text: "TypeError: boom" },
    });
    const exception = makeFinding("page-exception", {
      values: {
        text: "TypeError: boom at blob:http://127.0.0.1:8080/ffffffff-0000-1111-2222-333333333333:1:5\n    at fn",
      },
    });

    assert.isTrue(saysAgain(echoConsole, [report]));
    assert.isFalse(saysAgain(plainConsole, [report]));
    assert.isTrue(saysAgain(exception, [report]));
  });

  it("maps HTTP >= 400 document navigations to browser-error", () => {
    assert.isUndefined(unserved(null));
    assert.isUndefined(unserved({ status: () => 200 } as never));
    const denied = unserved({ status: () => 401 } as never);
    assert.isDefined(denied);
    assert.strictEqual(denied!.code, "browser-error");
    assert.strictEqual(
      denied!.values?.["error"],
      "the document request returned HTTP 401",
    );
  });

  it("filters browser-internal console noise while keeping real errors and warnings", () => {
    const msg = (type: string, text: string, url = "http://127.0.0.1:8000/") => ({
      type: () => type,
      text: () => text,
      location: () => ({ url }),
    });

    assert.isUndefined(
      consoleFinding(msg("error", "internal", "chrome://browser/content.js")),
    );
    assert.isUndefined(
      consoleFinding(
        msg(
          "warning",
          '[JavaScript Warning: "The execution of microtasks on this page was reordered"]',
        ),
      ),
    );
    assert.isUndefined(
      consoleFinding(
        msg(
          "warning",
          '[JavaScript Warning: "Layout was forced before the page was fully loaded"]',
          "about:srcdoc",
        ),
      ),
    );
    assert.isDefined(
      consoleFinding(
        msg(
          "warning",
          '[JavaScript Warning: "Layout was forced before the page was fully loaded"]',
          "http://127.0.0.1:8000/",
        ),
      ),
    );
    assert.isUndefined(
      consoleFinding(
        msg(
          "error",
          'Viewport argument key "interactive-widget" not recognized and ignored.',
        ),
      ),
    );
    assert.strictEqual(
      consoleFinding(msg("error", "real error"))?.code,
      "console-error",
    );
    assert.isUndefined(consoleFinding(msg("warning", "note"), false));
    assert.strictEqual(
      windowFinding({ text: "ResizeObserver loop", resizeLoop: true }).code,
      "resize-loop",
    );
  });

  it("resolves active and stamped revision URLs", () => {
    const state = {
      active: { revision: 5 },
      versions: [
        { version: 1, revision: 2 },
        { version: 2, revision: 4 },
      ],
    };
    assert.strictEqual(renderedRevision("http://127.0.0.1:8080/", state), 5);
    assert.strictEqual(
      renderedRevision("http://127.0.0.1:8080/versions/v2.html?t=abc", state),
      4,
    );
  });

  it.effect("fails fast in servedJson on non-2xx responses and disposes them", () =>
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
      const result = yield* servedJson(
        fakePage as never,
        "http://127.0.0.1:8080/",
        "/api/state",
      ).pipe(Effect.result);
      assert.strictEqual(result._tag, "Failure");
      assert.isTrue(disposed);
      if (result._tag === "Failure") {
        assert.strictEqual(result.failure._tag, "PlaywrightOpError");
        assert.include(result.failure.message, "/api/state returned HTTP 500");
      }
    }),
  );

  it.effect("fails fast in waitUntilReady when held state lacks reading or taken", () =>
    Effect.gen(function* () {
      const result = yield* waitUntilReady(
        {} as never,
        { error: "missing id" } as never,
      ).pipe(Effect.result);
      assert.strictEqual(result._tag, "Failure");
      if (result._tag === "Failure") {
        assert.strictEqual(result.failure._tag, "PageNotReadyError");
        if (result.failure._tag === "PageNotReadyError") {
          assert.strictEqual(result.failure.stage, "state");
        }
      }
    }),
  );
});
