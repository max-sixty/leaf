import assert from "node:assert/strict";
import test from "node:test";
import { Atom, AtomRegistry, Equal, Option } from "/vendor/effect-ui.js";
import { createSemanticApplication } from "../../browser/runtime/state/semantic-application.js";

// The registry every application here publishes in, which a test reads a selection of
// once (`readAtom` reads the page's own).
const registry = AtomRegistry.make();
import { createPresentationCoordinator } from "../../browser/runtime/base/presentation.js";
import {
  servedGestureSequence,
  servedObligationRow,
  servedReading,
  servedState,
  servedThread,
  servedUndo,
  servedWorkflow,
} from "../served.mjs";

// An operation definition as composition stamps one into `$states`. The browser only
// compares definitions, so a fixture's need only differ where the operations do.
const definition = (tag, spec) => ({
  origin: tag,
  unit: spec.unit,
  record: spec.record ?? null,
  creates: spec.creates ?? null,
  decides: spec.decides ?? false,
  detail: spec.detail ?? null,
});
// A registry with `$states` stamped from its declarations, each verb's writer as stated.
const stamped = (registry) => ({
  ...registry,
  $states: Object.fromEntries(
    Object.entries(registry)
      .filter(([tag]) => !tag.startsWith("$"))
      .map(([tag, entry]) => [
        tag,
        Object.fromEntries(
          Object.entries(entry.verbs ?? {}).map(([verb, verbSpec]) => [
            verb,
            { writer: verbSpec.writer, definition: definition(tag, verbSpec) },
          ]),
        ),
      ]),
  ),
});
const spec = {
  unit: "widget",
  detail: {
    type: "object",
    properties: { outcome: { enum: ["accept", "reject"] } },
    required: ["outcome"],
    additionalProperties: false,
  },
};
const descriptor = {
  id: "choice",
  tag: "lf-choice",
  document: { kind: "page", revision: 1 },
  declaration: {
    verbs: { decide: { ...spec, writer: "user" } },
  },
  parent: null,
  ancestors: [],
  quoted: false,
};
// Where an obligation record stands (`standing.py`): open on the user, answered, or
// withdrawn.
const OPEN = {
  next_actor: "user",
  state: "waiting",
  reason: null,
  outcome: null,
  answered: false,
};
const ANSWERED = {
  next_actor: null,
  state: "done",
  reason: null,
  outcome: "done",
  answered: true,
};
const WITHDRAWN = { ...ANSWERED, outcome: "dropped", answered: false };
// The records the server publishes for a question the agent asked and for what an
// update of the user's is owed, so a record made from them carries every field the
// server sends.
const ASKED = servedReading("question").browser.views["1"].obligations[0];
const OWED = servedReading("queues on both sides").browser.views["1"].obligations.find(
  ({ source, next_actor }) => source.kind === "update" && next_actor === "agent",
);
// The question the agent asked with the message `message` in `thread`.
const question = (thread, message = thread) => ({
  ...ASKED,
  id: `message:${message}`,
  source: { kind: "message", id: message },
  thread,
  message,
});
const wireObligation = (
  target,
  tag,
  source = target,
  sourceTag = tag,
  thread = null,
  message = thread,
) => ({
  id: `widget:${source}`,
  source: { kind: "widget", id: source, tag: sourceTag },
  thread,
  message,
  prompt: { text: null, target },
  answer: null,
  end: null,
  ...OPEN,
});
// A view's obligations as the served lists hold them: each the user owes on their list, On Me,
// and each that is no longer open, done.
const obligationQueues = (records) => {
  const item = (record) =>
    servedObligationRow(record, {
      subject: { kind: "widget", id: record.source.id },
    });
  return {
    on_user: records.filter((record) => record.next_actor === "user").map(item),
    on_agent: [],
    done: records.filter((record) => record.state === "done").map(item),
  };
};
const coordinate = ["choice", "choice", "decide"];
// A served projection classifying `entries`, with the ids of those in force among
// `actions` and `desired`, each widget's in its own slice.
const servedProjection = (entries, actions = [], desired = []) => {
  const widgets = {};
  const slice = (widget) =>
    (widgets[widget] ??= { entries: [], actions: [], desired: [] });
  const widgetOf = new Map(entries.map(({ event }) => [event.id, event.widget]));
  for (const entry of entries) slice(entry.event.widget).entries.push(entry);
  for (const id of actions) slice(widgetOf.get(id)).actions.push(id);
  for (const id of desired) slice(widgetOf.get(id)).desired.push(id);
  return { widgets };
};
// Widget `id`'s state in `app`, read once.
const foldedState = (app, id) => registry.get(app.foldOf(id)).widget?.state;
const action = (attempt, outcome = "accept") => ({
  kind: "action",
  widget: "choice",
  action: "decide",
  detail: { outcome },
  revision: 1,
  attempt,
});
// The answer taken at `taken` whose log holds `events`, each an action in force;
// `changes` set its other fields, as `servedState` takes them.
const state = (taken, events = [], changes = {}) =>
  servedState({
    ...changes,
    taken,
    reading: `reading-${taken}`,
    events,
    browser: {
      basis: { through_seq: events.length },
      views: {
        1: {
          basis: { through_seq: events.length },
          // Each action the user's to take back, newest first.
          undo: servedUndo(
            events
              .filter((event) => event.author !== "agent")
              .map((event) => ({ event }))
              .reverse(),
          ),
          document: {
            projection: servedProjection(
              events.map((event) => ({
                event: {
                  ...event,
                  meaning: {
                    ...event.meaning,
                    state: event.meaning?.state ?? definition("lf-choice", spec),
                  },
                },
                coordinate: [event.widget, event.widget, event.action],
                spec,
                scope: "page",
                value: event.action,
                restated: [],
                absorbed: false,
                stands: true,
              })),
              events.map((event) => event.id),
              events.slice(-1).map((event) => event.id),
            ),
          },
        },
      },
    },
  });
// A served workflow for one input to `thread`, its opening message unless named.
const threadWorkflow = (id, { thread = "root", input = thread, ...changes } = {}) =>
  servedWorkflow({
    id,
    input,
    message: input,
    subject: { kind: "thread", id: thread },
    thread,
    coordinate: ["thread", thread],
    obligation: `update:${input}`,
    ...changes,
  });
const capture = (extraDescriptors = [], extraAuthored = [], options = {}) => {
  const app = createSemanticApplication({ registry, ...options });
  app.identify(1);
  app.captureDocument({
    ...app.peek().document,
    registry: stamped(
      Object.fromEntries([
        [
          "lf-choice",
          {
            verbs: { decide: { ...spec, writer: "user" } },
          },
        ],
        ...extraDescriptors.map(([, captured]) => [captured.tag, captured.declaration]),
      ]),
    ),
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
      ...extraAuthored,
    ]),
    descriptors: new Map([[descriptor.id, descriptor], ...extraDescriptors]),
  });
  return app;
};
const setup = (extraDescriptors = [], extraAuthored = [], options = {}) => {
  const app = capture(extraDescriptors, extraAuthored, options);
  app.adopt(state(1));
  return app;
};
// The outcome of the decision in force, or null while the widget is undecided.
const outcomeOf = (state) => state?.decide.detail.outcome ?? null;
const decision = (app) => outcomeOf(foldedState(app, "choice"));

test("semantic publication opens before subscribers and seals the newest nested epoch", async () => {
  const coordinator = createPresentationCoordinator({ reportFailure: assert.fail });
  const lifecycle = [];
  const publications = [];
  const app = createSemanticApplication({
    registry,
    presentation: {
      begin() {
        const publication = coordinator.begin();
        publications.push(publication);
        lifecycle.push(["begin", publications.indexOf(publication)]);
        return publication;
      },
      seal(publication) {
        lifecycle.push(["seal", publications.indexOf(publication)]);
        return coordinator.seal(publication);
      },
    },
  });
  assert.deepEqual(lifecycle, [
    ["begin", 0],
    ["seal", 0],
  ]);

  let presentation;
  let nested = false;
  app
    .select((root) => root.phase)
    .subscribe((phase) => {
      if (phase !== "offline" || nested) return;
      nested = true;
      assert.equal(coordinator.read().sealed, false);
      const renderer = coordinator.attach("widget");
      presentation = renderer.present();
      app.acceptData({ version: "empty", sources: {} }, 1);
    });

  lifecycle.length = 0;
  app.setPhase("offline");
  assert.deepEqual(lifecycle, [
    ["begin", 1],
    ["begin", 2],
    ["seal", 2],
  ]);
  assert.deepEqual(coordinator.read().pending, ["widget"]);
  let ready = false;
  const readiness = coordinator.whenCurrentPresented().then((outcome) => {
    ready = true;
    return outcome;
  });
  await Promise.resolve();
  assert.equal(ready, false);
  presentation.resolve();
  await presentation.ready;
  assert.equal(await readiness, "presented");

  // Transport-only adoption still opens and seals a fresh presentation boundary;
  // coordinator readiness needs no second copy of the application's semantic epoch.
  const epoch = app.peek().semanticEpoch;
  lifecycle.length = 0;
  app.setReach({ reach: "unreachable" });
  assert.equal(app.peek().semanticEpoch, epoch);
  assert.deepEqual(lifecycle, [
    ["begin", 3],
    ["seal", 3],
  ]);
  assert.equal(coordinator.currentPresented(), true);
});

