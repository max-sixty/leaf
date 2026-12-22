/* The board's update as a story (`Story`, effect/ui/testing): what a grab, its steps,
   a drop, a pointer's drag and a phone's button ask of Leaf and of the widget a card
   shows, and where the board holds the card meanwhile, with no page or Leaf behind
   them. `Follow` answers with the slot each test names under the pointer. Placing the
   cards, the slot a page puts under a pointer, the keys on a page and where a move
   leaves the user are the browser suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { Announce, RecordAction } from "/runtime/effect-widget.js";
import {
  Board,
  BoardMessage,
  ChooseShown,
  Follow,
  KeepPointer,
  LeaveCards,
  Rest,
  StandOnGrip,
} from "../../packages/default/widgets/lf-board.js";

/** @param {Record<string, string[]>} value */
const reading = (value) => ({
  move: {
    available: true,
    value,
    ranks: Object.fromEntries(
      Object.values(value).flatMap((cards) => cards.map((id, i) => [id, "abc"[i]])),
    ),
  },
});

/** @param {string} id @param {object} [more] */
const card = (id, more = {}) => ({ id, title: id, shows: null, choice: null, ...more });

/** @param {any[]} columns @param {any[]} cards */
const boardChildren = (columns, cards) =>
  columns.map((col, ci) => ({
    tag: "lf-column",
    key: col.id,
    attrs: { id: col.id, label: col.label, ...(col.value ? { value: col.value } : {}) },
    children:
      ci === 0
        ? cards.map((c) => ({
            tag: "lf-card",
            key: c.id,
            attrs: { id: c.id, label: c.title, ...(c.shows ? { for: c.shows } : {}) },
            children: [],
          }))
        : [],
  }));

const defaultColumns = [
  { id: "todo", label: "Todo", value: "" },
  { id: "doing", label: "Doing", value: "next" },
  { id: "done", label: "Done", value: "later" },
];
const defaultCards = [card("heater"), card("baffle"), card("camera")];

const makeProps = (given = {}) => {
  const columns = given.columns ?? defaultColumns;
  const cards = given.cards ?? defaultCards;
  return {
    id: "board",
    attrs: { id: "board" },
    exhibit: given.exhibit ?? false,
    children: boardChildren(columns, cards),
    state:
      given.state ??
      reading({ todo: ["heater", "baffle"], doing: ["camera"], done: [] }),
  };
};

const props = makeProps();

/** @param {object} given @param {(s: any) => void} story */
const tell = (given, story) =>
  Effect.gen(function* () {
    const s = yield* Story.make(Board, makeProps(given));
    for (const c of given.cards ?? []) {
      if (c.shows && c.choice !== undefined)
        s.send(BoardMessage.CardChoice({ card: c.id, choice: c.choice }));
    }
    story(s);
  }).pipe(Effect.scoped, Effect.runSync);

const said = (/** @type {string} */ words) => Announce.make({ words });
const step = (column = 0, row = 0, crosses = false) =>
  BoardMessage.PressedStep({ column, row, crosses });
const at = (x = 0, y = 0) => ({ x, y });
/** A mouse's press on `card`'s grip at `point`. */
const press = (/** @type {string} */ card, point = at(), more = {}) =>
  BoardMessage.PressedGrip({ card, at: point, pointer: 1, touch: false, ...more });
/** The pointer moves to `point`, over `to`; where it drags a card, `Follow` says so. */
const pointer = (/** @type {any} */ s, point = at(), /** @type {any} */ to = null) => {
  const dragged = Boolean(s.model.drag?.pointer);
  s.send(BoardMessage.MovedPointer({ at: point }));
  if (!s.model.drag?.pointer) return s;
  if (!dragged) s.resolve(LeaveCards, Component.noop);
  const { placement } = s.model.drag;
  s.resolve(Follow, BoardMessage.Followed({ to, edge: false }));
  if (s.model.drag.placement !== placement) s.resolve(KeepPointer, Component.noop);
  return s;
};
/** The pointer lets go over `to`. */
const release = (/** @type {any} */ s, /** @type {any} */ to = null) => {
  s.send(BoardMessage.ReleasedPointer({ at: at() }));
  if (s.model.drag?.pointer)
    s.resolve(Follow, BoardMessage.Released({ to })).resolve(
      StandOnGrip,
      Component.noop,
    );
  return s;
};

/** Grab `id` by its keys, past the announcement of where it starts and its keys. */
const grab = (
  /** @type {any} */ s,
  /** @type {string} */ id,
  /** @type {string} */ words,
) =>
  s
    .send(BoardMessage.PressedGrab({ card: id }))
    .expectExact(Announce.make({ words, keys: true }))
    .resolve(Announce, Component.noop);

