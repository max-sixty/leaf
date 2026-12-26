/* A press that shows a symbol names its action, so one action shows one symbol on
 * every surface (browser/AGENTS.md, "Controls are few and quiet"). */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { Atom, Html, Schema } from "/vendor/effect-ui.js";
import { actionPress } from "/runtime/lib/controls.js";
import { mountChrome } from "./chrome-root.mjs";

/** The button a view draws of `actionPress`, by its arguments after `h`. */
function press(...args) {
  let refused;
  const Press = Html.component({
    name: "Press",
    props: Schema.Struct({}),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) => {
      try {
        return actionPress(h, ...args);
      } catch (error) {
        refused = error;
        return h.span;
      }
    },
  });
  const host = document.createElement("div");
  const root = mountChrome(Press, host, Atom.make({}));
  const button = host.querySelector("button")?.cloneNode(true);
  root.close();
  if (refused) throw refused;
  return button;
}
const symbolOf = (control) =>
  [...control.querySelectorAll(":scope > svg")].map((svg) => svg.dataset.lfSymbol);

test("a symbol shows its action's symbol and says its name unless its label says more", () => {
  const retry = press("symbol", "", undefined, { action: "retry" });
  assert.deepEqual(symbolOf(retry), ["retry"]);
  assert.equal(retry.getAttribute("aria-label"), "Retry");
  const named = press("symbol", "", "Retry loading the file", { action: "retry" });
  assert.equal(named.getAttribute("aria-label"), "Retry loading the file");
  assert.deepEqual(symbolOf(named), ["retry"]);
  // Undo and Discard share the U-turn; the action, not the icon, is what a press names.
  assert.deepEqual(symbolOf(press("mark", "", undefined, { action: "discard" })), [
    "undo",
  ]);
});

test("a press can't show a symbol without naming one of Leaf's actions", () => {
  assert.throws(() => press("symbol", "", "Retry"), /names the action/);
  assert.throws(
    () => press("symbol", "", undefined, { action: "spin" }),
    // The refusal names the choices, so a module that guessed a name finds the one
    // it meant.
    /Unknown Leaf action: spin\. Leaf's actions are accept, .*\bretry\b/,
  );
  assert.throws(
    () => press("word", "", undefined, { action: "next" }),
    /shows no action's symbol/,
  );
});
