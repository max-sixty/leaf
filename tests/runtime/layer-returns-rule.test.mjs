/* What `architecture/layer-returns` admits as a layer's return (eslint.config.mjs).

   A hand-back stands only in a landing's own synchronous body, `handOn`'s `land`, and a
   return written out by hand after a hide is a layer return. */

import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { layerReturnsRule } from "../../eslint.config.mjs";
import { ruleReports } from "./lint-rule.mjs";

const filename = fileURLToPath(
  new URL("../../browser/runtime/probe.js", import.meta.url),
);

// How many times the rule reports on `code`.
const reports = (code) => ruleReports(layerReturnsRule, code, { filename }).length;

test("a landing's own body may hand the user back", () => {
  for (const code of [
    "handOn(get, dialog, () => handBack(a));",
    "handOn(get, null, open && (() => handBack(a)));",
    "Effect.gen(function* () { yield* handOn(get, dialog, () => (b ? go(b) : handBack(a))); });",
    "function f(d, a) { d.close(); handOn(get, null, () => focusDestination(a, 'return')); }",
    "focusDestination(a, 'return');",
    "box.addEventListener('x', () => box.hidePopover()); focusDestination(a, 'return');",
  ])
    assert.equal(reports(code), 0, code);
});

test("a return anywhere else is refused", () => {
  for (const code of [
    "export const landOnThing = (a) => handBack(a);",
    "close(hide, () => handBack(a));",
    "handOn(get, dialog, handBack(a));",
    "handOn(get, dialog, () => nextRender(() => handBack(a)));",
    "handOn(get, () => handBack(a), dialog);",
    "handOn(get, dialog, async () => { await null; handBack(a); });",
    "import { handBack as back } from './focus.js'; back(a);",
    "run(handBack);",
    "function f(d, a) { d.close(); focusDestination(a, 'return'); }",
    "function f(b, a) { b.hidden = true; if (a) focusDestination(a, 'return'); }",
    "import { focusDestination as put } from './focus.js';" +
      " function f(b, a) { b.style.display = 'none'; put(a, 'return'); }",
  ])
    assert.equal(reports(code), 1, code);
});