test("a keyboard grab carried to the next column records one ranked move", () =>
  tell({}, (s) => {
    grab(s, "baffle", "baffle grabbed — Todo, position 2 of 2");
    s.send(step(1))
      .expectExact(said("baffle — Doing, position 2 of 2"))
      .resolve(Announce, Component.noop);
    assert.deepEqual(s.model.drag.placement.doing, ["camera", "baffle"]);
    s.send(BoardMessage.PressedDrop())
      .expectExact(
        RecordAction.make({
          verb: "move",
          detail: { unit: "baffle", value: "doing", rank: "b" },
          says: "Moved to Doing",
        }),
      )
      .resolve(RecordAction, BoardMessage.CompletedRecordAction());
    assert.equal(s.model.drag, null);
  }));

test("a card dropped where it was grabbed records nothing", () =>
  tell({}, (s) => {
    grab(s, "heater", "heater grabbed — Todo, position 1 of 2");
    s.send(step(0, 1))
      .expectExact(said("heater — Todo, position 2 of 2"))
      .resolve(Announce, Component.noop);
    s.send(step(0, -1))
      .expectExact(said("heater — Todo, position 1 of 2"))
      .resolve(Announce, Component.noop);
    s.send(BoardMessage.PressedDrop());
    assert.equal(s.model.drag, null);
  }));

test("a row step past a column's end enters the next column only where it stands there", () =>
  tell({}, (s) => {
    grab(s, "camera", "camera grabbed — Doing, position 1 of 1");
    s.send(step(0, 1));
    assert.deepEqual(s.model.drag.placement.doing, ["camera"]);
    s.send(step(0, 1, true))
      .expectExact(said("camera — Done, position 1 of 1"))
      .resolve(Announce, Component.noop);
    s.send(step(0, -1, true))
      .expectExact(said("camera — Doing, position 1 of 1"))
      .resolve(Announce, Component.noop);
    s.send(step(0, -1, true))
      .expectExact(said("camera — Todo, position 3 of 3"))
      .resolve(Announce, Component.noop);
  }));

test("Escape puts the card back, and so does leaving its grip", () =>
  tell({}, (s) => {
    grab(s, "heater", "heater grabbed — Todo, position 1 of 2");
    s.send(step(1))
      .expectExact(said("heater — Doing, position 1 of 2"))
      .resolve(Announce, Component.noop);
    s.send(BoardMessage.PressedCancel())
      .expectExact(said("heater — move cancelled"))
      .resolve(Announce, Component.noop);
    assert.equal(s.model.drag, null);
    grab(s, "heater", "heater grabbed — Todo, position 1 of 2");
    s.send(BoardMessage.LeftGrip())
      .expectExact(said("heater — move cancelled"))
      .resolve(Announce, Component.noop);
    assert.equal(s.model.drag, null);
  }));

test("nothing grabs while the board's move is unavailable", () =>
  tell(
    {
      state: {
        move: {
          ...reading({ todo: ["heater"], doing: [], done: [] }).move,
          available: false,
        },
      },
    },
    (s) => {
      s.send(BoardMessage.PressedGrab({ card: "heater" }));
      s.send(press("heater", at()));
      pointer(s, at(0, 40));
      assert.equal(s.model.drag, null);
    },
  ));

test("a pointer's press drags once it moves past a few pixels, and records where it ends", () =>
  tell({}, (s) => {
    s.send(press("heater", at(100, 100)));
    pointer(s, at(102, 101));
    assert.equal(s.model.drag, null, "a press that stays put stays a press");
    pointer(s, at(140, 100), { column: "doing", index: 0 });
    assert.deepEqual(s.model.drag.placement.doing, ["heater", "camera"]);
    assert.deepEqual(s.model.drag.pointer.at, at(140, 100));
    // Over no column that takes the card, it stays where it was last put.
    pointer(s, at(400, 100));
    assert.deepEqual(s.model.drag.placement.doing, ["heater", "camera"]);
    release(s)
      .expectExact(
        RecordAction.make({
          verb: "move",
          detail: { unit: "heater", value: "doing", rank: "9" },
          says: "Moved to Doing",
        }),
      )
      .resolve(RecordAction, BoardMessage.CompletedRecordAction());
  }));

test("a finger drags only once it has rested on the grip, so a swipe that starts there moves nothing", () =>
  tell({}, (s) => {
    s.send(press("heater", at(), { touch: true })).keepPending(Rest);
    pointer(s, at(0, 40), { column: "done", index: 0 });
    assert.equal(s.model.drag, null);
    assert.equal(s.model.press, null, "the swipe lets the press go");
    s.resolve(Rest, BoardMessage.Rested({ pointer: 1 }));
    s.send(press("heater", at(), { touch: true })).keepPending(Rest);
    pointer(s, at(1, 1));
    s.resolve(Rest, BoardMessage.Rested({ pointer: 1 }));
    pointer(s, at(0, 40), { column: "done", index: 0 });
    assert.deepEqual(s.model.drag.placement.done, ["heater"]);
  }));

