import { assert, describe, it } from "@effect/vitest";
import {
  consoleFinding,
  renderedRevision,
  windowFinding,
} from "./console";
import { makeFinding } from "./findings";
import { messagePage } from "./messages";
import { saysAgain, unserved } from "./page-code";
import { examplePages, ownTags } from "./widget-quality";

describe("render/page-code, console, messages, widget-quality pure logic", () => {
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
      values: {
        text: "TypeError: boom",
      },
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

  it("strips executable scripts from messagePage while keeping data scripts", () => {
    const html = messagePage(
      '<p>Hello</p><script>alert(1)</script><script type="application/json" id="d">{"a":1}</script>',
    );
    assert.notInclude(html, "alert(1)");
    assert.include(html, 'type="application/json"');
    assert.include(html, 'content="script-src \'self\' \'unsafe-eval\'; frame-src \'self\'"');
  });

  it("packs non-colliding widget examples and splits colliding ids across pages", () => {
    const registry = {
      $events: { protocol: 1 },
      "lf-a": { example: '<lf-a id="one"></lf-a>' },
      "lf-b": { example: '<lf-b id="two"></lf-b>' },
      "lf-c": { example: '<lf-c id="one"></lf-c>' },
    };
    assert.deepStrictEqual(ownTags(registry), ["lf-a", "lf-b", "lf-c"]);
    const pages = examplePages(registry, ["lf-a", "lf-b", "lf-c"]);
    // 2 example groups * 2 layouts (column, workspace) = 4 pages.
    assert.strictEqual(pages.length, 4);
    assert.strictEqual(pages[0]![0], "column");
    assert.include(pages[0]![1], '<lf-a id="one">');
    assert.include(pages[0]![1], '<lf-b id="two">');
    assert.notInclude(pages[0]![1], '<lf-c id="one">');
    assert.strictEqual(pages[2]![0], "column");
    assert.include(pages[2]![1], '<lf-c id="one">');
  });
});
