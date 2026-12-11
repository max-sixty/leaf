/* Where putting a reply's reaction choices away hands the user back.

   The close names its candidates, the bar's field, the control the press stood the user
   on, and the list's trigger, and hands the user to the first the close leaves in place.
   Asked over happy-dom's focus and inline `display`, since it lays nothing out, gives
   `hidden` no style and draws no popover. */

import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { readAtom } from "/runtime/base/state-atom.js";

const { createReactionController } = await import("/runtime/annotations/reactions.js");
const { fabBar } = await import("/runtime/annotations/composing/selection.js");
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

test("failing to open margin reaction options neither leaks data-lf-margin-raised nor writes unchanged attributes", async () => {
  applicationState.setPhase("ready");
  document.body.replaceChildren();
  const target = document.createElement("p");
  target.id = "p1";
  document.body.append(target, fabBar);
  fabBar.removeAttribute("data-lf-margin-raised");
  const writes = [];
  const observer = new MutationObserver((records) => {
    for (const r of records)
      writes.push([r.oldValue, r.target.getAttribute(r.attributeName)]);
  });
  observer.observe(fabBar, {
    attributes: true,
    attributeFilter: ["data-lf-margin-raised"],
    attributeOldValue: true,
  });
  let openResult = null;
  hooks = {
    openMarginEntryOptions: () => openResult,
    fabAnchorAt: () => ({ section: "p1" }),
    fabTargetAt: () => target,
    showFab: () => {},
  };
  try {
    // When openMarginEntryOptions returns null, data-lf-margin-raised must not stick
    // on fabBar (which would leave .lf-fab-bar hidden with display: none) and must not
    // be written at all.
    reactions.setReact(true);
    reactions.setReact(true);
    await Promise.resolve();
    assert.equal(fabBar.hasAttribute("data-lf-margin-raised"), false);
    assert.deepEqual(writes, []);

    // When openMarginEntryOptions succeeds, data-lf-margin-raised is set once and
    // removed on close with no unchanged writes.
    openResult = () => {};
    reactions.setReact(true);
    await Promise.resolve();
    assert.equal(fabBar.getAttribute("data-lf-margin-raised"), "1");
    reactions.setReact(false);
    await Promise.resolve();
    assert.equal(fabBar.hasAttribute("data-lf-margin-raised"), false);
    assert.deepEqual(writes, [
      [null, "1"],
      ["1", null],
    ]);
  } finally {
    observer.disconnect();
    fabBar.remove();
    fabBar.removeAttribute("data-lf-margin-raised");
  }
});
