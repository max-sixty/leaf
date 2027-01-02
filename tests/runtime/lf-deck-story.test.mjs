import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Scene, Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { AdvertisesKeys, ScopeBindings } from "/runtime/dom/keyboard/shown-keys.js";
import { KeyScopeRows } from "/runtime/dom/keyboard/key-scopes.js";
import {
  Deck,
  DeckMessage as Msg,
  DeckReading,
} from "../../packages/deck/widgets/lf-deck.js";
import { sceneTest } from "./effect-test.mjs";

const waiting = (id) => ({
  waitingIds: [id],
  mark: "waiting",
  held: [{ id, state: "waiting", next_actor: "user", answered: false }],
});
const answered = {
  waitingIds: [],
  mark: "done",
  held: [{ id: "one", state: "ended", next_actor: null, answered: true }],
};
const withAgent = {
  waitingIds: [],
  mark: "agent",
  held: [{ id: "one", state: "waiting", next_actor: "agent", answered: false }],
};
// A reading of `cards`, with every question they hold by its id.
const readingOf = (cards) => ({
  cards,
  byId: new Map(cards.flatMap(({ held }) => held.map((item) => [item.id, item]))),
  count: "",
});
const reading = (first) =>
  readingOf([
    first,
    { ...answered, held: [{ ...answered.held[0], id: "two" }] },
    waiting("three"),
  ]);
// The deck holds a card by its key, here its id.
const at = (index) => (index === null ? null : `card-${index}`);
const makeCards = (count) =>
  Array.from({ length: count }, (_, index) => ({
    tag: "section",
    key: `card-${index}`,
    attrs: { id: `card-${index}` },
    children: [],
    view: true,
  }));

const tell = (story) =>
  Effect.gen(function* () {
    const s = yield* Story.make(Deck, {
      attrs: {},
      id: "deck",
      children: makeCards(3),
      activeView: null,
      readonly: false,
    });
    const [{ command }] = s.pending;
    assert.equal(command.name, "ShowDeckCards");
    assert.equal(command.args.next, 0);
    s.shared(DeckReading, reading(waiting("one")));
    s.resolve(command, Msg.ReadingChanged());
    story(s);
    s.expectNone();
  }).pipe(Effect.scoped, Effect.runSync);

const assertMoved = (s, next, reason) => {
  const move = s.model.move;
  assert.deepEqual([move.next, move.reason], [at(next), reason]);
  assert.equal(s.model.open, at(next));
  return move.id;
};

// The card a deck opens on, with the reading that then arrives: card 1 answered and
// card 2 waiting.
const opensOn = (activeView, first) =>
  Effect.gen(function* () {
    const s = yield* Story.make(Deck, {
      attrs: {},
      id: "deck",
      children: makeCards(3),
      activeView,
      readonly: false,
    });
    const [{ command }] = s.pending;
    assert.equal(command.args.next, first);
    s.shared(DeckReading, readingOf([answered, answered, waiting("three")]));
    s.resolve(command, Msg.ReadingChanged());
    for (const { command } of s.pending) s.resolve(command, Component.noop);
    return s.model.open;
  }).pipe(Effect.scoped, Effect.runSync);

test("A deck opens on the card its activeView names, answered or not, and else moves to the first card that waits", () => {
  assert.equal(opensOn("card-1", 1), at(1));
  assert.equal(opensOn(null, 0), at(2));
});

test("Forward and Back step through cards in authored order", () =>
  tell((s) => {
    // Card 1 is answered, yet Forward still steps to it in authored order.
    s.send(Msg.Forward());
    const first = assertMoved(s, 1, "step");
    assert.equal(s.model.move.rapid, false);
    // Another step before cooldown ends suppresses motion.
    s.send(Msg.Back());
    const second = assertMoved(s, 0, "back");
    assert.equal(s.model.move.rapid, true);
    assert.notEqual(first, second);
    // Stale cooldown is ignored; current cooldown re-enables deliberate motion.
    s.send(Msg.Cooled({ id: first }));
    assert.equal(s.model.cooling, true);
    s.send(Msg.Cooled({ id: second }));
    assert.equal(s.model.cooling, false);
  }));

