import assert from "node:assert/strict";
import test from "node:test";
import { AtomRegistry } from "/vendor/effect-ui.js";
import { createSemanticApplication } from "../../browser/runtime/state/semantic-application.js";

// The registry every application here publishes in, which a test reads a selection of
// once (`readAtom` reads the page's own).
const registry = AtomRegistry.make();
import {
  servedGestureSequence,
  servedOnListRow,
  servedReading,
  servedState,
  servedThread,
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
// Where a question stands (`standing.py`): open on the user, answered, or withdrawn.
const OPEN = {
  next_actor: "user",
  state: "waiting",
  reason: null,
  outcome: null,
  answered: false,
};
const ANSWERED = {
  next_actor: null,
  state: "ended",
  reason: null,
  outcome: "done",
  answered: true,
};
const WITHDRAWN = { ...ANSWERED, outcome: "dropped", answered: false };
// The record the server publishes for a question the agent asked, so a record made
// from it carries every field the server sends.
const ASKED = servedReading("question").browser.views["1"].questions[0];
// The question the agent asked with the message `message` in `thread`.
const question = (thread, message = thread) => ({
  ...ASKED,
  id: `message:${message}`,
  source: { kind: "message", id: message },
  thread,
  message,
});
const wireQuestion = (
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
// A view's questions as the served lists hold them: each open on the user on their list,
// On Me, and each that is no longer open, done.
const questionOnLists = (records) => {
  const item = (record) =>
    servedOnListRow(record, {
      subject: { kind: "widget", id: record.source.id },
    });
  return {
    on_user: records.filter((record) => record.next_actor === "user").map(item),
    on_agent: [],
    done: records.filter((record) => record.state === "ended").map(item),
  };
};
const coordinate = ["choice", "choice", "decide"];
const action = (attempt, outcome = "accept") => ({
  kind: "action",
  widget: "choice",
  verb: "decide",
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
          document: {
            projection: {
              entries: events.map((event) => ({
                event: {
                  ...event,
                  meaning: {
                    ...event.meaning,
                    state: event.meaning?.state ?? definition("lf-choice", spec),
                  },
                },
                coordinate: [event.widget, event.widget, event.verb],
                spec,
                scope: "page",
                value: event.verb,
                restated: [],
                rank: null,
                in_force: true,
              })),
              actions: events.map((event) => event.id),
              desired: events.slice(-1).map((event) => event.id),
            },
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
    task: input,
    ...changes,
  });
const capture = (extraDescriptors = [], extraAuthored = []) => {
  const app = createSemanticApplication({ registry });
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
const setup = (extraDescriptors = [], extraAuthored = []) => {
  const app = capture(extraDescriptors, extraAuthored);
  app.adopt(state(1));
  return app;
};
// The outcome of the decision in force, or null while the widget is undecided.
const outcomeOf = (state) => state?.decide.detail.outcome ?? null;
const decision = (app) => outcomeOf(app.peek().effective.widgets.get("choice").state);

test("semantic publication calls onBegin before subscribers hear the new root", () => {
  const events = [];
  let begins = 0;
  const app = createSemanticApplication({
    registry,
    onBegin() {
      events.push(["begin", begins++]);
    },
  });

  let nested = false;
  app
    .select((root) => root.phase)
    .subscribe((phase) => {
      events.push(["phase", phase]);
      if (phase !== "offline" || nested) return;
      nested = true;
      app.acceptData({ version: "empty", sources: {} }, 1);
    });

  events.length = 0;
  app.setPhase("offline");
  assert.deepEqual(events, [
    ["begin", 0],
    ["phase", "offline"],
    ["begin", 1],
  ]);

  // Transport-only adoption still opens a fresh presentation boundary without moving
  // semantic state, while a no-op write skips `onBegin`.
  let semanticMoves = 0;
  const stopSemantic = app
    .select((root) => ({
      effective: root.effective,
      data: root.data,
      phase: root.phase,
      revision: root.document.revision,
    }))
    .subscribe(() => {
      semanticMoves += 1;
    });
  const beforeReach = semanticMoves;
  events.length = 0;
  app.setReach({ reach: "unreachable" });
  app.setReach({ reach: "unreachable" });
  assert.equal(semanticMoves, beforeReach);
  assert.deepEqual(events, [["begin", 2]]);
  stopSemantic();
});

test("one synchronous immutable reading combines authored, accepted, and later pending gestures", () => {
  const app = setup();
  const seen = [];
  app
    .select((root) => outcomeOf(root.effective.widgets.get("choice").state))
    .subscribe((value) => seen.push([value, app.peek().unresolved.length]));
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
  assert.throws(() => app.peek().effective.widgets.set("wrong", {}), TypeError);
  assert.throws(() => {
    app.peek().unresolved[1].event.verb = "other";
  }, TypeError);
  app.refuse("later");
  assert.equal(decision(app), "accept");
});

test("a gesture on one widget notifies that widget's selection alone, and dropping a widget removes it", () => {
  const others = Array.from({ length: 8 }, (_, k) => [
    `other-${k}`,
    {
      tag: "lf-choice",
      specs: new Map([["decide", spec]]),
      positions: {},
      state: { decide: { action: null, value: null, detail: {} } },
    },
  ]);
  const app = setup([], others);
  const otherDescriptor = {
    ...descriptor,
    id: "other-0",
  };
  const doc = app.peek().document;
  app.adopt(state(2), {
    ...doc,
    descriptors: new Map([...doc.descriptors, ["other-0", otherDescriptor]]),
  });
  let choiceNotified = 0;
  let otherNotified = 0;
  const choiceSel = app.selectWidget(descriptor);
  const otherSel = app.selectWidget(otherDescriptor);
  const stopChoice = choiceSel.subscribe(() => {
    choiceNotified += 1;
  });
  const stopOther = otherSel.subscribe(() => {
    otherNotified += 1;
  });
  const otherBefore = registry.get(otherSel.atom);
  app.enqueue(action("first"), "now");
  assert.equal(decision(app), "accept");
  assert.equal(choiceNotified, 2);
  assert.equal(otherNotified, 1);
  assert.equal(registry.get(otherSel.atom), otherBefore);
  stopChoice();
  stopOther();

  // Dropping a widget from the document capture removes it from effective widgets.
  const own = AtomRegistry.make();
  const revApp = createSemanticApplication({ registry: own });
  revApp.identify(1);
  const widget = () => ({
    tag: "lf-choice",
    specs: new Map([["decide", spec]]),
    positions: {},
    state: { decide: { action: null, value: null, detail: {} } },
  });
  const [kept, dropped, added] = [widget(), widget(), widget()];
  /** @param {[string, ReturnType<typeof widget>][]} authored */
  const captureDoc = (authored) =>
    revApp.captureDocument({
      ...revApp.peek().document,
      registry: stamped({
        "lf-choice": { verbs: { decide: { ...spec, writer: "user" } } },
      }),
      authored: new Map(authored),
      descriptors: new Map(),
    });
  captureDoc([
    ["kept", kept],
    ["dropped", dropped],
  ]);
  captureDoc([
    ["kept", kept],
    ["added", added],
  ]);
  assert.deepEqual([...revApp.peek().effective.widgets.keys()], ["kept", "added"]);
});

test("the public Thread collection contains conversations while page widgets stay page-wide", () => {
  const app = capture();
  const reading = state(1);
  const item = servedReading("suggestion accepted").browser.views["1"].questions[0];
  reading.browser.views[1].questions = [item];
  app.adopt(reading);

  const effective = app.peek().effective;
  assert.deepEqual(Object.keys(effective.thread.collection), ["phase", "threads"]);
  assert.deepEqual(effective.work.all, [item]);
});

test("one widget selection publishes optimistic state without writable access", () => {
  const app = setup();
  const selected = app.selectWidget(descriptor);
  const seen = [];
  const stop = selected.subscribe((reading) => seen.push(reading));
  assert.equal(registry.get(selected.atom).actions.decide.available, true);
  app.enqueue(action("first"), "now");
  assert.equal(outcomeOf(registry.get(selected.atom).state), "accept");
  assert.equal(seen.at(-1).actions.decide.inForce[0].event.attempt, "first");
  assert.throws(() => {
    registry.get(selected.atom).actions.decide.available = false;
  }, TypeError);
  const beforeUnrelated = seen.length;
  app.acceptData({ version: "unrelated", sources: { unrelated: { value: true } } }, 1);
  assert.equal(seen.length, beforeUnrelated);
  app.refuse("first");
  assert.equal(outcomeOf(registry.get(selected.atom).state), null);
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
  const selected = app.selectWidget(counted);
  const stop = selected.subscribe(() => {});
  const before = registry.get(selected.atom);
  const unread = reads;
  app.enqueue(
    { kind: "comment", attempt: "aside", text: "Elsewhere", revision: 1 },
    "now",
  );
  assert.equal(reads, unread);
  assert.equal(registry.get(selected.atom), before);
  app.enqueue(action("first"), "now");
  assert.ok(reads > unread);
  assert.equal(outcomeOf(registry.get(selected.atom).state), "accept");
  stop();
});

test("widget actions await a complete reading after loading or failed history", () => {
  const app = setup();
  const selected = app.selectWidget(descriptor);
  for (const phase of ["waiting", "offline", "ready"]) {
    app.setPhase(phase);
    assert.equal(
      registry.get(selected.atom).actions.decide.available,
      phase === "ready",
      phase,
    );
  }
});

test("an offline document publishes every host command as unavailable", () => {
  const app = setup();
  const pending = app.enqueue(action("first"), "now");
  assert.equal(
    registry.get(app.selectWidget(descriptor).atom).actions.decide.available,
    true,
  );
  assert.equal(
    registry.get(app.selectWidget(descriptor).atom).actions.decide.undo[0].id,
    pending.localId,
  );

  app.setHostAvailable(false);
  const reading = registry.get(app.selectWidget(descriptor).atom);
  assert.equal(reading.actions.decide.available, false);
  assert.equal(reading.actions.decide.unavailable, "no agent or server is available");
  assert.deepEqual(reading.actions.decide.undo, []);
  assert.equal(outcomeOf(reading.state), "accept");
});

test("widget undo candidates name only exact attempts currently in force", () => {
  const app = setup();
  const selected = app.selectWidget(descriptor);
  const pending = app.enqueue(action("first"), "now");
  assert.equal(registry.get(selected.atom).actions.decide.undo[0].attempt, "first");
  assert.equal(registry.get(selected.atom).actions.decide.undo[0].id, pending.localId);
  app.enqueue({ kind: "undo", undoes: pending.localId, attempt: "undo" }, "now");
  assert.deepEqual(registry.get(selected.atom).actions.decide.undo, []);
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

test("a publication that adds no widget event keeps the coverage selection", () => {
  // The applied stamp (`records/projection/presentation.js`) skips its walk of the log while
  // the records it last stamped stand, so its coverage selection must not fire until a
  // widget event joins.
  const app = setup();
  const covered = app.select((root) => root.effective.coverage);
  let notifications = 0;
  const stop = covered.subscribe(() => {
    notifications += 1;
  });
  const read = state(2);
  read.events = [{ ...action("old"), id: "e-old", seq: 1 }];
  app.adopt(read);
  const before = registry.get(covered.atom);
  const seenBefore = notifications;
  app.enqueue(
    { kind: "comment", attempt: "aside", text: "Elsewhere", revision: 1 },
    "now",
  );
  assert.equal(registry.get(covered.atom), before);
  assert.equal(notifications, seenBefore);
  const later = state(3);
  later.events = [...read.events, { ...action("new"), id: "e-new", seq: 2 }];
  app.adopt(later);
  assert.equal(registry.get(covered.atom).length, 2);
  assert.equal(notifications, seenBefore + 1);
  stop();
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
      .get(app.selectWidget(current).atom)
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
  app
    .select((root) => [
      root.document.revision,
      root.authoritative?.active.revision ?? null,
      root.document.descriptors.get("next")?.document.revision ?? null,
      root.document.authored.has("next"),
      outcomeOf(root.effective.widgets.get("next")?.state),
    ])
    .subscribe((tuple) => seen.push(tuple));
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
  let semanticMoves = 0;
  const stopSemantic = app
    .select((root) => ({
      effective: root.effective,
      data: root.data,
      phase: root.phase,
      revision: root.document.revision,
    }))
    .subscribe(() => {
      semanticMoves += 1;
    });
  const before = semanticMoves;
  assert.equal(
    app.acceptData({ version: "b", sources: { input: { value: 5 } } }, 2),
    true,
  );
  assert.equal(app.acceptData({ version: "a", sources: {} }, 1), false);
  assert.ok(semanticMoves > before);
  assert.equal(app.peek().data.sources.input.value, 5);
  stopSemantic();
});

test("one publication keeps per-input workflows and the user-first record leading a thread", () => {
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
      { leading: "message:root" },
    ),
  ];
  // A question the user owes in the thread speaks for it, ahead of the agent's work.
  const asked = question("root");
  reading.browser.views[1].questions = [asked];
  reading.workflows = [
    threadWorkflow("first-work", { state: "running", taken_in: true, seq: 1 }),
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
  assert.deepEqual(thread.leading, asked);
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
  assert.deepEqual(sent.leading, thread.leading);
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
    { kind: "resolve", thread: "root", attempt: "close" },
  ])
    assert.deepEqual(gestured(gesture), ["root"], gesture.kind);
  assert.deepEqual(
    gestured(reaction, { kind: "undo", undoes: "pending:mark", attempt: "unmark" }),
    ["root"],
  );
  assert.deepEqual(gestured(action("move")), []);
});

test("an answer concerns the thread it resolves from the reading that logs it", () => {
  // A page suggestion that answers a thread stands in no thread, so accepting it draws
  // nothing there until the log resolves the thread. The reading that does files the
  // acceptance under that thread, and the news the thread holds back shows with it.
  const app = createSemanticApplication({ registry });
  app.identify(1);
  app.adopt(servedReading("suggestion closes a thread"));
  app.enqueue(
    {
      kind: "action",
      widget: "sug-refill",
      verb: "decide",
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

test("a refused local message returns immediately to the server's state", () => {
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
  assert.deepEqual(app.peek().unresolved, []);
  assert.deepEqual(app.peek().effective.workflows, []);
  assert.equal(app.peek().effective.thread.collection.threads.length, 0);
});

test("a send keeps whether it had to launch the agent while it waits", () => {
  const app = setup();
  const comment = (attempt) => ({ kind: "comment", attempt, text: "Hi", revision: 1 });
  app.enqueue(comment("first"), "now", { plainText: "Hi", launching: true });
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
  app.enqueue(
    { kind: "comment", attempt: "send", text: "Please check", revision: 1 },
    "now",
  );
  const [send] = app.peek().effective.workflows;
  assert.deepEqual(
    [send.subject, send.thread, send.task, send.coordinate],
    [
      { kind: "thread", id: "pending:send" },
      "pending:send",
      "pending:send",
      ["thread", "pending:send"],
    ],
  );
  // Every field the server sends, and what only the tab knows: that the send is its
  // own, whether it had to launch the agent, and whether no session holds the page.
  assert.deepEqual(
    Object.keys(send).sort(),
    [...Object.keys(servedWorkflow()), "local", "launching", "unheld"].sort(),
  );
  assert.equal(send.unheld, true);
  // Claiming the page (or serving a hosted publication) clears `unheld` on served and
  // local workflows alike.
  const served = servedWorkflow({ id: "w-served", input: "c1" });
  const unheldState = state(2, [], {
    workflows: [served],
    activity: { presence: "gone" },
  });
  app.adopt(unheldState);
  assert.deepEqual(
    app.peek().effective.workflows.map((item) => [item.id, Boolean(item.unheld)]),
    [
      ["w-served", true],
      ["pending:send", true],
    ],
  );
  app.adopt(
    state(3, [], {
      workflows: [served],
      activity: { presence: "here" },
    }),
  );
  assert.deepEqual(
    app.peek().effective.workflows.map((item) => [item.id, Boolean(item.unheld)]),
    [
      ["w-served", false],
      ["pending:send", false],
    ],
  );
  app.adopt({
    ...state(4, [], {
      workflows: [served],
      activity: { presence: "gone" },
    }),
    publication: { agent: "Agent" },
  });
  assert.deepEqual(
    app.peek().effective.workflows.map((item) => [item.id, Boolean(item.unheld)]),
    [
      ["w-served", false],
      ["pending:send", false],
    ],
  );
  for (const event of [action("move"), { kind: "resolve", thread: "root" }]) {
    const other = setup();
    other.enqueue({ ...event, attempt: "other" }, "now");
    assert.deepEqual(other.peek().effective.workflows, []);
  }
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

test("semantic readings include visible revision facts but not transport metadata", () => {
  const app = setup();
  let semanticMoves = 0;
  const stopSemantic = app
    .select((root) => ({
      effective: root.effective,
      data: root.data,
      phase: root.phase,
      revision: root.document.revision,
    }))
    .subscribe(() => {
      semanticMoves += 1;
    });
  const asked = state(2);
  const choice = wireQuestion("choice", "lf-choice");
  asked.browser.views[1].questions = [choice];
  const before = semanticMoves;
  app.adopt(asked);
  assert.ok(semanticMoves > before);

  const beforeRevisionFacts = semanticMoves;
  const revisionFacts = structuredClone(asked);
  revisionFacts.taken = 3;
  revisionFacts.browser.views[1].on_lists = questionOnLists([choice]);
  app.adopt(revisionFacts);
  assert.ok(semanticMoves > beforeRevisionFacts);
  const { basis: _basis, ...published } = revisionFacts.browser.views[1];
  assert.deepEqual(app.peek().effective.view, published);

  const stable = semanticMoves;
  const metadata = structuredClone(revisionFacts);
  metadata.taken = 4;
  metadata.browser.basis.through_seq = 7;
  metadata.browser.views[1].basis.through_seq = 7;
  app.adopt(metadata);
  assert.equal(semanticMoves, stable);
  stopSemantic();
});

test("historical view projection uses the publisher's captured document contract", () => {
  const app = setup();
  const accepted = { ...action("first"), id: "e1", seq: 1 };
  const historical = state(2, [accepted]);
  const historicalSpec = { ...spec, historical: true };
  historical.browser.views[1].document.projection.entries[0].spec = historicalSpec;
  const projection = app.projectDocument(
    historical.browser.views[1].document.projection,
  );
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
    const value = () => app.peek().effective.widgets.get("draft-ops").state.edit.value;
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
        [...app.peek().effective.projection.desired.keys()],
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
    assert.equal(value(), "Rewritten words.", "refusal restores state immediately");
    assert.deepEqual(app.peek().unresolved, []);
    adopt(6);
    assert.equal(
      value(),
      "Rewritten words.",
      "a later revision inherits the retraction",
    );
  }
});

test("an undo of an action that has left the ledger names it by the log's id", () => {
  const app = setup();
  const first = app.enqueue(action("first"), "now");
  app.enqueue({ kind: "undo", undoes: first.localId, attempt: "undo" }, "now");
  assert.equal(decision(app), null);
  // Until the log takes the action, the undo would take back nothing it knows.
  assert.equal(app.nameEvents(app.entry("undo").event), null);
  const accepted = { ...action("first"), id: "e1", seq: 1 };
  app.adopt(state(2, [accepted]));
  app.accept("first", accepted);
  assert.deepEqual(
    app.peek().unresolved.map((entry) => entry.event.attempt),
    ["undo"],
  );
  assert.equal(decision(app), null);
  // The undo goes naming the action by the id the log gave it, read from the log.
  assert.equal(app.nameEvents(app.entry("undo").event)?.undoes, "e1");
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
// event after, and neither once refused. An action and a comment go through the same
// steps, and a pass drawing the reading moves neither.
const lifecycle = [
  {
    name: "an action accepted before any reading holds it",
    event: action("gesture"),
    steps: [
      ["accept", "accepted", "gesture"],
      ["log", null, "log"],
    ],
  },
  {
    name: "an action logged before its POST answers",
    event: action("gesture"),
    steps: [
      ["log", "sending:logged", "log"],
      ["present", "sending:logged", "log"],
      ["accept", null, "log"],
    ],
  },
  {
    name: "a refused action",
    event: action("gesture"),
    steps: [["refuse", null, null]],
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
        return app.peek().effective.projection.desired.get(JSON.stringify(coordinate))
          ?.e.id === "e1"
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
      present: () => app.markDrawn([logged.attempt]),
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
  assert.deepEqual(app.peek().unresolved, []);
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
  app.markDrawn([logged.attempt]);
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
      present: () => app.markDrawn([logged.attempt]),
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

test("a refused thread gesture and its dependents stay gestured until drawn", () => {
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
  const reaction = app.enqueue(
    { kind: "reply", parent: "root", attempt: "mark", emoji: "👍" },
    "now",
  );
  app.enqueue({ kind: "undo", undoes: reaction.localId, attempt: "unmark" }, "now");
  assert.deepEqual(app.refuse("mark"), ["unmark"]);
  assert.deepEqual(app.peek().unresolved, []);
  // Both the refused reaction and its dependent undo keep the thread gestured
  // through the refusal pass, and marking them drawn publishes nothing on its own.
  assert.deepEqual(app.peek().effective.thread.gestured, ["root"]);
  const refused = app.peek();
  app.markDrawn(["mark", "unmark"]);
  assert.equal(app.peek(), refused);
  // The next folding reading drops the drawn refusal so later news is not treated
  // as the user's own gesture.
  app.adopt(state(3));
  assert.deepEqual(app.peek().effective.thread.gestured, []);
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
    accepted.browser.views[1].questions = resolved ? [] : [asked];
    accepted.browser.views[1].thread.threads = [
      servedThread([root], { resolved, leading: resolved ? null : asked.id }),
    ];
    app.adopt(accepted);
    const turn = () => {
      const thread = app.peek().effective.thread.collection.threads[0];
      return [thread.leading?.next_actor ?? null, thread.resolved];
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
    logged.browser.views[1].questions = accepted.browser.views[1].questions;
    app.adopt(logged);
    assert.deepEqual(app.peek().unresolved, []);
    assert.deepEqual(turn(), [owed, resolved]);

    // A refused reply returns the thread to the server's reading.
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
    assert.deepEqual(turn(), [owed, resolved]);
  });
}

test("a pending gesture leaves questions and On Me as served until the log answers", () => {
  // The user's reaction answered the agent's question, so the server lists the question as
  // done. Which questions taking it back reopens is the log's reading, so On Me moves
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
  accepted.browser.views[1].questions = [answered];
  const done = servedOnListRow(answered, {
    subject: { kind: "thread", id: item.id },
  });
  accepted.browser.views[1].on_lists = { ...questionOnLists([]), done: [done] };
  accepted.browser.views[1].thread.threads = [servedThread([item, kept])];
  app.adopt(accepted);

  app.enqueue({ kind: "undo", undoes: kept.id, attempt: "take-back" }, "now");
  const pending = app.peek().effective;
  assert.deepEqual(pending.work.user, []);
  assert.deepEqual(pending.on_lists.on_user, []);
  assert.deepEqual(
    pending.on_lists.done.map(({ kind, id }) => [kind, id]),
    [["question", answered.id]],
  );

  const reopened = { ...answered, answer: null, ...OPEN };
  const undo = { kind: "undo", id: "e-undo", undoes: kept.id, attempt: "take-back" };
  const answeredUndo = state(3, [kept, undo]);
  answeredUndo.browser.views[1].questions = [reopened];
  answeredUndo.browser.views[1].on_lists = {
    ...questionOnLists([]),
    on_user: [
      servedOnListRow(reopened, {
        subject: { kind: "thread", id: item.id },
      }),
    ],
  };
  answeredUndo.browser.views[1].thread.threads = [
    servedThread([item], { leading: reopened.id }),
  ];
  app.adopt(answeredUndo);
  const { thread, on_lists: lists } = app.peek().effective;
  assert.deepEqual(thread.collection.threads[0].leading, reopened);
  assert.deepEqual(
    lists.on_user.map(({ kind, id }) => [kind, id]),
    [["question", answered.id]],
  );
});

test("the publisher carries the server's question reading, page questions before thread questions", () => {
  const app = capture();
  // The authored document names the question, but only the log's reading says whether it
  // still stands, so neither the wait for that reading nor an offline page lists it.
  for (const phase of ["waiting", "offline"]) {
    app.setPhase(phase);
    assert.deepEqual(app.peek().effective.work.all, []);
  }

  const read = state(2);
  const page = wireQuestion("question", "section", "choice", "lf-choice");
  const threadAsk = {
    ...wireQuestion("thread-ask", "section", "thread-choice", "lf-choice", "root-1"),
    ...WITHDRAWN,
  };
  read.browser.views[1].questions = [page, threadAsk];
  app.adopt(read);

  const record = page;
  assert.deepEqual(app.peek().effective.work, {
    phase: "ready",
    all: [record, threadAsk],
    user: [record],
    unanswered: [record],
    byId: new Map([
      [record.id, record],
      [threadAsk.id, threadAsk],
    ]),
    // Where in `all` the questions each id names a place for stand, by its source's
    // id and its context's, and the questions each context holds.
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
    // The live widget questions a region holds, the withdrawn thread ask none.
    liveWidgets: { onPage: [record], inMessages: [] },
  });
  assert.throws(() => {
    app.peek().effective.work.all[0].source.id = "other";
  }, TypeError);

  // A local gesture does not edit the reading: the user sees their answer in the
  // widget's own state at once, while the log answers which questions still stand in the
  // state this POST returns.
  app.enqueue(action("answer"), "now");
  assert.deepEqual(
    app.peek().effective.work.user.map(({ source }) => source.id),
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
    verb: "preview",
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
  accepted.browser.views[1].document.projection = {
    entries: [
      {
        event: report,
        coordinate: [source.id, source.id, "preview"],
        spec: valueSpec,
        scope: "page",
        value: "reported",
        restated: [],
        rank: null,
        in_force: false,
      },
    ],
    actions: [],
    desired: [report.id],
  };

  app.adopt(accepted);
  assert.equal(
    app.peek().effective.widgets.get(source.id).state.preview.action,
    "preview",
  );
  assert.equal(
    app.peek().effective.widgets.get(source.id).state.preview.value,
    "reported",
  );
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
  assert.equal(app.peek().effective.thread.collection.threads[0].leading, null);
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
  assert.equal(app.peek().effective.widgets.get("choice").state.decide.value, 5);
  assert.equal(app.peek().unresolved.length, 2);
  const newAttempt = { ...action("new"), revision: 2, detail: { value: 7 } };
  app.enqueue(newAttempt, "now");
  assert.equal(app.peek().effective.widgets.get("choice").state.decide.value, 7);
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

test("A question contains the local typed answer while completion waits for admission", () => {
  const declared = {
    ...descriptor,
    declaration: {
      ...descriptor.declaration,
      awaits: { value: "decide" },
    },
  };
  const app = capture([[declared.id, declared]]);
  const reading = state(2);
  const item = wireQuestion("choice-context", "lf-context", "choice", "lf-choice");
  reading.browser.views[1].questions = [item];
  reading.browser.views[1].on_lists = questionOnLists([item]);
  app.adopt(reading);
  assert.equal(app.peek().effective.work.all[0].answer, null);
  app.enqueue(action("typed"), "now");
  const pending = app.peek().effective.work;
  assert.deepEqual(pending.all[0].answer, {
    value: { outcome: "accept" },
    event: null,
  });
  assert.equal(pending.all[0].state, "waiting");
  assert.equal(pending.all[0], pending.user[0]);
  assert.equal(pending.all[0], pending.unanswered[0]);
  assert.equal(app.peek().effective.on_lists.on_user[0].kind, "question");
  app.refuse("typed");
  assert.equal(app.peek().effective.work.all[0].answer, null);
});

test("empty completed answer and wrapper changes preserve question identity", () => {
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
    ...wireQuestion("choice", "lf-choice"),
    ...ANSWERED,
    answer: { value: [], event: null },
  };
  reading.browser.views[1].questions = [item];
  reading.browser.views[1].on_lists = questionOnLists([item]);
  app.adopt(reading);
  assert.deepEqual(app.peek().effective.work.all[0].answer.value, []);
  assert.equal(app.peek().effective.on_lists.on_user.length, 0);
  assert.equal(app.peek().effective.on_lists.done[0].kind, "question");
  const wrapped = structuredClone(reading);
  wrapped.taken = 3;
  wrapped.browser.views[1].questions[0].prompt.target = "new-context";
  app.adopt(wrapped);
  assert.equal(app.peek().effective.work.all[0].id, "widget:choice");
  assert.equal(app.peek().effective.work.all[0].prompt.target, "new-context");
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
      verb: "answer",
      detail: {},
      id: "e1",
      seq: 1,
    };
    const reading = state(2, [accepted]);
    const entry = reading.browser.views[1].document.projection.entries[0];
    entry.spec = answer;
    entry.event.meaning.state = definition(declared.tag, answer);
    const item = {
      ...wireQuestion("choice", "lf-choice"),
      ...ANSWERED,
      answer: { value, event: accepted },
    };
    reading.browser.views[1].questions = [item];
    reading.browser.views[1].on_lists = questionOnLists([item]);
    app.adopt(reading);
    assert.deepEqual(app.peek().effective.work.all[0].answer.value, value);
    // The widget says the undo leaves its question open, as the runtime asks it.
    app.enqueue({ kind: "undo", undoes: accepted.id, attempt: "undo-empty" }, "now", {
      answered: () => false,
    });
    assert.equal(app.peek().effective.work.all[0].state, "waiting");
    assert.equal(app.peek().effective.work.all[0].answer, null);
    assert.equal(app.peek().effective.on_lists.on_user[0].record.answer, null);
    app.refuse("undo-empty");
    assert.deepEqual(app.peek().effective.work.all[0].answer.value, value);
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
  reading.browser.views[1].questions = [
    {
      ...wireQuestion("choice", "lf-choice"),
      ...ANSWERED,
      answer: { value: { outcome: "accept" }, event: accepted },
    },
  ];
  app.adopt(reading);
  app.enqueue({ kind: "undo", undoes: accepted.id, attempt: "undo-earlier" }, "now");
  assert.equal(app.peek().effective.work.all[0].answer, null);
});

test("pending undo removes a custom question answer before authoritative completion changes", () => {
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
    ...wireQuestion("choice", "lf-choice"),
    ...ANSWERED,
    answer: { value: { outcome: "accept" }, event: accepted },
  };
  reading.browser.views[1].questions = [item];
  reading.browser.views[1].on_lists = questionOnLists([item]);
  app.adopt(reading);
  assert.deepEqual(app.peek().effective.work.all[0].answer.value, {
    outcome: "accept",
  });
  app.enqueue({ kind: "undo", undoes: accepted.id, attempt: "undo-answer" }, "now");
  const pending = app.peek().effective.work.all[0];
  assert.equal(pending.state, "ended");
  assert.equal(pending.answer, null);
  assert.equal(app.peek().effective.on_lists.done[0].record.answer, null);
  app.refuse("undo-answer");
  assert.deepEqual(app.peek().effective.work.all[0].answer.value, {
    outcome: "accept",
  });
  app.enqueue(action("re-pick", "reject"), "now");
  assert.deepEqual(app.peek().effective.work.all[0].answer, {
    value: { outcome: "reject" },
    event: null,
  });
  app.refuse("re-pick");
  assert.equal(app.peek().effective.work.all[0].answer.event.id, accepted.id);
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
  const destination = app.selectWidget(south);
  const before = registry.get(destination.atom).state;
  let paints = 0;
  const stop = destination.subscribe(() => paints++);
  const placed = app.enqueue(
    {
      kind: "action",
      widget: "manifest",
      verb: "move",
      detail: { unit: "cargo", value: "south", rank: "1" },
      revision: 1,
      attempt: "move",
    },
    "now",
  );
  assert.equal(paints, 2);
  assert.deepEqual(registry.get(destination.atom).memberships, { selected: ["cargo"] });
  assert.deepEqual(registry.get(destination.atom).state, before);
  app.enqueue({ kind: "undo", undoes: placed.localId, attempt: "undo" }, "now");
  assert.equal(paints, 3);
  assert.deepEqual(registry.get(destination.atom).memberships, { selected: [] });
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
  const selected = app.selectWidget(tray);
  const created = app.enqueue(
    {
      kind: "action",
      revision: 1,
      widget: "tray",
      verb: "sow",
      detail: { seed: "elm", label: "Elm" },
      attempt: "sow-elm",
    },
    "now",
  );
  assert.deepEqual(registry.get(selected.atom).memberships.selected, ["elm"]);
  app.enqueue({ kind: "undo", undoes: created.localId, attempt: "undo-sow" }, "now");
  assert.deepEqual(registry.get(selected.atom).memberships.selected, []);
});
