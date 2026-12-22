/* What the status says for each served activity reading (`state/activity-words.js`).

   Every case starts from the activity the server sends for a page a live session holds
   (`served.mjs`), changing only the fields the case is about, and reads it at the moment
   that reading was taken. Which activity a log and a claim come to is the server's
   fold, held by `tests/model/test_activity.py`. */

import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";

import { pageStatus, statusModel } from "/runtime/state/activity-words.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { ServerClock } from "/runtime/state/clock.js";
import { getService } from "/runtime/base/document-context.js";
import { servedActivity, servedReading } from "../served.mjs";

// The fields of each reading the status tells apart (`activity.py`): the agent at
// work, or held by a dialog in its own window; there and taking input; there with the
// work it had in hand gone quiet, or stopped with its turn; away between turns, or away
// with an update only the user's nudge moves; and no session holding the page.
const WORKING = { state: "running" };
const TERMINAL = { state: "running", intervention: "terminal" };
const READY = { presence: "here", state: "waiting" };
const QUIET = {
  presence: "here",
  state: "stalled",
  reason: "quiet",
};
const STOPPED = { ...QUIET, reason: "stopped" };
const AWAY = { presence: "away", state: "waiting" };
const STRANDED = {
  ...AWAY,
  state: "stalled",
  reason: "stopped",
  intervention: "nudge",
};
const GONE = { presence: "gone" };
const RECLAIM = { ...GONE, state: "waiting", intervention: "reclaim" };
const RELAY = { ...AWAY, intervention: "relay" };
const READINGS = { WORKING, READY, QUIET, AWAY, GONE };

const NOW = Date.parse(servedActivity().ts);
const minutesAgo = (minutes) => new Date(NOW - minutes * 60_000).toISOString();
const NO_ON_LISTS = { on_user: [], on_agent: [], done: [] };

// The page's served state with `activity`, as the status reads it.
const state = (activity) => ({
  activity: servedActivity(activity),
  agent: "Claude",
  publication: null,
});
// The row's words and the disclosure's, for one activity reading.
const said = (activity) => {
  const { summary, explanation } = pageStatus(readAtom, state(activity));
  return [summary, explanation];
};

// Each test at `NOW`, which the clock reads at its tick.
test.beforeEach((t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  return getService(ServerClock).tickClock((message) => {
    throw new Error(message);
  });
});

test("working says the agent's own sentence, dated only in the disclosure", () => {
  const work = { ...WORKING, detail: "revising the plan", ts: minutesAgo(0) };
  assert.deepEqual(said({ ...work, counts: { undelivered: 1 } }), [
    "revising the plan",
    "revising the plan (just now). Answers and comments are queued for Claude.",
  ]);
  assert.deepEqual(said({ ...work, ts: minutesAgo(5) }), [
    "revising the plan",
    "revising the plan (5m ago)",
  ]);
});

test("authored activity detail retains its exact source only in the words that show it", () => {
  const source = { event_id: "progress-1", item: "question-1" };
  const activity = {
    ...WORKING,
    detail: "checking the roof",
    detail_source: source,
  };
  const reading = pageStatus(readAtom, state(activity));
  const model = statusModel(reading, NO_ON_LISTS, "Claude");
  assert.equal(model.summary, "checking the roof");
  assert.deepEqual(
    model.summaryParts.filter((part) => part.source),
    [{ text: "checking the roof", voice: "agent", source }],
  );
  const stalled = statusModel(
    pageStatus(readAtom, state({ ...activity, ...QUIET })),
    NO_ON_LISTS,
    "Claude",
  );
  assert.equal(
    stalled.summaryParts.some((part) => part.source),
    false,
  );
  assert.deepEqual(
    stalled.explanationParts.filter((part) => part.source),
    [{ text: "checking the roof", voice: "agent", source }],
  );
  assert.deepEqual(
    stalled.addsParts.filter((part) => part.source),
    [{ text: "checking the roof", voice: "agent", source }],
  );
  const generic = statusModel(
    pageStatus(readAtom, state({ ...activity, detail_source: null })),
    NO_ON_LISTS,
    "Claude",
  );
  assert.equal(
    generic.summaryParts.some((part) => part.source),
    false,
  );
});

test("working with no sentence of the agent's says Working in Leaf's voice until one comes", () => {
  const picked = (waiting) =>
    said({ ...WORKING, detail: "", ts: minutesAgo(0), counts: { waiting } });
  for (const waiting of [1, 3, 0])
    assert.deepEqual(picked(waiting), ["Working", "Working (just now)"]);
  const status = pageStatus(readAtom, state({ ...WORKING, detail: "" }));
  assert.ok(
    [...status.summaryParts, ...status.explanationParts].every(
      (part) => part.voice === "leaf",
    ),
  );
  assert.equal(status.adds, "");
});

