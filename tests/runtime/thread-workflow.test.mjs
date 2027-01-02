import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  isPageWidgetWorkflow,
  progressFace,
  strongestWorkflow,
  datedWords,
  threadLeading,
  threadAtWork,
  ownTaskSince,
  workflowSince,
  waitWords,
  workflowWord,
} from "../../browser/runtime/records/thread/workflow.js";
import {
  foldThreads,
  reactionsAt,
  readThreadRecords,
} from "../../browser/runtime/state/thread/model.js";
import { turnMessage } from "../../browser/runtime/shared/thread-readings.js";
import { isTurnEvent } from "../../browser/runtime/state/pending/model.js";
import { threadReading } from "../../browser/runtime/records/thread/thread-card.js";
import { servedReading, servedThread, servedWorkflow, undoing } from "../served.mjs";

// The user's turns, which `exchange` (server/records/threads.ts) reads off the log by
// the same cases (`tests/turn_cases.json`).
const TURN_CASES = JSON.parse(
  readFileSync(new URL("../turn_cases.json", import.meta.url), "utf8"),
);

for (const { id, events, turns } of TURN_CASES)
  test(`a gesture this tab sends hands over the turn the server reads: ${id}`, () => {
    assert.deepEqual(
      events.filter(isTurnEvent).map((event) => [event.id, turnMessage(event)]),
      turns,
    );
  });

// Where a workflow stands (`server/records/work-status.ts`) at each step of its update's way:
// no turn has taken it in, one has, the agent is at work on it, it is answered, or the
// harness gave up on it and handed it back.
const SENT = { state: "waiting", reason: null, delivered: false };
const DELIVERED = { state: "waiting", reason: null, delivered: true };
const WORKING = { state: "running", reason: null, delivered: true };
const AWAITING_USER = {
  state: "running",
  reason: "awaiting_user",
  delivered: true,
};
const HANDED_BACK = { state: "waiting", reason: "delivery_failed", delivered: true };
const stalled = (reason) => ({ state: "stalled", reason, delivered: true });

// A workflow for an input in the thread `root` opened, which serves the task of the
// reply the agent owes it.
const workflow = (id, standing, changes = {}) =>
  servedWorkflow({
    id,
    seq: 1,
    input: id,
    message: id,
    subject: { kind: "thread", id: "root" },
    thread: "root",
    coordinate: ["thread", "root"],
    task: id,
    ...standing,
    ...changes,
  });
// A send this tab has not delivered (`state/semantic-application.js`, `localWorkflow`).
const local = (id, changes = {}) => ({
  ...workflow(id, SENT, changes),
  local: true,
});

// The records the server publishes for the task an update of the user's opens and for
// a question the agent asked, so a record made from them carries every field the
// server sends.
const UPDATE_TASK = servedReading("work lists on both sides").browser.views[
  "1"
].tasks.find(
  ({ source, next_actor }) => source.kind === "update" && next_actor === "agent",
);
const ASKED = servedReading("question").browser.views["1"].questions[0];
const updateTask = (workflowAt, changes = {}) => ({
  ...UPDATE_TASK,
  id: workflowAt.task,
  source: { kind: "update", id: workflowAt.input, subject: workflowAt.subject },
  thread: workflowAt.thread,
  message: workflowAt.message,
  prompt: { text: null, target: workflowAt.input },
  workflow: workflowAt.id,
  ...changes,
});
// A record of another kind the thread `root` holds, on `next_actor`.
const record = (kind, next_actor, changes = {}) => ({
  ...ASKED,
  id: `${kind}:r`,
  source: { kind, id: "r" },
  thread: "root",
  message: null,
  next_actor,
  ...changes,
});

// The document a board sent in a thread is captured into: the reply `e2` in thread
// `e1` holds the board `feeder-board`.
const THREAD_BOARD = {
  registry: {},
  revision: 1,
  descriptors: new Map([
    [
      "feeder-board",
      {
        id: "feeder-board",
        tag: "lf-board",
        document: { kind: "thread", thread: "e1", message: "e2" },
      },
    ],
  ]),
  messageBodies: new Map([
    [
      "e1",
      new Map([
        [
          "e2",
          { text: "Here is the board.", document: { thread: "e1", message: "e2" } },
        ],
      ]),
    ],
  ]),
};

const said = (workflowAt) => {
  const word = workflowWord(workflowAt, "Claude");
  return word && [word.text, word.voice];
};

