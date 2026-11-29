import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { TraceComparison } from "../../packages/playwright/widgets/lf-trace-compare.js";

test("a comparison pairs the explicit bookmark key and identifies the source that chose it", () =>
  Effect.gen(function* () {
    const host = document.createElement("lf-trace-compare");
    const before = document.createElement("lf-trace");
    const after = document.createElement("lf-trace");
    const members = [
      { id: "before", view: before, recording: before, label: "Before" },
      { id: "after", view: after, recording: after, label: "After" },
    ];
    const story = yield* Story.make(TraceComparison, {
      host,
      members,
      chooserName: "comparison-recording",
      initialSelected: 0,
      exhibit: false,
    });

    assert.equal(story.model.selected, 0);
    const opening = story.pending[0].command;
    assert.equal(opening.name, "ShowComparedRecording");
    assert.deepEqual(opening.args, { host, members, selected: members[0] });
    story.resolve(opening, Component.noop);
    for (const key of ["open", "closed"]) {
      story.send({ _tag: "ChoseMoment", recording: before, key });
      const pair = story.pending[0].command;
      assert.equal(pair.name, "PairComparedMoment");
      assert.deepEqual(pair.args, { members, source: before, key });
      story.resolve(pair, Component.noop);
    }

    story.send({ _tag: "ChoseSource", index: 1 });
    const show = story.pending[0].command;
    assert.equal(show.name, "ShowComparedRecording");
    assert.equal(show.args.selected.recording, after);
    assert.equal(show.args.previous, before);
    story.resolve(show, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync));
