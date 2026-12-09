import assert from "node:assert/strict";
import test from "node:test";
import {
  advanceCardIntent,
  findThreadEntry,
  pickThreadEntryForTarget,
  resolveCard,
} from "/runtime/annotations/annotation-overlay/margin-place.js";

const threadItem = (id, key = id, attempt = undefined) => ({
  id: `comment:${key}`,
  kind: "comment",
  thread: {
    id,
    root: { id, ...(attempt ? { attempt } : {}) },
    resolved: false,
  },
});

const entryWithThreads = (entryKey, targetId, items) => ({
  key: entryKey,
  targetId,
  title: entryKey,
  choices: items.length
    ? [{ key: "comment", kind: "comment", items, text: "" }]
    : [],
});

const intentFor = (entryKey, targetId, threadKey, index = 0, overrides = {}) => ({
  threadKey,
  entryKey,
  targetId,
  index,
  accompanies: false,
  forced: true,
  disclosed: false,
  origin: null,
  ...overrides,
});

test("resolveCard keeps a thread across pending -> canonical ID upgrades by threadKey", () => {
  const canonical = threadItem("ev_42", "attempt-1", "attempt-1");
  const entry = entryWithThreads("e1", "p1", [canonical]);
  const resolved = resolveCard(
    intentFor("e1", "p1", "attempt-1", 0),
    [entry],
    new Set(),
  );
  assert.ok(resolved);
  assert.equal(resolved.threadId, "ev_42");
  assert.equal(resolved.threadKey, "attempt-1");
  assert.equal(resolved.moved, false);
});

test("resolveCard follows a thread moved to another row and marks moved=true", () => {
  const item = threadItem("t1");
  const sectionEntry = entryWithThreads("id:p1", "p1", [item]);
  const resolved = resolveCard(
    intentFor("id:p1@quote", "p1", "t1", 0),
    [sectionEntry],
    new Set(),
  );
  assert.ok(resolved);
  assert.equal(resolved.entry.key, "id:p1");
  assert.equal(resolved.threadId, "t1");
  assert.equal(resolved.moved, true);
});

test("resolveCard returns null once a widget seat claims the thread", () => {
  const entry = entryWithThreads("e1", "p1", [threadItem("t1")]);
  assert.equal(
    resolveCard(intentFor("e1", "p1", "t1"), [entry], new Set(["t1"])),
    null,
  );
});

test("advanceCardIntent picks the next thread in the same row, clamping at the end", () => {
  const middleResolved = entryWithThreads("e1", "p1", [
    threadItem("t1"),
    threadItem("t3"),
  ]);
  const nextMiddle = advanceCardIntent(
    intentFor("e1", "p1", "t2", 1),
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
    intentFor("e1", "p1", "t3", 2),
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
    intentFor("id:mounts-p", "mounts-p", "t1", 0),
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
  assert.equal(
    advanceCardIntent(
      intentFor("id:p1", "p1", "t1", 0),
      [],
      [],
      new Set(),
    ),
    null,
  );
  const seatedRow = entryWithThreads("id:p1@quote", "p1", [threadItem("t2")]);
  assert.equal(
    advanceCardIntent(
      intentFor("id:p1", "p1", "t1", 0),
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
