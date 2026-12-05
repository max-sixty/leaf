/* Fault controls for the CSS design-system and performance rules in
   `.config/eslint-css-rules.mjs`. */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  MOTION_PROPERTIES,
  REDUCED_MOTION_RE,
  SHIPPED_CSS_FILES,
  SUPPRESSED_MOTION_RE,
  ancestorInfo,
  coinedClasses,
  cssRules,
  declValueText,
  leaksPackageTag,
  splitTop,
  stripArguments,
} from "../../.config/eslint-css-rules.mjs";
import { cssRuleReports } from "./lint-rule.mjs";

const file = (rel) => fileURLToPath(new URL(`../../${rel}`, import.meta.url));
const pkgSheet = file("packages/example/defaults.css");
const kernelSheet = file("browser/styles/probe.css");

const reports = (name, code, { filename = pkgSheet, options = [] } = {}) =>
  cssRuleReports(cssRules[name], code, { filename, options });

test("property-prefix refuses unprefixed custom properties and @property", () => {
  assert.equal(
    reports("property-prefix", ":root { --lf-ok: 1; --wa-ok: 2; }").length,
    0,
  );
  assert.equal(reports("property-prefix", ":root { --accent: red; }").length, 1);
  assert.equal(
    reports(
      "property-prefix",
      "@property --bare { syntax: '<length>'; inherits: false; }",
    ).length,
    1,
  );
});

test("theme-colours refuses raw colours and prefers-color-scheme while allowing tokens, masks and system colours", () => {
  const good = `
    .ok {
      color: var(--lf-ink);
      background: color-mix(in oklch, var(--lf-paper) 90%, var(--lf-accent));
      border-color: oklch(from var(--lf-accent) calc(l - 0.1) c h);
      outline-color: currentColor;
      box-shadow: 0 0 0 1px color-mix(in srgb, currentColor 72%, transparent);
      text-decoration-color: rgb(from currentColor r g b / 30%);
      fill: transparent;
      mask-image: linear-gradient(to right, transparent, black 8px);
      --lf-mask: linear-gradient(to bottom, transparent, black);
      mask: var(--lf-mask);
    }
    iframe { color-scheme: light; background: Canvas; }
  `;
  assert.deepEqual(reports("theme-colours", good), []);

  const bad = `
    .hex { color: #ff0000; }
    .named { background: white; }
    .rgb { border-color: rgba(0, 0, 0, 0.2); }
    .mixed { background: color-mix(in srgb, var(--lf-paper) 95%, white); }
    .mixed-current { background: color-mix(in srgb, currentColor 50%, red); }
    @media (prefers-color-scheme: dark) { .dark { color: var(--lf-ink); } }
  `;
  assert.equal(reports("theme-colours", bad).length, 6);
});

test("theme-radii refuses raw lengths while allowing tokens, pills, circles and traced local vars", () => {
  const good = `
    .ok {
      border-radius: var(--lf-r);
      border-top-left-radius: calc(var(--lf-r) + var(--lf-r-s));
      --lf-edge: var(--lf-r-s);
      border-bottom-right-radius: var(--lf-edge);
    }
    .pill { border-radius: 999px; }
    .circle { border-radius: 50%; }
    .square { border-radius: 0; }
  `;
  assert.deepEqual(reports("theme-radii", good), []);

  const bad = `
    .raw { border-radius: 6px; }
    .raw-corner { border-top-right-radius: 4px; }
    .raw-var { --lf-bad: 5px; border-radius: var(--lf-bad); }
  `;
  assert.equal(reports("theme-radii", bad).length, 3);
});

test("theme-motion refuses raw timings and cubic-bezier outside token-declaring sheets", () => {
  const good = `
    .ok { transition: opacity var(--lf-motion-disclosure) var(--lf-ease-out); }
    .zero { transition-duration: 0ms; }
  `;
  assert.deepEqual(reports("theme-motion", good), []);
  assert.equal(
    reports("theme-motion", ":root { --lf-motion-x: 150ms; }", {
      options: [{ allowTokens: true }],
    }).length,
    0,
  );

  const bad = `
    .dur { transition: opacity 120ms ease; }
    .curve { transition-timing-function: cubic-bezier(0.2, 0, 0, 1); }
    .tok { --lf-motion-local: 200ms; }
  `;
  assert.equal(reports("theme-motion", bad).length, 3);
});

