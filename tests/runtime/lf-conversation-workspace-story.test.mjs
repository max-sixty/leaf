/* The workspace's local selection and refused sends, with no page or thread renderer. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import { ShowHeld } from "/runtime/widget-services.js";
import { ThreadAction } from "/runtime/threads.js";
import {
  ConversationComposer,
  ConversationWorkspace,
  readerOutlets,
} from "../../examples/developer/feature-gallery.page/widgets/lf-conversation-workspace.js";

const props = () => ({
  threads: [],
  queues: { "on-user": [], "on-agent": [], done: [] },
  counts: "",
  holding: false,
});

const threads = [
  { key: "opening", turns: ["opening", "answer"] },
  { key: "another", turns: ["another"] },
];

test("Feed stays selected for a reveal of a message or reply", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(ConversationWorkspace, props());
    story.send({ _tag: "ClickedLayout", mode: "Feed" });
    story.send({ _tag: "RequestedThread", key: "another", part: "reply" });
    story.send({ _tag: "ShownThreads", threads });
    assert.deepEqual(
      readerOutlets(story.model.mode, story.model.shown, story.model.selected),
      [
        { part: "message", key: "opening", turn: "opening" },
        { part: "message", key: "opening", turn: "answer" },
        { part: "message", key: "another", turn: "another" },
        { part: "reply", key: "another", turn: null },
      ],
    );

    story.send({ _tag: "RequestedThread", key: "opening", part: "thread" });
    assert.deepEqual(
      readerOutlets(story.model.mode, story.model.shown, story.model.selected),
      [{ part: "thread", key: "opening", turn: null }],
    );
  }).pipe(Effect.scoped, Effect.runSync));

test("a refused conversation restores its text unless the user wrote a new draft", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(ConversationComposer, {});
    const send = () => {
      story.send({ _tag: "TypedConversation", text: "My comment" });
      story
        .send({ _tag: "SubmittedConversation", text: "My comment" })
        .expectExact(
          ShowHeld.make(),
          ThreadAction.make({ action: { kind: "start", text: "My comment" } }),
        )
        .resolve(ShowHeld, undefined);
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
    assert.equal(story.model.draft, "New draft");

    send();
    story
      .keepPending(ThreadAction)
      .send({ _tag: "TypedConversation", text: "New draft" });
    story.send({ _tag: "TypedConversation", text: "" });
    story.resolve(ThreadAction, "refused").expectNone();
    assert.equal(story.model.draft, "");

    send();
    story.resolve(ThreadAction, "admitted").expectNone();
    assert.equal(story.model.draft, "");
  }).pipe(Effect.scoped, Effect.runSync));
