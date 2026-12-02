import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import { Dial } from "../../packages/detail/widgets/dial.js";

const finishMeasurement = (story, host, scope) => {
  const [{ command }] = story.pending;
  assert.equal(command.name, "MeasureDialPage");
  assert.deepEqual(command.args, { host, scope });
  const sizes = { skim: 0, read: 0, all: 0, bars: { skim: [], read: [], all: [] } };
  story.resolve(command, { _tag: "Measured", sizes });
  assert.deepEqual(story.model.sizes, sizes);
};

// The tab keeps `depth` as the Model holds it (lf-dial.ts, `members`).
test("a new depth turns the page and is kept in the tab, while refolding only turns", () =>
  Effect.gen(function* () {
    const host = document.createElement("lf-dial");
    const scope = document.createElement("section");
    scope.append(host);
    const story = yield* Story.make(Dial, {
      host,
      scope,
      kept: { depth: "skim" },
    });
    assert.equal(story.model.depth, "skim");
    finishMeasurement(story, host, scope);

    for (const depth of ["read", "skim"]) {
      const previous = story.model.depth;
      story.send({ _tag: "Chosen", depth });
      const [turn] = story.pending.map(({ command }) => command);
      assert.equal(story.model.depth, previous);
      assert.equal(turn.name, "TurnDialPage");
      assert.deepEqual(turn.args, { host, scope, depth });
      story.resolve(turn, { _tag: "Turned", depth });
      assert.equal(story.model.depth, depth);
      story.expectNone();
    }

    story.send({ _tag: "GapPressed", gap: "report:0" });
    assert.equal(story.model.lastGap, null);
    story.resolve(story.pending[0].command, { _tag: "GapOpened", gap: "report:0" });
    assert.equal(story.model.lastGap, "report:0");
    story.send({ _tag: "Chosen", depth: "skim" });
    assert.equal(story.model.lastGap, "report:0");
    const [refold] = story.pending;
    assert.equal(refold.command.name, "TurnDialPage");
    assert.equal(refold.command.args.depth, "skim");
    story.resolve(refold.command, { _tag: "Turned", depth: "skim" });
    assert.equal(story.model.lastGap, null);
    story.expectNone();
  }).pipe(Effect.scoped, Effect.runSync));

test("the dial holds its preview through the press that aims at a new depth", () =>
  Effect.gen(function* () {
    const host = document.createElement("lf-dial");
    // A kept word that is none of the dial's depths leaves it at Read, its default.
    const story = yield* Story.make(Dial, {
      host,
      scope: host,
      kept: { depth: "everything" },
    });
    assert.equal(story.model.depth, "read");
    finishMeasurement(story, host, host);
    const first = { serial: 1, depth: "read", columns: [] };
    const second = { serial: 2, depth: "skim", columns: [] };
    story.send({ _tag: "PreviewRead", preview: first });
    story.send({ _tag: "Pressed" });
    story.send({ _tag: "PreviewEnded", serial: first.serial });
    assert.equal(story.model.preview.depth, "read");
    story.expectNone();

    story.send({ _tag: "PreviewRead", preview: second });
    story.send({ _tag: "Released" });
    assert.equal(story.model.preview.depth, "skim");
    story.expectNone();

    story.send({ _tag: "PreviewEnded", serial: second.serial });
    assert.equal(story.model.preview, null);
    story.expectNone();
  }).pipe(Effect.scoped, Effect.runSync));
