/* What Place and Life make of the page's history: each part's rewrites, as its passages
   lived them, and each passage's own life. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { lifeOf } from "/runtime/panel/page-views/life-history.js";
import { nextRevision } from "/runtime/panel/page-views/page-history.js";
import { readPageLog } from "/runtime/panel/page-views/page-log.js";
import { storyOf } from "/runtime/panel/page-views/place.js";
import { writingsOf } from "/runtime/panel/page-views/place-history.js";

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
      { ids: new Set(["boats"]), unnamed: [] },
      { ids: new Set(["fares"]), unnamed: [] },
    ],
    history,
    new Map([["r2-0", { words: "Later, please", thread: "c1", answers: true }]]),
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
    line(2, [1, 1, says(2, null, "Three\nfour")]),
  );
  const writings = writingsOf(
    [
      { ids: new Set(), unnamed: ["One"] },
      { ids: new Set(), unnamed: ["Three four"] },
    ],
    history,
    new Map(),
  );
  assert.deepEqual(
    writings.map((part) => part.length),
    [1, 2],
  );
});

test("a revision answers only what it says it does, and any other is made during what is in hand", () => {
  const ts = "2027-01-01T09:00:00Z";
  const agent = { author: "agent", ts };
  /** @param {number} revision */
  const live = (revision) => ({
    id: `a${revision}`,
    kind: "activation",
    author: "page",
    activation: `r${revision}-0`,
    ts,
  });
  const running = { kind: "task_status", state: "running", ...agent };
  const log = /** @type {any[]} */ ([
    { id: "c1", kind: "comment", author: "user", text: "Shorter", ts },
    { id: "t1", kind: "task", title: "Check the fares", state: "running", ...agent },
    live(1),
    { id: "s2", item: "c1", ...running },
    live(2),
    {
      id: "r1",
      kind: "reply",
      parent: "c1",
      responds: "c1",
      text: "Cut",
      activation: "r3-0",
      ...agent,
    },
    live(4),
    { id: "s3", kind: "task_status", item: "t1", state: "done", ...agent },
    live(5),
    { id: "s4", item: "t1", ...running },
    { id: "h1", kind: "handoff", ...agent },
    live(6),
  ]);
  const task = { words: "Check the fares", thread: null, answers: false };
  const comment = { words: "Shorter", thread: "c1" };
  assert.deepEqual(
    [
      ...readPageLog({
        events: log,
        turns: {
          events: {},
          asks: [{ events: ["c1"], settled: "r1", stopped: null }],
        },
      }).causes,
    ],
    [
      ["r1-0", task],
      ["r2-0", { ...comment, answers: false }],
      ["r3-0", { ...comment, answers: true }],
      ["r4-0", task],
      ["r5-0", null],
      ["r6-0", null],
    ],
  );
});

test("a choice says its own sentence, and a run of the same one ends with the day", () => {
  /** @param {string} ts @param {object} rest */
  const act = (ts, rest) => ({
    id: "act",
    kind: "action",
    author: "user",
    widget: "w",
    detail: { value: "a" },
    ts,
    ...rest,
  });
  /** @param {object} rest @param {string[]} chosen */
  const words = (rest, chosen = []) =>
    readPageLog({
      events: /** @type {any[]} */ ([act("2027-01-01T09:00:00Z", rest)]),
      turns: { events: { act: { action: { form: "choice", chosen } } }, asks: [] },
    }).said[0]?.words;
  assert.equal(words({ summary: "Chose Ship it" }), "Chose Ship it");
  assert.equal(words({}, ["Ship it"]), "Chose Ship it");
  assert.equal(words({}), "Made a choice");

  const said = [
    "2026-12-31T12:00:00",
    "2026-12-31T13:00:00",
    "2027-01-01T12:00:00",
  ].map((at) => ({ at: Date.parse(at), words: "Chose Ship it", thread: null }));
  assert.deepEqual(
    storyOf({ writings: [], said }).map(({ times }) => times),
    [1, 2],
  );
});

/** @param {number | null} revision @param {any} anchor */
const remark = (revision, anchor) => ({
  // Revision 2 went live at 2000.
  ...{ at: 2500, revision, words: "Why?", thread: "c1", ids: [], anchor },
});

test("a passage's life holds each wording and the words its redline shows as new", () => {
  const history = historyOf(
    line(1, [0, 0, says(1, "boats", "Go. No."), says(2, "dogs", "Free.")]),
    line(2, [0, 2, says(2, "dogs", "Free."), says(1, "boats", "Go. Unavailable.")]),
    line(3, [0, 2, says(1, "boats", "Go. Unavailable. Unavailable.")]),
  );
  const life = lifeOf(history, 0, []);
  const [boats, dogs] = [1, 2].map((passage) => life.lives.get(passage));
  // A move is no rewrite.
  assert.deepEqual([dogs?.born, dogs?.cut, dogs?.wordings.length], [0, 2, 1]);
  assert.deepEqual([boats?.born, boats?.cut, boats?.size], [0, null, 3]);
  const fresh = boats?.wordings.map(({ words, fresh }) =>
    fresh.map(([from, to]) => words.slice(from * words.length, to * words.length)),
  );
  assert.deepEqual(
    fresh?.map((all) => all.join("").trim()),
    ["Go. No.", "Unavailable.", "Unavailable."],
  );
  assert.equal(life.room, 3);
});

test("a remark stands on the passage its anchor tells, in the revision it was made in", () => {
  const [early, late] = ["Early crossing at nine.", "Late crossing at nine."];
  const history = historyOf(
    line(1, [
      0,
      0,
      says(1, "boats", early),
      says(2, "boats", late),
      says(3, "x", "Ok"),
    ]),
    line(2, [2, 1, says(3, "x", "Ok. Ok.")]),
    line(3, [0, 2, says(4, "boats", "None.")]),
  );
  const quote = { element: "boats", quote: "nine" };
  const placed = (/** @type {any[]} */ ...said) =>
    lifeOf(history, 0, said).marks.map(({ column, passage, said }) => [
      column,
      passage,
      said.length,
    ]);
  const on = (/** @type {number | null} */ revision, /** @type {any} */ anchor) =>
    placed(remark(revision, anchor))[0];
  const told = { prefix: "Late crossing at ", suffix: "." };
  assert.deepEqual(on(1, { ...quote, ...told }), [0, 2, 1]);
  assert.deepEqual(on(1, { quote: "nine", ...told }), [0, 2, 1]);
  // Nothing tells two copies apart, or the words have gone.
  assert.deepEqual(on(1, quote), [0, null, 1]);
  assert.deepEqual(on(1, { quote: "ten", ...told }), [0, null, 1]);
  // One passage holds both copies.
  assert.deepEqual(on(2, { element: "x", quote: "Ok" }), [1, 3, 1]);
  // With no revision named, the one of its time; with no quote, the element's first.
  assert.deepEqual(on(null, { element: "boats" }), [1, 1, 1]);
  assert.deepEqual(on(3, null), [2, null, 1]);
  // Remarks in one place are one mark.
  const both = [remark(1, { ...quote, ...told }), remark(1, { ...quote, ...told })];
  assert.deepEqual(placed(...both, remark(3, null)), [
    [0, 2, 2],
    [2, null, 1],
  ]);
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