test("workflow words say each step of an input and why it is stalled", () => {
  assert.deepEqual(said(workflow("ended", stalled("stopped"))), ["Stopped", "leaf"]);
  assert.deepEqual(said(workflow("stale", stalled("quiet"))), [
    "Claude went quiet",
    "leaf",
  ]);
  assert.deepEqual(said(workflow("dialog", AWAITING_USER)), [
    "Waiting for you in Claude",
    "leaf",
  ]);
  // So does an update still on its way, which the same dialog keeps from the agent.
  assert.deepEqual(said(workflow("behind-it", { ...SENT, reason: "awaiting_user" })), [
    "Waiting for you in Claude",
    "leaf",
  ]);
  // A harness that gave up hands the update back unanswered.
  assert.deepEqual(said(workflow("failed-response", HANDED_BACK)), [
    "Not answered",
    "leaf",
  ]);
});

// Until the agent has an update it can say nothing of it, so Leaf says the update waits
// for the agent, sent or still sending, and again once it is late. Leaf says everything
// it observes of the update's way, in its own voice; the agent's voice relays what it
// reliably did: starting the update.
test("Leaf says what it observes of an update, and the agent only what it did", () => {
  const late = workflow("late", { ...stalled("undelivered"), delivered: false });
  const words = Object.fromEntries(
    Object.entries({
      sending: local("pending:send"),
      sent: workflow("sent", SENT),
      delivered: workflow("delivered", DELIVERED),
      working: workflow("working", WORKING),
    }).map(([step, at]) => [step, said(at)]),
  );
  assert.deepEqual(words, {
    sending: ["Queued for Claude", "leaf"],
    sent: ["Queued for Claude", "leaf"],
    delivered: ["Delivered", "leaf"],
    working: ["On it", "agent"],
  });
  assert.deepEqual(said(late), ["Still queued for Claude", "leaf"]);
});

// On leaf.page a send to a page whose agent isn't running waits while its container
// starts, and says so until the server has the update.
test("a send that launches the agent says so until the server has it", () => {
  assert.deepEqual(said({ ...local("pending:first"), launching: true }), [
    "Starting the agent",
    "leaf",
  ]);
  assert.deepEqual(said({ ...local("pending:next"), launching: false }), [
    "Queued for Claude",
    "leaf",
  ]);
});

// On an unclaimed local page, unpicked updates say the page has no agent instead of
// promising pickup by one, and that they are saved once the log has them. One the server
// can't be reached to take says the tab keeps it, held or not. Updates already taken in,
// started, or stalled by a prior turn keep their own words.
test("an unpicked update on an unclaimed local page says what it waits for", () => {
  const late = workflow("late", { ...stalled("undelivered"), delivered: false });
  assert.deepEqual(said({ ...local("pending:unclaimed"), unclaimed: true }), [
    "No agent",
    "leaf",
  ]);
  for (const unclaimed of [true, false])
    assert.deepEqual(said({ ...local("pending:unsent"), unclaimed, unsent: true }), [
      "Waiting to send",
      "leaf",
    ]);
  assert.deepEqual(said({ ...workflow("sent", SENT), unclaimed: true }), [
    "No agent",
    "leaf",
  ]);
  assert.deepEqual(said({ ...late, unclaimed: true }), ["No agent", "leaf"]);
  assert.deepEqual(said({ ...workflow("delivered", DELIVERED), unclaimed: true }), [
    "Delivered",
    "leaf",
  ]);
  assert.deepEqual(said({ ...workflow("working", WORKING), unclaimed: true }), [
    "On it",
    "agent",
  ]);
  assert.deepEqual(
    said({ ...workflow("ended", stalled("stopped")), unclaimed: true }),
    ["Stopped", "leaf"],
  );
  assert.deepEqual(said({ ...workflow("stale", stalled("quiet")), unclaimed: true }), [
    "Claude went quiet",
    "leaf",
  ]);
  assert.deepEqual(said({ ...workflow("failed", HANDED_BACK), unclaimed: true }), [
    "Not answered",
    "leaf",
  ]);
});

// On an away local page, unpicked updates say they are saved and to ask in the agent
// instead of promising queued delivery.
test("an unpicked update on an away local page says it is saved and to ask in the agent", () => {
  const late = workflow("late", { ...stalled("undelivered"), delivered: false });
  assert.deepEqual(said({ ...local("pending:away"), away: true }), [
    "Saved — ask in Claude",
    "leaf",
  ]);
  assert.deepEqual(said({ ...local("pending:unsent"), away: true, unsent: true }), [
    "Waiting to send",
    "leaf",
  ]);
  assert.deepEqual(said({ ...workflow("sent", SENT), away: true }), [
    "Saved — ask in Claude",
    "leaf",
  ]);
  assert.deepEqual(said({ ...late, away: true }), ["Saved — ask in Claude", "leaf"]);
});

