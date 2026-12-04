import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { Deck, DeckMessage as Msg } from "../../packages/deck/widgets/lf-deck.js";

const waiting = (id) => ({ waiting: id, mark: "waiting", held: [{ state: "open" }] });
const answered = {
  mark: "done",
  held: [{ state: "done", answered: true, answer: { value: "yes" } }],
};
const withAgent = { mark: "agent", held: [{ state: "open" }] };
const reading = (first) => ({
  cards: [first, answered, waiting("three")],
  count: "",
});

const tell = (story) =>
  Effect.gen(function* () {
    const s = yield* Story.make(Deck, {
      cards: 3,
      opening: 0,
      reading: reading(waiting("one")),
      arrows: ["ArrowLeft", "ArrowRight"],
      exhibit: false,
    });
    const [{ command }] = s.pending;
    assert.equal(command.name, "ShowDeckCards");
    assert.equal(command.args.next, 0);
    s.resolve(command, Component.noop);
    story(s);
    s.expectNone();
  }).pipe(Effect.scoped, Effect.runSync);

const switchCard = (s, next, reason) => {
  const move = s.model.move;
  assert.deepEqual([move.next, move.reason], [next, reason]);
  // The motion measures the departing card before it tells the model to switch.
  assert.notEqual(s.model.open, next);
  s.send(Msg.SwitchedCard({ id: move.id }));
  assert.equal(s.model.open, next);
  return move.id;
};

test("Forward and Back step through cards in authored order", () =>
  tell((s) => {
    // Card 1 is answered, yet Forward still steps to it in authored order.
    s.send(Msg.Forward());
    const first = switchCard(s, 1, "step");
    s.send(Msg.Back());
    const second = switchCard(s, 0, "back");
    s.send(Msg.FinishedMotion({ id: first }));
    assert.equal(s.model.move.id, second);
    s.send(Msg.FinishedMotion({ id: second }));
    assert.equal(s.model.move, null);
  }));

test("A card moves only when an answer settles its wait", () =>
  tell((s) => {
    s.props((props) => ({ ...props, reading: reading(withAgent) }));
    assert.deepEqual(s.subscriptions, []);
    s.send(Msg.ReadingChanged());
    assert.equal(s.model.move, null);
    s.send(Msg.Aimed());
    s.props((props) => ({ ...props, reading: reading(answered) }));
    assert.equal(s.subscriptions.length, 1);
    const [key] = s.subscriptions;
    s.props((props) => ({ ...props, reading: { ...reading(answered), count: "2" } }));
    assert.deepEqual(s.subscriptions, [key]);
    s.send(Msg.ReadingChanged());
    assert.deepEqual(s.subscriptions, []);
    assert.equal(s.model.move.aimed, null);
    s.send(Msg.CheckedAim({ id: s.model.move.id, aimed: true }));
    const id = switchCard(s, 2, "answer");
    s.send(Msg.FocusReady({ id }));
    const [{ command }] = s.pending;
    assert.equal(command.name, "leaf/Navigate");
    assert.deepEqual(command.args, { to: { obligation: "three" } });
    s.resolve(command, undefined);
  }));

test("A native reveal supersedes a move without starting motion for the reveal", () =>
  tell((s) => {
    s.send(Msg.Forward());
    const { id } = s.model.move;
    s.send(Msg.Revealed({ card: 1 }));
    assert.equal(s.model.open, 1);
    assert.equal(s.model.move, null);
    const [{ command }] = s.pending;
    assert.equal(command.name, "ShowDeckCards");
    assert.equal(command.args.route, "revealed");
    s.resolve(command, Component.noop);
    s.send(Msg.SwitchedCard({ id }));
    assert.equal(s.model.open, 1);
  }));