test("one synchronous immutable reading combines authored, accepted, and later pending gestures", () => {
  const app = setup();
  const seen = [];
  registry.subscribe(
    Atom.make((get) => outcomeOf(get(app.foldOf("choice")).widget?.state)),
    (value) => seen.push([value, app.peek().unresolved.length]),
    { immediate: true },
  );
  const prepared = state(2, [{ ...action("first"), id: "e1", seq: 1 }]);
  app.enqueue(action("first"), "now");
  app.enqueue(action("later", "reject"), "now");
  app.adopt(prepared);
  assert.equal(decision(app), "reject");
  assert.deepEqual(seen, [
    [null, 0],
    ["accept", 1],
    ["reject", 2],
  ]);
  assert.equal(app.peek().authoritative.events[0].id, "e1");
  assert.equal(app.peek().unresolved.length, 2);
  assert.throws(
    () => app.peek().effective.obligations.byId.set("wrong", {}),
    TypeError,
  );
  assert.throws(() => {
    app.peek().unresolved[1].event.action = "other";
  }, TypeError);
  app.refuse("later");
  assert.equal(decision(app), "accept");
});

// A gesture on one widget of a page of many folds that widget alone: every other keeps
// the very state it had, and the gesture's fold costs as much beside 64 widgets as
// beside 8. The work is counted in the widget states the fold copies.
test("a gesture on one widget folds that widget alone, however many the page holds", () => {
  /** @param {number} n */
  const copies = (n) => {
    const others = Array.from({ length: n }, (_, k) => [
      `other-${k}`,
      {
        tag: "lf-choice",
        specs: new Map([["decide", spec]]),
        positions: {},
        state: { decide: { action: null, value: null, detail: {} } },
      },
    ]);
    const app = setup([], others);
    const fold = (id) => registry.get(app.foldOf(id)).widget;
    const before = new Map(others.map(([id]) => [id, fold(id)]));
    const native = globalThis.structuredClone;
    let count = 0;
    globalThis.structuredClone = (value) => (count++, native(value));
    try {
      app.enqueue(action("first"), "now");
    } finally {
      globalThis.structuredClone = native;
    }
    assert.equal(decision(app), "accept");
    for (const [id] of others) assert.equal(fold(id), before.get(id));
    return count;
  };
  assert.equal(copies(64), copies(8));
});

// A revision that drops one widget and captures another folds the new one alone, and
// the dropped one holds no state any more, nor the authored state it was folded from.
test("a revision folds the widget it captures alone and lets the one it drops go", async () => {
  const own = AtomRegistry.make();
  const app = createSemanticApplication({ registry: own });
  app.identify(1);
  const widget = () => ({
    tag: "lf-choice",
    specs: new Map([["decide", spec]]),
    positions: {},
    state: { decide: { action: null, value: null, detail: {} } },
  });
  const [kept, dropped, added] = [widget(), widget(), widget()];
  /** @param {[string, ReturnType<typeof widget>][]} authored */
  const capture = (authored) =>
    app.captureDocument({
      ...app.peek().document,
      registry: stamped({
        "lf-choice": { verbs: { decide: { ...spec, writer: "user" } } },
      }),
      authored: new Map(authored),
      descriptors: new Map(),
    });
  capture([
    ["kept", kept],
    ["dropped", dropped],
  ]);
  const before = app.readFolds();
  const droppedFold = before.get("dropped");
  const native = globalThis.structuredClone;
  let count = 0;
  globalThis.structuredClone = (value) => (count++, native(value));
  let after;
  try {
    capture([
      ["kept", kept],
      ["added", added],
    ]);
    after = app.readFolds();
  } finally {
    globalThis.structuredClone = native;
  }
  assert.equal(count, 1, "only the widget the revision captures folds");
  assert.equal(after.get("kept"), before.get("kept"));
  assert.deepEqual([...after.keys()], ["kept", "added"]);
  const held = [...own.getNodes().values()].map((node) =>
    Option.getOrUndefined(node.valueOption()),
  );
  assert.ok(
    !held.some((value) => value === dropped || value?.widget === droppedFold),
    "the dropped widget's fold and authored state are let go",
  );
});

test("the public Thread collection contains conversations while page widgets stay page-wide", () => {
  const app = capture();
  const reading = state(1);
  const item = servedReading("suggestion accepted").browser.views["1"].obligations[0];
  reading.browser.views[1].obligations = [item];
  app.adopt(reading);

  const effective = app.peek().effective;
  assert.deepEqual(Object.keys(effective.thread.collection), ["phase", "threads"]);
  assert.deepEqual(effective.obligations.all, [item]);
});

test("one widget's reading draws an optimistic gesture and hears nothing unrelated", () => {
  const app = setup();
  const selected = app.readingOf(descriptor);
  const seen = [];
  const stop = registry.subscribe(selected, (reading) => seen.push(reading), {
    immediate: true,
  });
  assert.equal(registry.get(selected).actions.decide.available, true);
  app.enqueue(action("first"), "now");
  assert.equal(outcomeOf(registry.get(selected).state), "accept");
  assert.equal(seen.at(-1).actions.decide.inForce[0].event.attempt, "first");
  const beforeUnrelated = seen.length;
  app.acceptData({ version: "unrelated", sources: { unrelated: { value: true } } }, 1);
  assert.equal(seen.length, beforeUnrelated);
  app.refuse("first");
  assert.equal(outcomeOf(registry.get(selected).state), null);
  stop();
});

// A publication costs what it changed: one that moves no part a widget reads, such as
// a comment's, reads no widget again, and one that moves a widget's part reads it.
test("a publication that moves no widget's part reads no widget again", () => {
  const app = setup();
  let reads = 0;
  const counted = {
    ...descriptor,
    get id() {
      reads += 1;
      return descriptor.id;
    },
  };
  const selected = app.readingOf(counted);
  const stop = registry.subscribe(selected, () => {}, { immediate: true });
  const before = registry.get(selected);
  const unread = reads;
  app.enqueue(
    { kind: "comment", attempt: "aside", text: "Elsewhere", revision: 1 },
    "now",
  );
  assert.equal(reads, unread);
  assert.equal(registry.get(selected), before);
  app.enqueue(action("first"), "now");
  assert.ok(reads > unread);
  assert.equal(outcomeOf(registry.get(selected).state), "accept");
  stop();
});

test("widget actions await a complete reading after loading or failed history", () => {
  const app = setup();
  const selected = app.readingOf(descriptor);
  for (const phase of ["waiting", "offline", "ready"]) {
    app.setPhase(phase);
    assert.equal(
      registry.get(selected).actions.decide.available,
      phase === "ready",
      phase,
    );
  }
});

test("an offline document publishes every host command as unavailable", () => {
  const app = setup();
  const pending = app.enqueue(action("first"), "now");
  assert.equal(registry.get(app.readingOf(descriptor)).actions.decide.available, true);
  assert.equal(
    registry.get(app.readingOf(descriptor)).actions.decide.undo[0].id,
    pending.localId,
  );

  app.setHostAvailable(false);
  const reading = registry.get(app.readingOf(descriptor));
  assert.equal(reading.actions.decide.available, false);
  assert.equal(reading.actions.decide.unavailable, "no agent or server is available");
  assert.deepEqual(reading.actions.decide.undo, []);
  assert.equal(outcomeOf(reading.state), "accept");
});

test("widget undo candidates name only exact attempts currently in force", () => {
  const app = setup();
  const selected = app.readingOf(descriptor);
  const pending = app.enqueue(action("first"), "now");
  assert.equal(registry.get(selected).actions.decide.undo[0].attempt, "first");
  assert.equal(registry.get(selected).actions.decide.undo[0].id, pending.localId);
  app.enqueue({ kind: "undo", undoes: pending.localId, attempt: "undo" }, "now");
  assert.deepEqual(registry.get(selected).actions.decide.undo, []);
});

test("a widget event the view classifies nowhere counts toward the applied stamp", () => {
  const app = setup();
  const terminal = { ...action("old"), id: "e-old", seq: 1 };
  const read = state(2);
  read.events = [terminal];
  app.adopt(read);
  assert.deepEqual(app.peek().effective.coverage, [
    { event: terminal, coordinate: null },
  ]);
});

test("a publication that adds no widget event keeps the coverage records", () => {
  // The applied stamp (`records/projection/presentation.js`) skips its walk of the log while
  // the records it last stamped stand, so they must be the same records until a
  // widget event joins.
  const app = setup();
  const read = state(2);
  read.events = [{ ...action("old"), id: "e-old", seq: 1 }];
  app.adopt(read);
  const before = app.peek().effective.coverage;
  app.enqueue(
    { kind: "comment", attempt: "aside", text: "Elsewhere", revision: 1 },
    "now",
  );
  assert.equal(app.peek().effective.coverage, before);
  const later = state(3);
  later.events = [...read.events, { ...action("new"), id: "e-new", seq: 2 }];
  app.adopt(later);
  assert.equal(app.peek().effective.coverage.length, 2);
});

test("the selected revision keeps actions carried from earlier revisions in force", () => {
  const app = setup();
  const current = {
    ...descriptor,
    document: { kind: "page", revision: 2 },
  };
  const nextDocument = {
    ...app.peek().document,
    revision: 2,
    descriptors: new Map([[current.id, current]]),
  };
  const carried = { ...action("old"), id: "e-old", seq: 1, revision: 1 };
  const read = state(2, [carried]);
  read.active.revision = 2;
  read.browser.views[2] = read.browser.views[1];
  read.browser.views[2].basis.revision = 2;
  delete read.browser.views[1];
  app.adopt(read, nextDocument);
  assert.deepEqual(
    registry
      .get(app.readingOf(current))
      .actions.decide.inForce.map(({ event }) => event.id),
    ["e-old"],
  );
});

