/* The reactions `e` raises in the margin: a raise that fails leaves nothing behind.
   Asked over happy-dom's focus and inline `display`, since it lays nothing out, gives
   `hidden` no style and draws no popover. */

import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { Atom } from "/vendor/effect-ui.js";

const { createReactionController } = await import("/runtime/annotations/reactions.js");
const { marginRaise } =
  await import("/runtime/annotations/composing/anchored-comment-box.js");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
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
    hideAnchoredCommentBox: () => {},
    showFab: (...args) => hooks.showFab(...args),
    showFabOptions: () => {},
    syncResponseOptions: () => {},
    updateFab: () => {},
    fabReturnPlaces: () => [],
  },
  commentTarget: () => null,
  designModeActive: () => false,
});
reactions.buildReactBar({
  withdrawReaction: () => Promise.resolve(true),
  postReaction: () => Promise.resolve(true),
});

test("failing to open margin reaction options neither leaks the bar's raise nor marks it again", async () => {
  applicationState.setPhase("ready");
  document.body.replaceChildren();
  const target = document.createElement("p");
  target.id = "p1";
  document.body.append(target);
  // The bar draws `data-lf-margin-raised` while the margin holds its reactions raised
  // (anchored-comment-box.js, `marginRaise`), so each change of that is a write there.
  const writes = [];
  const raised = Atom.make((get) => get(marginRaise.atom) !== null);
  const stop = documentRuntime.registry.subscribe(raised, (up) => writes.push(up));
  let openResult = null;
  hooks = {
    openMarginEntryOptions: () => openResult,
    fabAnchorAt: () => ({ element: "p1" }),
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
