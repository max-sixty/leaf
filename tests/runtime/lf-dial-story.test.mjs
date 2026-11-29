import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { Dial } from "../../packages/detail/widgets/dial.js";

test("one command carries each depth and distinguishes a turn from refolding Skim", () =>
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

    story.send({ _tag: "Chosen", depth: "read", at: host });
    const turn = story.pending[0].command;
    assert.equal(story.model.depth, "read");
    assert.equal(turn.name, "TurnDialPage");
    assert.deepEqual(turn.args, {
      host,
      scope,
      depth: "read",
      refold: false,
      aimAt: null,
      storageKey,
    });
    story.resolve(turn, Component.noop);

    story.send({ _tag: "Chosen", depth: "skim", at: host });
    story.resolve(story.pending[0].command, Component.noop);
    story.send({ _tag: "OpenGap", target: host, pressed: true });
    story.resolve(story.pending[0].command, Component.noop);
    assert.equal(story.model.partial, true);
    story.send({ _tag: "Chosen", depth: "skim", at: host });
    assert.equal(story.model.partial, false);
    assert.equal(story.pending[0].command.args.refold, true);
    story.resolve(story.pending[0].command, Component.noop);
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
