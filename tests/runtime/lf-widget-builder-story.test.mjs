import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { Generate } from "/runtime/widget-services.js";
import { WidgetBuilder } from "../../examples/dynamic-widgets.page/widgets/lf-widget-builder.js";

const node = () => document.createElement("div");
const region = () => ({
  section: node(),
  status: node(),
  clock: node(),
  metrics: node(),
  error: node(),
  preview: node(),
  empty: node(),
  request: node(),
  instructions: node(),
  code: node(),
  compiled: null,
  css: null,
  js: null,
});

test("One request starts two independent arms and a failed arm leaves the other working", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(WidgetBuilder, {
      form: {
        form: document.createElement("form"),
        field: document.createElement("textarea"),
        button: document.createElement("button"),
        status: node(),
      },
      regions: { leaf: region(), html: region() },
      saved: null,
      exhibit: false,
    });
    const pending = (name) =>
      story.pending.find(({ command }) => command.name === name).command;
    const finish = (name) => story.resolve(pending(name), Component.noop);
    finish("SeedWidgetBuilder");
    story.send({ _tag: "Submitted", input: "Build a picker", at: 12 });
    finish("PaintWidgetComparison");
    finish("PaintWidgetLane");
    finish("PaintWidgetLane");
    const [leaf, html] = story.pending.map(({ command }) => command);
    assert.deepEqual(
      [leaf, html].map(({ args }) => args.input),
      ["Build a picker", "Build a picker"],
    );
    assert.deepEqual(Object.keys(leaf.args.schema.properties), [
      "components",
      "limitation",
    ]);
    assert.deepEqual(Object.keys(html.args.schema.properties), ["html", "css", "js"]);

    story.keepPending(Generate).send({ _tag: "Submitted", input: "Try again", at: 13 });
    assert.equal(story.pending.length, 2);

    story.fail(html, { message: "Provider refused" });
    finish("PaintWidgetLane");
    assert.equal(story.model.lanes.html.error, "Provider refused");
    assert.equal(story.model.lanes.leaf.phase, "generating");

    story.resolve(leaf, {
      value: {
        components: [
          { type: "text", style: "paragraph", text: "Leaf result" },
          { type: "options", label: "Which storage plan?", items: ["Local", "Cloud"] },
        ],
        limitation: null,
      },
      model: "host",
      usage: { inputTokens: 20, outputTokens: 8 },
      durationMs: 50,
    });
    finish("PaintWidgetLane");
    assert.equal(story.model.lanes.leaf.phase, "rendering");
    assert.match(story.model.lanes.leaf.output.compiled, /Leaf result/);
    assert.match(
      story.model.lanes.leaf.output.compiled,
      /<lf-group [^>]*label="Which storage plan\?"><lf-options /,
    );

    story.send({
      _tag: "PreviewReady",
      name: "leaf",
      start: 12,
      frame: node(),
      at: story.model.lanes.leaf.generatedAt + 25,
    });
    assert.equal(story.model.lanes.leaf.phase, "ready");
    const settled = story.pending.find(
      ({ command }) => command.name === "PaintWidgetComparison",
    );
    assert.equal(settled.command.args.busy, false);
    assert.equal(settled.command.args.status, "Comparison finished.");
    finish("PaintWidgetLane");
    finish("PaintWidgetComparison");
    finish("RevealWidgetPreview");
  }).pipe(Effect.scoped, Effect.runSync));
