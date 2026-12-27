import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { OpenThread, ThreadAction } from "/runtime/threads.js";
import {
  ReplyBox,
  StartBox,
  ThreadInbox,
  TurnRow,
} from "../../examples/developer/feature-gallery.page/widgets/lf-thread-inbox.js";
import { settleHtmlCommands } from "./story-commands.mjs";

const SAMPLE_TURN = {
  key: "m1",
  author: "user",
  label: "You",
  text: "See guide — bold note",
  rawText: "See **[guide](https://example.com)**\n\nSecond paragraph.",
  edited: false,
  contentVersion: "v1",
  reactions: [{ emoji: "👍", inForce: false }],
};

const SAMPLE_PROPS = {
  commentable: true,
  threads: [
    {
      key: "t1",
      title: "Cache change",
      resolved: false,
      turns: [SAMPLE_TURN],
    },
    {
      key: "t2",
      title: "Rollout plan",
      resolved: false,
      turns: [],
    },
  ],
};

const NO_EDIT = { editing: null, conflict: null };

// Acknowledge the edit a TurnRow just handed to the inbox, which is its model.
const handedEdit = (s) => s.emitted({ _tag: "Kept", edit: s.model });

const runStory = (component, props, fn) =>
  Effect.gen(function* () {
    const steps = yield* Story.make(component, props);
    fn(steps);
  }).pipe(Effect.scoped, Effect.runSync);

test("StartBox gives a refused send back ahead of words typed since", () =>
  runStory(StartBox, { commentable: true }, (s) => {
    s.send({ _tag: "Typed", text: "First idea" }).expectNone();
    s.send({ _tag: "Submitted" })
      .emitted({ _tag: "Acted" })
      .expectExact(ThreadAction.make({ action: { kind: "start", text: "First idea" } }))
      .resolve(ThreadAction, "refused")
      .emitted({ _tag: "Acted" })
      .expectNone();
    assert.equal(s.model.draft, "First idea");

    s.send({ _tag: "Submitted" })
      .emitted({ _tag: "Acted" })
      .expectExact(ThreadAction.make({ action: { kind: "start", text: "First idea" } }))
      .keepPending(ThreadAction);
    s.send({ _tag: "Typed", text: "Newer idea" })
      .resolve(ThreadAction, "refused")
      .emitted({ _tag: "Acted" })
      .expectNone();
    assert.equal(s.model.draft, "First idea Newer idea");

    // Words typed and cleared since the send leave the refused words to come back.
    s.send({ _tag: "Typed", text: "Third idea" }).expectNone();
    s.send({ _tag: "Submitted" }).emitted({ _tag: "Acted" }).keepPending(ThreadAction);
    s.send({ _tag: "Typed", text: "draft" });
    s.send({ _tag: "Typed", text: "" })
      .resolve(ThreadAction, "unrecorded")
      .emitted({ _tag: "Acted" })
      .expectNone();
    assert.equal(s.model.draft, "Third idea");
  }));

test("ReplyBox keys drafts by thread so a refused reply in A never leaks into B", () =>
  runStory(ReplyBox, { thread: "t1", commentable: true }, (s) => {
    s.send({ _tag: "Typed", thread: "t1", text: "Reply for A" }).expectNone();
    s.send({ _tag: "Submitted", thread: "t1" })
      .emitted({ _tag: "Acted" })
      .expectExact(
        ThreadAction.make({
          action: { kind: "reply", thread: "t1", text: "Reply for A" },
        }),
      )
      .keepPending(ThreadAction);

    // Switch to B and type there while A's send is in flight, then refuse A.
    s.props({ thread: "t2", commentable: true });
    s.send({ _tag: "Typed", thread: "t2", text: "Reply for B" })
      .resolve(ThreadAction, "refused")
      .emitted({ _tag: "Acted" })
      .expectNone();
    assert.equal(s.model.drafts.t1, "Reply for A");
    assert.equal(s.model.drafts.t2, "Reply for B");

    // Submitting in B sends only B's words.
    s.send({ _tag: "Submitted", thread: "t2" })
      .emitted({ _tag: "Acted" })
      .expectExact(
        ThreadAction.make({
          action: { kind: "reply", thread: "t2", text: "Reply for B" },
        }),
      )
      .resolve(ThreadAction, "admitted")
      .emitted({ _tag: "Acted" })
      .expectNone();
    assert.equal(s.model.drafts.t2, "");
    assert.equal(s.model.drafts.t1, "Reply for A");

    // A reply refused after the user began another in its thread comes back ahead.
    s.props({ thread: "t1", commentable: true });
    s.send({ _tag: "Submitted", thread: "t1" })
      .emitted({ _tag: "Acted" })
      .keepPending(ThreadAction);
    s.send({ _tag: "Typed", thread: "t1", text: "And another" })
      .resolve(ThreadAction, "refused")
      .emitted({ _tag: "Acted" })
      .expectNone();
    assert.equal(s.model.drafts.t1, "Reply for A And another");
  }));

