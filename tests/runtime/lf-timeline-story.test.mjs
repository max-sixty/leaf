/* The timeline's update as a story (`Story`, effect/ui/testing): where a press puts
   the step, and what it asks of Leaf, with no page, element or Leaf behind it. The
   drawing is lf-timeline.test.mjs's and the browser suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { Announce, Kept } from "/runtime/effect-widget.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import {
  Timeline,
  TimelineMessage,
  timeOf,
} from "../../packages/timeline/widgets/lf-timeline.js";

const template = document.createElement("template");
template.innerHTML =
  '<lf-lane label="Job A"><lf-event id="a-read" at="0" label="Reads"></lf-event>' +
  '<lf-event id="a-write" at="4200" label="Writes"></lf-event></lf-lane>' +
  '<lf-lane label="Job B"><lf-event id="b-read" at="1000" label="Reads"></lf-event>' +
  '<lf-event id="b-write" at="4200" label="Writes too"></lf-event></lf-lane>';
const props = {
  id: "race",
  attrs: { "aria-label": "The race" },
  children: walkSource(template.content, {
    declarations: { "lf-lane": undefined, "lf-event": undefined },
  }),
};

/** @param {number} time */
const keepTime = (time) =>
  Kept.set({ id: "race", name: "time", scope: undefined }, time);

/** @param {(s: any) => void} story @param {object} [given] */
const tell = (story, given = props) =>
  Effect.gen(function* () {
    story(yield* Story.make(Timeline, given));
  }).pipe(Effect.scoped, Effect.runSync);

// The tab keeps the time `timeOf` gives via `Kept.set`.
test("Next keeps the step it reached for the tab, says it aloud, and follows step-list focus", () => {
  tell((s) => {
    const keepSecond = keepTime(1000);
    const first = s.send(TimelineMessage.PressedStepControl({ step: 1 }));
    assert.equal(first.pending.length, 3);
    const followFirst = first.pending[2].command;
    assert.equal(followFirst.name, "TimelineFollowStepFocus");
    assert.equal(followFirst.args.ref.key, "Timeline.step[1]");
    first
      .expectExact(
        keepSecond,
        Announce.make({ words: "Step 2 of 3. Job B: Reads" }),
        followFirst,
      )
      .resolve(keepSecond, Component.noop)
      .resolve(Announce, Component.noop)
      .resolve(followFirst, Component.noop);
    assert.equal(s.model.current, 1);
    assert.equal(timeOf(s.model, props), 1000);
    // Every event of the step is said, in lane order.
    const keepLast = keepTime(4200);
    const second = s.send(TimelineMessage.PressedStepControl({ step: 9 }));
    assert.equal(second.pending.length, 3);
    const followLast = second.pending[2].command;
    assert.equal(followLast.name, "TimelineFollowStepFocus");
    assert.equal(followLast.args.ref.key, "Timeline.step[2]");
    second
      .expectExact(
        keepLast,
        Announce.make({ words: "Step 3 of 3. Job A: Writes; Job B: Writes too" }),
        followLast,
      )
      .resolve(keepLast, Component.noop)
      .resolve(Announce, Component.noop)
      .resolve(followLast, Component.noop);
    assert.equal(s.model.current, 2, "a step past the end clamps to the last");
    assert.equal(timeOf(s.model, props), 4200);
  });
});

test("A row, a mark or a comment's event moves the step without a word", () => {
  tell((s) => {
    const keepLast = keepTime(4200);
    s.send(TimelineMessage.PickedStep({ step: 2 }))
      .expectExact(keepLast)
      .resolve(keepLast, Component.noop);
    assert.equal(timeOf(s.model, props), 4200);
    const keepFirst = keepTime(0);
    s.send(TimelineMessage.RevealedEvent({ step: 0 }))
      .expectExact(keepFirst)
      .resolve(keepFirst, Component.noop);
    assert.equal(timeOf(s.model, props), 0);
    assert.equal(s.model.current, 0);
  });
});

test("A press that stays on the step asks nothing", () => {
  tell((s) => {
    s.send(TimelineMessage.PressedStepControl({ step: -1 }));
    s.send(TimelineMessage.PickedStep({ step: 0 }));
    assert.equal(s.model.current, 0);
  });
});

test("The timeline opens at the step the tab kept, by its time", () => {
  tell(
    (s) => {
      assert.equal(s.model.current, 1);
    },
    { ...props, kept: { time: 1000 } },
  );
  // A kept time no step stands at any more opens the timeline at its start.
  tell(
    (s) => {
      assert.equal(s.model.current, 0);
    },
    { ...props, kept: { time: 300 } },
  );
});

test("A timeline with no step keeps the time the tab holds", () => {
  const empty = { ...props, children: [] };
  tell((s) => assert.equal(timeOf(s.model, empty), undefined), empty);
});

test("The ruler's measure lays the labels out once per width and font", () => {
  tell((s) => {
    s.send(TimelineMessage.MeasuredRuler({ width: 600, font: "600 12px serif" }));
    const laidOut = s.model;
    assert.deepEqual(laidOut.ruler, { width: 600, font: "600 12px serif" });
    s.send(TimelineMessage.MeasuredRuler({ width: 600, font: "600 12px serif" }));
    assert.equal(s.model, laidOut);
  });
});
