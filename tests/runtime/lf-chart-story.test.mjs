import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { Chart, stepPoint } from "../../packages/default/widgets/lf-chart.js";

const setup = Effect.gen(function* () {
  const story = yield* Story.make(Chart, { value: "" });
  story.send({
    _tag: "Drawn",
    info: { axis: "x", lengths: [4, 2], height: 220 },
    said: null,
  });
  return story;
});

test("stepping and dismissing sequence surface actions and announce reached points in one pass", () =>
  Effect.gen(function* () {
    const story = yield* setup;
    const said = { name: "week 2", detail: ["24 reviews"] };
    story.send({ _tag: "TipChanged", said });
    assert.deepEqual(story.model.said, said);

    story.send({ _tag: "Dismissed" });
    assert.equal(story.model.said, null);
    assert.deepEqual(story.model.action, { seq: 1, kind: "dismiss" });

    story.send({ _tag: "Stepped", key: "ArrowRight" });
    assert.deepEqual(story.model.action, { seq: 2, kind: "step", key: "ArrowRight" });
    story.send({
      _tag: "SteppedTo",
      said,
      words: "week 2, 24 reviews, Point 3 of 4",
    });
    assert.deepEqual(story.model.said, said);
    const announce = story.pending[0].command;
    assert.deepEqual(announce.args, { words: "week 2, 24 reviews, Point 3 of 4" });
    story.resolve(announce, Component.noop);

    // Repeating an identical key still advances the sequence so the surface re-walks it.
    story.send({ _tag: "Stepped", key: "ArrowRight" });
    assert.deepEqual(story.model.action, { seq: 3, kind: "step", key: "ArrowRight" });
  }).pipe(Effect.scoped, Effect.runSync));

test("stepPoint navigates along a series, enters at the ends, and crosses to the nearest point", () => {
  const point = (series, n, px) => /** @type {any} */ ({ series, n, px, py: 0 });
  const reading = {
    axis: /** @type {const} */ ("x"),
    series: [
      [point(0, 0, 10), point(0, 1, 30), point(0, 2, 60), point(0, 3, 90)],
      [point(1, 0, 25), point(1, 1, 80)],
    ],
  };
  assert.equal(stepPoint(reading, null, "ArrowLeft"), reading.series[0][0]);
  assert.equal(stepPoint(reading, null, "End"), reading.series[0][3]);
  assert.equal(
    stepPoint(reading, reading.series[0][1], "ArrowRight"),
    reading.series[0][2],
  );
  assert.equal(
    stepPoint(reading, reading.series[0][1], "ArrowDown"),
    reading.series[1][0],
  );
  assert.equal(
    stepPoint(reading, reading.series[0][3], "ArrowDown"),
    reading.series[1][1],
  );
  assert.equal(
    stepPoint(reading, reading.series[1][1], "ArrowDown"),
    reading.series[1][1],
  );
  assert.equal(
    stepPoint(reading, reading.series[1][1], "ArrowRight"),
    reading.series[1][1],
  );
});
