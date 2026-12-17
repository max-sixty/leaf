/* What the status and All pages say for each served activity reading
   (`state/activity-words.js`).

   Every case starts from the activity the server sends for a page a live session holds
   (`served.mjs`), changing only the fields the case is about, and reads it at the moment
   that reading was taken. Which activity a log and a claim come to is the server's
   fold, held by `tests/model/test_activity.py`. */

import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";

import {
  activityFacts,
  leafRow,
  pageStatus,
  statusModel,
} from "/runtime/state/activity-words.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { Presence } from "/runtime/state/presence.js";
import { getService } from "/runtime/base/document-context.js";
import { servedActivity, servedReading } from "../served.mjs";

// The fields of each reading the status tells apart (`activity.py`): the agent at
// work, or held by a dialog in its own window; there and taking input; there with the
// work it had in hand gone quiet, or stopped with its turn; away between turns, or away
// with an update only the user's nudge moves; and no session holding the page.
const WORKING = { state: "running" };
const TERMINAL = { state: "running", reason: "terminal", next_actor: "user" };
const LISTENING = { presence: "here", state: "waiting", next_actor: "agent" };
const QUIET = {
  presence: "here",
  state: "stalled",
  reason: "quiet",
  next_actor: "agent",
};
const STOPPED = { ...QUIET, reason: "stopped" };
const AWAY = { presence: "away", state: "waiting", next_actor: "agent" };
const STRANDED = { ...AWAY, state: "stalled", reason: "stopped", next_actor: "user" };
const GONE = { presence: "gone" };
const READINGS = { WORKING, LISTENING, QUIET, AWAY, GONE };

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
  return getService(Presence).tickClock((message) => {
    throw new Error(message);
  });
});

test("working says the agent's own sentence, dated only in the disclosure", () => {
  const work = { ...WORKING, detail: "revising the plan", ts: minutesAgo(0) };
  assert.deepEqual(said({ ...work, counts: { unseen: 1 } }), [
    "revising the plan",
    "revising the plan (just now). 1 response owed on updates awaiting delivery.",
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
      counts: { unseen: 1 },
    }),
    [
      "revising the plan",
      "revising the plan (just now) · in the background. 1 response owed on updates awaiting delivery.",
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
      observed_kind: "awaiting_user",
    }),
  );
  assert.equal(status.explanation, "Question waiting in the terminal (just now)");
  assert.equal(status.actionableWork, "awaiting_user");
  // The wait leads the sentence it interrupts.
  assert.equal(
    pageStatus(
      readAtom,
      state({
        ...TERMINAL,
        detail: "Writing the page",
        observed_kind: "awaiting_user",
      }),
    ).summary,
    "Question waiting in the terminal — Writing the page",
  );
  assert.equal(
    pageStatus(readAtom, state({ ...WORKING, observed_kind: "working" }))
      .actionableWork,
    null,
  );
});

test("listening says the agent awaits, with input on its way counted after", () => {
  assert.equal(said({ ...LISTENING, detail: "" })[0], "Claude awaits");
  assert.deepEqual(said({ ...LISTENING, detail: "", counts: { unseen: 1 } }), [
    "Claude awaits",
    "Claude awaits. 1 response owed on updates awaiting delivery.",
  ]);
  // Before the server names its agent, the line names none.
  const unnamed = pageStatus(readAtom, { activity: servedActivity(LISTENING) });
  assert.equal(unnamed.summary, "The agent awaits");
});

test("a quiet claim is dated by its last word, and a dropped one by the turn's ending", () => {
  const quiet = {
    ...QUIET,
    detail: "revising the plan",
    counts: { unseen: 1 },
  };
  assert.deepEqual(said({ ...quiet, ts: minutesAgo(20) }), [
    "Last checked in 20m ago",
    "Last checked in 20m ago: revising the plan. Updates are saved.",
  ]);
  assert.deepEqual(said({ ...quiet, ts: minutesAgo(5), reason: "stopped" }), [
    "Stopped 5m ago",
    "Stopped 5m ago: revising the plan. Updates are saved.",
  ]);
  assert.deepEqual(said({ ...QUIET, detail: "", ts: null }), [
    "Haven't checked in yet",
    "Haven't checked in yet. Updates are saved.",
  ]);
});

