/* Regression tests for structured CSS parsing in `.config/eslint-css-rules.mjs`. */

import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  coinedClasses,
  cssRules,
  declValueText,
  leaksPackageTag,
  splitTop,
  stripArguments,
} from "../../.config/eslint-css-rules.mjs";
import { unlayerRule } from "./dom.mjs";
import { cssRuleReports } from "./lint-rule.mjs";

const file = (rel) => fileURLToPath(new URL(`../../${rel}`, import.meta.url));
const pkgSheet = file("packages/example/defaults.css");
const stateSheet = file("browser/state.css");

const reports = (name, code, { filename = pkgSheet, options = [] } = {}) =>
  cssRuleReports(cssRules[name], code, { filename, options });

test("comment stripping and declValueText keep comment-like text inside strings intact", () => {
  const seen = [];
  const collector = {
    meta: { type: "problem", schema: [] },
    create(context) {
      return {
        Declaration(node) {
          seen.push([node.property, declValueText(node, context.sourceCode)]);
        },
      };
    },
  };
  cssRuleReports(
    collector,
    '.x { content: "/* x */"; --lf-note: /* lead */ "/* kept */" /* tail */; }',
    { filename: pkgSheet },
  );
  assert.deepEqual(seen, [
    ["content", '"/* x */"'],
    ["--lf-note", '"/* kept */"'],
  ]);
});

test("stripArguments, splitTop, coinedClasses, and leaksPackageTag respect escaped quotes and strings", () => {
  assert.equal(stripArguments('[data-x="a\\"b"] .foo'), "_ .foo");
  assert.equal(stripArguments(':not([data-x=")"]) .foo'), ":not_ .foo");
  assert.deepEqual(splitTop('[data-x="a\\" > b"] > .foo', " >+~"), [
    '[data-x="a\\" > b"]',
    ".foo",
  ]);
  assert.deepEqual(coinedClasses('[data-x="a\\"b"] .foo'), ["foo"]);
  assert.deepEqual(coinedClasses('[data-msg=".foo"] .lf-ok'), []);
  assert.deepEqual(leaksPackageTag('[data-tag="lf-toc"] .lf-ok'), []);
});

test("interface-font ignores lf- inside attribute strings and inside :not() with nested parens or strings", () => {
  const nonInterface = `
    [data-msg="lf-foo"] { font-size: 13px; }
    :not([data-x=")"], .lf-foo) .body { font-size: 13px; }
    kbd:where(:not(.lf-key-badge, :is(th, td) *)) { font-size: 13px; }
  `;
  assert.deepEqual(reports("interface-font", nonInterface), []);

  const stillInterface = `
    :not([data-x=")"]) .lf-foo { font-size: 13px; }
  `;
  assert.equal(reports("interface-font", stillInterface).length, 1);
});

test("no-rounded-side-edge catches trailing inset box-shadow stripes and allows transparent borders", () => {
  assert.equal(
    reports(
      "no-rounded-side-edge",
      ".bad { box-shadow: 3px 0 0 var(--lf-accent) inset; border-radius: var(--lf-r); }",
    ).length,
    1,
  );
  assert.equal(
    reports(
      "no-rounded-side-edge",
      ".bad { box-shadow: var(--lf-accent) 0 3px 0 inset; border-radius: 4px; }",
    ).length,
    1,
  );
  assert.equal(
    reports(
      "no-rounded-side-edge",
      ".bad { border-left: var(--lf-w, 3px) solid var(--lf-accent); border-radius: var(--lf-r); }",
    ).length,
    1,
  );
  assert.deepEqual(
    reports(
      "no-rounded-side-edge",
      ".ok { box-shadow: 3px 0 0 var(--lf-accent); border-radius: var(--lf-r); }" +
        ".blur { box-shadow: 3px 0 4px var(--lf-accent) inset; border-radius: var(--lf-r); }" +
        ".zero { border-left: 3px solid var(--lf-accent); border-radius: 0 / 0; }",
    ),
    [],
  );
});

test("reduced-motion-owner distinguishes negated prefers-reduced-motion: reduce queries", () => {
  const negated = `
    @media not (prefers-reduced-motion: reduce) { .a { animation: none; } }
    @media not screen and (prefers-reduced-motion: reduce) { .b { animation: none; } }
    @media screen and (not (prefers-reduced-motion: reduce)) { .c { animation-name: none; } }
  `;
  assert.deepEqual(
    reports("reduced-motion-owner", negated, { filename: stateSheet }),
    [],
  );

  const positive = `
    @media (prefers-reduced-motion: reduce) { .a { animation: none; } }
    @media screen and (prefers-reduced-motion: reduce) { .b { animation-name: none; } }
    @media not (not (prefers-reduced-motion: reduce)) { .c { animation: none; } }
  `;
  assert.equal(
    reports("reduced-motion-owner", positive, { filename: stateSheet }).length,
    3,
  );
});

test("runtime dom.mjs unlayers anonymous and dotted @layer blocks without altering strings, comments, or layer statements", () => {
  assert.equal(
    unlayerRule("@layer { .anon { color: red; } }"),
    "@media all { .anon { color: red; } }",
  );
  assert.equal(
    unlayerRule("@layer a.b { .dotted { color: blue; } }"),
    "@media all { .dotted { color: blue; } }",
  );
  assert.equal(
    unlayerRule('/* @layer c { */ .str { content: "@layer d {"; }'),
    '/* @layer c { */ .str { content: "@layer d {"; }',
  );
  assert.equal(unlayerRule("@layer base, theme;"), "@layer base, theme;");

  const sheet = new CSSStyleSheet();
  sheet.insertRule("@layer { .anon { color: red; } }", 0);
  sheet.insertRule("@layer a.b { .dotted { color: blue; } }", 1);
  sheet.insertRule("/* @layer c { */ .comment { color: green; }", 2);
  assert.equal(sheet.cssRules.length, 3);
  assert.match(sheet.cssRules[0].cssText, /\.anon/);
  assert.match(sheet.cssRules[1].cssText, /\.dotted/);
  assert.match(sheet.cssRules[2].cssText, /\.comment/);
});
