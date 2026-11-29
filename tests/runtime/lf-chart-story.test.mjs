import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { Chart } from "../../packages/default/widgets/lf-chart.js";

const setup = Effect.gen(function* () {
  const story = yield* Story.make(Chart, {
    host: document.createElement("lf-chart"),
    source: "",
  });
  story.send({
    _tag: "Drawn",
    info: { axis: "x", lengths: [4, 2], height: 220 },
    points: { at: null, place: null, away: null },
  });
  return story;
});

test("dismissing a chart preview keeps the keyboard's place and quiets the pointer on that datum", () =>
  Effect.gen(function* () {
    const story = yield* setup;
    const before = { series: 0, n: 1 };
    const after = { series: 0, n: 2 };
    story.send({ _tag: "Pointed", point: before });
    story.send({ _tag: "PreviewEnded" });
    const dismiss = story.model.dismiss;
    assert.deepEqual(dismiss, { at: before, presses: 0 });
    story.send({ _tag: "PreviewEnded" });
    story.send({ _tag: "Dismissed", dismiss, showing: false, focused: true });
    assert.equal(story.model.at, null);
    assert.equal(story.model.dismiss, null);
    story.send({ _tag: "Pointed", point: before });
    assert.equal(story.model.at, null);

    story.send({ _tag: "Stepped", move: "next" });
    assert.deepEqual(story.model.at, after);
    assert.equal(story.model.crossing, null);
    const walk = story.model.walk;
    assert.deepEqual(walk, { point: after, position: 3, total: 4 });
    story.send({ _tag: "Walked", walk, words: "24 reviews, Point 3 of 4" });
    assert.equal(story.model.walk, null);
    const announce = story.pending[0].command;
    assert.deepEqual(announce.args, { words: "24 reviews, Point 3 of 4" });
    story.resolve(announce, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync));

test("a touch that starts a second hold keeps its point when the first preview ends", () =>
  Effect.gen(function* () {
    const story = yield* setup;
    const point = { series: 0, n: 1 };
    story.send({ _tag: "Pointed", point });
    story.send({ _tag: "PreviewEnded" });
    const dismiss = story.model.dismiss;
    story.send({ _tag: "Touched" });
    story.send({ _tag: "Dismissed", dismiss, showing: false, focused: false });
    assert.deepEqual(story.model.at, point);
    assert.equal(story.model.dismiss, null);
  }).pipe(Effect.scoped, Effect.runSync));

test("crossing series uses the surface's landing unless a newer move takes its place", () =>
  Effect.gen(function* () {
    const story = yield* setup;
    const from = { series: 0, n: 1 };
    const point = { series: 1, n: 0 };
    story.send({ _tag: "Pointed", point: from });
    story.send({ _tag: "Stepped", move: "next-series" });
    const crossing = story.model.crossing;
    assert.deepEqual(crossing, { from, series: 1 });
    assert.deepEqual(story.model.at, from);
    story.send({ _tag: "Stepped", move: "last" });
    story.send({ _tag: "Landed", crossing, point });
    assert.deepEqual(story.model.at, { series: 0, n: 3 });
    story.send({ _tag: "Stepped", move: "next-series" });
    story.send({ _tag: "Landed", crossing: story.model.crossing, point });
    assert.deepEqual(story.model.at, point);
    assert.equal(story.model.crossing, null);
    assert.deepEqual(story.model.walk, { point, position: 1, total: 2 });

    story.send({ _tag: "Stepped", move: "next-series" });
    assert.equal(story.model.crossing, null);
    assert.deepEqual(story.model.at, point);
    story.send({ _tag: "Stepped", move: "last" });
    story.send({ _tag: "Stepped", move: "next" });
    assert.deepEqual(story.model.at, { series: 1, n: 1 });
  }).pipe(Effect.scoped, Effect.runSync));