test("reduced-motion-owner keeps reduced motion in state.css and forbids animation: none", () => {
  assert.deepEqual(
    reports(
      "reduced-motion-owner",
      "@media (prefers-reduced-motion: reduce) { * { animation-duration: 0.01ms; transition: none; } }",
      { filename: file("browser/state.css") },
    ),
    [],
  );
  assert.deepEqual(
    reports(
      "reduced-motion-owner",
      "@media (prefers-reduced-motion: no-preference) { leaf-text::part(placeholder) { animation: lf-sheen 2s infinite; } }",
      { filename: kernelSheet },
    ),
    [],
  );
  assert.equal(
    reports(
      "reduced-motion-owner",
      "@media screen and (prefers-reduced-motion: no-preference) { @supports (block-size: calc-size(auto, size)) { .x::details-content { block-size: auto; } } }",
      { filename: pkgSheet },
    ).length,
    1,
  );
  assert.equal(
    reports(
      "reduced-motion-owner",
      "@media (prefers-reduced-motion: reduce) { .x { animation: none; } }",
      { filename: file("browser/state.css") },
    ).length,
    1,
  );
  assert.equal(
    reports(
      "reduced-motion-owner",
      "@media (prefers-reduced-motion: no-preference) { .x { transition: opacity var(--lf-motion-disclosure); } }",
      { filename: kernelSheet },
    ).length,
    1,
  );
});

test("page-layer-z-index refuses bare integers outside -1..5 except chrome root", () => {
  assert.deepEqual(
    reports(
      "page-layer-z-index",
      ".local { z-index: 2; } .tok { z-index: var(--lf-z-panel); }",
    ),
    [],
  );
  assert.deepEqual(
    reports("page-layer-z-index", ":root > .lf-chrome { z-index: 2147483640; }", {
      filename: file("browser/elements.css"),
    }),
    [],
  );
  assert.equal(reports("page-layer-z-index", ".high { z-index: 50; }").length, 1);
  assert.equal(reports("page-layer-z-index", ".low { z-index: -10; }").length, 1);
});

test("theme-lifts refuses spelled elevation blur shadows while allowing raise tokens and sharp rings", () => {
  const good = `
    .lifted { box-shadow: var(--lf-raise-1); }
    .ring { box-shadow: 0 0 0 2px var(--lf-ground); }
    .inset { box-shadow: inset 0 1px 4px var(--lf-shade); }
  `;
  assert.deepEqual(reports("theme-lifts", good), []);
  assert.equal(
    reports("theme-lifts", ".custom { box-shadow: 0 4px 12px var(--lf-shade); }")
      .length,
    1,
  );
});

test("interface-font holds lf- interface rules to declared theme fonts", () => {
  const good = `
    .lf-row { font: var(--lf-font-ui); }
    .lf-code { font-family: var(--lf-mono); font-size: var(--lf-code-size); line-height: var(--lf-code-line); }
    .lf-tag { font-size: 0.9em; }
  `;
  assert.deepEqual(reports("interface-font", good), []);

  const bad = `
    .lf-own { font-size: 13px; }
    .lf-both { font: var(--lf-font-ui); font-weight: 600; }
  `;
  assert.equal(reports("interface-font", bad).length, 2);
});

