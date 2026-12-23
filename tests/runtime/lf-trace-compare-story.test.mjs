import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { TraceComparison } from "../../packages/playwright/widgets/lf-trace-compare.js";

test("a comparison shows the recording chosen, and counts each moment chosen in one", () =>
  Effect.gen(function* () {
    const recording = (id, label) => ({
      tag: "lf-trace",
      key: id,
      attrs: { id, label },
      children: [],
      view: true,
    });
    const story = yield* Story.make(TraceComparison, {
      id: "comparison",
      children: [recording("before", "Before"), recording("after", "After")],
      activeView: "after",
      exhibit: false,
    });
    /** The recording shown, and what the page's view store is told of it. */
    const shows = () => {
      const { name, args } = story.pending[0].command;
      assert.equal(name, "ShowComparedRecording");
      story.resolve(story.pending[0].command, Component.noop);
      story.expectNone();
      return [story.model.selected, args];
    };
    assert.deepEqual(shows(), ["after", { index: 1, revealed: false }]);
    story.send({ _tag: "ChoseSource", id: "before" });
    assert.deepEqual(shows(), ["before", { index: 0, revealed: false }]);
    // One Leaf showed to reach something in it is shown already.
    story.send({ _tag: "RevealedView", index: 1 });
    assert.deepEqual(shows(), ["after", { index: 1, revealed: true }]);
    for (const [seq, key] of [
      [1, "open"],
      [2, "open"],
    ]) {
      story.send({ _tag: "ChoseMoment", id: "after", key }).expectNone();
      assert.deepEqual(story.model.paired, { sourceId: "after", key, seq });
    }
    // A revision that drops the recording shown shows its neighbour.
    story.props((given) => ({ ...given, children: [recording("before", "Before")] }));
    assert.deepEqual(shows(), ["before", { index: 0, revealed: false }]);
  }).pipe(Effect.scoped, Effect.runSync));
