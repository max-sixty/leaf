import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { OpenThread, ThreadAction } from "/runtime/threads.js";
import { ThreadInbox } from "../../examples/developer/feature-gallery.page/widgets/lf-thread-inbox.js";

const SAMPLE_PROPS = {
  commentable: true,
  threads: [
    {
      key: "t1",
      title: "Cache change",
      resolved: false,
      turns: [
        {
          key: "m1",
          author: "user",
          label: "Me",
          text: "Ship before cut?",
          edited: false,
          contentVersion: "v1",
          reactions: [],
        },
        {
          key: "m2",
          author: "agent",
          label: "Claude",
          text: "Benchmarks are flat.",
          edited: false,
          contentVersion: "v1",
          reactions: [{ emoji: "👍", inForce: false }],
        },
      ],
    },
  ],
};

const runStory = (fn) =>
  Effect.gen(function* () {
    const steps = yield* Story.make(ThreadInbox, SAMPLE_PROPS);
    fn(steps);
  }).pipe(Effect.scoped, Effect.runSync);

test("ThreadInbox restores start and reply drafts on refusal unless the user typed since", () =>
  runStory((s) => {
    s.send({ _tag: "TypedStart", text: "First idea" }).expectNone();
    s.send({ _tag: "SubmittedStart" })
      .expectExact(ThreadAction.make({ action: { kind: "start", text: "First idea" } }))
      .resolve(ThreadAction, "refused")
      .expectNone();
    assert.equal(s.model.startDraft, "First idea");

    // If the user types a new draft while a send is in flight, refusal leaves the new draft alone.
    s.send({ _tag: "SubmittedStart" })
      .expectExact(ThreadAction.make({ action: { kind: "start", text: "First idea" } }))
      .keepPending(ThreadAction);
    s.send({ _tag: "TypedStart", text: "Newer idea" })
      .resolve(ThreadAction, "refused")
      .expectNone();
    assert.equal(s.model.startDraft, "Newer idea");

    // Reply restores on refusal and clears on admission.
    s.send({ _tag: "TypedReply", text: "Follow up" }).expectNone();
    s.send({ _tag: "SubmittedReply", thread: "t1" })
      .expectExact(
        ThreadAction.make({
          action: { kind: "reply", thread: "t1", text: "Follow up" },
        }),
      )
      .resolve(ThreadAction, "refused")
      .expectNone();
    assert.equal(s.model.replyDraft, "Follow up");
    s.send({ _tag: "SubmittedReply", thread: "t1" })
      .expectExact(
        ThreadAction.make({
          action: { kind: "reply", thread: "t1", text: "Follow up" },
        }),
      )
      .resolve(ThreadAction, "admitted")
      .expectNone();
    assert.equal(s.model.replyDraft, "");
  }));

test("ThreadInbox captures base content_version on edit and surfaces conflict on refusal", () =>
  runStory((s) => {
    s.send({
      _tag: "BeganEdit",
      thread: "t1",
      message: "m1",
      base: "v1",
      text: "Ship before cut?",
    }).expectNone();
    s.send({ _tag: "TypedEdit", text: "Ship today?" }).expectNone();
    s.send({ _tag: "SavedEdit" })
      .expectExact(
        ThreadAction.make({
          action: {
            kind: "edit",
            thread: "t1",
            message: "m1",
            text: "Ship today?",
            base: "v1",
          },
        }),
      )
      .resolve(ThreadAction, "refused")
      .expectNone();
    assert.equal(s.model.editing, null);
    assert.deepEqual(s.model.conflict, {
      thread: "t1",
      message: "m1",
      draft: "Ship today?",
    });

    // Re-opening edit resumes the kept draft against the fresh base version.
    s.send({
      _tag: "BeganEdit",
      thread: "t1",
      message: "m1",
      base: "v2",
      text: "Server words",
    }).expectNone();
    assert.equal(s.model.editing?.text, "Ship today?");
    assert.equal(s.model.editing?.base, "v2");
    assert.equal(s.model.conflict, null);

    s.send({ _tag: "SavedEdit" })
      .expectExact(
        ThreadAction.make({
          action: {
            kind: "edit",
            thread: "t1",
            message: "m1",
            text: "Ship today?",
            base: "v2",
          },
        }),
      )
      .resolve(ThreadAction, "admitted")
      .expectNone();
    assert.equal(s.model.editing, null);
    assert.equal(s.model.conflict, null);
  }));

test("ThreadInbox issues desired-state resolve, react, and message-targeted OpenThread", () =>
  runStory((s) => {
    s.send({ _tag: "ToggledResolve", thread: "t1", resolved: true })
      .expectExact(
        ThreadAction.make({
          action: { kind: "resolve", thread: "t1", resolved: true },
        }),
      )
      .resolve(ThreadAction, "admitted");
    s.send({
      _tag: "ToggledReaction",
      thread: "t1",
      message: "m2",
      emoji: "👍",
      on: true,
    })
      .expectExact(
        ThreadAction.make({
          action: {
            kind: "react",
            thread: "t1",
            message: "m2",
            emoji: "👍",
            on: true,
          },
        }),
      )
      .resolve(ThreadAction, "admitted");
    s.send({ _tag: "OpenedThread", thread: "t1", message: "m2" })
      .expectExact(OpenThread.make({ thread: "t1", message: "m2" }))
      .resolve(OpenThread, Component.noop);
  }));
