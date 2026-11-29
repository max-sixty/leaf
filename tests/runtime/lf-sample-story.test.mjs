import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { SampleComponent } from "../../packages/default/widgets/lf-sample.js";

test("sample loading keeps Reset from starting a second operation", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(SampleComponent, {
      host: document.createElement("lf-sample"),
      template: "practice",
      label: "Practice",
      window: false,
    });

    story.send({ _tag: "Loading" });
    story.send({ _tag: "Reset" });
    story.expectNone();

    story.send({ _tag: "Presented", id: 1, failure: "Practice could not start" });
    story.resolve(story.pending[0].command, Component.noop);
    assert.equal(story.model.loading, false);
    assert.equal(story.model.failure, "Practice could not start");
    story.send({ _tag: "Reset" });
    const reset = story.pending[0].command;
    assert.equal(reset.name, "ResetSampleChild");
    story.resolve(reset, Component.noop);

    story.send({ _tag: "Loading" });
    assert.equal(story.model.failure, null);
    story.send({ _tag: "Presented", id: 2, failure: null });
    assert.equal(story.model.loading, false);
    const [{ command }] = story.pending;
    assert.equal(command.name, "PresentSampleStatus");
    story.resolve(command, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync));
