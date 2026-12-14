/* The update of `ThreadMessage` as a story (`Story`, effect/ui/testing): its rewrite
   commands and the fold opening a covered rewrite asks for. The folds a thread's
   transcript keeps are the thread's (transcript.js, `foldsAtom`), which
   thread-card.test.mjs drives on a drawn card. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import {
  ALONE,
  CloseAndLandRewrite,
  OpenRewrite,
  ThreadMessage,
} from "/runtime/records/thread/transcript.js";

const commands = {
  read: { observeMessage: () => () => {} },
  reply: { wireInput: () => {}, actions: { edit: () => {} } },
  reaction: {
    registerSurface: () => ({ close() {}, toggle() {} }),
    actions: { setReaction: () => {} },
  },
  edit: {
    land: () => {},
    saved: () => {},
    previous: () => null,
    opening: () => {},
    reveal: () => {},
  },
  showTodo: () => {},
};

test("ThreadMessage runs OpenRewrite, CloseAndLandRewrite, and emits fold openings for covered edits", () =>
  Effect.gen(function* () {
    const s = yield* Story.make(ThreadMessage, {
      message: {
        key: "m1",
        id: "m1",
        thread: "t1",
        editable: true,
        reactions: null,
        body: { kind: "prose", text: "Hello", authored: false },
      },
      place: { ...ALONE, summary: "s1" },
      folded: true,
      arrived: false,
      news: null,
      asked: null,
      keys: null,
      commands,
    });
    s.send({ _tag: "RequestedEdit", walked: true }).emitted({
      _tag: "OpenedCoveredRewrite",
      summary: "s1",
    });
    assert.deepEqual(s.model.entering, { walked: true });
    assert.deepEqual(
      s.pending.map(({ command }) => [command.name, command.args.id]),
      [["ThreadMessage.OpenRewrite", "m1"]],
    );
    s.resolve(OpenRewrite, Component.noop);
    s.send({ _tag: "EnteredEdit" });
    assert.equal(s.model.entering, null);

    s.send({ _tag: "ClosedEdit", discard: true, fallbackLand: true });
    assert.deepEqual(
      s.pending.map(({ command }) => [
        command.name,
        command.args.id,
        command.args.discard,
      ]),
      [["ThreadMessage.CloseAndLandRewrite", "m1", true]],
    );
    s.resolve(CloseAndLandRewrite, Component.noop);

    s.send({ _tag: "MatchedFold", id: "s1" }).emitted({
      _tag: "MatchedFold",
      id: "s1",
    });
  }).pipe(Effect.scoped, Effect.runSync));
