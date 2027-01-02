/* The board's update as a story (`Story`, effect/ui/testing): what a grab, its steps,
   a drop, a pointer's drag and a phone's button ask of Leaf and of the widget a card
   shows, and where the board holds the card meanwhile, with no page or Leaf behind
   them. Each test sends what `Sortable` tells of a drag. Placing the cards, the slot a
   page puts under a pointer, the keys on a page and where a move leaves the user are the
   browser suite's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Scene, Story } from "effect/ui/testing";
import { Component, Effect } from "/vendor/effect-ui.js";
import { Announce, Invoke, RecordAction } from "/runtime/leaf.js";
import { AdvertisesKeys, ScopeBindings } from "/runtime/dom/keyboard/shown-keys.js";
import { Board, BoardMessage } from "../../packages/default/widgets/lf-board.js";
import { BoardCardShare, Card } from "../../packages/default/widgets/lf-card.js";
import { sceneTest } from "./effect-test.mjs";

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
    readonly: given.readonly ?? false,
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
const place = (/** @type {string} */ list, index = 0) => ({ list, index });
/** What `Sortable` tells of a drag of `id` from its place in the page, `from`: it starts,
 *  is over each slot, and is let go, over the last of them or, with none, where a drop
 *  would move nothing. */
const drag = (/** @type {any} */ s, /** @type {string} */ id, from = place("todo")) => {
  const tell = (/** @type {any} */ event) =>
    s.send(BoardMessage.Dragged({ event: { id, ...event } }));
  let /** @type {any} */ to = null;
  tell({ _tag: "Started", from });
  return {
    over: (/** @type {string} */ list, index = 0) => {
      to = place(list, index);
      tell({ _tag: "Over", to });
    },
    out: () => {
      to = null;
      tell({ _tag: "Out" });
    },
    release: () => tell(to ? { _tag: "Dropped", from, to } : { _tag: "Cancelled" }),
    escape: () => tell({ _tag: "Cancelled" }),
  };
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
    assert.deepEqual(s.model.drag.to, { column: "doing", index: 1 });
    s.send(BoardMessage.PressedDrop())
      .expectExact(
        RecordAction.make({
          verb: "move",
          detail: { unit: "baffle", value: "doing", rank: "b" },
          summary: "Moved to Doing",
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
    s.send(BoardMessage.PressedDrop())
      .expectExact(said("heater — move cancelled"))
      .resolve(Announce, Component.noop);
    assert.equal(s.model.drag, null);
  }));

test("a row step past a column's end enters the next column only where it stands there", () =>
  tell({}, (s) => {
    grab(s, "camera", "camera grabbed — Doing, position 1 of 1");
    s.send(step(0, 1));
    assert.deepEqual(s.model.drag.to, { column: "doing", index: 0 });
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
      drag(s, "heater");
      assert.equal(s.model.drag, null);
    },
  ));

test("a pointer's drag records where it ends, and nothing outside every column", () =>
  tell({}, (s) => {
    let hand = drag(s, "heater");
    hand.over("doing");
    assert.deepEqual(s.model.drag.to, { column: "doing", index: 0 });
    hand.out();
    assert.equal(s.model.drag.to, null);
    hand
      .release()
      .expectExact(said("heater — move cancelled"))
      .resolve(Announce, Component.noop);
    assert.equal(s.model.drag, null);
    hand = drag(s, "heater");
    hand.over("doing");
    hand
      .release()
      .expectExact(
        RecordAction.make({
          verb: "move",
          detail: { unit: "heater", value: "doing", rank: "9" },
          summary: "Moved to Doing",
        }),
      )
      .resolve(RecordAction, BoardMessage.CompletedRecordAction());
  }));

test("a drop ranks the card among the neighbors the user saw, though another tab moved one meanwhile", () =>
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
    assert.deepEqual(s.model.drag.placement.doing, ["camera"]);
    s.send(BoardMessage.PressedDrop())
      .expectExact(
        RecordAction.make({
          verb: "move",
          detail: { unit: "heater", value: "doing", rank: "b" },
          summary: "Moved to Doing",
        }),
      )
      .resolve(RecordAction, BoardMessage.CompletedRecordAction());
  }));