test("font-size-token finds every size of its own however it is written", () => {
  const follows = `
    .rung { font-size: var(--lf-t-5); }
    .shorthand { font: 600 var(--lf-t-5) / 20px var(--lf-sans); }
    .font { font: var(--lf-font-ui); }
    .inherited { font-size: inherit; }
    .ratio code { font-size: 0.9em; }
    .percent { font-size: 82%; }
    .floored { font-size: max(var(--lf-entry-floor), 1em); }
    .factor { font-size: calc(var(--lf-t-5) * 1.2); }
    .empty { font-size: 0; }
    .widget { --lf-w-font: var(--lf-t-5)/1.5 var(--lf-sans); font: var(--lf-w-font); }
    .dense { --lf-t-5: 0.78125rem; }
  `;
  assert.deepEqual(reports("font-size-token", follows), []);

  const own = `
    .pixels { font-size: 11px; }
    .shorthand { font: 600 13px / 1.3 var(--lf-sans); }
    @media screen { .fluid { font-size: clamp(var(--lf-t-5), 3.2cqi, var(--lf-t-5)); } }
    .widget { --lf-widget-size: 0.82rem; }
    .widget .text { font-size: var(--lf-widget-size); }
    .bridge { --trees-font-size-override: 13px; }
    .picked { font-size: smaller; }
    .undeclared { font-size: var(--lf-nowhere); }
    .fallback { font-size: var(--lf-t-5, 12px); }
    .system { font: menu; }
  `;
  assert.equal(reports("font-size-token", own).length, 9);
});

test("ring-placement requires ring offset tokens", () => {
  assert.deepEqual(
    reports(
      "ring-placement",
      ".ok { --lf-ring-at: var(--lf-focus-ring-inset); outline-offset: var(--lf-ring-at, 0px); }",
    ),
    [],
  );
  assert.equal(reports("ring-placement", ".bad { outline-offset: 3px; }").length, 1);
  assert.equal(reports("ring-placement", ".bad { --lf-ring-at: 2px; }").length, 1);
});

test("hover-media requires @media (hover: hover) for painted hover states and hover/touch motion", () => {
  const allowed = `
    .ok { transition: var(--lf-fade, none); }
    @media (hover: hover) {
      .a:hover { color: var(--lf-accent); transition: opacity var(--lf-motion-disclosure); }
      .ok:is(:hover, :focus-visible) { --lf-fade: opacity var(--lf-motion-disclosure); }
    }
    .b:hover { opacity: 1; background: none; transition: none; transition-duration: 0s; animation-play-state: paused; }
    @media (hover: none) {
      .ok { --lf-offered: 1; transition: none; --lf-fade: none; }
    }
    @media not (hover: hover) {
      .b:hover { background-color: transparent; }
    }
  `;
  assert.deepEqual(reports("hover-media", allowed), []);

  assert.equal(
    reports("hover-media", ".a:hover { background: var(--lf-tint); }").length,
    1,
  );
  assert.equal(
    reports("hover-media", ".a { &:hover { color: var(--lf-accent); } }").length,
    1,
  );
  assert.equal(
    reports(
      "hover-media",
      ".a:hover { transition: opacity var(--lf-motion-disclosure); }",
    ).length,
    1,
  );
  assert.equal(
    reports(
      "hover-media",
      ".a { transition: var(--lf-fade, none); } .a:is(:hover, :focus-visible) { --lf-fade: opacity var(--lf-motion-disclosure); }",
    ).length,
    1,
  );
  assert.equal(
    reports(
      "hover-media",
      ".a { transition: var(--lf-fade, none); } @media (hover: none) { .a { --lf-fade: opacity var(--lf-motion-disclosure); } }",
    ).length,
    1,
  );
  assert.equal(
    reports(
      "hover-media",
      "@media (hover: none) { .a { transition: opacity var(--lf-motion-disclosure); } }",
    ).length,
    1,
  );
  assert.equal(
    reports(
      "hover-media",
      "@media not (hover: hover) { .a { transition: opacity var(--lf-motion-disclosure); } }",
    ).length,
    1,
  );
});

test("no-rounded-side-edge refuses thick one-sided border or inset shadow beside non-zero radius", () => {
  assert.deepEqual(
    reports(
      "no-rounded-side-edge",
      ".sq { border-left: 3px solid var(--lf-accent); border-radius: 0; } .room { border-left: 3px solid transparent; border-radius: var(--lf-r); }",
    ),
    [],
  );
  assert.equal(
    reports(
      "no-rounded-side-edge",
      ".bad { border-inline-start: 3px solid var(--lf-accent); border-radius: var(--lf-r); }",
    ).length,
    1,
  );
  assert.equal(
    reports(
      "no-rounded-side-edge",
      ".bad { box-shadow: inset 3px 0 0 var(--lf-accent); border-radius: var(--lf-r); }",
    ).length,
    1,
  );
});

