import assert from "node:assert/strict";
import test from "node:test";
import {
  advanceCardIntent,
  findThreadEntry,
  pickThreadEntryForTarget,
  placeCard,
  readCard,
  resolveCard,
} from "/runtime/annotations/annotation-overlay/margin-place.js";

const { cardChoice } = await import("/runtime/records/thread/destination.js");

// What becomes of the card's thread as the inventory changes: the margin reads how the
// inventory stands for it (`readCard`), the opening chooses (`cardChoice`), and the card
// is placed for the choice (`placeCard`). `standing` is the thread as the log reads it.
const decide = ({ standing = null, editing = false, ...args }) => {
  const reading = readCard(args);
  const thread = standing && {
    resolved: Boolean(standing.resolved),
    seated: args.seated.has(standing.id),
  };
  return placeCard(cardChoice(reading.entries, thread, editing), reading, args.posture);
};

const threadItem = (id, key = id, attempt = undefined) => ({
  id: `comment:${key}`,
  kind: "comment",
  thread: {
    id,
    key: attempt ?? id,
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
  forced: true,
  disclosed: false,
  origin: null,
  ...overrides,
});

const readyControl =
  (changed = false) =>
  () => ({ state: "ready", changed });

test("resolveCard keeps a thread across pending -> canonical ID upgrades by threadKey", () => {
  const canonical = threadItem("ev_42", "attempt-1", "attempt-1");
  const entry = entryWithThreads("e1", "p1", [canonical]);
  const resolved = resolveCard(intentFor("e1", "attempt-1", 0), [entry], new Set());
  assert.ok(resolved);
  assert.equal(resolved.threadId, "ev_42");
  assert.equal(resolved.threadKey, "attempt-1");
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
  assert.equal(resolved.threadId, "t1");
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
  assert.equal(next?.forced, true);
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

test("findThreadEntry and pickThreadEntryForTarget match logged id, root key, and shown row preference", () => {
  const rowA = entryWithThreads("e1", "p1", [threadItem("t1", "k1", "k1")]);
  const rowB = entryWithThreads("e2", "p1", [threadItem("t2")]);
  assert.equal(findThreadEntry([rowA, rowB], "k1")?.item.thread.id, "t1");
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

test("the margin and the opening decide the next thread and focus landing for stay, advance, seat, and close", () => {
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
  assert.equal(stayedMoved.kind, "place");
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
  assert.equal(advancedFromCard.kind, "place");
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
  assert.equal(advancedElsewhere.kind, "place");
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

test("the opening lets a detached thread go open while the user is in the card or editing a reply", () => {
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

test("the opening keeps a thread whose next step a fold hides, and closes where the card has nowhere to step", () => {
  const entries = (next, overrides = {}) => ({
    here: "gone",
    room: true,
    inCard: false,
    next,
    ...overrides,
  });
  const resolved = { resolved: true, seated: false };
  assert.equal(
    cardChoice(
      entries({ key: "t2", state: "needs-unfold", moved: false }),
      resolved,
      false,
    ),
    "keep",
  );
  assert.equal(
    cardChoice(entries({ key: "t2", state: "ready", moved: true }), resolved, false),
    "advance",
  );
  assert.equal(
    cardChoice(
      entries({ key: "t2", state: "ready", moved: true }, { room: false }),
      resolved,
      false,
    ),
    "close",
  );
  assert.equal(
    cardChoice(
      entries({ key: "t2", state: "unavailable", moved: false }),
      resolved,
      false,
    ),
    "close",
  );
  assert.equal(cardChoice(entries(null), null, false), "close");
  assert.equal(
    cardChoice(
      { here: "unavailable", room: true, inCard: true, next: null },
      null,
      false,
    ),
    "close",
  );
});