// A fork of the agent's conversation taking an update on is the agent's act, so the
// server reads the update running before any turn of the session's has taken it in
// (`server/records/activity.ts`): it reads On it, with the working face, and a blocked
// one says why with no face.
test("an update the agent is at work on reads On it whether or not a turn took it in", () => {
  for (const delivered of [false, true]) {
    const forked = workflow("forked", { ...WORKING, delivered });
    assert.deepEqual(said(forked), ["On it", "agent"], `delivered ${delivered}`);
    assert.equal(progressFace(forked), "working", `delivered ${delivered}`);
  }
  assert.equal(progressFace(workflow("delivered", DELIVERED)), "delivered");
  assert.equal(progressFace(workflow("sent", SENT)), null);
  const late = workflow("late", { ...stalled("undelivered"), delivered: false });
  assert.deepEqual(said(late), ["Still queued for Claude", "leaf"]);
  assert.equal(progressFace(late), null);
});

// The agent's On it stands until it says otherwise, so every seat that says it gives
// its age: since the start or progress message that dates the running workflow (its
// served `ts`), or a running own task's start. No other word carries one.
test("On it carries the age of the agent's last word on the item, and nothing else does", () => {
  const at = "2026-12-12T10:00:00+00:00";
  assert.equal(workflowSince(workflow("working", WORKING, { ts: at })), at);
  for (const standing of [AWAITING_USER, DELIVERED, SENT, stalled("stopped")])
    assert.equal(workflowSince(workflow("other", standing, { ts: at })), null);
  assert.equal(
    workflowSince({ ...workflow("local", WORKING, { ts: at }), local: true }),
    null,
  );
  assert.equal(workflowSince(null), null);
  const start = { ts: at };
  assert.equal(ownTaskSince({ state: "running", reason: null, start }), at);
  assert.equal(
    ownTaskSince({ state: "running", reason: "awaiting_user", start }),
    null,
  );
  assert.equal(ownTaskSince({ state: "stalled", reason: "quiet", start }), null);
  assert.equal(ownTaskSince({ state: "waiting", reason: null, start: null }), null);
  // The words a seat says it in: the word, then its age, where it has one.
  const onIt = { text: "On it", voice: "agent" };
  assert.deepEqual(datedWords(onIt, at), [onIt, { since: at }]);
  assert.deepEqual(datedWords(onIt, null), onIt);
});

// The fork's line is the agent's step under that word, live as the session's own
// status line is.
test("a fork's progress message is the thread's step, live until its update waits in the terminal", () => {
  const root = {
    id: "root",
    kind: "comment",
    author: "user",
    text: "Fix the build",
    ts: "2026-11-05T10:00:00Z",
  };
  const line = {
    id: "line",
    kind: "reply",
    parent: "root",
    author: "agent",
    text: "Looking at the build",
    ts: "2026-11-05T10:00:03Z",
    progress: true,
  };
  const step = (standing) => {
    const forked = workflow("root", { ...standing, delivered: false });
    const [record] = readThreadRecords(
      [servedThread([root, line], { leading: forked.task })],
      THREAD_BOARD,
      new Map(),
      [forked],
      [],
      [updateTask(forked, { state: "running", reason: standing.reason })],
    );
    const { working } = threadReading(record, "Claude");
    return [working?.words, working?.timestamp, working?.live, working?.condition];
  };
  assert.deepEqual(step(WORKING), ["Looking at the build", line.ts, true, null]);
  assert.deepEqual(step(AWAITING_USER), ["Looking at the build", line.ts, false, null]);
});

test("each message the agent has yet to see says what it waits for, beside any receipt", () => {
  const messages = ["root", "second", "third"].map((id) => ({
    id,
    kind: id === "root" ? "comment" : "reply",
    parent: id === "root" ? undefined : "root",
    author: "user",
    text: "Stop",
    ts: "2026-11-05T10:00:00Z",
  }));
  const waits_on = { call: "Run the tests" };
  const workflows = [
    workflow("root", WORKING),
    workflow("second", { ...WORKING, delivered: false, waits_on }),
    workflow("third", { ...stalled("undelivered"), delivered: false, waits_on }),
  ];
  const [record] = readThreadRecords(
    [servedThread(messages, { leading: "root" })],
    THREAD_BOARD,
    new Map(),
    workflows,
    [],
    [updateTask(workflows[0], WORKING)],
  );
  const running = "“Run the tests” is running. Claude hasn’t seen this yet.";
  assert.deepEqual(
    threadReading(record, "Claude").messages.map(({ workflowWord, waitWords }) => [
      workflowWord?.text,
      waitWords?.text,
    ]),
    [
      ["On it", undefined],
      ["On it", running],
      ["Still queued for Claude", running],
    ],
  );
  assert.equal(
    waitWords({ ...workflows[1], waits_on: { call: null } }, "Claude").text,
    "Claude is busy and hasn’t seen this yet.",
  );
});