test("a step the transport watched names the work and stands beside the agent's sentence", () => {
  const work = { ...WORKING, detail: "revising the plan", ts: minutesAgo(0) };
  assert.deepEqual(
    said({
      ...work,
      observed_kind: "working",
      observed: "in the background",
      counts: { undelivered: 1 },
    }),
    [
      "revising the plan",
      "revising the plan (just now) · in the background. Answers and comments are queued for Claude.",
    ],
  );
});

test("work waiting in the agent's own session says where it is answered, and is announced by it", () => {
  const status = pageStatus(
    readAtom,
    state({
      ...TERMINAL,
      detail: "",
      ts: minutesAgo(0),
      observed_kind: "terminal",
    }),
  );
  assert.equal(status.explanation, "Waiting in the terminal (just now)");
  assert.equal(status.actionableWork, "terminal");
  // The wait leads the sentence it interrupts.
  assert.equal(
    pageStatus(
      readAtom,
      state({
        ...TERMINAL,
        detail: "Writing the page",
        observed_kind: "terminal",
      }),
    ).summary,
    "Waiting in the terminal — Writing the page",
  );
  assert.equal(
    pageStatus(readAtom, state({ ...WORKING, observed_kind: "working" }))
      .actionableWork,
    null,
  );
});

test("ready says the agent awaits, with input on its way counted after", () => {
  assert.equal(said({ ...READY, detail: "" })[0], "Claude awaits");
  assert.deepEqual(said({ ...READY, detail: "", counts: { undelivered: 1 } }), [
    "Claude awaits",
    "Claude awaits. Answers and comments are queued for Claude.",
  ]);
  // Before the server names its agent, the line names none.
  const unnamed = pageStatus(readAtom, { activity: servedActivity(READY) });
  assert.equal(unnamed.summary, "The agent awaits");
});

test("a quiet claim is dated by its last word, and a dropped one by the turn's ending", () => {
  const quiet = {
    ...QUIET,
    detail: "revising the plan",
    counts: { undelivered: 1 },
  };
  assert.deepEqual(said({ ...quiet, ts: minutesAgo(20) }), [
    "Last checked in 20m ago",
    "Last checked in 20m ago: revising the plan. Answers and comments are saved.",
  ]);
  assert.deepEqual(said({ ...quiet, ts: minutesAgo(5), reason: "stopped" }), [
    "Stopped 5m ago",
    "Stopped 5m ago: revising the plan. Answers and comments are saved.",
  ]);
  assert.deepEqual(said({ ...QUIET, detail: "", ts: null }), [
    "Haven't checked in yet",
    "Haven't checked in yet. Answers and comments are saved.",
  ]);
});

test("nothing the user did is called saved while any of it is still being sent", () => {
  const words = (activity) => {
    const { explanation, adds } = pageStatus(readAtom, state(activity), {}, true);
    return `${explanation} ${adds}`;
  };
  for (const activity of [QUIET, STRANDED, AWAY, GONE]) {
    assert.doesNotMatch(words(activity), /saved/u);
    assert.match(words(activity), /Answers and comments are still being sent\./u);
  }
});

test("away asks for a nudge only once an update is stranded", () => {
  assert.deepEqual(said({ ...AWAY, detail: "" }), [
    "Away",
    "Away right now. Answers and comments are saved. They're picked up next turn.",
  ]);
  assert.deepEqual(said({ ...STRANDED, ts: minutesAgo(5), counts: { stalled: 1 } }), [
    "Not answering — nudge the terminal",
    "Stopped 5m ago. Answers and comments are saved. Nothing is answering them, so nudge the terminal.",
  ]);
  // Explicit `nudge` survives even when a separate quiet own task sets `reason: "quiet"`.
  assert.deepEqual(
    said({ ...STRANDED, reason: "quiet", ts: minutesAgo(20), counts: { stalled: 1 } }),
    [
      "Not answering — nudge the terminal",
      "Last checked in 20m ago. Answers and comments are saved. Nothing is answering them, so nudge the terminal.",
    ],
  );
});

test("each reading the user acts on differently has a kind of its own", () => {
  const kinds = [WORKING, TERMINAL, READY, QUIET, STOPPED, AWAY, STRANDED, GONE].map(
    (reading) => pageStatus(readAtom, state(reading)).kind,
  );
  assert.deepEqual(kinds, [
    "working",
    "working",
    "ready",
    "stalled",
    "stalled",
    "away",
    "away",
    "unheld",
  ]);
});

