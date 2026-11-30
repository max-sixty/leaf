/* What a thread's view keeps of a presentation its draw lands after: its messages draw a
   microtask after their owner presents them (transcript.js), however many readings
   arrive before that draw. */

import assert from "node:assert/strict";
import test from "node:test";
import { servedThread } from "../served.mjs";

const { readThreadRecords } = await import("/runtime/state/thread/model.js");
const { messageReading } = await import("/runtime/records/thread/messages.js");
const { MessageAlone } = await import("/runtime/records/thread/transcript.js");
const { ThreadView } = await import("/runtime/records/thread/thread-card.js");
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
  return record.msgs.map((message) => messageReading(message, { workflows: [] }));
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
  t.after(() => {
    Element.prototype.animate = animate;
    document.body.removeAttribute(PAGE_PAINT_ATTRIBUTE.presented);
  });
  const question = said("question", { kind: "comment", author: "user" });
  const answer = said("answer", { seq: 2, parent: "question" });
  const model = (messages) => ({
    key: "question",
    id: "question",
    name: "A thread",
    surface: "margin",
    messages,
    summaries: [],
    todos: [],
    working: null,
    news: null,
    settlement: null,
    source: { id: "question", anchor: null, root: {} },
  });
  const view = new ThreadView(
    {
      reply: { wireInput },
      reaction: { registerSurface: () => ({ close() {}, toggle() {} }), actions: {} },
      read: { observeMessage: () => () => {} },
    },
    model(readings(question)),
  );
  document.body.replaceChildren(view.node);
  view.present(model(readings(question)));
  await drawn();
  // The agent's reply arrives, and the log reads it again before its draw lands.
  view.present(model(readings(question, answer)));
  view.present(model(readings(question, answer)));
  await drawn();
  assert.deepEqual(tints, [view.node.querySelector('[data-lf-message="answer"]')]);
  view.dispose();
});

test("a reading and a repaint before the draw lands keep the reply's room the reading read", async (t) => {
  const { ReplyContinuity } =
    await import("/runtime/records/thread/reply-continuity.js");
  const { before, after } = ReplyContinuity.prototype;
  const room = { extent: 120 };
  const kept = [];
  ReplyContinuity.prototype.before = () => room;
  ReplyContinuity.prototype.after = (reading) => kept.push(reading);
  t.after(() => Object.assign(ReplyContinuity.prototype, { before, after }));
  const question = said("question", { kind: "comment", author: "user" });
  const answer = said("answer", { seq: 2, parent: "question" });
  const model = (messages) => ({
    key: "question",
    id: "question",
    name: "A thread",
    surface: "margin",
    messages,
    summaries: [],
    todos: [],
    working: null,
    news: null,
    settlement: null,
    source: { id: "question", anchor: null, root: {} },
  });
  const view = new ThreadView(
    {
      reply: { wireInput },
      reaction: { registerSurface: () => ({ close() {}, toggle() {} }), actions: {} },
      read: { observeMessage: () => () => {} },
    },
    model(readings(question)),
  );
  document.body.replaceChildren(view.node);
  view.present(model(readings(question)));
  await drawn();
  kept.length = 0;
  // The agent's reply arrives, and a local repaint, as the reply view's own, follows it
  // in the same task.
  view.present(model(readings(question, answer)));
  view.repaint();
  await drawn();
  assert.deepEqual(kept, [room]);
  view.dispose();
});

test("Resume writing answers none where the message can no longer be rewritten", async () => {
  const [reading] = readings(said("mine", { kind: "comment", author: "user" }));
  const box = document.createElement("div");
  document.body.replaceChildren(box);
  const alone = new MessageAlone(box, {
    read: { observeMessage: () => () => {} },
    reply: { wireInput: () => {}, actions: {} },
    edit: {},
    showTodo: () => {},
    reaction: { registerSurface: () => ({ close() {}, toggle() {} }), actions: {} },
  });
  alone.present({ ...reading, editable: true }, null);
  await drawn();
  const opening = openMessageEditIn(box, "mine");
  // A reading that arrives before the request reaches the message's drawing takes the
  // rewrite away.
  alone.present({ ...reading, editable: false }, null);
  const settled = await Promise.race([
    opening,
    new Promise((waiting) => setTimeout(() => waiting("still waiting"), 200)),
  ]);
  assert.equal(settled, null);
  alone.retire();
});
