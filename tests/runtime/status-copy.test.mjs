/* What the status says for each served activity reading (`state/status-copy.js`).

   Every case starts from the activity the server sends for a page a live session holds
   (`served.mjs`), changing only the fields the case is about, and reads it at the moment
   that reading was taken. Which activity a log and a claim come to is the server's
   fold, held by `server/agents/activity-contracts.test.ts`. */

import assert from "node:assert/strict";
import test from "node:test";
import * as TestClock from "effect/testing/TestClock";
import { Effect, Layer } from "/vendor/effect-ui.js";
import { effectTest } from "./effect-test.mjs";

import { pageStatus, statusModel } from "/runtime/state/status-copy.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { wordsText } from "/runtime/base/voice.js";
import { ServerClock } from "/runtime/state/clock.js";
import { workflowWord } from "/runtime/records/thread/workflow.js";
import { servedActivity, servedReading, servedWorkflow } from "../served.mjs";

// The fields of each reading the status tells apart (`server/records/activity.ts`): the
// agent at work, or held by a dialog in its own window; there and taking input; there
// with the work it had in hand gone quiet, or stopped with its turn; away between turns,
// or away with an update only the user's nudge moves; and no session holding the page.
const WORKING = { state: "running" };
const TERMINAL = { step: { kind: "awaiting_user", since: null } };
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
const READINGS = { WORKING, READY, QUIET, AWAY, GONE };

const NOW = Date.parse(servedActivity().ts);
const minutesAgo = (minutes) => new Date(NOW - minutes * 60_000).toISOString();
const NO_WORK_LISTS = { questions: [], tasks: [], done: [] };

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
test.beforeEach(() =>
  Effect.gen(function* () {
    const serverClock = yield* ServerClock;
    yield* TestClock.setTime(NOW);
    serverClock.tickClock((message) => {
      throw new Error(String(message));
    });
  }).pipe(
    Effect.scoped,
    Effect.provide(ServerClock.layer.pipe(Layer.provideMerge(TestClock.layer()))),
    Effect.runPromise,
  ),
);

test("working says the agent's own sentence, dated only in the disclosure", () => {
  const work = { ...WORKING, detail: "revising the plan", ts: minutesAgo(0) };
  assert.deepEqual(said({ ...work, counts: { undelivered: 1 } }), [
    "revising the plan",
    "revising the plan (just now). Answers and comments are queued for Claude.",
  ]);
  assert.deepEqual(said({ ...work, presence: "away", counts: { undelivered: 1 } }), [
    "revising the plan",
    "revising the plan (just now). Answers and comments are saved and won't wake Claude — ask in Claude.",
  ]);
  assert.deepEqual(said({ ...work, ts: minutesAgo(5) }), [
    "revising the plan",
    "revising the plan (5m ago)",
  ]);
});

test("a newer call says what the agent is doing in place of its line", () => {
  const doing = { text: "Push the branch", since: minutesAgo(2) };
  const work = {
    ...WORKING,
    detail: "drafting the entries",
    ts: minutesAgo(30),
    doing,
  };
  assert.deepEqual(said(work), ["Push the branch", "Push the branch (2m ago)"]);
  const [waiting] = said({ ...work, ...TERMINAL });
  assert.equal(waiting, "Waiting for you in Claude — Push the branch");
});

