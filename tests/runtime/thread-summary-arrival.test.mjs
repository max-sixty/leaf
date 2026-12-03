/* What a summary arriving in a drawn thread asks of the messages there
   (records/thread/transcript.js, `present`): whether the user holds or reads one it
   folds, which it asks of the messages it covers alone. */

import assert from "node:assert/strict";
import test from "node:test";
import { servedThread } from "../served.mjs";

const { readThreadRecords } = await import("/runtime/state/thread/model.js");
const { messageReading } = await import("/runtime/records/thread/messages.js");
const { readAtom } = await import("/runtime/base/state-atom.js");
const { Transcript } = await import("/runtime/records/thread/transcript.js");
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

test("a summary arriving asks only the messages it folds, however long the thread", async (t) => {
  const { messageNode } = Transcript.prototype;
  let asked = 0;
  Transcript.prototype.messageNode = function (key) {
    asked += 1;
    return messageNode.call(this, key);
  };
  t.after(() => {
    Transcript.prototype.messageNode = messageNode;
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
      source: { id: "m0", anchor: null, root: {} },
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
    view.present(readAtom, model([]));
    await drawn();
    asked = 0;
    view.present(
      readAtom,
      model([{ id: "s1", covers: ["m1", "m2"], text: "Two replies" }]),
    );
    const counted = asked;
    await drawn();
    view.dispose();
    return counted;
  };
  assert.deepEqual([await ask(32), await ask(128)], [2, 2]);
});
