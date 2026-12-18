/* The reactions `e` raises in the margin: a raise the margin can't show leaves nothing
   standing, and one it shows stands until a close marks it closing. Asked over
   happy-dom's focus, since it lays nothing out and draws no margin. */

import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";

const { createReactionController } = await import("/runtime/annotations/reactions.js");
const { marginReactions, standingReactions } =
  await import("/runtime/annotations/composing/anchored-comment-box.js");
const { readAtom } = await import("/runtime/base/state-atom.js");
const { applicationState } = await import("/runtime/state/semantic-state.js");

// `createReactionController` registers page-wide reaction commands once per document.
let hooks = {
  reactionsShown: () => false,
  boxAnchorAt: () => null,
  boxTargetAt: () => null,
};
const reactions = createReactionController({
  closeCard: () => {},
  reactionsShown: () => hooks.reactionsShown(),
  returnToCovered: () => {},
  response: {
    boxAnchorAt: () => hooks.boxAnchorAt(),
    boxTargetAt: () => hooks.boxTargetAt(),
    hasPageSelectionTarget: () => false,
    closeBox: () => {},
    putAwayBox: () => {},
    showBox: () => {},
    showBoxOptions: () => {},
    syncResponseOptions: () => {},
    updateBox: () => {},
  },
  commentTarget: () => null,
  designModeActive: () => false,
});
reactions.buildReactBox({
  withdrawReaction: () => Promise.resolve(true),
  postReaction: () => Promise.resolve(true),
});

test("a raise the margin can't show leaves no reactions, and one it shows stands until put away", () => {
  applicationState.setPhase("ready");
  document.body.replaceChildren();
  const target = document.createElement("p");
  target.id = "p1";
  document.body.append(target);
  hooks = {
    reactionsShown: () => false,
    boxAnchorAt: () => ({ element: "p1" }),
    boxTargetAt: () => target,
  };
  try {
    reactions.setReact(true);
    assert.equal(marginReactions.peek(), null);
    assert.equal(reactions.isReactArmed(), false);

    hooks.reactionsShown = () => true;
    reactions.setReact(true);
    assert.equal(readAtom(standingReactions)?.target, target);
    assert.equal(reactions.isReactArmed(), true);
    reactions.setReact(false);
    assert.equal(readAtom(standingReactions), null);
    assert.deepEqual(marginReactions.peek()?.closing, { back: true });
  } finally {
    marginReactions.set(null);
  }
});