test("has-typed-subject, no-has-focus, and has-sibling-rare-subject guard Chromium :has() costs", () => {
  assert.deepEqual(
    reports("has-typed-subject", ".a:has(> b) > .q { color: inherit; }"),
    [],
  );
  assert.equal(
    reports("has-typed-subject", ".a:has(> b) > * { color: inherit; }").length,
    1,
  );
  assert.equal(
    reports("has-typed-subject", ".a:has(> b)::placeholder { color: inherit; }").length,
    1,
  );
  assert.equal(
    reports(
      "has-typed-subject",
      "@scope (div:has(> lf-toc)) { .x { color: inherit; } }",
    ).length,
    1,
  );

  assert.deepEqual(
    reports("no-has-focus", ".a:has(> .b) > .c { color: inherit; }"),
    [],
  );
  assert.equal(
    reports("no-has-focus", ".a:has(:focus) > .c { color: inherit; }").length,
    1,
  );
  assert.equal(
    reports("no-has-focus", ".a:has([data-lf-focus]) > .c { color: inherit; }").length,
    1,
  );

  assert.deepEqual(
    reports("has-sibling-rare-subject", ".lead:has(~ .tail) { color: inherit; }"),
    [],
  );
  assert.equal(
    reports("has-sibling-rare-subject", "aside:has(~ .tail) { color: inherit; }")
      .length,
    1,
  );
});

test("has-named-anchor refuses a :has() Firefox would ask of nearly every element", () => {
  for (const named of [
    "lf-x:has(> .b) { color: inherit; }",
    ":has(> .b) > pre { color: inherit; }",
    ".y > :where(.a, :has(> .a)) { color: inherit; }",
    "[data-x]:is(:has(> .e), [data-f]) { color: inherit; }",
    ".y > :not([data-g], pre:has(> [data-g])) { color: inherit; }",
    "@scope (lf-x) { :scope:where(lf-x):has(> .b) .q { color: inherit; } }",
    ':has(> .b) [data-label=":scope"] { color: inherit; }',
  ]) {
    assert.deepEqual(reports("has-named-anchor", named), [], named);
  }
  for (const unnamed of [
    ".y :has(> :not(.b)) { color: inherit; }",
    ".y :not(.z):has(> .b, > *) { color: inherit; }",
    "@scope (lf-x) { :scope:has(> .b) .q { color: inherit; } }",
    "@scope (lf-x) { :scope:not(:has(> .b)) { .q { color: inherit; } } }",
    "@scope (lf-x) { :where(:scope):has(> .b) .q { color: inherit; } }",
    "@scope (lf-x) { :scope:has(> .b):where(lf-x) .q { color: inherit; } }",
    "@scope (lf-x) { :has(> .b) .q { color: inherit; } }",
    "@scope (lf-x) { :is(:scope:has(> .b) .q) { color: inherit; } }",
    "@scope { &:has(> .b) .q { color: inherit; } }",
  ]) {
    assert.notDeepEqual(reports("has-named-anchor", unnamed), [], unnamed);
  }
});

test("selector-subject-key refuses unkeyed list subjects and unanchored general siblings", () => {
  assert.deepEqual(
    reports("selector-subject-key", ".list > .lead ~ span { color: inherit; }"),
    [],
  );
  assert.equal(
    reports("selector-subject-key", ":is(.a, .b) { color: inherit; }").length,
    1,
  );
  assert.equal(
    reports("selector-subject-key", ".lead ~ span { color: inherit; }").length,
    1,
  );
});

test("widget-shadow-scoped requires lf- or :host on every rule", () => {
  assert.deepEqual(
    reports(
      "widget-shadow-scoped",
      ":host(lf-diff) .row { display: block; } @scope (lf-diff) { .cell { display: block; } }",
    ),
    [],
  );
  assert.equal(
    reports("widget-shadow-scoped", "[data-separator] { display: block; }").length,
    1,
  );
});

