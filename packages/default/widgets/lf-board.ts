/* lf-board: the one widget the user edits directly, with every move sharing one send
 * path and one gesture gate. The user moves a card by its grip. A pointer, a finger or
 * a pen drags it, and a short label follows the pointer while the card stands where it
 * would land. Phones show each card's other columns as direct move buttons instead:
 * the board stacks its columns there (board.css), so another column is a long drag
 * through autoscroll away, and the buttons name every destination where the card is.
 * The grip is a press, so the keyboard path needs no pointer: Enter grabs, arrows
 * restate the card's placement (announced through the live region), Enter drops, and
 * Escape or focus leaving restores the origin. Left and Right change column, named for
 * the column rather than a direction, since on a stacked board the next column stands
 * below; there Down past a column's last card continues into the column below and Up
 * past its first into the one above, the next slot the user sees (`PressedStep`).
 * Escape also cancels a pointer drag.
 *
 * For the whole gesture the board says the user holds a card (`lf-hold`), so no new
 * revision or undo replaces the cards under the hand, and draws the placement it held
 * as the gesture began, with the card where it would land, so no foreign move moves a
 * card mid-gesture. A completed move reports as one ranked `move` action
 * (`RecordAction`), and the hold ends only once the move has reached Leaf, whose outbox
 * then keeps a revision waiting until the move is accounted for, so the revision finds
 * the card where the user put it. A refusal is restored from the state Leaf sets
 * again, never from the gesture's placement.
 *
 * A card with `shows` is the board's view of another widget's pick, such as a
 * proposal's answer in its own section, and the pick stays that widget's. The card's
 * Seat binds that widget's `choice` output and reports it up to its enclosing
 * `BoardCardShare` scope (`lf-card.js`), so the board draws the card in the column
 * whose `value` the pick names, or in the first column without a `value` where the
 * pick names none or no column holds it. Dropping the card in another column asks its
 * owner, the widget whose choice it shows, to pick that column's value with the invoker
 * command `--choose`, from a button whose words name the move, so Undo names it
 * (`AskOwner`). A column without a `value` asks for the empty pick. A column with one
 * takes the card only where one option carries that value. A card no other column takes
 * has its grip disabled. The arrows only change a shown card's column.
 *
 * How it is drawn (single-tree Effect UI):
 * - Columns and cards are parsed directly from `props.children` (`SourceNode[]`).
 * - Each `<lf-card>` is bound via `Component.childMany(BoardCardSlot, ...)` wrapped in
 *   a headless `BoardCardScope` (adopting `BoardCardShare`), so moving a card between
 *   `<lf-column>`s uses Effect UI's `moveBefore` without unmounting the card or losing
 *   focus on `.lf-grip`, and each card receives its pure-data `CardFace` and sends
 *   keyboard/destination messages + `choice` reports through the share.
 * - Each `<lf-column>` is drawn via `drawSource` with `role="list"`, `aria-label`, its
 *   generated `.lf-column-name` and `.lf-column-count` spans, and its placed card
 *   children (`h.children.cards(cardId)`).
 * - One Mount (`ShowBoard`) handles only DOM-geometry concerns: board-relative FLIP
 *   motion on placement changes, `reveal` focus/scroll, `lf-hold`, pointer drag + edge
 *   autoscroll (`onPress`), and focus leaving a grabbed grip (`onCurrentLocation`). */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  elementById,
  focusDestination,
  motion,
  onCurrentLocation,
  onPress,
  readAtom,
  scrollerFor,
  scrollIntoView,
} from "/runtime/widget-api.js";
import {
  Announce,
  defineWidget,
  drawSource,
  ReadingRegions,
  RecordAction,
  SourceElementRef,
  widgetProps,
  type SourceElement,
  type SourceNode,
} from "/runtime/effect-widget.js";
import { offerAttributes } from "/runtime/lib/controls.js";
import { cancelRender, nextFrame, sizeObserver } from "/runtime/lib/frame-pass.js";
import { motionTime } from "/runtime/lib/motion-timing.js";
import { scrollMoves } from "/runtime/lib/scroll-range.js";
import { byRank, rankAt } from "/runtime/lib/rank.js";
import { ANNOUNCE, hold } from "/runtime/lib/widget-events.js";
import {
  BoardCardShare,
  boardColumnsOf,
  CardChoiceReport,
  CardFace,
  cardHolding,
  Choice,
  gripOf,
} from "./lf-card.js";

/** Every column's cards in order, by id. */
const Placement = Schema.Record(Schema.String, Schema.Array(Schema.String));
type Placement = Readonly<Record<string, readonly string[]>>;

type ParsedColumn = {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly node: SourceElement;
};

type ParsedCard = {
  readonly id: string;
  readonly title: string;
  readonly shows: string | null;
  readonly column: string;
  readonly node: SourceElement;
};

type CardView = ParsedCard & { readonly choice: Choice | null };

const BoardProps = Schema.Struct(widgetProps);
type Props = typeof BoardProps.Type;

const Point = Schema.Struct({ x: Schema.Number, y: Schema.Number });
type Point = typeof Point.Type;

/** A card's place: its column, and its index among that column's cards. */
const Slot = Schema.Struct({ column: Schema.String, index: Schema.Number });
type Slot = typeof Slot.Type;

/** A pointer on a card: where it stands, and how it holds the card: which pointer,
 *  the press's offset from the card's corner, and the card's size, which the label
 *  under the pointer keeps. */
const Hand = Schema.Struct({
  pointer: Schema.Number,
  offset: Point,
  width: Schema.Number,
  height: Schema.Number,
});
const Held = Schema.Struct({ at: Point, hand: Hand });

/** A press on a grip: the pointer on the card, when it went down (the event's
 *  `timeStamp`), and whether a finger made it. */
const Press = Schema.Struct({
  ...Held.fields,
  time: Schema.Number,
  touch: Schema.Boolean,
});

const Drag = Schema.Struct({
  card: Schema.String,
  // Where the card was picked up, which a cancel returns it to.
  from: Slot,
  // The placement drawn while the user holds the card: the placement as the gesture
  // began, with the card where it would land.
  placement: Placement,
  // The pointer holding the card; null for a grab.
  pointer: Schema.NullOr(Held),
  // Each card's rank as the gesture began, which the drop ranks the card among.
  ranks: Schema.Record(Schema.String, Schema.String),
});

const Reveal = Schema.Struct({
  card: Schema.String,
  column: Schema.String,
  scroll: Schema.Boolean,
  ask: Schema.Number,
});

