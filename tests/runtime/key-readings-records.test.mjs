/* A key's availability and its row's words follow the state they read through `get`,
   with no paint of the keys: Escape's page step and the rung standing, and Undo and a
   reading's presentation. */
import assert from "node:assert/strict";
import test from "node:test";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import { live, titleOf } from "/runtime/dom/keyboard/bindings.js";
import { BACK_OUT, pageRung, pageScopes } from "/runtime/dom/keyboard/register.js";
import { createUndo } from "/runtime/records/undo.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { servedState } from "../served.mjs";

// A reading followed as a mounted atom follows it, as an element's reflection does.
function follow(read) {
  const atom = Atom.make(read);
  const stop = documentRuntime.registry.mount(atom);
  return { now: () => documentRuntime.registry.get(atom), stop };
}
// The page's own row declared as `id`.
const pageRow = (id) =>
  pageScopes()
    .flatMap((scope) => (typeof scope === "symbol" ? [] : scope.rows))
    .find((row) => row.id === id);

test("Escape's page step says the step that stands as the state it reads moves", () => {
  const standing = createStateAtom(false);
  const withdraw = pageRung("page", (get) =>
    get(standing.atom) ? { title: "close the probe", out: () => {} } : null,
  );
  const title = follow((get) => titleOf(get, BACK_OUT));
  try {
    assert.equal(title.now(), "Back");
    standing.set(true);
    assert.equal(title.now(), "close the probe");
  } finally {
    title.stop();
    withdraw();
    standing.dispose();
  }
});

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
  const undoes = follow((get) => live(get, pageRow("history.undo")));
  try {
    assert.equal(undoes.now(), false);
    presenting.set(false);
    assert.equal(undoes.now(), true);
  } finally {
    undoes.stop();
    presenting.dispose();
    applicationState.adopt(servedState());
  }
});