// A started update's line is its start's, dated by it, so a restatement moves both.
test("a started update's status line says the agent's last word with its time", () => {
  const root = {
    id: "root",
    kind: "comment",
    author: "user",
    text: "Fix the build",
    ts: "2026-11-05T10:00:00Z",
  };
  const working = (detail, ts) => {
    const started = workflow("root", WORKING, { detail, ts });
    const [record] = readThreadRecords(
      [servedThread([root], { leading: started.task })],
      THREAD_BOARD,
      new Map(),
      [started],
      [],
      [updateTask(started, { state: "running" })],
    );
    const { working } = threadReading(record, "the agent");
    return [working?.words, working?.timestamp];
  };
  assert.deepEqual(working("Reading the log", "2026-11-05T10:00:13Z"), [
    "Reading the log",
    "2026-11-05T10:00:13Z",
  ]);
  assert.deepEqual(working("Patching the cache key", "2026-11-05T10:40:00Z"), [
    "Patching the cache key",
    "2026-11-05T10:40:00Z",
  ]);
});

// An own task whose start stopped keeps the line it last said
// (`server/records/activity.ts`), which its thread shows under the word for why, as it
// does the line of an update a turn left.
test("an own task whose start stopped keeps its last line on the thread, no longer live", () => {
  const root = {
    id: "root",
    kind: "comment",
    author: "user",
    text: "Rebuild the chart",
    ts: "2026-11-05T10:00:00Z",
  };
  const served = servedReading("work lists on both sides").browser.views[
    "1"
  ].tasks.find(({ source }) => source.kind === "task");
  const working = (standing) => {
    const task = {
      ...served,
      thread: "root",
      source: { ...served.source, subject: { kind: "thread", id: "root" } },
      ...standing,
    };
    const [record] = readThreadRecords(
      [servedThread([root], { leading: task.id })],
      THREAD_BOARD,
      new Map(),
      [],
      [],
      [task],
    );
    return threadReading(record, "the agent").working;
  };
  const running = working({ state: "running", reason: null });
  assert.deepEqual(
    [running.words, running.live, running.condition],
    [served.start.text, true, null],
  );
  // The line is dated by its start, the agent's last word on the task, so a
  // restatement moves both the line and its time; the On it beside it says no age.
  assert.equal(running.timestamp, served.start.ts);
  const invalidated = {
    ...served.start,
    text: "Redrawing the axes",
    ts: "2026-11-05T11:00:00Z",
  };
  const later = working({ state: "running", reason: null, start: invalidated });
  assert.deepEqual([later.words, later.timestamp], [invalidated.text, invalidated.ts]);
  const waiting = working({ state: "running", reason: "awaiting_user" });
  assert.deepEqual(
    [waiting.words, waiting.live, waiting.condition],
    [served.start.text, false, null],
  );
  const stopped = working({ state: "stalled", reason: "stopped" });
  assert.deepEqual(
    [stopped.words, stopped.live, stopped.condition],
    [served.start.text, false, { text: "Stopped", voice: "leaf" }],
  );
});

test("a progress line is dated while a running own task says nothing and another has stopped", () => {
  const root = { id: "root", kind: "comment", author: "user", text: "Rebuild it" };
  const step = {
    id: "step",
    kind: "reply",
    author: "agent",
    agent: "Claude",
    parent: "root",
    text: "Redrawing the axes",
    progress: true,
    ts: "2026-11-05T11:00:00Z",
  };
  const ownTask = servedReading("work lists on both sides").browser.views[
    "1"
  ].tasks.find(({ source }) => source.kind === "task");
  const task = (id, standing) => ({
    ...ownTask,
    id,
    thread: "root",
    source: { ...ownTask.source, subject: { kind: "thread", id: "root" } },
    ...standing,
  });
  const [record] = readThreadRecords(
    [servedThread([root, step], { leading: "running" })],
    THREAD_BOARD,
    new Map(),
    [],
    [],
    [
      task("running", { state: "running", reason: null, start: null }),
      task("stopped", { state: "stalled", reason: "stopped" }),
    ],
  );
  const { working } = threadReading(record, "the agent");
  assert.deepEqual(
    [working?.words, working?.timestamp, working?.feedback?.reply_id],
    [step.text, step.ts, step.id],
  );
});