const BoardModel = Schema.Struct({
  drag: Schema.NullOr(Drag),
  // A pointer pressing a grip, not yet moved far enough to drag its card.
  press: Schema.NullOr(Schema.Struct({ card: Schema.String, ...Press.fields })),
  // A drop draws the card's move immediately, until Leaf sets another reading or
  // the record settles.
  landed: Schema.NullOr(
    Schema.Struct({
      move: Schema.Struct({
        unit: Schema.String,
        value: Schema.String,
        rank: Schema.String,
      }),
      reading: Schema.Unknown,
    }),
  ),
  // The card whose grip the user is put on once it stands in `column`, and whether that
  // brings the card into view, numbered so each ask is spent once.
  reveal: Schema.NullOr(Reveal),
  asks: Schema.Number,
  // Latest `choice` value reported by each `<lf-card>` carrying `shows`.
  choices: Schema.Record(Schema.String, Schema.NullOr(Choice)),
  rtl: Schema.Boolean,
});
type Model = typeof BoardModel.Type;

export const BoardMessage = UiSchema.TaggedEnum({
  PressedGrab: { card: Schema.String },
  // `crosses`: whether a row step past the column's end continues into the column the
  // step points at, which stands there only where the board stacks its columns.
  PressedStep: { column: Schema.Number, row: Schema.Number, crosses: Schema.Boolean },
  PressedDrop: {},
  PressedCancel: {},
  PressedGrip: { card: Schema.String, ...Press.fields },
  // `to`: the slot under the pointer, null where it stands over no column that takes
  // the card; `time`, the event's `timeStamp`.
  MovedPointer: { at: Point, to: Schema.NullOr(Slot), time: Schema.Number },
  ReleasedPointer: {},
  CancelledPointer: {},
  PressedDestination: { card: Schema.String, column: Schema.String },
  LeftGrip: { card: Schema.String },
  // The move's record settled, admitted, refused or unrecorded (`landed`).
  CompletedRecordAction: {},
  // A `<lf-card>` reported its current bound `choice` through `BoardCardShare`.
  CardChoice: { card: Schema.String, choice: Schema.NullOr(Choice) },
  DetectedRtl: { rtl: Schema.Boolean },
});
type Message = typeof BoardMessage.Type;

// How far a pressed pointer moves before it drags its card, so a press that stays put
// stays a press, and how long a finger rests on a grip before it can drag, in ms, so a
// swipe that starts on a grip moves nothing.
const TOLERANCE = 4;
const REST = 120;

const cardsOf = (host: Element) => [
  ...host.querySelectorAll<HTMLElement>(
    ":scope > [data-lf-authored] > lf-column > lf-card",
  ),
];
const cardsIn = (column: Element) => [
  ...column.querySelectorAll<HTMLElement>(":scope > lf-card"),
];
const hostOf = (node: Element) => node.closest<HTMLElement>("lf-board")!;

// The view's own authored wrapper, from which a Command finds its board.
const BoardRef = Html.ref("Board.view", "div");

// The card `card` of the board whose view drew `BoardRef`, once the act's draw has
// committed.
const cardShown = (card: string) =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const view = Option.getOrNull(yield* refs.lookup(BoardRef));
    return view
      ? cardsOf(hostOf(view)).find((candidate) => candidate.id === card)
      : undefined;
  });

/** Ask the widget whose choice `card` shows to pick `value`, from a button the board
 *  makes and keeps out of the page, whose words name the move (`extending-leaf.md`,
 *  "Coordination and server commands"). */
export const AskOwner = Command.make(
  "AskOwner",
  {
    args: {
      card: Schema.String,
      owner: Schema.String,
      value: Schema.String,
      says: Schema.String,
    },
  },
  ({ card, owner: ownerId, value, says }) =>
    Effect.gen(function* () {
      const shown = yield* cardShown(card);
      const owner = shown && ownerId ? elementById(readAtom, ownerId, shown) : null;
      owner?.dispatchEvent(
        new CommandEvent("command", {
          command: "--choose",
          source: Object.assign(document.createElement("button"), {
            value,
            textContent: says,
          }),
          cancelable: true,
        }),
      );
      return Component.noop;
    }),
);

/** Say where a grabbed card starts, and the keys that act on it now: its grip's rows,
 *  which Leaf names by their keys (`lf-announce`), since Leaf's `Announce` carries
 *  words alone. */
export const AnnounceGrab = Command.make(
  "AnnounceGrab",
  {
    args: {
      card: Schema.String,
      words: Schema.String,
    },
  },
  ({ card, words }) =>
    Effect.gen(function* () {
      const shown = yield* cardShown(card);
      // Read as the words are said, once the grab's draw has stated the grip's keys.
      const detail = {
        words,
        get element() {
          return shown ? gripOf(shown) : null;
        },
      };
      window.dispatchEvent(new CustomEvent(ANNOUNCE, { detail }));
      return Component.noop;
    }),
);

// ---------- Source parsing & placement ----------

function parseBoard(
  children: readonly SourceNode[] | undefined,
  choices: Readonly<Record<string, Choice | null>>,
): { columns: readonly ParsedColumn[]; cards: readonly CardView[] } {
  const columns: ParsedColumn[] = [];
  const cards: CardView[] = [];
  for (const node of children ?? []) {
    if (typeof node === "string" || node.tag !== "lf-column") continue;
    const colId = node.attrs.id ?? "";
    columns.push({
      id: colId,
      label: node.attrs.label ?? "",
      value: node.attrs.value ?? "",
      node,
    });
    for (const child of node.children) {
      if (typeof child === "string" || child.tag !== "lf-card") continue;
      const cardId = child.attrs.id ?? "";
      const shows = child.attrs.shows || null;
      cards.push({
        id: cardId,
        title: child.attrs.label?.trim() || cardId,
        shows,
        column: colId,
        node: child,
        choice: shows ? (choices[cardId] ?? null) : null,
      });
    }
  }
  return { columns, cards };
}

// Whether `--choose` takes `value`: the empty pick, or the one option carrying it.
const takes = (choice: Choice, value: string) =>
  !value || choice.options.filter((option) => option.value === value).length === 1;

const available = (props: Props) => Boolean(props.state?.move?.available);

// The board's own move state, which positions every card it places.
const position = (props: Props) => {
  const move = props.state?.move;
  if (!move || !("ranks" in move))
    throw new Error("Board requires positional move state");
  return { value: move.value, ranks: move.ranks };
};

// Where a card showing a choice stands: the first column holding the value the choice
// names, else the first holding none.
const columnFor = (columns: readonly ParsedColumn[], value: string) =>
  columns.find((column) => column.value === value) ??
  columns.find((column) => column.value === "") ??
  null;

