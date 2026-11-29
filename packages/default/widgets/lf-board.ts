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
 * again, never from the gesture's placement. Presentation is theme CSS; authored
 * content is never replaced, so there is no failure of its own.
 *
 * A card with `shows` is the board's view of another widget's pick, such as a
 * proposal's answer in its own section, and the pick stays that widget's. The card binds
 * the widget's `choice` output (lf-card.js), so the board draws the card in the column
 * whose `value` the pick names, or in the first column without a `value` where the
 * pick names none or no column holds it. A pick there, an undo, a refusal and a
 * revision's retraction move the card with no state of the board's own. Dropping the
 * card in another column asks its owner, the widget whose choice it shows, to pick
 * that column's value with the invoker command `--choose`, from a button whose words
 * name the move, so Undo names it (`AskOwner`). The owner records the pick as its own or
 * refuses it, and either way the board then draws the card where the owner's choice
 * puts it. A column without a `value` asks for the empty pick. A column with one takes
 * the card only where one option carries that value, since a value two options carry
 * doesn't say which the user picks. A card no other column takes has its grip disabled.
 * The arrows only change a shown card's column: an order of the board's own would be a
 * second fact placed among columns the choice decides.
 *
 * The user chose this over the board reading the widget's state and recording the
 * widget's own verb, which tied the board to each widget's verbs, record kinds and
 * members, and needed a package function that reads any widget's state. An Answer
 * record, or a value on the question's group, would move the answer off the widget
 * that owns its words, options and obligation.
 *
 * `page check` and message admission refuse a `shows` naming a widget that holds no
 * `choice`, through the card's input. The user chose that refusal over the board
 * reporting a bad `shows` as it draws, since a contract-bound input gives it without a
 * registry map of the widgets a card may show. The append door admits a board move of
 * a card with `shows`, so the board never sends its own move for one (`send`) and,
 * once the choice has arrived, draws it by its choice whatever the board's move state
 * holds (`placementOf`).
 *
 * The board also says what it is non-visually: columns are labeled lists and cards
 * their items (`structure`), and each grip is named for the column its card now sits
 * in (the card's face). The roles are attributes on authored elements, and the light
 * DOM otherwise stays verbatim, which is what the anchor pass and the version diff
 * walk. A column's heading is the one title the default widgets draw from a `label`,
 * where option cards, board cards and samples show only what their author writes
 * (lf-options.js). The column is a list the board builds, and its heading is that
 * list's name beside its card count. An authored heading would be a child the column's
 * `members` content refuses, and a non-item inside a list a screen reader reads as one
 * of its items. The heading is the module's span, aria-hidden, so the label reaches the
 * tree once, as the list's name, rather than twice; it is two things at once, the words
 * a user selects to comment on the column and the list's name, so it stands in the
 * light DOM as the page speaking (`data-lf-said`), where selection and page search
 * reach it, and generated (`data-lf-gen`), so the diff looks away.
 *
 * How it is drawn: a decorating widget, in light-DOM parts beside the author's children
 * (browser/AGENTS.md, "Renderers"), with no shadow root, since nothing it draws needs
 * one.
 *
 * - The authored children are the author's, and the page's record: each card stands in
 *   the column and at the rank the placement puts it, the `move` record's form, so the
 *   board writes that order into the light DOM as lf-options writes `selected`. No view
 *   draws the author's nodes, so one Mount does (`ShowBoard`): it places each card with
 *   Leaf's `move`, which keeps the user's focus in a card it carries to another column,
 *   says the headings and counts, and gives each card its face (lf-card.js, the `face`
 *   property). It also hears what only the host's nodes and the document say: a press
 *   on a grip and each move of that pointer, a phone button's press and focus leaving
 *   a held grip, all through one queue, so the board hears a press, its moves and its
 *   release in the order they came.
 * - The Model holds what the user is doing: the card held, where it was picked up and
 *   the placement drawn meanwhile, the card standing where it would land (`drag`); a
 *   pointer's press on a grip not yet far enough to drag (`press`); and the placement a
 *   drop left, until Leaf's reading of the board next moves (`landed`, which
 *   `AwaitReading` hears). The view draws the first of these that stands, else Leaf's
 *   `state`, so a drop, a cancel, an undo, a refusal and a revision all place a card
 *   the same way: the placement changes and `ShowBoard` places the cards again.
 * - The view draws the label under the pointer, sized as its card was. While a pointer
 *   presses a grip, `ShowBoard` works out the slot under it from the column the browser
 *   finds there, and scrolls the board or its scroller while the pointer stands at an
 *   edge. `HoldBoard` says the user's hold.
 *
 * The drag is the platform's Pointer Events, with Leaf's `onPress` following each press
 * through its end or cancellation, as Leaf's own drags (a thread card's grip, a drawn
 * stroke) follow theirs. SortableJS, which drew it before, moved the card nodes itself,
 * so the board had to hold its own drawing for every gesture and undo could only replay
 * into what Sortable had left. The headless libraries move nodes too or ride native
 * drag and drop: dnd-kit's feedback lifts the dragged node into the top layer with a
 * placeholder beside it, and Pragmatic drag and drop needs a `draggable` card, in which
 * Firefox lets no one select words to comment on. Native drag and drop has the same
 * cost and draws its own image under the pointer. Pointer Events report and move
 * nothing; what they leave to the board is the slot under the pointer and the
 * autoscroll at an edge.
 *
 * Keys. The grip's rows are the board's, since they read the gesture the board holds:
 * `ShowBoard` makes each card's rows once and the card's view states them on its grip
 * with `Keys`, where a key scope of one control's own belongs. Each row runs a function
 * that reads the board's latest drawing when its key is pressed and sends the board a
 * message, since a row's `message` would reach the card that drew it. Grabbing says
 * where the card starts and which keys act on it now (`AnnounceGrab`). The page's own
 * keys still work mid-grab, and
 * that is not an oversight: any of them that takes focus off the grip (c into the
 * composer, d to the next Decision) moves the user's current location off it, and that
 * cancels the grab and puts the card back where it was. A held card therefore cannot be
 * stranded by a press that moves the user elsewhere, which is what suspending the page
 * would have been for. */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  elementById,
  focusDestination,
  motion,
  move,
  onCurrentLocation,
  onPress,
  scrollerFor,
  scrollIntoView,
  whileConnected,
} from "/runtime/widget-api.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { Announce, RecordAction } from "/runtime/widget-services.js";
import { offerAttributes } from "/runtime/lib/controls.js";
import { keeps, keepsText } from "/runtime/lib/keeps.js";
import { scrollMoves } from "/runtime/lib/scroll-range.js";
import { PRESS, rowArrows } from "/runtime/lib/keys.js";
import { byRank, rankAt } from "/runtime/lib/rank.js";
import { ANNOUNCE, HOLD } from "/runtime/lib/widget-events.js";
import { CardFace, cardHolding, gripOf, ownerOf } from "./lf-card.js";

