/* The update of the view of a thread's messages as a story (`Story`, effect/ui/testing):
   what each press on a message asks of its owner, and how `ThreadMessages` opens and
   closes summary folds on presses, `beforematch`, and rewrites. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import {
  LandOnFoldToggle,
  ThreadMessages,
} from "/runtime/records/thread/transcript.js";

const commands = { read: { observeMessage: () => () => {} }, reaction: {} };
const propsOf = (rows = []) => ({
  drawing: { kind: "transcript", rows, awaited: null, surface: "margin" },
  commands,
});
const coveredMessage = (key, summary, editor = null) => ({
  kind: "message",
  row: { key, editor },
  place: { summary, id: `lf-msg-1-${key}`, foot: null },
});

/** @param {(s: any) => void} steps @param {any[]} [rows] */
const story = (steps, rows = []) =>
  Effect.gen(function* () {
    steps(yield* Story.make(ThreadMessages, propsOf(rows)));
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
  }));

test("clicking a fold toggle records the user's open/close choice and lands focus on the toggle", () =>
  story((s) => {
    assert.deepEqual(s.model, { folds: {} });
    s.send({ _tag: "ClickedFoldToggle", id: "s1", open: true });
    assert.deepEqual(s.model, { folds: { s1: true } });
    assert.deepEqual(
      s.pending.map(({ command }) => [command.name, command.args.id]),
      [["ThreadMessages.LandOnFoldToggle", "s1"]],
    );
    s.resolve(LandOnFoldToggle, Component.noop);

    s.send({ _tag: "ClickedFoldToggle", id: "s1", open: false });
    assert.deepEqual(s.model, { folds: { s1: false } });
    s.resolve(LandOnFoldToggle, Component.noop);
  }));

test("beforematch opens a fold even after the user closed it", () =>
  story((s) => {
    s.send({ _tag: "ClickedFoldToggle", id: "s1", open: false });
    s.resolve(LandOnFoldToggle, Component.noop);
    assert.deepEqual(s.model, { folds: { s1: false } });

    s.send({ _tag: "MatchedFold", id: "s1" });
    assert.deepEqual(s.model, { folds: { s1: true } });
  }));

test("opening a rewrite editor on a covered message opens its fold once and respects later close", () =>
  story(
    (s) => {
      assert.deepEqual(s.model, { folds: {} });
      s.props(propsOf([coveredMessage("m1", "s1", { node: {} })]));
      assert.deepEqual(s.model, { folds: { s1: true } });

      // Closing the fold while the same editor stays open is not overridden by later paints.
      s.send({ _tag: "ClickedFoldToggle", id: "s1", open: false });
      s.resolve(LandOnFoldToggle, Component.noop);
      s.props(propsOf([coveredMessage("m1", "s1", { node: {} })]));
      assert.deepEqual(s.model, { folds: { s1: false } });
    },
    [coveredMessage("m1", "s1", null)],
  ));

test("mounting with an already-open rewrite editor on a covered message opens its fold", () =>
  story(
    (s) => {
      assert.deepEqual(s.model, { folds: { s1: true } });
    },
    [coveredMessage("m1", "s1", { node: {} })],
  ));