/** Each column's cards by rank. Start from Leaf's reading, apply the drop while that
 *  reading stands, and place each card showing a choice in the column it names.
 *  With no reading, as for a quoted board, the markup stands. */
function placementOf(
  props: Props,
  columns: readonly ParsedColumn[],
  cards: readonly CardView[],
  landed?: Model["landed"],
): Placement | null {
  if (props.state === undefined) return null;
  const { value, ranks } = position(props);
  const pending = landed && landed.reading === props.state ? landed.move : null;
  const placed = new Map<string, string>();
  if (pending) placed.set(pending.unit, pending.value);
  for (const card of cards) {
    const target = card.shows && card.choice && columnFor(columns, card.choice.value);
    if (target && target.id in value) placed.set(card.id, target.id);
  }
  const byColumn: Record<string, string[]> = Object.fromEntries(
    Object.entries(value).map(([id, list]) => [id, list.filter((c) => !placed.has(c))]),
  );
  for (const [card, column] of placed) byColumn[column]!.push(card);
  const order = byRank(pending ? { ...ranks, [pending.unit]: pending.rank } : ranks);
  for (const list of Object.values(byColumn)) list.sort(order);
  return byColumn;
}

const slotOf = (placement: Placement, card: string): Slot | null => {
  for (const [column, cards] of Object.entries(placement)) {
    const index = cards.indexOf(card);
    if (index >= 0) return { column, index };
  }
  return null;
};

// `placement` with `card` at `index` among the other cards of `column`, past the
// column's end where it holds fewer.
const withCard = (placement: Placement, card: string, { column, index }: Slot) => {
  const next = Object.fromEntries(
    Object.entries(placement).map(([id, cards]) => [
      id,
      cards.filter((c) => c !== card),
    ]),
  );
  next[column]?.splice(index, 0, card);
  return next;
};

// Whether the card can stand in `column`: any column for a card the board places,
// and for a card showing a choice one holding a value its `--choose` takes.
const takesCard = (card: CardView, column: ParsedColumn) =>
  !card.shows || Boolean(card.choice && takes(card.choice, column.value));

// A card with `shows` moves when the user can change the choice it shows and a column
// other than its own takes it, so never where it shows none, and every other card when
// the board's own move can. A card no column takes would offer a grip that grabs and
// then moves nowhere.
const movable = (
  props: Props,
  columns: readonly ParsedColumn[],
  card: CardView,
  at: string | null,
) =>
  card.shows
    ? Boolean(
        card.choice &&
        !card.choice.disabled &&
        columns.some((column) => column.id !== at && takesCard(card, column)),
      )
    : available(props);

const cardOf = (cards: readonly CardView[], id: string) =>
  cards.find((card) => card.id === id);
const labelOf = (columns: readonly ParsedColumn[], id: string) =>
  columns.find((column) => column.id === id)?.label ?? id;
const titleOf = (cards: readonly CardView[], id: string) =>
  cardOf(cards, id)?.title ?? id;

// Where a card stands, in the idiom every arrow step announces.
const where = (
  columns: readonly ParsedColumn[],
  placement: Placement,
  card: string,
) => {
  const slot = slotOf(placement, card);
  const list = (slot && placement[slot.column]) ?? [];
  return `${labelOf(columns, slot?.column ?? "")}, position ${(slot?.index ?? 0) + 1} of ${list.length}`;
};

const revealing = (model: Model, card: string, column: string, scroll: boolean) => ({
  reveal: { card, column, scroll, ask: model.asks + 1 },
  asks: model.asks + 1,
});

const released = { drag: null, press: null };

// ---------- Per-card share scope & childMany slot ----------

const CardSlotEvent = UiSchema.TaggedEnum({
  PressedGrab: { card: Schema.String },
  PressedStep: { column: Schema.Number, row: Schema.Number, crosses: Schema.Boolean },
  PressedDrop: {},
  PressedCancel: {},
  PressedDestination: { card: Schema.String, column: Schema.String },
  ChoiceChanged: { card: Schema.String, choice: Schema.NullOr(Choice) },
});

const ScopeMsg = UiSchema.TaggedEnum({
  PressedGrab: { card: Schema.String },
  PressedStep: { column: Schema.Number, row: Schema.Number, crosses: Schema.Boolean },
  PressedDrop: {},
  PressedCancel: {},
  PressedDestination: { card: Schema.String, column: Schema.String },
  Collected: { reports: Schema.Array(CardChoiceReport) },
});

const BoardCardScope = Html.component({
  name: "BoardCard",
  props: Schema.Struct({
    cardId: Schema.String,
    face: Schema.NullOr(CardFace),
  }),
  model: Schema.Null,
  message: ScopeMsg,
  events: CardSlotEvent,
  shares: {
    key: BoardCardShare,
    schema: Schema.NullOr(CardFace),
    value: ({ props }) => props.face,
    receives: [
      "PressedGrab",
      "PressedStep",
      "PressedDrop",
      "PressedCancel",
      "PressedDestination",
    ],
    collects: {
      schema: CardChoiceReport,
      onChange: (reports) => ScopeMsg.Collected({ reports }),
    },
  },
}).make({
  init: () => null,
  update: {
    PressedGrab: ($, { card }) => $.emit(CardSlotEvent.PressedGrab({ card })),
    PressedStep: ($, step) => $.emit(CardSlotEvent.PressedStep(step)),
    PressedDrop: ($) => $.emit(CardSlotEvent.PressedDrop()),
    PressedCancel: ($) => $.emit(CardSlotEvent.PressedCancel()),
    PressedDestination: ($, { card, column }) =>
      $.emit(CardSlotEvent.PressedDestination({ card, column })),
    Collected: ($, { reports }) => {
      const match = reports.find((r) => r.id === $.props.cardId);
      return $.emit(
        CardSlotEvent.ChoiceChanged({
          card: $.props.cardId,
          choice: match?.choice ?? null,
        }),
      );
    },
  },
  parts: () => ({}),
});

const wrapBoardCardScope = (
  h: Html.H<typeof CardSlotEvent.Type>,
  cardId: string,
  face: CardFace | null,
  content: () => unknown,
) =>
  BoardCardScope(h, {
    key: "scope",
    props: { cardId, face },
    onEmit: {
      PressedGrab: (msg) => CardSlotEvent.PressedGrab(msg),
      PressedStep: (msg) => CardSlotEvent.PressedStep(msg),
      PressedDrop: () => CardSlotEvent.PressedDrop(),
      PressedCancel: () => CardSlotEvent.PressedCancel(),
      PressedDestination: (msg) => CardSlotEvent.PressedDestination(msg),
      ChoiceChanged: (msg) => CardSlotEvent.ChoiceChanged(msg),
    },
    view: content as never,
  });

