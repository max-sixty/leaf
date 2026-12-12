/* The update of `ThreadMessages` and `ThreadMessage` as stories (`Story`,
   effect/ui/testing): summary fold toggles, `beforematch`, covered-rewrite fold
   openings, and per-message rewrite/reaction/to-do commands. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import {
  ALONE,
  CloseAndLandRewrite,
  LandOnFoldToggle,
  OpenRewrite,
  ThreadMessage,
  ThreadMessages,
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
const propsOf = () => ({
  messages: [],
  summaries: [],
  keptOpen: [],
  working: null,
  surface: "margin",
  arrived: false,
  awaited: null,
  region: null,
  keys: null,
  commands,
});

/** @param {(s: any) => void} steps */
const transcriptStory = (steps) =>
  Effect.gen(function* () {
    steps(yield* Story.make(ThreadMessages, propsOf()));
  }).pipe(Effect.scoped, Effect.runSync);

test("clicking a fold toggle records the user's open/close choice and lands focus on the toggle", () =>
  transcriptStory((s) => {
    assert.deepEqual(s.model.folds, {});
    s.send({ _tag: "ClickedFoldToggle", id: "s1", open: true });
    assert.deepEqual(s.model.folds, { s1: true });
    assert.deepEqual(
      s.pending.map(({ command }) => [command.name, command.args.id]),
      [["ThreadMessages.LandOnFoldToggle", "s1"]],
    );
    s.resolve(LandOnFoldToggle, Component.noop);

    s.send({ _tag: "ClickedFoldToggle", id: "s1", open: false });
    assert.deepEqual(s.model.folds, { s1: false });
    s.resolve(LandOnFoldToggle, Component.noop);
  }));

test("beforematch and covered-rewrite openings expand a fold even after the user closed it", () =>
  transcriptStory((s) => {
    s.send({ _tag: "ClickedFoldToggle", id: "s1", open: false });
    s.resolve(LandOnFoldToggle, Component.noop);
    assert.deepEqual(s.model.folds, { s1: false });

    s.send({ _tag: "MatchedFold", id: "s1" });
    assert.deepEqual(s.model.folds, { s1: true });

    s.send({ _tag: "ClickedFoldToggle", id: "s1", open: false });
    s.resolve(LandOnFoldToggle, Component.noop);
    s.send({ _tag: "OpenedCoveredRewrite", summary: "s1" });
    assert.deepEqual(s.model.folds, { s1: true });

    s.send({ _tag: "ClickedNewReply" }).emitted({ _tag: "PressedNewReply" });
  }));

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
      standalone: true,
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