test("away asks for a nudge only once an update is stranded", () => {
  assert.deepEqual(said({ ...AWAY, detail: "" }), [
    "Away",
    "Away right now. Updates are saved. They're picked up next turn.",
  ]);
  assert.deepEqual(said({ ...STRANDED, ts: minutesAgo(5), counts: { stalled: 1 } }), [
    "Not answering — nudge the terminal",
    "Stopped 5m ago. Updates are saved. Nothing is answering them, so nudge the terminal.",
  ]);
});

test("each reading the user acts on differently has a kind of its own", () => {
  const kinds = [
    WORKING,
    TERMINAL,
    LISTENING,
    QUIET,
    STOPPED,
    AWAY,
    STRANDED,
    GONE,
  ].map((reading) => pageStatus(readAtom, state(reading)).kind);
  assert.deepEqual(kinds, [
    "working",
    "working",
    "listening",
    "stalled",
    "stalled",
    "away",
    "away",
    "unheld",
  ]);
});

test("a page nobody holds says so without the agent", () => {
  assert.deepEqual(said({ ...GONE, detail: "running the migration" }), [
    "Not on this page right now",
    "Not on this page right now. Updates are saved. They're picked up next time.",
  ]);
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
      [". Updates are saved.", "leaf"],
    ],
    [
      ["Last said: ", "leaf"],
      ["revising the plan", "agent"],
      [". ", "leaf"],
      ["Updates are saved.", "leaf"],
    ],
  ]);
  // A wait in the terminal leads the agent's line in Leaf's words: only the line's
  // part carries its source, which the seats draw in the agent's voice.
  const waiting = status({
    ...TERMINAL,
    ...line,
    observed_kind: "awaiting_user",
  });
  assert.deepEqual(
    waiting.summaryParts.map((part) => [part.text, part.voice, Boolean(part.source)]),
    [
      ["Question waiting in the terminal", "leaf", false],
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
      "Lost the connection — reconnecting. Keep this page open so changes made here go through.",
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
    summary: "Couldn't show the latest — reload",
    explanation: "Couldn't show the latest — reload",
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
      "Page closed — the agent left. Reopening it in a session reconnects this tab.",
    adds: "Reopening it in a session reconnects this tab.",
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
    pageStatus(readAtom, state(LISTENING), { reach: "unreachable" }).kind,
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
    "Page closed — the agent left. Reopening it in a session reconnects this tab.",
  );
});

test("a status asks the user to act only where its words do", () => {
  const asks = (activity) =>
    statusModel(pageStatus(readAtom, state(activity)), NO_ON_LISTS, "Claude").asks;
  // A nudge and work waiting in its own session ask.
  assert.equal(asks({ ...STRANDED, counts: { stalled: 1 } }), true);
  assert.equal(asks({ ...TERMINAL, observed_kind: "awaiting_user" }), true);
  // Work, waiting the agent's turn, and the stock words that say where a comment
  // starts only report.
  assert.equal(asks({ ...WORKING, detail: "revising the plan" }), false);
  assert.equal(asks({ ...AWAY, detail: "" }), false);
  assert.equal(asks({ ...LISTENING, detail: "" }), false);
  assert.equal(asks({ ...LISTENING, detail: "", counts: { unseen: 1 } }), false);
  assert.equal(asks({ ...QUIET, ts: minutesAgo(20) }), false);
  assert.equal(asks(GONE), false);
  // A server that went away reconnects by itself; a refused key waits on the user.
  const reached = (reach) =>
    statusModel(pageStatus(readAtom, null, { reach }), NO_ON_LISTS, "Claude").asks;
  assert.equal(reached("unreachable"), false);
  assert.equal(reached("refused"), true);
});

// The served lists as `onListsAtom` (state/on-list-api.js) publishes them, each row joined
// to its record.
function publishedOnLists(reading) {
  const { obligations, on_lists: lists } = reading.browser.views["1"];
  const records = new Map(obligations.map((record) => [record.id, record]));
  const join = (rows) =>
    rows.map((row) => ({ ...row, obligation: records.get(row.id) }));
  return { on_user: join(lists.on_user), on_agent: join(lists.on_agent) };
}

test("the explanation names what waits on each side", () => {
  const reading = servedReading("on lists on both sides");
  const lists = publishedOnLists(reading);
  const status = pageStatus(readAtom, {
    ...reading,
    activity: servedActivity(LISTENING),
  });
  const model = statusModel(status, lists, reading.agent);
  const long = statusModel(status, lists, "Codex Research Agent");
  assert.match(long.explanation, /Waiting on Codex Research Agent: 1 reply/);
  assert.equal(
    model.explanation,
    "Agent awaits. Waiting on me: 2 to answer, 2 updates to send again. Waiting on Agent: 1 reply, 1 to-do (Rebuild the chart).",
  );
  // A to-do's title is the agent's words; the count around it is Leaf's.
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
    "Lost the connection — reconnecting. Keep this page open so changes made here go through.",
  );
});

