/* The timeline's update as a story (`Story`, effect/ui/testing): where a press puts
   the step, and what it asks of Leaf, with no page, element or Leaf behind it. The
   drawing is lf-timeline.test.mjs's and the browser suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect, HtmlCommand } from "/vendor/effect-ui.js";
import { Announce, Kept } from "/runtime/effect-widget.js";
import { noop } from "/runtime/lib/effect-helpers.js";
import { walkSource } from "/runtime/readings/authored-tree.js";
import {
  Timeline,
  TimelineMessage,
} from "../../packages/timeline/widgets/lf-timeline.js";

const template = document.createElement("template");
template.innerHTML =
  '<lf-lane label="Job A"><lf-event id="a-read" at="0" label="Reads"></lf-event>' +
  '<lf-event id="a-write" at="4200" label="Writes"></lf-event></lf-lane>' +
  '<lf-lane label="Job B"><lf-event id="b-read" at="1000" label="Reads"></lf-event>' +
  '<lf-event id="b-write" at="4200" label="Writes too"></lf-event></lf-lane>';
const props = {
  id: "race",
  attrs: { label: "The race" },
  children: walkSource(template.content, {
    declarations: { "lf-lane": undefined, "lf-event": undefined },
  }),
};

/** @param {number | null} time */
const keepTime = (time) =>
  Kept.set({ id: "race", name: "time", scope: undefined }, time);

/** @param {(s: any) => void} story @param {object} [given] */
const tell = (story, given = props) =>
  Effect.gen(function* () {
    story(yield* Story.make(Timeline, given));
  }).pipe(Effect.scoped, Effect.runSync);

test("Next keeps the step it reached for the tab and says it aloud", () => {
  tell((s) => {
    const keepSecond = keepTime(1000);
    s.send(TimelineMessage.PressedStepControl({ step: 1 }))
      .expectExact(
        keepSecond,
        Announce.make({ words: "Step 2 of 3 · 1 s. Job B: Reads" }),
      )
      .resolve(keepSecond, Component.noop)
      .resolve(Announce, Component.noop);
    assert.equal(s.model.time, 1000);
    // Every event of the step is said, in lane order.
    const keepLast = keepTime(4200);
    s.send(TimelineMessage.PressedStepControl({ step: 2 }))
      .expectExact(
        keepLast,
        Announce.make({
          words: "Step 3 of 3 · 4.2 s. Job A: Writes; Job B: Writes too",
        }),
      )
      .resolve(keepLast, Component.noop)
      .resolve(Announce, Component.noop);
    assert.equal(s.model.time, 4200);
  });
});

test("A row, a mark or a comment's event moves the step without a word", () => {
  tell((s) => {
    const keepLast = keepTime(4200);
    s.send(TimelineMessage.PickedStep({ step: 2 }))
      .expectExact(keepLast)
      .resolve(keepLast, Component.noop);
    assert.equal(s.model.time, 4200);
    const keepFirst = keepTime(0);
    s.send(TimelineMessage.RevealedEvent({ step: 0 }))
      .expectExact(keepFirst)
      .resolve(keepFirst, Component.noop);
    assert.equal(s.model.time, 0);
  });
});

test("Previous from the first step goes back to the whole picture and says so", () => {
  tell(
    (s) => {
      const whole = keepTime(null);
      // From a step row, focus stays on the row, since the whole picture has none.
      s.send(TimelineMessage.FocusedStep({ step: 0 })).expectNone();
      s.send(TimelineMessage.PressedStepControl({ step: -1 }))
        .expectExact(whole, Announce.make({ words: "Whole timeline. 3 steps" }))
        .resolve(whole, Component.noop)
        .resolve(Announce, Component.noop);
      assert.equal(s.model.time, null);
    },
    { ...props, kept: { time: 0 } },
  );
});

test("A press that stays on the step asks nothing", () => {
  tell((s) => {
    s.send(TimelineMessage.PressedStepControl({ step: -1 })).expectNone();
    assert.equal(s.model.time, null);
  });
});

test("The timeline opens whole, or at the time the tab kept", () => {
  tell((s) => assert.equal(s.model.time, null));
  tell((s) => assert.equal(s.model.time, 1000), { ...props, kept: { time: 1000 } });
});

test("Stepping while focused on a step row focuses the destination row and brings it into view", () => {
  tell((s) => {
    s.send(TimelineMessage.FocusedStep({ step: 0 })).expectNone();
    const keepLast = keepTime(4200);
    const step = s.send(TimelineMessage.PressedStepControl({ step: 2 }));
    assert.equal(step.pending.length, 5);
    assert.equal(step.pending[0].command.name, "leaf/Kept.set");
    assert.equal(step.pending[1].command.name, "leaf/Announce");
    assert.equal(step.pending[2].command.name, "HtmlCommand.focus");
    assert.equal(step.pending[2].command.args.ref.key, "Timeline.step[2]");
    assert.equal(step.pending[3].command.name, "HtmlCommand.scrollIntoView");
    assert.equal(step.pending[3].command.args.ref.key, "Timeline.step[2]");
    assert.equal(step.pending[4].command.name, "HtmlCommand.scrollIntoView");
    assert.equal(step.pending[4].command.args.ref.key, "Timeline.step-reach[2]");
    step.resolve(keepLast, Component.noop);
    step.resolve(Announce, Component.noop);
    step.resolve(HtmlCommand.Focus, noop);
    step.resolve(HtmlCommand.ScrollIntoView, noop);
    step.resolve(HtmlCommand.ScrollIntoView, noop);
    s.send(TimelineMessage.BlurredStep({ step: 0 })).expectNone();
    const keepFirst = keepTime(0);
    s.send(TimelineMessage.PressedStepControl({ step: 0 }))
      .expectExact(
        keepFirst,
        Announce.make({ words: "Step 1 of 3 · 0 s. Job A: Reads" }),
      )
      .resolve(keepFirst, Component.noop)
      .resolve(Announce, Component.noop);
  });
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