/** A `choice` value, as the registry's `$data.contracts` declares it. */
const Choice = Schema.Struct({
  value: Schema.String,
  options: Schema.Array(Schema.Struct({ value: Schema.String, label: Schema.String })),
  disabled: Schema.Boolean,
});
type Choice = typeof Choice.Type;

/** Every column's cards in order, by id. */
const Placement = Schema.Record(Schema.String, Schema.Array(Schema.String));
type Placement = Readonly<Record<string, readonly string[]>>;

const Column = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  value: Schema.String,
});
type Column = typeof Column.Type;

/** A card as the board's inputs read it: its name, the id its `shows` names, and the
 *  choice Leaf set on it. */
const CardInput = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  shows: Schema.NullOr(Schema.String),
  choice: Schema.NullOr(Choice),
});
type CardInput = typeof CardInput.Type;

const BoardProps = Schema.Struct({
  ...widgetProps,
  host: Schema.optional(Schema.instanceOf(HTMLElement)),
  exhibit: Schema.Boolean,
  columns: Schema.Array(Column),
  cards: Schema.Array(CardInput),
});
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
  // The placement a move leaves, drawn from its drop until Leaf's reading of the board
  // next moves or the move's record settles. A drop draws before Leaf has set the state
  // the move gives, and drawing the state as it stood would put the card back for an
  // instant and place every card of its columns twice.
  landed: Schema.NullOr(Placement),
  // The card whose grip the user is put on once it stands in `column`, and whether that
  // brings the card into view, numbered so each ask is spent once.
  reveal: Schema.NullOr(Reveal),
  asks: Schema.Number,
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
  // Leaf's reading of the board moved while a move's placement stood (`landed`).
  ChangedReading: {},
  // The move's record settled, admitted, refused or unrecorded (`landed`).
  CompletedRecordAction: {},
});
type Message = typeof BoardMessage.Type;

// How far a pressed pointer moves before it drags its card, so a press that stays put
// stays a press, and how long a finger rests on a grip before it can drag, in ms, so a
// swipe that starts on a grip moves nothing.
const TOLERANCE = 4;
const REST = 120;

const columnsOf = (host: Element) => [
  ...host.querySelectorAll<HTMLElement>(":scope > lf-column"),
];
// Own cards only (`:scope` keeps a nested board's cards out).
const cardsOf = (host: Element) => [
  ...host.querySelectorAll<HTMLElement>(":scope > lf-column > lf-card"),
];
const cardsIn = (column: Element) => [
  ...column.querySelectorAll<HTMLElement>(":scope > lf-card"),
];
const hostOf = (node: Element) => node.closest<HTMLElement>("lf-board")!;

/** Ask the widget whose choice `card` shows to pick `value`, from a button the board
 *  makes and keeps out of the page, whose words name the move (`package-data.md`,
 *  "Asking another widget to act"). */
export const AskOwner = Command.make(
  "AskOwner",
  {
    args: {
      host: Schema.instanceOf(HTMLElement),
      card: Schema.String,
      value: Schema.String,
      says: Schema.String,
    },
  },
  ({ host, card, value, says }) =>
    Effect.sync(() => {
      const shown = cardsOf(host).find((candidate) => candidate.id === card);
      const id = shown && ownerOf(shown);
      const owner = shown && id ? elementById(id, shown) : null;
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
      host: Schema.instanceOf(HTMLElement),
      card: Schema.String,
      words: Schema.String,
    },
  },
  ({ host, card, words }) =>
    Effect.sync(() => {
      const shown = cardsOf(host).find((candidate) => candidate.id === card);
      const rows = shown && gripOf(shown)?.lfCommands?.rows;
      window.dispatchEvent(new CustomEvent(ANNOUNCE, { detail: { words, rows } }));
      return Component.noop;
    }),
);

