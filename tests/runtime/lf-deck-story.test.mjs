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
const reading = (first) => ({
  cards: [first, answered, waiting("three")],
  count: "",
  agent: "Leaf",
});

const tell = (story) =>
  Effect.gen(function* () {
    const host = document.createElement("lf-deck");
    const cards = Array.from({ length: 3 }, () => document.createElement("section"));
    const s = yield* Story.make(Deck, {
      host,
      cards,
      opening: 0,
      reading: reading(waiting("one")),
      arrows: ["ArrowLeft", "ArrowRight"],
      exhibit: false,
    });
    const [{ command }] = s.pending;
    assert.equal(command.name, "ShowDeckCards");
    assert.equal(command.args.next, cards[0]);
    s.resolve(command, Component.noop);
    story(s);
    s.expectNone();
  }).pipe(Effect.scoped, Effect.runSync);

const switchCard = (s, next, side, answered) => {
  const move = s.model.move;
  assert.deepEqual([move.next, move.side, move.answered], [next, side, answered]);
  // The motion measures the departing card before it tells the model to switch.
  assert.notEqual(s.model.open, next);
  s.send(Msg.SwitchedCard({ id: move.id }));
  assert.equal(s.model.open, next);
  return move.id;
};

test("Later skips answered cards, and Back returns in the authored order", () =>
  tell((s) => {
    s.send(Msg.Forward());
    const first = switchCard(s, 2, "left", false);
    s.send(Msg.Back());
    const second = switchCard(s, 1, "back", false);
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
    const id = switchCard(s, 2, "right", true);
    s.send(Msg.FocusReady({ id }));
    const [{ command }] = s.pending;
    assert.equal(command.name, "leaf/OpenObligation");
    assert.deepEqual(command.args, { id: "three" });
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

test("A prose-only card advances on reply, keeps only answered cards in recap, and an earlier answer never makes a later withdrawal advance", () => {
  const proseWaiting = {
    held: [],
    waiting: "message:e1",
    waitingIds: ["message:e1"],
    recap: { name: "Rollout window", href: "#c0", ids: ["message:e1"] },
    mark: "waiting",
  };
  const proseDone = { held: [], waitingIds: [], recap: null, mark: "" };
  const twoWaiting = {
    held: [{ id: "widget:a", state: "waiting", answered: false, answer: null }],
    waiting: "widget:a",
    waitingIds: ["widget:a", "message:b"],
    recap: { name: "Keep?", href: "#keep" },
    mark: "waiting",
  };
  const aAnsweredBWaiting = {
    held: [
      { id: "widget:a", state: "done", answered: true, answer: { value: "keep" } },
    ],
    waiting: "message:b",
    waitingIds: ["message:b"],
    recap: { name: "Keep?", href: "#keep" },
    mark: "waiting",
  };
  const bWithdrawn = {
    held: [
      { id: "widget:a", state: "done", answered: true, answer: { value: "keep" } },
    ],
    waitingIds: [],
    recap: { name: "Keep?", href: "#keep" },
    mark: "done",
  };
  Effect.gen(function* () {
    const host = document.createElement("lf-deck");
    const cards = ["c0", "c1"].map((id) => {
      const el = document.createElement("section");
      el.id = id;
      return el;
    });
    const s = yield* Story.make(Deck, {
      host,
      cards,
      opening: 0,
      reading: {
        cards: [proseWaiting, twoWaiting],
        byId: new Map([
          ["message:e1", { id: "message:e1", state: "waiting", answered: false }],
          ["widget:a", { id: "widget:a", state: "waiting", answered: false }],
          ["message:b", { id: "message:b", state: "waiting", answered: false }],
        ]),
        count: "3 left to answer",
        agent: "Leaf",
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
        agent: "Leaf",
      },
    }));
    s.send(Msg.ReadingChanged());
    const id = switchCard(s, 1, "right", true);
    s.send(Msg.FinishedMotion({ id }));
    assert.deepEqual(s.model.seenRecap["id:c0"], {
      name: "Rollout window",
      href: "#c0",
      ids: ["message:e1"],
    });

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
        agent: "Leaf",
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
        agent: "Leaf",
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
    const host = document.createElement("lf-deck");
    const cards = ["c0", "c1"].map((id) => {
      const el = document.createElement("section");
      el.id = id;
      return el;
    });
    const waitingCard1 = {
      held: [rec("widget:c", "user", "waiting", false)],
      waiting: "widget:c",
      waitingIds: ["widget:c"],
      recap: { name: "Second", href: "#c1" },
      mark: "waiting",
    };
    const s = yield* Story.make(Deck, {
      host,
      cards,
      opening: 0,
      reading: {
        cards: [
          {
            held: [rec("widget:a", "user", "waiting", false)],
            waiting: "widget:a",
            waitingIds: ["widget:a", "message:b"],
            recap: { name: "First", href: "#c0" },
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
        agent: "Leaf",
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
            recap: { name: "First", href: "#c0" },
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
        agent: "Leaf",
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
            recap: { name: "First", href: "#c0" },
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
        agent: "Leaf",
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
            recap: { name: "First", href: "#c0" },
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
        agent: "Leaf",
      },
    }));
    s.send(Msg.ReadingChanged());
    const id = switchCard(s, 1, "right", true);
    s.send(Msg.FinishedMotion({ id }));
  }).pipe(Effect.scoped, Effect.runSync);
});
