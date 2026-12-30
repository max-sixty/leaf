/* What a summary arriving in a drawn thread asks of the messages there
   (records/thread/deferred-updates.js, `keptOpenSummaries`): whether the user holds or reads
   one it folds, which it asks of the messages it covers alone. */

import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";

const { keptOpenSummaries } =
  await import("/runtime/records/thread/deferred-updates.js");

test("a summary arriving asks only the messages it folds, however long the thread", (t) => {
  const { getBoundingClientRect } = Element.prototype;
  let asked = 0;
  Element.prototype.getBoundingClientRect = function () {
    if (this.matches?.(".lf-msg")) asked += 1;
    return getBoundingClientRect.call(this);
  };
  t.after(() => {
    Element.prototype.getBoundingClientRect = getBoundingClientRect;
    document.body.replaceChildren();
  });
  // A card's transcript of `length` messages, as its view draws them.
  const ask = (length) => {
    const messages = Array.from({ length }, (_, index) => ({
      id: `m${index}`,
      key: `m${index}`,
    }));
    const card = document.createElement("div");
    const transcript = document.createElement("div");
    transcript.className = "lf-thread-transcript";
    for (const { key } of messages) {
      const message = document.createElement("div");
      message.className = "lf-msg";
      message.dataset.lfMessage = key;
      transcript.append(message);
    }
    card.append(transcript);
    document.body.replaceChildren(card);
    asked = 0;
    keptOpenSummaries(card, messages, [
      { id: "s1", covers: ["m1", "m2"], text: "Two replies" },
    ]);
    return asked;
  };
  assert.deepEqual([ask(32), ask(128)], [2, 2]);
});