test("TurnRow seeds raw Markdown, skips unchanged saves, moves focus, and retains conflict drafts", () =>
  runStory(
    TurnRow,
    { thread: "t1", turn: SAMPLE_TURN, commentable: true, kept: NO_EDIT },
    (s) => {
      handedEdit(s.send({ _tag: "BeganEdit" }));
      assert.equal(s.model.editing?.text, SAMPLE_TURN.rawText);
      assert.equal(s.model.editing?.base, "v1");
      assert.deepEqual(settleHtmlCommands(s), [
        ["HtmlCommand.focus", "TurnRow.editField"],
      ]);

      // Immediate Save without edits closes cleanly and sends no ThreadAction.
      handedEdit(s.send({ _tag: "SavedEdit" }));
      assert.equal(s.model.editing, null);
      assert.equal(s.model.conflict, null);
      assert.deepEqual(settleHtmlCommands(s), [
        ["HtmlCommand.focus", "TurnRow.editButton"],
      ]);

      // A changed edit sends base and retains draft on refusal.
      handedEdit(s.send({ _tag: "BeganEdit" }));
      settleHtmlCommands(s);
      s.send({ _tag: "TypedEdit", text: "Updated **markdown**" }).expectNone();
      s.send({ _tag: "SavedEdit" }).emitted(
        { _tag: "Kept", edit: NO_EDIT },
        { _tag: "Acted" },
      );
      assert.deepEqual(settleHtmlCommands(s), [
        ["HtmlCommand.focus", "TurnRow.editButton"],
      ]);
      s.expectExact(
        ThreadAction.make({
          action: {
            kind: "edit",
            thread: "t1",
            message: "m1",
            text: "Updated **markdown**",
            base: "v1",
          },
        }),
      )
        .resolve(ThreadAction, "refused")
        .emitted({ _tag: "Kept", edit: s.model }, { _tag: "Acted" })
        .expectNone();
      assert.deepEqual(s.model.conflict, {
        base: "v1",
        draft: "Updated **markdown**",
        reason: "refused",
      });

      // Re-opening edit resumes the kept draft against the new base.
      s.props({
        thread: "t1",
        turn: { ...SAMPLE_TURN, contentVersion: "v2" },
        commentable: true,
        kept: NO_EDIT,
      });
      handedEdit(s.send({ _tag: "BeganEdit" }));
      settleHtmlCommands(s);
      assert.equal(s.model.editing?.text, "Updated **markdown**");
      assert.equal(s.model.editing?.base, "v2");
      assert.equal(s.model.conflict, null);

      // Desired-state reaction and message-targeted Jump.
      s.send({ _tag: "ToggledReaction", emoji: "👍", on: true })
        .emitted({ _tag: "Acted" })
        .expectExact(
          ThreadAction.make({
            action: {
              kind: "react",
              thread: "t1",
              message: "m1",
              emoji: "👍",
              on: true,
            },
          }),
        )
        .resolve(ThreadAction, "admitted")
        .emitted({ _tag: "Acted" })
        .expectNone();
      s.send({ _tag: "Jumped" })
        .expectExact(OpenThread.make({ thread: "t1", message: "m1" }))
        .resolve(OpenThread, Component.noop);
    },
  ));

test("ThreadInbox treats reselecting the active thread as a no-op and issues resolve/open", () =>
  runStory(ThreadInbox, SAMPLE_PROPS, (s) => {
    // Selecting the implicitly active first thread is a no-op.
    s.send({ _tag: "SelectedThread", key: "t1" }).expectNone();
    assert.equal(s.model.selected, null);
    s.send({ _tag: "SelectedThread", key: "t2" }).expectNone();
    assert.equal(s.model.selected, "t2");

    s.send({ _tag: "ToggledResolve", thread: "t1", resolved: true }).expectExact(
      ThreadAction.make({
        action: { kind: "resolve", thread: "t1", resolved: true },
      }),
    );
    assert.equal(s.model.release, 1);
    s.resolve(ThreadAction, "admitted").expectNone();
    assert.equal(s.model.release, 2);
    s.send({ _tag: "OpenedThread", thread: "t1" })
      .expectExact(OpenThread.make({ thread: "t1", part: "thread" }))
      .resolve(OpenThread, Component.noop);
  }));

test("TurnRow hands its edit to the inbox and resumes it when drawn again", () => {
  const props = { thread: "t1", turn: SAMPLE_TURN, commentable: true, kept: NO_EDIT };
  let kept = NO_EDIT;
  runStory(TurnRow, props, (s) => {
    handedEdit(s.send({ _tag: "BeganEdit" }));
    settleHtmlCommands(s);
    // Typing stays in the row; leaving the field hands the words to the inbox.
    s.send({ _tag: "TypedEdit", text: "Half typed" }).expectNone();
    s.send({ _tag: "LeftEdit" }).emitted({
      _tag: "Kept",
      edit: {
        editing: { base: "v1", original: SAMPLE_TURN.rawText, text: "Half typed" },
        conflict: null,
      },
    });
    kept = s.model;
  });
  assert.equal(kept.editing?.text, "Half typed");
  // A row drawn again, as after picking another thread and coming back, resumes it.
  runStory(TurnRow, { ...props, kept }, (s) => {
    assert.equal(s.model.editing?.text, "Half typed");
  });
});

test("ThreadInbox keeps a turn's edit by thread and turn, and forgets one closed", () =>
  runStory(ThreadInbox, SAMPLE_PROPS, (s) => {
    const edit = {
      editing: { base: "v1", original: "x", text: "Half typed" },
      conflict: null,
    };
    s.send({ _tag: "KeptEdit", key: "t1:m1", edit }).expectNone();
    s.send({ _tag: "SelectedThread", key: "t2" }).expectNone();
    assert.deepEqual(s.model.edits, { "t1:m1": edit });
    s.send({ _tag: "KeptEdit", key: "t1:m1", edit: NO_EDIT }).expectNone();
    assert.deepEqual(s.model.edits, {});
  }));
