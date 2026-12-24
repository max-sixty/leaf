/* Tasks' Summary names the last thing the agent finished by what the page says of
   it, so it follows the page as it is presented. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { servedWorkListRow, servedState } from "../served.mjs";
import { standingPanel } from "./panel-fixtures.mjs";

/** The work lists with the tabbed view on `tab`, reading the page's own state. */
async function listsOver(/** @type {"user" | "agent"} */ tab) {
  const { createWorkLists } = await import("/runtime/panel/work-lists.js");
  const { pushRoute, selectWorkListTab } =
    await import("/runtime/panel/panel-state.js");
  await standingPanel();
  pushRoute({ view: "work-list" });
  selectWorkListTab(tab);
  const workLists = createWorkLists({
    questions: {
      groupingWith: () => "type",
      arrivesAtWith: () => null,
      placeWith: () => "",
    },
    hasPrimaryReader: () => false,
    tellView: () => {},
  });
  return { workLists };
}

test("the Summary's last finished item follows its widget's words as a revision changes them", async (t) => {
  const { agentLayout } = await import("/runtime/panel/question-walk.js");
  documentRuntime.registry.set(agentLayout, "summary");
  t.after(() => documentRuntime.registry.set(agentLayout, "list"));
  const { walkSource } = await import("/runtime/readings/authored-tree.js");
  const { EMPTY_SOURCE, pageSourceAtom } =
    await import("/runtime/state/page-source.js");
  // The page Leaf draws from its Source, which a revision replaces.
  const revise = (/** @type {string} */ markup) => {
    document.body.innerHTML = markup;
    documentRuntime.registry.set(pageSourceAtom, walkSource(document.body));
  };
  revise('<main><p id="w1">Old widget text</p></main>');
  // An update about a widget, which the agent finished: it names no words of its own,
  // so it goes by the widget's.
  const record = {
    id: "e1",
    source: { kind: "update", id: "e1", subject: { kind: "widget", id: "w1" } },
    thread: null,
    message: null,
    prompt: { text: null, target: "w1" },
    answer: null,
    end: {
      detail: null,
      event: { id: "e2", seq: 2, ts: "2026-12-02T12:00:00+00:00", author: "agent" },
    },
    next_actor: null,
    state: "ended",
    reason: null,
    outcome: "done",
    taken_in: true,
    workflow: null,
    answered: false,
  };
  const state = servedState();
  state.browser.views[1].tasks = [record];
  state.browser.views[1].work_lists.done = [
    servedWorkListRow(record, {
      kind: "task",
      owner: "agent",
      subject: { kind: "widget", id: "w1" },
    }),
  ];
  applicationState.identify(1);
  applicationState.adopt(state);
  const { workLists } = await listsOver("agent");
  const summary = Atom.make((get) => get(workLists.list).summary);
  let latest;
  const stop = documentRuntime.registry.subscribe(
    summary,
    (value) => (latest = value),
    {
      immediate: true,
    },
  );
  try {
    assert.equal(latest?.lastDone?.title, "Old widget text");
    revise('<main><p id="w1">Renamed widget text</p></main>');
    assert.equal(latest?.lastDone?.title, "Renamed widget text");
  } finally {
    stop();
    applicationState.adopt(servedState());
    documentRuntime.registry.set(pageSourceAtom, EMPTY_SOURCE);
    document.body.replaceChildren();
  }
});

test("folding Done in Tasks closes an open Done card but leaves an open Running card open", async (t) => {
  const { agentLayout } = await import("/runtime/panel/question-walk.js");
  documentRuntime.registry.set(agentLayout, "list");
  const running = {
    id: "run-1",
    source: { kind: "task", id: "run-1", subject: { kind: "page" } },
    thread: null,
    message: null,
    prompt: { text: "Running task", target: null },
    answer: null,
    end: null,
    next_actor: "agent",
    state: "running",
    reason: null,
    outcome: null,
    answered: false,
    start: null,
    ts: "2026-12-02T12:00:00Z",
  };
  const finished = {
    id: "done-1",
    source: { kind: "task", id: "done-1", subject: { kind: "page" } },
    thread: null,
    message: null,
    prompt: { text: "Finished task", target: null },
    answer: null,
    end: {
      detail: null,
      event: { id: "e2", seq: 2, ts: "2026-12-02T11:00:00+00:00", author: "agent" },
    },
    next_actor: null,
    state: "ended",
    reason: null,
    outcome: "done",
    answered: false,
    start: null,
    ts: "2026-12-02T11:00:00Z",
  };
  const state = servedState();
  state.browser.views[1].tasks = [running, finished];
  state.browser.views[1].work_lists.tasks = [
    servedWorkListRow(running, { kind: "task", owner: "agent" }),
  ];
  state.browser.views[1].work_lists.done = [
    servedWorkListRow(finished, { kind: "task", owner: "agent" }),
  ];
  applicationState.identify(1);
  applicationState.adopt(state);
  const { toggleUnfolded, setOpenItem, panelNow } =
    await import("/runtime/panel/panel-state.js");
  const { workLists } = await listsOver("agent");
  toggleUnfolded("done:agent");
  const fold = () => workLists.toggleGroup("done:agent");
  try {
    // Open a Running item, then fold Done: the Running item stays open.
    setOpenItem("run-1");
    fold();
    assert.equal(panelNow().unfolded.has("done:agent"), false);
    assert.equal(panelNow().openItem, "run-1");

    // Unfold Done, open a Done item, then fold Done: the Done item clears.
    fold();
    setOpenItem("done-1");
    fold();
    assert.equal(panelNow().unfolded.has("done:agent"), false);
    assert.equal(panelNow().openItem, null);
  } finally {
    applicationState.adopt(servedState());
  }
});
