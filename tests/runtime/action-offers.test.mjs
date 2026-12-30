/* A press that shows a symbol names its action, so one action shows one symbol on
 * every surface (browser/AGENTS.md, "Controls are few and quiet"). */
import assert from "node:assert/strict";
import test from "node:test";
import { HtmlLocator } from "effect/ui/html/testing";
import { Html, Schema } from "/vendor/effect-ui.js";
import { actionPress } from "/runtime/lib/controls.js";
import { sceneTest } from "./effect-test.mjs";

/** Inspect the button `actionPress` renders in an `HtmlScene` for `args` after `h`. */
function withPress(args, check = () => {}) {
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
  sceneTest(Press, {}, (s) => {
    if (refused) throw refused;
    check(s, s.get(HtmlLocator.role("button")));
  });
}
const symbolsOf = (button) =>
  button.children
    .filter((child) => child.tag === "svg")
    .map((svg) => svg.attrs["data-lf-symbol"]);

test("a symbol shows its action's symbol and says its name unless its label says more", () => {
  withPress(["symbol", "", undefined, { action: "retry" }], (_s, retry) => {
    assert.deepEqual(symbolsOf(retry), ["retry"]);
    assert.equal(retry.attrs["aria-label"], "Retry");
  });
  withPress(
    ["symbol", "", "Retry loading the file", { action: "retry" }],
    (_s, named) => {
      assert.equal(named.attrs["aria-label"], "Retry loading the file");
      assert.deepEqual(symbolsOf(named), ["retry"]);
    },
  );
  // Undo and Discard share the U-turn; the action, not the icon, is what a press names.
  withPress(["mark", "", undefined, { action: "discard" }], (_s, discard) => {
    assert.deepEqual(symbolsOf(discard), ["undo"]);
  });
});

test("a press can't show a symbol without naming one of Leaf's actions", () => {
  assert.throws(() => withPress(["symbol", "", "Retry"]), /names the action/);
  assert.throws(
    () => withPress(["symbol", "", undefined, { action: "spin" }]),
    // The refusal names the choices, so a module that guessed a name finds the one
    // it meant.
    /Unknown Leaf action: spin\. Leaf's actions are accept, .*\bretry\b/,
  );
  assert.throws(
    () => withPress(["word", "", undefined, { action: "next" }]),
    /shows no action's symbol/,
  );
});