// Whether `--choose` takes `value`: the empty pick, or the one option carrying it.
const takes = (choice: Choice, value: string) =>
  !value || choice.options.filter((option) => option.value === value).length === 1;

const available = (props: Props) =>
  Boolean(
    (props.state as { move?: { available?: boolean } } | undefined)?.move?.available,
  );

// The board's own move state, which positions every card it places.
const position = (props: Props) => {
  const state = (
    props.state as { move?: { value: Placement; ranks?: Record<string, string> } }
  ).move;
  if (!state || !state.ranks) throw new Error("Board requires positional move state");
  return { value: state.value, ranks: state.ranks };
};

// Where a card showing a choice stands: the first column holding the value the choice
// names, else the first holding none.
const columnFor = (columns: readonly Column[], value: string) =>
  columns.find((column) => column.value === value) ??
  columns.find((column) => column.value === "") ??
  null;

/** Every column's cards in order: the board's own move state, with each card that shows
 *  a choice moved to the column that choice names, or null where Leaf has given the
 *  board no reading, as for a quoted board. Each column lists its cards by rank, which
 *  the authored order and the board's own moves set. */
export function placementOf(props: Props): Placement | null {
  if (props.state === undefined) return null;
  const { value, ranks } = position(props);
  const chosen = new Map<string, string>();
  for (const card of props.cards) {
    const target =
      card.shows && card.choice && columnFor(props.columns, card.choice.value);
    if (target && target.id in value) chosen.set(card.id, target.id);
  }
  const columns: Record<string, string[]> = Object.fromEntries(
    Object.entries(value).map(([id, cards]) => [
      id,
      cards.filter((c) => !chosen.has(c)),
    ]),
  );
  for (const [card, column] of chosen) columns[column]!.push(card);
  for (const cards of Object.values(columns)) cards.sort(byRank(ranks));
  return columns;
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
const takesCard = (card: CardInput, column: Column) =>
  !card.shows || Boolean(card.choice && takes(card.choice, column.value));

// A card with `shows` moves when the user can change the choice it shows and a column
// other than its own takes it, so never where it shows none, and every other card when
// the board's own move can. A card no column takes would offer a grip that grabs and
// then moves nowhere.
const movable = (props: Props, card: CardInput, at: string | null) =>
  card.shows
    ? Boolean(
        card.choice &&
        !card.choice.disabled &&
        props.columns.some((column) => column.id !== at && takesCard(card, column)),
      )
    : available(props);

const cardOf = (props: Props, id: string) => props.cards.find((card) => card.id === id);
const labelOf = (props: Props, id: string) =>
  props.columns.find((column) => column.id === id)?.label ?? id;
const titleOf = (props: Props, id: string) => cardOf(props, id)?.title ?? id;

// Where a card stands, in the idiom every arrow step announces.
const where = (props: Props, placement: Placement, card: string) => {
  const slot = slotOf(placement, card);
  const cards = (slot && placement[slot.column]) ?? [];
  return `${labelOf(props, slot?.column ?? "")}, position ${(slot?.index ?? 0) + 1} of ${cards.length}`;
};

const announce = (words: string) => Announce.make({ words }).pipe(Command.asNoop);

const revealing = (model: Model, card: string, column: string, scroll: boolean) => ({
  reveal: { card, column, scroll, ask: model.asks + 1 },
  asks: model.asks + 1,
});

const released = { drag: null, press: null };

type Step = {
  props: Props;
  model: Model;
  evolve: (fields: Partial<Model>) => any;
};

// One completed move, by any route: the card's rank among the destination's other
// cards as the user saw them (`seen`), sent once, so the move stays put whichever other
// moves stand, those another tab made during the gesture included. The gesture's name
// follows the branch the user can see — a card kept in its column was reordered, not
// moved to where it already was. A card showing a choice asks its owner instead, and a
// move within its column asks for nothing.
function send(
  $: Step,
  next: Partial<Model>,
  card: string,
  from: string,
  to: Slot,
  seen: { placement: Placement; ranks: Readonly<Record<string, string>> },
) {
  const props = $.props;
  const label = labelOf(props, to.column);
  if (!props.host || props.state === undefined) return $.evolve(next);
  if (cardOf(props, card)?.shows)
    return to.column === from
      ? $.evolve(next)
      : $.evolve(next).run(
          AskOwner.make({
            host: props.host,
            card,
            value: props.columns.find((column) => column.id === to.column)?.value ?? "",
            says: `Moved “${titleOf(props, card)}” to ${label}`,
          }),
        );
  return $.evolve({ ...next, landed: withCard(seen.placement, card, to) }).run(
    RecordAction.make({
      verb: "move",
      detail: {
        unit: card,
        value: to.column,
        // Among the cards as the board shows them, those standing by a choice included.
        rank: rankAt(
          { value: seen.placement, ranks: seen.ranks },
          to.column,
          to.index,
          card,
        ),
      },
      says: `${to.column === from ? "Reordered in" : "Moved to"} ${label}`,
    }).pipe(Command.as(BoardMessage.CompletedRecordAction())),
  );
}

// The card held, put down where it stands now: recorded where it moved, else let go.
function drop($: Step) {
  const { drag } = $.model;
  const to = drag && slotOf(drag.placement, drag.card);
  if (!drag || !to) return $.evolve(released);
  if (to.column === drag.from.column && to.index === drag.from.index)
    return $.evolve(released);
  return send($, released, drag.card, drag.from.column, to, drag);
}

// The card held, returned to where it was picked up. Escape keeps the user on its grip
// and brings it into view; focus leaving restores the card without taking the viewport
// from the control the user deliberately entered.
function cancel($: Step, refocus: boolean, next: Partial<Model> = released) {
  const { drag } = $.model;
  if (!drag) return $.evolve(next);
  return $.evolve({
    ...next,
    ...(refocus
      ? revealing($.model, drag.card, drag.from.column, true)
      : { reveal: null }),
  }).run(announce(`${titleOf($.props, drag.card)} — move cancelled`));
}

// A new hold of `card`, from the placement Leaf's state gives, or null where the card
// can't move.
function taken(props: Props, card: string) {
  const placement = placementOf(props);
  const shown = cardOf(props, card);
  const from = placement && slotOf(placement, card);
  if (!placement || !shown || !from || !movable(props, shown, from.column)) return null;
  return { card, from, placement, ranks: position(props).ranks };
}

export const Board = Html.component({
  name: "Board",
  props: BoardProps,
  model: BoardModel,
  message: BoardMessage,
}).make({
  init: () => ({ drag: null, press: null, landed: null, reveal: null, asks: 0 }),
  update: {
    // One gesture at a time: a grab, or a pointer's press or drag, holds the board.
    PressedGrab: ($, { card }) => {
      const { props, model } = $;
      const grab = !model.drag && !model.press && taken(props, card);
      if (!grab || !props.host) return model;
      return $.evolve({
        drag: { ...grab, pointer: null },
        reveal: null,
      }).run(
        AnnounceGrab.make({
          host: props.host,
          card,
          words: `${titleOf(props, card)} grabbed — ${where(props, grab.placement, card)}`,
        }),
      );
    },
    // Up and Down move the card within its column, and past its end into the column
    // the step points at where that stands there. Left and Right move it to the
    // previous or next column that takes it, at the same index, past the target's end
    // where it holds fewer.
    PressedStep: ($, { column: dCol, row: dRow, crosses }) => {
      const { drag } = $.model;
      const props = $.props;
      const shown = drag && !drag.pointer && cardOf(props, drag.card);
      const at = drag && slotOf(drag.placement, drag.card);
      if (!drag || !shown || !at) return $.model;
      const cards = drag.placement[at.column] ?? [];
      let target: string | undefined;
      let index: number;
      if (dRow) {
        if (at.index + dRow >= 0 && at.index + dRow < cards.length) {
          target = at.column;
          index = at.index + dRow;
        } else {
          const ids = props.columns.map((column) => column.id);
          target = crosses ? ids[ids.indexOf(at.column) + dRow] : undefined;
          index =
            dRow > 0
              ? 0
              : (drag.placement[target ?? ""] ?? []).filter((c) => c !== drag.card)
                  .length;
        }
      } else {
        const ids = props.columns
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
      }).run(announce(`${shown.title} — ${where(props, placement, drag.card)}`));
    },
    PressedDrop: ($) => ($.model.drag && !$.model.drag.pointer ? drop($) : $.model),
    PressedCancel: ($) => ($.model.drag ? cancel($, true) : $.model),
    // A press on a grip becomes a drag once it moves. A press on the grabbed card's grip
    // folds the grab into the drag, so unsent arrow steps become part of the one
    // recorded move; a press on another card lets the grab go, as focus leaving would.
    PressedGrip: ($, { card, ...pressed }) => {
      const { drag, press } = $.model;
      if (press || drag?.pointer) return $.model;
      if (drag?.card !== card && !taken($.props, card)) return $.model;
      const next = { press: { card, ...pressed } };
      return drag && drag.card !== card
        ? cancel($, false, { drag: null, ...next })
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
      const held = drag?.card === press.card ? drag : taken($.props, press.card);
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
    ReleasedPointer: ($) =>
      $.model.drag?.pointer
        ? drop($)
        : $.model.press
          ? $.evolve({ press: null })
          : $.model,
    CancelledPointer: ($) =>
      $.model.drag?.pointer
        ? cancel($, true)
        : $.model.press
          ? $.evolve({ press: null })
          : $.model,
    // A phone's button moves the card to the end of the column it names, and the view
    // and the user with it.
    PressedDestination: ($, { card, column }) => {
      const { props, model } = $;
      const target = props.columns.find((c) => c.id === column);
      const held = !model.drag && !model.press && taken(props, card);
      if (!held || !target || held.from.column === column) return model;
      if (!takesCard(cardOf(props, card)!, target)) return model;
      const index = (held.placement[column] ?? []).filter((c) => c !== card).length;
      return send(
        $,
        revealing(model, card, column, true),
        card,
        held.from.column,
        { column, index },
        held,
      );
    },
    ChangedReading: ($) => $.evolve({ landed: null }),
    CompletedRecordAction: ($) =>
      $.model.landed ? $.evolve({ landed: null }) : $.model,
    LeftGrip: ($, { card }) =>
      $.model.drag && !$.model.drag.pointer && $.model.drag.card === card
        ? cancel($, false)
        : $.model,
  },
  view: (h, model) => {
    const props = h.props;
    const placement = model.drag?.placement ?? model.landed ?? placementOf(props);
    const holding = model.drag !== null;
    const faces: Record<string, Show["faces"][string]> = {};
    const standing = new Map(
      Object.entries(placement ?? {}).flatMap(([column, cards]) =>
        cards.map((card) => [card, column] as const),
      ),
    );
    if (!props.exhibit && placement)
      for (const card of props.cards) {
        const at = standing.get(card.id) ?? null;
        faces[card.id] = {
          title: card.title,
          column: at ? labelOf(props, at) : "",
          movable: movable(props, card, at),
          held: model.drag?.card === card.id,
          destinations:
            props.columns.length < 2
              ? []
              : props.columns.map((column) => ({
                  column: column.id,
                  label: column.label,
                  offered: column.id !== at && takesCard(card, column),
                })),
        };
      }
    const { drag, press } = model;
    const pointer = drag?.pointer ? { card: drag.card, ...drag.pointer } : null;
    const pressing = press ?? pointer;
    const pressed = pressing && cardOf(props, pressing.card);
    const show: Show = {
      exhibit: props.exhibit,
      placement,
      faces,
      lifted: drag && !drag.pointer ? drag.card : null,
      dragged: pointer?.card ?? null,
      holding: holding || press !== null,
      reveal: model.reveal,
      shows: Object.fromEntries(
        props.cards.map((card) => [card.id, Boolean(card.shows)]),
      ),
      follow:
        pressing && pressed
          ? {
              card: pressed.id,
              pointer: pressing.hand.pointer,
              dragging: pointer !== null,
              // A card always goes back to where it was picked up, though its choice
              // names that column with an option another one shares.
              takes: props.columns
                .filter(
                  (column) =>
                    takesCard(pressed, column) ||
                    column.id === (drag?.from.column ?? standing.get(pressed.id)),
                )
                .map((column) => column.id),
            }
          : null,
    };
    return h.div.style({ display: "contents" }).children(
      h.span.key("cards").attr("hidden", "").onMount(ShowBoard({ show })),
      h.span.key("hold").attr("hidden", "").onMount(HoldBoard({ holding })),
      h.span
        .key("landing")
        .attr("hidden", "")
        .onMount(AwaitReading({ landed: model.landed !== null, reading: props.state })),
      pointer
        ? h.div
            .key("label")
            .attrs(offerAttributes("div", "lf-motion-preview lf-inhand"))
            .attr("aria-hidden", "true")
            .attr("inert", "")
            .style({
              left: `${pointer.at.x - pointer.hand.offset.x}px`,
              top: `${pointer.at.y - pointer.hand.offset.y}px`,
              width: `${pointer.hand.width}px`,
              height: `${pointer.hand.height}px`,
            })
            .children(titleOf(props, pointer.card))
        : null,
    );
  },
});

// What the view hands `ShowBoard`, which acts only where a draw changes it, as each
// pointer move draws the view. Its schema compares it field by field.
const { rows: _rows, ...seen } = CardFace.fields;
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
  faces: Schema.Record(Schema.String, Schema.Struct(seen)),
  // The card a grab holds, and the card a pointer drags.
  lifted: Schema.NullOr(Schema.String),
  dragged: Schema.NullOr(Schema.String),
  holding: Schema.Boolean,
  reveal: Schema.NullOr(Reveal),
  shows: Schema.Record(Schema.String, Schema.Boolean),
  // The pointer pressing a card's grip, whose moves the board follows: which card and
  // pointer, whether it drags yet, and the columns that take the card.
  follow: Schema.NullOr(Follow),
});
type Show = typeof Show.Type;
type Send = (message: Message) => void;

