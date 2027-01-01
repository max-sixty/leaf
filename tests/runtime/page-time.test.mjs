/* What Time reads of a page's log and its private trace (panel/page-views/): why each wait
   was long, when the page was on a screen, and that it claims neither where nothing was
   recorded. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { readHistory } from "/runtime/panel/page-views/time-history.js";
import { inside, readTrace } from "/runtime/panel/page-views/trace-reading.js";

const MINUTE = 60_000;
const START = Date.parse("2026-12-28T09:00:00Z");
const at = (minute) => new Date(START + minute * MINUTE).toISOString();
const minutes = (stretches) =>
  stretches.map(({ from, to, why }) =>
    [(from - START) / MINUTE, (to - START) / MINUTE, why].filter(
      (one) => one !== undefined,
    ),
  );

const activity = (minute, step, rest = {}) => ({
  type: "activity",
  ts: at(minute),
  presence: "here",
  state: "idle",
  step,
  turn_opened: at(0),
  turn_closed: step === null ? at(minute) : null,
  ...rest,
});
const onScreen = (from, to, rest = {}) => ({
  type: "on_screen",
  ts: at(to),
  observed_at: at(to),
  ms: (to - from) * MINUTE,
  ...rest,
});
const exit = (minute, reason) => ({ type: "server_exit", ts: at(minute), reason });

test("a halt says why the agent could not be at work, and work or an open turn is none", () => {
  const { halts } = readTrace([
    activity(0, "working"),
    activity(5, "awaiting_user"),
    activity(10, "background"),
    activity(12, null, { failed: "rate_limit" }),
    activity(20, null, { failed: "rate_limit", state: "waiting" }),
    activity(30, null, { failed: "server_error" }),
    // A harness that shows no steps, with its turn open.
    activity(40, null, { turn_closed: null }),
    activity(50, null),
    activity(60, null, { presence: "gone" }),
  ]);
  assert.deepEqual(minutes(halts), [
    [5, 10, "asked"],
    [12, 30, "quota"],
    [30, 40, "failed"],
    [50, 60, "stopped"],
    [60, Infinity, "gone"],
  ]);
});

test("nothing is claimed while the server was down, unless it ended for want of an agent", () => {
  const rows = (reason) => [
    onScreen(0, 10),
    activity(10, null),
    exit(20, reason),
    activity(50, "working"),
    onScreen(60, 70),
  ];
  const stopped = readTrace(rows("stopped"));
  assert.deepEqual(minutes(stopped.halts), [[10, 20, "stopped"]]);
  assert.deepEqual(minutes(stopped.away), [
    [10, 20],
    [50, 60],
  ]);
  assert.deepEqual(minutes(readTrace(rows("orphaned")).halts), [
    [10, 20, "stopped"],
    [20, 50, "gone"],
  ]);
});

test("the page is away only between stretches, whichever tab showed it", () => {
  const { away } = readTrace([
    onScreen(0, 20),
    onScreen(5, 30),
    // Sent late, as by a browser that had lost the server.
    { ...onScreen(40, 45), ts: at(55) },
    onScreen(50, 60),
  ]);
  assert.deepEqual(minutes(away), [
    [30, 40],
    [45, 50],
  ]);
  assert.deepEqual(readTrace([]), { away: [], visits: [], halts: [] });
  assert.deepEqual(
    inside([{ from: 0, to: MINUTE - 1 }], { from: 0, to: Infinity }),
    [],
  );
});

test("rows that follow on are one visit, which ends once the page is left alone", () => {
  const touch = (from, to, after) =>
    onScreen(from, to, after === undefined ? {} : { last_input_ms: after * MINUTE });
  const visits = (...rows) => minutes(readTrace(rows).visits);
  // As down a long table, each row too short to count alone.
  assert.deepEqual(visits(touch(0, 0.5, 0.4), touch(0.5, 1, 0.3), touch(1, 1.5, 0.2)), [
    [0, 1.5],
  ]);
  // Read for a while without a touch, then left open for hours, then used again.
  assert.deepEqual(visits(touch(0, 200, 10), touch(200, 210, 5)), [
    [0, 10],
    [200, 210],
  ]);
  assert.deepEqual(visits(touch(0, 20)), [[0, 20]]);
});

const comment = (id, minute) => ({
  ...{ id, seq: minute, ts: at(minute), kind: "comment", author: "user", revision: 1 },
  text: `Question ${id}`,
  anchor: { element: "p" },
});
const reply = (id, to, minute) => ({
  ...{ id, seq: minute, ts: at(minute), kind: "reply", author: "agent", revision: 1 },
  ...{ parent: to, responds: to, text: "An answer" },
});
const task = (id, answer) => ({
  ...{ id, thread: id, source: { kind: "update", id } },
  ...(answer
    ? { state: "ended", end: { event: answer }, answer: { event: answer } }
    : { state: "waiting" }),
});
const stateOf = (tasks) => ({
  agent: "Claude",
  browser: { views: { 1: { tasks, questions: [] } } },
});

const answers = [reply("a1", "q1", 3), reply("b1", "q2", 12), reply("c1", "q3", 60)];
const log = [
  comment("q1", 1),
  answers[0],
  comment("q2", 10),
  answers[1],
  comment("q3", 20),
  answers[2],
  comment("q4", 65),
];
const state = stateOf([
  ...answers.map((answer) => task(answer.parent, answer)),
  task("q4", null),
]);

test("a long wait names what most of it went on, and its story says for how long", () => {
  const history = readHistory(log, state, [
    onScreen(0, 29),
    activity(0, "working"),
    activity(21, "awaiting_user"),
    activity(55, "working"),
    onScreen(54, 64),
    activity(66, null, { failed: "rate_limit" }),
  ]);
  const slow = [...history.slow].map(([strand, { took, why }]) => [
    strand.thread,
    took && took / MINUTE,
    why,
  ]);
  assert.deepEqual(slow, [
    ["q3", 40, "asked"],
    // Still waiting, so it has no length yet.
    ["q4", undefined, "quota"],
  ]);
  const story = history.strands.find(({ thread }) => thread === "q3");
  assert.deepEqual(
    story.moments.map(({ words }) => words),
    ["Question q3", "Waited for you in Claude, 34 min", "An answer"],
  );
  // The time at the page before the first act is part of its sitting.
  assert.deepEqual(minutes(history.sittings), [[0, 65]]);
  assert.deepEqual(minutes(history.away), [[29, 54]]);
});

test("without a trace, the log alone is drawn, and a silence ends a sitting", () => {
  const history = readHistory(log, state, null);
  assert.deepEqual(history.away, []);
  assert.ok(history.strands.every(({ halts }) => halts.length === 0));
  assert.deepEqual(minutes(history.sittings), [
    [1, 20],
    [60, 65],
  ]);

  // A request answered the next morning, soon after the agent took it up.
  const answer = reply("n1", "n", 905);
  const taken = {
    ...{ id: "d", seq: 900, ts: at(900), kind: "delivery", author: "page" },
    ...{ events: ["n"], phase: "opened" },
  };
  const night = readHistory(
    [comment("n", 1), taken, answer],
    stateOf([task("n", answer)]),
    null,
  );
  assert.deepEqual(minutes(night.sittings), [
    [1, 1],
    [905, 905],
  ]);
});
