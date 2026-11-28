/* Which command a letter reaches while the Go-to sequence is armed (go-to-sequence.js,
   dispatched through dispatch.js). Every letter of the hint alphabet is the sequence's
   while it stands, so a letter no hint names now, such as one a scene refresh retired,
   is reported as a miss and never falls through to the page command it names when the
   sequence is not armed. The hint session's own handling of the letter is
   hint-session.test.mjs's. */

import assert from "node:assert/strict";
import test from "node:test";

import { createGoToSequence } from "/runtime/panel/page-keys/go-to-sequence.js";
import { dispatchKey } from "/runtime/dom/keyboard/dispatch.js";
import { pageCommand } from "/runtime/dom/keyboard/register.js";
import { liveEl } from "/runtime/transport/notifications.js";
import { applicationState } from "/runtime/state/semantic-state.js";

applicationState.setPhase("ready");

// A page command on a letter of the hint alphabet, as `e` opens reactions on a page.
const reacted = [];
pageCommand({
  id: "reaction.open",
  keys: ["e"],
  touch: false,
  title: "react",
  description: "React to what you stand on",
  run: () => reacted.push("e"),
});

// The floating panel's doors, none standing open.
const door = { shows: () => false, press: () => {} };
const goTo = createGoToSequence({
  doors: {
    threads: door,
    queue: door,
    agent: { ...door, name: () => "On Agent" },
    leaves: door,
  },
  heldByStance: () => false,
  openPageMap: () => {},
  directDestinations: () => [],
  scrollToElement: () => {},
  leavesOffered: () => false,
  placeThreadEdge: () => {},
  // A page with nowhere to scroll, so no jump stands.
  readingStepAt: () => null,
});

const press = (key) =>
  dispatchKey(new window.KeyboardEvent("keydown", { key, cancelable: true }));

test("a letter is the page command's until Go-to is armed, then a hint miss that leaves the sequence standing", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  assert.equal(press("e"), true);
  assert.deepEqual(reacted, ["e"]);
  reacted.length = 0;

  assert.equal(press("g"), true);
  assert.equal(goTo.goToSequenceActive(), true);
  t.after(() => goTo.setGoToSequence(false));

  assert.equal(press("e"), true);
  t.mock.timers.tick(30);
  assert.equal(liveEl.textContent, "No hint e. The current hints are unchanged.");
  assert.deepEqual(reacted, []);
  assert.equal(goTo.goToSequenceActive(), true);
});