test("a page nobody holds says so without the agent", () => {
  const idle = pageStatus(
    readAtom,
    state({ ...GONE, detail: "running the migration" }),
  );
  assert.deepEqual(
    [idle.summary, idle.explanation, idle.adds],
    [
      "No agent; answers saved",
      "No agent is on this page. Answers and comments are saved. Go back to the agent's session, or start a new one, and ask it to take over this page.",
      "Go back to the agent's session, or start a new one, and ask it to take over this page.",
    ],
  );
  assert.equal(idle.tone, "");
  assert.equal(idle.asks, false);
  const sending = pageStatus(readAtom, state(GONE), {}, true);
  assert.equal(sending.summary, "No agent");
  assert.match(sending.adds, /^Answers and comments are still being sent\./);

  // Unanswered updates on an unheld local page raise the Leaf icon to amber and ask; a
  // hosted copy (`publication`) stays on call instead.
  const waiting = pageStatus(readAtom, state(RECLAIM));
  assert.equal(waiting.kind, "unheld");
  assert.equal(waiting.tone, "away");
  assert.equal(waiting.asks, true);
  assert.equal(
    waiting.explanation,
    "No agent is on this page. Answers and comments are saved. Go back to the agent's session, or start a new one, and ask it to take over this page.",
  );
  const hosted = pageStatus(readAtom, {
    ...state(RECLAIM),
    agent: "Agent",
    publication: { agent: "Agent" },
  });
  assert.equal(hosted.kind, "ready");
  assert.equal(hosted.tone, "ready");
  assert.equal(hosted.asks, false);
});

test("only words the agent wrote are in its voice", () => {
  const source = { event_id: "progress-1", item: "question-1" };
  const status = (activity) => pageStatus(readAtom, state(activity));
  const line = { detail: "revising the plan", detail_source: source };
  // Who says each part of each wording.
  const voices = (reading) =>
    [reading.summaryParts, reading.explanationParts, reading.addsParts].map((parts) =>
      parts.map((part) => [part.text, part.voice]),
    );
  assert.deepEqual(voices(status({ ...WORKING, ...line, ts: minutesAgo(0) })), [
    [["revising the plan", "agent"]],
    [
      ["revising the plan", "agent"],
      [" (just now)", "leaf"],
    ],
    [],
  ]);
  // Everything Leaf composes is Leaf's, the agent's last line beside it or not.
  for (const [name, reading] of Object.entries(READINGS))
    assert.ok(
      voices(status({ ...reading, detail: "" }))
        .flat()
        .every(([, voice]) => voice === "leaf"),
      name,
    );
  assert.deepEqual(voices(status({ ...QUIET, ts: minutesAgo(5), ...line })), [
    [["Last checked in 5m ago", "leaf"]],
    [
      ["Last checked in 5m ago", "leaf"],
      [": ", "leaf"],
      ["revising the plan", "agent"],
      [". Answers and comments are saved.", "leaf"],
    ],
    [
      ["Last said: ", "leaf"],
      ["revising the plan", "agent"],
      [". ", "leaf"],
      ["Answers and comments are saved.", "leaf"],
    ],
  ]);
  // A wait in the terminal leads the agent's line in Leaf's words: only the line's
  // part carries its source, which the seats draw in the agent's voice.
  const waiting = status({
    ...TERMINAL,
    ...line,
    observed_kind: "terminal",
  });
  assert.deepEqual(
    waiting.summaryParts.map((part) => [part.text, part.voice, Boolean(part.source)]),
    [
      ["Waiting in the terminal", "leaf", false],
      [" — ", "leaf", false],
      ["revising the plan", "agent", true],
    ],
  );
});

test("an unreachable server reports itself in the blocked tone; a refused key and an unappliable state ask", () => {
  assert.deepEqual(pageStatus(readAtom, null, { reach: "unreachable" }), {
    kind: "unreachable",
    tone: "blocked",
    summary: "Lost the connection — reconnecting",
    explanation:
      "Lost the connection — reconnecting. Keep this tab open so changes made here go through.",
    adds: "",
  });
  assert.deepEqual(pageStatus(readAtom, null, { reach: "refused" }), {
    kind: "refused",
    tone: "blocked",
    summary: "This tab lost access — open the link again",
    explanation:
      "This tab lost access. Open the page's link again in a new tab, and keep this one open so changes made here go through.",
    adds: "Keep this tab open so changes made here go through.",
    asks: true,
  });
  assert.deepEqual(
    pageStatus(readAtom, null, { reach: "faulted", fault: "KeyError: 'x'." }),
    {
      kind: "faulted",
      tone: "blocked",
      summary: "Hit a problem — trying again",
      explanation: "Hit a problem: KeyError: 'x'. Trying again.",
      adds: "KeyError: 'x'. Trying again.",
    },
  );
  assert.deepEqual(pageStatus(readAtom, null, { reach: "broken" }), {
    kind: "broken",
    tone: "blocked",
    summary: "Latest changes not shown — reload",
    explanation: "Latest changes not shown — reload",
    adds: "",
    asks: true,
  });
});

