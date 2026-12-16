/* Region-scoped undo reading (`readUndo` in `/runtime/widget-api.js`) and
   `takeBackInRegion` (`records/undo.js`): reads the latest undoable user widget action
   standing inside a named region while excluding nested named groups, non-widget thread
   gestures, retired/settled asking widgets, exhibits, and unavailable hosts. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { createUndo, readUndo } from "/runtime/records/undo.js";
import { pageSourceAtom } from "/runtime/state/page-source.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { servedState } from "../served.mjs";

const CHOOSE_SPEC = {
  unit: "widget",
  record: { kind: "attribute", attr: "selected" },
};
const REGISTRY = {
  "lf-group": { "reading-role": "group" },
  "lf-options": {
    awaits: { value: "choose", when: { settled: [false] } },
    verbs: { choose: CHOOSE_SPEC },
  },
  $states: {
    "lf-options": {
      choose: {
        writer: "user",
        definition: { record: CHOOSE_SPEC.record },
      },
    },
  },
};

adoptRegistry(REGISTRY);

const el = (tag, id, children = [], extra = {}) => ({
  tag,
  key: id || tag,
  attrs: id ? { id, ...extra.attrs } : { ...extra.attrs },
  children,
  ...(extra.inExhibit ? { inExhibit: true } : {}),
});

const baseSource = ({ settled = false, inExhibit = false } = {}) => [
  el("lf-group", "ship-q", [
    el("h2", "", ["Ship?"]),
    el("section", "wrap", [
      el("lf-options", "ship-opts", [], {
        attrs: settled ? { settled: "" } : {},
        inExhibit,
      }),
    ]),
  ]),
  el("lf-group", "outer-g", [
    el("h2", "", ["Outer"]),
    el("lf-group", "inner-g", [
      el("h2", "", ["Inner"]),
      el("lf-options", "inner-opts"),
    ]),
  ]),
];

const descriptorOf = (id, { quoted = false } = {}) => ({
  id,
  tag: "lf-options",
  document: { kind: "page", revision: 1 },
  declaration: REGISTRY["lf-options"],
  parent: null,
  ancestors: [],
  quoted,
});

const authoredOf = (id) => ({
  id,
  tag: "lf-options",
  specs: new Map([["choose", CHOOSE_SPEC]]),
  state: { choose: { value: [] } },
});

const buildDocument = ({ quoted = false } = {}) => ({
  revision: 1,
  stamp: 1,
  live: true,
  registry: REGISTRY,
  authored: new Map([
    ["ship-opts", authoredOf("ship-opts")],
    ["inner-opts", authoredOf("inner-opts")],
  ]),
  descriptors: new Map([
    ["ship-opts", descriptorOf("ship-opts", { quoted })],
    ["inner-opts", descriptorOf("inner-opts")],
  ]),
});

let lastUndo = [];
let lastProjection = [];
let taken = 0;

const adoptUndo = (undo, projectionEntries = [], { quoted = false } = {}) => {
  lastUndo = undo;
  lastProjection = projectionEntries;
  return applicationState.adopt(
    servedState({
      taken: ++taken,
      browser: {
        basis: { through_seq: taken },
        views: {
          1: {
            basis: { through_seq: taken },
            document: {
              revision: 1,
              projection: {
                entries: projectionEntries,
                actions: projectionEntries.map(({ event }) => event.id),
                desired: projectionEntries.map(({ event }) => event.id),
              },
            },
            undo,
          },
        },
      },
    }),
    buildDocument({ quoted }),
  );
};

const installDocument = ({ settled = false, inExhibit = false, quoted = false } = {}) => {
  documentRuntime.registry.set(pageSourceAtom, baseSource({ settled, inExhibit }));
  if (!applicationState.peek().authoritative) {
    applicationState.captureDocument(buildDocument({ quoted }));
    applicationState.setPhase("ready");
    applicationState.setHostAvailable(true);
  } else {
    adoptUndo(lastUndo, lastProjection, { quoted });
  }
};

const actionEvent = (id, widget, value, attempt, seq) => ({
  kind: "action",
  author: "user",
  widget,
  action: "choose",
  detail: { value: [value] },
  revision: 1,
  attempt,
  id,
  seq,
  ts: "2026-12-16T00:00:00Z",
  meaning: {
    state: {
      origin: "lf-options",
      definition: { record: CHOOSE_SPEC.record },
    },
  },
});

const projectionEntry = (event) => ({
  coordinate: [event.widget, event.widget, event.action],
  event,
  restated: [],
  rank: null,
  stands: true,
  scope: "document",
  spec: CHOOSE_SPEC,
  value: event.detail.value,
});

const posted = [];
const undo = createUndo({
  post: (event) => {
    posted.push(event);
    return Promise.resolve({ id: `u-${posted.length}`, ...event });
  },
});

test("readUndo tracks optimistic and durable actions, A->B order, nested groups, comments, settled, and offline", async () => {
  installDocument();
  adoptUndo([]);

  // 1. Absent before any action.
  assert.equal(readUndo(readAtom, "ship-q"), null);
  assert.equal(readUndo(readAtom, ""), null);
  assert.equal(undo.takeBackInRegion(readAtom, "ship-q"), null);

  // 2. Optimistic pending action appears immediately and passes through non-group `<section>`.
  const pendingA = {
    kind: "action",
    widget: "ship-opts",
    action: "choose",
    detail: { value: ["a"] },
    revision: 1,
    attempt: "att-a",
  };
  undo.retainGesture("att-a", { says: "Chose “Option A”" });
  const localA = applicationState.enqueue(pendingA, "2026-12-16T00:00:01Z");
  assert.deepEqual(readUndo(readAtom, "ship-q"), { label: "Undo: Chose “Option A”" });
  assert.deepEqual(readUndo(readAtom, "wrap"), { label: "Undo: Chose “Option A”" });

  // Pending withdrawal clears `readUndo` optimistically before the server answers.
  const localUndoA = applicationState.enqueue(
    { kind: "undo", undoes: localA.localId, attempt: "att-undo-a" },
    "2026-12-16T00:00:02Z",
  );
  assert.equal(readUndo(readAtom, "ship-q"), null);

  // Clean up local pending entries.
  applicationState.refuse(localUndoA.event.attempt);
  applicationState.refuse(localA.event.attempt);

  // 3. Durable A -> B tracks latest (B), steps back B -> A on pending withdrawal, then clears.
  const eventA = actionEvent("e1", "ship-opts", "a", "att-a", 1);
  const eventB = actionEvent("e2", "ship-opts", "b", "att-b", 2);
  adoptUndo(
    [
      { event: eventB, newest: true, gesture: { form: "choice", chosen: ["Option B"] } },
      { event: eventA },
    ],
    [projectionEntry(eventA), projectionEntry(eventB)],
  );
  // Before `retainGesture` (e.g. after reload), head uses server `gesture` words.
  assert.deepEqual(readUndo(readAtom, "ship-q"), {
    label: "Undo: chose “Option B” in a widget",
  });
  undo.retainGesture("att-a", { says: "Chose “Option A”" });
  undo.retainGesture("att-b", { says: "Chose “Option B”" });
  assert.deepEqual(readUndo(readAtom, "ship-q"), { label: "Undo: Chose “Option B”" });

  // `takeBackInRegion` withdraws the latest event (B).
  posted.length = 0;
  await undo.takeBackInRegion(readAtom, "ship-q");
  assert.deepEqual(posted, [{ kind: "undo", undoes: "e2" }]);

  // Optimistic withdrawal of B reveals A immediately.
  const pendingUndoB = applicationState.enqueue(
    { kind: "undo", undoes: "e2", attempt: "att-undo-b" },
    "2026-12-16T00:00:03Z",
  );
  assert.deepEqual(readUndo(readAtom, "ship-q"), { label: "Undo: Chose “Option A”" });
  applicationState.refuse(pendingUndoB.event.attempt);

  // 4. Non-widget thread gestures (comment, reply, resolve) never trigger region undo.
  adoptUndo([
    {
      event: {
        kind: "comment",
        author: "user",
        id: "c1",
        seq: 3,
        attempt: "att-c1",
        text: "Looks good",
        anchor: { section: "ship-q" },
        ts: "2026-12-16T00:00:04Z",
      },
      newest: true,
    },
    {
      event: {
        kind: "resolve",
        author: "user",
        id: "r1",
        seq: 4,
        attempt: "att-r1",
        parent: "c1",
        ts: "2026-12-16T00:00:05Z",
      },
    },
  ]);
  assert.equal(readUndo(readAtom, "ship-q"), null);

  // 5. Nested named group (`reading-role: group`) owns its action and excludes outer group.
  const innerEvent = actionEvent("e-inner", "inner-opts", "x", "att-inner", 5);
  adoptUndo(
    [{ event: innerEvent, newest: true }],
    [projectionEntry(innerEvent)],
  );
  undo.retainGesture("att-inner", { says: "Chose “Inner X”" });
  assert.deepEqual(readUndo(readAtom, "inner-g"), { label: "Undo: Chose “Inner X”" });
  assert.equal(readUndo(readAtom, "outer-g"), null);

  // 6. Settled asking widget (`awaits.when` false) clears region undo.
  adoptUndo(
    [{ event: eventA, newest: true }],
    [projectionEntry(eventA)],
  );
  undo.retainGesture("att-a", { says: "Chose “Option A”" });
  assert.deepEqual(readUndo(readAtom, "ship-q"), { label: "Undo: Chose “Option A”" });
  installDocument({ settled: true });
  assert.equal(readUndo(readAtom, "ship-q"), null);

  // 7. Exhibit / quoted widget and unavailable host clear region undo.
  installDocument({ inExhibit: true });
  assert.equal(readUndo(readAtom, "ship-q"), null);
  installDocument({ quoted: true });
  assert.equal(readUndo(readAtom, "ship-q"), null);
  installDocument();
  assert.deepEqual(readUndo(readAtom, "ship-q"), { label: "Undo: Chose “Option A”" });
  applicationState.setHostAvailable(false);
  assert.equal(readUndo(readAtom, "ship-q"), null);
  applicationState.setHostAvailable(true);
});
