/* What Undo says it took back for a widget's action: the words its widget gave it, else
   its verb's own name (records/undo.js, `said`). */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { applicationState } from "/runtime/state/semantic-state.js";
import { noticeReadingAtom } from "/runtime/transport/notifications.js";
import { makeUndo } from "/runtime/records/undo.js";
import { answering } from "./acts.mjs";
import { servedState } from "../served.mjs";
import { readAtom } from "/runtime/base/state-atom.js";
import "./first-answer.mjs";

test("Undo says what the widget called an action, else its verb", async () => {
  applicationState.identify(1);
  const { withdraw } = answering(makeUndo, { post: () => Promise.resolve({}) });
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
  const undone = async (event, taken) => {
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
    return String(readAtom(noticeReadingAtom).message);
  };
  assert.match(await undone(event, 1), /^Undone: recorded “set” /);
  assert.match(
    await undone({ ...event, says: "Set the level to 7" }, 2),
    /^Undone: Set the level to 7 /,
  );
});
