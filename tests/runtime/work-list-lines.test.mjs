/* The lines Questions and Tasks draw of the page's state (panel/work-lists.ts): what each
   list holds and in which order, and that a line keeps its place while the list stands. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { servedWorkListRow, servedState } from "../served.mjs";
import { panelStore, standingPanel } from "./panel-fixtures.mjs";
import { answering } from "./acts.mjs";

const { registry } = documentRuntime;
const at = (/** @type {number} */ hour) =>
  `2026-12-02T${String(hour).padStart(2, "0")}:00:00+00:00`;

/** A task of the agent's in `state`, or a goal over `steps` led by the record `leading`. */
const task = (
  /** @type {string} */ id,
  /** @type {any} */ {
    state = "waiting",
    outcome = null,
    detail = null,
    steps,
    leading,
    text,
    ...facts
  } = {},
) => ({
  id,
  source: { kind: "task", id, subject: { kind: "page" } },
  thread: null,
  message: null,
  prompt: { text: `Task ${id}`, target: null },
  answer: null,
  end: outcome
    ? { detail, event: { id: `end-${id}`, seq: 2, ts: at(12), author: "agent" } }
    : null,
  next_actor: outcome ? null : "agent",
  state: outcome ? "ended" : state,
  reason: state === "stalled" ? "quiet" : null,
  outcome,
  answered: false,
  start: text ? { text, ts: at(11), session: null } : null,
  ts: at(10),
  ...(steps && { steps, leading }),
  ...facts,
});
/** A question the page asks, answered where `answered`. */
const question = (/** @type {string} */ id, answered = false) => ({
  id: `widget:${id}`,
  source: { kind: "widget", id, tag: "lf-options" },
  thread: null,
  message: null,
  prompt: { text: `Question ${id}`, target: null },
  answer: answered ? { event: { id: `pick-${id}` } } : null,
  next_actor: answered ? null : "user",
  state: answered ? "ended" : "waiting",
  reason: null,
  outcome: answered ? "done" : null,
  answered,
});

/** Serve `tasks` and `questions`, each on the list it stands on. */
let taken = 5000;
function serve(
  /** @type {{ tasks?: any[]; questions?: any[] }} */ { tasks = [], questions = [] },
) {
  const state = servedState({ taken: ++taken });
  const view = state.browser.views[1];
  view.tasks = tasks;
  view.questions = questions;
  const row = (/** @type {any} */ record) =>
    servedWorkListRow(record, {
      kind: record.id.startsWith("widget:") ? "question" : "task",
      owner: record.id.startsWith("widget:") ? "user" : "agent",
    });
  view.work_lists.questions = questions.filter(({ next_actor }) => next_actor).map(row);
  view.work_lists.tasks = tasks
    .filter(({ next_actor, leading }) => next_actor && !leading)
    .map(row);
  view.work_lists.done = [...questions, ...tasks]
    .filter(({ next_actor }) => !next_actor)
    .map(row);
  applicationState.identify(1);
  applicationState.adopt(state);
}
/** The work lists with the panel's view on `tab`, reading the page's own state. */
async function listsOver(/** @type {any} */ t, /** @type {"user" | "agent"} */ tab) {
  const { createWorkLists } = await import("/runtime/panel/work-lists.js");
  const panel = panelStore();
  await standingPanel();
  panel.pushRoute({ view: "work-list" });
  panel.selectWorkListTab(tab);
  const workLists = answering(createWorkLists);
  const stops = [workLists.bind(), registry.mount(workLists.list)];
  t.after(() => {
    for (const stop of stops) stop();
    serve({});
  });
  return { workLists, panel, read: () => registry.get(workLists.list) };
}
const keys = (/** @type {readonly any[]} */ lines) => lines.map(({ key }) => key);

test("Tasks lists what stopped, what failed and why, what runs, then what is ahead", async (t) => {
  serve({
    tasks: [
      task("later", { state: "later" }),
      task("next"),
      task("run", { state: "running", text: "Reading files" }),
      task("failed", { outcome: "failed", detail: "Out of memory" }),
      task("done", { outcome: "done" }),
      task("held", { state: "on_hold", reason: null }),
      task("stopped", { state: "stalled", text: "Porting" }),
    ],
  });
  const { read } = await listsOver(t, "agent");
  const { lines, done } = read();
  assert.deepEqual(keys(lines), ["stopped", "failed", "run", "next", "held", "later"]);
  assert.deepEqual(lines[1].said, ["Out of memory"]);
  assert.equal(lines[1].whole, true);
  assert.equal(done?.count, 1);
});