test("kernel-no-package-tag, kernel-no-coined-class, and layout-style-isolation enforce boundaries", () => {
  assert.deepEqual(leaksPackageTag("lf-toc > a"), ["lf-toc"]);
  assert.equal(
    reports("kernel-no-package-tag", "lf-toc { display: block; }", {
      filename: kernelSheet,
    }).length,
    1,
  );

  const inside = "svg.lf-drawing .box, svg.lf-drawing > g .hot, svg.lf-drawing .a + .b";
  assert.deepEqual(
    coinedClasses(`${inside}, .lf-tag.warn, .lf-callout:is(.ok, .warn) > b`),
    [],
  );
  const outside = ".c svg.lf-drawing, svg.lf-drawing + .d, svg.lf-drawing ~ svg .e";
  assert.deepEqual(coinedClasses(`${outside}, .lf-tag .f, .lf-scroll .g`), [
    "c",
    "d",
    "e",
    "f",
    "g",
  ]);
  assert.equal(
    reports("kernel-no-coined-class", ".button { padding: 4px; }", {
      filename: kernelSheet,
    }).length,
    1,
  );

  assert.equal(
    reports("layout-style-isolation", ".layout-column { display: grid; }", {
      filename: pkgSheet,
    }).length,
    1,
  );
  assert.equal(
    reports("layout-style-isolation", ".layout-column { font-size: var(--lf-t-5); }", {
      filename: file("browser/layouts.css"),
    }).length,
    1,
  );
});

test("responsive-query enforces rem/em units, range syntax, and container queries in widgets/Layouts", () => {
  const good = `
    @media screen and (height >= 30rem) { .a { color: inherit; } }
    @media screen and (width <= 40rem) { .a { color: inherit; } }
    @media (hover: hover) and (pointer: fine) { .a { color: inherit; } }
    @container lf-shell (width >= 44rem) { .a { color: inherit; } }
    @container (width >= calc(9.5em + 1rem + 20em)) { .a { color: inherit; } }
    @container (30rem <= inline-size <= 60rem) { .a { color: inherit; } }
    @container style(--lf-full-height: 1) { .a { color: inherit; } }
  `;
  assert.deepEqual(reports("responsive-query", good, { filename: kernelSheet }), []);

  const badUnitsAndPrefix = `
    @media screen and (max-width: 640px) { .a { color: inherit; } }
    @media screen and (width <= 640px) { .a { color: inherit; } }
    @container (min-width: 43.5rem) { .a { color: inherit; } }
    @container (width >= calc(9.5em + 16px + 20em)) { .a { color: inherit; } }
    @media screen and (height >= 480px) { .a { color: inherit; } }
    @container (width <= 50vw) { .a { color: inherit; } }
  `;
  // max-width: 640px reports both legacy prefix and px unit (2); the other 5 report 1 each.
  assert.equal(
    reports("responsive-query", badUnitsAndPrefix, { filename: kernelSheet }).length,
    7,
  );

  // With disallowMediaWidth: viewport height and device features stay allowed,
  // while viewport width / inline-size @media queries are refused.
  const widgetGood = `
    @media screen and (height >= 30rem) { .a { color: inherit; } }
    @media (hover: hover) and (pointer: fine) and (height >= 30rem) { .a { color: inherit; } }
    @container (width <= 36rem) { .a { color: inherit; } }
  `;
  assert.deepEqual(
    reports("responsive-query", widgetGood, {
      options: [{ disallowMediaWidth: true }],
    }),
    [],
  );

  const widgetBad = `
    @media (width <= 36rem) { .a { color: inherit; } }
    @media screen and (inline-size >= 45rem) { .a { color: inherit; } }
    @media (30rem <= width <= 60rem) { .a { color: inherit; } }
  `;
  assert.equal(
    reports("responsive-query", widgetBad, {
      options: [{ disallowMediaWidth: true }],
    }).length,
    3,
  );
});

