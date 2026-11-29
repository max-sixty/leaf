import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { Gloss } from "../../packages/default/widgets/lf-gloss.js";

test("a second gloss press asks the browser to close even before dismissal is reported", () =>
  Effect.gen(function* () {
    const host = document.createElement("lf-gloss");
    const card = document.createElement("span");
    const story = yield* Story.make(Gloss, {
      host,
      card,
      cardRef: [card],
      phrase: "walking skeleton",
    });

    story.send({ _tag: "Pressed" });
    const open = story.pending[0].command;
    assert.equal(open.name, "SetGlossCard");
    assert.deepEqual(open.args, { card, open: true });
    story.resolve(open, Component.noop);

    // The browser also reports this when following a comment opens the same card.
    story.send({ _tag: "CardChanged", open: true });
    assert.equal(story.model.open, true);
    const refresh = story.pending[0].command;
    assert.equal(refresh.name, "RefreshGlossPreview");
    story.resolve(refresh, Component.noop);

    story.send({ _tag: "Pressed" });
    const close = story.pending[0].command;
    assert.equal(close.name, "SetGlossCard");
    assert.deepEqual(close.args, { card, open: false });
    story.resolve(close, Component.noop);

    story.send({ _tag: "CardChanged", open: false });
    assert.equal(story.model.open, false);
    story.expectNone();
  }).pipe(Effect.scoped, Effect.runSync));
