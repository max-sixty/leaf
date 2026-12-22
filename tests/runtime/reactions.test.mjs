/* The reactions `e` raises in the margin: a raise the margin can't show leaves nothing
   standing, and one it shows stands until a close marks it closing. Asked over
   happy-dom's focus, since it lays nothing out and draws no margin. */

import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";

const { putAwayReactions, reactionsLayer } =
  await import("/runtime/annotations/reactions.js");
const { standOverlay } = await import("/runtime/annotations/overlay.js");
const {
  closeReactions,
  endReactions,
  marginReactions,
  raiseReactions,
  standingReactions,
} = await import("/runtime/annotations/margin-reactions.js");
const { readAtom } = await import("/runtime/base/state-atom.js");
const { applicationState } = await import("/runtime/state/semantic-state.js");
const { pageScriptsRan } = await import("/runtime/state/page-source.js");
const { registry } = await import("/runtime/state/registry.js");
const { handKey } = await import("/runtime/base/field-keys.js");
const { hostKeyboard, settled } = await import("./keyboard-host.mjs");
const { Effect, Exit, Layer, Scope } = await import("/vendor/effect-ui.js");

test("a raise the margin can't show leaves no reactions, and one it shows stands until put away", async (t) => {
  const scope = Scope.makeUnsafe();
  Effect.runSync(Layer.buildWithScope(reactionsLayer, scope));
  registry.$reactions = { emoji: ["👍"] };
  let shown = false;
  standOverlay({
    margin: {
      closeCard: () => {},
      reactionsShown: () => shown,
      returnToCovered: () => {},
      marginEntryContextContains: () => false,
    },
  });
  t.after(() => {
    Effect.runSync(Scope.close(scope, Exit.void));
    standOverlay(null);
    endReactions();
    pageScriptsRan.set(false);
    delete registry.$reactions;
  });
  applicationState.setPhase("ready");
  pageScriptsRan.set(true);
  document.body.replaceChildren();
  const target = document.createElement("p");
  target.id = "p1";
  target.tabIndex = 0;
  document.body.append(target);
  target.focus();
  await hostKeyboard(t);
  const raise = async () => {
    handKey(new window.KeyboardEvent("keydown", { key: "e", cancelable: true }));
    await settled();
  };
  await raise();
  assert.equal(marginReactions.peek(), null);

  shown = true;
  await raise();
  assert.equal(readAtom(standingReactions)?.target, target);
  // A user at nowhere is owed the way back.
  target.blur();
  await settled();
  putAwayReactions(true);
  assert.equal(readAtom(standingReactions), null);
  assert.deepEqual(marginReactions.peek()?.closing, { back: true });
});

test("reactions the page took out from under them go with no way back, and those a close marked go as it said", async (t) => {
  const { Atom } = await import("/vendor/effect-ui.js");
  const { MarginReactions } = await import("/runtime/annotations/reactions.js");
  const { mountChrome } = await import("/runtime/readings/effect-root.js");
  // Their target has left the page, so the reading the chrome draws them from says
  // they are leaving as the view first draws.
  const target = document.createElement("p");
  const leave = async (closing, from) => {
    raiseReactions({ anchor: { element: "gone" }, target, from });
    if (closing) closeReactions(closing.back);
    const { key } = marginReactions.peek();
    const box = document.createElement("div");
    document.body.append(box);
    const view = mountChrome(MarginReactions, box, Atom.make({ key, leaving: true }));
    t.after(() => {
      view.close();
      box.remove();
    });
    await settled();
  };
  // Where the user stood as `e` raised them, which only a close that owes it lands on.
  const from = document.createElement("button");
  document.body.append(from);
  t.after(() => {
    endReactions();
    from.remove();
  });
  await leave(null, from);
  assert.equal(marginReactions.peek(), null);
  assert.notEqual(document.activeElement, from);

  await leave({ back: true }, from);
  assert.equal(marginReactions.peek(), null);
  assert.equal(document.activeElement, from);
});