test("inline <style> blocks in authored HTML pages obey no-rounded-side-edge and responsive-query", () => {
  const repoRoot = file("");
  // The authored pages are the ones git doesn't ignore: `leaf-dev` builds pages such as
  // `examples/corpus.html` beside them, which aren't authored.
  const htmlFiles = execFileSync(
    "git",
    [
      "ls-files",
      "--cached",
      "--others",
      "--exclude-standard",
      "-z",
      "--",
      "docs",
      "examples",
    ],
    { cwd: repoRoot, encoding: "utf8" },
  )
    .split("\0")
    .filter(
      (name) => name.endsWith(".html") && fs.existsSync(path.join(repoRoot, name)),
    )
    .map((name) => path.join(repoRoot, name));
  const findings = [];
  let checked = 0;
  for (const htmlFile of htmlFiles.sort()) {
    const html = fs.readFileSync(htmlFile, "utf8");
    const styles = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map(
      (m) => m[1],
    );
    if (styles.length === 0) continue;
    checked++;
    const rel = path.relative(repoRoot, htmlFile).split(path.sep).join("/");
    const cssText = styles.join("\n");
    for (const rule of ["no-rounded-side-edge", "responsive-query"]) {
      for (const msg of reports(rule, cssText, { filename: `${htmlFile}.css` })) {
        findings.push(`${rel} (${rule}): ${msg}`);
      }
    }
  }
  assert.ok(checked > 0, "expected authored HTML pages with inline <style> blocks");
  assert.deepEqual(findings, []);
});

function selectorPseudos(selector) {
  const subject = splitTop(selector, " >+~").at(-1) ?? "";
  // Closed-shadow `::part(...)` cannot be reached by global gates, and `::slotted(...)`
  // targets light-DOM elements that `*` already matches.
  if (subject.includes("::part(") || subject.includes("::slotted(")) return [];
  return [...stripArguments(subject).matchAll(/::[a-z-]+/gi)].map((m) =>
    m[0].toLowerCase(),
  );
}

function collectAnimatedPseudos(sheets) {
  const animated = new Map();
  const collector = {
    meta: { type: "problem", schema: [] },
    create(context) {
      const { sourceCode } = context;
      return {
        Declaration(node) {
          const prop = node.property.toLowerCase();
          if (!MOTION_PROPERTIES.has(prop)) return;
          const info = ancestorInfo(node, sourceCode);
          if (info.inKeyframes) return;
          if (info.media.some((m) => REDUCED_MOTION_RE.test(m))) {
            return;
          }
          const val = declValueText(node, sourceCode);
          if (SUPPRESSED_MOTION_RE.test(val)) return;
          for (const sel of info.selectors) {
            for (const pseudo of selectorPseudos(sel)) {
              const sources = animated.get(pseudo) ?? [];
              sources.push(context.filename);
              animated.set(pseudo, sources);
            }
          }
        },
      };
    },
  };
  for (const { filename, code } of sheets) {
    cssRuleReports(collector, code, { filename });
  }
  return animated;
}

function collectGatePseudos(filename, code, matchBlock) {
  const buckets = new Map();
  const collector = {
    meta: { type: "problem", schema: [] },
    create(context) {
      const { sourceCode } = context;
      return {
        Block(block) {
          const info = ancestorInfo(block, sourceCode);
          if (info.inKeyframes) return;
          const decls = block.children.filter((c) => c.type === "Declaration");
          const hasTransitionNone = decls.some(
            (d) =>
              d.property.toLowerCase() === "transition" &&
              declValueText(d, sourceCode) === "none",
          );
          const hasAnimSuppressed = decls.some((d) => {
            const prop = d.property.toLowerCase();
            const val = declValueText(d, sourceCode);
            return (
              (prop === "animation" && val === "none") ||
              (prop === "animation-duration" && /^0\.01ms$/.test(val))
            );
          });
          if (!hasTransitionNone || !hasAnimSuppressed) return;
          const important = decls.every((d) => Boolean(d.important));
          for (const sel of info.selectors) {
            const bucket = matchBlock({ info, sel, important });
            if (!bucket) continue;
            let set = buckets.get(bucket);
            if (!set) {
              set = new Set();
              buckets.set(bucket, set);
            }
            for (const pseudo of selectorPseudos(sel)) set.add(pseudo);
          }
        },
      };
    },
  };
  cssRuleReports(collector, code, { filename });
  return buckets;
}

