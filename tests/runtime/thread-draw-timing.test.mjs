/* What a thread's view keeps of a presentation its draw lands after: its messages draw a
   microtask after their owner presents them (transcript.js), however many readings
   arrive before that draw. */

import assert from "node:assert/strict";
import test from "node:test";
import { servedThread } from "../served.mjs";

const { readThreadRecords } = await import("/runtime/state/thread/model.js");
const { messageReading } = await import("/runtime/records/thread/messages.js");
const { readAtom } = await import("/runtime/base/state-atom.js");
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
  return record.msgs.map((message) =>
    messageReading(readAtom, message, { workflows: [] }),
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
  view.present(readAtom, model(readings(question)));
  await drawn();
  // The agent's reply arrives, and the log reads it again before its draw lands.
  view.present(readAtom, model(readings(question, answer)));
  view.present(readAtom, model(readings(question, answer)));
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
  view.present(readAtom, model(readings(question)));
  await drawn();
  kept.length = 0;
  // The agent's reply arrives, and a local repaint, as the reply view's own, follows it
  // in the same task.
  view.present(readAtom, model(readings(question, answer)));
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
  alone.present(readAtom, { ...reading, editable: true }, null);
  await drawn();
  const opening = openMessageEditIn(box, "mine");
  // A reading that arrives before the request reaches the message's drawing takes the
  // rewrite away.
  alone.present(readAtom, { ...reading, editable: false }, null);
  const settled = await Promise.race([
    opening,
    new Promise((waiting) => setTimeout(() => waiting("still waiting"), 200)),
  ]);
  assert.equal(settled, null);
  alone.retire();
});

test("a card fits the answer a later reading brings once that reading's draw lands", async () => {
  const question = said("question", { kind: "comment", author: "user" });
  const step = said("step", { seq: 2, parent: "question", ephemeral: true });
  const answer = said("answer", { seq: 3, parent: "question" });
  // The agent's work in hand while its step stands, which answers the user's turn.
  const work = {
    who: "Agent",
    position: 2,
    timestamp: null,
    words: "Reading the files",
    feedback: null,
    live: true,
    condition: null,
  };
  const model = (messages, working = null) => ({
    key: "question",
    id: "question",
    name: "A thread",
    surface: "margin",
    messages,
    summaries: [],
    todos: [],
    working,
    news: null,
    settlement: null,
    source: { id: "question", anchor: null, root: {}, msgs: [] },
  });
  const view = new ThreadView(
    {
      reply: { wireInput },
      reaction: { registerSurface: () => ({ close() {}, toggle() {} }), actions: {} },
      read: { observeMessage: () => () => {}, afterPass: () => {} },
    },
    model(readings(question)),
  );
  const scroller = document.createElement("div");
  view.setOutlets({ scroller: () => scroller });
  document.body.replaceChildren(view.node, scroller);
  view.present(readAtom, model(readings(question)));
  await drawn();
  // The agent's first step answers the user's turn and the card stands; its reply
  // arrives after the step's draw commits and before the card's fit runs.
  view.present(readAtom, model(readings(question, step), work));
  const first = view.committed();
  void first.then(() =>
    view.present(readAtom, model(readings(question, step, answer), work)),
  );
  view.settled();
  await first;
  // The reply is still the card's to fit, since its draw has yet to land.
  assert.equal(view.answering, true);
  assert.equal(view.node.querySelector('[data-lf-message="answer"]'), null);
  await drawn();
  assert.equal(view.answering, false);
  assert.ok(view.node.querySelector('[data-lf-message="answer"]'));
  view.dispose();
});
