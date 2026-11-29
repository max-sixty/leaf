import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import { Diagram } from "../../packages/diagram/widgets/lf-diagram.js";

const input = {
  source: "flowchart LR\n  A --> B",
  idPrefix: "lf-diagram-1",
  fontFamily: "sans-serif",
  fontFamilyMono: "monospace",
};
const drawing = { width: 240, height: 70, svg: "<svg/>", type: "flowchart" };

test("a diagram uses the latest observed room and does not chase its own width", () =>
  Effect.gen(function* () {
    const host = document.createElement("lf-diagram");
    const { source } = input;
    const story = yield* Story.make(Diagram, { host, source });

    story.send({ _tag: "Attached" });
    const prepare = story.pending[0].command;
    assert.equal(prepare.name, "PrepareDiagram");
    assert.deepEqual(prepare.args, { host, source });

    story.keepPending(prepare).send({ _tag: "Measured", width: 600 });
    story.keepPending(prepare).send({ _tag: "Measured", width: 400 });
    assert.equal(story.pending.length, 1);
    story.resolve(prepare, { _tag: "Prepared", input, visible: true });
    const first = story.pending[0].command;
    assert.equal(first.name, "LayoutDiagram");
    assert.deepEqual(first.args, { input, width: 400 });
    story.resolve(first, { _tag: "Drawn", layout: { drawing, available: 400 } });

    story.send({ _tag: "Measured", width: 240 });
    story.expectNone();
    story.send({ _tag: "Measured", width: 200 });
    const narrower = story.pending[0].command;
    assert.deepEqual(narrower.args, { input, width: 200 });
    story.resolve(narrower, { _tag: "Drawn", layout: { drawing, available: 200 } });
  }).pipe(Effect.scoped, Effect.runSync));

test("a folded diagram can name its parts before it has a box to measure", () =>
  Effect.gen(function* () {
    const host = document.createElement("lf-diagram");
    const story = yield* Story.make(Diagram, {
      host,
      source: input.source,
    });
    story.send({ _tag: "Attached" });
    story.resolve(story.pending[0].command, {
      _tag: "Prepared",
      input,
      visible: false,
    });
    const natural = story.pending[0].command;
    assert.deepEqual(natural.args, { input, width: 0 });
    story.resolve(natural, { _tag: "Drawn", layout: { drawing, available: 0 } });
  }).pipe(Effect.scoped, Effect.runSync));