test("A prose-only card advances on reply, and an earlier answer never makes a later withdrawal advance", () => {
  const proseWaiting = {
    held: [],
    waiting: "message:e1",
    waitingIds: ["message:e1"],
    mark: "waiting",
  };
  const proseDone = { held: [], waitingIds: [], mark: "" };
  const twoWaiting = {
    held: [{ id: "widget:a", state: "waiting", answered: false, answer: null }],
    waiting: "widget:a",
    waitingIds: ["widget:a", "message:b"],
    mark: "waiting",
  };
  const aAnsweredBWaiting = {
    held: [
      { id: "widget:a", state: "done", answered: true, answer: { value: "keep" } },
    ],
    waiting: "message:b",
    waitingIds: ["message:b"],
    mark: "waiting",
  };
  const bWithdrawn = {
    held: [
      { id: "widget:a", state: "done", answered: true, answer: { value: "keep" } },
    ],
    waitingIds: [],
    mark: "done",
  };
  Effect.gen(function* () {
    const s = yield* Story.make(Deck, {
      cards: 2,
      opening: 0,
      reading: {
        cards: [proseWaiting, twoWaiting],
        byId: new Map([
          ["message:e1", { id: "message:e1", state: "waiting", answered: false }],
          ["widget:a", { id: "widget:a", state: "waiting", answered: false }],
          ["message:b", { id: "message:b", state: "waiting", answered: false }],
        ]),
        count: "3 left to answer",
      },
      arrows: ["ArrowLeft", "ArrowRight"],
      exhibit: false,
    });
    s.resolve(s.pending[0].command, Component.noop);
    // Prose-only card answered -> advances to card 1 and remembers prose card by card id.
    s.props((props) => ({
      ...props,
      reading: {
        cards: [proseDone, twoWaiting],
        byId: new Map([
          ["message:e1", { id: "message:e1", state: "done", answered: true }],
          ["widget:a", { id: "widget:a", state: "waiting", answered: false }],
          ["message:b", { id: "message:b", state: "waiting", answered: false }],
        ]),
        count: "2 left to answer",
      },
    }));
    s.send(Msg.ReadingChanged());
    const id = switchCard(s, 1, "answer");
    s.send(Msg.FinishedMotion({ id }));

    // Card 1 starts with widget:a and message:b waiting. Answering widget:a narrows
    // waitedIds to ["message:b"] without advancing.
    s.props((props) => ({
      ...props,
      reading: {
        cards: [proseDone, aAnsweredBWaiting],
        byId: new Map([
          ["message:e1", { id: "message:e1", state: "done", answered: true }],
          ["widget:a", { id: "widget:a", state: "done", answered: true }],
          ["message:b", { id: "message:b", state: "waiting", answered: false }],
        ]),
        count: "1 left to answer",
      },
    }));
    s.send(Msg.ReadingChanged());
    assert.equal(s.model.move, null);
    assert.deepEqual(s.model.waitedIds, ["message:b"]);

    // Withdrawing message:b later (answered: false) must NOT advance even though
    // widget:a was answered earlier on the same card.
    s.props((props) => ({
      ...props,
      reading: {
        cards: [proseDone, bWithdrawn],
        byId: new Map([
          ["message:e1", { id: "message:e1", state: "done", answered: true }],
          ["widget:a", { id: "widget:a", state: "done", answered: true }],
          ["message:b", { id: "message:b", state: "done", answered: false }],
        ]),
        count: "Answered",
      },
    }));
    s.send(Msg.ReadingChanged());
    assert.equal(s.model.move, null);
    s.expectNone();
  }).pipe(Effect.scoped, Effect.runSync);
});

