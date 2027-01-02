import assert from "node:assert/strict";
import test from "node:test";
import {
  advanceCardIntent,
  decideCardTransition,
  pickThreadEntryForTarget,
  resolveCard,
} from "/runtime/annotations/annotation-overlay/margin-place.js";
import { findThreadEntry } from "/runtime/features/margin-model.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { AtomRegistry } from "/vendor/effect-ui.js";
import { servedMessage, servedState, servedThread } from "../served.mjs";

const { replyContext } = await import("/runtime/records/drafts.js");
const { engagedAtom } = await import("/runtime/records/editor-sessions.js");
const { leaveMargin, openingMoves, record } =
  await import("/runtime/records/thread/destination.js");
const { threadStateAtom } = await import("/runtime/records/thread/state.js");
const { outletThreadsAtom } = await import("/runtime/records/thread/outlets.js");

// The log's threads, the thread `standing` states among them where it isn't withdrawn.
const serve = (standing) =>
  applicationState.adopt(
    servedState({
      browser: {
        views: {
          1: {
            thread: {
              threads: standing
                ? [
                    servedThread(
                      [servedMessage(standing.id, { kind: "comment", author: "user" })],
                      { resolved: standing.resolved },
                    ),
                  ]
                : [],
            },
          },
        },
      },
    }),
  );
const openThread = () => readAtom(openingMoves).asked;

// The margin's decision with the opening's own (`leaveMargin`) on the card's open
// thread, which `standing` states as the log does, null once withdrawn, and `editing` as
// a reply the user writes in it.
const decide = ({ standing, editing = false, ...args }) => {
  const { threadKey } = args.prev;
  applicationState.identify(1);
  serve({ id: threadKey, resolved: false });
  record(threadKey, "card");
  serve(standing);
  const registry = AtomRegistry.make({
    initialValues: [
      [threadStateAtom, readAtom(threadStateAtom)],
      [outletThreadsAtom, new Map([...args.seated].map((id) => [id, {}]))],
      [engagedAtom, new Set(editing ? [replyContext(threadKey)] : [])],
    ],
  });
  return decideCardTransition({
    ...args,
    leave: (inCard, next) =>
      leaveMargin((atom) => registry.get(atom), threadKey, inCard, next),
  });
};

const threadItem = (id) => ({
  id: `comment:${id}`,
  kind: "comment",
  thread: {
    id,
    resolved: false,
  },
});

const entryWithThreads = (entryKey, targetId, items) => ({
  key: entryKey,
  targetId,
  title: entryKey,
  choices: items.length ? [{ key: "comment", kind: "comment", items, text: "" }] : [],
});

const intentFor = (entryKey, threadKey, index = 0, overrides = {}) => ({
  threadKey,
  entryKey,
  index,
  accompanies: false,
  disclosed: false,
  origin: null,
  ...overrides,
});

const readyControl =
  (changed = false) =>
  () => ({ state: "ready", changed });

test("resolveCard keeps a thread across admission under its constant event id", () => {
  const canonical = threadItem("ev_42");
  const entry = entryWithThreads("e1", "p1", [canonical]);
  const resolved = resolveCard(intentFor("e1", "ev_42", 0), [entry], new Set());
  assert.ok(resolved);
  assert.equal(resolved.threadKey, "ev_42");
  assert.equal(resolved.moved, false);
});

test("resolveCard follows a thread moved to another row and marks moved=true", () => {
  const item = threadItem("t1");
  const sectionEntry = entryWithThreads("id:p1", "p1", [item]);
  const resolved = resolveCard(
    intentFor("id:p1@quote", "t1", 0),
    [sectionEntry],
    new Set(),
  );
  assert.ok(resolved);
  assert.equal(resolved.entry.key, "id:p1");
  assert.equal(resolved.threadKey, "t1");
  assert.equal(resolved.moved, true);
});

test("resolveCard returns null once a widget's outlet seats the thread", () => {
  const entry = entryWithThreads("e1", "p1", [threadItem("t1")]);
  assert.equal(resolveCard(intentFor("e1", "t1"), [entry], new Set(["t1"])), null);
});

test("advanceCardIntent picks the next thread in the same row, clamping at the end", () => {
  const middleResolved = entryWithThreads("e1", "p1", [
    threadItem("t1"),
    threadItem("t3"),
  ]);
  const nextMiddle = advanceCardIntent(
    intentFor("e1", "t2", 1),
    [middleResolved],
    ["t1", "t3"],
    new Set(),
  );
  assert.equal(nextMiddle?.threadKey, "t3");
  assert.equal(nextMiddle?.index, 1);

  const lastResolved = entryWithThreads("e1", "p1", [
    threadItem("t1"),
    threadItem("t2"),
  ]);
  const nextLast = advanceCardIntent(
    intentFor("e1", "t3", 2),
    [lastResolved],
    ["t1", "t2"],
    new Set(),
  );
  assert.equal(nextLast?.threadKey, "t2");
  assert.equal(nextLast?.index, 1);
});

