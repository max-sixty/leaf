/* What Time reads of a page's log and its private trace (panel/page-views/): why each wait
   was long, when the page was on a screen, and that it claims neither where nothing was
   recorded. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { readPageLog } from "/runtime/panel/page-views/page-log.js";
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
  turn_closed: step === null ? at(minute) : null,
  ...rest,
});
const onScreen = (from, to, rest = {}) => ({
  type: "on_screen",
  ts: at(to),
  observed_at: at(to),
  ms: (to - from) * MINUTE,
  focused: true,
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
  // Left beside another window, and read without a touch on coming back to it.
  assert.deepEqual(visits({ ...touch(0, 60, 5), focused: false }, touch(60, 62)), [
    [0, 5],
    [60, 62],
  ]);
});

test("a server replaced during a halt leaves it whole", () => {
  const { halts } = readTrace([
    activity(0, null),
    exit(10, "replaced"),
    activity(10.1, null),
    activity(20, "working"),
  ]);
  assert.deepEqual(minutes(halts), [[0, 20, "stopped"]]);
});

const event = (kind, author, id, minute, rest = {}) => ({
  ...{ id, kind, author, seq: minute, ts: at(minute), attention: author === "user" },
  ...rest,
});
const comment = (id, minute, rest = {}) =>
  event("comment", "user", id, minute, {
    ...{ text: `Question ${id}`, revision: 1, anchor: { element: "p" }, ...rest },
  });
const reply = (id, to, minute, rest = {}) =>
  event("reply", "agent", id, minute, {
    ...{ parent: to, responds: to, text: "An answer", revision: 1, ...rest },
  });
const status = (id, item, minute, state, rest = {}) =>
  event("task_status", "agent", id, minute, { item, state, ...rest });
const live = (revision, minute) =>
  event("activation", "page", `v${revision}`, minute, {
    ...{ revision, activation: `r${revision}-0` },
  });
/** The server's reading of `log` (server/records/turns.ts), where `asks` says which events
 *  waited together and what ended the wait. */
const turnsOf = (log, asks) => ({
  events: Object.fromEntries(
    log.flatMap(({ id, kind, parent }) =>
      kind === "comment" || kind === "reply" ? [[id, { thread: parent ?? id }]] : [],
    ),
  ),
  asks: asks.map(([events, settled = null, stopped = null]) => ({
    ...{ events: [events].flat(), settled, stopped },
  })),
});
const read = (log, asks, rows = null, readAt = 1e6) =>
  readHistory(
    readPageLog({ events: log, turns: turnsOf(log, asks) }),
    "Claude",
    rows && { rows, at: START + readAt * MINUTE },
  );
const storyOf = (strand) => strand.moments.map(({ words }) => words);
const work = (strand) => minutes(strand.work);

const log = [
  comment("q1", 1),
  reply("a1", "q1", 3),
  comment("q2", 10),
  reply("b1", "q2", 12),
  comment("q3", 20),
  reply("c1", "q3", 60),
  comment("q4", 65),
];
const asked = [["q1", "a1"], ["q2", "b1"], ["q3", "c1"], ["q4"]];

test("a long wait names what most of it went on, and its story says for how long", () => {
  const history = read(log, asked, [
    onScreen(0, 29),
    activity(0, "working"),
    activity(21, "awaiting_user"),
    activity(55, "working"),
    onScreen(54, 64),
    activity(66, null, { failed: "rate_limit" }),
  ]);
  const slow = [...history.slow].map(([strand, { took, why }]) => [
    ...[strand.thread, took && took / MINUTE, why],
  ]);
  assert.deepEqual(slow, [
    ["q3", 40, "asked"],
    // Still waiting, so it has no length yet.
    ["q4", undefined, "quota"],
  ]);
  assert.deepEqual(storyOf(history.strands[2]), [
    "Question q3",
    "Waited for you in Claude, 34 min",
    "An answer",
  ]);
  // The time at the page before the first act is part of its sitting.
  assert.deepEqual(minutes(history.sittings), [[0, 65]]);
  assert.deepEqual(minutes(history.away), [[29, 54]]);
});