test("an adopted live revision retains its stamp while a newer revision waits", () => {
  const app = createSemanticApplication({ registry });
  app.identify(1, 1, true);
  const nextDocument = {
    ...app.peek().document,
    revision: 2,
    stamp: 2,
    descriptors: new Map([
      [descriptor.id, { ...descriptor, document: { kind: "page", revision: 2 } }],
    ]),
  };
  const read = state(2, [], { active: { revision: 2, version: 2 } });
  read.browser.views[2] = read.browser.views[1];
  read.browser.views[2].basis.revision = 2;
  delete read.browser.views[1];

  assert.equal(app.adopt(read, nextDocument), true);
  assert.equal(app.peek().document.revision, 2);
  assert.equal(app.peek().document.stamp, 2);
});

test("a frozen descriptor capture cannot relabel the shown document", () => {
  const app = createSemanticApplication({ registry });
  app.identify(1, 1, true);
  const capture = {
    ...app.peek().document,
    descriptors: new Map([[descriptor.id, descriptor]]),
  };
  const read = state(2, [], { active: { revision: 1, version: 2 } });

  assert.equal(app.adopt(read, capture), true);
  assert.equal(app.peek().document.revision, 1);
  assert.equal(app.peek().document.stamp, 1);
});

test("message capture preserves a deferred document's identity and immutable fields", () => {
  for (const stamp of [null, 1]) {
    const app = capture();
    app.identify(1, stamp, true);
    const shown = app.peek().document;
    const body = { text: "A newly read message" };
    const messageBodies = new Map([["thread", new Map([["message", body]])]]);
    const read = state(2, [], { active: { revision: 2, version: 2 } });

    assert.equal(app.adopt(read, { ...shown, messageBodies }), true);
    const admitted = app.peek().document;
    assert.equal(admitted.revision, 1);
    assert.equal(admitted.stamp, stamp);
    assert.equal(admitted.registry, shown.registry);
    assert.equal(admitted.authored, shown.authored);
    assert.equal(admitted.descriptors, shown.descriptors);
    assert.throws(() => {
      body.text = "Changed after transfer";
    }, TypeError);
    assert.throws(() => messageBodies.clear(), /read-only/);
    assert.equal(
      admitted.messageBodies.get("thread").get("message").text,
      "A newly read message",
    );
    assert.throws(() => admitted.authored.clear(), /read-only/);
  }
});

test("document capture and its matching admitted reading publish atomically", () => {
  const app = setup();
  const seen = [];
  const rootAtom = app.select((root) => root).atom;
  registry.subscribe(
    Atom.make((get) => {
      const root = get(rootAtom);
      return [
        root.document.revision,
        root.authoritative?.active.revision ?? null,
        root.document.descriptors.get("next")?.document.revision ?? null,
        root.document.authored.has("next"),
        outcomeOf(get(app.foldOf("next")).widget?.state),
      ];
    }).pipe(Atom.withEquality((a, b) => Equal.equals(a, b))),
    (tuple) => seen.push(tuple),
    { immediate: true },
  );
  const nextDescriptor = {
    ...descriptor,
    id: "next",
    document: { kind: "page", revision: 2 },
  };
  const nextDocument = {
    ...app.peek().document,
    revision: 2,
    authored: new Map([
      [
        "next",
        {
          tag: "lf-choice",
          specs: new Map([["decide", spec]]),
          positions: {},
          state: { decide: { action: null, value: null, detail: {} } },
        },
      ],
    ]),
    descriptors: new Map([[nextDescriptor.id, nextDescriptor]]),
  };
  const read = state(
    2,
    [{ ...action("next-action"), id: "e-next", seq: 1, revision: 2, widget: "next" }],
    { active: { revision: 2, version: 2 } },
  );
  read.browser.views[2] = read.browser.views[1];
  read.browser.views[2].basis.revision = 2;
  delete read.browser.views[1];

  assert.equal(app.canAdopt(read, nextDocument), true);
  assert.equal(app.adopt(read, nextDocument), true);
  assert.deepEqual(seen, [
    [1, 1, null, false, null],
    [2, 2, 2, true, "accept"],
  ]);

  const staleDocument = { ...nextDocument, revision: 3 };
  assert.equal(app.adopt(read, staleDocument), false);
  assert.deepEqual(seen.at(-1), [2, 2, 2, true, "accept"]);
});

test("accepted reading order includes non-event activity and data taken in order", () => {
  const app = setup();
  const newer = state(3);
  newer.activity.state = "running";
  assert.equal(app.adopt(newer), true);
  // Transport asks the same question before preparing anything for an answer.
  assert.equal(app.overtaken(state(2)), true);
  assert.equal(app.overtaken(state(3)), false);
  assert.equal(app.adopt(state(2)), false);
  assert.equal(app.peek().authoritative.reading, "reading-3");
  assert.deepEqual(app.peek().effective.activity, newer.activity);
  const before = app.peek().semanticEpoch;
  assert.equal(
    app.acceptData({ version: "b", sources: { input: { value: 5 } } }, 2),
    true,
  );
  assert.equal(app.acceptData({ version: "a", sources: {} }, 1), false);
  assert.ok(app.peek().semanticEpoch > before);
  assert.equal(app.peek().data.sources.input.value, 5);
});

test("one publication keeps per-input workflows and user-first thread attention", () => {
  const app = setup();
  const reading = state(2);
  reading.browser.views[1].thread.threads = [
    servedThread(
      [
        {
          id: "root",
          kind: "comment",
          author: "user",
          ts: "2026-09-22T10:00:00-07:00",
          text: "First",
        },
        {
          id: "newer",
          kind: "reply",
          parent: "root",
          author: "user",
          ts: "2026-09-22T10:01:00-07:00",
          text: "Second",
        },
      ],
      { attention: "message:root" },
    ),
  ];
  // A question the user owes in the thread speaks for it, ahead of the agent's work.
  const asked = question("root");
  reading.browser.views[1].obligations = [asked];
  reading.workflows = [
    threadWorkflow("first-work", { state: "running", seen: true, seq: 1 }),
    threadWorkflow("second-work", { input: "newer", seq: 2 }),
  ];
  app.adopt(reading);
  const thread = app.peek().effective.thread.collection.threads[0];
  assert.deepEqual(
    thread.msgs.map((message) => [message.id, message.workflows[0]?.id]),
    [
      ["root", "first-work"],
      ["newer", "second-work"],
    ],
  );
  assert.deepEqual(thread.attention, asked);
  assert.equal(thread.workflows.length, 2);
  app.enqueue(
    { kind: "reply", parent: "root", attempt: "local", text: "Third", revision: 1 },
    "2026-09-22T10:02:00-07:00",
  );
  // The user's own send shows on its message at once; whose turn the thread is then
  // waits for the log's reading of it.
  const sent = app.peek().effective.thread.collection.threads[0];
  assert.deepEqual(
    sent.msgs.map((message) => [message.id, message.workflows[0]?.id]),
    [
      ["root", "first-work"],
      ["newer", "second-work"],
      ["pending:local", "pending:local"],
    ],
  );
  assert.equal(sent.msgs[2].workflows[0].local, true);
  assert.deepEqual(sent.attention, thread.attention);
});

test("a refused send hands its thread to the user to send again", () => {
  const app = setup();
  const reading = state(2);
  reading.browser.views[1].thread.threads = [
    servedThread([
      {
        id: "root",
        kind: "comment",
        author: "user",
        ts: "2026-09-22T10:00:00-07:00",
        text: "First",
      },
    ]),
  ];
  app.adopt(reading);
  app.enqueue(
    { kind: "reply", parent: "root", attempt: "local", text: "Second", revision: 1 },
    "2026-09-22T10:01:00-07:00",
  );
  assert.equal(app.peek().effective.thread.collection.threads[0].attention, null);
  app.refuse("local");
  // Where the thread stands, by the record that speaks for it.
  const standing = (held) => {
    const { attention } = held.peek().effective.thread.collection.threads[0];
    return [attention.id, attention.next_actor, attention.state, attention.reason];
  };
  assert.deepEqual(standing(app), [
    "update:rejected:local",
    "user",
    "waiting",
    "handed_back",
  ]);

  const acceptedApp = setup();
  const acceptedReading = structuredClone(reading);
  const accepted = threadWorkflow("accepted-send");
  acceptedReading.workflows = [accepted];
  acceptedReading.browser.views[1].obligations = [
    {
      ...OWED,
      id: accepted.obligation,
      source: { kind: "update", id: accepted.input, subject: accepted.subject },
      thread: "root",
      message: accepted.message,
      prompt: { text: null, target: accepted.input },
      workflow: accepted.id,
    },
  ];
  acceptedReading.browser.views[1].thread.threads[0].attention = accepted.obligation;
  acceptedApp.adopt(acceptedReading);
  acceptedApp.enqueue(
    { kind: "reply", parent: "root", attempt: "next", text: "Third", revision: 1 },
    "2026-09-22T10:02:00-07:00",
  );
  acceptedApp.refuse("next");
  assert.deepEqual(standing(acceptedApp), [
    "update:rejected:next",
    "user",
    "waiting",
    "handed_back",
  ]);
});

