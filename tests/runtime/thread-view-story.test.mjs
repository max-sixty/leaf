/* The update of a thread's view and of Next unread as stories (`Story`, @effect/ui/testing):
   what each press asks of the owner, and what the view keeps of the quote, with no
   thread or page behind them. What the owner does with each event, and the drawing
   itself, are the browser suite's (tests/browser/threads/). */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import { NextUnread, ThreadCardView } from "/runtime/records/thread/thread-view.js";

const props = {
  line: null,
  lined: false,
  scrolls: true,
  quote: null,
  quoteShown: false,
  quoteTrail: false,
  quoteId: "q1",
  transcript: {
    drawing: { kind: "transcript", rows: [], awaited: null, surface: "margin" },
    commands: { read: { observeMessage: () => () => {} }, reaction: {} },
  },
  news: null,
  newsHeader: null,
  settlement: null,
  reply: null,
  gap: () => {},
};

/** @param {any} component @param {any} given @param {(s: any) => void} steps */
const story = (component, given, steps) =>
  Effect.gen(function* () {
    steps(yield* Story.make(component, given));
  }).pipe(Effect.scoped, Effect.runSync);

test("a press in a thread's messages asks the view's owner for what the press means", () =>
  story(ThreadCardView, props, (s) => {
    s.send({ _tag: "RequestedEditTranscript", key: "m1" }).emitted({
      _tag: "RequestedEdit",
      key: "m1",
    });
    s.send({ _tag: "PickedReactionTranscript", key: "m2", emoji: "👍" }).emitted({
      _tag: "PickedReaction",
      key: "m2",
      emoji: "👍",
    });
    s.send({ _tag: "ToggledFoldTranscript", id: "s1", open: true }).emitted({
      _tag: "ToggledFold",
      id: "s1",
      open: true,
    });
  }));

test("a jump asks the owner to go to the messages' start or end", () =>
  story(ThreadCardView, props, (s) => {
    s.send({ _tag: "ClickedJump", to: "end" }).emitted({
      _tag: "RequestedJump",
      to: "end",
    });
  }));

test("the quote's label opens and folds the quote, and its measure says whether lines cut it", () =>
  story(ThreadCardView, props, (s) => {
    assert.deepEqual(s.model, { quoteOpen: false, quoteCut: false });
    s.send({ _tag: "MeasuredQuote", cut: true });
    s.send({ _tag: "ClickedQuoteLabel" });
    assert.deepEqual(s.model, { quoteOpen: true, quoteCut: true });
    s.send({ _tag: "ClickedQuoteLabel" });
    s.send({ _tag: "MeasuredQuote", cut: false });
    assert.deepEqual(s.model, { quoteOpen: false, quoteCut: false });
  }));

test("Next unread asks its owner for the thread's first unread reply", () =>
  story(NextUnread, { left: true }, (s) => {
    s.send({ _tag: "ClickedNextUnread" }).emitted({ _tag: "RequestedFirstUnread" });
  }));