test("a goal in Tasks counts the steps it opens to, the question it waits on among them", async (t) => {
  const goal = task("goal", {
    steps: ["widget:ask", "step", "broke", "dropped"],
    leading: "widget:ask",
  });
  const tasks = [
    goal,
    task("step", { state: "running", text: "Reading" }),
    task("broke", { outcome: "failed", detail: "No key" }),
    task("dropped", { outcome: "dropped" }),
    task("run", { state: "running", text: "Running" }),
  ];
  serve({ tasks, questions: [question("ask")] });
  const { workLists, read } = await listsOver(t, "agent");
  // One line, which the question it waits on speaks for, in its place too.
  assert.deepEqual(keys(read().lines), ["run", "goal"]);
  const [, shut] = read().lines;
  assert.equal(shut.standing, "user");
  assert.equal(shut.waits?.key, "widget:ask");
  assert.deepEqual(shut.said, ["Question ask"]);
  assert.equal(shut.count, "0 of 3");
  assert.equal(registry.get(workLists.counts).agent, 2);
  workLists.toggleItem("goal");
  const open = () => read().lines[1];
  assert.deepEqual(keys(open().steps), ["widget:ask", "step", "broke"]);
  assert.equal(open().steps[0].goes, true);
  assert.equal(open().count, "0 of 3");

  // Answered, the question keeps its place in the goal, ticked.
  serve({
    tasks: [{ ...goal, leading: "step" }, ...tasks.slice(1)],
    questions: [question("ask", true)],
  });
  assert.deepEqual(keys(open().steps), ["widget:ask", "step", "broke"]);
  assert.equal(open().count, "1 of 3");
  assert.equal(open().waits, null);
  panelStore().toggleUnfolded("done");
  assert.deepEqual(keys(read().done?.items ?? []), ["dropped"]);
});

test("a goal left open keeps its steps as they and it finish, and a new one waits until it opens again", async (t) => {
  const goal = (/** @type {string[]} */ steps, facts = {}) =>
    task("goal", { steps, ...facts });
  serve({ tasks: [goal(["one", "two"]), task("one"), task("two")] });
  const { workLists, read } = await listsOver(t, "agent");
  workLists.toggleItem("goal");
  serve({
    tasks: [
      goal(["new", "one", "two"]),
      task("new"),
      task("one", { outcome: "done", detail: "Long words that came of it" }),
      task("two"),
    ],
  });
  const steps = () => read().lines[0].steps;
  assert.deepEqual(keys(steps()), ["one", "two"]);
  assert.equal(steps()[0].held, null);
  assert.equal(read().lines[0].count, "1 of 2");
  workLists.toggleItem("goal");
  workLists.toggleItem("goal");
  assert.deepEqual(keys(steps()), ["new", "one", "two"]);

  const done = { outcome: "done" };
  serve({
    tasks: [
      goal(["new", "one", "two"], done),
      ...["new", "one", "two"].map((id) => task(id, done)),
    ],
  });
  panelStore().toggleUnfolded("done");
  assert.deepEqual(keys(read().lines), ["goal"]);
  assert.deepEqual(keys(steps()), ["new", "one", "two"]);
  assert.equal(read().done, null);
});

test("a folded goal and an open one count an answer alike, and a late one speaks for the goal", async (t) => {
  const owed = (/** @type {object} */ facts) => ({
    ...task("pick-ask", facts),
    source: {
      kind: "update",
      id: "pick-ask",
      subject: { kind: "widget", id: "ask" },
    },
    thread: null,
  });
  const goal = task("goal", { steps: ["widget:ask"] });
  const serveGoal = (/** @type {any} */ answer, /** @type {any} */ of = goal) =>
    serve({
      questions: [question("ask", true)],
      tasks: [task("run", { state: "running", text: "Reading" }), of, answer],
    });
  serveGoal(owed({}));
  const { workLists, read } = await listsOver(t, "agent");
  const line = () =>
    read().lines.find(({ key }) => key === "goal") ?? assert.fail("no goal");
  assert.deepEqual(keys(read().lines), ["run", "goal"]);
  assert.equal(line().count, "0 of 1");
  workLists.toggleItem("goal");
  assert.equal(line().count, "0 of 1");
  workLists.toggleItem("goal");
  assert.equal(line().count, "0 of 1");

  const reopen = () => {
    panelStore().closeRoutes();
    panelStore().pushRoute({ view: "work-list" });
  };
  serveGoal(owed({ state: "stalled" }));
  assert.deepEqual(keys(read().lines), ["run", "goal"]);
  assert.equal(line().standing, "stalled");
  assert.match(JSON.stringify(line().said), /Question ask/);
  reopen();
  assert.deepEqual(keys(read().lines), ["goal", "run"]);

  // Ended before the agent did what the answer asks, the goal stands open for it.
  serveGoal(owed({}), task("goal", { steps: ["widget:ask"], outcome: "done" }));
  reopen();
  assert.deepEqual(keys(read().lines), ["run", "goal"]);
  assert.equal(line().standing, "waiting");
  assert.equal(read().done, null);
});