test("a cancelled drag records nothing", () =>
  tell({}, (s) => {
    const hand = drag(s, "heater");
    hand.over("done");
    hand
      .escape()
      .expectExact(said("heater — move cancelled"))
      .resolve(Announce, Component.noop);
    assert.equal(s.model.drag, null);
  }));

test("a drag of the grabbed card carries on from where the keys put it, as one move", () =>
  tell({}, (s) => {
    grab(s, "heater", "heater grabbed — Todo, position 1 of 2");
    s.send(step(1))
      .expectExact(said("heater — Doing, position 1 of 2"))
      .resolve(Announce, Component.noop);
    const hand = drag(s, "heater", place("doing"));
    assert.deepEqual(s.model.drag.placement.doing, ["heater", "camera"]);
    hand.over("done");
    hand
      .release()
      .expectExact(
        RecordAction.make({
          verb: "move",
          detail: { unit: "heater", value: "done", rank: "i" },
          summary: "Moved to Done",
        }),
      )
      .resolve(RecordAction, BoardMessage.CompletedRecordAction());
  }));

test("a cancelled drag of the grabbed card undoes what the keys did", () =>
  tell({}, (s) => {
    grab(s, "heater", "heater grabbed — Todo, position 1 of 2");
    s.send(step(1))
      .expectExact(said("heater — Doing, position 1 of 2"))
      .resolve(Announce, Component.noop);
    drag(s, "heater", place("doing"))
      .escape()
      .expectExact(said("heater — move cancelled"))
      .resolve(Announce, Component.noop);
    assert.equal(s.model.drag, null);
  }));