test("advanceCardIntent moves to another unseated row on the same target when a row empties", () => {
  const quoteRow = entryWithThreads("id:mounts-p@January", "mounts-p", [
    threadItem("t2"),
  ]);
  const next = advanceCardIntent(
    intentFor("id:mounts-p", "t1", 0),
    [quoteRow],
    ["t2"],
    new Set(),
  );
  assert.equal(next?.threadKey, "t2");
  assert.equal(next?.entryKey, "id:mounts-p@January");
  assert.equal(next?.accompanies, true);
});

test("advanceCardIntent returns null when the last thread at a target leaves or remaining rows are seated", () => {
  assert.equal(advanceCardIntent(intentFor("id:p1", "t1", 0), [], [], new Set()), null);
  const seatedRow = entryWithThreads("id:p1@quote", "p1", [threadItem("t2")]);
  assert.equal(
    advanceCardIntent(
      intentFor("id:p1", "t1", 0),
      [seatedRow],
      ["t2"],
      new Set(["t2"]),
    ),
    null,
  );
});

test("findThreadEntry and pickThreadEntryForTarget match thread id and shown row preference", () => {
  const rowA = entryWithThreads("e1", "p1", [threadItem("t1")]);
  const rowB = entryWithThreads("e2", "p1", [threadItem("t2")]);
  assert.equal(findThreadEntry([rowA, rowB], "t1")?.item.thread.id, "t1");
  assert.equal(
    pickThreadEntryForTarget([rowA, rowB], ["t1", "t2"], "e2", () => false)?.key,
    "e2",
  );
  assert.equal(
    pickThreadEntryForTarget([rowA, rowB], ["t1", "t2"], null, (id) => id === "t1")
      ?.key,
    "e2",
  );
});

test("decideCardTransition decides both next thread and focus landing for stay, advance, seat, and close", () => {
  const sectionEntry = entryWithThreads("id:p1", "p1", [threadItem("t1")]);
  const stayedMoved = decide({
    prev: intentFor("id:p1@quote", "t1", 0),
    posture: "on-opener",
    inventory: [sectionEntry],
    targetThreadIds: ["t1"],
    seated: new Set(),
    standing: { id: "t1", resolved: false },
    room: true,
    accompaniesOnMove: () => true,
    controlFor: readyControl(true),
  });
  assert.equal(stayedMoved.kind, "stay");
  assert.equal(stayedMoved.moved, true);
  assert.equal(stayedMoved.intent.entryKey, "id:p1");
  assert.equal(stayedMoved.intent.accompanies, true);
  assert.equal(stayedMoved.landing, "opener");

  const advancedFromCard = decide({
    prev: intentFor("e1", "t1", 0),
    posture: "in-card",
    inventory: [entryWithThreads("e1", "p1", [threadItem("t2")])],
    targetThreadIds: ["t2"],
    seated: new Set(),
    standing: { id: "t1", resolved: true },
    room: true,
    accompaniesOnMove: () => false,
    controlFor: readyControl(false),
  });
  assert.equal(advancedFromCard.kind, "advance");
  assert.equal(advancedFromCard.intent.threadKey, "t2");
  assert.equal(advancedFromCard.landing, "card");

  const advancedElsewhere = decide({
    prev: intentFor("e1", "t1", 0),
    posture: "elsewhere",
    inventory: [entryWithThreads("e1", "p1", [threadItem("t2")])],
    targetThreadIds: ["t2"],
    seated: new Set(),
    standing: { id: "t1", resolved: true },
    room: true,
    accompaniesOnMove: () => false,
    controlFor: readyControl(false),
  });
  assert.equal(advancedElsewhere.kind, "advance");
  assert.equal(advancedElsewhere.landing, "none");

  const seatedInOutlet = decide({
    prev: intentFor("e1", "t1", 0),
    posture: "in-card",
    inventory: [entryWithThreads("e1", "p1", [threadItem("t1")])],
    targetThreadIds: ["t1"],
    seated: new Set(["t1"]),
    standing: { id: "t1", resolved: false },
    room: true,
    accompaniesOnMove: () => false,
    controlFor: readyControl(false),
  });
  // A widget's seat takes the thread, which stays open there.
  assert.deepEqual(seatedInOutlet, { kind: "yield" });

  const closedLastFromCard = decide({
    prev: intentFor("e1", "t1", 0),
    posture: "in-card",
    inventory: [],
    targetThreadIds: [],
    seated: new Set(),
    standing: { id: "t1", resolved: true },
    room: true,
    accompaniesOnMove: () => false,
    controlFor: readyControl(false),
  });
  assert.deepEqual(closedLastFromCard, { kind: "close", landing: "target" });

  const yieldedNarrow = decide({
    prev: intentFor("e1", "t1", 0),
    posture: "in-card",
    inventory: [entryWithThreads("e1", "p1", [threadItem("t1")])],
    targetThreadIds: ["t1"],
    seated: new Set(),
    standing: { id: "t1", resolved: false },
    room: false,
    accompaniesOnMove: () => false,
    controlFor: readyControl(false),
  });
  assert.deepEqual(yieldedNarrow, { kind: "yield" });
});

