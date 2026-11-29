import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import { Chart } from "../../packages/default/widgets/lf-chart.js";

test("dismissing a chart preview keeps the keyboard's place and quiets the pointer on that datum", () =>
  Effect.gen(function* () {
    const host = document.createElement("lf-chart");
    const story = yield* Story.make(Chart, { host, hosted: false });
    const before = { series: 0, n: 1 };
    const after = { series: 0, n: 2 };
    story.send({ _tag: "Pointed", point: before });
    story.send({ _tag: "PreviewEnded", serial: 1 });
    const finish = story.pending[0].command;
    assert.equal(finish.name, "FinishChartPreview");
    assert.deepEqual(finish.args, { host, at: before, presses: 0, serial: 1 });
    story.resolve(finish, { _tag: "Dismissed", at: before, presses: 0, focused: true });
    assert.equal(story.model.at, null);
    story.send({ _tag: "Pointed", point: before });
    assert.equal(story.model.at, null);

    story.send({ _tag: "Stepped", move: "next" });
    const step = story.pending[0].command;
    assert.equal(step.name, "StepChartPoint");
    assert.deepEqual(step.args, { host, from: before, move: "next" });
    story.resolve(step, { _tag: "Landed", point: after });
    assert.deepEqual(story.model.at, after);
    assert.equal(story.model.aim, true);
  }).pipe(Effect.scoped, Effect.runSync));

test("a touch that starts a second hold keeps its point when the first preview ends", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(Chart, {
      host: document.createElement("lf-chart"),
      hosted: false,
    });
    const point = { series: 0, n: 1 };
    story.send({ _tag: "Pointed", point });
    story.send({ _tag: "PreviewEnded", serial: 1 });
    const finish = story.pending[0].command;
    story.keepPending(finish).send({ _tag: "Touched" });
    story.resolve(finish, { _tag: "Dismissed", at: point, presses: 0, focused: false });
    assert.deepEqual(story.model.at, point);
  }).pipe(Effect.scoped, Effect.runSync));