test("a phone's button moves the card to the end of its column", () =>
  tell({}, (s) => {
    s.send(BoardMessage.PressedDestination({ card: "heater", column: "doing" }))
      .expectExact(
        RecordAction.make({
          verb: "move",
          detail: { unit: "heater", value: "doing", rank: "b" },
          summary: "Moved to Doing",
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
          Invoke.make({
            to: "rail-choice",
            command: "--choose",
            value: "next",
            label: "Moved “rail” to Doing",
          }),
        )
        .resolve(Invoke, Component.noop);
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
      s.send(BoardMessage.PressedCancel()).resolve(Announce, Component.noop);
      // A later board move on the log cannot displace a card whose choice places it.
      s.props(
        makeProps({
          cards: [card("rail", { shows: "rail-choice", choice: choice("next") })],
          state: reading({ todo: [], doing: [], done: ["rail"] }),
        }),
      );
      grab(s, "rail", "rail grabbed — Doing, position 1 of 1");
      assert.deepEqual(s.model.drag.placement, { todo: [], doing: ["rail"], done: [] });
      s.send(BoardMessage.PressedCancel()).resolve(Announce, Component.noop);
      // A pointer changes only its column: "later" isn't a value one option carries.
      drag(s, "rail", place("doing")).over("done");
      assert.equal(s.model.drag.to, null);
    },
  ));

test("a choice naming no column or no unique destination stands with the undecided and enables moves once placed", () => {
  // Choice naming a value no column carries ("someday") or empty ("") stands in the
  // undecided column (`value: ""`).
  const allAmbiguous = (/** @type {string} */ value) => ({
    value,
    options: [
      { value: "next", label: "Now" },
      { value: "next", label: "Soon" },
      { value: "later", label: "Q3" },
      { value: "later", label: "Q4" },
    ],
    disabled: false,
  });
  tell(
    {
      cards: [
        card("rail", {
          shows: "rail-choice",
          choice: {
            value: "someday",
            options: [
              { value: "next", label: "Next" },
              { value: "later", label: "Later" },
              { value: "someday", label: "Someday" },
            ],
            disabled: false,
          },
        }),
        card("pager", { shows: "pager-choice", choice: allAmbiguous("") }),
      ],
      state: reading({ todo: [], doing: ["rail", "pager"], done: [] }),
    },
    (s) => {
      // `rail` stands in Todo (undecided) because no column carries "someday".
      grab(s, "rail", "rail grabbed — Todo, position 1 of 2");
      assert.deepEqual(s.model.drag.placement, {
        todo: ["rail", "pager"],
        doing: [],
        done: [],
      });
      s.send(BoardMessage.PressedCancel()).resolve(Announce, Component.noop);

      // `pager` in Todo cannot grab while every other column has two options naming it.
      s.send(BoardMessage.PressedGrab({ card: "pager" }));
      assert.equal(s.model.drag, null);

      // Once `pager` picks an option naming Doing, it stands in Doing and can move back
      // to Todo (undecided), while still refusing Done (two options name "later").
      s.send(BoardMessage.CardChoice({ card: "pager", choice: allAmbiguous("next") }));
      grab(s, "pager", "pager grabbed — Doing, position 1 of 1");
      s.send(step(1));
      assert.deepEqual(s.model.drag.to, { column: "doing", index: 0 });
      s.send(step(-1))
        .expectExact(said("pager — Todo, position 2 of 2"))
        .resolve(Announce, Component.noop);
      s.send(BoardMessage.PressedDrop())
        .expectExact(
          Invoke.make({
            to: "pager-choice",
            command: "--choose",
            value: "",
            label: "Moved “pager” to Todo",
          }),
        )
        .resolve(Invoke, Component.noop);
    },
  );
});

test("Board buildFaces computes offered destinations and movable state for choice-bound cards", () => {
  const allAmbiguous = (/** @type {string} */ value) => ({
    value,
    options: [
      { value: "next", label: "Now" },
      { value: "next", label: "Soon" },
      { value: "later", label: "Q3" },
      { value: "later", label: "Q4" },
    ],
    disabled: false,
  });
  const columns = [
    { id: "todo", label: "Todo", value: "" },
    { id: "soon", label: "Soon", value: "soon" },
    { id: "doing", label: "Doing", value: "next" },
    { id: "done", label: "Done", value: "later" },
  ];
  const cards = [
    card("rail", { shows: "rail-choice" }),
    card("pager", { shows: "pager-choice" }),
  ];
  sceneTest(
    Board,
    makeProps({
      columns,
      cards,
      state: reading({ todo: ["rail", "pager"], soon: [], doing: [], done: [] }),
    }),
    (s) => {
      const ackMounts = () => {
        if (s.view.mount) s.expectMount(s.view.mount);
      };
      const slotFor = (/** @type {string} */ id) =>
        Scene.children(s.view).find((child) => child.key === id);
      const offeredFor = (/** @type {string} */ id) =>
        slotFor(id).props.face.destinations.map(
          (/** @type {any} */ { column, offered }) => [column, offered],
        );

      ackMounts();
      const railSlot = slotFor("rail");
      const pagerSlot = slotFor("pager");
      // Before any choice arrives, neither shows-card is movable or offers any column.
      assert.equal(railSlot.props.face.movable, false);
      assert.deepEqual(offeredFor("rail"), [
        ["todo", false],
        ["soon", false],
        ["doing", false],
        ["done", false],
      ]);

      // `rail` has one option for Doing ("next"), two for Soon ("soon"), and none for
      // Done ("later"): only Doing is offered, while Soon and Done stay unoffered.
      s.childEmit(railSlot.component, "rail", {
        _tag: "ChoiceChanged",
        card: "rail",
        choice: choice(""),
      });
      ackMounts();
      assert.equal(slotFor("rail").props.face.movable, true);
      assert.deepEqual(offeredFor("rail"), [
        ["todo", false],
        ["soon", false],
        ["doing", true],
        ["done", false],
      ]);

      // `pager` in Todo has two options for Doing and two for Done, so no other column
      // uniquely takes it: `movable` is false and every destination stays unoffered.
      s.childEmit(pagerSlot.component, "pager", {
        _tag: "ChoiceChanged",
        card: "pager",
        choice: allAmbiguous(""),
      });
      ackMounts();
      assert.equal(slotFor("pager").props.face.movable, false);
      assert.deepEqual(offeredFor("pager"), [
        ["todo", false],
        ["soon", false],
        ["doing", false],
        ["done", false],
      ]);

      // Once `pager` stands in Doing, Todo (undecided) is uniquely reachable so
      // `movable` turns true and only Todo is offered.
      s.childEmit(pagerSlot.component, "pager", {
        _tag: "ChoiceChanged",
        card: "pager",
        choice: allAmbiguous("next"),
      });
      ackMounts();
      assert.equal(slotFor("pager").props.face.movable, true);
      assert.deepEqual(offeredFor("pager"), [
        ["todo", true],
        ["soon", false],
        ["doing", false],
        ["done", false],
      ]);
    },
  );
});

test("a card disables its grip and hides move targets when no column takes it", () =>
  sceneTest(
    Card,
    {
      id: "card-rail",
      attrs: { id: "card-rail", label: "Keep the rail" },
      children: [{ tag: "strong", key: "t", attrs: {}, children: ["Keep the rail"] }],
    },
    (s) => {
      const face = (
        /** @type {boolean} */ movable,
        /** @type {Array<{ column: string, label: string, offered: boolean }>} */ destinations,
      ) => ({
        title: "Keep the rail",
        column: movable ? "Later" : "Undecided",
        movable,
        held: false,
        shows: true,
        rtl: false,
        open: { grab: movable, held: false },
        destinations,
      });

      s.shared(ScopeBindings, {});
      s.shared(AdvertisesKeys, true);
      s.shared(
        BoardCardShare,
        face(false, [
          { column: "col-open", label: "Undecided", offered: false },
          { column: "col-next", label: "Next", offered: false },
        ]),
      );
      s.expect(Locator.attr("class", /\blf-grip\b/)).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      s.expect(Locator.attr("role", "group")).toHaveAttribute("hidden", "");

      s.shared(
        BoardCardShare,
        face(true, [
          { column: "col-open", label: "Undecided", offered: true },
          { column: "col-next", label: "Next", offered: false },
        ]),
      );
      s.expect(Locator.attr("class", /\blf-grip\b/)).toHaveAttribute(
        "aria-disabled",
        "false",
      );
      s.expect(Locator.attr("role", "group")).toHaveAttribute("hidden", false);
    },
  ));

test("board card placement and drag invariants hold across every gesture interleaving", () => {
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
      BoardMessage.Dragged({
        event: { _tag: "Started", id: "heater", from: place("todo") },
      }),
      BoardMessage.Dragged({
        event: { _tag: "Started", id: "baffle", from: place("todo", 1) },
      }),
      BoardMessage.Dragged({
        event: { _tag: "Over", id: "heater", to: place("doing", 1) },
      }),
      BoardMessage.Dragged({ event: { _tag: "Out", id: "heater" } }),
      BoardMessage.Dragged({
        event: {
          _tag: "Dropped",
          id: "heater",
          from: place("todo"),
          to: place("doing", 1),
        },
      }),
      BoardMessage.Dragged({ event: { _tag: "Cancelled", id: "heater" } }),
      BoardMessage.PressedDestination({ card: "heater", column: "done" }),
    ],
    commands: [
      [Announce, { success: () => [Component.noop] }],
      [
        RecordAction,
        {
          success: () => [BoardMessage.CompletedRecordAction()],
        },
      ],
    ],
    invariant: ({ model, pending }) => {
      if (model.drag !== null) {
        const { card, to, placement } = model.drag;
        const placed = Object.values(placement).flat().sort();
        assert.deepEqual(placed, cardIds, "drag never drops or duplicates a card");
        const beside = to && placement[to.column]?.filter((id) => id !== card);
        assert.ok(
          to === null || (beside && to.index >= 0 && to.index <= beside.length),
          "the card lands at a slot of a declared column",
        );
        assert.ok(
          cardIds.includes(model.drag.card),
          "dragged card belongs to the board",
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