test("every thread gesture the ledger holds names the thread it stands in", () => {
  const gestured = (...events) => {
    const app = setup();
    const reading = state(2);
    reading.browser.views[1].thread.threads = [
      servedThread([
        {
          id: "root",
          kind: "comment",
          author: "user",
          ts: "2026-09-22T10:00:00-07:00",
          text: "First",
        },
      ]),
    ];
    app.adopt(reading);
    for (const event of events) app.enqueue(event, "2026-09-22T10:01:00-07:00");
    return app.peek().effective.thread.gestured;
  };
  const reaction = { kind: "reply", parent: "root", attempt: "mark", emoji: "👍" };
  for (const gesture of [
    { kind: "reply", parent: "root", attempt: "say", text: "Second", revision: 1 },
    reaction,
    { kind: "edit", message: "root", attempt: "rewrite", text: "First, again" },
    { kind: "resolve", parent: "root", attempt: "close" },
  ])
    assert.deepEqual(gestured(gesture), ["root"], gesture.kind);
  assert.deepEqual(
    gestured(reaction, { kind: "undo", undoes: "pending:mark", attempt: "unmark" }),
    ["root"],
  );
  assert.deepEqual(gestured(action("move")), []);
});

test("an answer concerns the thread it closes from the reading that logs it", () => {
  // A page suggestion that answers a thread stands in no thread, so accepting it draws
  // nothing there until the log closes the thread. The reading that does files the
  // acceptance under that thread, and the news the thread holds back shows with it.
  const app = createSemanticApplication({ registry });
  app.identify(1);
  app.adopt(servedReading("suggestion closes a thread"));
  app.enqueue(
    {
      kind: "action",
      widget: "sug-refill",
      action: "decide",
      detail: { outcome: "accept" },
      revision: 1,
      attempt: "accept",
    },
    "now",
  );
  assert.deepEqual(app.peek().effective.thread.gestured, []);
  const logged = servedReading("suggestion accepted");
  const accepted = logged.events.at(-1);
  app.accept("accept", accepted);
  app.adopt(logged);
  assert.deepEqual(app.peek().effective.thread.gestured, ["e1"]);

  // Taking the acceptance back concerns the thread it closed, which the undo reopens.
  const undoing = createSemanticApplication({ registry });
  undoing.identify(1);
  undoing.adopt(logged);
  undoing.enqueue({ kind: "undo", undoes: accepted.id, attempt: "take-back" }, "now");
  assert.deepEqual(undoing.peek().effective.thread.gestured, ["e1"]);
});

test("a refused local message publishes one failed workflow before retirement", () => {
  const app = setup();
  const event = {
    kind: "comment",
    attempt: "refused",
    text: "Please try this",
    revision: 1,
  };
  app.enqueue(event, "2026-09-22T10:00:00-07:00");
  const sending = app.peek().effective.workflows.at(-1);
  assert.deepEqual([sending.local, sending.state], [true, "waiting"]);
  app.refuse("refused");
  const failed = app.peek().effective.workflows.at(-1);
  assert.deepEqual(
    [failed.local, failed.state, failed.reason],
    [true, "waiting", "handed_back"],
  );
  // It serves the record of the resend it leaves, which is the user's.
  const resend = app
    .peek()
    .effective.obligations.all.find((item) => item.id === failed.obligation);
  assert.equal(resend.next_actor, "user");
  assert.equal(app.peek().effective.thread.collection.threads.length, 0);
  app.release(new Set(["refused"]));
  assert.equal(app.peek().effective.workflows.length, 0);
});

test("a send keeps whether it had to launch the agent while it waits", () => {
  const app = setup();
  const comment = (attempt) => ({ kind: "comment", attempt, text: "Hi", revision: 1 });
  app.enqueue(comment("first"), "now", "Hi", true);
  app.enqueue(comment("later"), "now");
  assert.deepEqual(
    app.peek().effective.workflows.map((item) => [item.local, item.launching]),
    [
      [true, true],
      [true, false],
    ],
  );
});

test("a local send's workflow takes the served workflow's shape", () => {
  const app = setup();
  app.enqueue(action("move"), "now");
  app.refuse("move");
  const [move] = app.peek().effective.workflows;
  assert.deepEqual(
    [move.subject, move.thread, move.obligation, move.coordinate],
    [{ kind: "widget", id: "choice" }, null, "update:rejected:move", coordinate],
  );
  app.release(new Set(["move"]));
  for (const event of [{ kind: "resolve", parent: "root" }]) {
    app.enqueue({ ...event, attempt: "other" }, "now");
    app.refuse("other");
    assert.deepEqual(app.peek().effective.workflows, []);
    app.release(new Set(["other"]));
  }
  // Every field the server sends, and what only the tab knows: that the send is its
  // own and whether it had to launch the agent.
  assert.deepEqual(
    Object.keys(move).sort(),
    [...Object.keys(servedWorkflow()), "local", "launching"].sort(),
  );
});

test("a version being marked read reads read, outside the gesture ledger", () => {
  const app = setup();
  const reading = state(2);
  const root = {
    id: "agent-root",
    kind: "comment",
    author: "agent",
    agent: "Agent",
    ts: "2026-09-22T10:00:00-07:00",
    seq: 1,
    text: "Answer",
  };
  reading.browser.views[1].thread.threads = [
    servedThread([root], { unread: { "agent-root": "agent-root" } }),
  ];
  app.adopt(reading);
  const thread = () => app.peek().effective.thread.collection.threads[0];
  assert.equal(thread().msgs[0].unread, true);
  assert.deepEqual(thread().unread, [{ message: "agent-root", version: "agent-root" }]);

  const original = [{ message: "agent-root", version: "agent-root" }];
  app.markRead(original);
  assert.equal(thread().msgs[0].unread, false);
  assert.deepEqual(thread().unread, []);
  assert.deepEqual(app.peek().unresolved, []);
  assert.deepEqual(app.peek().effective.sending, []);
  assert.deepEqual(app.peek().effective.workflows, []);
  app.settleMarkRead(original);
  assert.equal(thread().msgs[0].unread, true);

  // Marking read names one exact version; an edit's version is not it.
  const edited = structuredClone(reading);
  edited.browser.views[1].thread.threads[0].unread = { "agent-root": "edit-2" };
  app.adopt(edited);
  app.markRead(original);
  assert.equal(thread().msgs[0].unread, true);
});

test("semantic epochs include visible revision facts but not transport metadata", () => {
  const app = setup();
  const asked = state(2);
  const choice = wireObligation("choice", "lf-choice");
  asked.browser.views[1].obligations = [choice];
  const before = app.peek().semanticEpoch;
  app.adopt(asked);
  assert.ok(app.peek().semanticEpoch > before);

  const beforeRevisionFacts = app.peek().semanticEpoch;
  const revisionFacts = structuredClone(asked);
  revisionFacts.taken = 3;
  revisionFacts.browser.views[1].queues = obligationQueues([choice]);
  app.adopt(revisionFacts);
  assert.ok(app.peek().semanticEpoch > beforeRevisionFacts);
  const { basis: _basis, ...published } = revisionFacts.browser.views[1];
  assert.deepEqual(app.peek().effective.view, published);

  const stable = app.peek().semanticEpoch;
  const metadata = structuredClone(revisionFacts);
  metadata.taken = 4;
  metadata.browser.basis.through_seq = 7;
  metadata.browser.views[1].basis.through_seq = 7;
  app.adopt(metadata);
  assert.equal(app.peek().semanticEpoch, stable);
});

test("historical view projection uses the publisher's captured document contract", () => {
  const app = setup();
  const accepted = { ...action("first"), id: "e1", seq: 1 };
  const historical = state(2, [accepted]);
  const historicalSpec = { ...spec, historical: true };
  const slice = historical.browser.views[1].document.projection.widgets.choice;
  slice.entries[0].spec = historicalSpec;
  const projection = app.projectSlice(slice);
  assert.equal(projection.desired.get(JSON.stringify(coordinate)).e.id, "e1");
  assert.deepEqual(
    projection.desired.get(JSON.stringify(coordinate)).spec,
    historicalSpec,
  );
});

