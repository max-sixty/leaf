/* The update of `ThreadMessage` as a story (`Story`, effect/ui/testing): its rewrite
   commands and the fold a find asks to open. The folds a thread's
   transcript keeps are the thread's (transcript.js, `foldsAtom`), which
   thread-card.test.mjs drives on a drawn card. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import {
  ALONE,
  CloseAndLandRewrite,
  MessageAct,
  OpenRewrite,
  ThreadMessage,
} from "/runtime/records/thread/transcript.js";

test("ThreadMessage opens and closes its rewrite, acts on tasks and reactions, and forwards fold matches", () =>
  Effect.gen(function* () {
    const s = yield* Story.make(ThreadMessage, {
      message: {
        key: "m1",
        id: "m1",
        thread: "t1",
        editable: true,
        reactions: {
          thread: "t1",
          message: "m1",
          latest: true,
          choices: [{ emoji: "👍", inForce: false }],
        },
        body: { kind: "prose", text: "Hello", authored: false },
      },
      place: { ...ALONE, summary: "s1" },
      folded: true,
      arrived: false,
      news: null,
      copying: { scope: "card.messages", of: "t1", at: "card", latest: true },
      keys: null,
    });
    s.send({ _tag: "RequestedEdit" });
    assert.deepEqual(
      s.pending.map(({ command }) => [command.name, command.args]),
      [
        [
          "ThreadMessage.OpenRewrite",
          { id: "m1", drawing: "card.messages", thread: "t1" },
        ],
      ],
    );
    s.resolve(OpenRewrite, Component.noop);

    s.send({ _tag: "ClosedEdit", discard: true, fallbackLand: true });
    assert.deepEqual(
      s.pending.map(({ command }) => [command.name, command.args]),
      [
        [
          "ThreadMessage.CloseAndLandRewrite",
          { id: "m1", discard: true, fallbackLand: true },
        ],
      ],
    );
    s.resolve(CloseAndLandRewrite, Component.noop);

    s.send({ _tag: "ClickedTask", task: "task-1" });
    assert.deepEqual(
      s.pending.map(({ command }) => [command.name, command.args]),
      [["ThreadMessage.act", { act: { _tag: "ShowTask", task: "task-1" } }]],
    );
    s.resolve(MessageAct, Component.noop);

    s.send({ _tag: "ClickedReaction", emoji: "👍" });
    assert.deepEqual(
      s.pending.map(({ command }) => [command.name, command.args]),
      [
        [
          "ThreadMessage.act",
          {
            act: {
              _tag: "PickReaction",
              thread: "t1",
              message: "m1",
              emoji: "👍",
              active: true,
            },
          },
        ],
      ],
    );
    s.resolve(MessageAct, Component.noop);

    s.send({ _tag: "MatchedFold", id: "s1" }).emitted({
      _tag: "MatchedFold",
      id: "s1",
    });
  }).pipe(Effect.scoped, Effect.runSync));