test("authored activity detail retains its exact source only in the words that show it", () => {
  const source = { event_id: "progress-1", item: "question-1" };
  const activity = {
    ...WORKING,
    detail: "checking the roof",
    detail_source: source,
  };
  const reading = pageStatus(readAtom, state(activity));
  const model = statusModel(reading, NO_WORK_LISTS, "Claude");
  assert.equal(model.summary, "checking the roof");
  assert.deepEqual(
    model.summaryParts.filter((part) => part.source),
    [{ text: "checking the roof", voice: "agent", source }],
  );
  const stalled = statusModel(
    pageStatus(readAtom, state({ ...activity, ...QUIET })),
    NO_WORK_LISTS,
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
    NO_WORK_LISTS,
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
      step: { kind: "background", since: minutesAgo(3) },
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
      step: { kind: "awaiting_user", since: minutesAgo(0) },
    }),
  );
  assert.equal(status.explanation, "Waiting for you in Claude (just now)");
  assert.equal(status.actionableWork, "awaiting_user");
  // The wait leads the sentence it interrupts.
  assert.equal(
    pageStatus(
      readAtom,
      state({
        ...WORKING,
        ...TERMINAL,
        detail: "Writing the page",
      }),
    ).summary,
    "Waiting for you in Claude — Writing the page",
  );
  assert.equal(
    pageStatus(readAtom, state({ step: { kind: "working", since: null } }))
      .actionableWork,
    null,
  );
});

test("a call is named by its purpose and tool, or by its tool alone", () => {
  const words = (call) =>
    pageStatus(readAtom, state({ step: { ...TERMINAL.step, call } })).summary;
  const waits = "Waiting for you in Claude to allow";
  assert.equal(
    words({ tool: "Bash", purpose: "Push it" }),
    `${waits} “Push it” (Bash)`,
  );
  assert.equal(words({ tool: "Edit" }), `${waits} Edit`);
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
    "Claude went quiet 20m ago",
    "Claude went quiet 20m ago: revising the plan. Answers and comments are saved.",
  ]);
  assert.deepEqual(said({ ...quiet, ts: minutesAgo(5), reason: "stopped" }), [
    "Stopped — ask Claude to go on",
    "Stopped 5m ago. Answers and comments are saved. A comment here starts Claude again. Its own window may say why it stopped. Ask Claude to go on.",
  ]);
  // A request that failed says why, and nothing asks for what would fail again.
  const failure = "You've hit your limit · resets 2pm.";
  assert.deepEqual(said({ ...quiet, ts: minutesAgo(5), reason: "stopped", failure }), [
    "Stopped — You've hit your limit · resets 2pm",
    "Stopped 5m ago: You've hit your limit · resets 2pm. Answers and comments are saved. Once that’s sorted, a comment here starts Claude again.",
  ]);
  assert.deepEqual(said({ ...QUIET, detail: "", ts: null }), [
    "Not heard from Claude yet",
    "Not heard from Claude yet. Answers and comments are saved.",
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
    "Away. Answers and comments are saved. They won't wake Claude — ask in Claude.",
  ]);
  assert.deepEqual(said({ ...STRANDED, ts: minutesAgo(5), counts: { stalled: 1 } }), [
    "Won't wake Claude — ask in Claude",
    "Stopped 5m ago. Answers and comments are saved. They won't wake Claude — ask in Claude.",
  ]);
  // Explicit `nudge` survives even when a separate quiet own task sets `reason: "quiet"`.
  assert.deepEqual(
    said({ ...STRANDED, reason: "quiet", ts: minutesAgo(20), counts: { stalled: 1 } }),
    [
      "Won't wake Claude — ask in Claude",
      "Claude went quiet 20m ago. Answers and comments are saved. They won't wake Claude — ask in Claude.",
    ],
  );
});

