import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { TraceComparison } from "../../packages/playwright/widgets/lf-trace-compare.js";

test("a comparison pairs the explicit bookmark key and identifies the source that chose it", () =>
  Effect.gen(function* () {
    const members = [
      { id: "before", label: "Before" },
      { id: "after", label: "After" },
    ];
    const story = yield* Story.make(TraceComparison, {
      members,
      initialSelected: 0,
      exhibit: false,
    });

    assert.equal(story.model.selected, 0);
    const opening = story.pending[0].command;
    assert.equal(opening.name, "ShowComparedRecording");
    assert.deepEqual(opening.args, { selected: 0 });
    story.resolve(opening, Component.noop);
    for (const key of ["open", "closed"]) {
      story.send({ _tag: "ChoseMoment", index: 0, key });
      const pair = story.pending[0].command;
      assert.equal(pair.name, "PairComparedMoment");
      assert.deepEqual(pair.args, { source: 0, key });
      story.resolve(pair, Component.noop);
    }

    story.send({ _tag: "ChoseSource", index: 1 });
    const show = story.pending[0].command;
    assert.equal(show.name, "ShowComparedRecording");
    assert.deepEqual(show.args, { selected: 1, previous: 0 });
    story.resolve(show, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync));
