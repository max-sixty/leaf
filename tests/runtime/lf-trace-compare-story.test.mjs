import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { TraceComparison } from "../../packages/playwright/widgets/lf-trace-compare.js";

test("a comparison asks its recordings for a picked result and a carried image view", () =>
  Effect.gen(function* () {
    const recording = (id, label) => ({
      tag: "lf-trace",
      key: id,
      attrs: { id, label },
      children: [],
    });
    const story = yield* Story.make(TraceComparison, {
      id: "comparison",
      children: [recording("before", "Before"), recording("after", "After")],
      activeView: "before",
      exhibit: false,
    });

    // The comparison holds the recording it shows by its id.
    assert.equal(story.model.selected, "before");
    // The comparison tells Leaf's view store the view it opens on.
    const opened = story.pending[0].command;
    assert.equal(opened.name, "ShowComparedRecording");
    assert.deepEqual(opened.args, { selected: 0 });
    story.resolve(opened, Component.noop);
    story.expectNone();

    // A result a recording picks is what the comparison asks of the others.
    story.send({ _tag: "PickedResult", key: "open" }).expectNone();
    assert.deepEqual(story.model.asked, { key: "open" });

    // A switch of source asks the recording switched to for the view left on the one
    // switched from, which replaces the pick, so picking it again is a change.
    story.send({ _tag: "ChoseSource", index: 1 });
    assert.equal(story.model.selected, "after");
    assert.deepEqual(story.model.asked, { from: "before" });
    const show = story.pending[0].command;
    assert.equal(show.name, "ShowComparedRecording");
    assert.deepEqual(show.args, { selected: 1 });
    story.resolve(show, Component.noop).expectNone();
  }).pipe(Effect.scoped, Effect.runSync));
