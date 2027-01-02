/* lf-board: the one widget the user edits directly, with every move sharing one send
 * path and one gesture gate. The user moves a card by its grip. No card moves under a
 * pointer until the drop, and moved cards take their new places without a glide
 * (maintainer decision). Phones show each card's other columns as direct move buttons
 * instead: the board stacks its columns there (board.css), so another column is a long
 * drag away, and the buttons name every destination where the card is. The grip is a
 * press, so the keyboard path needs no pointer: Enter grabs, arrows move the card
 * (announced through the live region), Enter drops, and Escape or focus leaving puts it
 * back. Left and Right change column, named for the column rather than a direction,
 * since on a stacked board the next column stands below; there Down past a column's last
 * card continues into the column below and Up past its first into the one above, the
 * next slot the user sees (`PressedStep`).
 *
 * For the whole gesture the board says the user holds a card (`lf-hold`), so no new
 * revision or undo replaces the cards under the hand, and draws the placement it held
 * as the gesture began, so no foreign move moves a card mid-gesture. A completed move
 * reports as one ranked `move` action (`RecordAction`), and the hold ends only once the
 * move has reached Leaf, whose outbox then keeps a revision waiting until the move is
 * accounted for, so the revision finds the card where the user put it. A refusal is
 * restored from the state Leaf sets again, never from the gesture's placement.
 *
 * A card with `for` is the board's view of another widget's pick, such as a
 * proposal's answer in its own section, and the pick stays that widget's. The card's
 * WidgetHost binds that widget's `choice` output and reports it up to its enclosing
 * `BoardCardShare` scope (`lf-card.js`), so the board draws the card in the column
 * whose `value` the pick names, or in the first column without a `value` where the
 * pick names none or no column holds it. Dropping the card in another column asks its
 * owner, the widget whose choice it shows, to pick that column's value (`Invoke`, with
 * the command `--set`), in words that name the move so Undo names it. A
 * phone's button moves a card in one press with nothing in hand, so every such card
 * keeps its buttons drawn. A column without a `value` asks for the empty pick. A
 * column with one takes the card only where one option carries that value. A card no
 * other column takes has its grip disabled. The arrows only change a shown card's
 * column.
 *
 * Rejected: native HTML5 `draggable` / `dropTarget` (maintainer decision). iOS Safari
 * fires no HTML5 drag events, which breaks touch drag, and desktop drags draw a
 * translucent OS ghost with `dragenter`/`dragleave` flicker. */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Sortable,
  Stream,
  Subscription,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  onLocationChange,
  Announce,
  asReadingRegion,
  type WidgetComponent,
  renderHost,
  renderSource,
  Focus,
  Invoke,
  Leaf,
  type SourceElement,
  SourceElementRef,
  type SourceNode,
  widgetContract,
} from "/runtime/leaf.js";
import type { LfBoard } from "../registry.js";
import { listenEvents } from "/runtime/lib/effect-helpers.js";
import { cancelRender, nextFrame } from "/runtime/lib/frame-pass.js";
import { byRank, rankAt } from "/runtime/lib/rank.js";
import { holdRevisions, layoutChanged } from "/runtime/lib/widget-events.js";
import { Choice } from "./choice-schema.js";
import {
  BOARD_CARD_MESSAGES,
  BOARD_CARD_TAGS,
  BoardCardShare,
  CardChoiceReport,
  CardFace,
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

const { props: boardProps, RecordAction } = widgetContract<LfBoard>();
const BoardProps = Schema.Struct(boardProps);
type Props = typeof BoardProps.Type;

/** A card's place: its column, and its index among that column's cards. */
const Slot = Schema.Struct({ column: Schema.String, index: Schema.Number });
type Slot = typeof Slot.Type;

const Drag = Schema.Struct({
  card: Schema.String,
  from: Slot,
  to: Schema.NullOr(Slot),
  placement: Placement,
  ranks: Schema.Record(Schema.String, Schema.String),
  pointer: Schema.Boolean,
});
type Drag = typeof Drag.Type;

const BoardModel = Schema.Struct({
  drag: Schema.NullOr(Drag),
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
  // Latest `choice` value reported by each `<lf-card>` carrying `for`.
  choices: Schema.Record(Schema.String, Schema.NullOr(Choice)),
  // The board's writing direction, read once on `<lf-board>` and passed to its cards.
  rtl: Schema.Boolean,
});
type Model = typeof BoardModel.Type;

// What a card's slot tells the board: the card's own messages, and the `choice` a card
// with `for` currently reports.
const SLOT_MESSAGES = {
  ...BOARD_CARD_MESSAGES,
  CardChoice: { card: Schema.String, choice: Schema.NullOr(Choice) },
};
const CardSlotEvent = UiSchema.TaggedEnum(SLOT_MESSAGES);

export const BoardMessage = UiSchema.TaggedEnum({
  ...SLOT_MESSAGES,
  Dragged: { event: Sortable.Event },
  LeftGrip: {},
  // The move's record settled, admitted, refused or unrecorded (`landed`).
  CompletedRecordAction: {},
  // Another widget asks for a card's column, as form data: `gym=cancel`.
  Asked: { query: Schema.String, label: Schema.String },
  // The board's writing direction, read on mount when right-to-left.
  MeasuredDirection: { rtl: Schema.Boolean },
});
type Message = typeof BoardMessage.Type;

// The user's hand on the board while it holds a card (`lf-hold`).
const Holding = Subscription.make("BoardHold", null, () =>
  listenEvents<Message>(() => holdRevisions(document)),
);

// Focus leaving the grip of a card grabbed by keyboard, where it stands while the grab
// lasts. A move that keeps focus on the grip, and the window losing focus, tell no new
// location; a drop, focus falling to the body as a change takes its node away, leaves
// the user where they were (`onLocationChange`).
const LeavingGrip = Subscription.make("BoardLeftGrip", null, () =>
  listenEvents<Message>((send) => {
    const stop = onLocationChange((node, cause, left) => {
      if (cause !== "drop" && node !== left && left)
        send(BoardMessage.LeftGrip());
    });
    return () => void stop();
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
      const shows = child.attrs.for || null;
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

// Whether `--set` takes `value`: the empty pick, or the one option carrying it.
const takes = (choice: Choice, value: string) =>
  !value ||
  choice.options.filter((option) => option.value === value).length === 1;

const available = (props: Props) => Boolean(props.state?.move?.available);

// The board's own move state, which positions every card it places.
const position = (props: Props) => {
  const move = props.state?.move;
  if (!move) throw new Error("Board requires positional move state");
  return { value: move.value, ranks: move.ranks };
};

// Where a card showing a choice stands: the first column holding the value the choice
// names, else the first holding none.
const columnFor = (columns: readonly ParsedColumn[], value: string) =>
  columns.find((column) => column.value === value) ??
  columns.find((column) => column.value === "") ??
  null;

const pendingOf = (props: Props, landed: Model["landed"]) =>
  landed && landed.reading === props.state ? landed.move : null;
const ranksOf = (props: Props, landed: Model["landed"]) => {
  const pending = pendingOf(props, landed);
  const { ranks } = position(props);
  return pending ? { ...ranks, [pending.unit]: pending.rank } : ranks;
};

/** Each column's cards by rank. Start from Leaf's reading, apply the drop while that
 *  reading stands, and place each card showing a choice in the column it names.
 *  With no reading, as for a quoted board, the markup stands. */
function placementOf(
  props: Props,
  columns: readonly ParsedColumn[],
  cards: readonly CardView[],
  landed: Model["landed"],
): Placement | null {
  if (props.state === undefined) return null;
  const { value } = position(props);
  const pending = pendingOf(props, landed);
  const placed = new Map<string, string>();
  if (pending) placed.set(pending.unit, pending.value);
  for (const card of cards) {
    const target =
      card.shows && card.choice && columnFor(columns, card.choice.value);
    if (target && target.id in value) placed.set(card.id, target.id);
  }
  const byColumn: Record<string, string[]> = Object.fromEntries(
    Object.entries(value).map(([id, list]) => [
      id,
      list.filter((c) => !placed.has(c)),
    ]),
  );
  for (const [card, column] of placed) byColumn[column]!.push(card);
  const order = byRank(ranksOf(props, landed));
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

const others = (placement: Placement, column: string, card: string) =>
  (placement[column] ?? []).filter((id) => id !== card);

const drawn = ({ card, to, placement, pointer }: Drag): Placement =>
  pointer || !to
    ? placement
    : Object.fromEntries(
        Object.keys(placement).map((column) => {
          const list = others(placement, column, card);
          return [
            column,
            column === to.column ? list.toSpliced(to.index, 0, card) : list,
          ];
        }),
      );

const sameSlot = (a: Slot, b: Slot) =>
  a.column === b.column && a.index === b.index;

// Whether the card can stand in `column`: any column for a card the board places,
// and for a card showing a choice one holding a value its `--set` takes.
const takesCard = (card: CardView, column: ParsedColumn) =>
  !card.shows || Boolean(card.choice && takes(card.choice, column.value));

// A card with `for` moves when the user can change the choice it shows and a column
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
// What another widget calls the column, in the `values` the board publishes.
const nameOf = ({ id, value }: ParsedColumn) => value || id;
const titleOf = (cards: readonly CardView[], id: string) =>
  cardOf(cards, id)?.title ?? id;

const where = (
  columns: readonly ParsedColumn[],
  { placement, card }: Pick<Drag, "placement" | "card">,
  { column, index }: Slot,
  noun = "position ",
) =>
  `${labelOf(columns, column)}, ${noun}${index + 1} of ${others(placement, column, card).length + 1}`;

// The columns a card held from `from` can stand in: those that take it, and the one it
// was picked up from, though its choice names that column with an option another one
// shares.
const takesOf = (
  columns: readonly ParsedColumn[],
  card: CardView,
  from: string | null,
) =>
  columns
    .filter((column) => takesCard(card, column) || column.id === from)
    .map((column) => column.id);

const landing = (drag: Drag, card: CardView, { column, index }: Slot): Slot => {
  const list = others(drag.placement, column, card.id);
  if (!card.shows) return { column, index: Math.min(index, list.length) };
  const ranked = [...list, card.id].sort(byRank(drag.ranks));
  return { column, index: ranked.indexOf(card.id) };
};

const markOf = ({ card, to, placement, pointer }: Drag) => {
  if (!pointer || !to || sameSlot(slotOf(placement, card)!, to)) return null;
  const list = others(placement, to.column, card);
  const next = list[to.index];
  return next === undefined
    ? { column: to.column, beside: list.at(-1), wears: "lf-lands-after" }
    : { column: to.column, beside: next, wears: "lf-lands-before" };
};

// ---------- Per-card share scope & childMany slot ----------

const ScopeMsg = UiSchema.TaggedEnum({
  ...BOARD_CARD_MESSAGES,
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
    receives: BOARD_CARD_TAGS,
    collects: {
      schema: CardChoiceReport,
      onChange: (reports) => ScopeMsg.Collected({ reports }),
    },
  },
}).make({
  init: () => null,
  update: ($, msg) => {
    if (msg._tag !== "Collected") return $.emit(msg);
    const match = msg.reports.find((r) => r.id === $.props.cardId);
    return $.emit(
      CardSlotEvent.CardChoice({
        card: $.props.cardId,
        choice: match?.choice ?? null,
      }),
    );
  },
});

const BoardCardSlot = Html.component({
  name: "BoardCardSlot",
  props: Schema.Struct({
    cardId: Schema.String,
    node: SourceElementRef,
    face: Schema.NullOr(CardFace),
    wears: Schema.String,
    hand: Schema.UndefinedOr(Schema.String),
  }),
  model: Schema.Null,
  message: CardSlotEvent,
  events: CardSlotEvent,
}).make({
  init: () => null,
  update: ($, msg) => $.emit(msg),
  view: (h) => {
    const { cardId, node, face, wears, hand } = h.props;
    return BoardCardScope(h, {
      key: "scope",
      props: { cardId, face },
      onEmit: (event) => event,
      view: () =>
        renderSource(h, node, {
          attrs: {
            role: "listitem",
            class: [node.attrs.class, wears].filter(Boolean).join(" ") || false,
            [Sortable.item]: cardId,
            "data-lf-hand": hand,
          },
        }),
    });
  },
});

// ---------- Board state transitions ----------

type Step = Component.Update<Model, Message, never, Props>;

// One completed move, by any route: the card's rank among the destination's other
// cards as the user saw them (`seen`), sent once, so the move stays put whichever other
// moves stand, those another tab made during the gesture included. A card showing a
// choice asks its owner instead (`Invoke`).
function send(
  $: Step,
  columns: readonly ParsedColumn[],
  cards: readonly CardView[],
  next: Partial<Model>,
  card: string,
  from: string,
  to: Slot,
  seen: { placement: Placement; ranks: Readonly<Record<string, string>> },
  says = "",
) {
  const props = $.props;
  if (props.state === undefined) return $.evolve(next);
  const shown = cardOf(cards, card);
  if (shown?.shows) {
    const column = columns.find((c) => c.id === to.column);
    return column
      ? $.evolve(next).run(
          Invoke.make({
            to: shown.shows,
            command: "--set",
            value: column.value,
            label: `Moved “${shown.title}” to ${column.label}`,
          }),
        )
      : $.evolve(next);
  }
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
      summary:
        says ||
        `${to.column === from ? "Reordered in" : "Moved to"} ${labelOf(columns, to.column)}`,
    }).pipe(Command.as(BoardMessage.CompletedRecordAction())),
  );
}

// Moves the card to the end of the column that `is` finds.
function moveTo(
  $: Step,
  card: string,
  is: (column: ParsedColumn) => boolean,
  says = "",
) {
  const { props, model } = $;
  const { columns, cards } = parseBoard(props.children, model.choices);
  const target = columns.find(is);
  const held = !model.drag && taken(props, model.landed, columns, cards, card);
  if (!held || !target || held.from.column === target.id) return model;
  if (!takesCard(cardOf(cards, card)!, target)) return model;
  const { length: index } = others(held.placement, target.id, card);
  const to = { column: target.id, index };
  return send($, columns, cards, {}, card, held.from.column, to, held, says);
}

function drop(
  $: Step,
  columns: readonly ParsedColumn[],
  cards: readonly CardView[],
  drag: Drag,
) {
  const { card, from, to } = drag;
  return !to || sameSlot(from, to)
    ? cancel($)
    : send($, columns, cards, { drag: null }, card, from.column, to, drag);
}

function cancel($: Step) {
  const { drag } = $.model;
  if (!drag) return $.model;
  const { cards } = parseBoard($.props.children, $.model.choices);
  return $.evolve({ drag: null }).run(
    Announce.make({ words: `${titleOf(cards, drag.card)} — move cancelled` }),
  );
}

// A new hold of `card`, from the placement Leaf's state gives, or null where the card
// can't move.
function taken(
  props: Props,
  landed: Model["landed"],
  columns: readonly ParsedColumn[],
  cards: readonly CardView[],
  card: string,
) {
  const placement = placementOf(props, columns, cards, landed);
  const shown = cardOf(cards, card);
  const from = placement && slotOf(placement, card);
  if (
    !placement ||
    !shown ||
    !from ||
    !movable(props, columns, shown, from.column)
  )
    return null;
  return { card, from, to: from, placement, ranks: ranksOf(props, landed) };
}

function buildFaces(
  props: Props,
  model: Model,
  columns: readonly ParsedColumn[],
  cards: readonly CardView[],
  placement: Placement | null,
): Record<string, CardFace> {
  const faces: Record<string, CardFace> = {};
  if (props.readonly || !placement) return faces;
  const standing = new Map(
    Object.entries(placement).flatMap(([column, list]) =>
      list.map((card) => [card, column] as const),
    ),
  );
  const { drag } = model;
  for (const card of cards) {
    const at = standing.get(card.id) ?? null;
    const canMove = movable(props, columns, card, at);
    faces[card.id] = {
      title: card.title,
      column: at ? labelOf(columns, at) : "",
      movable: canMove,
      held: drag?.card === card.id,
      shows: Boolean(card.shows),
      rtl: model.rtl,
      open: {
        grab: canMove && !drag,
        held: drag?.card === card.id && !drag.pointer,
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
  reads: {
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Invoke" && ask.command === "--set"
          ? BoardMessage.Asked({ query: ask.value, label: ask.label })
          : undefined,
      report: ({ choices, landed }, props) => {
        const { columns, cards } = parseBoard(props.children, choices);
        const placement = placementOf(props, columns, cards, landed) ?? {};
        return {
          outputs: {
            values: Object.fromEntries(
              columns.flatMap((column) =>
                (placement[column.id] ?? []).map((card) => [
                  card,
                  nameOf(column),
                ]),
              ),
            ),
          },
        };
      },
    },
  },
  children: ({ model, props }) => {
    const { columns, cards } = parseBoard(props.children, model.choices);
    const placement =
      (model.drag && drawn(model.drag)) ??
      placementOf(props, columns, cards, model.landed);
    const faces = buildFaces(props, model, columns, cards, placement);
    const byId = new Map(cards.map((card) => [card.id, card]));
    const mark = model.drag && markOf(model.drag);
    const wears = (cardId: string) =>
      cardId === model.drag?.card
        ? `lf-lift${model.drag.pointer ? " lf-inhand" : ""}`
        : cardId === mark?.beside
          ? mark.wears
          : "";
    const hand = (cardId: string) =>
      cardId === model.drag?.card && model.drag.pointer
        ? mark
          ? where(columns, model.drag, model.drag.to!, "")
          : titleOf(cards, cardId)
        : undefined;
    return {
      cards: Component.childMany(BoardCardSlot, {
        keys: cards.map((card) => card.id),
        props: (cardId) => ({
          cardId,
          node: byId.get(cardId)!.node,
          face: faces[cardId] ?? null,
          wears: wears(cardId),
          hand: hand(cardId),
        }),
        onEmit: (event): Message => event,
      }),
    };
  },
}).make({
  init: () => ({
    drag: null,
    landed: null,
    choices: {},
    rtl: false,
  }),
  subscriptions: ({ model }) => [
    model.drag !== null && Holding,
    model.drag !== null && !model.drag.pointer && LeavingGrip,
  ],
  update: {
    PressedGrab: ($, { card }) => {
      const { props, model } = $;
      const { columns, cards } = parseBoard(props.children, model.choices);
      const grab =
        !model.drag && taken(props, model.landed, columns, cards, card);
      if (!grab) return model;
      return $.evolve({ drag: { ...grab, pointer: false } }).run(
        Announce.make({
          words: `${titleOf(cards, card)} grabbed — ${where(columns, grab, grab.from)}`,
          keys: true,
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
      const at = drag?.to;
      if (!drag || !shown || !at) return $.model;
      const end = (column: string) =>
        others(drag.placement, column, drag.card).length;
      const index = at.index + dRow;
      const within = index >= 0 && index <= end(at.column);
      const ids =
        dRow && !within
          ? crosses
            ? columns.map((column) => column.id)
            : []
          : takesOf(columns, shown, at.column);
      const column =
        dRow && within
          ? at.column
          : ids[ids.indexOf(at.column) + (dRow || dCol)];
      if (!column) return $.model;
      const to = landing(drag, shown, {
        column,
        index: within ? index : dRow > 0 ? 0 : end(column),
      });
      return $.evolve({ drag: { ...drag, to } }).run(
        Announce.make({
          words: `${shown.title} — ${where(columns, drag, to)}`,
        }),
      );
    },
    PressedDrop: ($) => {
      const { drag } = $.model;
      if (!drag || drag.pointer) return $.model;
      const { columns, cards } = parseBoard($.props.children, $.model.choices);
      return drop($, columns, cards, drag);
    },
    PressedCancel: ($) => cancel($),
    Dragged: ($, { event }) => {
      const { drag } = $.model;
      const { columns, cards } = parseBoard($.props.children, $.model.choices);
      if (event._tag === "Started") {
        const held =
          drag?.card === event.id
            ? { ...drag, placement: drawn(drag) }
            : taken($.props, $.model.landed, columns, cards, event.id);
        return held ? $.evolve({ drag: { ...held, pointer: true } }) : $.model;
      }
      const card = drag?.pointer && cardOf(cards, drag.card);
      if (!card) return $.model;
      if (event._tag === "Cancelled") return cancel($);
      if (event._tag === "Dropped") return drop($, columns, cards, drag);
      const over =
        event._tag === "Over" &&
        takesOf(columns, card, drag.from.column).includes(event.to.list) &&
        landing(drag, card, { column: event.to.list, index: event.to.index });
      return $.evolve({ drag: { ...drag, to: over || null } });
    },
    // A phone's button moves the card to the end of the column it names.
    PressedDestination: ($, { card, column }) =>
      moveTo($, card, (c) => c.id === column),
    Asked: ($, { query, label }) => {
      const [[card, name] = []] = new URLSearchParams(query);
      return card
        ? moveTo($, card, (column) => nameOf(column) === name, label)
        : $.model;
    },
    CompletedRecordAction: ($) =>
      $.model.landed ? $.evolve({ landed: null }) : $.model,
    LeftGrip: ($) => ($.model.drag?.pointer ? $.model : cancel($)),
    CardChoice: ($, { card, choice }) => {
      const prior = $.model.choices[card] ?? null;
      if (JSON.stringify(prior) === JSON.stringify(choice ?? null))
        return $.model;
      return $.evolve({ choices: { ...$.model.choices, [card]: choice } });
    },
    MeasuredDirection: ($, { rtl }) =>
      $.model.rtl === rtl ? $.model : $.evolve({ rtl }),
  },
  view: (h, model) => {
    const props = h.props;
    const { columns, cards } = parseBoard(props.children, model.choices);
    const placement =
      (model.drag && drawn(model.drag)) ??
      placementOf(props, columns, cards, model.landed);
    const cardIds = new Set(cards.map((card) => card.id));
    const mark = model.drag && markOf(model.drag);

    const columnViews = columns.map((column) => {
      const order = placement
        ? (placement[column.id] ?? []).filter((id) => cardIds.has(id))
        : cards
            .filter((card) => card.column === column.id)
            .map((card) => card.id);
      return renderSource(h, column.node, {
        attrs: {
          role: "list",
          "aria-label": column.label,
          class:
            [
              column.node.attrs.class,
              mark?.column === column.id ? "lf-lands-in" : "",
            ]
              .filter(Boolean)
              .join(" ") || false,
          [Sortable.list]: column.id,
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

    // The board's columns scroll sideways in its own `<lf-board>`.
    return renderHost(h, (root) =>
      root
        .pipe(asReadingRegion({ name: "" }))
        .onMount(TrackCards({ placement }))
        .children(columnViews),
    );
  },
});

const FINGER_REST_MS = 120;

/** Works around Effect: what starts a drag in `Sortable`.
 *  A mouse on a card's words selects them, and a finger's swipe that starts on a grip
 *  moves nothing, where `Sortable` drags the card at once. Changed args make it let go
 *  (`refuse`). Removed by letting a card drag by its words and by a swipe. */
const TrackCards = Mount.makeStream(
  "BoardTrackCards",
  { args: { placement: Schema.NullOr(Placement) } },
  (host: HTMLElement, _args, changes) =>
    Stream.callback<Message>((queue) =>
      Effect.gen(function* () {
        yield* Stream.runForEach(Stream.drop(changes, 1), () =>
          Effect.sync(() => layoutChanged(host)),
        ).pipe(Effect.forkScoped);
        if (host.matches(":dir(rtl)"))
          Queue.offerUnsafe(
            queue,
            BoardMessage.MeasuredDirection({ rtl: true }),
          );
        const args = yield* Queue.unbounded<Sortable.TrackDragArgs>();
        const refuse = () =>
          void Queue.offerAllUnsafe(args, [
            { disabled: true },
            { disabled: false },
          ]);
        let rested = 0;
        let latest: PointerEvent | undefined;
        let dragging = false;
        let returning: number | undefined;
        // Where the hand is stands on the card in it, whose label alone reads it, since
        // every card on the board would inherit it from the host at each move.
        let pressed: HTMLElement | null = null;
        const follow = ({ clientX, clientY }: PointerEvent) => {
          pressed?.style.setProperty("--lf-hand-x", `${clientX}px`);
          pressed?.style.setProperty("--lf-hand-y", `${clientY}px`);
        };
        const heard = listenEvents<never>((_send, signal) => {
          host.addEventListener(
            "pointerdown",
            ({ target, pointerType, timeStamp, isPrimary }) => {
              if (!isPrimary) return;
              pressed = (target as Element).closest<HTMLElement>("lf-card");
              rested = pointerType === "touch" ? timeStamp + FINGER_REST_MS : 0;
              if (!(target as Element).closest(`[${Sortable.handle}]`))
                refuse();
            },
            { signal },
          );
          document.addEventListener(
            "pointermove",
            (moved) => {
              if (!moved.isPrimary) return;
              latest = moved;
              if (dragging) follow(moved);
            },
            { signal },
          );
        });
        yield* Stream.merge(
          Sortable.trackDrag(host, { disabled: false }, Stream.fromQueue(args)),
          heard,
        ).pipe(
          Stream.runForEach((event) =>
            Effect.sync(() => {
              if (event._tag === "Started") {
                dragging = latest!.timeStamp >= rested;
                if (dragging) follow(latest!);
                else refuse();
              }
              if (!dragging) return;
              Queue.offerUnsafe(queue, BoardMessage.Dragged({ event }));
              const ended =
                event._tag === "Dropped" || event._tag === "Cancelled";
              if (ended) dragging = false;
              const grip = host.querySelector<HTMLElement>(
                `#${CSS.escape(event.id)} > .lf-grip`,
              );
              if (!grip) return;
              if (event._tag === "Started") {
                cancelRender(returning);
                Focus.to(grip, "press");
                grip.blur();
              }
              if (ended)
                returning = nextFrame(() => {
                  if (document.activeElement === document.body)
                    Focus.to(grip, "return");
                });
            }),
          ),
        );
      }),
    ),
);

export default Board satisfies WidgetComponent;