// What a board is, said in roles: each column a labeled list, each card an item in it.
// What says so visually is boxes side by side — geometry, which the accessibility tree
// doesn't carry — so without this a board is one flat run of cards and Move buttons,
// and which column a card is in, the one fact about it not in its own text, is never
// announced. Roles describe rather than afford, so this holds for a quoted board too:
// an exhibit is read like anything else, it just takes no input.
function structure(host: HTMLElement) {
  for (const column of columnsOf(host)) {
    keeps(column, "role", "list");
    keeps(column, "aria-label", column.getAttribute("label"));
    for (const card of cardsIn(column)) keeps(card, "role", "listitem");
    if (!column.querySelector(":scope > .lf-column-name")) {
      const heading = document.createElement("span");
      heading.className = "lf-column-name";
      keeps(heading, "data-lf-gen", "1");
      heading.toggleAttribute("data-lf-said", true);
      // The column already carries these words as its name, so the heading is the
      // visible half only: the tree hears them once, the user can still select them,
      // and the theme's generated copy is left to the no-script case.
      heading.setAttribute("aria-hidden", "true");
      heading.textContent = column.getAttribute("label");
      // How many cards stand in the column, beside its heading rather than in it, so
      // the heading's words stay the column's name. Generated like the heading, and
      // quotable like it: a figure the user can see is one they can point at. The list
      // already tells a screen reader its length, so it is the visible half only.
      const count = document.createElement("span");
      count.className = "lf-column-count";
      keeps(count, "data-lf-gen", "1");
      count.setAttribute("aria-hidden", "true");
      column.prepend(heading);
      heading.after(count);
    }
    keepsText(
      column.querySelector(":scope > .lf-column-count"),
      cardsIn(column).length,
    );
  }
}