function uncoveredMotionPseudos(sheets, gates) {
  const animated = collectAnimatedPseudos(sheets);
  const covered = new Map([
    ...collectGatePseudos(
      gates.state.filename,
      gates.state.code,
      ({ info, sel, important }) => {
        if (!info.media.some((m) => REDUCED_MOTION_RE.test(m))) {
          return null;
        }
        if (important && sel.includes(".lf-chrome") && sel.includes(".lf-ui")) {
          return "browser/state.css (reduced-motion chrome/ui)";
        }
        if (!important && !sel.includes(".lf-chrome")) {
          return "browser/state.css (reduced-motion document)";
        }
        return null;
      },
    ),
    ...collectGatePseudos(
      gates.base.filename,
      gates.base.code,
      ({ sel, important }) => {
        if (!important || !sel.includes("body:not([data-lf-presented])")) return null;
        return sel.includes("~ .lf-chrome")
          ? "browser/base.css (pre-presentation chrome)"
          : "browser/base.css (pre-presentation document)";
      },
    ),
    ...collectGatePseudos(
      gates.shadow.filename,
      gates.shadow.code,
      ({ info, important }) => {
        if (
          !important ||
          !info.containers.some((c) => c.includes("--lf-before-presentation: 1"))
        ) {
          return null;
        }
        return "browser/styles/shadow-leading.css (pre-presentation shadow)";
      },
    ),
  ]);
  const expectedGates = [
    "browser/state.css (reduced-motion document)",
    "browser/state.css (reduced-motion chrome/ui)",
    "browser/base.css (pre-presentation document)",
    "browser/base.css (pre-presentation chrome)",
    "browser/styles/shadow-leading.css (pre-presentation shadow)",
  ];
  const gaps = [];
  for (const pseudo of [...animated.keys()].sort()) {
    for (const gate of expectedGates) {
      if (!covered.get(gate)?.has(pseudo)) {
        gaps.push(
          `${gate} missing ${pseudo} (add any engine-specific pseudo-element in a rule of its own so other engines do not drop the shared selector list)`,
        );
      }
    }
  }
  return { animated: [...animated.keys()].sort(), gaps };
}

test("global reduced-motion and pre-presentation gates cover every animated pseudo-element", () => {
  const shippedSheets = SHIPPED_CSS_FILES.map((filename) => ({
    filename,
    code: fs.readFileSync(filename, "utf8"),
  }));
  const readGate = (rel) => {
    const filename = file(rel);
    return { filename, code: fs.readFileSync(filename, "utf8") };
  };
  const shippedGates = {
    state: readGate("browser/state.css"),
    base: readGate("browser/base.css"),
    shadow: readGate("browser/styles/shadow-leading.css"),
  };

  const { animated, gaps } = uncoveredMotionPseudos(shippedSheets, shippedGates);
  assert.deepEqual(animated, [
    "::after",
    "::backdrop",
    "::before",
    "::details-content",
  ]);
  assert.deepEqual(gaps, []);

  // Fault controls: a new animated pseudo-element (including under
  // `prefers-reduced-motion: no-preference`) or a dropped gate selector must fail,
  // while adding a pseudo-element in its own rule in a gate satisfies coverage.
  const synthetic = uncoveredMotionPseudos(
    [
      ...shippedSheets,
      {
        filename: pkgSheet,
        code: "@media (prefers-reduced-motion: no-preference) { .probe::marker { transition: color var(--lf-motion-mark); } }",
      },
    ],
    shippedGates,
  );
  assert.equal(synthetic.gaps.length, 5);
  assert.ok(synthetic.gaps.every((gap) => gap.includes("missing ::marker")));

  const missingDetails = uncoveredMotionPseudos(shippedSheets, {
    ...shippedGates,
    state: {
      ...shippedGates.state,
      code: shippedGates.state.code.replaceAll("details::details-content", "details"),
    },
  });
  assert.equal(missingDetails.gaps.length, 1);
  assert.match(
    missingDetails.gaps[0],
    /^browser\/state\.css \(reduced-motion document\) missing ::details-content\b/,
  );

  const separateRule = uncoveredMotionPseudos(shippedSheets, {
    ...shippedGates,
    shadow: {
      ...shippedGates.shadow,
      code: shippedGates.shadow.code.replace(
        "details::details-content {",
        "details { animation: none !important; transition: none !important; }\n      details::details-content {",
      ),
    },
  });
  assert.deepEqual(separateRule.gaps, []);
});
