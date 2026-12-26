/* What `architecture/current-location-reads` refuses: a raw reading of focus outside
   dom/focus-targets.js (eslint.config.mjs). */

import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { currentLocationReadsRule } from "../../.config/eslint.config.mjs";
import { ruleReports } from "./lint-rule.mjs";

const runtime = (name) =>
  fileURLToPath(new URL(`../../browser/runtime/${name}`, import.meta.url));

// How many times the rule reports on `code` in `file`.
const reports = (code, file = runtime("probe.js")) =>
  ruleReports(currentLocationReadsRule, code, {
    filename: file,
    options: [["browser/runtime/dom/focus-targets.js"]],
  }).length;

test("a raw reading of the document's focus is refused outside the owner", () => {
  assert.equal(reports("const at = document.activeElement;"), 1);
  assert.equal(reports("if (box.contains(document.activeElement)) go();"), 1);
  assert.equal(
    reports("const at = document.activeElement;", runtime("dom/focus-targets.js")),
    0,
  );
});

test("a shadow root's or another document's reading is refused too", () => {
  for (const code of [
    "const at = this.shadowRoot.activeElement;",
    "const at = this.getRootNode().activeElement;",
    "const at = node.ownerDocument.activeElement;",
  ])
    assert.equal(reports(code), 1, code);
});

test("a frame's own document is its page's question", () => {
  for (const code of [
    "const at = frame.contentDocument.activeElement;",
    "const at = focused(readAtom, document);",
  ])
    assert.equal(reports(code), 0, code);
});

test("whether the user stands in a scope is currentLocationIn's question", () => {
  assert.equal(reports("if (panel.contains(focused(readAtom))) go();"), 1);
  assert.equal(reports("if (panel.contains(focused(readAtom, document))) go();"), 1);
  assert.equal(reports("if (currentLocationIn(readAtom, panel)) go();"), 0);
  assert.equal(reports("if (panel.contains(node)) go();"), 0);
});