test("admitted edits, a raced undo refusal, and revisions share one sequence", () => {
  const sequence = servedGestureSequence();
  for (const refusalFirst of [false, true]) {
    const app = createSemanticApplication({ registry });
    app.identify(1);
    const declaration = sequence.declaration;
    const specs = new Map(Object.entries(declaration.verbs));
    const document = (revision) => ({
      ...app.peek().document,
      revision,
      registry: { "lf-draft": declaration, $states: { "lf-draft": sequence.stamped } },
      authored: new Map([
        [
          "draft-ops",
          {
            tag: "lf-draft",
            specs,
            positions: {},
            state: {
              edit: {
                action: null,
                value: sequence.authored[revision],
                detail: { value: sequence.authored[revision] },
              },
            },
          },
        ],
      ]),
      descriptors: new Map([
        [
          "draft-ops",
          {
            id: "draft-ops",
            tag: "lf-draft",
            declaration,
            document: { kind: "page", revision },
            parent: null,
            ancestors: [],
            quoted: false,
          },
        ],
      ]),
    });
    app.captureDocument(document(1));
    const adopt = (index) =>
      assert.equal(
        app.adopt(
          sequence.states[index],
          document(sequence.states[index].active.revision),
        ),
        true,
      );
    const value = () => foldedState(app, "draft-ops").edit.value;
    adopt(0);
    assert.equal(value(), "Authored words.");
    for (const [index, expected] of [
      [1, "First edit."],
      [2, "Second edit."],
      [3, "Authored words."],
    ]) {
      adopt(index);
      assert.equal(value(), expected);
      assert.deepEqual(
        [...registry.get(app.foldOf("draft-ops")).projection.desired.keys()],
        [JSON.stringify(["draft-ops", "draft-ops", "edit"])],
        "the wire and local gestures share the declared coordinate",
      );
    }

    // The other tab's accepted undo arrives while this tab is still sending its own.
    const undo = sequence.refused;
    app.enqueue(undo, "now");
    assert.equal(value(), "Second edit.");
    if (!refusalFirst)
      assert.equal(
        app.adopt(
          { ...sequence.states[4], taken: sequence.states[4].taken + 0.5 },
          document(1),
        ),
        true,
      );
    assert.equal(value(), "Second edit.");
    const publications = [];
    const stop = app.select((root) => root).subscribe(() => publications.push(value()));
    if (refusalFirst) adopt(4);
    else assert.equal(app.adopt(sequence.states[4], document(1)), false);
    app.refuse(undo.attempt);
    stop();
    assert.ok(publications.length > 1);
    assert.ok(
      publications.every((value) => value === "Second edit."),
      "fresh state and refusal never expose stale e3",
    );
    assert.equal(value(), "Second edit.");
    assert.equal(app.entry(undo.attempt).state, "refused");
    app.release(new Set([undo.attempt]));
    assert.ok(!app.entry(undo.attempt));

    adopt(5);
    assert.equal(value(), "Rewritten words.");
    const edit = app.enqueue(
      {
        ...sequence.commands[0],
        revision: 2,
        attempt: "sequence-new-edit",
        detail: { value: "Pending words." },
      },
      "now",
    );
    assert.equal(value(), "Pending words.");
    app.enqueue(
      { kind: "undo", undoes: edit.localId, attempt: "sequence-new-undo" },
      "now",
    );
    assert.equal(
      value(),
      "Rewritten words.",
      "undo cannot revive a retracted older edit",
    );
    const refusedPublications = [];
    const stopRefused = app
      .select((root) => root)
      .subscribe(() => refusedPublications.push(value()));
    adopt(5);
    assert.deepEqual(app.refuse("sequence-new-edit"), ["sequence-new-undo"]);
    stopRefused();
    assert.ok(refusedPublications.length > 1);
    assert.ok(refusedPublications.every((value) => value === "Rewritten words."));
    assert.equal(value(), "Rewritten words.", "refusal restores state before release");
    app.release(new Set(["sequence-new-edit"]));
    assert.equal(value(), "Rewritten words.");
    adopt(6);
    assert.equal(
      value(),
      "Rewritten words.",
      "a later revision inherits the retraction",
    );
  }
});

// A reading whose entry a widget's authored state can't hold, which only an internal
// fault serves, fails that widget's fold alone. The widget draws the state it last
// folded, the failure is reported, and the rest of the page takes the reading.
test("a widget whose fold fails keeps its last state while the page takes the reading", () => {
  const reported = [];
  const other = { ...descriptor, id: "other" };
  const authored = {
    tag: "lf-choice",
    specs: new Map([["decide", spec]]),
    state: { decide: { action: null, value: null, detail: {} } },
  };
  const app = setup([[other.id, other]], [[other.id, authored]], {
    reportFailure: (reason) => reported.push(reason.message),
  });
  const accepted = { ...action("first"), id: "e1", seq: 1 };
  app.adopt(state(2, [accepted]));
  assert.equal(decision(app), "accept");
  const contradicting = { ...action("second", "reject"), id: "e2", seq: 2 };
  const elsewhere = { ...action("third", "reject"), widget: "other", id: "e3", seq: 3 };
  const reading = state(3, [accepted, contradicting, elsewhere]);
  const choice = reading.browser.views[1].document.projection.widgets.choice;
  choice.entries[1].spec = { ...spec, unit: "option" };
  choice.desired = [contradicting.id];
  app.adopt(reading);
  assert.equal(decision(app), "accept");
  assert.equal(outcomeOf(registry.get(app.readingOf(descriptor)).state), "accept");
  assert.equal(outcomeOf(foldedState(app, "other")), "reject");
  assert.equal(app.peek().authoritative.taken, 3);
  assert.deepEqual(reported, ["Missing authored units for choice/decide"]);
});

// A widget whose first reading fails draws what its markup holds.
test("a widget whose first fold fails draws its authored state", () => {
  const reported = [];
  const app = capture([], [], { reportFailure: (reason) => reported.push(reason) });
  const reading = state(1, [{ ...action("first"), id: "e1", seq: 1 }]);
  reading.browser.views[1].document.projection.widgets.choice.entries[0].spec = {
    ...spec,
    unit: "option",
  };
  app.adopt(reading);
  assert.equal(decision(app), null);
  assert.equal(reported.length, 1);
});

// A row naming no record, which only an internal fault serves, is left out of its list
// and reported, and the rest of the reading stands.
test("a queue row naming no record is left out and the reading stands", () => {
  const reported = [];
  const app = setup([], [], {
    reportFailure: (reason) => reported.push(reason.message),
  });
  const reading = state(2, [{ ...action("first"), id: "e1", seq: 1 }]);
  reading.browser.views[1].queues = {
    on_user: [
      servedObligationRow(
        { id: "widget:nowhere", thread: null },
        { subject: { kind: "widget", id: "choice" } },
      ),
    ],
    on_agent: [],
    done: [],
  };
  app.adopt(reading);
  assert.equal(decision(app), "accept");
  assert.deepEqual(app.peek().effective.queues.on_user, []);
  assert.deepEqual(reported, ["Queue item widget:nowhere names no obligation"]);
});

test("receipt adoption keeps attempts until presentation proof and preserves dependent undo", () => {
  const app = setup();
  const first = app.enqueue(action("first"), "now");
  app.enqueue({ kind: "undo", undoes: first.localId, attempt: "undo" }, "now");
  assert.equal(decision(app), null);
  const accepted = { ...action("first"), id: "e1", seq: 1 };
  app.adopt(state(2, [accepted]));
  app.accept("first", accepted);
  assert.equal(app.peek().unresolved.length, 2);
  assert.equal(decision(app), null);
  app.present([accepted]);
  app.release(new Set(["first"]));
  assert.equal(decision(app), null);
  assert.equal(app.nameEvents("undo"), true);
  assert.equal(app.entry("undo").event.undoes, "e1");
});

test("an undo of an action the log has answered but no reading holds withdraws it at once", () => {
  const app = setup();
  const first = app.enqueue(action("first"), "now");
  app.accept("first", { ...action("first"), id: "e1", seq: 1 });
  assert.equal(app.entry("first").state, "accepted");
  assert.equal(decision(app), "accept");
  app.enqueue({ kind: "undo", undoes: first.localId, attempt: "undo" }, "now");
  assert.equal(decision(app), null);
});

// Each step is a signal and the entry's state after it: `null` once it has left. What
// the page draws follows the state: the gesture until a reading logs it, the log's
// event after, and neither once refused.
const lifecycle = [
  {
    name: "an action accepted before any reading holds it",
    event: action("gesture"),
    steps: [
      ["accept", "accepted", "gesture"],
      ["log", "accepted:logged", "log"],
      ["present", "accepted:presented", "log"],
      ["release", null, "log"],
    ],
  },
  {
    name: "an action a reading presents before its POST answers",
    event: action("gesture"),
    steps: [
      ["log", "sending:logged", "log"],
      ["present", "sending:presented", "log"],
      ["release", "sending:presented", "log"],
      ["accept", "accepted:presented", "log"],
      ["release", null, "log"],
    ],
  },
  {
    name: "a refused action",
    event: action("gesture"),
    steps: [
      ["refuse", "refused", null],
      ["release", null, null],
    ],
  },
  {
    name: "a comment accepted and then logged",
    event: { kind: "comment", attempt: "gesture", text: "Note", revision: 1 },
    steps: [
      ["accept", "accepted", "gesture"],
      ["log", null, "log"],
    ],
  },
  {
    name: "a comment logged before its POST answers",
    event: { kind: "comment", attempt: "gesture", text: "Note", revision: 1 },
    steps: [
      ["log", "sending:logged", "log"],
      ["present", "sending:logged", "log"],
      ["accept", null, "log"],
    ],
  },
];
for (const { name, event, steps } of lifecycle)
  test(`the ledger carries ${name} through one lifecycle`, () => {
    const app = setup();
    const logged = { ...event, id: "e1", seq: 1, author: "user", ts: "now" };
    const reading = state(2, event.kind === "action" ? [logged] : []);
    reading.events = [logged];
    if (event.kind === "comment")
      reading.browser.views[1].thread.threads = [servedThread([logged])];
    // Where the page draws the gesture from: its own entry, the log, or nowhere.
    const drawn = () => {
      if (event.kind === "action")
        return registry
          .get(app.foldOf("choice"))
          .projection.desired.get(JSON.stringify(coordinate))?.e.id === "e1"
          ? "log"
          : decision(app) === "accept"
            ? "gesture"
            : null;
      const [thread] = app.peek().effective.thread.collection.threads;
      return thread?.root.id === "e1" ? "log" : thread ? "gesture" : null;
    };
    const signals = {
      accept: () => app.accept("gesture", logged),
      refuse: () => app.refuse("gesture"),
      log: () => app.adopt(reading),
      present: () => app.present([logged]),
      release: () => app.release(new Set(["gesture"])),
    };
    app.enqueue(event, "now");
    assert.equal(app.entry("gesture").state, "sending");
    assert.deepEqual(app.peek().effective.sending, ["gesture"]);
    assert.equal(drawn(), "gesture");
    for (const [signal, next, from] of steps) {
      signals[signal]();
      assert.equal(app.entry("gesture")?.state ?? null, next, `after ${signal}`);
      assert.deepEqual(
        app.peek().effective.sending,
        next?.startsWith("sending") ? ["gesture"] : [],
        `sending after ${signal}`,
      );
      assert.equal(drawn(), from, `drawn after ${signal}`);
    }
  });