test("a drop ranks the card among the neighbours the user saw, though another tab moved one meanwhile", () =>
  tell({}, (s) => {
    grab(s, "heater", "heater grabbed — Todo, position 1 of 2");
    s.send(step(1))
      .expectExact(said("heater — Doing, position 1 of 2"))
      .resolve(Announce, Component.noop);
    s.send(step(0, 1))
      .expectExact(said("heater — Doing, position 2 of 2"))
      .resolve(Announce, Component.noop);
    // Another tab puts baffle ahead of camera and camera at the column's end; the user
    // still sees heater after camera, ranked as camera stood.
    s.props({
      ...props,
      state: {
        move: {
          available: true,
          value: { todo: ["heater"], doing: ["baffle", "camera"], done: [] },
          ranks: { heater: "a", baffle: "a", camera: "z" },
        },
      },
    });
    assert.deepEqual(s.model.drag.placement.doing, ["camera", "heater"]);
    s.send(BoardMessage.PressedDrop())
      .expectExact(
        RecordAction.make({
          verb: "move",
          detail: { unit: "heater", value: "doing", rank: "b" },
          says: "Moved to Doing",
        }),
      )
      .resolve(RecordAction, BoardMessage.CompletedRecordAction());
  }));

test("a press on a grip whose card can't move leaves a grab of another card standing", () =>
  tell(
    { cards: [card("heater"), card("rail", { shows: "rail-choice", choice: null })] },
    (s) => {
      grab(s, "heater", "heater grabbed — Todo, position 1 of 2");
      s.send(press("rail", at()));
      assert.equal(s.model.drag.card, "heater");
      assert.equal(s.model.press, null);
    },
  ));

test("a drag that ends where it began records nothing, and a cancelled one puts the card back", () =>
  tell({}, (s) => {
    s.send(press("heater", at()));
    pointer(s, at(0, 40), { column: "done", index: 0 });
    pointer(s, at(0, 0), { column: "todo", index: 0 });
    release(s);
    assert.equal(s.model.drag, null);
    s.send(press("heater", at()));
    pointer(s, at(0, 40), { column: "done", index: 0 });
    s.send(BoardMessage.CancelledPointer())
      .expectExact(
        said("heater — move cancelled"),
        StandOnGrip.make({ card: "heater" }),
      )
      .resolve(Announce, Component.noop)
      .resolve(StandOnGrip, Component.noop);
    assert.equal(s.model.drag, null);
    // A release after Escape has ended the drag records nothing.
    release(s);
  }));

test("a second drag begun before the first drop's frame keeps the keys off the first card", () =>
  tell({}, (s) => {
    s.send(press("heater"));
    pointer(s, at(0, 40));
    s.send(BoardMessage.CancelledPointer())
      .resolve(Announce, Component.noop)
      .keepPending(StandOnGrip);
    s.send(press("baffle"));
    assert.deepEqual(pointer(s, at(0, 40)).pending, []);
  }));

test("a tap on a phone's button takes focus off the board, then moves the card", () =>
  tell({}, (s) => {
    const to = { card: "heater", column: "done" };
    s.send(BoardMessage.TappedDestination(to))
      .expectExact(LeaveCards.make())
      .resolve(LeaveCards, Component.noop)
      .resolve(RecordAction, BoardMessage.CompletedRecordAction());
  }));

test("a drag of the grabbed card carries its steps into one move; a press on another lets the grab go", () =>
  tell({}, (s) => {
    grab(s, "heater", "heater grabbed — Todo, position 1 of 2");
    s.send(step(1))
      .expectExact(said("heater — Doing, position 1 of 2"))
      .resolve(Announce, Component.noop);
    s.send(press("heater", at()));
    pointer(s, at(0, 40), { column: "done", index: 0 });
    release(s, { column: "done", index: 0 })
      .expectExact(
        RecordAction.make({
          verb: "move",
          detail: { unit: "heater", value: "done", rank: "i" },
          says: "Moved to Done",
        }),
      )
      .resolve(RecordAction, BoardMessage.CompletedRecordAction());
    grab(s, "baffle", "baffle grabbed — Todo, position 2 of 2");
    s.send(press("camera", at()))
      .expectExact(said("baffle — move cancelled"))
      .resolve(Announce, Component.noop);
    assert.equal(s.model.drag, null);
    assert.equal(s.model.press.card, "camera");
  }));