test("an unreachable unheld local page reports closure calmly without On lists", () => {
  assert.deepEqual(pageStatus(readAtom, state(GONE), { reach: "unreachable" }), {
    kind: "closed",
    tone: "",
    summary: "Page closed — the agent left",
    explanation:
      "Page closed — the agent left. This tab reconnects when an agent reopens the page.",
    adds: "This tab reconnects when an agent reopens the page.",
  });
  assert.equal(
    pageStatus(
      readAtom,
      { ...state(GONE), agent: "Agent", publication: { agent: "Agent" } },
      { reach: "unreachable" },
    ).kind,
    "unreachable",
  );
  assert.equal(
    pageStatus(readAtom, state(READY), { reach: "unreachable" }).kind,
    "unreachable",
  );
  const reading = servedReading("on lists on both sides");
  const closed = statusModel(
    pageStatus(
      readAtom,
      { ...reading, activity: servedActivity(GONE) },
      { reach: "unreachable" },
    ),
    publishedOnLists(reading),
    reading.agent,
  );
  assert.equal(
    closed.explanation,
    "Page closed — the agent left. This tab reconnects when an agent reopens the page.",
  );
});

test("a status asks the user to act only where its words do", () => {
  const asks = (activity) =>
    statusModel(pageStatus(readAtom, state(activity)), NO_ON_LISTS, "Claude").asks;
  // A nudge and work waiting in its own session ask.
  assert.equal(asks({ ...STRANDED, counts: { stalled: 1 } }), true);
  assert.equal(asks({ ...TERMINAL, observed_kind: "terminal" }), true);
  // Work, waiting the agent's turn, and the stock words that say where a comment
  // starts only report.
  assert.equal(asks({ ...WORKING, detail: "revising the plan" }), false);
  assert.equal(asks({ ...AWAY, detail: "" }), false);
  assert.equal(asks({ ...READY, detail: "" }), false);
  assert.equal(asks({ ...READY, detail: "", counts: { undelivered: 1 } }), false);
  assert.equal(asks({ ...QUIET, ts: minutesAgo(20) }), false);
  assert.equal(asks(GONE), false);
  assert.equal(asks(RECLAIM), true);
  // A server that went away reconnects by itself; a refused key waits on the user.
  const reached = (reach) =>
    statusModel(pageStatus(readAtom, null, { reach }), NO_ON_LISTS, "Claude").asks;
  assert.equal(reached("unreachable"), false);
  assert.equal(reached("refused"), true);
});

// The served lists as `onListsAtom` (state/on-list-api.js) publishes them, each row joined
// to its record.
function publishedOnLists(reading) {
  const { questions, tasks, on_lists: lists } = reading.browser.views["1"];
  const records = new Map(
    [...questions, ...tasks].map((record) => [record.id, record]),
  );
  const join = (rows) => rows.map((row) => ({ ...row, record: records.get(row.id) }));
  return { on_user: join(lists.on_user), on_agent: join(lists.on_agent) };
}

test("the explanation names what waits on each side", () => {
  const reading = servedReading("on lists on both sides");
  const lists = publishedOnLists(reading);
  const status = pageStatus(readAtom, {
    ...reading,
    activity: servedActivity(READY),
  });
  const model = statusModel(status, lists, reading.agent);
  const long = statusModel(status, lists, "Codex Research Agent");
  assert.match(long.explanation, /Waiting on Codex Research Agent: 1 reply/);
  assert.equal(
    model.explanation,
    "Agent awaits. Waiting on me: 2 to answer, 2 to send again. Waiting on Agent: 1 reply, 1 task (Rebuild the chart).",
  );
  // An own task's title is the agent's words; the count around it is Leaf's.
  assert.deepEqual(
    model.explanationParts
      .filter((part) => part.voice === "agent")
      .map((part) => part.text),
    ["Rebuild the chart"],
  );
  // A page with nothing waiting adds nothing, and an offline page counts nothing.
  assert.equal(
    statusModel(status, NO_ON_LISTS, "Agent").explanation,
    status.explanation,
  );
  const offline = statusModel(
    pageStatus(readAtom, reading, { reach: "unreachable" }),
    lists,
    reading.agent,
  );
  assert.equal(
    offline.explanation,
    "Lost the connection — reconnecting. Keep this tab open so changes made here go through.",
  );
});

