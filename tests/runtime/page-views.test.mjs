/* What Place and Life make of the page's history: each part's rewrites, as its passages
   lived them, and each passage's own life. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { lifeOf } from "/runtime/panel/page-views/life-history.js";
import { nextRevision } from "/runtime/panel/page-views/page-history.js";
import { readLog, writingsOf } from "/runtime/panel/page-views/place-history.js";

/** @param {number} passage @param {string | null} id @param {string} words */
const says = (passage, id, words) => ({ passage, tag: "p", id, words });
/** @param {number} revision @param {any[]} splices */
const line = (revision, ...splices) => ({
  revision,
  activation: `r${revision}-0`,
  ts: new Date(revision * 1000).toISOString(),
  splices: splices.map(([at, drop, ...add]) => ({ at, drop, add })),
});
/** @param {ReturnType<typeof line>[]} lines */
const historyOf = (...lines) => {
  /** @type {ReturnType<typeof nextRevision>[]} */
  const revisions = [];
  for (const one of lines)
    revisions.push(nextRevision(revisions.at(-1)?.passages ?? [], one));
  return { revisions, whole: true };
};

test("a part's story follows its passages through rewrites, a move between parts and a cut", () => {
  const history = historyOf(
    line(1, [
      0,
      0,
      says(1, "boats", "Seven."),
      says(2, "boats", "Nine."),
      says(3, "fares", "£9"),
    ]),
    line(2, [0, 1, says(1, "boats", "Eight.")]),
    line(3, [1, 2, says(3, "fares", "£9"), says(2, "fares", "Nine.")]),
    line(4, [0, 1, says(1, "boats", "Seven.")], [2, 1]),
  );
  assert.deepEqual(
    history.revisions.at(-1)?.passages.map(({ passage }) => passage),
    [1, 3],
  );
  const [boats, fares] = writingsOf(
    [
      { id: "boats", words: "Seven." },
      { id: "fares", words: "£9" },
    ],
    history,
    new Map([["r2-0", { words: "Later, please", thread: "c1" }]]),
  );
  assert.deepEqual(
    boats?.map(({ at, edits, cause }) => [at, edits, cause?.words]),
    [
      [4000, [{ was: "Eight.", is: "Seven.", again: 1000 }], undefined],
      [2000, [{ was: "Seven.", is: "Eight.", again: null }], "Later, please"],
      [1000, [], undefined],
    ],
  );
  // The passage that moved in was never rewritten there, and was cut from there.
  assert.deepEqual(
    fares?.map(({ at, edits }) => [at, edits]),
    [
      [4000, [{ was: "Nine.", is: "", again: null }]],
      [1000, []],
    ],
  );
});

test("a passage in no named part is found by the words it says now", () => {
  const history = historyOf(
    line(1, [0, 0, says(1, null, "One"), says(2, null, "Two")]),
    line(2, [1, 1, says(2, null, "Three")]),
  );
  const writings = writingsOf(
    [
      { id: null, words: "One" },
      { id: null, words: "Three" },
    ],
    history,
    new Map(),
  );
  assert.deepEqual(
    writings.map((part) => part.length),
    [1, 2],
  );
});

test("a revision's cause is what it answers, or else the task in hand", () => {
  const ts = "2027-01-01T09:00:00Z";
  const log = /** @type {any[]} */ ([
    { id: "c1", kind: "comment", author: "user", text: "Shorter", ts },
    { id: "t1", kind: "task", author: "agent", title: "Check the fares", ts },
    {
      id: "s1",
      kind: "task_status",
      author: "agent",
      item: "t1",
      state: "running",
      ts,
    },
    { id: "a1", kind: "activation", author: "page", activation: "r1-0", ts },
    {
      id: "s2",
      kind: "task_status",
      author: "agent",
      item: "c1",
      state: "running",
      ts,
    },
    { id: "a2", kind: "activation", author: "page", activation: "r2-0", ts },
    {
      id: "r1",
      kind: "reply",
      author: "agent",
      parent: "c1",
      responds: "c1",
      text: "Cut",
      ts,
    },
    { id: "s3", kind: "task_status", author: "agent", item: "t1", state: "done", ts },
    { id: "a3", kind: "activation", author: "page", activation: "r3-0", ts },
  ]);
  const { causes, said } = readLog(log);
  assert.deepEqual(
    [...causes],
    [
      ["r1-0", { words: "Check the fares", thread: null }],
      ["r2-0", { words: "Shorter", thread: "c1" }],
      ["r3-0", null],
    ],
  );
  assert.deepEqual(
    said.map(({ words, thread }) => [words, thread]),
    [["Shorter", "c1"]],
  );
});

test("a passage's life holds each wording and the sentences each rewrite changed", () => {
  const history = historyOf(
    line(1, [0, 0, says(1, "boats", "One two. Three four."), says(2, "dogs", "Free.")]),
    line(2, [0, 2, says(2, "dogs", "Free."), says(1, "boats", "One two. Three five.")]),
    line(3, [0, 1]),
  );
  const said = (/** @type {number} */ at, /** @type {string[]} */ ids, quote = "") => ({
    at,
    words: "Why?",
    thread: "c1",
    ids,
    quote,
  });
  const life = lifeOf(history, 0, [
    said(1500, ["dogs"]),
    said(2500, ["boats"], "five"),
    said(3500, []),
  ]);
  const [boats, dogs] = [1, 2].map((passage) => life.lives.get(passage));
  // A move is no rewrite, and only the changed sentence is new.
  assert.deepEqual([dogs?.born, dogs?.last, dogs?.wordings.length], [0, 1, 1]);
  assert.deepEqual([boats?.born, boats?.last, boats?.wordings.length], [0, 2, 2]);
  assert.deepEqual(boats?.wordings[1]?.fresh, [[9 / 20, 1]]);
  assert.deepEqual([life.most, life.now, life.ever], [5, 4, 7]);
  // Each of the user's words stands in the revision they saw, and on the passage they
  // named there, or on none where they spoke of the whole page.
  assert.deepEqual(
    life.marks.map(({ column, passage }) => [column, passage]),
    [
      [0, 2],
      [1, 1],
      [2, null],
    ],
  );
});

test("a life read in pieces is the one read whole", () => {
  const history = historyOf(
    line(1, [0, 0, says(1, null, "One two.")]),
    line(2, [0, 1, says(1, null, "One three.")]),
    line(3, [0, 1]),
    line(4, [0, 0, says(2, null, "Four.")]),
  );
  let read = lifeOf({ revisions: [], whole: false }, 4, []);
  for (const count of [1, 2, 4])
    read = lifeOf(
      { revisions: history.revisions.slice(0, count), whole: count === 4 },
      4,
      [],
      read,
    );
  assert.deepEqual(read, lifeOf(history, 4, []));
});