// Place every card where `placement` says, measuring once around the placement so
// FLIP animates the resulting layout together, from where each card paints now, so a
// reversal continues where the user sees the card. The card the user is put on is
// revealed before FLIP puts its paint back at the old box; the reveal's glide and the
// card's motion then run together. Returns whether the card the reveal names stood in
// its column, which spends the reveal.
function arrange(
  host: HTMLElement,
  placement: Placement,
  reveal: { card: string; column: string; scroll: boolean } | null,
) {
  const columns = new Map(columnsOf(host).map((column) => [column.id, column]));
  const cards = new Map(cardsOf(host).map((card) => [card.id, card]));
  // The columns whose cards stand otherwise than the placement says. Only their cards
  // move, so only theirs are measured and carried (FLIP).
  const changed = [...columns].filter(([id, column]) => {
    const order = placement[id] ?? [];
    const current = cardsIn(column);
    return (
      current.length !== order.length || current.some((card, i) => card.id !== order[i])
    );
  });
  const first = new Map(
    changed.flatMap(([id]) =>
      (placement[id] ?? []).flatMap((cardId) => {
        const card = cards.get(cardId);
        if (!card) return [];
        const painted = card.getBoundingClientRect();
        for (const animation of card.getAnimations()) animation.cancel();
        return [[card, painted] as const];
      }),
    ),
  );
  for (const [id, column] of changed) {
    // Each card goes before the one standing where the next belongs, read once from
    // the column's children rather than again for every card. A card leaving the
    // column is passed over, so the cards that stay don't move for it, which would
    // reset a selection in their words.
    const order = (placement[id] ?? []).flatMap((cardId) => cards.get(cardId) ?? []);
    const stays = new Set(order);
    const following = (from: Element | null) => {
      while (from && (from.localName !== "lf-card" || !stays.has(from as HTMLElement)))
        from = from.nextElementSibling;
      return from;
    };
    let next = following(column.firstElementChild);
    for (const card of order) {
      if (card !== next) move(column, card, next);
      else next = following(card.nextElementSibling);
    }
  }
  const shown = reveal && cards.get(reveal.card);
  const revealed = Boolean(shown && shown.parentElement?.id === reveal?.column);
  if (shown && revealed) {
    const grip = gripOf(shown);
    const root = grip?.getRootNode() as Document | ShadowRoot | undefined;
    if (grip && root?.activeElement !== grip) focusDestination(grip, "return");
    if (reveal?.scroll) scrollIntoView(shown, { behavior: "smooth", block: "nearest" });
  }
  if (!first.size) return revealed;
  const movements: Promise<unknown>[] = [];
  for (const [card, before] of first) {
    const last = card.getBoundingClientRect();
    const dx = before.left - last.left;
    const dy = before.top - last.top;
    if (dx || dy) {
      const played = motion(
        card,
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
        150,
      );
      if (played) movements.push(played.finished);
    }
  }
  const layout = () =>
    host.dispatchEvent(new CustomEvent("lf-layout", { bubbles: true, composed: true }));
  layout();
  if (movements.length) void Promise.allSettled(movements).then(layout);
  return revealed;
}