const BoardCardSlot = Html.component({
  name: "BoardCardSlot",
  props: Schema.Struct({
    cardId: Schema.String,
    node: SourceElementRef,
    face: Schema.NullOr(CardFace),
    lifted: Schema.Boolean,
    dragged: Schema.Boolean,
  }),
  model: Schema.Null,
  message: CardSlotEvent,
  events: CardSlotEvent,
}).make({
  init: () => null,
  update: {
    PressedGrab: ($, msg) => $.emit(msg),
    PressedStep: ($, msg) => $.emit(msg),
    PressedDrop: ($, msg) => $.emit(msg),
    PressedCancel: ($, msg) => $.emit(msg),
    PressedDestination: ($, msg) => $.emit(msg),
    ChoiceChanged: ($, msg) => $.emit(msg),
  },
  view: (h) => {
    const { cardId, node, face, lifted, dragged } = h.props;
    const baseClass = node.attrs.class ?? "";
    const classes = [baseClass, lifted ? "lf-lift" : "", dragged ? "lf-ghost" : ""]
      .filter(Boolean)
      .join(" ");
    return wrapBoardCardScope(h, cardId, face, () =>
      drawSource(h, node, {
        attrs: {
          role: "listitem",
          class: classes || false,
        },
      }),
    );
  },
});

// ---------- Board state transitions ----------

type Step = Component.Update<Model, Message, never, Props>;

// One completed move, by any route: the card's rank among the destination's other
// cards as the user saw them (`seen`), sent once, so the move stays put whichever other
// moves stand, those another tab made during the gesture included. A card showing a
// choice asks its owner instead, and a move within its column asks for nothing.
function send(
  $: Step,
  columns: readonly ParsedColumn[],
  cards: readonly CardView[],
  next: Partial<Model>,
  card: string,
  from: string,
  to: Slot,
  seen: { placement: Placement; ranks: Readonly<Record<string, string>> },
) {
  const props = $.props;
  const label = labelOf(columns, to.column);
  if (props.state === undefined) return $.evolve(next);
  const shown = cardOf(cards, card);
  if (shown?.shows)
    return to.column === from
      ? $.evolve(next)
      : $.evolve(next).run(
          AskOwner.make({
            card,
            owner: shown.shows,
            value: columns.find((column) => column.id === to.column)?.value ?? "",
            says: `Moved “${titleOf(cards, card)}” to ${label}`,
          }),
        );
  const move = {
    unit: card,
    value: to.column,
    // Rank among the cards as the board shows them, including those showing a choice.
    rank: rankAt(
      { value: seen.placement, ranks: seen.ranks },
      to.column,
      to.index,
      card,
    ),
  };
  return $.evolve({ ...next, landed: { move, reading: props.state } }).run(
    RecordAction.make({
      verb: "move",
      detail: move,
      says: `${to.column === from ? "Reordered in" : "Moved to"} ${label}`,
    }).pipe(Command.as(BoardMessage.CompletedRecordAction())),
  );
}

// The card held, put down where it stands now: recorded where it moved, else let go.
function drop($: Step, columns: readonly ParsedColumn[], cards: readonly CardView[]) {
  const { drag } = $.model;
  const to = drag && slotOf(drag.placement, drag.card);
  if (!drag || !to) return $.evolve(released);
  if (to.column === drag.from.column && to.index === drag.from.index)
    return $.evolve(released);
  return send($, columns, cards, released, drag.card, drag.from.column, to, drag);
}

// The card held, returned to where it was picked up. Escape keeps the user on its grip
// and brings it into view; focus leaving restores the card without taking the viewport
// from the control the user deliberately entered.
function cancel(
  $: Step,
  cards: readonly CardView[],
  refocus: boolean,
  next: Partial<Model> = released,
) {
  const { drag } = $.model;
  if (!drag) return $.evolve(next);
  return $.evolve({
    ...next,
    ...(refocus
      ? revealing($.model, drag.card, drag.from.column, true)
      : { reveal: null }),
  }).run(Announce.make({ words: `${titleOf(cards, drag.card)} — move cancelled` }));
}

// A new hold of `card`, from the placement Leaf's state gives, or null where the card
// can't move.
function taken(
  props: Props,
  columns: readonly ParsedColumn[],
  cards: readonly CardView[],
  card: string,
) {
  const placement = placementOf(props, columns, cards);
  const shown = cardOf(cards, card);
  const from = placement && slotOf(placement, card);
  if (!placement || !shown || !from || !movable(props, columns, shown, from.column))
    return null;
  return { card, from, placement, ranks: position(props).ranks };
}

function buildFaces(
  props: Props,
  model: Model,
  columns: readonly ParsedColumn[],
  cards: readonly CardView[],
  placement: Placement | null,
): Record<string, CardFace> {
  const faces: Record<string, CardFace> = {};
  if (props.exhibit || !placement) return faces;
  const standing = new Map(
    Object.entries(placement).flatMap(([column, list]) =>
      list.map((card) => [card, column] as const),
    ),
  );
  const { drag, press } = model;
  const holding = drag !== null || press !== null;
  const lifted = drag && !drag.pointer ? drag.card : null;
  const dragged = drag?.pointer ? drag.card : null;
  for (const card of cards) {
    const at = standing.get(card.id) ?? null;
    const canMove = movable(props, columns, card, at);
    const isLifted = lifted === card.id;
    faces[card.id] = {
      id: card.id,
      title: card.title,
      column: at ? labelOf(columns, at) : "",
      movable: canMove,
      held: drag?.card === card.id,
      shows: Boolean(card.shows),
      rtl: model.rtl,
      open: {
        grab: canMove && !holding,
        held: isLifted,
        cancel: isLifted || dragged === card.id,
      },
      destinations:
        columns.length < 2
          ? []
          : columns.map((column) => ({
              column: column.id,
              label: column.label,
              offered: column.id !== at && takesCard(card, column),
            })),
    };
  }
  return faces;
}

// ---------- Board component ----------

