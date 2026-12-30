/* What Undo says it took back for a widget's action: the words its widget gave it, else
   its verb's own name (records/undo.js, `said`); and that the folded icon's peek leaves
   that notice out, since the widget shows what its own undo took back beside it
   (panel/field.js, `SHOWN_FOLDED`). */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { applicationState } from "/runtime/state/semantic-state.js";
import { noticeReadingAtom } from "/runtime/transport/notifications.js";
import { makeUndo } from "/runtime/records/undo.js";
import { passing } from "/runtime/panel/field.js";
import { answering } from "./acts.mjs";
import { servedState } from "../served.mjs";
import { readAtom } from "/runtime/base/state-atom.js";
import "./first-answer.mjs";

const event = {
  kind: "action",
  widget: "detail",
  verb: "set",
  detail: { value: "7" },
  revision: 1,
  attempt: "set-detail",
  id: "e1",
  seq: 1,
  ts: "2026-11-27T00:00:00Z",
};

// A widget's own Undo of `event`: `withdraw` with its default `about`.
const undone = async (event, taken) => {
  applicationState.identify(1);
  const { withdraw } = answering(makeUndo, { post: () => Promise.resolve({}) });
  applicationState.adopt(
    servedState({
      taken,
      browser: {
        basis: { through_seq: 1 },
        views: {
          1: { basis: { through_seq: 1 }, undo: [{ event, newest: true }] },
        },
      },
    }),
  );
  await withdraw(event);
  return readAtom(noticeReadingAtom);
};

test("Undo says what the widget called an action, else its verb", async () => {
  assert.match(String((await undone(event, 1)).message), /^Undone: recorded “set” /);
  assert.match(
    String((await undone({ ...event, summary: "Set the level to 7" }, 2)).message),
    /^Undone: Set the level to 7 /,
  );
});

test("the folded icon's peek stays silent over a widget's own undo", async () => {
  assert.equal((await undone(event, 1)).visible, true);
  assert.equal(passing(), null);
});