test("refusal takes the gestures that depend on the refused one with it", () => {
  const app = setup();
  const first = app.enqueue(action("first"), "now");
  app.enqueue({ kind: "undo", undoes: first.localId, attempt: "undo" }, "now");
  const comment = app.enqueue(
    { kind: "comment", attempt: "comment", text: "Note", revision: 1 },
    "now",
  );
  app.enqueue(
    {
      kind: "reply",
      parent: comment.localId,
      attempt: "reply",
      text: "More",
      revision: 1,
    },
    "now",
  );
  assert.deepEqual(app.refuse("first"), ["undo"]);
  assert.deepEqual(app.refuse("comment"), ["reply"]);
  assert.deepEqual(
    app.peek().unresolved.map((entry) => [entry.event.attempt, entry.state]),
    [
      ["first", "refused"],
      ["comment", "refused"],
    ],
  );
  assert.deepEqual(
    app.releasable().map((entry) => entry.event.attempt),
    ["first", "comment"],
  );
});

test("a comment the log holds leaves the ledger once its POST accepts it", () => {
  const app = capture();
  const comment = {
    kind: "comment",
    attempt: "comment",
    text: "Keep this",
    revision: 1,
  };
  app.enqueue(comment, "now");
  assert.equal(app.peek().phase, "waiting");
  assert.equal(
    app.peek().effective.thread.collection.threads[0].root.text,
    "Keep this",
  );
  assert.equal(app.peek().effective.thread.collection.phase, "waiting");
  assert.equal(app.peek().effective.thread.collection.threads.length, 1);
  const accepted = { ...comment, id: "e1", author: "user", ts: "now" };
  const read = state(2);
  read.events = [accepted];
  read.browser.views[1].thread.threads = [servedThread([accepted])];
  app.adopt(read);
  assert.equal(app.peek().effective.thread.collection.threads.length, 1);
  assert.equal(app.peek().unresolved.length, 1);
  app.accept("comment", accepted);
  assert.equal(app.peek().unresolved.length, 0);
  assert.equal(app.peek().effective.thread.collection.threads.length, 1);
  assert.equal(app.peek().effective.thread.collection.threads[0].root.id, "e1");
});

test("the reading that logs an accepted comment retires it in its own publication", () => {
  const app = setup();
  const comment = { kind: "comment", attempt: "note", text: "Note", revision: 1 };
  app.enqueue(comment, "now");
  const logged = { ...comment, id: "e1", seq: 1, author: "user", ts: "now" };
  app.accept("note", logged);
  const reading = state(2);
  reading.events = [logged];
  reading.browser.views[1].thread.threads = [servedThread([logged])];
  app.adopt(reading);
  assert.deepEqual(app.peek().unresolved, []);
  // The pass drawing that reading still reads the thread as the user's gesture, and
  // its proof moves nothing a paint reads.
  assert.deepEqual(app.peek().effective.thread.gestured, ["e1"]);
  const adopted = app.peek();
  app.present([logged]);
  assert.equal(app.peek(), adopted);
  // The next reading is news like any other.
  app.adopt(state(3));
  assert.deepEqual(app.peek().effective.thread.gestured, []);
});

// Whether the user's comment still counts as their gesture in its thread, after each
// step: held news shows in that thread until a pass has drawn the reading logging it.
const settling = [
  {
    name: "a reading the page failed to draw, and its retry",
    steps: ["accept", "log", "log", "present", "log"],
    gestured: [true, true, true, true, false],
  },
  {
    name: "an acceptance after a reading logged it, before the pass",
    steps: ["log", "accept", "present", "log"],
    gestured: [true, true, true, false],
  },
  {
    name: "an acceptance after the pass drew the reading logging it",
    steps: ["log", "present", "accept"],
    gestured: [true, true, false],
  },
];
for (const { name, steps, gestured } of settling)
  test(`a settled comment's thread stays gestured until it is drawn: ${name}`, () => {
    const app = setup();
    const comment = { kind: "comment", attempt: "note", text: "Note", revision: 1 };
    app.enqueue(comment, "now");
    const logged = { ...comment, id: "e1", seq: 1, author: "user", ts: "now" };
    let taken = 1;
    const signals = {
      accept: () => app.accept("note", logged),
      log: () => {
        const reading = state(++taken);
        reading.events = [logged];
        reading.browser.views[1].thread.threads = [servedThread([logged])];
        app.adopt(reading);
      },
      present: () => app.present([logged]),
    };
    steps.forEach((signal, index) => {
      signals[signal]();
      assert.equal(
        app.peek().effective.thread.gestured.length > 0,
        gestured[index],
        `after ${steps.slice(0, index + 1).join(", ")}`,
      );
    });
  });

test("refusal removes a local thread without requiring a saved reading", () => {
  const app = capture();
  app.enqueue(
    { kind: "comment", attempt: "early", text: "Keep my words", revision: 1 },
    "now",
  );
  assert.equal(app.peek().effective.thread.collection.threads.length, 1);
  app.refuse("early");
  assert.equal(app.peek().phase, "waiting");
  assert.deepEqual(app.peek().effective.thread.collection.threads, []);
});

for (const resolved of [null, { author: "user" }]) {
  test(`a pending user reply leaves ${resolved ? "a resolved" : "an open"} question's turn to the log`, () => {
    const app = setup();
    const root = {
      kind: "comment",
      id: "question",
      author: "agent",
      text: "Which one?",
      ts: "now",
    };
    // The server owes nobody a turn in a resolved thread; an open one waits on the
    // user's answer.
    const owed = resolved ? null : "user";
    const asked = question(root.id);
    const accepted = state(2);
    accepted.browser.views[1].obligations = resolved ? [] : [asked];
    accepted.browser.views[1].thread.threads = [
      servedThread([root], { resolved, attention: resolved ? null : asked.id }),
    ];
    app.adopt(accepted);
    const turn = () => {
      const thread = app.peek().effective.thread.collection.threads[0];
      return [thread.attention?.next_actor ?? null, thread.resolved];
    };
    assert.deepEqual(turn(), [owed, resolved]);

    // The reply reopens the thread it joins, which the gesture settles by itself; whose
    // turn the thread is then waits for the log's reading.
    app.enqueue(
      {
        kind: "reply",
        parent: root.id,
        attempt: "answer",
        text: "The first one.",
        revision: 1,
      },
      "now",
    );
    assert.deepEqual(turn(), [owed, null]);
    const answer = { kind: "reply", attempt: "answer", id: "e-answer" };
    app.accept("answer", answer);
    const logged = state(3);
    logged.events = [answer];
    logged.browser.views[1].thread.threads = accepted.browser.views[1].thread.threads;
    logged.browser.views[1].obligations = accepted.browser.views[1].obligations;
    app.adopt(logged);
    assert.deepEqual(app.peek().unresolved, []);
    assert.deepEqual(turn(), [owed, resolved]);

    // A refused reply is the user's to send again.
    app.enqueue(
      {
        kind: "reply",
        parent: root.id,
        attempt: "retry",
        text: "Still the first one.",
        revision: 1,
      },
      "now",
    );
    app.refuse("retry");
    assert.deepEqual(turn(), ["user", resolved]);
  });
}

test("a pending gesture leaves obligations and On Me as served until the log answers", () => {
  // The user's reaction answered the agent's question, so the server lists the obligation as
  // done. Which obligations taking it back reopens is the log's reading, so On Me moves
  // when the server answers the undo, not before.
  const item = {
    kind: "comment",
    id: "question",
    author: "agent",
    text: "Keep this chart?",
    ts: "now",
  };
  const kept = {
    kind: "reply",
    id: "kept",
    parent: item.id,
    author: "user",
    emoji: "👍",
    ts: "now",
  };
  const app = setup();
  const accepted = state(2, [kept]);
  const answered = {
    id: `message:${item.id}`,
    source: { kind: "message", id: item.id },
    thread: item.id,
    message: item.id,
    prompt: { text: item.text, target: null },
    answer: { value: { emoji: "👍" }, event: kept },
    end: null,
    ...ANSWERED,
  };
  accepted.browser.views[1].obligations = [answered];
  const done = servedObligationRow(answered, {
    kind: "message",
    subject: { kind: "thread", id: item.id },
  });
  accepted.browser.views[1].queues = { ...obligationQueues([]), done: [done] };
  accepted.browser.views[1].thread.threads = [servedThread([item, kept])];
  app.adopt(accepted);

  app.enqueue({ kind: "undo", undoes: kept.id, attempt: "take-back" }, "now");
  const pending = app.peek().effective;
  assert.deepEqual(pending.obligations.user, []);
  assert.deepEqual(pending.queues.on_user, []);
  assert.deepEqual(
    pending.queues.done.map(({ kind, id }) => [kind, id]),
    [["message", answered.id]],
  );

  const reopened = { ...answered, answer: null, ...OPEN };
  const undo = { kind: "undo", id: "e-undo", undoes: kept.id, attempt: "take-back" };
  const answeredUndo = state(3, [kept, undo]);
  answeredUndo.browser.views[1].obligations = [reopened];
  answeredUndo.browser.views[1].queues = {
    ...obligationQueues([]),
    on_user: [
      servedObligationRow(reopened, {
        kind: "message",
        subject: { kind: "thread", id: item.id },
      }),
    ],
  };
  answeredUndo.browser.views[1].thread.threads = [
    servedThread([item], { attention: reopened.id }),
  ];
  app.adopt(answeredUndo);
  const { thread, queues } = app.peek().effective;
  assert.deepEqual(thread.collection.threads[0].attention, reopened);
  assert.deepEqual(
    queues.on_user.map(({ kind, id }) => [kind, id]),
    [["message", answered.id]],
  );
});

