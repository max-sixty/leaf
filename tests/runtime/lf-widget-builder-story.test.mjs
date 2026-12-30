import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import { Generate } from "/runtime/effect-widget.js";
import { WidgetBuilder } from "../fixtures/pages/dynamic-widgets.page/widgets/lf-widget-builder.js";

test("One request starts two independent arms and a failed arm leaves the other working", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(WidgetBuilder, { readonly: false });
    // A widget with no id has no tab store to keep what is typed in.
    story.send({ _tag: "Typed", text: "Build a picker" }).expectNone();
    story.send({ _tag: "Submitted", input: "Build a picker", at: 12 });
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
    story.keepPending(Generate).send({ _tag: "Ticked", at: 42 });
    assert.equal(story.model.now, 42);
    assert.equal(story.pending.length, 2);

    story.fail(html, { message: "Provider refused" });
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
    assert.equal(story.model.lanes.leaf.phase, "rendering");
    assert.match(story.model.lanes.leaf.output.compiled, /Leaf result/);
    assert.match(
      story.model.lanes.leaf.output.compiled,
      /<lf-group [^>]*label="Which storage plan\?"><h2 [^>]*>Which storage plan\?<\/h2><lf-options /,
    );

    story.send({
      _tag: "PreviewReady",
      name: "leaf",
      start: 12,
      at: story.model.lanes.leaf.generatedAt + 25,
    });
    assert.equal(story.model.lanes.leaf.phase, "ready");
    story.expectNone();
  }).pipe(Effect.scoped, Effect.runSync));

// What the reader types in the request field is kept in the tab's store under the
// widget's id, from which a reload restores it (lf-widget-builder.js, `keptDraft`).
test("typing a request keeps it in the tab for a reload", () =>
  Effect.gen(function* () {
    const story = yield* Story.make(WidgetBuilder, {
      readonly: false,
      id: "builder",
      scope: { kind: "page" },
    });
    story.send({ _tag: "Typed", text: "Build a clock" });
    const [kept] = story.pending.map(({ command }) => command);
    assert.equal(kept?.name, "leaf/Kept.set");
    assert.deepEqual(kept?.args, {
      arg: { id: "builder", name: "draft", scope: { kind: "page" } },
      value: "Build a clock",
    });
    story.resolve(kept, undefined);
  }).pipe(Effect.scoped, Effect.runSync));
