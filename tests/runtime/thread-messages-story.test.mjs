/* The update of the view of a thread's messages as a story (`Story`, @effect/ui/testing):
   what each press on a message asks of its owner, and which folds stand open, with no
   transcript, thread or page behind it. What the owner does with each event, and the
   drawing itself, are the browser suite's (tests/browser/threads/). */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import {
  LandOnFoldToggle,
  ThreadMessages,
} from "/runtime/records/thread/transcript.js";

const props = {
  drawing: { kind: "transcript", rows: [], awaited: null, surface: "margin" },
  commands: { read: { observeMessage: () => () => {} }, reaction: {} },
};

/** @param {(s: any) => void} steps */
const story = (steps) =>
  Effect.gen(function* () {
    steps(yield* Story.make(ThreadMessages, props));
  }).pipe(Effect.scoped, Effect.runSync);

test("a press on a message asks its owner for what the press means", () =>
  story((s) => {
    s.send({ _tag: "ClickedEdit", key: "m1" }).emitted({
      _tag: "RequestedEdit",
      key: "m1",
    });
    s.send({ _tag: "ClickedTodo", todo: "t1" }).emitted({
      _tag: "RequestedTodo",
      todo: "t1",
    });
    s.send({ _tag: "ClickedReaction", key: "m2", emoji: "👍" }).emitted({
      _tag: "PickedReaction",
      key: "m2",
      emoji: "👍",
    });
    s.send({ _tag: "ClickedNewReply" }).emitted({ _tag: "PressedNewReply" });
    s.send({ _tag: "FoldedAway", key: "m3" }).emitted({ _tag: "Folded", key: "m3" });
  }));

test("a fold's press opens or closes it and puts the user back on the press", () =>
  story((s) => {
    s.send({ _tag: "ClickedFoldToggle", id: "s1" });
    assert.deepEqual(s.model, { expanded: ["s1"] });
    assert.deepEqual(
      s.pending.map(({ command }) => [command.name, command.args.id]),
      [["ThreadMessages.LandOnFoldToggle", "s1"]],
    );
    s.resolve(LandOnFoldToggle, Component.noop);
    s.send({ _tag: "ClickedFoldToggle", id: "s1" });
    assert.deepEqual(s.model, { expanded: [] });
    s.resolve(LandOnFoldToggle, Component.noop);
  }));

test("a fold the browser's find reaches, or the owner opens, stands open", () =>
  story((s) => {
    s.send({ _tag: "MatchedFold", id: "s1" });
    s.send({ _tag: "MatchedFold", id: "s1" });
    s.send({ _tag: "OpenedFolds", ids: ["s1", "s2"] });
    assert.deepEqual(s.model, { expanded: ["s1", "s2"] });
  }));
