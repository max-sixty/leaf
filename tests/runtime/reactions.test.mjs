/* Where putting a reply's reaction choices away hands the user back.

   The close names its candidates, the bar's field, the control the press stood the user
   on, and the list's trigger, and hands the user to the first the close leaves in place.
   Asked over happy-dom's focus and inline `display`, since it lays nothing out, gives
   `hidden` no style and draws no popover. */

import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { Atom } from "/vendor/effect-ui.js";
import { readAtom } from "/runtime/base/state-atom.js";

const { createReactionController } = await import("/runtime/annotations/reactions.js");
const { marginRaise } = await import("/runtime/annotations/composing/comment-bar.js");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { focusDestination, focused } = await import("/runtime/dom/focus.js");
const { applicationState } = await import("/runtime/state/semantic-state.js");

// `createReactionController` registers page-wide reaction commands once per document.
let hooks = {
  openMarginEntryOptions: () => null,
  fabAnchorAt: () => null,
  fabTargetAt: () => null,
  showFab: () => {},
};
const reactions = createReactionController({
  openMarginEntryOptions: (target, owner) =>
    hooks.openMarginEntryOptions(target, owner),
  response: {
    fabAnchorAt: () => hooks.fabAnchorAt(),
    fabTargetAt: () => hooks.fabTargetAt(),
    hasPageSelectionTarget: () => false,
    hideComposer: () => {},
    showFab: (...args) => hooks.showFab(...args),
    showFabOptions: () => {},
    syncResponseOptions: () => {},
    updateFab: () => {},
    fabReturnPlaces: () => [],
  },
  currentTarget: () => null,
  designModeActive: () => false,
});
reactions.buildReactBar({
  withdrawReaction: () => Promise.resolve(true),
  postReaction: () => Promise.resolve(true),
});

test("closing the choices hands the user to a trigger the close itself shows", () => {
  applicationState.setPhase("ready");
  document.body.replaceChildren();
  const opener = document.createElement("button");
  const trigger = document.createElement("button");
  [opener.id, trigger.id] = ["opener", "trigger"];
  const surface = document.createElement("div");
  const palette = document.createElement("span");
  // happy-dom has no popovers; the list's showing and hiding is the platform's.
  palette.showPopover = palette.hidePopover = () => {};
  surface.append(trigger, palette);
  document.body.append(opener, surface);
  hooks = {
    openMarginEntryOptions: () => null,
    fabAnchorAt: () => ({}),
    fabTargetAt: () => null,
    // Putting the bar back as the choices go takes the opener away and shows the trigger.
    showFab: () => {
      opener.style.display = "none";
      trigger.style.display = "";
    },
  };
  const list = reactions.registerReactSurface(surface, { palette, trigger });
  focusDestination(opener, "move");
  list.toggle();
  trigger.style.display = "none";
  focused(readAtom)?.blur();
  list.close();
  // By id: a failing comparison of happy-dom nodes never finishes printing them.
  assert.equal(focused(readAtom)?.id || focused(readAtom)?.localName, "trigger");
});

test("failing to open margin reaction options neither leaks the bar's raise nor marks it again", async () => {
  applicationState.setPhase("ready");
  document.body.replaceChildren();
  const target = document.createElement("p");
  target.id = "p1";
  document.body.append(target);
  // The bar draws `data-lf-margin-raised` while the margin holds its reactions raised
  // (comment-bar.js, `marginRaise`), so each change of that is a write there.
  const writes = [];
  const raised = Atom.make((get) => get(marginRaise.atom) !== null);
  const stop = documentRuntime.registry.subscribe(raised, (up) => writes.push(up));
  let openResult = null;
  hooks = {
    openMarginEntryOptions: () => openResult,
    fabAnchorAt: () => ({ section: "p1" }),
    fabTargetAt: () => target,
    showFab: () => {},
  };
  try {
    // When openMarginEntryOptions returns null, the bar must not stay raised, which would
    // leave it hidden, and must not be marked at all.
    reactions.setReact(true);
    reactions.setReact(true);
    await Promise.resolve();
    assert.equal(marginRaise.peek(), null);
    assert.deepEqual(writes, []);

    // When openMarginEntryOptions succeeds, the bar is raised once and lowered on close,
    // with no unchanged marks.
    openResult = () => {};
    reactions.setReact(true);
    await Promise.resolve();
    assert.notEqual(marginRaise.peek(), null);
    reactions.setReact(false);
    await Promise.resolve();
    assert.equal(marginRaise.peek(), null);
    assert.deepEqual(writes, [true, false]);
  } finally {
    stop();
    marginRaise.set(null);
  }
});
