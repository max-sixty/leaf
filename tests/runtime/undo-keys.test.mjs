/* Undo's key follows the state its row reads through `get`: it can't run while a reading
   is being presented, and runs once it is (records/undo.js). */
import assert from "node:assert/strict";
import test from "node:test";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { UndoScopes } from "/runtime/records/undo.js";
import { applicationState, stateApplying } from "/runtime/state/semantic-state.js";
import { servedState } from "../served.mjs";

test("Undo's key waits while a reading is presented and stands once it is", () => {
  const event = {
    kind: "action",
    id: "e1",
    seq: 1,
    widget: "choice",
    action: "decide",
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
  stateApplying.set(true);
  const { registry } = documentRuntime;
  const stop = registry.mount(UndoScopes.atom);
  // What Undo's row says it does now, as its owner reports it.
  const undoes = () =>
    registry
      .get(UndoScopes.atom)
      .flatMap(({ rows }) => rows)
      .find(({ command }) => command === "history.undo")?.does;
  try {
    assert.notEqual(undoes(), "runs");
    stateApplying.set(false);
    assert.equal(undoes(), "runs");
  } finally {
    stop();
    stateApplying.set(false);
    applicationState.adopt(servedState());
  }
});
