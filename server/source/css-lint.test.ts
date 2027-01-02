import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";
import { layoutNames } from "../../browser/runtime/shared/layout-names";
import { cssSelectorClasses } from "./css";
import { type CssLintOptions, lintCss, motionVarsFromCss } from "./css-lint";

const LAYOUTS_CSS = new URL("../../browser/layouts.css", import.meta.url).pathname;
const SHIPPED_MOTION_VARS = new Set(["--lf-motion-disclosure"]);

const css = (code: string, options?: CssLintOptions) => {
  const found = lintCss(code, "probe.css", {
    motionVars: SHIPPED_MOTION_VARS,
    ...options,
  });
  for (const f of found) {
    assert.isAbove(f.text.length, 0);
  }
  return found;
};

describe("source/css-lint", () => {
  it("enforces css-responsive-query across @container, @media, and @import", () => {
    assert.deepStrictEqual(
      css("@container (width >= 30rem) { .a { display: grid; } }"),
      [],
    );
    assert.deepStrictEqual(
      css("@media (height >= 30rem) { .a { display: grid; } }"),
      [],
    );
    assert.deepStrictEqual(
      css("@media (width <= 40rem) { .a { display: grid; } }", {
        disallowMediaWidth: false,
      }),
      [],
    );

    const mediaWidth = css("@media (width <= 40rem) { .a { display: grid; } }", {
      disallowMediaWidth: true,
    });
    assert.deepStrictEqual(
      mediaWidth.map((f) => f.code),
      ["css-responsive-query"],
    );
    assert.strictEqual(mediaWidth[0]!.values?.["kind"], "media-width");

    const legacyPx = css("@container (min-width: 640px) { .a { display: grid; } }");
    assert.strictEqual(legacyPx.length, 2);
    assert.deepStrictEqual(
      new Set(legacyPx.map((f) => f.values?.["kind"])),
      new Set(["legacy-feature", "unit"]),
    );

    const importMedia = css('@import "./sub.css" screen and (max-width: 600px);', {
      disallowMediaWidth: true,
    });
    assert.strictEqual(importMedia.length, 3);
    assert.deepStrictEqual(
      new Set(importMedia.map((f) => f.values?.["kind"])),
      new Set(["media-width", "legacy-feature", "unit"]),
    );
  });

  it.effect("knows every Layout that layouts.css draws", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const drawn = [
        ...cssSelectorClasses(yield* fs.readFileString(LAYOUTS_CSS)),
      ].filter((name) => name.startsWith("layout-"));
      assert.isAbove(drawn.length, 0);
      assert.deepStrictEqual(
        drawn.filter((name) => layoutNames(name).length === 0),
        [],
      );
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it("enforces css-layout-isolation and css-page-layer-z-index", () => {
    assert.strictEqual(css(".layout-workspace .card { padding: 4px; }").length, 1);
    assert.deepStrictEqual(
      css('[data-note=".layout-workspace"] .card { padding: 4px; }'),
      [],
    );
    assert.strictEqual(css(":host-context(.dark) .card { padding: 4px; }").length, 1);

    assert.deepStrictEqual(
      css(".local { z-index: 2; } .tok { z-index: var(--lf-z-panel); }"),
      [],
    );
    assert.deepStrictEqual(
      css(".high { z-index: 20; }").map((f) => f.code),
      ["css-page-layer-z-index"],
    );
    assert.deepStrictEqual(
      css(".sci { z-index: 1e1; }").map((f) => f.code),
      ["css-page-layer-z-index"],
    );
  });

  it("enforces css-hover-media with transitive motion custom properties", () => {
    for (const guard of [
      "(hover: hover)",
      "(hover:hover)",
      "(hover)",
      "(hover: hover) and (not (prefers-reduced-motion: reduce))",
    ]) {
      assert.deepStrictEqual(
        css(`@media ${guard} { .btn:hover { background: var(--lf-card); } }`),
        [],
      );
    }
    assert.strictEqual(
      css(
        "@media (hover: hover), (hover: none) { .btn:hover { background: var(--lf-card); } }",
      ).length,
      1,
    );
    assert.strictEqual(css(".btn:hover { background: var(--lf-card); }").length, 1);
    assert.strictEqual(css(".btn:hover { --lf-motion-disclosure: 1s; }").length, 1);
    for (const none of [
      "(hover: none)",
      "(hover:none)",
      "not (hover: hover)",
      "(hover: none) and (not (prefers-reduced-motion: reduce))",
    ]) {
      assert.strictEqual(
        css(`@media ${none} { .btn { transition: opacity 150ms; } }`).length,
        1,
      );
    }

    const transitive = motionVarsFromCss([
      ".x { --a: var(--b); --b: 120ms; transition-duration: var(--a); }",
    ]);
    assert.isTrue(transitive.has("--a"));
    assert.isTrue(transitive.has("--b"));
    assert.strictEqual(
      css(".btn:hover { --b: 300ms; }", { motionVars: transitive }).length,
      1,
    );
  });

  it("enforces :has(), focus, highlight, from-end, subject-key, widget-shadow, and :defined rules", () => {
    assert.deepStrictEqual(css(".a:has(> b) > .q { color: inherit; }"), []);
    assert.deepStrictEqual(
      css(".a:has(> b) > * { color: inherit; }").map((f) => f.code),
      ["css-has-typed-subject"],
    );
    assert.deepStrictEqual(
      css(".a:has(> .b > *) .c { color: inherit; }").map((f) => f.code),
      ["css-has-typed-subject"],
    );
    assert.deepStrictEqual(css(".a:has(> .b > .d) .c { color: inherit; }"), []);
    assert.deepStrictEqual(css(".a:has(> .b > *) { color: inherit; }"), []);
    assert.deepStrictEqual(
      css(".a:has(> b)::placeholder { color: inherit; }").map((f) => f.code),
      ["css-has-typed-subject"],
    );
    assert.deepStrictEqual(
      css("@scope (div:has(> lf-toc)) { .x { color: inherit; } }").map((f) => f.code),
      ["css-has-typed-subject"],
    );

    assert.deepStrictEqual(
      css(".a:has(:focus) > .c { color: inherit; }").map((f) => f.code),
      ["css-no-has-focus"],
    );
    assert.deepStrictEqual(
      css(".a:has(> .b:focus-visible)::after { outline: none; }"),
      [],
    );
    assert.deepStrictEqual(css(".a:has(.b .c:focus-visible) { color: inherit; }"), []);
    assert.deepStrictEqual(
      css(".a:has(> .b:focus-visible) > .c { color: inherit; }").map((f) => f.code),
      ["css-no-has-focus"],
    );
    assert.deepStrictEqual(
      css(".x:is(.a:has(:focus-visible) .b) { color: inherit; }").map((f) => f.code),
      ["css-no-has-focus"],
    );
    assert.deepStrictEqual(
      css(".x:is(:focus-visible, :has(:focus-visible)) { opacity: 1; }"),
      [],
    );
    assert.deepStrictEqual(
      css(".b:nth-child(1 of .a:has(:focus-visible) .b) { color: inherit; }").map(
        (f) => f.code,
      ),
      ["css-no-has-focus"],
    );
    assert.notInclude(
      css('.a:has([href=":focus"]) .b { color: inherit; }').map((f) => f.code),
      "css-no-has-focus",
    );
    assert.deepStrictEqual(
      css("@scope (.a:has(:focus-visible)) { .x { color: inherit; } }").map(
        (f) => f.code,
      ),
      ["css-no-has-focus"],
    );

    assert.deepStrictEqual(css(".lead:has(~ .tail) { color: inherit; }"), []);
    assert.deepStrictEqual(
      css("p:has(~ .tail) { color: inherit; }").map((f) => f.code),
      ["css-has-sibling-subject"],
    );

    assert.deepStrictEqual(
      css("@scope (lf-options) { :scope:has(> lf-option) { display: block; } }").map(
        (f) => f.code,
      ),
      ["css-has-named-anchor"],
    );
    assert.deepStrictEqual(
      css(
        "@scope (lf-options) { :scope:where(lf-options):has(> lf-option) { display: block; } }",
      ),
      [],
    );

    assert.strictEqual(
      css(":is(.a, .b) { color: inherit; }", { checkSelectorSubjectKey: true })[0]!
        .code,
      "css-selector-subject-key",
    );
    assert.strictEqual(
      css(".a ~ .b { color: inherit; }", { checkSelectorSubjectKey: true })[0]!.code,
      "css-selector-subject-key",
    );
    assert.deepStrictEqual(
      css(".wrap .a ~ .b { color: inherit; }", { checkSelectorSubjectKey: true }),
      [],
    );

    assert.strictEqual(
      css("button { color: inherit; }", { checkWidgetShadowScoped: true })[0]!.code,
      "css-widget-shadow-scoped",
    );
    assert.deepStrictEqual(
      css(":host(lf-demo) button { color: inherit; }", {
        checkWidgetShadowScoped: true,
      }),
      [],
    );

    assert.deepStrictEqual(
      css("lf-demo:not(:defined)::before { content: ''; }").map((f) => f.code),
      ["css-no-defined-pseudo"],
    );
    assert.deepStrictEqual(
      css("lf-demo:defined { display: block; }").map((f) => f.code),
      ["css-no-defined-pseudo"],
    );
    assert.deepStrictEqual(
      css("@scope (lf-demo:not(:defined)) { .a { color: inherit; } }").map(
        (f) => f.code,
      ),
      ["css-no-defined-pseudo"],
    );
    assert.deepStrictEqual(
      css("lf-demo:not([data-lf-rendered]) { display: block; }"),
      [],
    );
    assert.deepStrictEqual(
      css('lf-demo[data-state=":defined"] { display: block; }'),
      [],
    );
    assert.deepStrictEqual(
      css('@scope (lf-demo[data-state=":defined"]) { .a { color: inherit; } }'),
      [],
    );

    // Root :has() — direct-child body:has(> .keyed) allowed, wide/descendant refused.
    assert.deepStrictEqual(
      css(
        "body:has(> .lf-chrome[data-lf-annotations-hidden]) lf-toc { color: inherit; }",
      ),
      [],
    );
    assert.deepStrictEqual(
      css("body:has(.lf-chrome) .x { color: inherit; }").map((f) => f.code),
      ["css-has-typed-subject"],
    );
    assert.deepStrictEqual(
      css("body:has(> .lf-chrome .pin) .x { color: inherit; }").map((f) => f.code),
      ["css-has-typed-subject"],
    );
    assert.deepStrictEqual(
      css("body:has(> div) .x { color: inherit; }").map((f) => f.code),
      ["css-has-typed-subject"],
    );
    assert.deepStrictEqual(
      css(":root:has(> .modal) .x { color: inherit; }").map((f) => f.code),
      ["css-has-typed-subject"],
    );
    assert.deepStrictEqual(
      css(".lf-chrome:has(> .bar) .x { color: inherit; }").map((f) => f.code),
      ["css-has-typed-subject"],
    );

    // Unguarded child :has() on unkeyed container
    assert.deepStrictEqual(
      css("table:has(> * > tr > th) > * > tr > td { color: inherit; }").map(
        (f) => f.code,
      ),
      ["css-has-typed-subject"],
    );
    assert.deepStrictEqual(
      css("table:has(th):has(> thead > tr > th) > tbody > tr > td { color: inherit; }"),
      [],
    );
    assert.deepStrictEqual(css(".card:has(> .head) > .body { color: inherit; }"), []);

    // Unkeyed ::highlight()
    assert.deepStrictEqual(
      css("::highlight(lf-search) { background: yellow; }").map((f) => f.code),
      ["css-highlight-keyed"],
    );
    assert.deepStrictEqual(
      css(":root::highlight(lf-search) { background: yellow; }").map((f) => f.code),
      ["css-highlight-keyed"],
    );
    assert.deepStrictEqual(
      css("[data-lf-marked-words]::highlight(lf-search) { background: yellow; }"),
      [],
    );
    assert.deepStrictEqual(
      css("lf-old *::highlight(lf-search) { background: yellow; }"),
      [],
    );

    // Focus ancestor before type-only subject
    assert.deepStrictEqual(
      css(".box:focus-within small { opacity: 1; }").map((f) => f.code),
      ["css-focus-ancestor-type"],
    );
    assert.deepStrictEqual(
      css(":focus-within td { color: inherit; }").map((f) => f.code),
      ["css-focus-ancestor-type"],
    );
    assert.deepStrictEqual(css(".box:focus-within .help { opacity: 1; }"), []);

    // From-end positional pseudo
    assert.deepStrictEqual(
      css("p:last-of-type { margin: 0; }").map((f) => f.code),
      ["css-from-end-position"],
    );
    assert.deepStrictEqual(
      css("main li:nth-last-child(2) { margin: 0; }").map((f) => f.code),
      ["css-from-end-position"],
    );
    assert.deepStrictEqual(css("[data-lf-authored]:last-of-type { margin: 0; }"), []);
    assert.deepStrictEqual(css("lf-option:last-of-type { margin: 0; }"), []);
    assert.deepStrictEqual(css(".card > p:last-of-type { margin: 0; }"), []);
  });

  it("reads selectors nested inside :is/:where/:not/:host lists and malformed preludes without crashing", () => {
    const cases: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
      [":where(aside > div:has(> .v)) > small", ["unguarded-child-has"]],
      ["p:not(:has(> img)) em", ["unguarded-child-has"]],
      [":not(:has(> .b)).v > .c", []],
      [":not(:has(.b)).lf-chrome .c", ["root-has"]],
      [".frame:not(body):has(.x)", []],
      [":is(html, .a:has(.b)) .c", []],
      [":host(:focus-within) td", ["css-focus-ancestor-type"]],
      [":is(.a, .b)", ["listed-subject"]],
      [":where(.a):is(.b, .c)", []],
      [":is(.shell > main) > p ~ p", []],
      [":is(.shell main) :is(h2, h3)", []],
      [">", []],
      ["", []],
      [':" { gap: 0 }\n.b', []],
    ];
    for (const [selector, expected] of cases) {
      const found = css(`${selector} { gap: 0 }`, { checkSelectorSubjectKey: true });
      assert.deepStrictEqual(
        found.map((f) => String(f.values?.["kind"] ?? f.code)),
        expected,
        selector,
      );
    }
  });

  it("enforces layouts.css typography isolation while permitting layout classes", () => {
    const found = css(
      ".layout-workspace { display: grid; font-size: 1rem; line-height: 1.5; }",
      { isLayoutsCss: true, isPackage: false },
    );
    assert.deepStrictEqual(
      found.map((f) => [f.code, f.values["kind"], f.values["subject"]]),
      [
        ["css-layout-isolation", "layout-typography", "font-size"],
        ["css-layout-isolation", "layout-typography", "line-height"],
      ],
    );
    assert.deepStrictEqual(
      css(".layout-column { display: grid; gap: 1rem; }", {
        isLayoutsCss: true,
        isPackage: false,
      }),
      [],
    );
  });
});