test("decideCardTransition yields a detached thread while the user is in the card or editing a reply", () => {
  const base = {
    prev: intentFor("e1", "t1", 0),
    inventory: [],
    targetThreadIds: [],
    seated: new Set(),
    room: true,
    accompaniesOnMove: () => false,
    controlFor: readyControl(false),
  };

  assert.deepEqual(
    decide({
      ...base,
      posture: "in-card",
      standing: { id: "t1", resolved: false },
    }),
    { kind: "yield" },
  );
  assert.deepEqual(
    decide({
      ...base,
      posture: "elsewhere",
      standing: { id: "t1", resolved: false },
      editing: true,
    }),
    { kind: "yield" },
  );
  assert.deepEqual(
    decide({
      ...base,
      posture: "in-card",
      standing: { id: "t1", resolved: true },
      editing: true,
    }),
    { kind: "yield" },
  );
  assert.deepEqual(
    decide({
      ...base,
      posture: "elsewhere",
      standing: { id: "t1", resolved: false },
    }),
    { kind: "close", landing: "none" },
  );
});

test("the opening steps on with the card, whose next row opens the options folded over its thread, and closes with it", () => {
  const leaving = (overrides) =>
    decide({
      prev: intentFor("e1", "t1", 0),
      posture: "elsewhere",
      inventory: [entryWithThreads("e1", "p1", [threadItem("t2")])],
      targetThreadIds: ["t2"],
      seated: new Set(),
      standing: { id: "t1", resolved: true },
      room: true,
      accompaniesOnMove: () => false,
      controlFor: readyControl(false),
      ...overrides,
    });
  const controlled = (state) => ({ controlFor: () => ({ state, changed: false }) });

  assert.equal(leaving({}).kind, "advance");
  assert.deepEqual(openThread(), { key: "t2", reader: "card" });

  // Its first thread withdrawn, as by an undo, rather than resolved.
  assert.equal(leaving({ standing: null }).kind, "advance");
  assert.equal(openThread().key, "t2");

  const unfolds = leaving(controlled("folded"));
  assert.equal(unfolds.kind, "advance");
  assert.equal(unfolds.intent.disclosed, true);
  assert.equal(openThread().key, "t2");

  assert.deepEqual(leaving(controlled("unavailable")), {
    kind: "close",
    landing: "none",
  });
  assert.equal(openThread(), null);

  assert.deepEqual(
    leaving({
      inventory: [entryWithThreads("e2", "p1", [threadItem("t2")])],
      room: false,
    }),
    { kind: "close", landing: "none" },
  );
  assert.equal(openThread(), null);

  // An open thread leaves the margin with nobody in it, though another waits there.
  assert.equal(leaving({ standing: { id: "t1", resolved: false } }).kind, "close");
  assert.equal(openThread(), null);

  assert.equal(
    leaving({ posture: "in-card", standing: { id: "t1", resolved: false } }).kind,
    "yield",
  );
  assert.equal(openThread().key, "t1");
});

test("decideCardTransition keeps the card of a thread whose new row folds its control", () => {
  const folding = (over) =>
    decide({
      prev: intentFor("id:p1@quote", "t1", 0),
      posture: "in-card",
      inventory: [entryWithThreads("id:sug", "sug", [threadItem("t1")])],
      targetThreadIds: ["t1"],
      seated: new Set(),
      standing: { id: "t1", resolved: false },
      room: true,
      accompaniesOnMove: () => true,
      controlFor: () => ({ state: "folded", changed: true }),
      ...over,
    });
  const moved = folding({});
  assert.equal(moved.kind, "stay");
  assert.equal(moved.intent.entryKey, "id:sug");
  assert.equal(moved.intent.disclosed, true);

  // The row folds over the thread the card already hangs there for, and over the control
  // the user stands on.
  const stood = folding({ prev: intentFor("id:sug", "t1", 0), posture: "on-opener" });
  assert.equal(stood.intent.disclosed, true);
  assert.equal(stood.landing, "opener");
});

test("a thread whose own row has no control to hang from goes to the panel with the user in its card, else closes", () => {
  const unheld = (posture, editing) =>
    decide({
      prev: intentFor("e1", "t1", 0),
      posture,
      editing,
      inventory: [entryWithThreads("e1", "p1", [threadItem("t1")])],
      targetThreadIds: ["t1"],
      seated: new Set(),
      standing: { id: "t1", resolved: false },
      room: true,
      accompaniesOnMove: () => false,
      controlFor: () => ({ state: "unavailable", changed: false }),
    });
  assert.deepEqual(unheld("in-card", false), { kind: "yield" });
  assert.deepEqual(unheld("elsewhere", true), { kind: "yield" });
  assert.deepEqual(unheld("elsewhere", false), {
    kind: "close",
    landing: "none",
  });
});