test("without a trace, the log alone is drawn, and a wait over a night is as long as it was", () => {
  const history = read(log, asked);
  assert.deepEqual(history.away, []);
  assert.ok(history.strands.every(({ halts }) => halts.length === 0));
  assert.deepEqual(minutes(history.sittings), [
    [1, 20],
    [60, 65],
  ]);

  const night = read(
    [
      comment("n", 1),
      event("delivery", "page", "d", 900, { events: ["n"], phase: "opened" }),
      reply("n1", "n", 905),
    ],
    [["n", "n1"]],
  );
  assert.deepEqual(minutes(night.sittings), [
    [1, 1],
    [905, 905],
  ]);
  assert.deepEqual(
    night.waits.map(({ took }) => took / MINUTE),
    [904],
  );
});

test("an answer ends its work, so a later revision isn't drawn as part of it", () => {
  const { strands } = read(
    [
      comment("q", 1),
      status("s", "q", 2, "running"),
      live(2, 3),
      reply("a", "q", 5, { activation: "r3-0", revision: 3 }),
      live(4, 9),
    ],
    [["q", "a"]],
  );
  assert.deepEqual(strands.map(storyOf), [
    ["Question q", "At work", "Page changed, r2", "Page changed, r3", "An answer"],
    ["Page changed, r4"],
  ]);
  assert.deepEqual(work(strands[0]), [[2, 5]]);
});

test("work starts as a task opens running, or as a reply says so", () => {
  const { strands } = read(
    [
      event("task", "agent", "t", 1, { title: "Check it", state: "running" }),
      comment("q", 2),
      reply("p", "q", 3, { responds: undefined, progress: true, start: { item: "q" } }),
      status("s", "t", 6, "done"),
      event("handoff", "agent", "h", 8),
    ],
    [["q"]],
  );
  assert.deepEqual(strands.map(work), [[[1, 6]], [[3, 8]]]);
  assert.deepEqual(minutes(strands), [
    [1, 6],
    [2, Infinity],
  ]);
});

test("what waited together is one strand, and a resolve ends its wait unanswered", () => {
  const { strands, waits } = read(
    [
      comment("q", 1),
      reply("more", "q", 2, { author: "user", responds: undefined, text: "And this" }),
      event("resolve", "user", "r", 8, { thread: "q" }),
    ],
    [[["q", "more"], null, "r"]],
  );
  assert.deepEqual(strands.map(storyOf), [["Question q", "And this"]]);
  assert.deepEqual(minutes(strands), [[1, 8]]);
  assert.deepEqual(waits, []);
});

test("a halt that stood as the trace was read is claimed no later than that", () => {
  const { strands } = read(
    [comment("before", 1), reply("a", "before", 30), comment("after", 31)],
    [["before", "a"], ["after"]],
    [activity(0, null)],
    20,
  );
  assert.deepEqual(
    strands.map(({ halts }) => minutes(halts)),
    [[[1, 20, "stopped"]], []],
  );
});

test("a comment of no words is a moment too", () => {
  const { strands } = read(
    [
      comment("d", 1, { text: "", drawing: { strokes: [] } }),
      comment("i", 2, { text: "![](/media/a.png)" }),
    ],
    [["d"], ["i"]],
  );
  assert.deepEqual(strands.map(storyOf), [["Drawing"], ["Image"]]);
});

test("the last words of a short history have room, and revisions alone draw a line", () => {
  const { lines } = read([comment("a", 0), comment("b", 20)], [["a"], ["b"]]);
  assert.equal(lines[0].labels.size, 2);
  const alone = read([live(1, 0), live(2, 5)], []);
  assert.deepEqual(
    alone.lines.map((line) => [line.alone, line.marks.length]),
    [[true, 2]],
  );
});