export const Board = Html.component({
  name: "Board",
  props: BoardProps,
  model: BoardModel,
  message: BoardMessage,
  children: ({ model, props }) => {
    const { columns, cards } = parseBoard(props.children, model.choices);
    const placement =
      model.drag?.placement ?? placementOf(props, columns, cards, model.landed);
    const faces = buildFaces(props, model, columns, cards, placement);
    const byId = new Map(cards.map((card) => [card.id, card]));
    const lifted = model.drag && !model.drag.pointer ? model.drag.card : null;
    const dragged = model.drag?.pointer ? model.drag.card : null;
    return {
      cards: Component.childMany(BoardCardSlot, {
        keys: cards.map((card) => card.id),
        props: (cardId) => ({
          cardId,
          node: byId.get(cardId)!.node,
          face: faces[cardId] ?? null,
          lifted: cardId === lifted || cardId === dragged,
          dragged: cardId === dragged,
        }),
        onEmit: {
          PressedGrab: ({ card }): Message => BoardMessage.PressedGrab({ card }),
          PressedStep: (step): Message => BoardMessage.PressedStep(step),
          PressedDrop: (): Message => BoardMessage.PressedDrop(),
          PressedCancel: (): Message => BoardMessage.PressedCancel(),
          PressedDestination: ({ card, column }): Message =>
            BoardMessage.PressedDestination({ card, column }),
          ChoiceChanged: ({ card, choice }): Message =>
            BoardMessage.CardChoice({ card, choice }),
        },
      }),
    };
  },
}).make({
  init: () => ({
    drag: null,
    press: null,
    landed: null,
    reveal: null,
    asks: 0,
    choices: {},
    rtl: false,
  }),
  update: {
    DetectedRtl: ($, { rtl }) => ($.model.rtl === rtl ? $.model : $.evolve({ rtl })),
    // One gesture at a time: a grab, or a pointer's press or drag, holds the board.
    PressedGrab: ($, { card }) => {
      const { props, model } = $;
      const { columns, cards } = parseBoard(props.children, model.choices);
      const grab = !model.drag && !model.press && taken(props, columns, cards, card);
      if (!grab) return model;
      return $.evolve({
        drag: { ...grab, pointer: null },
        reveal: null,
      }).run(
        AnnounceGrab.make({
          card,
          words: `${titleOf(cards, card)} grabbed — ${where(columns, grab.placement, card)}`,
        }),
      );
    },
    // Up and Down move the card within its column, and past its end into the column
    // the step points at where that stands there. Left and Right move it to the
    // previous or next column that takes it, at the same index, past the target's end
    // where it holds fewer.
    PressedStep: ($, { column: dCol, row: dRow, crosses }) => {
      const { drag } = $.model;
      const { columns, cards } = parseBoard($.props.children, $.model.choices);
      const shown = drag && !drag.pointer && cardOf(cards, drag.card);
      const at = drag && slotOf(drag.placement, drag.card);
      if (!drag || !shown || !at) return $.model;
      const columnCards = drag.placement[at.column] ?? [];
      let target: string | undefined;
      let index: number;
      if (dRow) {
        if (at.index + dRow >= 0 && at.index + dRow < columnCards.length) {
          target = at.column;
          index = at.index + dRow;
        } else {
          const ids = columns.map((column) => column.id);
          target = crosses ? ids[ids.indexOf(at.column) + dRow] : undefined;
          index =
            dRow > 0
              ? 0
              : (drag.placement[target ?? ""] ?? []).filter((c) => c !== drag.card)
                  .length;
        }
      } else {
        const ids = columns
          .filter((column) => column.id === at.column || takesCard(shown, column))
          .map((column) => column.id);
        target = ids[ids.indexOf(at.column) + dCol];
        index = at.index;
      }
      if (!target) return $.model;
      const placement = withCard(drag.placement, drag.card, { column: target, index });
      return $.evolve({
        drag: { ...drag, placement },
        ...revealing($.model, drag.card, target, true),
      }).run(
        Announce.make({
          words: `${shown.title} — ${where(columns, placement, drag.card)}`,
        }),
      );
    },
    PressedDrop: ($) => {
      if (!$.model.drag || $.model.drag.pointer) return $.model;
      const { columns, cards } = parseBoard($.props.children, $.model.choices);
      return drop($, columns, cards);
    },
    PressedCancel: ($) => {
      if (!$.model.drag) return $.model;
      const { cards } = parseBoard($.props.children, $.model.choices);
      return cancel($, cards, true);
    },
    // A press on a grip becomes a drag once it moves. A press on the grabbed card's grip
    // folds the grab into the drag, so unsent arrow steps become part of the one
    // recorded move; a press on another card lets the grab go, as focus leaving would.
    PressedGrip: ($, { card, ...pressed }) => {
      const { drag, press } = $.model;
      if (press || drag?.pointer) return $.model;
      const { columns, cards } = parseBoard($.props.children, $.model.choices);
      if (drag?.card !== card && !taken($.props, columns, cards, card)) return $.model;
      const next = { press: { card, ...pressed } };
      return drag && drag.card !== card
        ? cancel($, cards, false, { drag: null, ...next })
        : $.evolve(next);
    },
    MovedPointer: ($, { at, to, time }) => {
      const { drag, press } = $.model;
      if (drag?.pointer) {
        const was = slotOf(drag.placement, drag.card);
        const stays = !to || (was?.column === to.column && was.index === to.index);
        const placement = stays
          ? drag.placement
          : withCard(drag.placement, drag.card, to);
        return $.evolve({
          drag: { ...drag, pointer: { ...drag.pointer, at }, placement },
        });
      }
      if (!press) return $.model;
      const moved = Math.hypot(at.x - press.at.x, at.y - press.at.y) >= TOLERANCE;
      if (press.touch && time - press.time < REST)
        return moved ? $.evolve({ press: null }) : $.model;
      if (!moved) return $.model;
      const { columns, cards } = parseBoard($.props.children, $.model.choices);
      const held =
        drag?.card === press.card ? drag : taken($.props, columns, cards, press.card);
      if (!held) return $.evolve({ press: null });
      const placement = to ? withCard(held.placement, press.card, to) : held.placement;
      // The held card owns the keyboard too, through its grip's scope, so Escape can
      // cancel the drag.
      return $.evolve({
        press: null,
        drag: { ...held, placement, pointer: { at, hand: press.hand } },
        ...revealing($.model, press.card, to?.column ?? held.from.column, false),
      });
    },
    ReleasedPointer: ($) => {
      if ($.model.drag?.pointer) {
        const { columns, cards } = parseBoard($.props.children, $.model.choices);
        return drop($, columns, cards);
      }
      return $.model.press ? $.evolve({ press: null }) : $.model;
    },
    CancelledPointer: ($) => {
      if ($.model.drag?.pointer) {
        const { cards } = parseBoard($.props.children, $.model.choices);
        return cancel($, cards, true);
      }
      return $.model.press ? $.evolve({ press: null }) : $.model;
    },
    // A phone's button moves the card to the end of the column it names, and the view
    // and the user with it.
    PressedDestination: ($, { card, column }) => {
      const { props, model } = $;
      const { columns, cards } = parseBoard(props.children, model.choices);
      const target = columns.find((c) => c.id === column);
      const held = !model.drag && !model.press && taken(props, columns, cards, card);
      if (!held || !target || held.from.column === column) return model;
      if (!takesCard(cardOf(cards, card)!, target)) return model;
      const index = (held.placement[column] ?? []).filter((c) => c !== card).length;
      return send(
        $,
        columns,
        cards,
        revealing(model, card, column, true),
        card,
        held.from.column,
        { column, index },
        held,
      );
    },
    CompletedRecordAction: ($) =>
      $.model.landed ? $.evolve({ landed: null }) : $.model,
    LeftGrip: ($, { card }) => {
      if (!$.model.drag || $.model.drag.pointer || $.model.drag.card !== card)
        return $.model;
      const { cards } = parseBoard($.props.children, $.model.choices);
      return cancel($, cards, false);
    },
    CardChoice: ($, { card, choice }) => {
      const prior = $.model.choices[card] ?? null;
      if (JSON.stringify(prior) === JSON.stringify(choice ?? null)) return $.model;
      return $.evolve({ choices: { ...$.model.choices, [card]: choice } });
    },
  },
  view: (h, model) => {
    const props = h.props;
    const exhibit = Boolean(props.exhibit);
    const { columns, cards } = parseBoard(props.children, model.choices);
    const placement =
      model.drag?.placement ?? placementOf(props, columns, cards, model.landed);
    const cardIds = new Set(cards.map((card) => card.id));
    const standing = new Map(
      Object.entries(placement ?? {}).flatMap(([column, list]) =>
        list.map((card) => [card, column] as const),
      ),
    );
    const { drag, press } = model;
    const pointer = drag?.pointer ? { card: drag.card, ...drag.pointer } : null;
    const pressing = press ?? pointer;
    const pressed = pressing && cardOf(cards, pressing.card);
    const show: Show = {
      exhibit,
      placement,
      hold: drag !== null,
      heldCard: drag?.card ?? null,
      reveal: model.reveal,
      follow:
        pressing && pressed
          ? {
              card: pressed.id,
              pointer: pressing.hand.pointer,
              dragging: pointer !== null,
              // A card always goes back to where it was picked up, though its choice
              // names that column with an option another one shares.
              takes: columns
                .filter(
                  (column) =>
                    takesCard(pressed, column) ||
                    column.id === (drag?.from.column ?? standing.get(pressed.id)),
                )
                .map((column) => column.id),
            }
          : null,
    };

    const columnViews = columns.map((column) => {
      const order = placement
        ? (placement[column.id] ?? []).filter((id) => cardIds.has(id))
        : cards.filter((card) => card.column === column.id).map((card) => card.id);
      return drawSource(h, column.node, {
        attrs: {
          role: "list",
          "aria-label": column.label,
        },
        children: [
          h.span
            .key("column-name")
            .class("lf-column-name")
            .attr("data-lf-gen", "1")
            .attr("data-lf-said", "")
            .attr("aria-hidden", "true")
            .children(column.label),
          h.span
            .key("column-count")
            .class("lf-column-count")
            .attr("data-lf-gen", "1")
            .attr("aria-hidden", "true")
            .children(String(order.length)),
          ...order.map((cardId) => h.children.cards(cardId)),
        ],
      });
    });

    // The board's columns scroll sideways, from a part's layer beside the board's own
    // mount.
    return ReadingRegions(h, {
      key: "board",
      view: (regions) =>
        regions
          .region(h.div, { name: "" })
          .ref(BoardRef)
          .class("lf-board-scroll")
          .attr("data-lf-authored", "")
          .onMount(ShowBoard({ show }))
          .children(
            columnViews,
            pointer
              ? h.div
                  .key("label")
                  .attrs(offerAttributes("div", "lf-motion-preview lf-inhand"))
                  .attr("aria-hidden", "true")
                  .attr("inert", "")
                  .style({
                    "--lf-drag-x": `${pointer.at.x - pointer.hand.offset.x}px`,
                    "--lf-drag-y": `${pointer.at.y - pointer.hand.offset.y}px`,
                    "--lf-drag-width": `${pointer.hand.width}px`,
                    "--lf-drag-height": `${pointer.hand.height}px`,
                  })
                  .children(titleOf(cards, pointer.card))
              : null,
          ),
    });
  },
});

