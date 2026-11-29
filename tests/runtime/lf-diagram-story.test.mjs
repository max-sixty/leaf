import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import { Diagram } from "../../packages/diagram/widgets/lf-diagram.js";

test("a diagram uses the latest observed room and does not chase its own width", () =>
  Effect.gen(function* () {
    const host = document.createElement("lf-diagram");
    const source = "flowchart LR\n  A --> B";
    const story = yield* Story.make(Diagram, { host, source });

    story.send({ _tag: "Attached" });
    const prepare = story.pending[0].command;
    assert.equal(prepare.name, "PrepareDiagram");
    assert.deepEqual(prepare.args, { host, source });

    story.keepPending(prepare).send({ _tag: "Measured", width: 600 });
    story.keepPending(prepare).send({ _tag: "Measured", width: 400 });
    assert.equal(story.pending.length, 1);
    const drawing = { width: 240, height: 70, svg: "<svg/>", type: "flowchart" };
    const draw = () => drawing;
    story.resolve(prepare, { _tag: "Prepared", draw, visible: true });
    const first = story.pending[0].command;
    assert.equal(first.name, "LayoutDiagram");
    assert.equal(first.args.width, 400);
    story.resolve(first, { _tag: "Drawn", layout: { drawing, available: 400 } });

    story.send({ _tag: "Measured", width: 240 });
    story.expectNone();
    story.send({ _tag: "Measured", width: 200 });
    const narrower = story.pending[0].command;
    assert.equal(narrower.args.width, 200);
    story.resolve(narrower, { _tag: "Drawn", layout: { drawing, available: 200 } });
  }).pipe(Effect.scoped, Effect.runSync));

test("a folded diagram can name its parts before it has a box to measure", () =>
  Effect.gen(function* () {
    const host = document.createElement("lf-diagram");
    const story = yield* Story.make(Diagram, {
      host,
      source: "flowchart LR\n  A --> B",
    });
    story.send({ _tag: "Attached" });
    const drawing = { width: 240, height: 70, svg: "<svg/>", type: "flowchart" };
    const draw = () => drawing;
    story.resolve(story.pending[0].command, { _tag: "Prepared", draw, visible: false });
    const natural = story.pending[0].command;
    assert.equal(natural.args.width, 0);
    story.resolve(natural, { _tag: "Drawn", layout: { drawing, available: 0 } });
  }).pipe(Effect.scoped, Effect.runSync));
