/* Undo waits while a newer action is drawn only from the gesture.

   A reading can log an action before or after the action's own POST answers. Until
   one does, the page's undo list doesn't hold it, so a withdrawal of an earlier action
   could take back a gesture under a stale list. The ledger's lifecycle owns which
   states those are; this drives the one withdrawal door through both orders. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { applicationState } from "/runtime/state/semantic-state.js";
import { createUndo } from "/runtime/records/undo.js";
import { servedState } from "../served.mjs";

const spec = { unit: "widget" };
const action = (attempt, extra = {}) => ({
  kind: "action",
  widget: "choice",
  action: "decide",
  detail: {},
  revision: 1,
  attempt,
  ...extra,
});
const earlier = action("earlier", { id: "e0", seq: 1 });
let taken = 0;
// A reading whose log holds `events`, each in force and each the user's to take back,
// the last the user's newest gesture.
const reading = (events) =>
  servedState({
    taken: ++taken,
    events,
    browser: {
      basis: { through_seq: events.length },
      views: {
        1: {
          basis: { through_seq: events.length },
          undo: events
            .map((event, at) => ({ event, newest: at === events.length - 1 }))
            .reverse(),
          document: {
            projection: {
              entries: events.map((event) => ({
                event,
                coordinate: ["choice", "choice", "decide"],
                spec,
                scope: "page",
                value: "decide",
                restated: [],
                rank: null,
                stands: true,
              })),
              actions: events.map((event) => event.id),
              desired: events.slice(-1).map((event) => event.id),
            },
          },
        },
      },
    },
  });

applicationState.identify(1);
applicationState.captureDocument({
  ...applicationState.peek().document,
  registry: {
    "lf-choice": {
      verbs: { decide: { ...spec, writer: "user" } },
    },
    $states: { "lf-choice": { decide: { writer: "user", definition: {} } } },
  },
  authored: new Map([
    [
      "choice",
      {
        tag: "lf-choice",
        specs: new Map([["decide", spec]]),
        positions: {},
        state: { decide: { action: null, value: null, detail: {} } },
      },
    ],
  ]),
  descriptors: new Map(),
});
applicationState.adopt(reading([earlier]));
const posted = [];
const { withdraw, offerUndo } = createUndo({
  post: (event) => {
    posted.push(event.undoes);
    return Promise.resolve(null);
  },
  stateApplying: () => false,
  unaccountedGesture: () => false,
});

test("Undo waits for a newer action until a reading logs it", () => {
  const undoWaits = () => {
    const before = posted.length;
    return withdraw(earlier) === null && posted.length === before;
  };

  // A reading logs the new action before its POST answers.
  const polled = { ...action("polled"), id: "e1", seq: 2 };
  applicationState.enqueue(action("polled"), "now");
  assert.equal(applicationState.entry("polled").state, "sending");
  assert.equal(undoWaits(), true);
  applicationState.adopt(reading([earlier, polled]));
  assert.equal(applicationState.entry("polled").state, "sending:logged");
  assert.equal(undoWaits(), false);
  applicationState.accept("polled", polled);
  assert.equal(applicationState.entry("polled"), undefined);

  // The POST answers before a reading logs the next one. The user's later
  // accepted action is still only drawn locally, so an earlier Undo must wait.
  const answered = { ...action("answered"), id: "e2", seq: 3 };
  applicationState.enqueue(action("answered"), "now");
  applicationState.accept("answered", answered);
  assert.equal(applicationState.entry("answered").state, "accepted");
  assert.equal(undoWaits(), true);
  applicationState.adopt(reading([earlier, polled, answered]));
  assert.equal(applicationState.entry("answered"), undefined);
  assert.equal(undoWaits(), false);
});

// Once a reading logs the user's action, the list holds it, and the list's head is the
// newest gesture: here one another tab made since, while this tab's POST is still out.
test("⌘Z takes the list's newest gesture once a reading logs the user's action", () => {
  const before = applicationState.peek().authoritative.events;
  const mine = { ...action("mine"), id: "e3", seq: before.length + 1 };
  const theirs = { ...action("theirs"), id: "e4", seq: before.length + 2 };
  applicationState.enqueue(action("mine"), "now");
  assert.equal(offerUndo("mine").command, "history.undo");
  applicationState.adopt(reading([...before, mine, theirs]));
  assert.equal(applicationState.entry("mine").state, "sending:logged");
  assert.equal(offerUndo("mine").command, null);
  assert.equal(offerUndo("theirs").command, "history.undo");
});