test("a status joins its explanation only when read, counting the On lists' items once", () => {
  // The floating panel reads the status at each place it draws it, most of them for its
  // tone alone, so one update reads one model several times (panel/page-status.js,
  // `statusEntryAtom`), and the explanation names each open to-do. The work is counted
  // in the explanations joined and in the reads of each item's kind.
  const reading = servedReading("on lists on both sides");
  const status = pageStatus(readAtom, {
    ...reading,
    activity: servedActivity(LISTENING),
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
  assert.equal(adds({ ...LISTENING, detail: "" }), "");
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
    adds({ ...LISTENING, detail: "", counts: { unseen: 1 } }),
    "1 response owed on updates awaiting delivery.",
  );
  assert.equal(
    adds({ ...AWAY, detail: "" }),
    "Updates are saved. They're picked up next turn.",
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
  // A comment starts the agent, so whenever it isn't working it reads as listening,
  // whether no session holds the copy yet or one went quiet with a line of work it
  // never finished.
  for (const reading of [GONE, LISTENING, AWAY, QUIET]) {
    const detail = reading === LISTENING ? "" : "revising the plan";
    const status = published({ ...reading, detail });
    assert.equal(status.kind, "listening");
    assert.equal(status.tone, "listening");
    assert.equal(status.summary, "Agent awaits");
    assert.equal(status.asks, false);
  }
  // Its work reads as on any page.
  const working = published({ ...WORKING, detail: "revising the plan" });
  assert.equal(working.tone, "working");
  assert.equal(working.summary, "revising the plan");
});

test("a leaves row says each kind in a row's words, with the updates still waiting", () => {
  const row = (activity) => leafRow(readAtom, state(activity)).line;
  assert.equal(row({ ...WORKING, detail: "recording the demo" }), "recording the demo");
  assert.equal(
    row({
      ...WORKING,
      detail: "",
      observed_kind: "working",
      counts: { unseen: 3 },
    }),
    "Working · 3 responses owed on updates awaiting delivery",
  );
  assert.equal(
    row({
      ...TERMINAL,
      detail: "Writing the page",
      observed_kind: "awaiting_user",
    }),
    "Question waiting in the terminal — Writing the page",
  );
  // Each part is in the voice of whoever said it.
  const voices = (activity) =>
    leafRow(readAtom, state(activity)).parts.map((part) => [part.text, part.voice]);
  assert.deepEqual(voices({ ...WORKING, detail: "recording the demo" }), [
    ["recording the demo", "agent"],
  ]);
  assert.deepEqual(voices({ ...QUIET, detail: "revising", ts: minutesAgo(20) }), [
    ["Last checked in 20m ago", "leaf"],
    [" — ", "leaf"],
    ["revising", "agent"],
  ]);
  assert.equal(row({ ...LISTENING, detail: "" }), "Ready");
  assert.equal(
    row({ ...LISTENING, detail: "", counts: { unseen: 1 } }),
    "Ready · 1 response owed on updates awaiting delivery",
  );
  assert.equal(
    row({ ...QUIET, detail: "revising", ts: minutesAgo(20) }),
    "Last checked in 20m ago — revising",
  );
  assert.equal(row({ ...STOPPED, detail: "", ts: minutesAgo(5) }), "Stopped 5m ago");
  assert.equal(row(AWAY), "Away");
  assert.equal(
    row({ ...STRANDED, ts: minutesAgo(5), counts: { stalled: 1 } }),
    "Stopped 5m ago",
  );
  assert.equal(row(GONE), "Not on this page right now");
  assert.equal(leafRow(readAtom, state(QUIET)).tone, "away");
});

test("the facts both seats share count what the agent owes apart from what waits", () => {
  const facts = activityFacts(
    readAtom,
    state({ counts: { running: 1, waiting: 2, stalled: 1, unseen: 3 } }),
  );
  assert.deepEqual(facts.waiting, ["3 responses owed on updates awaiting delivery"]);
  assert.deepEqual(facts.owed, [
    "1 response being worked on",
    "2 responses owed",
    "1 response held up",
  ]);
});
