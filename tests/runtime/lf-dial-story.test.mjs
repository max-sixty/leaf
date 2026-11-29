import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { Dial } from "../../packages/detail/widgets/dial.js";

test("a new depth turns the page and is kept in the tab, while refolding only turns", () =>
  Effect.gen(function* () {
    const host = document.createElement("lf-dial");
    const scope = document.createElement("section");
    scope.append(host);
    const storageKey = "lf-dial:report";
    const story = yield* Story.make(Dial, {
      host,
      scope,
      storageKey,
      groupName: "report-depth",
      stored: "skim",
    });
    assert.equal(story.model.depth, "skim");

    for (const depth of ["read", "skim"]) {
      story.send({ _tag: "Chosen", depth });
      const [turn, keep] = story.pending.map(({ command }) => command);
      assert.equal(story.model.depth, depth);
      assert.equal(turn.name, "TurnDialPage");
      assert.deepEqual(turn.args, { host, scope, depth, preview: false });
      assert.equal(keep.name, "leaf/KeepInTab");
      assert.deepEqual(keep.args, { key: storageKey, value: depth });
      story.resolve(turn, Component.noop);
      story.resolve(keep, undefined);
    }

    story.send({ _tag: "GapPressed", gap: "report:0" });
    story.resolve(story.pending[0].command, Component.noop);
    assert.equal(story.model.partial, true);
    story.send({ _tag: "Chosen", depth: "skim" });
    assert.equal(story.model.partial, false);
    const [refold] = story.pending;
    assert.equal(refold.command.name, "TurnDialPage");
    assert.equal(refold.command.args.depth, "skim");
    story.resolve(refold.command, Component.noop);
    story.expectNone();
  }).pipe(Effect.scoped, Effect.runSync));

test("the dial holds its preview through the press that aims at a new depth", () =>
  Effect.gen(function* () {
    const host = document.createElement("lf-dial");
    const story = yield* Story.make(Dial, {
      host,
      scope: host,
      groupName: "report-depth",
      storageKey: "lf-dial:report",
      stored: "read",
    });
    const first = { serial: 1, depth: "read", columns: [] };
    const second = { serial: 2, depth: "skim", columns: [] };
    story.send({ _tag: "PreviewRead", preview: first });
    story.resolve(story.pending[0].command, Component.noop);
    story.send({ _tag: "Pressed" });
    story.send({ _tag: "PreviewEnded", serial: first.serial });
    assert.equal(story.model.preview.depth, "read");
    story.expectNone();

    story.send({ _tag: "PreviewRead", preview: second });
    story.resolve(story.pending[0].command, Component.noop);
    story.send({ _tag: "Released" });
    assert.equal(story.model.preview.depth, "skim");
    story.expectNone();

    story.send({ _tag: "PreviewEnded", serial: second.serial });
    assert.equal(story.model.preview, null);
    assert.equal(story.pending[0].command.args.point, null);
    story.resolve(story.pending[0].command, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync));
