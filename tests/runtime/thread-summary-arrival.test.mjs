/* What a summary arriving in a drawn thread asks of the messages there
   (records/thread/held-news.js, `keptOpenSummaries`): whether the user holds or reads
   one it folds, which it asks of the messages it covers alone. */

import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { servedThread } from "../served.mjs";

const { readThreadRecords } = await import("/runtime/state/thread/model.js");
const { messageReading } = await import("/runtime/records/thread/messages.js");
const { HeldNews } = await import("/runtime/records/thread/held-news.js");
const { ThreadView } = await import("/runtime/records/thread/thread-card.js");

const NO_DOCUMENT = {
  registry: { $reactions: { emoji: ["👍"] } },
  descriptors: new Map(),
  messageBodies: new Map(),
};
const readings = (messages) => {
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

test("a summary arriving asks only the messages it folds, however long the thread", async (t) => {
  const { getBoundingClientRect } = Element.prototype;
  let asked = 0;
  Element.prototype.getBoundingClientRect = function () {
    if (this.matches?.(".lf-msg")) asked += 1;
    return getBoundingClientRect.call(this);
  };
  t.after(() => {
    Element.prototype.getBoundingClientRect = getBoundingClientRect;
  });
  const ask = async (length) => {
    const messages = Array.from({ length }, (_, index) => ({
      id: `m${index}`,
      kind: index ? "reply" : "comment",
      author: index % 2 ? "agent" : "user",
      text: `Message ${index}`,
      seq: index + 1,
      ts: "2026-03-01T12:00:00Z",
      ...(index && { parent: "m0" }),
    }));
    const model = (summaries) => ({
      key: "m0",
      id: "m0",
      name: "A thread",
      surface: "margin",
      messages: readings(messages),
      summaries,
      todos: [],
      working: null,
      news: null,
      settlement: null,
      source: { id: "m0", anchor: null, root: {}, msgs: [] },
      reread: () => model(summaries),
    });
    const view = new ThreadView(
      {
        reply: { wireInput },
        reaction: { registerSurface: () => ({ close() {}, toggle() {} }), actions: {} },
        read: { observeMessage: () => () => {} },
      },
      model([]),
    );
    document.body.replaceChildren(view.node);
    const held = new HeldNews(
      view.node,
      () => ({ node: view.node, newsMoves: () => false }),
      () => Promise.resolve(),
    );
    const first = held.prepare({ threads: [model([])], ready: true, gestured: [] });
    view.present(first.reading.threads[0]);
    first.commit(view.committed());
    await drawn();
    asked = 0;
    const second = held.prepare({
      threads: [model([{ id: "s1", covers: ["m1", "m2"], text: "Two replies" }])],
      ready: true,
      gestured: [],
    });
    const counted = asked;
    view.present(second.reading.threads[0]);
    second.commit(view.committed());
    await drawn();
    held.dispose();
    view.dispose();
    return counted;
  };
  assert.deepEqual([await ask(32), await ask(128)], [2, 2]);
});