// The grip's rows for one card, made once and reading the board's latest drawing when
// a key is pressed.
function rowsFor(host: HTMLElement, card: HTMLElement, latest: () => Show, send: Send) {
  const id = card.id;
  const held = () => latest().lifted === id;
  // Columns run the way the page's words do, so left is the previous column only in
  // left-to-right text; the title names the column, which holds whichever way the board
  // lays them out.
  const [back] = rowArrows(host);
  const column = (binding: string) =>
    `Move it to the ${binding === back ? "previous" : "next"} column`;
  // A card showing a choice only changes column, so it has no up or down.
  const routes = [
    { id: "board.move-up", binding: "ArrowUp", title: "Move it up" },
    { id: "board.move-down", binding: "ArrowDown", title: "Move it down" },
    { id: "board.move-left", binding: "ArrowLeft", title: column("ArrowLeft") },
    { id: "board.move-right", binding: "ArrowRight", title: column("ArrowRight") },
  ].slice(latest().shows[id] ? 2 : 0);
  const rows: NonNullable<HTMLElement["lfCommands"]>["rows"] = [
    {
      id: "board.grab",
      keys: PRESS,
      title: "grab the card",
      when: () => Boolean(latest().faces[id]?.movable) && !latest().holding,
      run: () => send(BoardMessage.PressedGrab({ card: id })),
    },
    {
      id: "board.move",
      keys: routes.map((route) => route.binding),
      routes,
      label: "arrows",
      title: "move",
      when: held,
      repeat: true,
      // The card goes where it is moved, and the view and the user with it.
      travels: true,
      runKey: (binding: string) => {
        const [back, ahead] = rowArrows(host);
        const row = binding === "ArrowUp" ? -1 : binding === "ArrowDown" ? 1 : 0;
        send(
          BoardMessage.PressedStep({
            column: binding === back ? -1 : binding === ahead ? 1 : 0,
            row,
            crosses: Boolean(row) && stacked(card, row),
          }),
        );
      },
    },
    {
      id: "board.drop",
      keys: PRESS,
      title: "drop",
      when: held,
      run: () => send(BoardMessage.PressedDrop()),
    },
    {
      id: "board.cancel",
      keys: ["Escape"],
      title: "cancel the move",
      travels: true,
      when: () => held() || latest().dragged === id,
      run: () => send(BoardMessage.PressedCancel()),
    },
  ];
  return rows;
}

