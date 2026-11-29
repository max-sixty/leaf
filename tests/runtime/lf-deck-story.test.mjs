import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "@effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import {
  Deck,
  DeckMessage as Msg,
  DeckSurface,
} from "../../packages/deck/widgets/lf-deck.js";

const waiting = (id) => ({ waiting: id, mark: "waiting", held: [{ state: "open" }] });
const answered = {
  mark: "done",
  held: [{ state: "done", answered: true, answer: { value: "yes" } }],
};
const withAgent = { mark: "agent", held: [{ state: "open" }] };
const reading = (...cards) => ({ cards, count: "", agent: "Leaf" });

const attached = (story) => {
  const host = document.createElement("div");
  const cards = Array.from({ length: 3 }, () => document.createElement("section"));
  const surface = new DeckSurface(
    host,
    document.createElement("div"),
    document.createElement("button"),
  );
  return Effect.gen(function* () {
    const cursor = yield* Story.make(Deck, {
      host,
      cards,
      opening: cards[0],
      reading: reading(waiting("one"), answered, waiting("three")),
      arrows: ["ArrowLeft", "ArrowRight"],
      exhibit: false,
    });
    cursor.send(Msg.Attached({ surface }));
    const [keep, opening, layout] = cursor.pending.map(({ command }) => command);
    assert.equal(keep.name, "leaf/KeepView");
    assert.equal(opening.name, "MarkDeckOpening");
    assert.equal(layout.name, "leaf/LayoutChanged");
    cursor.resolve(keep, Component.noop);
    cursor.resolve(opening, Component.noop);
    cursor.resolve(layout, Component.noop);
    story(cursor, cards);
  }).pipe(Effect.scoped, Effect.runSync);
};

const finishMove = (cursor) => {
  const [keep, paint] = cursor.pending.map(({ command }) => command);
  assert.equal(keep.name, "leaf/KeepView");
  assert.equal(paint.name, "MoveDeckCards");
  cursor.resolve(keep, undefined);
  cursor.end(paint);
};

const move = (cursor, open, side, answered) => {
  const measure = cursor.pending[0].command;
  assert.equal(measure.name, "MeasureDeckMove");
  assert.equal(measure.args.move.open, open);
  assert.equal(measure.args.move.side, side);
  assert.equal(measure.args.move.answered, answered);
  cursor.resolve(
    measure,
    Msg.MeasuredMove({
      move: measure.args.move,
      snapshot: {
        before: 200,
        above: false,
        keyed: false,
        leaving: null,
        departure: null,
      },
    }),
  );
  assert.equal(cursor.model.open, open);
  finishMove(cursor);
};

test("Later skips answered cards, and Back returns in the authored order", () =>
  attached((cursor) => {
    cursor.send(Msg.Forward());
    move(cursor, 2, "left", false);
    cursor.send(Msg.Back());
    move(cursor, 1, "back", false);
    cursor.expectNone();
  }));

test("A card moves only when an answer settles its wait", () =>
  attached((cursor) => {
    cursor.send(
      Msg.ReadingChanged({ reading: reading(withAgent, answered, waiting("three")) }),
    );
    assert.equal(cursor.model.open, 0);
    cursor.expectNone();
    cursor.send(
      Msg.ReadingChanged({ reading: reading(answered, answered, waiting("three")) }),
    );
    move(cursor, 2, "right", true);
    cursor.expectNone();
  }));

test("Revealing a card changes the pass without starting motion", () =>
  attached((cursor, cards) => {
    cursor.send(Msg.Revealed({ card: cards[2] }));
    assert.equal(cursor.model.open, 2);
    const commands = cursor.pending.map(({ command }) => command);
    assert.deepEqual(
      commands.map(({ name }) => name),
      ["leaf/KeepView", "MarkDeckReveal", "leaf/LayoutChanged"],
    );
    commands.forEach((command) => cursor.resolve(command, Component.noop));
    cursor.expectNone();
  }));
