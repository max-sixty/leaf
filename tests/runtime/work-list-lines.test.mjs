/* The lines Questions and Tasks draw of the page's state (panel/work-lists.ts): what each
   list holds and in which order, and that a line keeps its place while the list stands. */
import assert from "node:assert/strict";
import test from "node:test";
import { Html, Schema } from "/vendor/effect-ui.js";
import { useBoot } from "./boot.mjs";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import { EMPTY_SOURCE, pageSourceAtom } from "/runtime/state/page-source.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { QUESTION_WALK } from "/runtime/panel/question-walk.js";
import { workListView } from "/runtime/panel/work-list-view.js";
import { PanelEvents } from "/runtime/panel/panel-events.js";
import { servedWorkListRow, servedState } from "../served.mjs";
import { panelFixtures } from "./panel-fixtures.mjs";
import { answering } from "./acts.mjs";
import { settled } from "./timing.mjs";

const boot = useBoot();
const { mountChrome } = boot;
const { panelStore, standingPanel } = panelFixtures(boot);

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
function serve({
  tasks = [],
  questions = [],
  workLists,
  undo = [],
  markup,
  threads = [],
} = {}) {
  if (markup !== undefined) {
    document.body.innerHTML = markup;
    registry.set(pageSourceAtom, markup ? walkSource(document.body) : EMPTY_SOURCE);
  }
  const state = servedState({ taken: ++taken });
  const view = state.browser.views[1];
  view.tasks = tasks;
  view.questions = questions;
  view.undo = undo;
  view.thread.threads = threads;
  if (workLists) {
    view.work_lists = workLists;
  } else {
    const row = (record) =>
      servedWorkListRow(record, {
        kind:
          record.source.kind === "task" || record.source.kind === "update"
            ? "task"
            : "question",
        owner:
          record.source.kind === "task" || record.source.kind === "update"
            ? "agent"
            : "user",
      });
    view.work_lists.questions = questions
      .filter(({ next_actor }) => next_actor === "user")
      .map(row);
    view.work_lists.tasks = tasks
      .filter(({ next_actor, leading }) => next_actor && !leading)
      .map(row);
    view.work_lists.done = [...questions, ...tasks]
      .filter(({ next_actor }) => !next_actor)
      .map(row);
  }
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
  const workLists = answering(createWorkLists, {}, boot.context);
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
  panelStore().selectWorkListTab("user");
  assert.equal(read().done, null);
  panelStore().selectWorkListTab("agent");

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
  assert.equal(read().done, null);
  panelStore().selectWorkListTab("user");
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

const WorkListHost = Html.component({
  name: "WorkListLinesHost",
  props: Schema.Record(Schema.String, Schema.Unknown),
  model: Schema.Null,
  message: PanelEvents,
  events: PanelEvents,
}).make({
  init: () => null,
  update: ($, event) => $.emit(event),
  view: (h) => workListView(h, h.props),
});

const targetedQuestion = (id, target, extra = {}) => ({
  ...question(id, Boolean(extra.answered)),
  prompt: { text: `Question ${id}`, target },
  ...extra,
});

const messageQuestion = (
  id,
  thread,
  text,
  { answered = false, outcome = null } = {},
) => ({
  id: `message:${id}`,
  source: { kind: "message", id, thread },
  thread,
  message: id,
  prompt: { text, target: null },
  answer: null,
  end: null,
  next_actor: answered || outcome ? null : "user",
  state: answered || outcome ? "ended" : "waiting",
  reason: null,
  outcome,
  answered,
});

test("mounted Questions lines keep DOM card identity, order, and focus when the live DOM moves or removes a target", async (t) => {
  const markup =
    "<main>" +
    '<section id="live-question-decision"><div id="live-question"></div></section>' +
    '<section id="refill-sec"><div id="sug-refill"></div></section>' +
    '<section id="honored-decision"><div id="t-baffles-review"></div><div id="t-bath-choice"></div></section>' +
    "</main>";
  const qs = [
    targetedQuestion("live-question", "live-question-decision"),
    targetedQuestion("sug-refill", "sug-refill"),
    targetedQuestion("t-baffles-review", "t-baffles-review"),
    targetedQuestion("t-bath-choice", "t-bath-choice"),
  ];
  serve({ markup, questions: qs });
  const { workLists } = await listsOver(t, "user");
  const host = document.createElement("div");
  document.body.append(host);
  const view = mountChrome(WorkListHost, host, workLists.list);
  t.after(() => {
    view.close();
    host.remove();
    serve({ markup: "" });
  });
  await view.committed();

  const order = [
    "widget:live-question",
    "widget:sug-refill",
    "widget:t-baffles-review",
    "widget:t-bath-choice",
  ];
  const cardEls = () => [...host.querySelectorAll(".lf-fp-work-item")];
  assert.deepEqual(
    cardEls().map((el) => el.dataset.lfKey),
    order,
  );
  const noted = new Map(cardEls().map((el) => [el.dataset.lfKey, el]));
  const refillLine = noted.get("widget:sug-refill").querySelector(".lf-fp-work-line");
  refillLine.focus();
  assert.equal(document.activeElement, refillLine);

  // Move live DOM sections out of order and signal layoutChanged: open list keeps order, DOM nodes, and focus.
  document
    .querySelector("#live-question-decision")
    .before(document.querySelector("#honored-decision"));
  layoutChanged(document.body);
  await view.committed();
  assert.deepEqual(
    cardEls().map((el) => el.dataset.lfKey),
    order,
  );
  assert.ok(cardEls().every((el) => noted.get(el.dataset.lfKey) === el));
  assert.equal(document.activeElement, refillLine);

  // Remove the target node altogether: open list still keeps order, focus, and other DOM nodes.
  document.querySelector("#sug-refill").remove();
  layoutChanged(document.body);
  await view.committed();
  assert.deepEqual(
    cardEls().map((el) => el.dataset.lfKey),
    order,
  );
  assert.equal(document.activeElement, refillLine);
  assert.ok(
    cardEls()
      .filter((el) => el.dataset.lfKey !== "widget:sug-refill")
      .every((el) => noted.get(el.dataset.lfKey) === el),
  );
});

test("Questions and heldQuestions walk nested sections in document order and follow live id swaps on next opening", async (t) => {
  const nestedMarkup =
    '<main><h1 id="title">Returning</h1>' +
    '<div id="one"><div id="one-q"></div></div>' +
    '<section id="umbrella"><h2>Umbrella</h2><div id="two"><div id="two-q"></div></div><div id="three"><div id="three-q"></div></div></section>' +
    '<div id="four"><div id="four-q"></div></div></main>';
  // Deliberately serve out of document order to prove DOM document position sorts both lists and `q` walk.
  const nestedQs = [
    targetedQuestion("four-q", "four"),
    targetedQuestion("two-q", "two"),
    targetedQuestion("one-q", "one"),
    targetedQuestion("three-q", "three"),
  ];
  serve({ markup: nestedMarkup, questions: nestedQs });
  const { read } = await listsOver(t, "user");
  const stopWalk = registry.mount(QUESTION_WALK.stops);
  t.after(() => {
    stopWalk();
    serve({ markup: "" });
  });

  const expectedNested = [
    "widget:one-q",
    "widget:two-q",
    "widget:three-q",
    "widget:four-q",
  ];
  assert.deepEqual(keys(read().lines), expectedNested);
  assert.deepEqual(
    readAtom(QUESTION_WALK.stops).map(({ id }) => id),
    expectedNested,
  );

  // Live DOM id swap keeps open Questions frozen (`a, b, c`) and reorders (`c, b, a`) on next opening.
  const swapMarkup =
    '<main><section><div id="ask-a"><div id="a"></div></div></section>' +
    '<section><div id="ask-b"><div id="b"></div></div><div id="inner"><div id="ask-c"><div id="c"></div></div></div></section></main>';
  serve({
    markup: swapMarkup,
    questions: [
      targetedQuestion("a", "ask-a"),
      targetedQuestion("b", "ask-b"),
      targetedQuestion("c", "ask-c"),
    ],
  });
  panelStore().closeRoutes();
  panelStore().pushRoute({ view: "work-list" });
  assert.deepEqual(keys(read().lines), ["widget:a", "widget:b", "widget:c"]);
  assert.deepEqual(
    readAtom(QUESTION_WALK.stops).map(({ id }) => id),
    ["widget:a", "widget:b", "widget:c"],
  );

  const first = document.querySelector("#ask-a");
  const last = document.querySelector("#ask-c");
  first.id = "ask-swap";
  last.id = "ask-a";
  first.id = "ask-c";
  await settled();
  // Live id swap updates QUESTION_WALK immediately while keeping the open Questions list frozen.
  assert.deepEqual(
    readAtom(QUESTION_WALK.stops).map(({ id }) => id),
    ["widget:c", "widget:b", "widget:a"],
  );
  assert.deepEqual(keys(read().lines), ["widget:a", "widget:b", "widget:c"]);

  panelStore().closeRoutes();
  panelStore().pushRoute({ view: "work-list" });
  assert.deepEqual(keys(read().lines), ["widget:c", "widget:b", "widget:a"]);
});

test("answering or blocking questions updates counts and heldQuestions while keeping open Questions lines frozen until reopen", async (t) => {
  const markup =
    '<main><section id="sec-rollout"><h2>Rollout</h2>' +
    '<div id="exit" aria-label="Exit code"></div>' +
    '<div id="runners" aria-label="Include self-hosted runners?"></div>' +
    '<div id="third" aria-label="Canary window"></div></section></main>';
  const qExit = targetedQuestion("exit", "exit", {
    prompt: { text: null, target: "exit" },
  });
  const qRunners = targetedQuestion("runners", "runners", {
    prompt: { text: null, target: "runners" },
  });
  const qThird = targetedQuestion("third", "third", {
    prompt: { text: null, target: "third" },
  });
  serve({ markup, questions: [qExit, qRunners, qThird] });
  const { workLists, read } = await listsOver(t, "user");
  t.after(() => serve({ markup: "" }));

  assert.deepEqual(keys(read().lines), [
    "widget:exit",
    "widget:runners",
    "widget:third",
  ]);
  assert.equal(registry.get(workLists.counts).user, 3);
  // Section heading under which a page question stands.
  assert.equal(read().lines[1].under, "Rollout");
  assert.equal(read().lines[1].goes, true);

  // Answering widget:exit keeps the 3 lines in place, drops counts.user to 2, and skips widget:exit in QUESTION_WALK.
  serve({
    questions: [
      {
        ...qExit,
        answered: true,
        next_actor: null,
        state: "ended",
        outcome: "done",
        answer: { event: { id: "ev-exit" }, summary: "75" },
      },
      qRunners,
      qThird,
    ],
  });
  assert.deepEqual(keys(read().lines), [
    "widget:exit",
    "widget:runners",
    "widget:third",
  ]);
  assert.equal(registry.get(workLists.counts).user, 2);
  assert.deepEqual(
    readAtom(QUESTION_WALK.stops).map(({ id }) => id),
    ["widget:runners", "widget:third"],
  );

  // Agent blocking task sets blocked question's next_actor to "agent", dropping counts.user to 1
  // while open Questions still keeps its lines frozen until reopen.
  serve({
    questions: [
      {
        ...qExit,
        answered: true,
        next_actor: null,
        state: "ended",
        outcome: "done",
        answer: { event: { id: "ev-exit" }, summary: "75" },
      },
      { ...qRunners, next_actor: "agent" },
      qThird,
    ],
    workLists: {
      questions: [servedWorkListRow(qThird, { kind: "question", owner: "user" })],
      tasks: [],
      done: [
        servedWorkListRow(
          {
            ...qExit,
            answered: true,
            next_actor: null,
            state: "ended",
            outcome: "done",
          },
          { kind: "question", owner: "user" },
        ),
      ],
    },
  });
  assert.equal(registry.get(workLists.counts).user, 1);
  assert.deepEqual(keys(read().lines), [
    "widget:exit",
    "widget:runners",
    "widget:third",
  ]);

  panelStore().closeRoutes();
  panelStore().pushRoute({ view: "work-list" });
  assert.deepEqual(keys(read().lines), ["widget:third"]);
});

test("an answered boxless suggestion deletion in Questions' Done can be undone via workLists.undo", async (t) => {
  const { createWorkLists } = await import("/runtime/panel/work-lists.js");
  const actionEvent = {
    id: "ev-del",
    seq: 1,
    kind: "action",
    widget: "sug-delete",
    verb: "decide",
    detail: { outcome: "accept" },
    revision: 1,
    ts: at(10),
  };
  const deletedSug = {
    id: "widget:sug-delete",
    source: { kind: "widget", id: "sug-delete", tag: "lf-suggestion" },
    thread: null,
    message: null,
    prompt: { text: "Check the thermostat", target: "sug-delete" },
    answer: { event: actionEvent, summary: "Accepted" },
    end: null,
    next_actor: null,
    state: "ended",
    reason: null,
    outcome: "done",
    answered: true,
  };
  serve({
    questions: [deletedSug],
    undo: [{ event: actionEvent, newest: true }],
  });
  const panel = panelStore();
  await standingPanel();
  panel.pushRoute({ view: "work-list" });
  panel.selectWorkListTab("user");
  panel.toggleUnfolded("done");

  const withdrawn = [];
  const workLists = answering(
    createWorkLists,
    {
      withdraw: (event) => withdrawn.push(event),
    },
    boot.context,
  );
  const stops = [workLists.bind(), registry.mount(workLists.list)];
  t.after(() => {
    for (const stop of stops) stop();
    serve({});
  });

  const doneItems = registry.get(workLists.list).done?.items ?? [];
  assert.deepEqual(keys(doneItems), ["widget:sug-delete"]);
  assert.equal(doneItems[0].answers.kind, "answered");
  assert.equal(doneItems[0].answers.canUndo, true);
  workLists.undo("widget:sug-delete");
  assert.deepEqual(withdrawn, [actionEvent]);
});

test("carried answers keep their goal on an answered decision, stay on their original carrier, and stay out of Done when resolved", async (t) => {
  const goal = task("goal-tl", {
    title: "Set the timeline",
    prompt: { text: "Set the timeline", target: null },
    steps: ["message:m-reply"],
  });
  const tl = targetedQuestion("timeline", "timeline-ask");
  const ship = targetedQuestion("ship", "ship-ask");
  const replyOpen = messageQuestion("m-reply", "t-tl", "Previews added.");
  const threadEntry = {
    id: "t-tl",
    msgs: [
      {
        id: "m-reply",
        kind: "reply",
        author: "agent",
        text: "Previews added.",
        seq: 2,
        ts: at(11),
      },
    ],
    resolved: false,
    title: "Freeze",
    anchor: null,
    unread: false,
  };

  // 1. Decision carrying a thread question under goal "Set the timeline" names that goal before & after answering.
  serve({
    markup:
      '<main><div id="timeline-ask"><div id="timeline"></div></div><div id="ship-ask"><div id="ship"></div></div></main>',
    tasks: [goal],
    questions: [tl, ship, replyOpen],
    threads: [threadEntry],
    workLists: {
      questions: [
        servedWorkListRow(tl, {
          kind: "question",
          owner: "user",
          also: ["message:m-reply"],
        }),
        servedWorkListRow(ship, { kind: "question", owner: "user" }),
      ],
      tasks: [servedWorkListRow(goal, { kind: "task", owner: "agent" })],
      done: [],
    },
  });
  const { read } = await listsOver(t, "user");
  const stopWalk = registry.mount(QUESTION_WALK.stops);
  t.after(() => {
    stopWalk();
    serve({ markup: "" });
  });

  assert.equal(read().lines[0].under, "Set the timeline");
  assert.equal(read().lines[0].carried.length, 1);
  assert.equal(read().lines[1].carried.length, 0);

  // 2. Answering widget:timeline while Questions is open: server moves carried `also` onto sibling `widget:ship`,
  //    yet the open Questions list keeps the carried message on `widget:timeline`, keeps goal "Set the timeline",
  //    and does NOT duplicate the carried message onto `widget:ship`.
  const tlAnswered = {
    ...tl,
    answered: true,
    next_actor: null,
    state: "ended",
    outcome: "done",
    answer: { event: { id: "ev-tl" }, summary: "Land it" },
  };
  serve({
    tasks: [goal],
    questions: [tlAnswered, ship, replyOpen],
    threads: [threadEntry],
    workLists: {
      questions: [
        servedWorkListRow(ship, {
          kind: "question",
          owner: "user",
          also: ["message:m-reply"],
        }),
      ],
      tasks: [servedWorkListRow(goal, { kind: "task", owner: "agent" })],
      done: [servedWorkListRow(tlAnswered, { kind: "question", owner: "user" })],
    },
  });
  assert.equal(read().lines[0].under, "Set the timeline");
  assert.equal(read().lines[0].carried.length, 1);
  assert.equal(read().lines[1].carried.length, 0);

  // 3. Agent resolves the carried thread while Questions stays open: carried answer stays on `widget:timeline`'s card, not in Done.
  const replyEnded = messageQuestion("m-reply", "t-tl", "Previews added.", {
    answered: false,
    outcome: "done",
  });
  serve({
    tasks: [goal],
    questions: [tlAnswered, ship, replyEnded],
    threads: [{ ...threadEntry, resolved: true }],
    workLists: {
      questions: [servedWorkListRow(ship, { kind: "question", owner: "user" })],
      tasks: [servedWorkListRow(goal, { kind: "task", owner: "agent" })],
      done: [
        servedWorkListRow(tlAnswered, { kind: "question", owner: "user" }),
        servedWorkListRow(replyEnded, { kind: "question", owner: "user" }),
      ],
    },
  });
  assert.equal(read().lines[0].carried.length, 1);
  assert.equal(read().lines[1].carried.length, 0);
  assert.equal(read().done, null);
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
    thread = servedThread(msgs),
  ) => {
    const state = servedState({ taken: ++taken });
    const view = state.browser.views[1];
    view.questions = questions;
    view.thread = { threads: [thread] };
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

  // Answering clears it on reopen into Questions' Done.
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
  assert.equal(readQ().done?.count, 1);

  // A question a widget asks in a reply goes by its thread's title too, and its message
  // says what it asks.
  const asks = "Target main, where the fix landed on Tuesday, or the release branch?";
  const picks = {
    ...msgQ("m-reask", asks),
    id: "widget:target",
    source: { kind: "widget", id: "target", tag: "lf-options" },
  };
  const titled = { ...servedThread([q1, q2]), title: "Target branch" };
  serveThreadsAndQuestions([q1, q2], [picks], titled);
  panelStore().closeRoutes();
  panelStore().pushRoute({ view: "work-list" });
  assert.equal(readQ().lines[0].name.name, "Target branch");
  assert.equal(readQ().lines[0].message?.messageKey, "m-reask");
  assert.deepEqual(readQ().lines[0].said, [asks]);
});