// Whether the column a row step past the end of `card`'s column points at stands on
// that side of it, as it does where the board stacks its columns; side by side,
// nothing stands there and the card stays.
function stacked(card: HTMLElement, row: number) {
  const column = card.parentElement;
  const columns = column?.parentElement ? columnsOf(column.parentElement) : [];
  const beside = column && columns[columns.indexOf(column) + row];
  if (!column || !beside) return false;
  const here = column.getBoundingClientRect();
  const there = beside.getBoundingClientRect();
  return row > 0 ? there.top >= here.bottom - 1 : there.bottom <= here.top + 1;
}

/** What the board states on the author's elements, and hears from them, while its
 *  root stands. */
class BoardLight {
  readonly host: HTMLElement;
  readonly send: Send;
  #latest: Show | null = null;
  #rows = new WeakMap<HTMLElement, ReturnType<typeof rowsFor>>();
  #faces = new WeakMap<HTMLElement, string>();
  #marked = new Set<HTMLElement>();
  #revealed = 0;
  #stops: (() => void)[] = [];
  #follow: Follow | null = null;
  #listening: AbortController | null = null;
  #at: Point | null = null;
  // When the press went down, the event's `timeStamp`.
  #since = 0;
  #frame = 0;

  constructor(host: HTMLElement, send: Send) {
    this.host = host;
    this.send = send;
  }

