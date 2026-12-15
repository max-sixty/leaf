/* A reply's reaction strip asks for the state its press means: off for a reaction the
   user already has on the reply, on for one they don't. The choices come from the thread
   model's reading, so the strip reads the field that model writes. The reply is drawn
   alone (`ThreadMessage`, transcript.js), as a package's message part draws one, which
   draws the strip as every surface does. Closed, the strip holds the reactions in force;
   its trigger opens the list of every reaction. */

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
          actions: { setReaction: (...args) => order.push(["send", ...args]) },
          pressed: () => order.push("news"),
        },
      },
    }),
  );
  return { alone, box, order };
}

// A draw lands a microtask after the call that starts it, and its Mounts as it commits.
const drawn = () => new Promise((committed) => setTimeout(committed));

const pressed = (box, emoji) =>
  box.querySelector(`[data-lf-emoji="${emoji}"]`)?.getAttribute("aria-pressed") ?? null;
const opened = async (box) => {
  box.querySelector(".lf-msg-head .lf-react-trigger").click();
  await drawn();
};

test("the closed strip holds the reactions in force, and the open list every one", async () => {
  const { alone, box } = reply({ liked: true });
  await drawn();
  assert.equal(pressed(box, "👍"), "true");
  assert.equal(pressed(box, "👎"), null);
  await opened(box);
  const list = box.querySelector(".lf-react-strip .lf-react-palette");
  assert.deepEqual(
    [...list.querySelectorAll(".lf-react")].map((choice) => [
      choice.dataset.lfEmoji,
      choice.getAttribute("aria-pressed"),
    ]),
    [
      ["👍", "true"],
      ["👎", "false"],
    ],
  );
  alone.close();
});

test("a press sends the reaction's opposite state, closes the list and reveals held news", async () => {
  for (const liked of [false, true]) {
    const { alone, box, order } = reply({ liked });
    await drawn();
    await opened(box);
    box.querySelector('.lf-react-palette [data-lf-emoji="👍"]').click();
    await drawn();
    const [, thread, message] = order[0];
    assert.deepEqual(order, [["send", thread, message, "👍", !liked], "news"]);
    assert.equal(box.querySelector(".lf-react-palette"), null);
    alone.close();
  }
});