test("a status joins its explanation only when read, counting the On lists' items once", () => {
  // The floating panel reads the status at each place it draws it, most of them for its
  // tone alone, so one update reads one model several times (panel/page-status.js,
  // `statusEntryAtom`), and the explanation names each open own task. The work is counted
  // in the explanations joined and in the reads of each item's kind.
  const reading = servedReading("on lists on both sides");
  const status = pageStatus(readAtom, {
    ...reading,
    activity: servedActivity(READY),
  });
  let joined = 0;
  let reads = 0;
  const watched = Object.defineProperty({ ...status }, "explanationParts", {
    enumerable: true,
    get: () => (joined++, status.explanationParts),
  });
  const counting = (items) =>
    items.map((item) =>
      Object.defineProperty({ ...item }, "kind", {
        enumerable: true,
        get: () => (reads++, item.kind),
      }),
    );
  const published = publishedOnLists(reading);
  const lists = {
    on_user: counting(published.on_user),
    on_agent: counting(published.on_agent),
  };
  const model = statusModel(watched, lists, reading.agent);
  assert.equal(model.tone, status.tone);
  assert.deepEqual([joined, reads], [0, 0]);
  const words = model.explanation;
  const counted = reads;
  assert.ok(counted > 0);
  assert.equal(model.explanation, words);
  assert.equal(model.explanationParts, model.explanationParts);
  assert.deepEqual([joined, reads], [1, counted]);
});

test("what the disclosure adds to the row says only what the row does not", () => {
  const reading = servedReading("on lists on both sides");
  const lists = publishedOnLists(reading);
  const adds = (activity, onBoth = NO_ON_LISTS) =>
    statusModel(pageStatus(readAtom, state(activity)), onBoth, "Claude").adds;
  const work = { ...WORKING, detail: "revising the plan", ts: minutesAgo(0) };
  // Working restates the row; what follows the sentence is all it adds. What waits on
  // each side stands on the tabs beside the menu, so the menu's status leaves it out.
  assert.equal(adds(work), "");
  assert.equal(
    adds({ ...work, observed_kind: "working", observed: "in the background" }, lists),
    "in the background",
  );
  assert.equal(adds({ ...READY, detail: "" }), "");
  // What the sentence says past the row, without the state the row already says.
  assert.equal(
    adds({
      ...WORKING,
      detail: "",
      ts: minutesAgo(0),
      counts: { waiting: 1 },
    }),
    "",
  );
  assert.equal(
    adds({ ...READY, detail: "", counts: { undelivered: 1 } }),
    "Answers and comments are queued for Claude.",
  );
  assert.equal(
    adds({ ...AWAY, detail: "" }),
    "Answers and comments are saved. They're picked up next turn.",
  );
  assert.equal(pageStatus(readAtom, null, { reach: "unreachable" }).adds, "");
});

test("a hosted copy's agent is on call", () => {
  // The server names a hosted copy's agent after its publication.
  const published = (activity) =>
    pageStatus(readAtom, {
      ...state(activity),
      agent: "Agent",
      publication: { agent: "Agent" },
    });
  // A comment starts the agent, so whenever it isn't working it reads as ready,
  // whether no session holds the copy yet or one went quiet with a line of work it
  // never finished.
  for (const reading of [GONE, READY, AWAY, QUIET]) {
    const detail = reading === READY ? "" : "revising the plan";
    const status = published({ ...reading, detail });
    assert.equal(status.kind, "ready");
    assert.equal(status.tone, "ready");
    assert.equal(status.summary, "Agent awaits");
    assert.equal(status.asks, false);
  }
  // Its work reads as on any page.
  const working = published({ ...WORKING, detail: "revising the plan" });
  assert.equal(working.tone, "working");
  assert.equal(working.summary, "revising the plan");
});

test("the status says that comments don't reach the agent, and what to do", () => {
  const { asks, tone } = pageStatus(readAtom, state(RELAY));
  assert.deepEqual([asks, tone], [true, "away"]);
  assert.deepEqual(said(RELAY), [
    "Comments aren't reaching Claude",
    "Comments aren't reaching Claude. Answers and comments are saved. In the terminal, ask Claude to read them.",
  ]);
});