test("a goal that failed says so with its reason, in Tasks and for the open goal over it", async (t) => {
  const part = task("part", { steps: ["leaf"], outcome: "failed", detail: "No key" });
  const leaf = task("leaf", { outcome: "failed", detail: "Exit 1" });
  const run = task("run", { state: "running", text: "Reading" });
  const goal = task("goal", { steps: ["part", "next"] });
  serve({ tasks: [run, goal, part, leaf, task("next")] });
  const { read } = await listsOver(t, "agent");
  assert.deepEqual(keys(read().lines), ["goal", "run"]);
  assert.equal(read().lines[0].standing, "failed");
  assert.match(JSON.stringify(read().lines[0].said), /Failed.*Task part/);

  // Under no open goal, it stands where any task that failed does.
  serve({ tasks: [run, part, leaf] });
  panelStore().closeRoutes();
  panelStore().pushRoute({ view: "work-list" });
  assert.deepEqual(keys(read().lines), ["part", "run"]);
  assert.deepEqual(read().lines[0].said, ["No key"]);
  assert.equal(read().lines[0].whole, true);
});

test("Done takes no step from a goal the list holds, which opens to the steps it counted", async (t) => {
  const goal = (/** @type {string[]} */ steps) => task("goal", { steps });
  const done = { outcome: "done" };
  serve({ tasks: [goal(["one"]), task("one"), task("old", done)] });
  const { workLists, read } = await listsOver(t, "agent");
  serve({
    tasks: [goal(["one", "new"]), task("one"), task("new", done), task("old", done)],
  });
  panelStore().toggleUnfolded("done");
  assert.deepEqual(keys(read().done?.items ?? []), ["old"]);
  assert.equal(read().lines[0].count, "1 of 2");
  workLists.toggleItem("goal");
  assert.equal(read().lines[0].count, "1 of 2");
  assert.deepEqual(keys(read().lines[0].steps), ["one", "new"]);
});

test("Done keeps its lines and an unfolded one its words while Tasks has no rows of its own", async (t) => {
  const old = [
    task("one", { outcome: "done", detail: "Short" }),
    task("two", { outcome: "done" }),
  ];
  serve({ tasks: old });
  const { workLists, read } = await listsOver(t, "agent");
  panelStore().toggleUnfolded("done");
  workLists.toggleItem("one");
  const items = () => read().done?.items ?? [];
  assert.deepEqual(keys(items()), ["one", "two"]);
  serve({
    tasks: [
      task("new", { outcome: "done" }),
      task("one", { outcome: "done", detail: "Longer words that came of it" }),
      old[1],
    ],
  });
  assert.deepEqual(keys(items()), ["one", "two"]);
  assert.deepEqual(items()[0].held, ["Short"]);
  // A task that opens takes the empty list's first line.
  serve({ tasks: [task("next"), task("new", { outcome: "done" }), ...old] });
  assert.deepEqual(keys(read().lines), ["next"]);
  assert.deepEqual(keys(items()), ["one", "two"]);
});