test("a phone's button moves the card to the end of its column", () =>
  tell({}, (s) => {
    s.send(BoardMessage.PressedDestination({ card: "heater", column: "doing" }))
      .expectExact(
        RecordAction.make({
          verb: "move",
          detail: { unit: "heater", value: "doing", rank: "b" },
          says: "Moved to Doing",
        }),
      )
      .resolve(RecordAction, BoardMessage.CompletedRecordAction());
  }));

const choice = (/** @type {string} */ value) => ({
  value,
  options: [
    { value: "next", label: "Next" },
    { value: "soon", label: "Soon" },
    { value: "soon", label: "Sooner" },
  ],
  disabled: false,
});

test("a card showing a choice asks its owner for the column's value, past a column two options name", () =>
  tell(
    {
      columns: [
        { id: "todo", label: "Todo", value: "" },
        { id: "soon", label: "Soon", value: "soon" },
        { id: "doing", label: "Doing", value: "next" },
      ],
      cards: [card("rail", { shows: "rail-choice", choice: choice("") })],
      state: reading({ todo: ["rail"], soon: [], doing: [] }),
    },
    (s) => {
      grab(s, "rail", "rail grabbed — Todo, position 1 of 1");
      s.send(step(1))
        .expectExact(said("rail — Doing, position 1 of 1"))
        .resolve(Announce, Component.noop);
      // Dropping asks the owner for the column's value through `--choose`.
      s.send(BoardMessage.PressedDrop())
        .expectExact(
          ChooseShown.make({
            shows: "rail-choice",
            value: "next",
            words: "Moved “rail” to Doing",
          }),
        )
        .resolve(ChooseShown, Component.noop);
    },
  ));

test("a card showing a choice stands where the choice puts it, whatever the board's moves say", () =>
  tell(
    {
      cards: [card("rail", { shows: "rail-choice", choice: choice("next") })],
      state: reading({ todo: ["rail"], doing: [], done: [] }),
    },
    (s) => {
      grab(s, "rail", "rail grabbed — Doing, position 1 of 1");
      assert.deepEqual(s.model.drag.placement, { todo: [], doing: ["rail"], done: [] });
    },
  ));

test("board card placement and drag/press invariants hold across every gesture interleaving", () => {
  const columnIds = new Set(defaultColumns.map((c) => c.id));
  const cardIds = defaultCards.map((c) => c.id).sort();
  const explored = Story.explore(Board, props, {
    messages: [
      BoardMessage.PressedGrab({ card: "heater" }),
      step(1),
      step(0, 1, true),
      BoardMessage.PressedDrop(),
      BoardMessage.PressedCancel(),
      BoardMessage.LeftGrip(),
      press("heater", at(10, 10)),
      press("baffle", at(10, 10)),
      BoardMessage.MovedPointer({ at: at(60, 10) }),
      BoardMessage.ReleasedPointer({ at: at(60, 10) }),
      BoardMessage.CancelledPointer(),
      BoardMessage.PressedDestination({ card: "heater", column: "done" }),
    ],
    commands: [
      [Announce, { success: () => [Component.noop] }],
      [LeaveCards, { success: () => [Component.noop] }],
      [KeepPointer, { success: () => [Component.noop] }],
      [StandOnGrip, { success: () => [Component.noop] }],
      [
        Follow,
        {
          success: (/** @type {any} */ { release }) =>
            release
              ? [BoardMessage.Released({ to: { column: "doing", index: 0 } })]
              : [
                  BoardMessage.Followed({
                    to: { column: "doing", index: 0 },
                    edge: false,
                  }),
                ],
        },
      ],
      [
        RecordAction,
        {
          success: () => [BoardMessage.CompletedRecordAction()],
        },
      ],
    ],
    invariant: ({ model, pending }) => {
      if (model.drag !== null) {
        const placed = Object.values(model.drag.placement).flat().sort();
        assert.deepEqual(placed, cardIds, "drag never drops or duplicates a card");
        assert.ok(
          cardIds.includes(model.drag.card),
          "dragged card belongs to the board",
        );
      }
      if (model.drag !== null && model.press !== null) {
        assert.equal(
          model.press.card,
          model.drag.card,
          "a pending press coexists only with a keyboard grab of the same card",
        );
        assert.equal(
          model.drag.pointer,
          null,
          "an active pointer drag never holds a second pending press",
        );
      }
      for (const { command } of pending) {
        if (command.name === RecordAction.key) {
          assert.ok(
            columnIds.has(command.args.detail.value),
            "recorded move targets a declared column",
          );
          assert.equal(typeof command.args.detail.rank, "string");
          assert.ok(command.args.detail.rank.length > 0);
        }
      }
    },
    depth: 4,
  });
  assert.ok(explored.states > 50, `explored ${explored.states} board states`);
});
