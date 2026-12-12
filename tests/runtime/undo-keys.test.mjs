/* Undo's key follows the state its row reads through `get`: it can't run while a reading
   is being presented, and runs once it is (records/undo.js). */
import assert from "node:assert/strict";
import test from "node:test";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import { OutsideScopes } from "/runtime/dom/keyboard/outside-keys.js";
import { createUndo } from "/runtime/records/undo.js";
import { applicationState } from "/runtime/state/semantic-state.js";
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
  const presenting = createStateAtom(true);
  createUndo({
    post: () => Promise.resolve(null),
    stateApplying: (get) => get(presenting.atom),
    unaccountedGesture: () => false,
  });
  const { registry } = documentRuntime;
  const stop = registry.mount(OutsideScopes.atom);
  // What Undo's row says it does now, as its owner reports it.
  const undoes = () =>
    registry
      .get(OutsideScopes.atom)
      .flatMap(({ rows }) => rows)
      .find(({ command }) => command === "history.undo")?.does;
  try {
    assert.notEqual(undoes(), "runs");
    presenting.set(false);
    assert.equal(undoes(), "runs");
  } finally {
    stop();
    presenting.dispose();
    applicationState.adopt(servedState());
  }
});
