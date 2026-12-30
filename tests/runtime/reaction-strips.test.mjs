/* A reply's reaction strip asks for the state its press means: off for a reaction the
   user already has on the reply, on for one they don't. The choices come from the thread
   model's reading, so the strip reads the field that model writes. The reply is drawn
   alone (`ThreadMessage`, transcript.js), as a package's message part draws one, which
   draws the strip as every surface does. Closed, the strip holds the reactions in force;
   its trigger opens the list of every reaction. */

import assert from "node:assert/strict";
import test from "node:test";
import { Atom, Layer } from "/vendor/effect-ui.js";
import "./boot.mjs";
import { servedMessage as said, servedThread } from "../served.mjs";
import { settled as drawn } from "./timing.mjs";

const { getService, provideDocumentLayer } =
  await import("/runtime/base/document-context.js");
const { ThreadActions } = await import("/runtime/records/thread/actions.js");
const { readThreadRecords } = await import("/runtime/state/thread/model.js");
const { messageReading } = await import("/runtime/records/thread/messages.js");
const { mountChrome } = await import("./chrome-root.mjs");
const { ALONE, ThreadMessage } = await import("/runtime/records/thread/transcript.js");

const NO_DOCUMENT = {
  registry: { $reactions: { emoji: ["👍", "👎"] } },
  descriptors: new Map(),
  messageBodies: new Map(),
};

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
  const sent = [];
  const restore = provideDocumentLayer(
    document,
    Layer.succeed(ThreadActions, {
      ...getService(ThreadActions),
      commands: {
        reply: { actions: {} },
        showTask: () => {},
        reaction: {
          actions: { setReaction: (...args) => sent.push(args) },
        },
      },
    }),
  );
  const box = document.createElement("div");
  document.body.replaceChildren(box);
  const mounted = mountChrome(
    ThreadMessage,
    box,
    Atom.make({
      message: messageReading(message, { agent: "the agent", workflows: [] }),
      place: ALONE,
      folded: false,
      arrived: false,
      news: null,
      copying: null,
      keys: null,
    }),
  );
  const alone = {
    close() {
      mounted.close();
      restore();
    },
  };
  return { alone, box, sent };
}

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

test("a press sends the reaction's opposite state and closes the list", async () => {
  for (const liked of [false, true]) {
    const { alone, box, sent } = reply({ liked });
    await drawn();
    await opened(box);
    box.querySelector('.lf-react-palette [data-lf-emoji="👍"]').click();
    await drawn();
    const [thread, message] = sent[0];
    assert.deepEqual(sent, [[thread, message, "👍", !liked]]);
    assert.equal(box.querySelector(".lf-react-palette"), null);
    alone.close();
  }
});

test("an optimistic pending reaction updates the strip without adding an extra message row", async () => {
  const { foldThreads } = await import("/runtime/state/thread/model.js");
  const base = servedThread([
    said("question", { kind: "comment", author: "user" }),
    said("answer", { seq: 2, parent: "question" }),
  ]);
  const folded = foldThreads(
    [base],
    [
      {
        kind: "reply",
        id: "pending:react-1",
        attempt: "react-1",
        parent: "answer",
        emoji: "👍",
        author: "user",
        ts: "2026-12-01T00:01:00Z",
        pending: true,
      },
    ],
  );
  const [record] = readThreadRecords(folded, NO_DOCUMENT, new Map(), []);
  assert.equal(record.turns.length, 2, "pending reaction never adds a turn row");
  const answer = record.turns.find((m) => m.id === "answer");
  assert.deepEqual(
    answer.reactions.choices.map((c) => [c.emoji, Boolean(c.inForce)]),
    [
      ["👍", true],
      ["👎", false],
    ],
  );
});
