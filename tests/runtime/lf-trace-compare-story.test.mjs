import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { TraceComparison } from "../../packages/playwright/widgets/lf-trace-compare.js";

test("a comparison pairs the explicit bookmark key and transfers inspection across source switches", () =>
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

    story.send({ _tag: "ChoseMoment", id: "before", key: "open" }).expectNone();
    assert.deepEqual(story.model.paired, {
      sourceId: "before",
      key: "open",
      seq: 1,
    });

    story.send({ _tag: "ChoseMoment", id: "before", key: "closed" }).expectNone();
    assert.deepEqual(story.model.paired, {
      sourceId: "before",
      key: "closed",
      seq: 2,
    });

    const view = { width: 2, x: 0.1, y: 0.2 };
    story
      .send({
        _tag: "CollectedTraces",
        reports: [{ id: "before", inspectionView: view }],
      })
      .expectNone();

    story.send({ _tag: "ChoseSource", index: 1 });
    assert.equal(story.model.selected, "after");
    assert.deepEqual(story.model.inspection, {
      targetId: "after",
      view,
      seq: 1,
    });
    const show = story.pending[0].command;
    assert.equal(show.name, "ShowComparedRecording");
    // It names the recording the comparison moved off, for Leaf's half of the switch.
    assert.deepEqual(show.args, { selected: 1, from: 0 });
    story.resolve(show, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync));