test("a session the user closed says so, and how to open it again", () => {
  const reopen = "cd /work && claude --resume s-1";
  const closed = (activity) =>
    pageStatus(readAtom, state({ ...activity, detail: "", reopen }));
  const words = [
    "Claude is closed",
    "Claude is closed. Answers and comments are saved. Claude gets them when you open this conversation again.",
  ];
  for (const [activity, asks] of [
    [AWAY, false],
    [STRANDED, true],
  ]) {
    const status = closed(activity);
    assert.deepEqual([status.summary, status.explanation], words);
    assert.deepEqual([status.asks, status.reopen], [asks, reopen]);
  }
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
    "unclaimed",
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
      "No agent",
      "No agent. Answers and comments are saved. Ask any session to take over this page.",
      "Answers and comments are saved. Ask any session to take over this page.",
    ],
  );
  assert.equal(idle.tone, "");
  assert.equal(idle.asks, false);
  const sending = pageStatus(readAtom, state(GONE), {}, true);
  assert.equal(sending.summary, "No agent");
  assert.match(sending.adds, /^Answers and comments are still being sent\./);

  // Unanswered updates on an unclaimed local page raise the icon to amber and ask; a
  // hosted copy (`publication`) stays on call instead.
  const waiting = pageStatus(readAtom, state(RECLAIM));
  assert.equal(waiting.kind, "unclaimed");
  assert.equal(waiting.tone, "away");
  assert.equal(waiting.asks, true);
  assert.equal(
    waiting.explanation,
    "No agent. Answers and comments are saved. Ask any session to take over this page.",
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
    [["Claude went quiet 5m ago", "leaf"]],
    [
      ["Claude went quiet 5m ago", "leaf"],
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
  // A wait in the agent's window leads the agent's line in Leaf's words: only the line's
  // part carries its source, which the seats draw in the agent's voice.
  const waiting = status({
    ...WORKING,
    ...TERMINAL,
    ...line,
  });
  assert.deepEqual(
    waiting.summaryParts.map((part) => [part.text, part.voice, Boolean(part.source)]),
    [
      ["Waiting for you in Claude", "leaf", false],
      [" — ", "leaf", false],
      ["revising the plan", "agent", true],
    ],
  );
});