test("A card moves only when an answer settles its wait", () =>
  tell((s) => {
    s.shared(DeckReading, reading(withAgent));
    assert.equal(s.model.move, null);
    s.shared(DeckReading, reading(answered));
    const id = assertMoved(s, 2, "answer");
    assert.equal(s.model.settling, true);
    s.shared(DeckReading, { ...reading(answered), count: "2" });
    assert.equal(s.model.move.id, id);
    s.send(Msg.Cooled({ id }));
    assert.equal(s.model.settling, false);
    s.send(Msg.FocusReady({ id }));
    const [{ command }] = s.pending;
    assert.equal(command.name, "leaf/Navigate");
    assert.deepEqual(command.args, { to: { work: "three" } });
    s.resolve(command, undefined);
  }));

test("A native reveal supersedes a move without starting motion for the reveal", () =>
  tell((s) => {
    s.send(Msg.Forward());
    const id = assertMoved(s, 1, "step");
    s.send(Msg.Revealed({ card: 2 }));
    assert.equal(s.model.open, at(2));
    assert.equal(s.model.move, null);
    assert.equal(s.model.settling, false);
    const [{ command }] = s.pending;
    assert.equal(command.name, "ShowDeckCards");
    assert.equal(command.args.route, "revealed");
    s.resolve(command, Component.noop);
    s.send(Msg.FocusReady({ id }));
    s.send(Msg.Cooled({ id }));
    assert.equal(s.model.open, at(2));
  }));

