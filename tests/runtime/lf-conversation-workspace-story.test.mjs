/* The workspace's local selection and refused sends, with no page or thread renderer. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import { ThreadAction } from "/runtime/threads.js";
import {
  ConversationBox,
  ConversationWorkspace,
  readerOutlets,
} from "../../examples/developer/feature-gallery.page/widgets/lf-conversation-workspace.js";

const props = () => ({
  threads: [],
  lists: { questions: [], tasks: [], done: [] },
  counts: "",
});

const threads = [
  { key: "opening", turns: ["opening", "answer"] },
  { key: "another", turns: ["another"] },
];

test("Feed stays selected for a reveal of a message or reply", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(ConversationWorkspace, props());
    story.send({ _tag: "ClickedLayout", mode: "Feed" });
    story.send({ _tag: "RequestedThread", token: 1, key: "another", part: "reply" });
    story.send({ _tag: "ShownThreads", token: 2, threads });
    assert.equal(story.model.mode, "Feed");
    story.send({ _tag: "RequestedThread", token: 3, key: "opening", part: "message" });
    assert.equal(story.model.mode, "Feed");
    assert.deepEqual(
      readerOutlets(story.model.mode, story.model.shown, story.model.selected),
      [
        { part: "message", key: "opening", turn: "opening" },
        { part: "message", key: "opening", turn: "answer" },
        { part: "message", key: "another", turn: "another" },
        { part: "reply", key: "opening", turn: null },
      ],
    );

    story.send({ _tag: "RequestedThread", token: 4, key: "opening", part: "thread" });
    assert.equal(story.model.mode, "Conversation");
    assert.deepEqual(
      readerOutlets(story.model.mode, story.model.shown, story.model.selected),
      [{ part: "thread", key: "opening", turn: null }],
    );
  }).pipe(Effect.scoped, Effect.runSync));

test("a refused conversation comes back ahead of any draft written since", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(ConversationBox, {});
    const send = () => {
      story.send({ _tag: "TypedConversation", text: "My comment" });
      story
        .send({ _tag: "SubmittedConversation", text: "My comment" })
        .emitted({ _tag: "Submitted" })
        .expectExact(
          ThreadAction.make({ action: { kind: "start", text: "My comment" } }),
        );
      assert.equal(story.model.draft, "");
    };
    send();
    story.resolve(ThreadAction, "refused").expectNone();
    assert.equal(story.model.draft, "My comment");

    send();
    story
      .keepPending(ThreadAction)
      .send({ _tag: "TypedConversation", text: "New draft" });
    story.resolve(ThreadAction, "refused").expectNone();
    assert.equal(story.model.draft, "My comment New draft");

    send();
    story
      .keepPending(ThreadAction)
      .send({ _tag: "TypedConversation", text: "New draft" });
    story.send({ _tag: "TypedConversation", text: "" });
    story.resolve(ThreadAction, "refused").expectNone();
    assert.equal(story.model.draft, "My comment");

    send();
    story.resolve(ThreadAction, "admitted").expectNone();
    assert.equal(story.model.draft, "");
  }).pipe(Effect.scoped, Effect.runSync));

test("switching Conversation, Feed, and Shelf keeps the selected thread and advances layout release", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(ConversationWorkspace, props());
    story.send({ _tag: "ShownThreads", token: 1, threads });
    assert.equal(story.model.selected, "opening");
    assert.deepEqual(
      readerOutlets(story.model.mode, story.model.shown, story.model.selected),
      [{ part: "thread", key: "opening", turn: null }],
    );

    story.send({ _tag: "RequestedThread", token: 2, key: "another", part: "thread" });
    assert.equal(story.model.selected, "another");

    story.send({ _tag: "ClickedLayout", mode: "Feed" });
    assert.equal(story.model.mode, "Feed");
    assert.equal(story.model.layout, 1);
    assert.deepEqual(
      readerOutlets(story.model.mode, story.model.shown, story.model.selected),
      [
        { part: "message", key: "opening", turn: "opening" },
        { part: "message", key: "opening", turn: "answer" },
        { part: "message", key: "another", turn: "another" },
        { part: "reply", key: "another", turn: null },
      ],
    );

    story.send({ _tag: "ClickedLayout", mode: "Shelf" });
    assert.equal(story.model.mode, "Shelf");
    assert.equal(story.model.layout, 2);
    assert.equal(story.model.selected, "another");
    assert.deepEqual(
      readerOutlets(story.model.mode, story.model.shown, story.model.selected),
      [
        { part: "thread", key: "opening", turn: null },
        { part: "thread", key: "another", turn: null },
      ],
    );

    // Clicking the already-selected layout still advances `layout` to release held news.
    story.send({ _tag: "ClickedLayout", mode: "Shelf" });
    assert.equal(story.model.layout, 3);
  }).pipe(Effect.scoped, Effect.runSync));
