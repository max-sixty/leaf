import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import { Gloss } from "../../packages/default/widgets/lf-gloss.js";

/** @param {(s: any) => void} steps */
const story = (steps) =>
  Effect.gen(function* () {
    const host = document.createElement("lf-gloss");
    const card = document.createElement("span");
    steps(yield* Story.make(Gloss, { host, card, phrase: "walking skeleton" }));
  }).pipe(Effect.scoped, Effect.runSync);

test("a second gloss press asks for the card closed even before its dismissal is reported", () =>
  story((s) => {
    s.send({ _tag: "Pressed" });
    assert.equal(s.model.open, true);
    // The browser reports the opening the press asked for.
    s.send({ _tag: "CardChanged", open: true });
    assert.equal(s.model.open, true);
    // The press that follows the card's light dismissal arrives before the dismissal's
    // toggle, and asks for the card closed, not open again.
    s.send({ _tag: "Pressed" });
    assert.equal(s.model.open, false);
    s.send({ _tag: "CardChanged", open: false });
    assert.equal(s.model.open, false);
    s.expectNone();
  }));

test("a card the browser opens or dismisses, as a comment's link opens it, is the Model's", () =>
  story((s) => {
    s.send({ _tag: "CardChanged", open: true });
    assert.equal(s.model.open, true);
    s.send({ _tag: "CardChanged", open: false });
    assert.equal(s.model.open, false);
    s.expectNone();
  }));