test("the publisher carries the server's obligation reading, page obligations before thread obligations", () => {
  const app = capture();
  // The authored document names the obligation, but only the log's reading says whether it
  // still stands, so neither the wait for that reading nor an offline page lists it.
  for (const phase of ["waiting", "offline"]) {
    app.setPhase(phase);
    assert.deepEqual(app.peek().effective.obligations.all, []);
  }

  const read = state(2);
  const page = wireObligation("question", "section", "choice", "lf-choice");
  const threadAsk = {
    ...wireObligation("thread-ask", "section", "thread-choice", "lf-choice", "root-1"),
    ...WITHDRAWN,
  };
  read.browser.views[1].obligations = [page, threadAsk];
  app.adopt(read);

  const record = page;
  assert.deepEqual(app.peek().effective.obligations, {
    phase: "ready",
    all: [record, threadAsk],
    user: [record],
    unanswered: [record],
    byId: new Map([
      [record.id, record],
      [threadAsk.id, threadAsk],
    ]),
    // Where in `all` the obligations each id names a place for stand, by its source's
    // id and its context's, and the obligations each context holds.
    placeNames: new Map([
      ["choice", [0]],
      ["question", [0]],
      ["thread-choice", [1]],
      ["thread-ask", [1]],
    ]),
    contexts: new Map([
      ["question", new Set([record.id])],
      ["thread-ask", new Set([threadAsk.id])],
    ]),
  });
  assert.throws(() => {
    app.peek().effective.obligations.all[0].source.id = "other";
  }, TypeError);

  // A local gesture does not edit the reading: the user sees their answer in the
  // widget's own state at once, while the log answers which obligations still stand in the
  // state this POST returns.
  app.enqueue(action("answer"), "now");
  assert.deepEqual(
    app.peek().effective.obligations.user.map(({ source }) => source.id),
    ["choice"],
  );
  assert.equal(decision(app), "accept");
});

test("an unsettled report supplies desired widget state", () => {
  const valueSpec = {
    unit: "widget",
    record: { kind: "value", attr: "choice" },
  };
  const source = {
    ...descriptor,
    declaration: {
      attributes: {
        properties: { choice: { type: "string" } },
      },
      verbs: { preview: { ...valueSpec, writer: "agent" } },
    },
  };
  const app = setup([[source.id, source]]);
  const accepted = state(2);
  const report = {
    kind: "report",
    widget: source.id,
    action: "preview",
    detail: { value: "reported" },
    revision: 1,
    id: "report-1",
    seq: 1,
  };
  report.meaning = {
    state: definition(source.tag, valueSpec),
  };
  accepted.events = [report];
  accepted.browser.basis.through_seq = 1;
  accepted.browser.views[1].basis.through_seq = 1;
  accepted.browser.views[1].document.projection = servedProjection(
    [
      {
        event: report,
        coordinate: [source.id, source.id, "preview"],
        spec: valueSpec,
        scope: "page",
        value: "reported",
        restated: [],
        absorbed: false,
        stands: false,
      },
    ],
    [],
    [report.id],
  );

  app.adopt(accepted);
  assert.equal(foldedState(app, source.id).preview.action, "preview");
  assert.equal(foldedState(app, source.id).preview.value, "reported");
});

test("a reaction root is not a spoken turn awaiting the user", () => {
  const app = setup();
  const root = {
    kind: "comment",
    id: "reaction-root",
    author: "agent",
    emoji: "👍",
    parent: "passage",
    ts: "now",
  };
  const accepted = state(2);
  accepted.browser.views[1].thread.threads = [servedThread([root])];

  app.adopt(accepted);
  assert.equal(app.peek().effective.thread.collection.threads[0].attention, null);
});

test("a revision preserves pending delivery while replacing incompatible speculative state", () => {
  const app = setup();
  const pending = app.enqueue(action("old"), "now");
  app.enqueue({ kind: "undo", undoes: pending.localId, attempt: "undo-old" }, "now");
  const document = structuredClone(app.peek().document);
  document.revision = 2;
  const revisedSpec = {
    ...spec,
    writer: "user",
    record: { kind: "value", attr: "status" },
  };
  const declaration = {
    attributes: {
      properties: { status: { type: "integer" } },
    },
    verbs: { decide: revisedSpec },
  };
  document.registry = stamped({ ...document.registry, "lf-choice": declaration });
  document.descriptors.set("choice", {
    ...descriptor,
    declaration,
    document: { kind: "page", revision: 2 },
  });
  document.authored.set("choice", {
    tag: "lf-choice",
    specs: new Map([["decide", revisedSpec]]),
    positions: {},
    state: { decide: { action: null, value: 5, detail: { value: 5 } } },
  });
  const reading = state(2);
  reading.active.revision = 2;
  reading.browser.views[2] = reading.browser.views[1];
  reading.browser.views[2].basis.revision = 2;
  assert.equal(app.adopt(reading, document), true);
  assert.equal(foldedState(app, "choice").decide.value, 5);
  assert.equal(app.peek().unresolved.length, 2);
  const newAttempt = { ...action("new"), revision: 2, detail: { value: 7 } };
  app.enqueue(newAttempt, "now");
  assert.equal(foldedState(app, "choice").decide.value, 7);
  assert.equal(app.peek().unresolved.length, 3);
});

test("a pending undo keeps withdrawing its target once the log admits it under a revision", () => {
  const app = setup();
  const pending = app.enqueue(action("decided"), "now");
  app.enqueue(
    { kind: "undo", undoes: pending.localId, attempt: "undo-decided" },
    "now",
  );
  assert.equal(decision(app), null);
  // Revision 2 broadens the domain: the server keeps the admitted decision, while the
  // definition this tab recorded no longer equals the shown one.
  const broadened = {
    ...spec,
    writer: "user",
    detail: {
      ...spec.detail,
      properties: { outcome: { enum: ["accept", "reject", "defer"] } },
    },
  };
  const document = structuredClone(app.peek().document);
  document.revision = 2;
  document.registry = stamped({
    ...document.registry,
    "lf-choice": {
      verbs: { decide: broadened },
    },
  });
  document.descriptors.set("choice", {
    ...descriptor,
    declaration: document.registry["lf-choice"],
    document: { kind: "page", revision: 2 },
  });
  const reading = state(2, [{ ...action("decided"), id: "e1", seq: 1 }]);
  reading.active.revision = 2;
  reading.browser.views[2] = reading.browser.views[1];
  reading.browser.views[2].basis.revision = 2;
  assert.equal(app.adopt(reading, document), true);
  assert.equal(decision(app), null);
});

test("a revision changing a verb's writer retains delivery without drawing the old user gesture", () => {
  const app = setup();
  app.enqueue(action("old-user"), "now");
  assert.equal(decision(app), "accept");
  const document = structuredClone(app.peek().document);
  document.revision = 2;
  const agentSpec = { ...spec, writer: "agent" };
  const declaration = {
    verbs: { decide: agentSpec },
  };
  document.registry = stamped({ ...document.registry, "lf-choice": declaration });
  document.descriptors.set("choice", {
    ...descriptor,
    declaration,
    document: { kind: "page", revision: 2 },
  });
  document.authored.get("choice").specs.set("decide", agentSpec);
  const reading = state(2);
  reading.active.revision = 2;
  reading.browser.views[2] = reading.browser.views[1];
  reading.browser.views[2].basis.revision = 2;
  assert.equal(app.adopt(reading, document), true);
  assert.equal(decision(app), null);
  assert.equal(app.peek().unresolved.length, 1);
});

test("An obligation contains the local typed answer while completion waits for admission", () => {
  const declared = {
    ...descriptor,
    declaration: {
      ...descriptor.declaration,
      awaits: { value: "decide" },
    },
  };
  const app = capture([[declared.id, declared]]);
  const reading = state(2);
  const item = wireObligation("choice-context", "lf-context", "choice", "lf-choice");
  reading.browser.views[1].obligations = [item];
  reading.browser.views[1].queues = obligationQueues([item]);
  app.adopt(reading);
  assert.equal(app.peek().effective.obligations.all[0].answer, null);
  app.enqueue(action("typed"), "now");
  const pending = app.peek().effective.obligations;
  assert.deepEqual(pending.all[0].answer, {
    value: { outcome: "accept" },
    event: null,
  });
  assert.equal(pending.all[0].state, "waiting");
  assert.equal(pending.all[0], pending.user[0]);
  assert.equal(pending.all[0], pending.unanswered[0]);
  assert.equal(app.peek().effective.queues.on_user[0].kind, "widget");
  app.refuse("typed");
  assert.equal(app.peek().effective.obligations.all[0].answer, null);
});

