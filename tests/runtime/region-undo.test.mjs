/* Region-scoped undo reading (`readUndo` in `/runtime/widget-api.js`) and
   `takeBackInRegion` (`records/undo.js`): reads the undo label for the latest undoable
   user widget action standing inside a named region while excluding nested/self-grouped
   groups, non-widget thread gestures, retired asking widgets, unprojected pending
   actions, exhibits, and unavailable hosts. */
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
const EDIT_SPEC = {
  unit: "widget",
  record: { kind: "body" },
};
const PICK_SPEC = {
  unit: "widget",
  record: { kind: "value" },
};
const REGISTRY = {
  "lf-group": { "reading-role": "group" },
  "lf-options": {
    awaits: { value: "choose", when: { settled: [false] } },
    verbs: { choose: CHOOSE_SPEC },
  },
  "lf-draft": {
    awaits: { value: "edit", when: { required: [true] } },
    verbs: { edit: EDIT_SPEC },
  },
  "lf-playground": {
    awaits: { value: "choose", when: { explore: [false] } },
    verbs: { choose: PICK_SPEC },
  },
  "lf-self-group": {
    "reading-role": "group",
    verbs: { choose: CHOOSE_SPEC },
  },
  $states: {
    "lf-options": {
      choose: {
        writer: "user",
        definition: { record: CHOOSE_SPEC.record },
      },
    },
    "lf-draft": {
      edit: {
        writer: "user",
        definition: { record: EDIT_SPEC.record },
      },
    },
    "lf-playground": {
      choose: {
        writer: "user",
        definition: { record: PICK_SPEC.record },
      },
    },
    "lf-self-group": {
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

const baseSource = ({ settled = false, inExhibit = false, shipLabel = "" } = {}) => [
  el("lf-group", "ship-q", [
    el("h2", "", ["Ship?"]),
    el("section", "wrap", [
      el("lf-options", "ship-opts", [], {
        attrs: {
          ...(settled ? { settled: "" } : {}),
          ...(shipLabel ? { label: shipLabel } : {}),
        },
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
  el("lf-group", "draft-g", [el("h2", "", ["Notes"]), el("lf-draft", "notes")]),
  el("lf-group", "play-g", [
    el("h2", "", ["Sandbox"]),
    el("lf-playground", "pg", [], { attrs: { explore: "" } }),
  ]),
  el("lf-group", "self-outer", [
    el("h2", "", ["Enclosing"]),
    el("lf-self-group", "self-inner", [el("h3", "", ["Self grouped"])]),
  ]),
];

const descriptorOf = (id, tag = "lf-options") => ({
  id,
  tag,
  document: { kind: "page", revision: 1 },
  declaration: REGISTRY[tag],
  parent: null,
  ancestors: [],
  quoted: false,
});

const authoredOf = (id, tag = "lf-options", verb = "choose", spec = CHOOSE_SPEC) => ({
  id,
  tag,
  specs: new Map([[verb, spec]]),
  state: { [verb]: { value: [] } },
});

const buildDocument = ({ docRegistry = REGISTRY } = {}) => ({
  revision: 1,
  stamp: 1,
  live: true,
  registry: docRegistry,
  authored: new Map([
    ["ship-opts", authoredOf("ship-opts")],
    ["inner-opts", authoredOf("inner-opts")],
    ["notes", authoredOf("notes", "lf-draft", "edit", EDIT_SPEC)],
    ["pg", authoredOf("pg", "lf-playground", "choose", PICK_SPEC)],
    ["self-inner", authoredOf("self-inner", "lf-self-group")],
  ]),
  descriptors: new Map([
    ["ship-opts", descriptorOf("ship-opts")],
    ["inner-opts", descriptorOf("inner-opts")],
    ["notes", descriptorOf("notes", "lf-draft")],
    ["pg", descriptorOf("pg", "lf-playground")],
    ["self-inner", descriptorOf("self-inner", "lf-self-group")],
  ]),
});

const widgetObligation = (id, tag = "lf-options") => ({
  id: `widget:${id}`,
  source: { kind: "widget", id, tag },
  thread: null,
  message: null,
  prompt: { target: id, text: null },
  answer: null,
  end: null,
  next_actor: null,
  state: "ended",
  reason: null,
  outcome: "done",
  answered: true,
});

let lastUndo = [];
let lastProjection = [];
let lastObligations = [];
let taken = 0;

const adoptUndo = (
  undo,
  projectionEntries = [],
  { obligations = [], docRegistry = REGISTRY } = {},
) => {
  lastUndo = undo;
  lastProjection = projectionEntries;
  lastObligations = obligations;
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
            obligations,
            undo,
          },
        },
      },
    }),
    buildDocument({ docRegistry }),
  );
};

const installDocument = ({
  settled = false,
  inExhibit = false,
  shipLabel = "",
  obligations = lastObligations,
  docRegistry = REGISTRY,
} = {}) => {
  documentRuntime.registry.set(
    pageSourceAtom,
    baseSource({ settled, inExhibit, shipLabel }),
  );
  if (!applicationState.peek().authoritative) {
    applicationState.captureDocument(buildDocument({ docRegistry }));
    applicationState.setPhase("ready");
    applicationState.setHostAvailable(true);
  } else {
    adoptUndo(lastUndo, lastProjection, { obligations, docRegistry });
  }
};

const actionEvent = (
  id,
  widget,
  detail,
  attempt,
  seq,
  { action = "choose", origin = "lf-options", record = CHOOSE_SPEC.record } = {},
) => ({
  kind: "action",
  author: "user",
  widget,
  action,
  detail,
  revision: 1,
  attempt,
  id,
  seq,
  ts: "2026-12-16T00:00:00Z",
  meaning: {
    state: {
      origin,
      definition: { record },
    },
  },
});

const projectionEntry = (event, spec = CHOOSE_SPEC) => ({
  coordinate: [event.widget, event.widget, event.action],
  event,
  restated: [],
  rank: null,
  stands: true,
  scope: "document",
  spec,
  value: event.detail.value ?? null,
});

const posted = [];
const undo = createUndo({
  post: (event) => {
    posted.push(event);
    return Promise.resolve({ id: `u-${posted.length}`, ...event });
  },
});

test("readUndo tracks optimistic and durable actions, labels, nesting, optional/settled widgets, unprojected entries, and offline", async () => {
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
  assert.equal(readUndo(readAtom, "ship-q"), "Undo: Chose “Option A”");
  assert.equal(readUndo(readAtom, "wrap"), "Undo: Chose “Option A”");

  // Pending withdrawal clears `readUndo` optimistically before the server answers.
  const localUndoA = applicationState.enqueue(
    { kind: "undo", undoes: localA.localId, attempt: "att-undo-a" },
    "2026-12-16T00:00:02Z",
  );
  assert.equal(readUndo(readAtom, "ship-q"), null);

  // Clean up local pending entries.
  applicationState.refuse(localUndoA.event.attempt);
  applicationState.refuse(localA.event.attempt);

  // 3. Durable A -> B tracks latest (B), resolves widget name reactively from
  //    `pageSourceIndexAtom` after reload, steps back B -> A on pending withdrawal.
  const eventA = actionEvent("e1", "ship-opts", { value: ["a"] }, "att-a", 1);
  const eventB = actionEvent("e2", "ship-opts", { value: ["b"] }, "att-b", 2);
  adoptUndo(
    [
      {
        event: eventB,
        newest: true,
        gesture: { form: "choice", chosen: ["Option B"] },
      },
      { event: eventA },
    ],
    [projectionEntry(eventA), projectionEntry(eventB)],
  );
  // Before `retainGesture` (e.g. after reload), head uses server `gesture` + Source label
  // (inheriting the enclosing group heading `"Ship?"`, then updating reactively when `label` changes).
  assert.equal(readUndo(readAtom, "ship-q"), "Undo: chose “Option B” in “Ship?”");
  installDocument({ shipLabel: "Release timing" });
  assert.equal(
    readUndo(readAtom, "ship-q"),
    "Undo: chose “Option B” in “Release timing”",
  );
  installDocument();

  undo.retainGesture("att-a", { says: "Chose “Option A”" });
  undo.retainGesture("att-b", { says: "Chose “Option B”" });
  assert.equal(readUndo(readAtom, "ship-q"), "Undo: Chose “Option B”");

  // `takeBackInRegion` withdraws the latest event (B).
  posted.length = 0;
  await undo.takeBackInRegion(readAtom, "ship-q");
  assert.deepEqual(posted, [{ kind: "undo", undoes: "e2" }]);

  // Optimistic withdrawal of B reveals A immediately.
  const pendingUndoB = applicationState.enqueue(
    { kind: "undo", undoes: "e2", attempt: "att-undo-b" },
    "2026-12-16T00:00:03Z",
  );
  assert.equal(readUndo(readAtom, "ship-q"), "Undo: Chose “Option A”");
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

  // 5. Nested named group (`reading-role: group`) and self-grouped widgets own their
  //    own actions and never duplicate onto an enclosing group.
  const innerEvent = actionEvent(
    "e-inner",
    "inner-opts",
    { value: ["x"] },
    "att-inner",
    5,
  );
  const selfEvent = actionEvent(
    "e-self",
    "self-inner",
    { value: ["s"] },
    "att-self",
    6,
    {
      origin: "lf-self-group",
    },
  );
  adoptUndo(
    [{ event: selfEvent, newest: true }, { event: innerEvent }],
    [projectionEntry(innerEvent), projectionEntry(selfEvent)],
  );
  undo.retainGesture("att-inner", { says: "Chose “Inner X”" });
  undo.retainGesture("att-self", { says: "Chose “Self S”" });
  assert.equal(readUndo(readAtom, "inner-g"), "Undo: Chose “Inner X”");
  assert.equal(readUndo(readAtom, "outer-g"), null);
  assert.equal(readUndo(readAtom, "self-inner"), "Undo: Chose “Self S”");
  assert.equal(readUndo(readAtom, "self-outer"), null);

  // 6. Optional `<lf-draft>` (`awaits.when: { required: [true] }`) and
  //    `<lf-playground explore>` (`awaits.when: { explore: [false] }`) register no
  //    obligation and KEEP region undo active.
  const draftEvent = actionEvent(
    "e-draft",
    "notes",
    { value: "Updated text" },
    "att-draft",
    7,
    {
      action: "edit",
      origin: "lf-draft",
      record: EDIT_SPEC.record,
    },
  );
  const playEvent = actionEvent("e-play", "pg", { value: "preset-1" }, "att-play", 8, {
    action: "choose",
    origin: "lf-playground",
    record: PICK_SPEC.record,
  });
  adoptUndo(
    [
      { event: playEvent, newest: true, gesture: { form: "set", value: "preset-1" } },
      { event: draftEvent, gesture: { form: "edit" } },
    ],
    [projectionEntry(draftEvent, EDIT_SPEC), projectionEntry(playEvent, PICK_SPEC)],
  );
  undo.retainGesture("att-draft", { says: "Edited Notes" });
  undo.retainGesture("att-play", { says: "Picked Preset 1" });
  assert.equal(readUndo(readAtom, "draft-g"), "Undo: Edited Notes");
  assert.equal(readUndo(readAtom, "play-g"), "Undo: Picked Preset 1");

  // 7. Retired asking widget (`widget:<id>` in `obligations` AND `awaits.when` false,
  //    such as `<lf-options settled>`) clears region undo.
  adoptUndo([{ event: eventA, newest: true }], [projectionEntry(eventA)], {
    obligations: [widgetObligation("ship-opts")],
  });
  undo.retainGesture("att-a", { says: "Chose “Option A”" });
  assert.equal(readUndo(readAtom, "ship-q"), "Undo: Chose “Option A”");
  installDocument({ settled: true, obligations: [widgetObligation("ship-opts")] });
  assert.equal(readUndo(readAtom, "ship-q"), null);

  // 8. Unprojected unresolved entries (unknown verb with `projection: null`, or a
  //    redefined verb no longer drawn in `projection.actions`) are skipped.
  installDocument({ obligations: [] });
  adoptUndo([]);
  const unprojected = applicationState.enqueue(
    {
      kind: "action",
      widget: "ship-opts",
      action: "unknown_verb",
      detail: {},
      revision: 1,
      attempt: "att-unknown",
    },
    "2026-12-16T00:00:06Z",
  );
  assert.equal(unprojected.projection, null);
  assert.equal(readUndo(readAtom, "ship-q"), null);
  applicationState.refuse(unprojected.event.attempt);

  const pendingRedef = applicationState.enqueue(pendingA, "2026-12-16T00:00:07Z");
  assert.equal(readUndo(readAtom, "ship-q"), "Undo: Chose “Option A”");
  const redefinedRegistry = {
    ...REGISTRY,
    $states: {
      ...REGISTRY.$states,
      "lf-options": {
        choose: {
          writer: "user",
          definition: { record: { kind: "value" } },
        },
      },
    },
  };
  adoptUndo([], [], { docRegistry: redefinedRegistry });
  assert.equal(readUndo(readAtom, "ship-q"), null);
  applicationState.refuse(pendingRedef.event.attempt);

  // 9. Exhibit (`inExhibit`) and unavailable host clear region undo.
  adoptUndo([{ event: eventA, newest: true }], [projectionEntry(eventA)]);
  undo.retainGesture("att-a", { says: "Chose “Option A”" });
  installDocument({ inExhibit: true });
  assert.equal(readUndo(readAtom, "ship-q"), null);
  installDocument();
  assert.equal(readUndo(readAtom, "ship-q"), "Undo: Chose “Option A”");
  applicationState.setHostAvailable(false);
  assert.equal(readUndo(readAtom, "ship-q"), null);
});
