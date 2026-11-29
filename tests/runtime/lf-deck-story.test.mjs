import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { Deck, DeckMessage as Msg } from "../../packages/deck/widgets/lf-deck.js";

const waiting = (id) => ({ waiting: id, mark: "waiting", held: [{ state: "open" }] });
const answered = {
  mark: "done",
  held: [{ state: "done", answered: true, answer: { value: "yes" } }],
};
const withAgent = { mark: "agent", held: [{ state: "open" }] };
const reading = (...cards) => ({ cards, count: "", agent: "Leaf" });

const attached = (story) => {
  const host = document.createElement("lf-deck");
  host.id = "catch-up";
  const cards = Array.from({ length: 3 }, (_, index) => {
    const card = document.createElement("section");
    card.id = `card-${index}`;
    return card;
  });
  return Effect.gen(function* () {
    const cursor = yield* Story.make(Deck, {
      host,
      cards,
      opening: 0,
      saved: cards[0].id,
      reading: reading(waiting("one"), answered, waiting("three")),
      arrows: ["ArrowLeft", "ArrowRight"],
      exhibit: false,
    });
    cursor.send(Msg.Attached());
    const [opening] = cursor.pending.map(({ command }) => command);
    assert.equal(opening.name, "ShowDeckCards");
    cursor.resolve(opening, Component.noop);
    cursor.expectNone();
    story(cursor, cards);
  }).pipe(Effect.scoped, Effect.runSync);
};

const move = (cursor, card, open, side, answered, focus = false) => {
  assert.equal(cursor.model.open, open);
  const [motion, save] = cursor.pending.map(({ command }) => command);
  assert.equal(motion.name, "MoveDeckCards");
  assert.equal(motion.args.next, card);
  assert.equal(motion.args.side, side);
  assert.equal(motion.args.answered, answered);
  assert.equal(save.name, "leaf/KeepInTab");
  assert.deepEqual(save.args, { key: "lf-open:catch-up", value: card.id });
  cursor.resolve(save, undefined);
  if (focus) cursor.next(motion, Msg.FocusReady({ serial: motion.args.serial }));
  cursor.end(motion);
};

test("Later skips answered cards, and Back returns in the authored order", () =>
  attached((cursor, cards) => {
    cursor.send(Msg.Forward());
    move(cursor, cards[2], 2, "left", false);
    cursor.send(Msg.Back());
    move(cursor, cards[1], 1, "back", false);
    cursor.expectNone();
  }));

test("A card moves only when an answer settles its wait", () =>
  attached((cursor, cards) => {
    cursor.send(
      Msg.ReadingChanged({ reading: reading(withAgent, answered, waiting("three")) }),
    );
    assert.equal(cursor.model.open, 0);
    cursor.expectNone();
    cursor.send(
      Msg.ReadingChanged({ reading: reading(answered, answered, waiting("three")) }),
    );
    move(cursor, cards[2], 2, "right", true, true);
    const [focus] = cursor.pending.map(({ command }) => command);
    assert.equal(focus.name, "leaf/OpenObligation");
    assert.deepEqual(focus.args, { id: "three" });
    cursor.resolve(focus, undefined);
    cursor.expectNone();
  }));

test("A native reveal changes the pass without starting motion or recording it again", () =>
  attached((cursor, cards) => {
    cursor.send(Msg.Revealed({ card: cards[2] }));
    assert.equal(cursor.model.open, 2);
    const [reveal] = cursor.pending.map(({ command }) => command);
    assert.equal(reveal.name, "ShowDeckCards");
    assert.equal(reveal.args.route, "revealed");
    cursor.resolve(reveal, Component.noop);
    cursor.expectNone();
  }));