test("an answer stands once in Tasks, open while the agent owes work on it, and through an undo to an earlier one", async (t) => {
  const answered = (/** @type {string} */ event) => ({
    ...question("ask", true),
    answer: { event: { id: event }, summary: event },
  });
  const owed = (/** @type {string} */ event) =>
    task(event, {
      source: { kind: "update", id: event, subject: { kind: "widget", id: "ask" } },
      workflow: null,
    });
  serve({ questions: [answered("second")], tasks: [owed("second"), task("other")] });
  const { workLists, read } = await listsOver(t, "agent");
  panelStore().toggleUnfolded("done");
  assert.deepEqual(keys(read().lines), ["widget:ask", "other"]);
  assert.equal(registry.get(workLists.counts).agent, 2);
  assert.equal(read().lines[0].standing, "waiting");
  assert.match(JSON.stringify(read().lines[0].said), /second/);
  assert.equal(read().done, null);

  // The undo of the second pick restores the first, whose work the agent owes again.
  serve({ questions: [answered("first")], tasks: [owed("first"), task("other")] });
  assert.deepEqual(keys(read().lines), ["widget:ask", "other"]);
  assert.match(JSON.stringify(read().lines[0].said), /first/);

  serve({ questions: [answered("first")], tasks: [task("other")] });
  assert.equal(read().lines[0].standing, "done");
  assert.equal(read().done, null);
  panelStore().closeRoutes();
  panelStore().pushRoute({ view: "work-list" });
  panelStore().toggleUnfolded("done");
  assert.deepEqual(keys(read().lines), ["other"]);
  assert.deepEqual(keys(read().done?.items ?? []), ["widget:ask"]);
});

test("Tasks' lines keep their places as work ends and arrives, and Done keeps what the user opened", async (t) => {
  const tasks = [task("one", { state: "running", text: "One" }), task("two")];
  const finished = task("finished", { outcome: "done" });
  serve({ tasks: [...tasks, finished] });
  const { workLists, read } = await listsOver(t, "agent");
  panelStore().toggleUnfolded("done");
  workLists.toggleItem("finished");
  workLists.toggleItem("two");
  serve({
    tasks: [
      task("one", { outcome: "done" }),
      task("two", { state: "running", text: "Two" }),
      task("new", { state: "running", text: "New" }),
      finished,
    ],
  });
  assert.deepEqual(keys(read().lines), ["one", "two"]);
  assert.equal(read().lines[0].standing, "done");
  assert.equal(read().lines[1].opened, true);
  assert.deepEqual(keys(read().done?.items ?? []), ["finished"]);
  panelStore().toggleUnfolded("done");
  assert.equal(read().lines[1].opened, true);
  panelStore().toggleUnfolded("done");
  assert.equal(read().done?.items[0]?.opened, true);
});

test("Questions' lines go to the page, keep an answered one in place, and list a new one when it opens again", async (t) => {
  serve({ questions: [question("a"), question("b")] });
  const { read } = await listsOver(t, "user");
  assert.deepEqual(
    read().lines.map(({ goes, opened }) => [goes, opened]),
    [
      [true, false],
      [true, false],
    ],
  );

  serve({ questions: [question("new"), question("a", true), question("b")] });
  assert.deepEqual(keys(read().lines), ["widget:a", "widget:b"]);
  assert.equal(read().lines[0].answers.kind, "answered");

  panelStore().closeRoutes();
  panelStore().pushRoute({ view: "work-list" });
  assert.deepEqual(keys(read().lines), ["widget:new", "widget:b"]);
});

test("a finished line follows its widget's words as a revision changes them", async (t) => {
  const { walkSource } = await import("/runtime/readings/authored-tree.js");
  const { EMPTY_SOURCE, pageSourceAtom } =
    await import("/runtime/state/page-source.js");
  // The page Leaf draws from its Source, which a revision replaces.
  const revise = (/** @type {string} */ markup) => {
    document.body.innerHTML = markup;
    registry.set(pageSourceAtom, walkSource(document.body));
  };
  t.after(() => {
    registry.set(pageSourceAtom, EMPTY_SOURCE);
    document.body.replaceChildren();
  });
  revise('<main><p id="w1">Old widget text</p></main>');
  // An update about a widget, which the agent finished: it names no words of its own,
  // so it goes by the widget's.
  const update = task("e1", {
    outcome: "done",
    source: { kind: "update", id: "e1", subject: { kind: "widget", id: "w1" } },
    prompt: { text: null, target: "w1" },
    workflow: null,
  });
  serve({ tasks: [update] });
  const { read } = await listsOver(t, "agent");
  panelStore().toggleUnfolded("done");
  assert.equal(read().done?.items[0]?.name.name, "Old widget text");
  revise('<main><p id="w1">Renamed widget text</p></main>');
  assert.equal(read().done?.items[0]?.name.name, "Renamed widget text");
});