test("the leading record gives an open question on the user precedence over agent work", () => {
  const work = workflow("a", WORKING);
  const question = record("message", "user");
  const thread = {
    resolved: null,
    workflows: [work],
    // The task the agent's work serves, which it still owes, beside the question the
    // server names as speaking for the thread.
    questions: [question],
    tasks: [updateTask(work, { state: "running" })],
    leading: question,
  };
  assert.deepEqual(threadLeading(thread, "Claude"), {
    turn: "user",
    state: "waiting",
    word: { text: "Your turn", voice: "agent" },
    since: null,
    workflow: null,
  });
  // The work goes on meanwhile, so the thread's halo still shows it.
  assert.equal(threadAtWork(thread), true);
  const held = workflow("a", AWAITING_USER);
  assert.equal(threadAtWork({ ...thread, workflows: [held], tasks: [] }), false);
  assert.equal(threadAtWork({ ...thread, resolved: {} }), false);
});

test("a thread an open own task holds waits on the agent in the task's words", () => {
  // The server's reading once the reply settled the comment and the task stood.
  const ownTask = (changes) =>
    record("task", "agent", {
      prompt: { text: "Rebuild the banner quieter" },
      ...changes,
    });
  const leading = (held) =>
    threadLeading(
      { resolved: null, workflows: [], tasks: [held], leading: held },
      "Claude",
    );
  assert.deepEqual(leading(ownTask({ state: "waiting" })), {
    turn: "agent",
    state: "waiting",
    word: { text: "Still to do", voice: "agent" },
    since: null,
    workflow: null,
  });
  // One the agent deferred to Later says so until started or promoted.
  assert.deepEqual(leading(ownTask({ state: "later" })).word, {
    text: "Later",
    voice: "agent",
  });
  // One the agent named its work waiting on says so until a start takes it up; one on
  // hold without detail says On hold.
  assert.deepEqual(leading(ownTask({ state: "on_hold", detail: "Whose Words" })).word, {
    text: "Waiting on Whose Words",
    voice: "agent",
  });
  assert.deepEqual(leading(ownTask({ state: "on_hold", detail: null })).word, {
    text: "On hold",
    voice: "agent",
  });
  assert.deepEqual(leading(ownTask({ state: "running" })).word, {
    text: "On it",
    voice: "agent",
  });
  // A running one's On it is dated by its start, for the age every seat gives it.
  const started = { ts: "2026-12-12T10:00:00+00:00", text: "Drafting it" };
  assert.equal(
    leading(ownTask({ state: "running", start: started })).since,
    started.ts,
  );
  // A start that went quiet says so in Leaf's voice, as an update's does.
  assert.deepEqual(leading(ownTask({ state: "stalled", reason: "quiet" })).word, {
    text: "Claude went quiet",
    voice: "leaf",
  });
  // A dialog in the agent's window or handed-back reason uses Leaf's reason word too.
  assert.deepEqual(
    leading(ownTask({ state: "running", reason: "awaiting_user" })).word,
    {
      text: "Waiting for you in Claude",
      voice: "leaf",
    },
  );
  assert.deepEqual(
    leading(ownTask({ state: "waiting", reason: "delivery_failed" })).word,
    {
      text: "Not answered",
      voice: "leaf",
    },
  );
});

test("a thread move that owes nothing leaves an owed thread on the user alone", () => {
  // The server's reading: the agent asked over a board it sent, and the user moved a
  // card without answering. The move stands in the thread but does not hold it.
  const { threads, workflows, questions, tasks } = servedReading(
    "thread move owes nothing",
  );
  const [held] = readThreadRecords(
    threads,
    THREAD_BOARD,
    new Map(),
    workflows,
    questions,
    tasks,
  );
  assert.deepEqual(threadLeading(held, "Claude"), {
    turn: "user",
    state: "waiting",
    word: { text: "Your turn", voice: "agent" },
    since: null,
    workflow: null,
  });
});

test("a send this tab has not delivered ranks below the served workflows", () => {
  // Served strongest first; the server's order is taken as given.
  const recovery = workflow("recovery", HANDED_BACK);
  const older = workflow("older", SENT, { seq: 1 });
  const newer = workflow("newer", SENT, { seq: 2 });
  const pending = local("pending:reply", { seq: 3 });
  assert.equal(strongestWorkflow([recovery, older, pending]), recovery);
  assert.equal(strongestWorkflow([pending, older]), older);
  assert.equal(strongestWorkflow([newer, older, pending]), newer);
  assert.equal(strongestWorkflow([older, newer, pending]), older);
  assert.equal(strongestWorkflow([pending]), pending);
  const unsent = { ...pending, unsent: true };
  assert.equal(strongestWorkflow([recovery, older, unsent]), unsent);
  assert.equal(strongestWorkflow([]), null);
});

