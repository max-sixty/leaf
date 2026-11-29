import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { Chart } from "../../packages/default/widgets/lf-chart.js";

test("dismissing a chart preview keeps the keyboard's place and quiets the pointer on that datum", () =>
  Effect.gen(function* () {
    const host = document.createElement("lf-chart");
    const story = yield* Story.make(Chart, { host, source: "" });
    const before = { series: 0, n: 1 };
    const after = { series: 0, n: 2 };
    story.send({ _tag: "Pointed", point: before });
    story.resolve(story.pending[0].command, Component.noop);
    story.send({ _tag: "PreviewEnded" });
    const finish = story.pending[0].command;
    assert.equal(finish.name, "FinishChartPreview");
    assert.deepEqual(finish.args, { host, at: before, presses: 0 });
    story.resolve(finish, { _tag: "Dismissed", at: before, presses: 0, focused: true });
    assert.equal(story.model.at, null);
    story.resolve(story.pending[0].command, Component.noop);
    story.send({ _tag: "Pointed", point: before });
    assert.equal(story.model.at, null);

    story.send({ _tag: "Stepped", move: "next" });
    const step = story.pending[0].command;
    assert.equal(step.name, "StepChartPoint");
    assert.deepEqual(step.args, { from: before, move: "next" });
    story.resolve(step, { _tag: "Landed", point: after });
    assert.deepEqual(story.model.at, after);
    const speak = story.pending[0].command;
    assert.equal(speak.name, "SpeakChartPoint");
    assert.deepEqual(speak.args, {
      host,
      refresh: true,
      aim: true,
      left: null,
      walk: after,
    });
    story.resolve(speak, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync));

test("a touch that starts a second hold keeps its point when the first preview ends", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(Chart, {
      host: document.createElement("lf-chart"),
      source: "",
    });
    const point = { series: 0, n: 1 };
    story.send({ _tag: "Pointed", point });
    story.resolve(story.pending[0].command, Component.noop);
    story.send({ _tag: "PreviewEnded" });
    const finish = story.pending[0].command;
    story.keepPending(finish).send({ _tag: "Touched" });
    story.resolve(finish, { _tag: "Dismissed", at: point, presses: 0, focused: false });
    assert.deepEqual(story.model.at, point);
  }).pipe(Effect.scoped, Effect.runSync));