test("an unreachable server reports itself in the blocked tone; a refused key and an unappliable state ask", () => {
  assert.deepEqual(pageStatus(readAtom, null, { reach: "unreachable" }), {
    kind: "unreachable",
    tone: "blocked",
    summary: "Not up to date — reconnecting",
    explanation:
      "Not up to date — reconnecting. What Leaf saved is kept, and shows once the page is back.",
    adds: "What Leaf saved is kept, and shows once the page is back.",
    asks: false,
  });
  assert.deepEqual(pageStatus(readAtom, null, { reach: "refused" }), {
    kind: "refused",
    tone: "blocked",
    summary: "Lost access — open the agent’s link in a new tab",
    explanation: "Lost access — open the agent’s link in a new tab",
    adds: "",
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

// A tab can't tell a session that ended while it was hidden from a dropped network, so
// one sentence is true of both. A hosted copy has no session the user could start.
test("an unreachable page asks for what the user can do, without work lists", (t) => {
  const url = location.href;
  t.after(() => window.happyDOM.setURL(url));
  window.happyDOM.setURL("http://127.0.0.1/");
  const unreachable = (reading) =>
    pageStatus(readAtom, reading, { reach: "unreachable" });
  // At this computer's own address the page may be local or come through an ssh tunnel.
  const adds =
    "If you opened it with an ssh command, run that again. Otherwise ask Claude to bring it back, and if Claude has quit, start it first.";
  const offline = {
    kind: "unreachable",
    summary: "Page offline — Claude or your connection stopped",
    explanation: `Page offline — Claude or your connection stopped. ${adds}`,
    adds,
    asks: true,
  };
  assert.deepEqual(unreachable(state(READY)), { ...offline, tone: "blocked" });
  assert.deepEqual(unreachable(state(GONE)), { ...offline, tone: "" });
  // A page on another network has a connection to lose, which the user can mend.
  window.happyDOM.setURL("http://devbox/");
  const networked = unreachable(state(READY));
  assert.equal(networked.summary, "Page offline — check your connection");
  assert.ok(networked.adds.startsWith("No answer from devbox."));
  assert.ok(networked.adds.includes("ask Claude to bring the page back"));
  // With the tab itself off the network, an answer waits on the user's own connection.
  t.mock.getter(navigator, "onLine", () => false);
  const cutOff = (sending) =>
    pageStatus(readAtom, state(READY), { reach: "unreachable" }, sending);
  assert.equal(cutOff(false).summary, "You’re offline");
  assert.equal(cutOff(false).asks, false);
  assert.equal(cutOff(true).asks, true);
  t.mock.restoreAll();
  const hosted = { ...state(GONE), publication: { agent: "Claude" } };
  const lost = "Lost the connection — reconnecting";
  assert.deepEqual(unreachable(hosted), {
    ...offline,
    tone: "blocked",
    summary: lost,
    explanation: lost,
    adds: "",
    asks: false,
  });
});

test("a status asks the user to act only where its words do", () => {
  const asks = (activity) =>
    statusModel(pageStatus(readAtom, state(activity)), NO_WORK_LISTS, "Claude").asks;
  // A nudge and work waiting in its own session ask.
  assert.equal(asks({ ...STRANDED, counts: { stalled: 1 } }), true);
  assert.equal(asks(TERMINAL), true);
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
    statusModel(pageStatus(readAtom, null, { reach }), NO_WORK_LISTS, "Claude").asks;
  assert.equal(reached("unreachable"), false);
  assert.equal(reached("refused"), true);
});

// The served lists as `workListsAtom` (state/work-list-api.js) publishes them, each row
// joined to its record.
function publishedWorkLists(reading) {
  const { questions, tasks, work_lists: lists } = reading.browser.views["1"];
  const records = new Map(
    [...questions, ...tasks].map((record) => [record.id, record]),
  );
  const join = (rows) => rows.map((row) => ({ ...row, record: records.get(row.id) }));
  return { questions: join(lists.questions), tasks: join(lists.tasks) };
}

test("the explanation names what waits on each side", () => {
  const reading = servedReading("work lists on both sides");
  const lists = publishedWorkLists(reading);
  const status = pageStatus(readAtom, {
    ...reading,
    activity: servedActivity(READY),
  });
  const model = statusModel(status, lists, reading.agent);
  const long = statusModel(status, lists, "Codex Research Agent");
  const explanation = (read) => wordsText(read.explanationParts);
  assert.match(explanation(long), /Waiting on Codex Research Agent: 1 reply/);
  assert.equal(
    explanation(model),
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
    explanation(statusModel(status, NO_WORK_LISTS, "Agent")),
    status.explanation,
  );
  const offline = statusModel(
    pageStatus(readAtom, reading, { reach: "unreachable" }),
    lists,
    reading.agent,
  );
  assert.equal(
    explanation(offline),
    pageStatus(readAtom, reading, { reach: "unreachable" }).explanation,
  );
});

test("a status joins its explanation only when read, counting the work lists' items once", () => {
  // The floating panel reads the status at each place it draws it, most of them for its
  // tone alone, so one update reads one model several times (panel/page-status.js,
  // `statusEntryAtom`), and the explanation names each open own task. The work is counted
  // in the explanations joined and in the reads of each item's kind.
  const reading = servedReading("work lists on both sides");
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
  const published = publishedWorkLists(reading);
  const lists = {
    questions: counting(published.questions),
    tasks: counting(published.tasks),
  };
  const model = statusModel(watched, lists, reading.agent);
  assert.equal(model.tone, status.tone);
  assert.deepEqual([joined, reads], [0, 0]);
  const words = model.explanationParts;
  const counted = reads;
  assert.ok(counted > 0);
  assert.equal(model.explanationParts, words);
  assert.deepEqual([joined, reads], [1, counted]);
});

test("what the disclosure adds to the row says only what the row does not", () => {
  const reading = servedReading("work lists on both sides");
  const lists = publishedWorkLists(reading);
  const adds = (activity, onBoth = NO_WORK_LISTS) =>
    statusModel(pageStatus(readAtom, state(activity)), onBoth, "Claude").adds;
  const work = { ...WORKING, detail: "revising the plan", ts: minutesAgo(0) };
  // Working restates the row; what follows the sentence is all it adds. What waits on
  // each side stands on the tabs beside the menu, so the menu's status leaves it out.
  assert.equal(adds(work), "");
  assert.equal(
    adds({ ...work, step: { kind: "background", since: minutesAgo(3) } }, lists),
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
    "Answers and comments are saved. They won't wake Claude — ask in Claude.",
  );
  const hosted = { ...state(GONE), publication: { agent: "Claude" } };
  assert.equal(pageStatus(readAtom, hosted, { reach: "unreachable" }).adds, "");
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

test("unclaimed, away, and live sessions transition panel asks/tone and thread workflow words cleanly", () => {
  const sent = servedWorkflow({
    id: "c1",
    input: "c1",
    message: "c1",
    subject: { kind: "thread", id: "c1" },
    thread: "c1",
    coordinate: ["thread", "c1"],
    task: "c1",
    state: "waiting",
    reason: null,
    delivered: false,
  });

  // 1. Unclaimed idle: composer says No agent, no asks flag, no tone.
  const idle = statusModel(pageStatus(readAtom, state(GONE)), NO_WORK_LISTS, "Claude");
  assert.match(idle.summary, /^No agent\b/);
  assert.equal(idle.asks, false);
  assert.equal(idle.tone, "");

  // 2. Unclaimed with waiting update (`reclaim`): raises asks + away tone, thread says "No agent".
  const unclaimedWaiting = statusModel(
    pageStatus(readAtom, state(RECLAIM)),
    NO_WORK_LISTS,
    "Claude",
  );
  assert.equal(unclaimedWaiting.asks, true);
  assert.equal(unclaimedWaiting.tone, "away");
  assert.equal(workflowWord({ ...sent, unclaimed: true }, "Claude")?.text, "No agent");

  // 3. Claimed without hooks (`away` + `nudge`): keeps asks + away tone, warns immediately,
  //    thread says "Saved — ask in Claude".
  const awayStranded = statusModel(
    pageStatus(readAtom, state({ ...STRANDED, counts: { stalled: 1 } })),
    NO_WORK_LISTS,
    "Claude",
  );
  assert.equal(awayStranded.asks, true);
  assert.equal(awayStranded.tone, "away");
  assert.match(awayStranded.summary, /^Won't wake Claude — ask in Claude\b/);
  assert.equal(
    workflowWord({ ...sent, away: true }, "Claude")?.text,
    "Saved — ask in Claude",
  );

  // 4. Hooked session taking input (`here`): warning clears, thread says "Queued for Claude".
  const here = statusModel(
    pageStatus(readAtom, state({ ...READY, counts: { undelivered: 1 } })),
    NO_WORK_LISTS,
    "Claude",
  );
  assert.equal(here.asks, false);
  assert.equal(workflowWord(sent, "Claude")?.text, "Queued for Claude");
});

effectTest(
  "the icon dates agent work by the server's clock even when the browser clock runs an hour fast",
  () =>
    Effect.gen(function* () {
      const serverTime = Date.parse("2026-03-01T12:00:00Z");
      // Local browser clock is 60 minutes ahead of server time.
      yield* TestClock.setTime(serverTime + 60 * 60_000);
      const serverClock = yield* ServerClock;
      serverClock.observeServerNow("2026-03-01T12:00:00Z", (error) => {
        throw new Error(String(error));
      });
      const reading = pageStatus(
        readAtom,
        state({
          ...WORKING,
          detail: "Writing the page",
          ts: "2026-03-01T12:00:00Z",
        }),
      );
      const model = statusModel(reading, NO_WORK_LISTS, "Claude");
      assert.equal(model.summary, "Writing the page");
      assert.match(wordsText(model.explanationParts), /^Writing the page \(just now\)/);
    }),
  { layer: ServerClock.layer },
);