// ---------- ShowBoard Mount (FLIP motion, reveal, pointer drag, lf-hold) ----------

const Follow = Schema.Struct({
  card: Schema.String,
  pointer: Schema.Number,
  dragging: Schema.Boolean,
  takes: Schema.Array(Schema.String),
});
type Follow = typeof Follow.Type;

const Show = Schema.Struct({
  exhibit: Schema.Boolean,
  placement: Schema.NullOr(Placement),
  hold: Schema.Boolean,
  heldCard: Schema.NullOr(Schema.String),
  reveal: Schema.NullOr(Reveal),
  follow: Schema.NullOr(Follow),
});
type Show = typeof Show.Type;
type Send = (message: Message) => void;

const samePlacement = (a: Placement, b: Placement) => {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    const left = a[key] ?? [];
    const right = b[key];
    if (!right || left.length !== right.length) return false;
    for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false;
  }
  return true;
};

// The active FLIP motion for each card, so a superseding move cancels only it.
const cardMotion = new WeakMap<HTMLElement, Animation>();

class BoardLight {
  readonly host: HTMLElement;
  readonly scroller: HTMLElement;
  readonly send: Send;
  #shown = false;
  #placement: Placement | null = null;
  #rects = new Map<string, { left: number; top: number }>();
  #revealed = 0;
  #heldCard: string | null = null;
  #stops: (() => void)[] = [];
  #follow: Follow | null = null;
  #listening: AbortController | null = null;
  #at: Point | null = null;
  // When the press went down, the event's `timeStamp`.
  #since = 0;
  #frame = 0;
  // What ends the user's hold on the board, while they hold a card: `lf-hold` keeps
  // revisions and undo off the cards under the hand.
  #release: (() => void) | null = null;

  constructor(host: HTMLElement, scroller: HTMLElement, send: Send) {
    this.host = host;
    this.scroller = scroller;
    this.send = send;
  }

  close() {
    this.#holds(false);
    this.#following(null);
    for (const stop of this.#stops) stop();
    this.#stops.length = 0;
  }

  #holds(held: boolean) {
    if (held && !this.#release) this.#release = hold(this.host);
    else if (!held && this.#release) {
      this.#release();
      this.#release = null;
    }
  }

  #boardRelative(boardRect: DOMRect, card: HTMLElement) {
    const rect = card.getBoundingClientRect();
    return {
      left: rect.left - boardRect.left + this.scroller.scrollLeft,
      top: rect.top - boardRect.top + this.scroller.scrollTop,
    };
  }