test("A prose-only card advances on reply, and an earlier answer never makes a later withdrawal advance", () => {
  const proseWaiting = {
    held: [],
    waitingIds: ["message:e1"],
    mark: "waiting",
  };
  const proseDone = { held: [], waitingIds: [], mark: "" };
  const twoWaiting = {
    held: [
      {
        id: "widget:a",
        state: "waiting",
        next_actor: "user",
        answered: false,
        answer: null,
      },
    ],
    waitingIds: ["widget:a", "message:b"],
    mark: "waiting",
  };
  const aAnsweredBWaiting = {
    held: [
      { id: "widget:a", state: "ended", answered: true, answer: { value: "keep" } },
    ],
    waitingIds: ["message:b"],
    mark: "waiting",
  };
  const bWithdrawn = {
    held: [
      { id: "widget:a", state: "ended", answered: true, answer: { value: "keep" } },
    ],
    waitingIds: [],
    mark: "done",
  };
  Effect.gen(function* () {
    const s = yield* Story.make(Deck, {
      attrs: {},
      id: "deck",
      children: makeCards(2),
      activeView: null,
      readonly: false,
    });
    s.shared(DeckReading, {
      cards: [proseWaiting, twoWaiting],
      byId: new Map([
        [
          "message:e1",
          { id: "message:e1", state: "waiting", next_actor: "user", answered: false },
        ],
        [
          "widget:a",
          { id: "widget:a", state: "waiting", next_actor: "user", answered: false },
        ],
        [
          "message:b",
          { id: "message:b", state: "waiting", next_actor: "user", answered: false },
        ],
      ]),
      count: "3 left to answer",
    });
    s.resolve(s.pending[0].command, Msg.ReadingChanged());
    // Prose-only card answered -> advances to card 1 and remembers prose card by card id.
    s.shared(DeckReading, {
      cards: [proseDone, twoWaiting],
      byId: new Map([
        ["message:e1", { id: "message:e1", state: "ended", answered: true }],
        [
          "widget:a",
          { id: "widget:a", state: "waiting", next_actor: "user", answered: false },
        ],
        [
          "message:b",
          { id: "message:b", state: "waiting", next_actor: "user", answered: false },
        ],
      ]),
      count: "2 left to answer",
    });
    const movedId = assertMoved(s, 1, "answer");

    // Card 1 starts with widget:a and message:b waiting. Answering widget:a narrows
    // waitedIds to ["message:b"] without advancing.
    s.shared(DeckReading, {
      cards: [proseDone, aAnsweredBWaiting],
      byId: new Map([
        ["message:e1", { id: "message:e1", state: "ended", answered: true }],
        ["widget:a", { id: "widget:a", state: "ended", answered: true }],
        [
          "message:b",
          { id: "message:b", state: "waiting", next_actor: "user", answered: false },
        ],
      ]),
      count: "1 left to answer",
    });
    assert.equal(s.model.move.id, movedId);
    assert.equal(s.model.open, at(1));
    assert.deepEqual(s.model.waitedIds, ["message:b"]);

    // Withdrawing message:b later (answered: false) must NOT advance even though
    // widget:a was answered earlier on the same card.
    s.shared(DeckReading, {
      cards: [proseDone, bWithdrawn],
      byId: new Map([
        ["message:e1", { id: "message:e1", state: "ended", answered: true }],
        ["widget:a", { id: "widget:a", state: "ended", answered: true }],
        ["message:b", { id: "message:b", state: "ended", answered: false }],
      ]),
      count: "Answered",
    });
    assert.equal(s.model.move.id, movedId);
    assert.equal(s.model.open, at(1));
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
      waitingIds: ["widget:c"],
      mark: "waiting",
    };
    const s = yield* Story.make(Deck, {
      attrs: {},
      id: "deck",
      children: makeCards(2),
      activeView: null,
      readonly: false,
    });
    s.shared(DeckReading, {
      cards: [
        {
          held: [rec("widget:a", "user", "waiting", false)],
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
    });
    s.resolve(s.pending[0].command, Msg.ReadingChanged());
    // Widget A passes to agent while message B still waits on user: keep A tracked.
    s.shared(DeckReading, {
      cards: [
        {
          held: [rec("widget:a", "agent", "waiting", false)],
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
    });
    assert.deepEqual(s.model.waitedIds, ["widget:a", "message:b"]);
    assert.equal(s.model.move, null);

    // Answer B while A is still with agent -> B leaves waitedIds, A stays tracked.
    s.shared(DeckReading, {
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
        ["message:b", rec("message:b", null, "ended", true)],
        ["widget:c", rec("widget:c", "user", "waiting", false)],
      ]),
      count: "1 left to answer",
    });
    assert.deepEqual(s.model.waitedIds, ["widget:a"]);
    assert.equal(s.model.move, null);

    // Now answer A -> card settles and advances to card 1.
    s.shared(DeckReading, {
      cards: [
        {
          held: [rec("widget:a", null, "ended", true)],
          waitingIds: [],
          mark: "done",
        },
        waitingCard1,
      ],
      byId: new Map([
        ["widget:a", rec("widget:a", null, "ended", true)],
        ["message:b", rec("message:b", null, "ended", true)],
        ["widget:c", rec("widget:c", "user", "waiting", false)],
      ]),
      count: "1 left to answer",
    });
    assertMoved(s, 1, "answer");
  }).pipe(Effect.scoped, Effect.runSync);
});

test("Deck Jump and Review move between cards and Summary with matching direction", () =>
  tell((s) => {
    // Jumping to the already-open card is a no-op.
    s.send(Msg.Jump({ card: 0 }));
    assert.equal(s.model.move, null);

    // Jumping ahead uses forward step direction.
    s.send(Msg.Jump({ card: 2 }));
    assertMoved(s, 2, "step");

    // Jumping to an earlier card uses back direction.
    s.send(Msg.Jump({ card: 0 }));
    assertMoved(s, 0, "back");

    // Jumping directly to Summary (card: null) moves forward to open === null.
    s.send(Msg.Jump({ card: null }));
    const summaryId = assertMoved(s, null, "step");

    // Forward is a no-op on Summary; Review jumps to the first waiting card.
    s.send(Msg.Forward());
    assert.equal(s.model.move.id, summaryId);
    s.send(Msg.Review());
    assertMoved(s, 0, "step");

    // Jumping from Summary into a specific card opens that card.
    s.send(Msg.Jump({ card: null }));
    assertMoved(s, null, "step");
    s.send(Msg.Jump({ card: 1 }));
    assertMoved(s, 1, "step");
  }));

test("A full pass skips ahead, reviews remaining cards, steps back from Summary, and reviews from the start", () =>
  Effect.gen(function* () {
    const done = (id) => ({
      waitingIds: [],
      mark: "done",
      held: [{ id, state: "ended", next_actor: null, answered: true }],
    });
    const s = yield* Story.make(Deck, {
      attrs: {},
      id: "deck",
      children: makeCards(3),
      activeView: null,
      readonly: false,
    });
    s.shared(
      DeckReading,
      readingOf([waiting("store"), waiting("beta"), waiting("notes")]),
    );
    s.resolve(s.pending[0].command, Msg.ReadingChanged());
    assert.equal(s.model.open, at(0));

    // Answer card 0 -> advances to card 1; Forward skips card 1 to card 2.
    s.shared(
      DeckReading,
      readingOf([done("store"), waiting("beta"), waiting("notes")]),
    );
    assertMoved(s, 1, "answer");
    s.send(Msg.Forward());
    assertMoved(s, 2, "step");

    // Answer card 2 -> no waiting card after it, so lands on Summary (`open === null`).
    s.shared(DeckReading, readingOf([done("store"), waiting("beta"), done("notes")]));
    assertMoved(s, null, "answer");

    // Review jumps to remaining waiting card 1; Back/Forward walk authored order.
    s.send(Msg.Review());
    assertMoved(s, 1, "step");
    s.send(Msg.Back());
    assertMoved(s, 0, "back");
    s.send(Msg.Forward());
    assertMoved(s, 1, "step");
    s.send(Msg.Forward());
    assertMoved(s, 2, "step");
    s.send(Msg.Back());
    assertMoved(s, 1, "back");

    // Answer card 1 -> Summary: FocusReady focuses the "Review from the start" button;
    // Back from Summary steps back through answered cards (2 then 1).
    s.shared(DeckReading, readingOf([done("store"), done("beta"), done("notes")]));
    const toEnd = assertMoved(s, null, "answer");
    s.send(Msg.FocusReady({ id: toEnd }));
    assert.equal(s.pending.length, 1);
    assert.match(JSON.stringify(s.pending[0].command), /Deck\.again/);
    s.resolve(s.pending[0].command, Component.noop);
    s.send(Msg.Back());
    const backToLast = assertMoved(s, 2, "back");
    s.send(Msg.FocusReady({ id: backToLast }));
    assert.equal(s.pending[0].command.name, "leaf/Navigate");
    assert.deepEqual(s.pending[0].command.args, { to: { work: "notes" } });
    s.resolve(s.pending[0].command, undefined);
    s.send(Msg.Back());
    assertMoved(s, 1, "back");

    s.send(Msg.Jump({ card: null }));
    assertMoved(s, null, "step");
    s.send(Msg.Review());
    assertMoved(s, 0, "step");
    s.send(Msg.Forward());
    assertMoved(s, 1, "step");
    s.send(Msg.Forward());
    assertMoved(s, 2, "step");
    s.send(Msg.Forward());
    assertMoved(s, null, "step");
    s.expectNone();
  }).pipe(Effect.scoped, Effect.runSync));

test("Summary labels Review from the start and keeps ArrowLeft stepping back through answered cards", () => {
  const done = (id) => ({
    waitingIds: [],
    mark: "done",
    held: [{ id, state: "ended", next_actor: null, answered: true }],
  });
  sceneTest(
    Deck,
    {
      id: "deck",
      attrs: {},
      children: makeCards(3),
      activeView: null,
      readonly: false,
    },
    (s) => {
      const ackWatch = () => {
        if (s.view.mount) s.expectMount(s.view.mount);
      };
      const deckScope = () =>
        Scene.children(s.view, KeyScopeRows).find((child) => child.props?.scope)?.props
          .scope;
      const againText = () => Locator.textOf(s.get(Locator.className("lf-deck-again")));

      s.shared(ScopeBindings, {});
      s.shared(AdvertisesKeys, true);
      s.shared(
        DeckReading,
        readingOf([waiting("store"), waiting("beta"), waiting("notes")]),
      );
      s.resolve(s.pending[0].command, Msg.ReadingChanged());
      ackWatch();

      // With one card remaining, Summary offers "Review 1 remaining card".
      s.shared(DeckReading, readingOf([done("store"), waiting("beta"), done("notes")]));
      s.click(Locator.className("lf-deck-summary"));
      ackWatch();
      assert.equal(againText(), "Review 1 remaining card");

      // Once all cards are answered, Summary offers "Review from the start" and keeps
      // ArrowLeft (`deck.back`) live to step back into the answered cards.
      s.shared(DeckReading, readingOf([done("store"), done("beta"), done("notes")]));
      ackWatch();
      assert.equal(againText(), "Review from the start");
      const backRow = deckScope().rows.find(({ command }) => command === "deck.back");
      assert.deepEqual(backRow.keys, ["ArrowLeft"]);
      assert.equal(backRow.does, "runs");

      const keysChild = Scene.children(s.view, KeyScopeRows)[0];
      s.childEmit(keysChild.component, keysChild.key, {
        _tag: "Pressed",
        command: "deck.back",
        binding: "ArrowLeft",
      });
      ackWatch();
      assert.equal(
        s.get(Locator.className("lf-deck-summary")).attrs["aria-pressed"],
        "false",
      );
      assert.equal(s.get(Locator.attr("id", "card-2")).attrs.hidden, undefined);

      // Stepping back again reaches the previous answered card (card 1).
      const keysChild2 = Scene.children(s.view, KeyScopeRows)[0];
      s.childEmit(keysChild2.component, keysChild2.key, {
        _tag: "Pressed",
        command: "deck.back",
        binding: "ArrowLeft",
      });
      ackWatch();
      assert.equal(s.get(Locator.attr("id", "card-1")).attrs.hidden, undefined);
    },
  );
});

test("A revision that reorders or removes cards keeps the reader on their card or its successor", () => {
  const named = (...keys) =>
    keys.map((key) => ({
      tag: "section",
      key,
      attrs: { id: key },
      children: [],
      view: true,
    }));
  const cases = [
    ["reordered", "notes", ["store", "notes", "beta"], false],
    ["removed", "beta", ["store", "docs", "notes"], true],
    ["removed-in-its-place", "beta", ["store", "notes", "docs"], true],
    ["removed-last", "docs", ["store", "beta", "notes"], true],
  ];
  for (const [label, on, revised, moved] of cases) {
    Effect.gen(function* () {
      const initial = ["store", "beta", "notes", "docs"];
      const baseProps = {
        attrs: {},
        id: "deck",
        children: named(...initial),
        activeView: null,
        readonly: false,
      };
      const s = yield* Story.make(Deck, baseProps);
      s.shared(DeckReading, readingOf(initial.map((id) => waiting(id))));
      s.resolve(s.pending[0].command, Msg.ReadingChanged());
      s.send(Msg.Jump({ card: initial.indexOf(on) }));
      assert.equal(s.model.open, on, label);

      s.props({ ...baseProps, children: named(...revised) });
      assert.equal(s.model.open, "notes", label);
      if (moved) {
        const [{ command }] = s.pending;
        assert.equal(command.name, "ShowDeckCards", label);
        assert.deepEqual(
          command.args,
          { next: revised.indexOf("notes"), route: "waiting" },
          label,
        );
        s.resolve(command, Component.noop);
      }
      s.expectNone();
    }).pipe(Effect.scoped, Effect.runSync);
  }
});