test("page widget workflows are revision-bounded independently of thread widgets", () => {
  const widget = workflow("widget", WORKING, {
    revision: 2,
    subject: { kind: "widget", id: "choice" },
    thread: null,
    coordinate: ["choice", "choice", "selection"],
  });
  assert.equal(isPageWidgetWorkflow(widget, 1), false);
  assert.equal(isPageWidgetWorkflow(widget, 2), true);
  const threadWidget = { ...widget, subject: { kind: "widget", id: "thread-widget" } };
  assert.equal(isPageWidgetWorkflow({ ...threadWidget, thread: "root" }, 2), false);
});

test("a thread the user is still sending waits on that send", () => {
  const sending = local("pending:send", {
    subject: { kind: "thread", id: "pending:send" },
    thread: "pending:send",
  });
  const root = {
    id: "pending:send",
    kind: "comment",
    author: "user",
    text: "Question",
    ts: "2026-09-22T10:00:00Z",
  };
  const [thread] = foldThreads([], [root]);
  // The fold names the record the send publishes (`state/semantic-application.js`, `localUpdates`),
  // which the thread's reading then stands by.
  assert.equal(thread.leading, sending.task);
  const publishes = updateTask(sending);
  const [held] = readThreadRecords(
    [{ ...thread, unread: {} }],
    { revision: 1, registry: {}, descriptors: new Map(), messageBodies: new Map() },
    new Map(),
    [sending],
    [],
    [publishes],
  );
  assert.equal(held.leading, publishes);
  assert.deepEqual(threadLeading(held, "Claude"), {
    turn: "agent",
    state: "waiting",
    word: { text: "Queued for Claude", voice: "leaf" },
    since: null,
    workflow: sending,
  });
});

test("a pending reply shows on its message and leaves whose turn it is to the log", () => {
  const failed = workflow("failed", HANDED_BACK);
  // The update the harness handed back, which the user sends again.
  const resend = updateTask(failed, {
    next_actor: "user",
    state: "waiting",
    reason: "delivery_failed",
  });
  const thread = servedThread(
    [{ id: "root", kind: "comment", author: "agent", text: "Which one?", ts: "now" }],
    { leading: resend.id },
  );
  const reply = {
    id: "pending:retry",
    kind: "reply",
    parent: "root",
    author: "user",
    text: "Try again",
    ts: "now",
    pending: true,
  };
  const [folded] = foldThreads([thread], [reply]);

  const [record] = readThreadRecords(
    [folded],
    { revision: 1, registry: {}, descriptors: new Map(), messageBodies: new Map() },
    new Map(),
    [failed, local("pending:retry")],
    [],
    [resend],
  );
  assert.deepEqual(
    record.msgs.map((message) => [message.id, message.workflows.map(({ id }) => id)]),
    [
      ["root", []],
      ["pending:retry", ["pending:retry"]],
    ],
  );
  assert.equal(record.leading, resend);
});

test("a gesture taken back before the log had it leaves its thread as it was", () => {
  const asked = { id: "root", kind: "comment", author: "user", text: "A", ts: "then" };
  const closed = { id: "closed", kind: "resolve", author: "user" };
  const sent = { author: "user", ts: "now", attempt: "sent" };
  const reply = { ...sent, kind: "reply", parent: "root", text: "B" };
  const edit = { ...sent, kind: "edit", message: "root", text: "B" };
  const resolve = { ...sent, kind: "resolve", thread: "root" };
  const open = servedThread([asked]);
  const resolved = servedThread([asked], { resolved: closed });
  const drawn = (threads) =>
    threads.map(({ msgs, resolved }) => ({ msgs, resolved: resolved?.id ?? null }));

  for (const [thread, event] of [
    [resolved, reply],
    [open, edit],
    [resolved, { ...resolve, kind: "reopen" }],
    [open, resolve],
    [open, { ...sent, kind: "comment", text: "C" }],
  ]) {
    const closing = thread.resolved && { thread: "root", resolved: thread.resolved };
    const folded = foldThreads(
      [thread],
      [{ ...event, id: "pending:sent" }],
      undoing("pending:sent", { unsent: true, closing }),
    );
    assert.deepEqual(drawn(folded), drawn([thread]), event.kind);
  }

  // The same once a reading holds the gesture and not yet its undo. A thread closed again
  // since keeps its newer closing.
  const later = { ...closed, id: "later" };
  const closing = { thread: "root", resolved: closed };
  for (const [now, expected] of [
    [null, "closed"],
    [later, "later"],
  ]) {
    const logged = servedThread([asked, { ...reply, id: "e2" }], { resolved: now });
    assert.deepEqual(
      drawn(foldThreads([logged], [], undoing("e2", { unsent: true, closing }))),
      [{ msgs: [asked], resolved: expected }],
    );
  }
});

