import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Effect, Equal } from "/vendor/effect-ui.js";
import { Gloss, ToggleCard } from "../../packages/default/widgets/lf-gloss.js";

/** @param {(s: any, card: HTMLElement) => void} steps */
const story = (steps) =>
  Effect.gen(function* () {
    const host = Equal.byReferenceUnsafe(document.createElement("lf-gloss"));
    const card = Equal.byReferenceUnsafe(document.createElement("span"));
    steps(yield* Story.make(Gloss, { host, card, phrase: "walking skeleton" }), card);
  }).pipe(Effect.scoped, Effect.runSync);

test("a second gloss press asks for the card closed even before its dismissal is reported", () =>
  story((s, card) => {
    s.send({ _tag: "Pressed" });
    s.expectExact(ToggleCard);
    assert.equal(s.pending[0].command.args.card, card);
    assert.equal(s.pending[0].command.args.wasOpen, false);
    assert.equal(s.model.open, false);
    s.resolve(ToggleCard, { _tag: "CardChanged", open: true });
    assert.equal(s.model.open, true);
    s.send({ _tag: "Pressed" });
    s.expectExact(ToggleCard);
    assert.equal(s.pending[0].command.args.card, card);
    assert.equal(s.pending[0].command.args.wasOpen, true);
    s.resolve(ToggleCard, { _tag: "CardChanged", open: false });
    assert.equal(s.model.open, false);
    s.expectNone();
  }));

test("the Model follows native popover changes without requesting a toggle", () =>
  story((s) => {
    s.send({ _tag: "CardChanged", open: true });
    assert.equal(s.model.open, true);
    s.expectNone();
    s.send({ _tag: "CardChanged", open: false });
    assert.equal(s.model.open, false);
    s.expectNone();
  }));
