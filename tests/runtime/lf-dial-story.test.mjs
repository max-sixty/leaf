import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { KeepInTab, HoldReadingPlace, PlayMotion } from "/runtime/widget-services.js";
import { Dial } from "../../packages/detail/widgets/dial.js";

test("the dial holds the reading place before a turn and remembers the depth", () =>
  Effect.gen(function* () {
    const host = document.createElement("lf-dial");
    const scope = document.createElement("section");
    scope.append(host);
    const storageKey = "lf-dial:report";
    const story = yield* Story.make(Dial, {
      host,
      storageKey,
      groupName: "report-depth",
      stored: "skim",
    });
    assert.equal(story.model.depth, "skim");

    const choice = { depth: "read", at: host };
    story.send({ _tag: "Chosen", choice });
    assert.equal(story.pending[0].command.name, "leaf/HoldReadingPlace");
    assert.equal(story.pending[0].command.args.column, scope);
    assert.equal(story.model.depth, "skim");

    story.resolve(HoldReadingPlace, () => {});
    const turn = story.pending[0].command;
    assert.equal(turn.name, "TurnDialPage");
    assert.equal(turn.args.refold, false);
    const remember = story.pending[1].command;
    assert.equal(remember.name, "leaf/KeepInTab");
    assert.deepEqual(remember.args, { key: storageKey, value: null });
    story.resolve(KeepInTab, Component.noop);

    const motion = { duration: 0, targets: [] };
    story.resolve(turn, { _tag: "Turned", choice, motion });
    assert.equal(story.model.depth, "read");
    story.expectExact(PlayMotion.make(motion)).resolve(PlayMotion, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync));

test("the dial holds its preview through the press that aims at a new depth", () =>
  Effect.gen(function* () {
    const host = document.createElement("lf-dial");
    const story = yield* Story.make(Dial, {
      host,
      groupName: "report-depth",
      storageKey: "lf-dial:report",
      stored: "read",
    });
    const first = { token: {}, depth: "read", columns: [] };
    const second = { token: {}, depth: "skim", columns: [] };
    story.send({ _tag: "PreviewRead", preview: first });
    story.resolve(story.pending[0].command, Component.noop);
    story.send({ _tag: "Pressed" });
    story.send({ _tag: "PreviewEnded", token: first.token });
    assert.equal(story.model.preview.depth, "read");
    story.expectNone();

    story.send({ _tag: "PreviewRead", preview: second });
    story.resolve(story.pending[0].command, Component.noop);
    story.send({ _tag: "Released" });
    assert.equal(story.model.preview.depth, "skim");
    story.expectNone();

    story.send({ _tag: "PreviewEnded", token: second.token });
    assert.equal(story.model.preview, null);
    assert.equal(story.pending[0].command.args.pointed, null);
    story.resolve(story.pending[0].command, Component.noop);
  }).pipe(Effect.scoped, Effect.runSync));
