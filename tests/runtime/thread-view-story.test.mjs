/* The update of a thread's view as a story (`Story`, effect/ui/testing):
   what each press asks of the owner, and what the view keeps of the quote, with no
   thread or page behind them. What the owner does with each event, and the drawing
   itself, are the browser suite's (tests/e2e/browser/threads/). */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import { ThreadCardView } from "/runtime/records/thread/thread-view.js";

const props = {
  line: null,
  scrolls: true,
  quote: null,
  quoteShown: false,
  quoteTrail: false,
  quoteId: "q1",
  transcript: {
    messages: [],
    summaries: [],
    keptOpen: [],
    working: null,
    surface: "margin",
    arrived: false,
    awaited: null,
    region: null,
    keys: null,
  },
  news: null,
  resolution: null,
  unread: null,
  reply: null,
  keys: { scope: "thread.story", of: "t1", replies: false },
  gap: () => {},
};

/** @param {any} component @param {any} given @param {(s: any) => void} steps */
const story = (component, given, steps) =>
  Effect.gen(function* () {
    steps(yield* Story.make(component, given));
  }).pipe(Effect.scoped, Effect.runSync);

test("New reply on the transcript reaches the thread card's owner", () =>
  story(ThreadCardView, props, (s) => {
    s.send({ _tag: "PressedNewReply" }).emitted({ _tag: "PressedNewReply" });
  }));

test("Next unread on the head line asks the owner for the first unread reply", () =>
  story(ThreadCardView, props, (s) => {
    s.send({ _tag: "ClickedNextUnread" }).emitted({
      _tag: "RequestedFirstUnread",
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

test("Story.explore: ThreadCardView quote state and resolution command/key invariants", () => {
  for (const resolution of [
    null,
    { reopen: false, label: "Resolve" },
    { reopen: true, label: "Reopen" },
  ]) {
    const explored = Story.explore(
      ThreadCardView,
      { ...props, resolution },
      {
        messages: [
          { _tag: "ClickedQuoteLabel" },
          { _tag: "MeasuredQuote", cut: true },
          { _tag: "MeasuredQuote", cut: false },
          { _tag: "PressedResolution" },
          { _tag: "PressedKey", command: "thread.resolution.resolve" },
          { _tag: "PressedKey", command: "thread.resolution.reopen" },
          { _tag: "PressedKey", command: "thread.resolution.already-resolved" },
          { _tag: "PressedKey", command: "thread.primary" },
          { _tag: "PressedKey", command: "thread.move" },
          { _tag: "PressedKey", command: "thread.news" },
        ],
        transition: ({ before, message, after }) => {
          if (message._tag === "ClickedQuoteLabel") {
            assert.equal(after.quoteOpen, !before.quoteOpen);
            assert.equal(after.quoteCut, before.quoteCut);
          }
          if (message._tag === "MeasuredQuote") {
            assert.equal(after.quoteCut, message.cut);
            assert.equal(after.quoteOpen, before.quoteOpen);
          }
        },
        invariant: ({ emitted }) => {
          for (const ev of emitted) {
            if (ev._tag !== "RequestedResolution") continue;
            assert.ok(
              resolution !== null,
              "no RequestedResolution when resolution is absent",
            );
            assert.equal(
              ev.reopen,
              resolution.reopen,
              "RequestedResolution always matches drawn resolution state",
            );
          }
        },
        depth: 3,
      },
    );
    assert.equal(explored.closed, true);
  }
});
