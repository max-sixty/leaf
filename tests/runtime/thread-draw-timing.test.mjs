/* What a thread's card and its messages keep of a reading their draw lands after: a
   card (card.ts) draws the thread as the registry reads it, however many readings arrive
   before that draw, and a message takes a request made before a newer reading's draw
   reaches it as that reading says. */

import assert from "node:assert/strict";
import test from "node:test";
import { Atom } from "/vendor/effect-ui.js";
import "./boot.mjs";
import { servedThread } from "../served.mjs";
import { mountCard, serveThreads, turns } from "./seated-threads.mjs";

const { readThreadRecords } = await import("/runtime/state/thread/model.js");
const { messageReading } = await import("/runtime/records/thread/messages.js");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { mountChrome } = await import("/runtime/readings/effect-root.js");
const { ALONE, ThreadMessage } = await import("/runtime/records/thread/transcript.js");
const { openMessageEditIn } = await import("/runtime/records/thread/message-edit.js");
const { PAGE_PAINT_ATTRIBUTE } = await import("/runtime/base/page-paint.js");

const NO_DOCUMENT = {
  registry: { $reactions: { emoji: ["👍"] } },
  descriptors: new Map(),
  messageBodies: new Map(),
};
const said = (id, extra = {}) => ({
  id,
  kind: "reply",
  author: "agent",
  text: id,
  seq: 1,
  ts: "2026-03-01T12:00:00Z",
  ...extra,
});
/** The thread's messages, each read as a message. */
const readings = (...messages) => {
  const [record] = readThreadRecords(
    [servedThread(messages)],
    NO_DOCUMENT,
    new Map(),
    [],
  );
  return record.msgs.map((message) =>
    messageReading(message, { agent: "the agent", workflows: [] }),
  );
};

const drawn = () => new Promise((committed) => setTimeout(committed));
const wireInput = () =>
  Object.assign(() => {}, {
    value: () => "",
    button: () => null,
    load() {},
    cancelDictation() {},
  });

test("a reply read twice before its first draw still arrives in its tint", async (t) => {
  const tints = [];
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (frames) {
    if (Object.hasOwn(frames[0] ?? {}, "--lf-msg-arrival")) tints.push(this);
    return { finished: new Promise(() => {}), cancel() {}, effect: null };
  };
  document.body.setAttribute(PAGE_PAINT_ATTRIBUTE.presented, "");
  document.body.innerHTML = '<main><section id="tinted"><p>Words</p></section></main>';
  const question = said("question", {
    kind: "comment",
    author: "user",
    anchor: { section: "tinted" },
  });
  const answer = said("answer", { seq: 2, parent: "question" });
  const [thread] = serveThreads("tinted", [{ messages: [question] }]);
  const card = mountCard(thread.key, {
    read: {
      observeMessage: () => () => {},
      observeFeedback: () => () => {},
      observeSummary: () => () => {},
      afterPass() {},
    },
    reply: { wireInput, actions: {} },
    reaction: { registerSurface: () => ({ close() {}, toggle() {} }), actions: {} },
    settlement: {},
  });
  t.after(() => {
    card.end();
    Element.prototype.animate = animate;
    document.body.removeAttribute(PAGE_PAINT_ATTRIBUTE.presented);
    document.body.replaceChildren();
  });
  await turns();
  // The agent's reply arrives, and the log reads it again before its draw lands.
  serveThreads("tinted", [{ messages: [question, answer] }]);
  serveThreads("tinted", [{ messages: [question, answer] }]);
  await turns();
  assert.deepEqual(tints, [card.host.querySelector('[data-lf-message="answer"]')]);
});

test("Resume writing answers none where the message can no longer be rewritten", async () => {
  const [reading] = readings(said("mine", { kind: "comment", author: "user" }));
  const box = document.createElement("div");
  document.body.replaceChildren(box);
  const commands = {
    read: { observeMessage: () => () => {} },
    reply: { wireInput: () => {}, actions: {} },
    edit: {
      land: () => {},
      saved: () => {},
      previous: () => null,
      opening: () => {},
      reveal: () => {},
    },
    showTodo: () => {},
    reaction: { registerSurface: () => ({ close() {}, toggle() {} }), actions: {} },
  };
  const props = Atom.make({
    message: { ...reading, editable: true },
    place: ALONE,
    folded: false,
    arrived: false,
    news: null,
    asked: null,
    keys: null,
    commands,
  });
  const alone = mountChrome(ThreadMessage, box, props);
  await drawn();
  const opening = openMessageEditIn(box, "mine");
  // A reading that arrives before the request reaches the message's drawing takes the
  // rewrite away.
  documentRuntime.registry.set(props, {
    message: { ...reading, editable: false },
    place: ALONE,
    folded: false,
    arrived: false,
    news: null,
    asked: null,
    keys: null,
    commands,
  });
  const settled = await Promise.race([
    opening,
    new Promise((waiting) => setTimeout(() => waiting("still waiting"), 200)),
  ]);
  assert.equal(settled, null);
  alone.close();
});