test("Tasks status words name Stopped, On it, Waiting on reason, and Done, and message questions update when re-asked", async (t) => {
  const { wordsText } = await import("/runtime/base/voice.js");
  const { servedMessage, servedThread } = await import("../served.mjs");

  serve({
    tasks: [
      task("stopped", { state: "stalled", text: "Porting" }),
      task("running", { state: "running", text: "Drafting" }),
      { ...task("held", { state: "on_hold" }), detail: "its review" },
      task("done", { outcome: "done" }),
    ],
  });
  const { read: readTasks } = await listsOver(t, "agent");
  const { lines, done } = readTasks();
  assert.deepEqual(keys(lines), ["stopped", "running", "held"]);
  assert.match(lines[0].word, /Stopped|went quiet/i);
  assert.match(wordsText(lines[0].said), /Porting/);
  assert.equal(lines[1].word, "On it");
  assert.match(wordsText(lines[1].said), /Drafting/);
  assert.equal(lines[2].word, "Waiting on its review");
  assert.equal(done?.count, 1);
  panelStore().toggleUnfolded("done");
  assert.equal(readTasks().done?.items[0]?.word, "Done");

  // Message-question card holds its row while open, clears on reopen once answered, and
  // replaces its message when the agent re-asks in the same thread.
  const serveThreadsAndQuestions = (
    /** @type {any[]} */ msgs,
    /** @type {any[]} */ questions,
  ) => {
    const state = servedState({ taken: ++taken });
    const view = state.browser.views[1];
    view.questions = questions;
    view.thread = { threads: [servedThread(msgs)] };
    view.work_lists.questions = questions
      .filter(({ next_actor }) => next_actor)
      .map((record) => servedWorkListRow(record, { kind: "question", owner: "user" }));
    view.work_lists.done = questions
      .filter(({ next_actor }) => !next_actor)
      .map((record) => servedWorkListRow(record, { kind: "question", owner: "user" }));
    applicationState.identify(1);
    applicationState.adopt(state);
  };
  const msgQ = (/** @type {string} */ msgId, text, answered = false) => ({
    id: `message:${msgId}`,
    source: { kind: "message", id: msgId, thread: "t-msgq" },
    thread: "t-msgq",
    message: msgId,
    prompt: { text, target: null },
    answer: answered ? { event: { id: "u-ans" } } : null,
    next_actor: answered ? null : "user",
    state: answered ? "ended" : "waiting",
    reason: null,
    outcome: answered ? "done" : null,
    answered,
  });

  const q1 = servedMessage("t-msgq", {
    kind: "comment",
    author: "agent",
    text: "Which branch should we target?",
  });
  serveThreadsAndQuestions([q1], [msgQ("t-msgq", q1.text)]);
  const { read: readQ } = await listsOver(t, "user");
  assert.equal(readQ().lines.length, 1);
  assert.equal(readQ().lines[0].message?.messageKey, "t-msgq");
  assert.equal(readQ().lines[0].answers.kind, "reply");

  // Re-asking in the same thread supersedes the earlier question and shows the new message.
  const q2 = servedMessage("m-reask", {
    seq: 2,
    parent: "t-msgq",
    author: "agent",
    text: "Actually, target main or release?",
  });
  serveThreadsAndQuestions(
    [q1, q2],
    [msgQ("t-msgq", q1.text, true), msgQ("m-reask", q2.text, false)],
  );
  panelStore().closeRoutes();
  panelStore().pushRoute({ view: "work-list" });
  assert.deepEqual(keys(readQ().lines), ["message:m-reask"]);
  assert.equal(readQ().lines[0].message?.messageKey, "m-reask");

  // Answering clears it on reopen into Done (shown on Tasks tab).
  const ans = servedMessage("u-ans", {
    seq: 3,
    parent: "t-msgq",
    author: "user",
    text: "Target main.",
  });
  serveThreadsAndQuestions([q1, q2, ans], [msgQ("m-reask", q2.text, true)]);
  assert.equal(readQ().lines[0].answers.kind, "answered");
  panelStore().closeRoutes();
  panelStore().pushRoute({ view: "work-list" });
  assert.equal(readQ().lines.length, 0);
  panelStore().selectWorkListTab("agent");
  assert.equal(readQ().done?.count, 1);
});
