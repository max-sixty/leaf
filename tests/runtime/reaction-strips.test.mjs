/* A reply's reaction strip asks for the state its press means: off for a reaction the
   user already has on the reply, on for one they don't. The choices come from the thread
   model's reading, so the strip reads the field that model writes. The reply is drawn
   alone (`ThreadMessage`, transcript.js), as a package's message part draws one, which
   draws the strip as every surface does. */

import assert from "node:assert/strict";
import test from "node:test";
import { Atom } from "/vendor/effect-ui.js";
import "./boot.mjs";
import { servedThread } from "../served.mjs";

const { readThreadRecords } = await import("/runtime/state/thread/model.js");
const { messageReading } = await import("/runtime/records/thread/messages.js");
const { mountChrome } = await import("/runtime/readings/effect-root.js");
const { ALONE, ThreadMessage } = await import("/runtime/records/thread/transcript.js");

const NO_DOCUMENT = {
  registry: { $reactions: { emoji: ["👍", "👎"] } },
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

/** The agent's reply `answer`, with the user's 👍 on it where `liked`, drawn alone. */
function reply({ liked = false } = {}) {
  const thread = servedThread([
    said("question", { kind: "comment", author: "user" }),
    said("answer", { seq: 2, parent: "question" }),
    ...(liked
      ? [
          {
            ...said("liked", { seq: 3, author: "user" }),
            parent: "answer",
            emoji: "👍",
          },
        ]
      : []),
  ]);
  const [record] = readThreadRecords([thread], NO_DOCUMENT, new Map(), []);
  const message = record.msgs.find(({ id }) => id === "answer");
  const order = [];
  const registered = [];
  const box = document.createElement("div");
  document.body.replaceChildren(box);
  const alone = mountChrome(
    ThreadMessage,
    box,
    Atom.make({
      message: messageReading(message, { agent: "the agent", workflows: [] }),
      place: ALONE,
      folded: false,
      arrived: false,
      standalone: true,
      news: null,
      asked: null,
      keys: null,
      commands: {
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
        reaction: {
          registerSurface: (_surface, picker) => {
            registered.push(picker);
            return {
              close: () => order.push("close"),
              toggle: () => order.push("toggle"),
            };
          },
          actions: { setReaction: (...args) => order.push(["send", ...args]) },
          pressed: () => order.push("news"),
        },
      },
    }),
  );
  return { alone, box, order, registered };
}

// A draw lands a microtask after the call that starts it, and its Mounts as it commits.
const drawn = () => new Promise((committed) => setTimeout(committed));

test("the strip draws each reaction pressed where the user's is in force", async () => {
  const { alone, box } = reply({ liked: true });
  await drawn();
  const pressed = (emoji) =>
    box.querySelector(`[data-lf-emoji="${emoji}"]`).getAttribute("aria-pressed");
  assert.equal(pressed("👍"), "true");
  assert.equal(pressed("👎"), "false");
  alone.close();
});

test("the strip registers its list with the trigger its message's head drew", async () => {
  const { alone, box, order, registered } = reply();
  await drawn();
  assert.equal(registered.length, 1);
  assert.equal(
    registered[0].trigger,
    box.querySelector(".lf-msg-head .lf-react-trigger"),
  );
  assert.equal(
    registered[0].palette,
    box.querySelector(".lf-react-strip > .lf-react-palette"),
  );
  registered[0].trigger.click();
  assert.deepEqual(order, ["toggle"]);
  alone.close();
});

test("a press sends the reaction's opposite state before closing the list and revealing held news", async () => {
  for (const liked of [false, true]) {
    const { alone, box, order } = reply({ liked });
    await drawn();
    box.querySelector('[data-lf-emoji="👍"]').click();
    const [, thread, message] = order[0];
    assert.deepEqual(order, [["send", thread, message, "👍", !liked], "close", "news"]);
    alone.close();
  }
});
