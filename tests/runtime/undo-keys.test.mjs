/* Undo's key follows the state its row reads through `get`: it runs while there is a
   gesture to take back (records/undo.js). */
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { readAtom } from "/runtime/base/state-atom.js";
import { keyReading } from "/runtime/dom/keyboard/shown-keys.js";
import { UndoKeys } from "/runtime/records/undo.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { servedState } from "../served.mjs";
import { hostKeyboard } from "./keyboard-host.mjs";

test("Undo's key runs while there is a gesture to take back", async (t) => {
  const event = {
    kind: "action",
    id: "e1",
    seq: 1,
    widget: "choice",
    verb: "decide",
    detail: {},
    revision: 1,
  };
  applicationState.identify(1);
  applicationState.adopt(
    servedState({
      events: [event],
      browser: {
        basis: { through_seq: 1 },
        views: { 1: { basis: { through_seq: 1 }, undo: [{ event, newest: true }] } },
      },
    }),
  );
  await hostKeyboard(t, UndoKeys);
  // What Undo's row says it does now, as its owner reports it to the keyboard.
  const undoes = async () => {
    await setImmediate();
    return keyReading(readAtom)
      ?.input.scopes.flatMap(({ rows }) => rows)
      .find(({ command }) => command === "history.undo")?.does;
  };
  try {
    assert.equal(await undoes(), "runs");
    const pressed = new KeyboardEvent("keydown", {
      key: "z",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    assert.equal(document.body.dispatchEvent(pressed), false);
    // With nothing of Leaf's to take back, the key is the browser's.
    applicationState.adopt(
      servedState({
        taken: 1,
        browser: {
          basis: { through_seq: 2 },
          views: { 1: { basis: { through_seq: 2 }, undo: [] } },
        },
      }),
    );
    assert.equal(await undoes(), "unavailable");
  } finally {
    applicationState.adopt(servedState());
  }
});
