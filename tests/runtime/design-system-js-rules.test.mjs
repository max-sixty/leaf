/* Fault controls for the JS/TS design-system rules in `.config/eslint-js-rules.mjs`. */

import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  controlsByRoleRule,
  kernelSelectorBoundariesJsRule,
  layoutStyleIsolationJsRule,
  motionPlaysRule,
  pressRoleRule,
} from "../../.config/eslint-js-rules.mjs";
import { ruleReports } from "./lint-rule.mjs";

const file = (rel) => fileURLToPath(new URL(`../../${rel}`, import.meta.url));
const runtimeFile = file("browser/runtime/probe.js");
const pkgFile = file("packages/example/widgets/lf-example.js");

test("press-role admits dressed presses and refuses undressed templates, DOM buttons, copy controls and Effect UI views", () => {
  const dressed = `
    { class M { #copyControl() { return copyControl("lf-x", { role: "symbol" }); } go() { this.#copyControl(); } } }
    { html\`<button \${offeredAction("word", "lf-x")}>\`; }
    { offerActionElement(document.createElement("button"), "symbol"); }
    { copyControl("lf-x", { role: "symbol" }); }
    { copyControl("lf-x", { trigger: true }); }
    { const button = document.createElement("button"); offerActionElement(button, "word", "lf-x"); }
    { html\`<button class=\${\`\${actionClass("word", "lf-x")} lf-ui\`}>\`; }
    { selectableOffer("button", "lf-x", undefined, "row"); }
    { selectableOffer("tab", "own-face"); }
    { const ok = h.button.attrs(pressAttributes("word", "lf-go")).children("Go"); }
    { const branched = (flag ? h.button.onMount(x) : h.button).attrs(pressAttributes("inline")); }
    { const M = Mount.make("M", {}, (btn) => { offerActionElement(btn, "symbol"); }); const mounted = h.button.onMount(M()); }
    { const mouse = event.button === 0; }
  `;
  assert.deepEqual(ruleReports(pressRoleRule, dressed, { filename: pkgFile }), []);

  for (const undressed of [
    `{ document.createElement ("button"); }`,
    `{ html\`<div role = "button" class="lf-grip">\`; }`,
    `{ html\`<div role=\${"button"} class="lf-grip">\`; }`,
    `{ html\`<button class="own-face">\`; }`,
    `{ offer("button", "own-face"); }`,
    `{ const grip = offer("span", "lf-grip"); grip.setAttribute("role", "button"); }`,
    `{ let button = document.createElement("button"); offerActionElement(button, "word", "lf-old"); button = document.createElement("button"); }`,
    `{ selectableOffer("button", "own-face"); }`,
    `{ const bare = h.button.class("lf-raw").children("Go"); }`,
    `{ const bareRole = h.div.attr("role", "button").children("Go"); }`,
  ]) {
    assert.ok(
      ruleReports(pressRoleRule, undressed, { filename: pkgFile }).length >= 1,
      undressed,
    );
  }
});

test("controls-by-role refuses spelling ACTION_FACES classes outside control-faces.js", () => {
  assert.equal(
    ruleReports(controlsByRoleRule, 'const cls = "lf-icon-action";', {
      filename: pkgFile,
    }).length,
    1,
  );
  assert.deepEqual(
    ruleReports(controlsByRoleRule, 'const cls = "lf-custom-box";', {
      filename: pkgFile,
    }),
    [],
  );
  assert.equal(
    ruleReports(
      controlsByRoleRule,
      '/* Roles:\n   - `word`: words */\nconst ACTION_FACES = { symbol: "lf-icon-action" };\n',
      { filename: file("browser/runtime/lib/control-faces.js") },
    ).length,
    1,
  );
});

test("kernel-selector-boundaries refuses package tags and coined classes in DOM queries", () => {
  assert.deepEqual(
    ruleReports(
      kernelSelectorBoundariesJsRule,
      'document.querySelector(".lf-tag.warn"); el.closest("svg.lf-drawing .box");',
      { filename: runtimeFile },
    ),
    [],
  );
  assert.equal(
    ruleReports(kernelSelectorBoundariesJsRule, 'document.querySelector("lf-toc");', {
      filename: runtimeFile,
    }).length,
    1,
  );
  assert.equal(
    ruleReports(kernelSelectorBoundariesJsRule, 'el.closest(".button");', {
      filename: runtimeFile,
    }).length,
    1,
  );
});

test("layout-style-isolation refuses Layout and density classes outside their owners", () => {
  assert.equal(
    ruleReports(layoutStyleIsolationJsRule, 'el.closest(".layout-column");', {
      filename: pkgFile,
    }).length,
    1,
  );
  assert.deepEqual(
    ruleReports(layoutStyleIsolationJsRule, 'el.closest(".layout-column");', {
      filename: file("browser/runtime/annotations/annotation-overlay/margin-layout.js"),
    }),
    [],
  );
  assert.equal(
    ruleReports(
      layoutStyleIsolationJsRule,
      'el.classList.contains("density-working");',
      {
        filename: runtimeFile,
      },
    ).length,
    1,
  );
});

test("motion-plays keeps prefers-reduced-motion in dom/motion.ts and routes gates through motionPlays()", () => {
  assert.deepEqual(
    ruleReports(motionPlaysRule, "function f() { if (!motionPlays()) return; }", {
      filename: runtimeFile,
    }),
    [],
  );
  assert.deepEqual(
    ruleReports(
      motionPlaysRule,
      'const p = matchMedia("(prefers-reduced-motion: reduce)"); const r = reducedMotion();',
      { filename: file("browser/runtime/dom/motion.js") },
    ),
    [],
  );
  assert.deepEqual(
    ruleReports(motionPlaysRule, "const state = { reduced_motion: reducedMotion() };", {
      filename: file("browser/runtime/panel/user-view.js"),
    }),
    [],
  );
  assert.equal(
    ruleReports(
      motionPlaysRule,
      'matchMedia("(prefers-reduced-motion: reduce)").matches;',
      { filename: runtimeFile },
    ).length,
    1,
  );
  assert.equal(
    ruleReports(motionPlaysRule, "function f() { if (reducedMotion()) return; }", {
      filename: runtimeFile,
    }).length,
    1,
  );
});
