/* What a thread's card and its messages keep of a reading their draw lands after: a
   card (card.ts) draws the thread as the registry reads it, however many readings arrive
   before that draw, and a message takes a request made before a newer reading's draw
   reaches it as that reading says. */

import assert from "node:assert/strict";
import test from "node:test";
import { Atom } from "/vendor/effect-ui.js";
import "./boot.mjs";
import { servedMessage as said, servedThread } from "../served.mjs";
import { mountCard, serveThreads, turns } from "./seated-threads.mjs";

const { readThreadRecords } = await import("/runtime/state/thread/model.js");
const { messageReading } = await import("/runtime/records/thread/messages.js");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { mountChrome } = await import("./chrome-root.mjs");
const { ALONE, ThreadMessage } = await import("/runtime/records/thread/transcript.js");
const { openRewriteAt } = await import("/runtime/records/thread/message-edit.js");
const { PAGE_PAINT_ATTRIBUTE } = await import("/runtime/base/page-paint.js");

const NO_DOCUMENT = {
  registry: { $reactions: { emoji: ["👍"] } },
  descriptors: new Map(),
  messageBodies: new Map(),
};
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
    anchor: { element: "tinted" },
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
    reply: { actions: {} },
    reaction: { actions: {} },
    resolution: {},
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
    reply: { actions: {} },
    edit: {
      land: () => {},
      saved: () => {},
      previous: () => {},
      walk: () => {},
      reveal: () => {},
    },
    showTask: () => {},
    reaction: { actions: {} },
  };
  const props = Atom.make({
    message: { ...reading, editable: true },
    place: ALONE,
    folded: false,
    arrived: false,
    news: null,
    copying: { scope: "alone", of: "mine", at: "", latest: true },
    keys: null,
    commands,
  });
  const alone = mountChrome(ThreadMessage, box, props);
  await drawn();
  const opening = openRewriteAt(box.querySelector(".lf-msg"), "mine", "t1");
  // A reading that arrives before the request reaches the message's drawing takes the
  // rewrite away.
  documentRuntime.registry.set(props, {
    message: { ...reading, editable: false },
    place: ALONE,
    folded: false,
    arrived: false,
    news: null,
    copying: { scope: "alone", of: "mine", at: "", latest: true },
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