test("a logged message being taken back stands as it was, marked, until the log answers", () => {
  // Whether it keeps its place as Deleted or leaves with its thread is the log's to say,
  // whatever stands on it (tests/gesture_cases.json holds the reading).
  for (const name of ["a reply answered", "a reaction answered"]) {
    const [served] = servedReading(name).threads;
    const [pressed] = foldThreads([served], [], undoing("e3"));
    assert.deepEqual(
      pressed.msgs,
      served.msgs.map((message) =>
        message.id === "e3" ? { ...message, withdrawing: true } : message,
      ),
      name,
    );
  }
  // A reaction being taken back is in force nowhere, so a press on its emoji adds one
  // rather than taking it back again: the chip on the agent's message, and the one that
  // opened the thread on its passage.
  const [answered] = servedReading("a reaction answered").threads;
  const reacting = {
    revision: 1,
    registry: { $reactions: { emoji: ["❌", "👍"] } },
    descriptors: new Map(),
    messageBodies: new Map(),
  };
  const inForce = (undone) => {
    const [record] = readThreadRecords(
      foldThreads([answered], [], undone),
      reacting,
      new Map(),
      [],
    );
    const chips = record.msgs.find(({ id }) => id === "e2")?.reactions?.choices;
    return [
      chips?.flatMap(({ emoji, inForce }) => (inForce ? [emoji] : [])),
      reactionsAt([record], () => true).map(({ id }) => id),
    ];
  };
  assert.deepEqual(inForce(new Map()), [["👍"], ["e1"]]);
  assert.deepEqual(inForce(new Map([...undoing("e3"), ...undoing("e1")])), [[], []]);
});

test("a rewrite taken back gives its message the rewrite before it", () => {
  const edit = (id, seq, text) => ({
    id,
    seq,
    ts: id,
    kind: "edit",
    message: "root",
    text,
  });
  const events = [
    { id: "root", kind: "comment", text: "A" },
    edit("e2", 2, "B"),
    edit("e3", 3, "C"),
  ];
  const root = {
    id: "root",
    kind: "comment",
    author: "user",
    text: "C",
    content_version: "e3",
    edited: { id: "e3", seq: 3, ts: "e3", was: "B" },
  };
  const left = (gestures, undone) => {
    const [{ msgs }] = foldThreads([servedThread([root])], gestures, undone, events);
    const { text, content_version, edited } = msgs[0];
    return [text, content_version, edited?.id, edited?.was];
  };
  const sent = { ...edit("pending:x", undefined, "D"), author: "user" };
  assert.deepEqual(left([sent], undoing("pending:x", { unsent: true })), [
    "C",
    "e3",
    "e3",
    "B",
  ]);
  assert.deepEqual(left([], undoing("e3")), ["B", "e2", "e2", "A"]);
  assert.deepEqual(left([], new Map([...undoing("e3"), ...undoing("e2")])), [
    "A",
    "root",
    undefined,
    undefined,
  ]);
  // A rewrite sent since is over the words the undo leaves.
  assert.deepEqual(left([sent], undoing("e3")), ["D", "pending:x", "pending:x", "B"]);
});

test("a local rewrite shows on its message and reopens a resolved thread", () => {
  const asked = {
    id: "root",
    kind: "comment",
    author: "user",
    text: "Chart 2024.",
    ts: "then",
  };
  const answer = {
    id: "answer",
    kind: "reply",
    parent: "root",
    author: "agent",
    agent: "Indexer",
    text: "Charted.",
    ts: "then",
  };
  const thread = servedThread([asked, answer], {
    resolved: { id: "closed", kind: "resolve", author: "user" },
  });
  const rewrite = {
    id: "pending:rewrite",
    kind: "edit",
    author: "user",
    message: "root",
    text: "Chart 2025.",
    ts: "now",
  };
  const [folded] = foldThreads([thread], [rewrite]);

  const [record] = readThreadRecords(
    [folded],
    { revision: 1, registry: {}, descriptors: new Map(), messageBodies: new Map() },
    new Map(),
    [local("pending:rewrite", { message: "root" })],
  );
  assert.deepEqual(
    record.msgs.map((message) => [message.body.text, Boolean(message.edited)]),
    [
      ["Chart 2025.", true],
      ["Charted.", false],
    ],
  );
  assert.equal(record.root.body.text, "Chart 2025.");
  assert.deepEqual(
    record.msgs.map((message) => message.workflows.map(({ id }) => id)),
    [["pending:rewrite"], []],
  );
  assert.equal(record.resolved, null);
  assert.equal(thread.msgs[0].text, "Chart 2024.", "the served thread stays as served");
});

