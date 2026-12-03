/* On <agent>'s Summary names the last thing the agent finished by what the page says of
   it, so it follows the page as it is presented. */
import assert from "node:assert/strict";
import test from "node:test";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { userStore } from "/runtime/state/storage.js";
import { applicationState, presentDocument } from "/runtime/state/semantic-state.js";
import { servedObligationRow, servedState } from "../served.mjs";

test("the Summary's last finished item follows its widget's words once the page is presented", async (t) => {
  userStore.set("lf-on-agent-layout", "summary");
  t.after(() => userStore.set("lf-on-agent-layout", null));
  const { createQueueController } = await import("/runtime/panel/queue-controller.js");
  document.body.innerHTML = '<main><p id="w1">Old widget text</p></main>';
  // An update about a widget, which the agent finished: it names no words of its own,
  // so it goes by the widget's.
  const record = {
    id: "update:e1",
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
    state: "done",
    reason: null,
    outcome: "done",
    seen: true,
    workflow: null,
    answered: false,
  };
  const state = servedState();
  state.browser.views[1].obligations = [record];
  state.browser.views[1].queues.done = [
    servedObligationRow(record, {
      kind: "update",
      owner: "agent",
      subject: { kind: "widget", id: "w1" },
    }),
  ];
  applicationState.identify(1);
  applicationState.adopt(state);
  const none = () => {};
  const controller = createQueueController({
    controls: document.createElement("div"),
    stage: document.createElement("div"),
    obligationView: { choicesOf: () => null },
    onMe: {},
    getQueueTab: () => "agent",
    getOpenItem: () => null,
    getUnfolded: () => new Set(),
    getOpening: () => ({ seatHeights: new Map() }),
    hasPrimaryReader: () => false,
    paint: () => Promise.resolve(),
    whenCommitted: () => Promise.resolve(),
    refit: none,
  });
  const summary = Atom.make((get) => controller.queueProps(get).props.summary);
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
    document.getElementById("w1").textContent = "Renamed widget text";
    await presentDocument();
    assert.equal(latest?.lastDone?.title, "Renamed widget text");
  } finally {
    stop();
    applicationState.adopt(servedState());
    document.body.replaceChildren();
  }
});