test("empty completed answer and wrapper changes preserve obligation identity", () => {
  const choose = {
    unit: "widget",
    writer: "user",
    record: { kind: "attribute", attr: "selected" },
  };
  const declared = {
    ...descriptor,
    declaration: {
      verbs: { choose },
      awaits: { value: "choose" },
    },
  };
  const app = capture(
    [[declared.id, declared]],
    [
      [
        declared.id,
        {
          tag: declared.tag,
          specs: new Map([["choose", choose]]),
          state: { choose: { action: null, value: [], detail: { value: [] } } },
        },
      ],
    ],
  );
  const reading = state(2);
  const item = {
    ...wireObligation("choice", "lf-choice"),
    ...ANSWERED,
    answer: { value: [], event: null },
  };
  reading.browser.views[1].obligations = [item];
  reading.browser.views[1].queues = obligationQueues([item]);
  app.adopt(reading);
  assert.deepEqual(app.peek().effective.obligations.all[0].answer.value, []);
  assert.equal(app.peek().effective.queues.on_user.length, 0);
  assert.equal(app.peek().effective.queues.done[0].kind, "widget");
  const wrapped = structuredClone(reading);
  wrapped.taken = 3;
  wrapped.browser.views[1].obligations[0].prompt.target = "new-context";
  app.adopt(wrapped);
  assert.equal(app.peek().effective.obligations.all[0].id, "widget:choice");
  assert.equal(app.peek().effective.obligations.all[0].prompt.target, "new-context");
});

test("a pending undo's word reopens a completed empty answer and refusal restores it", () => {
  for (const [record, value] of [
    [{ kind: "attribute", attr: "selected" }, []],
    [{ kind: "body" }, ""],
  ]) {
    const choose = { unit: "widget", writer: "user", record };
    const answer = { unit: "widget", writer: "user" };
    const declared = {
      ...descriptor,
      declaration: {
        verbs: { choose, answer },
        awaits: { value: "choose" },
      },
    };
    const app = capture(
      [[declared.id, declared]],
      [
        [
          declared.id,
          {
            tag: declared.tag,
            specs: new Map([
              ["choose", choose],
              ["answer", answer],
            ]),
            state: {
              choose: { action: null, value, detail: { value } },
              answer: { action: null, value: null, detail: {} },
            },
          },
        ],
      ],
    );
    const accepted = {
      ...action("empty-answer"),
      action: "answer",
      detail: {},
      id: "e1",
      seq: 1,
    };
    const reading = state(2, [accepted]);
    const entry =
      reading.browser.views[1].document.projection.widgets.choice.entries[0];
    entry.spec = answer;
    entry.event.meaning.state = definition(declared.tag, answer);
    const item = {
      ...wireObligation("choice", "lf-choice"),
      ...ANSWERED,
      answer: { value, event: accepted },
    };
    reading.browser.views[1].obligations = [item];
    reading.browser.views[1].queues = obligationQueues([item]);
    app.adopt(reading);
    assert.deepEqual(app.peek().effective.obligations.all[0].answer.value, value);
    app.enqueue({ kind: "undo", undoes: accepted.id, attempt: "undo-empty" }, "now");
    // The widget says the undo leaves its question open, as the runtime asks it.
    app.answer("undo-empty", () => false);
    assert.equal(app.peek().effective.obligations.all[0].state, "waiting");
    assert.equal(app.peek().effective.obligations.all[0].answer, null);
    assert.equal(app.peek().effective.queues.on_user[0].obligation.answer, null);
    app.refuse("undo-empty");
    assert.deepEqual(app.peek().effective.obligations.all[0].answer.value, value);
  }
});

test("pending undo withdraws a decision an earlier Leaf recorded with another field", () => {
  const declared = {
    ...descriptor,
    declaration: {
      ...descriptor.declaration,
      awaits: { value: "decide" },
    },
  };
  const app = capture([[declared.id, declared]]);
  // A recorded definition carrying a field this Leaf's definition lacks: the verb flag
  // as `update`.
  const accepted = {
    ...action("decided"),
    id: "e1",
    seq: 1,
    meaning: {
      state: {
        ...definition("lf-choice", spec),
        update: false,
      },
    },
  };
  const reading = state(2, [accepted]);
  reading.browser.views[1].obligations = [
    {
      ...wireObligation("choice", "lf-choice"),
      ...ANSWERED,
      answer: { value: { outcome: "accept" }, event: accepted },
    },
  ];
  app.adopt(reading);
  app.enqueue({ kind: "undo", undoes: accepted.id, attempt: "undo-earlier" }, "now");
  assert.equal(app.peek().effective.obligations.all[0].answer, null);
});

test("pending undo removes a custom obligation answer before authoritative completion changes", () => {
  const declared = {
    ...descriptor,
    declaration: {
      ...descriptor.declaration,
      awaits: { value: "decide" },
    },
  };
  const app = capture([[declared.id, declared]]);
  const accepted = { ...action("decided"), id: "e1", seq: 1 };
  const reading = state(2, [accepted]);
  const item = {
    ...wireObligation("choice", "lf-choice"),
    ...ANSWERED,
    answer: { value: { outcome: "accept" }, event: accepted },
  };
  reading.browser.views[1].obligations = [item];
  reading.browser.views[1].queues = obligationQueues([item]);
  app.adopt(reading);
  assert.deepEqual(app.peek().effective.obligations.all[0].answer.value, {
    outcome: "accept",
  });
  app.enqueue({ kind: "undo", undoes: accepted.id, attempt: "undo-answer" }, "now");
  const pending = app.peek().effective.obligations.all[0];
  assert.equal(pending.state, "done");
  assert.equal(pending.answer, null);
  assert.equal(app.peek().effective.queues.done[0].obligation.answer, null);
  app.refuse("undo-answer");
  assert.deepEqual(app.peek().effective.obligations.all[0].answer.value, {
    outcome: "accept",
  });
  app.enqueue(action("re-pick", "reject"), "now");
  assert.deepEqual(app.peek().effective.obligations.all[0].answer, {
    value: { outcome: "reject" },
    event: null,
  });
  app.refuse("re-pick");
  assert.equal(app.peek().effective.obligations.all[0].answer.event.id, accepted.id);
});

test("unchanged selection republishes when a move changes its members", () => {
  const move = {
    unit: "unit",
    writer: "user",
    record: { kind: "position", within: "lf-audit-lane" },
  };
  const choose = {
    unit: "widget",
    writer: "user",
    record: { kind: "attribute", attr: "selected" },
  };
  const declared = (id, tag, verbs, parent = null) => ({
    ...descriptor,
    id,
    tag,
    declaration: {
      verbs: verbs,
    },
    parent: parent && { id: parent, tag: "lf-audit-manifest" },
    ancestors: [],
  });
  const board = declared("manifest", "lf-audit-manifest", { move });
  const north = declared("north", "lf-audit-lane", { choose }, "manifest");
  const south = declared("south", "lf-audit-lane", { choose }, "manifest");
  const cargo = declared("cargo", "lf-audit-cargo", {}, "north");
  const baseline = (owner, value) => [
    owner.id,
    {
      tag: owner.tag,
      specs: new Map([["choose", choose]]),
      state: { choose: { action: null, value, detail: { value } } },
    },
  ];
  const app = setup(
    [board, north, south, cargo].map((owner) => [owner.id, owner]),
    [
      [
        board.id,
        {
          tag: board.tag,
          specs: new Map([["move", move]]),
          state: {
            move: {
              value: { north: ["cargo"], south: [] },
              units: {},
              ranks: { cargo: "1" },
            },
          },
        },
      ],
      baseline(north, ["cargo"]),
      baseline(south, []),
    ],
  );
  const destination = app.readingOf(south);
  const before = registry.get(destination).state;
  let paints = 0;
  const stop = registry.subscribe(destination, () => paints++, { immediate: true });
  const placed = app.enqueue(
    {
      kind: "action",
      widget: "manifest",
      action: "move",
      detail: { unit: "cargo", value: "south", rank: "1" },
      revision: 1,
      attempt: "move",
    },
    "now",
  );
  assert.equal(paints, 2);
  assert.deepEqual(registry.get(destination).memberships, { selected: ["cargo"] });
  assert.deepEqual(registry.get(destination).state, before);
  app.enqueue({ kind: "undo", undoes: placed.localId, attempt: "undo" }, "now");
  assert.equal(paints, 3);
  assert.deepEqual(registry.get(destination).memberships, { selected: [] });
  stop();
});

test("parent memberships include flat creations until undone", () => {
  const sow = {
    unit: "seed",
    writer: "user",
    creates: { child: "lf-seedling", words: "label" },
  };
  const choose = {
    unit: "widget",
    writer: "user",
    record: { kind: "attribute", attr: "selected" },
  };
  const tray = {
    ...descriptor,
    id: "tray",
    tag: "lf-tray",
    declaration: {
      verbs: { sow, choose },
    },
  };
  const app = setup(
    [[tray.id, tray]],
    [
      [
        tray.id,
        {
          tag: tray.tag,
          specs: new Map([
            ["sow", sow],
            ["choose", choose],
          ]),
          state: {
            sow: { value: {}, units: {} },
            choose: { action: null, value: [], detail: { value: [] } },
          },
        },
      ],
    ],
  );
  const selected = app.readingOf(tray);
  const created = app.enqueue(
    {
      kind: "action",
      revision: 1,
      widget: "tray",
      action: "sow",
      detail: { seed: "elm", label: "Elm" },
      attempt: "sow-elm",
    },
    "now",
  );
  assert.deepEqual(registry.get(selected).memberships.selected, ["elm"]);
  app.enqueue({ kind: "undo", undoes: created.localId, attempt: "undo-sow" }, "now");
  assert.deepEqual(registry.get(selected).memberships.selected, []);
});
