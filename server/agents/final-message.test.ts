/** What a hosted turn's final message answers, and what Stop says where it answers nothing. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { readEvents } from "../records/events";
import { withPageTransaction } from "../records/transaction";
import { Delivery } from "./delivery";
import {
  type TestWorkspace,
  appendComment,
  appendEvent,
  appendUserReply,
  claimSession,
  hook,
  initPage,
  startItem,
  withAgentEnv,
} from "./lifecycle-test-helpers";
import { Sessions } from "./sessions";

const PAGE = `<!doctype html>
<html lang="en">
<head><title>t</title></head>
<body><main><h1 id="top">Plan</h1><p id="p1">Ship it on Monday.</p></main></body></html>`;

const receive = Effect.fnUntraced(function* (pageDir: string, sid: string) {
  const delivery = yield* Delivery;
  const payload = yield* withPageTransaction(pageDir, {}, (txn) =>
    Effect.gen(function* () {
      return yield* delivery.recordDelivery([
        yield* delivery.batchData(pageDir, txn, yield* delivery.deliverable(txn)),
      ]);
    }),
  );
  yield* (yield* Sessions).openTurn(sid);
  yield* delivery.receive(payload, sid, { unseen: true });
});

/** End the turn of `sid` on `text`, and return what keeps it going, or `""`. */
const stop = (sid: string, text: string | null, again = false) =>
  hook("codex", "Stop", sid, {
    last_assistant_message: text,
    stop_hook_active: again,
  });

/** The agent's words on the page, each with the message it answers. */
const said = (pageDir: string) =>
  readEvents(pageDir).pipe(
    Effect.map((events) =>
      events
        .filter((ev) => ev.kind === "reply" && ev.author === "agent")
        .map((ev) => [ev.text, ev.responds]),
    ),
  );

const testFinalMessage = Effect.fnUntraced(function* ({ dir }: TestWorkspace) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const newPage = Effect.fnUntraced(function* (name: string) {
    const pageDir = yield* initPage(path.join(dir, name), PAGE);
    yield* claimSession(pageDir, {
      id: name,
      harness: "embedded",
      appServerPid: process.pid,
    });
    return pageDir;
  });
  const edit = (pageDir: string, from: string, to: string) =>
    fs.writeFileString(path.join(pageDir, "index.html"), PAGE.replace(from, to));

  // One message gets the turn's last words, on what holds the ones it was about.
  const one = yield* newPage("one");
  const asked = yield* appendEvent(one, {
    kind: "comment",
    author: "user",
    revision: 1,
    text: "Say Tuesday.",
    anchor: { element: "p1", quote: "Ship it on Monday." },
  });
  yield* receive(one, "one");
  yield* startItem(one, asked.id, "Changing the day", "one", "Agent");
  yield* edit(one, "Ship it on Monday.", "It goes out on Tuesday.");
  assert.strictEqual(yield* stop("one", "It says Tuesday now."), "");
  assert.deepStrictEqual(yield* said(one), [["It says Tuesday now.", asked.id]]);

  // An answer that Leaf refuses keeps the turn going, once, and the next is posted.
  for (const [name, wrong, answer] of [
    ["markup", undefined, "I put it in a <section>."],
    ["source", '<p id="top">Twice.</p>', "It says so twice."],
  ] as const) {
    const refused = yield* newPage(name);
    const comment = yield* appendComment(refused, "Say it again.");
    yield* receive(refused, name);
    if (wrong !== undefined) yield* edit(refused, "</main>", `${wrong}</main>`);
    const told = yield* stop(name, answer);
    assert.include(told, "your last message wasn't posted as the answer", name);
    assert.include(told, wrong === undefined ? "section" : "top", name);
    assert.deepStrictEqual(yield* said(refused), [], name);
    if (wrong !== undefined) yield* edit(refused, "", "");
    assert.strictEqual(yield* stop(name, "Mended.", true), "", name);
    assert.deepStrictEqual(yield* said(refused), [["Mended.", comment.id]], name);
  }

  // A turn that ends without words still owes them, whatever it started.
  const silent = yield* newPage("silent");
  const waits = yield* appendComment(silent, "Sketch?");
  yield* receive(silent, "silent");
  yield* startItem(silent, waits.id, "Sketching", "silent", "Agent");
  assert.include(
    yield* stop("silent", null),
    "1 acknowledged user update with no answer",
  );

  // Nothing says which of two messages the last one answers, so neither gets it.
  const two = yield* newPage("two");
  yield* appendComment(two, "Sketch?");
  yield* appendComment(two, "And in blue?");
  yield* receive(two, "two");
  const both = yield* stop("two", "Both are up.");
  assert.include(both, "more than one of the user's messages waits");
  assert.include(both, "2 acknowledged user updates with no answer");
  assert.deepStrictEqual(yield* said(two), []);

  // Nor does an answer written before the user wrote again in its thread.
  const followed = yield* newPage("followed");
  const first = yield* appendComment(followed, "Which day?");
  yield* receive(followed, "followed");
  yield* appendUserReply(followed, first.id, "And what time?");
  const more = yield* stop("followed", "Monday.");
  assert.include(more, "your last message wasn't posted");
  assert.include(more, "And what time?");
  assert.deepStrictEqual(yield* said(followed), []);

  // The turn ends over a task of its own that it started.
  const own = yield* newPage("own");
  const task = yield* appendEvent(own, {
    kind: "task",
    author: "agent",
    subject: { kind: "page" },
    title: "Land the fix",
  });
  yield* startItem(own, task.id, "Landing it", "own", "Agent");
  assert.strictEqual(yield* stop("own", "Landing it."), "");
});

describe("agents/final-message", () => {
  it.live("answers with a hosted turn's final message", () =>
    withAgentEnv(
      { prefix: "leaf-final-message-", harness: "codex", sid: "s1" },
      testFinalMessage,
    ),
  );
});