  #captureRects() {
    const boardRect = this.scroller.getBoundingClientRect();
    const alive = new Set<string>();
    for (const card of cardsOf(this.host)) {
      alive.add(card.id);
      if (!cardMotion.has(card))
        this.#rects.set(card.id, this.#boardRelative(boardRect, card));
    }
    for (const id of this.#rects.keys()) if (!alive.has(id)) this.#rects.delete(id);
  }

  #animateMoved(
    prev: Placement,
    next: Placement,
    reveal: { card: string; column: string; scroll: boolean; ask: number } | null,
  ) {
    const { host, scroller } = this;
    const changed = new Set<string>();
    for (const col of new Set([...Object.keys(prev), ...Object.keys(next)])) {
      const a = prev[col] ?? [];
      const b = next[col] ?? [];
      if (a.length !== b.length || a.some((id, i) => id !== b[i])) {
        for (const id of b) changed.add(id);
      }
    }
    if (!changed.size) {
      this.#reveal(reveal);
      return;
    }
    const boardRect = scroller.getBoundingClientRect();
    const pending: Array<{
      card: HTMLElement;
      painted: { left: number; top: number } | undefined;
    }> = [];
    // Measure painted positions and cancel prior FLIP animations BEFORE reveal so
    // `scrollIntoView` sees the card's true destination box without stale transforms.
    for (const card of cardsOf(host)) {
      const prior = cardMotion.get(card);
      if (!changed.has(card.id)) {
        if (!prior) this.#rects.set(card.id, this.#boardRelative(boardRect, card));
        continue;
      }
      const before = this.#rects.get(card.id);
      let painted = before;
      if (prior) {
        if (before && prior.playState !== "finished" && prior.playState !== "idle") {
          const transform = getComputedStyle(card).transform;
          if (transform && transform !== "none") {
            const matrix = new window.DOMMatrix(transform);
            painted = { left: before.left + matrix.m41, top: before.top + matrix.m42 };
          }
        }
        prior.cancel();
        cardMotion.delete(card);
      }
      pending.push({ card, painted });
    }
    this.#reveal(reveal);
    const movements: Promise<unknown>[] = [];
    const postBoardRect = scroller.getBoundingClientRect();
    for (const { card, painted } of pending) {
      const last = this.#boardRelative(postBoardRect, card);
      this.#rects.set(card.id, last);
      if (!painted) continue;
      const dx = painted.left - last.left;
      const dy = painted.top - last.top;
      if (dx || dy) {
        const played = motion(
          card,
          [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
          motionTime("--lf-motion-mark", card),
        );
        if (played) {
          cardMotion.set(card, played);
          movements.push(
            played.finished.finally(() => {
              if (cardMotion.get(card) === played) cardMotion.delete(card);
            }),
          );
        }
      }
    }
    const layout = () =>
      host.dispatchEvent(
        new CustomEvent("lf-layout", { bubbles: true, composed: true }),
      );
    layout();
    if (movements.length) void Promise.allSettled(movements).then(layout);
  }

  #reveal(
    reveal: { card: string; column: string; scroll: boolean; ask: number } | null,
  ) {
    if (!reveal) return;
    const shown = cardsOf(this.host).find((card) => card.id === reveal.card);
    if (shown && shown.parentElement?.id === reveal.column) {
      this.#revealed = reveal.ask;
      const grip = gripOf(shown);
      if (grip && !grip.matches(":focus")) focusDestination(grip, "return");
      if (reveal.scroll)
        scrollIntoView(shown, { behavior: "smooth", block: "nearest" });
    }
  }

  show(show: Show) {
    const first = !this.#shown;
    this.#shown = true;
    this.#holds(show.hold);
    if (first && this.host.matches(":dir(rtl)"))
      this.send(BoardMessage.DetectedRtl({ rtl: true }));
    if (first && !show.exhibit) {
      this.#hear();
      const observer = sizeObserver(() => this.#captureRects());
      observer.observe(this.scroller);
      this.#stops.push(() => observer.disconnect());
    }
    if (show.exhibit) return;

    const reveal =
      show.reveal && show.reveal.ask !== this.#revealed ? show.reveal : null;
    if (show.placement) {
      if (this.#placement && !samePlacement(this.#placement, show.placement)) {
        this.#animateMoved(this.#placement, show.placement, reveal);
      } else {
        this.#reveal(reveal);
        this.#captureRects();
      }
      this.#placement = show.placement;
    } else {
      this.#reveal(reveal);
    }

    if (this.#heldCard !== show.heldCard) {
      for (const id of [this.#heldCard, show.heldCard]) {
        if (!id) continue;
        const card = cardsOf(this.host).find((c) => c.id === id);
        if (card)
          gripOf(card)?.dispatchEvent(
            new CustomEvent("lf-preview", { bubbles: true, composed: true }),
          );
      }
      this.#heldCard = show.heldCard;
    }
    this.#following(show.follow);
  }

  // While a pointer presses a grip, each move it makes, with the slot under it, and, at
  // an edge of the board or its scroller while it drags, a scroll each frame, which
  // moves the slot under a still pointer. A mouse that comes back over the page with
  // its button up was let go where the page couldn't hear it, which cancels the press.
  #following(follow: Follow | null) {
    const startedDrag = Boolean(follow?.dragging && !this.#follow?.dragging);
    if (follow && !this.#follow) {
      this.#listening = new AbortController();
      const heard = { capture: true, signal: this.#listening.signal };
      document.addEventListener("pointermove", this.#move, heard);
      // A scroll event goes no further than the tree its box stands in, so the board's
      // own tree hears a scroll in a shadow root, as of a panel's list.
      for (const tree of new Set([document, this.host.getRootNode()]))
        tree.addEventListener("scroll", this.#scroll, heard);
    } else if (!follow && this.#follow) {
      this.#listening?.abort();
      this.#listening = null;
      cancelRender(this.#frame);
      this.#frame = 0;
      this.#at = null;
    }
    this.#follow = follow;
    if (startedDrag && !this.#frame) this.#frame = nextFrame(this.#scrolled);
  }

  #move = (event: PointerEvent) => {
    if (event.pointerId !== this.#follow?.pointer) return;
    // A move the browser held for its frame can arrive after the press with the button
    // still up, from before it; only a later one says the release went unheard.
    if (event.pointerType === "mouse" && !event.buttons) {
      if (event.timeStamp > this.#since) this.send(BoardMessage.CancelledPointer());
      return;
    }
    this.#at = { x: event.clientX, y: event.clientY };
    this.#moved(event.timeStamp);
    if (this.#follow.dragging && !this.#frame) this.#frame = nextFrame(this.#scrolled);
  };

  #scroll = (event: Event) => this.#moved(event.timeStamp);

  #moved(time: number) {
    const follow = this.#follow;
    const at = this.#at;
    if (!follow || !at) return;
    const to = slotAt(this.host, follow.card, new Set(follow.takes), at);
    this.send(BoardMessage.MovedPointer({ at, to, time }));
  }

  // The board scrolls sideways where its columns run past its width, and its scroller,
  // the document or a panel's list, scrolls down the page, each until it can go no
  // further.
  #scrolled = (time: number) => {
    this.#frame = 0;
    const { host, scroller: boardScroller } = this;
    const at = this.#at;
    if (!at || !this.#follow?.dragging) return;
    const board = boardScroller.getBoundingClientRect();
    const scroller = scrollerFor(host);
    const { top, bottom } =
      scroller === document.scrollingElement
        ? { top: 0, bottom: innerHeight }
        : scroller.getBoundingClientRect();
    const left = boardScroller.scrollLeft + edgeScroll(at.x, board.left, board.right);
    const down = scroller.scrollTop + edgeScroll(at.y, top, bottom);
    const sideways = scrollMoves(boardScroller, { left });
    const downwards = scrollMoves(scroller, { top: down });
    if (!sideways && !downwards) return;
    if (sideways) boardScroller.scrollTo({ left, behavior: "instant" });
    if (downwards) scroller.scrollTo({ top: down, behavior: "instant" });
    this.#moved(time);
    this.#frame = nextFrame(this.#scrolled);
  };

  // A press of a grip and focus leaving a grip, each said as a message.
  #hear() {
    const { host } = this;
    const cardFrom = (path: EventTarget[], selector: string) => {
      const control = path.find(
        (target): target is HTMLElement =>
          target instanceof HTMLElement && target.matches(selector),
      );
      const card = control && cardHolding(control);
      return control &&
        card &&
        card.parentElement?.localName === "lf-column" &&
        card.parentElement.closest("lf-board") === host
        ? { control, card }
        : null;
    };
    this.#stops.push(
      onPress((start, path) => {
        if (start.button !== 0) return;
        const found = cardFrom(path, ".lf-grip");
        if (!found) return;
        this.#captureRects();
        const box = found.card.getBoundingClientRect();
        this.#since = start.timeStamp;
        this.send(
          BoardMessage.PressedGrip({
            card: found.card.id,
            time: start.timeStamp,
            touch: start.pointerType === "touch",
            at: { x: start.clientX, y: start.clientY },
            hand: {
              pointer: start.pointerId,
              offset: { x: start.clientX - box.left, y: start.clientY - box.top },
              width: box.width,
              height: box.height,
            },
          }),
        );
        return (end, completed) => {
          if (completed && end instanceof PointerEvent) {
            this.#at = { x: end.clientX, y: end.clientY };
            this.#moved(end.timeStamp);
          }
          this.send(
            completed
              ? BoardMessage.ReleasedPointer()
              : BoardMessage.CancelledPointer(),
          );
        };
      }),
    );
    // Leaving the grip drops the grab. A move that keeps focus on the grip, and the
    // window losing focus, tell no new location; a drop, focus falling to the body as a
    // change takes its node away, leaves the user where they were (dom/focus.js,
    // `onCurrentLocation`).
    this.#stops.push(
      onCurrentLocation((node, cause, left) => {
        if (cause === "drop" || node === left || !left) return;
        const found = cardFrom([left], ".lf-grip");
        if (found && gripOf(found.card) === left)
          this.send(BoardMessage.LeftGrip({ card: found.card.id }));
      }),
    );
  }
}

const ShowBoard = Mount.makeStream(
  "ShowBoard",
  { args: { show: Show } },
  (node: HTMLElement, _args, changes) =>
    Stream.callback<Message>((queue) =>
      Effect.gen(function* () {
        const light = new BoardLight(hostOf(node), node, (message) =>
          Queue.offerUnsafe(queue, message),
        );
        yield* Effect.addFinalizer(() => Effect.sync(() => light.close()));
        yield* Stream.runForEach(changes, ({ show }) =>
          Effect.sync(() => light.show(show)),
        );
      }),
    ),
);

// How near an edge of a scroller the pointer brings it to scroll, and how far it
// scrolls in a frame at the very edge, in px.
const EDGE = 32;
const SPEED = 12;

// The slot under (x, y) for `card`, in the column of this board the pointer is over,
// or null where it is over none that takes the card.
function slotAt(
  host: HTMLElement,
  card: string,
  takes: ReadonlySet<string>,
  { x, y }: Point,
): Slot | null {
  const root = host.getRootNode() as Document | ShadowRoot;
  // The topmost element alone says what covers the board: Firefox leaves out of a
  // shadow root's list of elements those outside it, such as the panel.
  const top = root.elementFromPoint(x, y);
  if (!top || !host.contains(top)) return null;
  const column = root
    .elementsFromPoint(x, y)
    .find((hit) => hit.localName === "lf-column" && hit.closest("lf-board") === host);
  if (!(column instanceof HTMLElement) || !takes.has(column.id)) return null;
  const box = column.getBoundingClientRect();
  // Layout offsets are the column's own px, which a transform around the board scales.
  const scale = column.offsetHeight ? box.height / column.offsetHeight : 1;
  const middle = (shown: HTMLElement) =>
    box.top + (column.clientTop + shown.offsetTop + shown.offsetHeight / 2) * scale;
  const cards = cardsIn(column);
  const at = cards.findIndex((shown) => shown.id === card);
  if (at < 0) {
    const index = cards.findIndex((shown) => middle(shown) > y);
    return { column: column.id, index: index < 0 ? cards.length : index };
  }
  for (let i = 0; i < at; i++)
    if (y < middle(cards[i]!)) return { column: column.id, index: i };
  for (let i = cards.length - 1; i > at; i--)
    if (y > middle(cards[i]!)) return { column: column.id, index: i };
  return { column: column.id, index: at };
}

// How far to scroll `box` this frame along one axis, for a pointer at `at` between the
// box's visible `low` and `high` edges: toward the edge it stands near, faster nearer.
const edgeScroll = (at: number, low: number, high: number) =>
  at < low + EDGE
    ? -Math.ceil(SPEED * (1 - Math.max(0, at - low) / EDGE))
    : at > high - EDGE
      ? Math.ceil(SPEED * (1 - Math.max(0, high - at) / EDGE))
      : 0;

// Keep `boardColumnsOf` imported & referenced so column layout stays in one home.
export { boardColumnsOf };

export default defineWidget("lf-board", Board);
