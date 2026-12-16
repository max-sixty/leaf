import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { SampleComponent, TellLoad } from "../../packages/default/widgets/lf-sample.js";

test("sample Reset replaces the frame once and can retry after failure", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(SampleComponent, {
      attrs: { label: "Practice" },
      children: [
        {
          tag: "template",
          key: "practice",
          attrs: { id: "practice", "data-sample": "" },
          markup: "<p>Practice</p>",
          children: [],
        },
      ],
    });

    story.send({ _tag: "StartedLoad" });
    story.send({ _tag: "ClickedReset" });
    assert.equal(story.model.frame, 0);
    story.expectNone();

    story
      .send({ _tag: "FailedLoad", failure: "Practice could not start" })
      .expectExact(TellLoad.make({ failure: "Practice could not start" }))
      .resolve(TellLoad, Component.noop);
    assert.equal(story.model.loadState, "failed");
    assert.equal(story.model.failure, "Practice could not start");

    story.send({ _tag: "ClickedReset" });
    story.send({ _tag: "ClickedReset" });
    assert.equal(story.model.frame, 1);
    assert.equal(story.model.loadState, "loading");
    assert.equal(story.model.failure, null);

    story
      .send({ _tag: "SucceededLoad" })
      .expectExact(TellLoad.make({ failure: null }))
      .resolve(TellLoad, Component.noop);
    assert.equal(story.model.loadState, "ready");
    story.expectNone();

    story.send({ _tag: "RequestedThread", target: "panel:q1" });
    assert.equal(story.model.commandTarget, "panel:q1");
    assert.equal(story.model.threadTargetSeq, 1);
    story.send({ _tag: "RequestedThread", target: "panel:q1" });
    assert.equal(story.model.threadTargetSeq, 2);
    story.send({ _tag: "RequestedThread", target: null });
    assert.equal(story.model.commandTarget, null);
    assert.equal(story.model.threadTargetSeq, 3);
  }).pipe(Effect.scoped, Effect.runSync));
