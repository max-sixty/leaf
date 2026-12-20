/* A press that shows a symbol names its action, so one action shows one symbol on
 * every surface (browser/AGENTS.md, "Controls are few and quiet"). */
import assert from "node:assert/strict";
import test from "node:test";
import { offerAction } from "/runtime/lib/controls.js";

const symbolOf = (control) =>
  [...control.querySelectorAll(":scope > svg")].map((svg) => svg.dataset.lfIcon);
test("a symbol shows its action's symbol and says its name unless its label says more", () => {
  const retry = offerAction("symbol", "", undefined, { action: "retry" });
  assert.deepEqual(symbolOf(retry), ["retry"]);
  assert.equal(retry.getAttribute("aria-label"), "Retry");
  // No view draws it a tooltip, so the browser's own says its word.
  assert.equal(retry.getAttribute("title"), "Retry");
  const named = offerAction("symbol", "", "Retry loading the file", {
    action: "retry",
  });
  assert.equal(named.getAttribute("aria-label"), "Retry loading the file");
  assert.deepEqual(symbolOf(named), ["retry"]);
  // Undo and Discard share the U-turn; the action, not the icon, is what a press names.
  assert.deepEqual(
    symbolOf(offerAction("mark", "", undefined, { action: "discard" })),
    ["undo"],
  );
});

test("a press can't show a symbol without naming one of Leaf's actions", () => {
  assert.throws(() => offerAction("symbol", "", "Retry"), /names the action/);
  assert.throws(
    () => offerAction("symbol", "", undefined, { action: "spin" }),
    // The refusal names the choices, so a module that guessed a name finds the one
    // it meant.
    /Unknown Leaf action: spin\. Leaf's actions are accept, .*\bretry\b/,
  );
  assert.throws(
    () => offerAction("word", "", "Go", { action: "next" }),
    /shows no action's symbol/,
  );
  // Words stay the author's: a page's own Done may be a word.
  assert.equal(offerAction("word", "", "Done").textContent, "Done");
});