  close() {
    this.#following(null);
    for (const stop of this.#stops) stop();
    for (const card of this.#marked) card.classList.remove("lf-lift", "lf-ghost");
    this.#marked.clear();
  }

  show(show: Show) {
    const first = !this.#latest;
    this.#latest = show;
    const { host } = this;
    if (first) {
      host.toggleAttribute("data-lf-scroll", true);
      if (!show.exhibit) this.#hear();
    }
    if (show.placement && !show.exhibit) {
      const reveal =
        show.reveal && show.reveal.ask !== this.#revealed ? show.reveal : null;
      if (arrange(host, show.placement, reveal) && reveal) this.#revealed = reveal.ask;
    }
    structure(host);
    if (show.exhibit) return;
    const cards = cardsOf(host);
    for (const card of cards) {
      const face = show.faces[card.id];
      if (!face) continue;
      const rows =
        this.#rows.get(card) ?? rowsFor(host, card, () => this.#latest!, this.send);
      this.#rows.set(card, rows);
      const said = JSON.stringify(face);
      if (this.#faces.get(card) === said) continue;
      this.#faces.set(card, said);
      (card as HTMLElement & { face?: CardFace }).face = { ...face, rows };
    }
    this.#following(show.follow);
    // A grabbed card says so with its contour (`lf-lift`), and a dragged one also
    // stands as the slot the drop would fill (`lf-ghost`).
    for (const card of cards) {
      const lift = card.id === show.lifted || card.id === show.dragged;
      const ghost = card.id === show.dragged;
      card.classList.toggle("lf-lift", lift);
      card.classList.toggle("lf-ghost", ghost);
      if (lift) this.#marked.add(card);
      else this.#marked.delete(card);
    }
  }

  // While a pointer presses a grip, each move it makes, with the slot under it, and, at
  // an edge of the board or its scroller while it drags, a scroll each frame, which
  // moves the slot under a still pointer. A mouse that comes back over the page with
  // its button up was let go where the page couldn't hear it, which cancels the press.
  // These go through the one queue the press and its release take, so the board hears
  // them in the order the pointer made them.
  #following(follow: Follow | null) {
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
      cancelAnimationFrame(this.#frame);
      this.#frame = 0;
      this.#at = null;
    }
    this.#follow = follow;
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
    if (!this.#frame) this.#frame = requestAnimationFrame(this.#scrolled);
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
    const { host } = this;
    const at = this.#at;
    if (!at || !this.#follow?.dragging) return;
    const board = host.getBoundingClientRect();
    const scroller = scrollerFor(host);
    const { top, bottom } =
      scroller === document.scrollingElement
        ? { top: 0, bottom: innerHeight }
        : scroller.getBoundingClientRect();
    const left = host.scrollLeft + edgeScroll(at.x, board.left, board.right);
    const down = scroller.scrollTop + edgeScroll(at.y, top, bottom);
    const sideways = scrollMoves(host, { left });
    const downwards = scrollMoves(scroller, { top: down });
    if (!sideways && !downwards) return;
    if (sideways) host.scrollTo({ left, behavior: "instant" });
    if (downwards) scroller.scrollTo({ top: down, behavior: "instant" });
    this.#moved(time);
    this.#frame = requestAnimationFrame(this.#scrolled);
  };

  // A press of a grip, a press of a phone button, and focus leaving a grip, each said
  // as a message.
  #hear() {
    const { host } = this;
    const cardFrom = (path: EventTarget[], selector: string) => {
      const control = path.find(
        (target): target is HTMLElement =>
          target instanceof HTMLElement && target.matches(selector),
      );
      const card = control && cardHolding(control);
      return control && card && card.parentElement?.parentElement === host
        ? { control, card }
        : null;
    };
    this.#stops.push(
      onPress((start, path) => {
        if (start.button !== 0) return;
        const found = cardFrom(path, ".lf-grip");
        if (!found) return;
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
    const click = (event: MouseEvent) => {
      const found = cardFrom(event.composedPath(), ".lf-board-destination");
      const column = found?.control.dataset.lfBoardTarget;
      if (found && column)
        this.send(BoardMessage.PressedDestination({ card: found.card.id, column }));
    };
    host.addEventListener("click", click);
    this.#stops.push(() => host.removeEventListener("click", click));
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
        const light = new BoardLight(hostOf(node), (message) =>
          Queue.offerUnsafe(queue, message),
        );
        yield* Effect.addFinalizer(() => Effect.sync(() => light.close()));
        yield* Effect.forkScoped(
          Stream.runForEach(changes, ({ show }) => Effect.sync(() => light.show(show))),
        );
      }),
    ),
);

// The user's hold through the gesture, settled as the card is put down or the root
// closes: `lf-hold` keeps revisions and undo off the cards under the hand.
const HoldBoard = Mount.make(
  "HoldBoard",
  { args: { holding: Schema.Boolean } },
  (node: HTMLElement, _args, changes) =>
    Effect.gen(function* () {
      const host = hostOf(node);
      let hold: PromiseWithResolvers<void> | null = null;
      const release = () => {
        hold?.resolve();
        hold = null;
      };
      yield* Effect.addFinalizer(() => Effect.sync(release));
      yield* Stream.runForEach(changes, ({ holding }) =>
        Effect.sync(() => {
          if (!holding) return release();
          if (hold) return;
          hold = Promise.withResolvers<void>();
          host.dispatchEvent(
            Object.assign(new Event(HOLD, { bubbles: true, composed: true }), {
              complete: hold.promise,
            }),
          );
        }),
      );
      return Component.noop;
    }),
);

// Says when Leaf sets the board's state while a drop's placement stands: its next
// reading, the move's own or one an undo or another tab brings. It stands for as long
// as the board, since a node the view adds or takes away inside the board changes the
// page's reading, which every reader of the page's words would then make again.
const AwaitReading = Mount.makeStream(
  "AwaitReading",
  {
    args: {
      landed: Schema.Boolean,
      // Leaf sets a new state for each reading, so a draw compares it by identity.
      reading: Schema.Unknown.pipe(
        Schema.overrideToEquivalence(() => (a, b) => a === b),
      ),
    },
  },
  (_node: HTMLElement, { reading }, changes) => {
    let last = reading;
    return changes.pipe(
      Stream.filter((next) => {
        const moved = next.reading !== last;
        last = next.reading;
        return next.landed && moved;
      }),
      Stream.map(() => BoardMessage.ChangedReading()),
    );
  },
);

// How near an edge of a scroller the pointer brings it to scroll, and how far it
// scrolls in a frame at the very edge, in px.
const EDGE = 32;
const SPEED = 12;

// The slot under (x, y) for `card`, in the column of this board the pointer is over,
// or null where it is over none that takes the card. The column is the one the browser
// finds at the point beneath the cards, so a card gliding to its new place over another
// column leaves the pointer in the column it is over. Where the browser finds anything
// but the board on top, a column the panel covers or the part of one scrolled out of
// the board takes nothing. A card is measured where it lays out, its motion left out,
// since a card gliding to its new place would otherwise move under the pointer. In the
// card's own column it passes a neighbour once the pointer passes that neighbour's
// middle, so the slot holds still under a still pointer: after the pass the
// neighbour's middle stands a card's height beyond it.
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
    .find((hit) => hit.localName === "lf-column" && hit.parentElement === host);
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

// The board reads its cards again as one says its choice moved (lf-card.js).
const hearing = new WeakSet<Element>();

defineWidget("lf-board", Board, {
  inputs: (board, reread) => {
    if (!hearing.has(board)) {
      hearing.add(board);
      whileConnected(board, (signal: AbortSignal) =>
        board.addEventListener("change", reread, { capture: true, signal }),
      );
    }
    return {
      host: board,
      // A quoted board is an exhibit: no grips, no drag, no grip keys in the command
      // reference dialog — it stays the static board the theme renders anyway.
      exhibit: board.matches("[data-lf-exhibit] *"),
      columns: columnsOf(board).map((column) => ({
        id: column.id,
        label: column.getAttribute("label") ?? "",
        value: column.getAttribute("value") ?? "",
      })),
      cards: cardsOf(board).map((card) => {
        // The id a card's `shows` names, or null for a card that shows no choice: one
        // without the attribute, or with it empty.
        const shows = card.getAttribute("shows") || null;
        const choice = (card as HTMLElement & { choice?: Choice | null }).choice;
        return {
          id: card.id,
          title: card.getAttribute("label")?.trim() || card.id,
          shows,
          choice: (shows && choice) || null,
        };
      }),
    };
  },
});