test("pending thread gestures fold in the order the user made them, as the log will", () => {
  const asked = { id: "root", kind: "comment", author: "user", text: "A", ts: "then" };
  const question = {
    id: "question",
    kind: "reply",
    parent: "root",
    author: "agent",
    agent: "Indexer",
    text: "Which year?",
    ts: "then",
  };
  const rewrite = {
    id: "pending:rewrite",
    kind: "edit",
    author: "user",
    message: "root",
    text: "B",
    ts: "now",
  };
  const reply = { ...rewrite, id: "pending:reply", kind: "reply", parent: "question" };
  const keep = { ...reply, id: "pending:keep", text: undefined, emoji: "👍" };
  const resolve = {
    kind: "resolve",
    thread: "root",
    attempt: "resolve",
    id: "pending:resolve",
    ts: "now",
  };
  const reopen = { ...resolve, kind: "reopen" };
  const asks = "message:question";
  const fold = (changes, ...gestures) =>
    foldThreads([servedThread([asked, question], changes)], gestures)[0];

  // Whose turn the thread is stays as the server read it, whatever the user sends,
  // until the log answers.
  for (const gesture of [reply, rewrite, keep, resolve, reopen])
    assert.equal(fold({ leading: asks }, gesture).leading, asks, gesture.id);
  // A resolve after a turn resolves the thread the turn reopened, and a turn after a
  // resolve reopens it, while a reaction leaves it closed. The resolve is drawn with its
  // own fields, so Threads dates it from the press.
  const closed = { ...resolve, author: "user" };
  const resolved = { resolved: { id: "closed", kind: "resolve", author: "user" } };
  assert.deepEqual(fold({}, rewrite, resolve).resolved, closed);
  assert.equal(fold(resolved, resolve, reply).resolved, null);
  assert.deepEqual(fold({}, resolve, keep).resolved, closed);
  assert.equal(fold(resolved, reopen).resolved, null);
  // Taking back the resolve that closed the thread reopens it; taking back anything
  // else leaves it closed.
  const takingBack = (id) =>
    foldThreads(
      [servedThread([asked, question], { ...resolved, leading: asks })],
      [],
      undoing(id),
    )[0];
  assert.equal(takingBack("closed").resolved, null);
  assert.deepEqual(takingBack("root").resolved, resolved.resolved);
  assert.equal(takingBack("root").leading, asks);
});

test("an act on a thread's widget keeps its workflow in the widget's message and the thread", () => {
  // The user moved a card on a board the agent sent, which gives the agent no work, so
  // the server serves no workflow for it.
  const { threads, workflows } = servedReading("thread move owes nothing");
  assert.deepEqual(workflows, []);
  // A workflow as the server serves an answer given there: it names the widget alone.
  const answered = servedWorkflow({
    id: "e3",
    input: "e3",
    message: null,
    coordinate: ["feeder-board", "feeder-board", "choose"],
    subject: { kind: "widget", id: "feeder-board" },
    thread: "e1",
    task: "e3",
  });
  const [record] = readThreadRecords(threads, THREAD_BOARD, new Map(), [answered]);
  assert.deepEqual(
    record.msgs.map((message) => message.workflows.map(({ id }) => id)),
    [[], ["e3"]],
  );
  assert.deepEqual(
    record.workflows.map(({ id }) => id),
    ["e3"],
  );
});

test("a thread this tab opened carries every field a served thread does", () => {
  const root = {
    id: "pending:question",
    kind: "comment",
    author: "user",
    text: "Question",
    ts: "2026-09-22T10:00:00Z",
  };
  const [opened] = foldThreads([], [root]);
  assert.deepEqual(
    Object.keys(opened).sort(),
    Object.keys(servedThread([root])).sort(),
  );
});

test("a reaction on a passage stays the user's to take back once the agent answers it", () => {
  // The picker reads the reactions in force where it stands, so pressing one again takes
  // it back whatever has been said since, until the thread is resolved.
  const root = { id: "r", kind: "comment", author: "user", emoji: "✂️" };
  const answer = { id: "a", kind: "reply", author: "agent", parent: "r", text: "Cut." };
  /** @param {object[]} msgs @param {object | null} resolved */
  const thread = (msgs, resolved = null, opened = root) => ({
    id: "r",
    root: opened,
    msgs,
    resolved,
  });
  const here = () => true;
  assert.deepEqual(reactionsAt([thread([root])], here), [root]);
  assert.deepEqual(
    reactionsAt([thread([root])], () => false),
    [],
  );
  assert.deepEqual(reactionsAt([thread([root, answer])], here), [root]);
  assert.deepEqual(reactionsAt([thread([root, answer], { author: "user" })], here), []);
  const words = { ...root, emoji: undefined, text: "Why?" };
  assert.deepEqual(reactionsAt([thread([words], null, words)], here), []);
});
