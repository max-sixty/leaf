/* On <agent>'s Summary names the last thing the agent finished by what the page says of
   it, so it follows the page as it is presented. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { servedObligationRow, servedState } from "../served.mjs";

test("the Summary's last finished item follows its widget's words as a revision changes them", async (t) => {
  const { agentLayout, createOnListController } =
    await import("/runtime/panel/on-list-controller.js");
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
  state.browser.views[1].obligations = [record];
  state.browser.views[1].on_lists.done = [
    servedObligationRow(record, {
      kind: "update",
      owner: "agent",
      subject: { kind: "widget", id: "w1" },
    }),
  ];
  applicationState.identify(1);
  applicationState.adopt(state);
  const none = () => {};
  const controller = createOnListController({
    controls: document.createElement("div"),
    stage: document.createElement("div"),
    onMe: {},
    commentOnTarget: none,
    getOnListTab: () => "agent",
    getOpenItem: () => null,
    getUnfolded: () => new Set(),
    getOpening: () => ({ id: 1 }),
    hasPrimaryReader: () => false,
    whenCommitted: () => Promise.resolve(),
    refit: none,
  });
  const summary = Atom.make((get) => controller.onListProps(get).summary);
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

test("folding Done on On <agent> closes an open Done card but leaves an open Running card open", async (t) => {
  const { agentLayout, createOnListController } =
    await import("/runtime/panel/on-list-controller.js");
  documentRuntime.registry.set(agentLayout, "list");
  const { createPanelStore } = await import("/runtime/panel/panel-state.js");
  const running = {
    id: "run-1",
    source: { kind: "todo", id: "run-1", subject: { kind: "page" } },
    thread: null,
    message: null,
    prompt: { text: "Running task", target: null },
    answer: null,
    end: null,
    next_actor: "agent",
    state: "running",
    reason: null,
    outcome: null,
    taken_in: true,
    workflow: null,
    answered: false,
    start: null,
    ts: "2026-12-02T12:00:00Z",
  };
  const finished = {
    id: "done-1",
    source: { kind: "todo", id: "done-1", subject: { kind: "page" } },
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
    taken_in: true,
    workflow: null,
    answered: false,
    start: null,
    ts: "2026-12-02T11:00:00Z",
  };
  const state = servedState();
  state.browser.views[1].obligations = [running, finished];
  state.browser.views[1].on_lists.on_agent = [
    servedObligationRow(running, { kind: "todo", owner: "agent" }),
  ];
  state.browser.views[1].on_lists.done = [
    servedObligationRow(finished, { kind: "todo", owner: "agent" }),
  ];
  applicationState.identify(1);
  applicationState.adopt(state);
  const store = createPanelStore(document, {
    reading: () => ({ drawn: null, handedOn: null, primary: true }),
    letGo: () => {},
  });
  store.dispatch({ _tag: "Open", route: { view: "on-list" } });
  store.dispatch({ _tag: "SelectOnListTab", tab: "agent" });
  store.dispatch({ _tag: "ToggleFoldGroup", key: "done:agent" });
  const none = () => {};
  const controller = createOnListController({
    stage: document.createElement("div"),
    onMe: {
      groupingWith: () => "type",
      arrivesAtWith: () => null,
      placeWith: () => "",
    },
    commentOnTarget: none,
    getOnListTab: (get = (a) => documentRuntime.registry.get(a)) =>
      get(store.atom).onListTab,
    getOpenItem: (get = (a) => documentRuntime.registry.get(a)) =>
      get(store.atom).openItem,
    setOpenItem: (key) => store.dispatch({ _tag: "SetOpenItem", key }),
    getUnfolded: (get = (a) => documentRuntime.registry.get(a)) =>
      get(store.atom).unfolded,
    toggleFoldGroup: (key) => store.dispatch({ _tag: "ToggleFoldGroup", key }),
    getOpening: () => ({ id: store.peek().openingId }),
    hasPrimaryReader: () => false,
    whenCommitted: () => Promise.resolve(),
    refit: none,
  });
  try {
    // Open a Running item, then fold Done: the Running item stays open.
    store.dispatch({ _tag: "SetOpenItem", key: "run-1" });
    controller.heardOnList({ _tag: "ToggledGroup", key: "done:agent" });
    assert.equal(store.peek().unfolded.has("done:agent"), false);
    assert.equal(store.peek().openItem, "run-1");

    // Unfold Done, open a Done item, then fold Done: the Done item clears.
    controller.heardOnList({ _tag: "ToggledGroup", key: "done:agent" });
    store.dispatch({ _tag: "SetOpenItem", key: "done-1" });
    controller.heardOnList({ _tag: "ToggledGroup", key: "done:agent" });
    assert.equal(store.peek().unfolded.has("done:agent"), false);
    assert.equal(store.peek().openItem, null);
  } finally {
    applicationState.adopt(servedState());
  }
});
