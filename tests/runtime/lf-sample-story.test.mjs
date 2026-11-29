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

    story.send({ _tag: "Mounted", connect: () => {} });
    story.resolve(story.pending[0].command, Component.noop);
    story.send({ _tag: "Status", status: "loading" });
    story.send({ _tag: "Reset", reply: null });
    story.expectNone();

    story.send({ _tag: "Failed", error: new Error("Practice could not start") });
    assert.equal(story.model.status, "idle");
    assert.equal(story.model.failure, "Practice could not start");
    story.send({ _tag: "Reset", reply: null });
    const reset = story.pending[0].command;
    assert.equal(reset.name, "ResetSampleChild");
    story.resolve(reset, Component.noop);

    story.send({ _tag: "Status", status: "loading" });
    assert.equal(story.model.failure, null);
    story.send({ _tag: "Ready", block: true, finish: () => {} });
    assert.equal(story.model.status, "idle");
    const [{ command }] = story.pending;
    assert.equal(command.name, "PresentSampleStatus");
    story.resolve(command, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync));