test("A card retains an item passed to the agent while another waits, and does not advance when one item is answered while another resolves unanswered", () => {
  const rec = (id, next_actor, state, answered) => ({
    id,
    next_actor,
    state,
    answered,
  });
  Effect.gen(function* () {
    const waitingCard1 = {
      held: [rec("widget:c", "user", "waiting", false)],
      waiting: "widget:c",
      waitingIds: ["widget:c"],
      mark: "waiting",
    };
    const s = yield* Story.make(Deck, {
      cards: 2,
      opening: 0,
      reading: {
        cards: [
          {
            held: [rec("widget:a", "user", "waiting", false)],
            waiting: "widget:a",
            waitingIds: ["widget:a", "message:b"],
            mark: "waiting",
          },
          waitingCard1,
        ],
        byId: new Map([
          ["widget:a", rec("widget:a", "user", "waiting", false)],
          ["message:b", rec("message:b", "user", "waiting", false)],
          ["widget:c", rec("widget:c", "user", "waiting", false)],
        ]),
        count: "3 left to answer",
      },
      arrows: ["ArrowLeft", "ArrowRight"],
      exhibit: false,
    });
    s.resolve(s.pending[0].command, Component.noop);
    // Widget A passes to agent while message B still waits on user: keep A tracked.
    s.props((props) => ({
      ...props,
      reading: {
        cards: [
          {
            held: [rec("widget:a", "agent", "waiting", false)],
            waiting: "message:b",
            waitingIds: ["message:b"],
            mark: "waiting",
          },
          waitingCard1,
        ],
        byId: new Map([
          ["widget:a", rec("widget:a", "agent", "waiting", false)],
          ["message:b", rec("message:b", "user", "waiting", false)],
          ["widget:c", rec("widget:c", "user", "waiting", false)],
        ]),
        count: "2 left to answer",
      },
    }));
    s.send(Msg.ReadingChanged());
    assert.deepEqual(s.model.waitedIds, ["widget:a", "message:b"]);
    assert.equal(s.model.move, null);

    // Answer B while A is still with agent -> B leaves waitedIds, A stays tracked.
    s.props((props) => ({
      ...props,
      reading: {
        cards: [
          {
            held: [rec("widget:a", "agent", "waiting", false)],
            waitingIds: [],
            mark: "agent",
          },
          waitingCard1,
        ],
        byId: new Map([
          ["widget:a", rec("widget:a", "agent", "waiting", false)],
          ["message:b", rec("message:b", null, "done", true)],
          ["widget:c", rec("widget:c", "user", "waiting", false)],
        ]),
        count: "1 left to answer",
      },
    }));
    s.send(Msg.ReadingChanged());
    assert.deepEqual(s.model.waitedIds, ["widget:a"]);
    assert.equal(s.model.move, null);

    // Now answer A -> card settles and advances to card 1.
    s.props((props) => ({
      ...props,
      reading: {
        cards: [
          {
            held: [rec("widget:a", null, "done", true)],
            waitingIds: [],
            mark: "done",
          },
          waitingCard1,
        ],
        byId: new Map([
          ["widget:a", rec("widget:a", null, "done", true)],
          ["message:b", rec("message:b", null, "done", true)],
          ["widget:c", rec("widget:c", "user", "waiting", false)],
        ]),
        count: "1 left to answer",
      },
    }));
    s.send(Msg.ReadingChanged());
    const id = switchCard(s, 1, "answer");
    s.send(Msg.FinishedMotion({ id }));
  }).pipe(Effect.scoped, Effect.runSync);
});

test("Deck Jump and Review move between cards and Summary with matching direction", () =>
  tell((s) => {
    // Jumping to the already-open card is a no-op.
    s.send(Msg.Jump({ card: 0 }));
    assert.equal(s.model.move, null);

    // Jumping ahead uses forward step direction.
    s.send(Msg.Jump({ card: 2 }));
    s.send(Msg.FinishedMotion({ id: switchCard(s, 2, "step") }));
    assert.equal(s.model.open, 2);

    // Jumping to an earlier card uses back direction.
    s.send(Msg.Jump({ card: 0 }));
    s.send(Msg.FinishedMotion({ id: switchCard(s, 0, "back") }));
    assert.equal(s.model.open, 0);

    // Jumping directly to Summary (card: null) moves forward to open === null.
    s.send(Msg.Jump({ card: null }));
    s.send(Msg.FinishedMotion({ id: switchCard(s, null, "step") }));
    assert.equal(s.model.open, null);

    // Forward is a no-op on Summary; Review jumps to the first waiting card.
    s.send(Msg.Forward());
    assert.equal(s.model.move, null);
    s.send(Msg.Review());
    s.send(Msg.FinishedMotion({ id: switchCard(s, 0, "step") }));
    assert.equal(s.model.open, 0);

    // Jumping from Summary into a specific card opens that card.
    s.send(Msg.Jump({ card: null }));
    s.send(Msg.FinishedMotion({ id: switchCard(s, null, "step") }));
    s.send(Msg.Jump({ card: 1 }));
    s.send(Msg.FinishedMotion({ id: switchCard(s, 1, "step") }));
    assert.equal(s.model.open, 1);
  }));
