import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import { SampleComponent } from "../../packages/default/widgets/lf-sample.js";

test("sample Reset replaces the frame once and can retry after failure", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(SampleComponent, {
      host: document.createElement("lf-sample"),
      template: "practice",
      label: "Practice",
      window: false,
      threadTarget: null,
      restoreLocation: null,
    });

    story.send({ _tag: "StartedLoad" });
    story.send({ _tag: "ClickedReset" });
    assert.equal(story.model.frame, 0);
    story.expectNone();

    story.send({ _tag: "FailedLoad", failure: "Practice could not start" });
    assert.equal(story.model.loadState, "failed");
    assert.equal(story.model.failure, "Practice could not start");

    story.send({ _tag: "ClickedReset" });
    story.send({ _tag: "ClickedReset" });
    assert.equal(story.model.frame, 1);
    assert.equal(story.model.loadState, "loading");
    assert.equal(story.model.failure, null);

    story.send({ _tag: "SucceededLoad" });
    assert.equal(story.model.loadState, "ready");
    story.expectNone();
  }).pipe(Effect.scoped, Effect.runSync));
