/* lf-board: the one widget the user edits directly, with every move sharing one send
 * path and one gesture gate. The user moves a card by its grip. While a pointer, a
 * finger or a pen drags it no card moves: the held one stays in its place with a dashed
 * border, its name and the place it would land follow the pointer, and its column and a
 * line mark that place (`Drag.to`, board.css). Phones show each card's other columns as
 * direct move buttons instead: the board stacks its columns there (board.css), so
 * another column is a long drag away, and the buttons name every destination where the
 * card is. The grip is a press, so the keyboard path needs no pointer: Enter grabs,
 * arrows move the card (announced through the live region), Enter drops, and Escape or
 * focus leaving puts it back. The card itself moves under the keys, since a key acts only
 * on a control in view (panel/page-keys/controller.js). Left and Right change column, named for the column rather than
 * a direction, since on a stacked board the next column stands below; there Down past a
 * column's last card continues into the column below and Up past its first into the one
 * above, the next slot the user sees (`PressedStep`).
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
 * Seat binds that widget's `choice` output and reports it up to its enclosing
 * `BoardCardShare` scope (`lf-card.js`), so the board draws the card in the column
 * whose `value` the pick names, or in the first column without a `value` where the
 * pick names none or no column holds it. Dropping the card in another column asks its
 * owner, the widget whose choice it shows, to pick that column's value with the invoker
 * command `--choose`, whose words name the move so Undo names it (`ChooseShown`). A
 * phone's button moves a card in one press with nothing in hand, so every such card
 * keeps its buttons drawn. A column without a `value` asks for the empty pick. A
 * column with one takes the card only where one option carries that value. A card no
 * other column takes has its grip disabled. The arrows only change a shown card's
 * column.
 *
 * How it is drawn (single-tree Effect UI):
 * - The board draws its own `<lf-board>`, which holds the columns and scrolls them
 *   sideways where they run past its width, as it does before its view draws.
 * - Columns and cards are parsed directly from `props.children` (`SourceNode[]`).
 * - Each `<lf-card>` is bound via `Component.childMany(BoardCardSlot, ...)` wrapped in
 *   a headless `BoardCardScope` (adopting `BoardCardShare`), so moving a card between
 *   `<lf-column>`s uses Effect UI's `moveBefore` without unmounting the card or losing
 *   focus on `.lf-grip`, and each card receives its pure-data `CardFace` and sends what
 *   the user does with its controls, and its `choice`, through the share.
 * - Each `<lf-column>` is drawn via `drawSource` with `role="list"`, `aria-label`, its
 *   generated `.lf-column-name` and `.lf-column-count` spans, and its placed card
 *   children (`h.children.cards(cardId)`).
 * - Effect UI's `Sortable` follows a pointer's drag (`TrackCards`): the slot under it,
 *   scrolling at an edge, Escape, and letting go. It finds the board's parts by the
 *   attributes the columns, cards and grips wear.
 * - The hold and a keyboard grab's end as focus leaves are Subscriptions that stand
 *   while the Model holds a card.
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
  Option,
  Queue,
  Renderer,
  Schema,
  Sortable,
  Stream,
  Subscription,
  UiSchema,
} from "/vendor/effect-ui.js";
import { focusDestination, onCurrentLocation } from "/runtime/widget-api.js";
import {
  Announce,
  asReadingRegion,
  defineWidget,
  drawRoot,
  drawSource,
  RecordAction,
  type SourceElement,
  SourceElementRef,
  type SourceNode,
  widgetProps,
} from "/runtime/effect-widget.js";
import { listenEvents } from "/runtime/lib/effect-helpers.js";
import { nextFrame } from "/runtime/lib/frame-pass.js";
import { byRank, rankAt } from "/runtime/lib/rank.js";
import { hold } from "/runtime/lib/widget-events.js";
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

const BoardProps = Schema.Struct(widgetProps);
type Props = typeof BoardProps.Type;

/** A card's place: its column, and its index among that column's cards. */
const Slot = Schema.Struct({ column: Schema.String, index: Schema.Number });
type Slot = typeof Slot.Type;

const Drag = Schema.Struct({
  card: Schema.String,
  // Where the card was picked up.
  from: Slot,
  // Where it would land, null while a pointer stands over no column that takes it.
  to: Schema.NullOr(Slot),
  // The placement and ranks as the gesture began, which the drop ranks the card among.
  placement: Placement,
  ranks: Schema.Record(Schema.String, Schema.String),
  // Whether a pointer holds it, rather than a grab.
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

export const BoardMessage = UiSchema.TaggedEnum({
  ...BOARD_CARD_MESSAGES,
  // What `Sortable` tells of a pointer's drag.
  Dragged: { event: Sortable.Event },
  LeftGrip: {},
  // The move's record settled, admitted, refused or unrecorded (`landed`).
  CompletedRecordAction: {},
  // A `<lf-card>` reported its current bound `choice` through `BoardCardShare`.
  CardChoice: { card: Schema.String, choice: Schema.NullOr(Choice) },
  // The board's writing direction, read on mount when right-to-left.
  MeasuredDirection: { rtl: Schema.Boolean },
});
type Message = typeof BoardMessage.Type;

// The board's own `<lf-board>`, where `ChooseShown` resolves the target widget in the
// board's tree scope.
const BoardRoot = Renderer.ref<HTMLElement>("Board.root");

/** Asks the widget a shown card points at (`for`) to pick `value` through the
 *  `choice` contract's `--choose` invoker command, named by `words` so Undo names
 *  the move. */
export const ChooseShown = Command.make(
  "BoardChooseShown",
  { args: { shows: Schema.String, value: Schema.String, words: Schema.String } },
  ({ shows, value, words }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const host = Option.getOrNull(yield* refs.lookup(BoardRoot));
      const root = host?.getRootNode();
      const target =
        root instanceof Document || root instanceof ShadowRoot
          ? root.getElementById(shows)
          : null;
      if (target) {
        target.dispatchEvent(
          new CommandEvent("command", {
            command: "--choose",
            source: Object.assign(document.createElement("button"), {
              value,
              textContent: words,
            }),
          }),
        );
      }
      return Component.noop;
    }),
);

// The user's hand on the board while it holds a card (`lf-hold`).
const Holding = Subscription.make("BoardHold", null, () =>
  listenEvents<Message>(() => hold(document)),
);

// Focus leaving the grip of a card grabbed by keyboard, where it stands while the grab
// lasts. A move that keeps focus on the grip, and the window losing focus, tell no new
// location; a drop, focus falling to the body as a change takes its node away, leaves
// the user where they were (`onCurrentLocation`).
const LeavingGrip = Subscription.make("BoardLeftGrip", null, () =>
  listenEvents<Message>((send) => {
    const stop = onCurrentLocation((node, cause, left) => {
      if (cause !== "drop" && node !== left && left) send(BoardMessage.LeftGrip());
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

// A drop, until Leaf sets another reading, and each card's rank with it.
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
    const target = card.shows && card.choice && columnFor(columns, card.choice.value);
    if (target && target.id in value) placed.set(card.id, target.id);
  }
  const byColumn: Record<string, string[]> = Object.fromEntries(
    Object.entries(value).map(([id, list]) => [id, list.filter((c) => !placed.has(c))]),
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

// The cards of `column` other than `card`, which a slot's index counts.
const others = (placement: Placement, column: string, card: string) =>
  (placement[column] ?? []).filter((id) => id !== card);

// What the board draws while the user holds a card: the placement as the gesture began,
// with the card where the keys have put it.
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

const sameSlot = (a: Slot, b: Slot) => a.column === b.column && a.index === b.index;

// Whether the card can stand in `column`: any column for a card the board places,
// and for a card showing a choice one holding a value its `--choose` takes.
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
const titleOf = (cards: readonly CardView[], id: string) =>
  cardOf(cards, id)?.title ?? id;

// Where a held card would land, in the idiom every arrow step announces.
const where = (
  columns: readonly ParsedColumn[],
  { placement, card }: Pick<Drag, "placement" | "card">,
  { column, index }: Slot,
) =>
  `${labelOf(columns, column)}, position ${index + 1} of ${others(placement, column, card).length + 1}`;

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

// Where `card` lands when put at `index` in `column`: a card showing a choice stands by
// its rank, whichever slot the user points at.
const landing = (drag: Drag, card: CardView, { column, index }: Slot): Slot => {
  const list = others(drag.placement, column, card.id);
  const ranked = [...list, card.id].sort(byRank(drag.ranks)).indexOf(card.id);
  return { column, index: card.shows ? ranked : Math.min(index, list.length) };
};

// What marks the slot a pointer's drag would land in: the column, and the card it stands
// beside.
const markOf = ({ card, to, placement, pointer }: Drag) => {
  if (!pointer || !to || sameSlot(slotOf(placement, card)!, to)) return null;
  const list = others(placement, to.column, card);
  const next = list[to.index];
  return next === undefined
    ? { column: to.column, beside: list.at(-1), wears: "lf-lands-after" }
    : { column: to.column, beside: next, wears: "lf-lands-before" };
};

// ---------- Per-card share scope & childMany slot ----------

const CardSlotEvent = UiSchema.TaggedEnum({
  ...BOARD_CARD_MESSAGES,
  ChoiceChanged: { card: Schema.String, choice: Schema.NullOr(Choice) },
});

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
      CardSlotEvent.ChoiceChanged({
        card: $.props.cardId,
        choice: match?.choice ?? null,
      }),
    );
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
    onEmit: (event) => event,
    view: content as never,
  });

const BoardCardSlot = Html.component({
  name: "BoardCardSlot",
  props: Schema.Struct({
    cardId: Schema.String,
    node: SourceElementRef,
    face: Schema.NullOr(CardFace),
    // The classes that say the user holds the card, or that a held one lands beside it.
    wears: Schema.String,
    // The words under the pointer that drags the card.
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
    return wrapBoardCardScope(h, cardId, face, () =>
      drawSource(h, node, {
        attrs: {
          role: "listitem",
          class: [node.attrs.class, wears].filter(Boolean).join(" ") || false,
          [Sortable.item]: cardId,
          "data-lf-hand": hand,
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
// choice asks its owner instead (`ChooseShown`).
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
  if (props.state === undefined) return $.evolve(next);
  const shown = cardOf(cards, card);
  if (shown?.shows) {
    const column = columns.find((c) => c.id === to.column);
    return column
      ? $.evolve(next).run(
          ChooseShown.make({
            shows: shown.shows,
            value: column.value,
            words: `Moved “${shown.title}” to ${column.label}`,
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
      says: `${to.column === from ? "Reordered in" : "Moved to"} ${labelOf(columns, to.column)}`,
    }).pipe(Command.as(BoardMessage.CompletedRecordAction())),
  );
}

// The card held, put down where it would land: recorded where it moved, else let go.
function drop(
  $: Step,
  columns: readonly ParsedColumn[],
  cards: readonly CardView[],
  drag: Drag,
) {
  const { card, from, to } = drag;
  return !to || sameSlot(from, to)
    ? $.evolve({ drag: null })
    : send($, columns, cards, { drag: null }, card, from.column, to, drag);
}

// The card held, let go where it was picked up.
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
  if (!placement || !shown || !from || !movable(props, columns, shown, from.column))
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
  if (props.exhibit || !placement) return faces;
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
        ? [titleOf(cards, cardId), mark && where(columns, model.drag, model.drag.to!)]
            .filter(Boolean)
            .join("\n")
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
        onEmit: (event): Message =>
          event._tag === "ChoiceChanged"
            ? BoardMessage.CardChoice({ card: event.card, choice: event.choice })
            : event,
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
  // While the user holds a card, their hand on the board; while a keyboard grab holds
  // one, focus leaving its grip.
  subscriptions: ({ model }) => [
    model.drag !== null && Holding,
    model.drag !== null && !model.drag.pointer && LeavingGrip,
  ],
  update: {
    // One gesture at a time: a grab, or a pointer's drag, holds the board.
    PressedGrab: ($, { card }) => {
      const { props, model } = $;
      const { columns, cards } = parseBoard(props.children, model.choices);
      const grab = !model.drag && taken(props, model.landed, columns, cards, card);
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
    // previous or next column that takes it, at the same index, or the target's
    // end where it holds fewer.
    PressedStep: ($, { column: dCol, row: dRow, crosses }) => {
      const { drag } = $.model;
      const { columns, cards } = parseBoard($.props.children, $.model.choices);
      const shown = drag && !drag.pointer && cardOf(cards, drag.card);
      const at = drag?.to;
      if (!drag || !shown || !at) return $.model;
      const end = (column: string) => others(drag.placement, column, drag.card).length;
      const index = at.index + dRow;
      const within = index >= 0 && index <= end(at.column);
      const ids =
        dRow && !within
          ? crosses
            ? columns.map((column) => column.id)
            : []
          : takesOf(columns, shown, at.column);
      const column =
        dRow && within ? at.column : ids[ids.indexOf(at.column) + (dRow || dCol)];
      if (!column) return $.model;
      const to = landing(drag, shown, {
        column,
        index: within ? index : dRow > 0 ? 0 : end(column),
      });
      return $.evolve({ drag: { ...drag, to } }).run(
        Announce.make({ words: `${shown.title} — ${where(columns, drag, to)}` }),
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
        // A pointer that drags the grabbed card carries on from where the keys put it.
        const held =
          drag?.card === event.id
            ? { ...drag, placement: drawn(drag) }
            : taken($.props, $.model.landed, columns, cards, event.id);
        return held ? $.evolve({ drag: { ...held, pointer: true } }) : $.model;
      }
      const card = drag?.pointer && cardOf(cards, drag.card);
      if (!card) return $.model;
      if (event._tag === "Dropped" || event._tag === "Cancelled") {
        // A pointer that puts the card nowhere new leaves it where the keys had put it.
        const picked = slotOf(drag.placement, drag.card)!;
        const to = (event._tag === "Dropped" && drag.to) || picked;
        return sameSlot(drag.from, to)
          ? cancel($)
          : drop($, columns, cards, { ...drag, to });
      }
      const over =
        event._tag === "Over" &&
        takesOf(columns, card, drag.from.column).includes(event.to.list) &&
        landing(drag, card, { column: event.to.list, index: event.to.index });
      return $.evolve({ drag: { ...drag, to: over || null } });
    },
    // A phone's button moves the card to the end of the column it names.
    PressedDestination: ($, { card, column }) => {
      const { props, model } = $;
      const { columns, cards } = parseBoard(props.children, model.choices);
      const target = columns.find((c) => c.id === column);
      const held = !model.drag && taken(props, model.landed, columns, cards, card);
      if (!held || !target || held.from.column === column) return model;
      if (!takesCard(cardOf(cards, card)!, target)) return model;
      const { length: index } = others(held.placement, column, card);
      return send(
        $,
        columns,
        cards,
        {},
        card,
        held.from.column,
        { column, index },
        held,
      );
    },
    CompletedRecordAction: ($) =>
      $.model.landed ? $.evolve({ landed: null }) : $.model,
    LeftGrip: ($) => ($.model.drag?.pointer ? $.model : cancel($)),
    CardChoice: ($, { card, choice }) => {
      const prior = $.model.choices[card] ?? null;
      if (JSON.stringify(prior) === JSON.stringify(choice ?? null)) return $.model;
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
        : cards.filter((card) => card.column === column.id).map((card) => card.id);
      return drawSource(h, column.node, {
        attrs: {
          role: "list",
          "aria-label": column.label,
          class:
            [column.node.attrs.class, mark?.column === column.id ? "lf-lands-in" : ""]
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
    return drawRoot(h, (root) =>
      root
        .pipe(asReadingRegion({ name: "" }))
        .ref(BoardRoot)
        .onMount(TrackCards({}))
        .children(columnViews),
    );
  },
});

// ---------- The pointer's drag ----------

// How long a finger rests on a grip before it can drag, in ms, so a swipe that starts on
// a grip moves nothing.
const REST = 120;

/** The board's cards dragged by a pointer (`Sortable.trackDrag`), and the board's
 *  writing direction. A drag takes the user to its grip and then takes focus off it,
 *  since Chromium scrolls to a focused card as it moves (browser-support.md,
 *  "State-preserving content reordering").
 *
 *  Works around Effect: what starts a drag in `Sortable`.
 *  - A mouse selects a card's words, which `Sortable` takes as a drag of the card.
 *  - A finger's swipe that starts on a grip moves nothing, where `Sortable` drags at once.
 *
 *  Changed args let go of a press, so the board changes them for these (`refuse`). The
 *  first goes if a card drags by its words too, and the second if a swipe may drag. */
const TrackCards = Mount.makeStream("BoardTrackCards", {}, (host: HTMLElement) =>
  Stream.callback<Message>((queue) =>
    Effect.gen(function* () {
      if (host.matches(":dir(rtl)"))
        Queue.offerUnsafe(queue, BoardMessage.MeasuredDirection({ rtl: true }));
      const args = yield* Queue.unbounded<Sortable.TrackDragArgs>();
      const refuse = () =>
        void Queue.offerAllUnsafe(args, [{ disabled: true }, { disabled: false }]);
      let rested = 0;
      let moved = 0;
      let dragging = false;
      const heard = listenEvents<never>((_send, signal) => {
        host.addEventListener(
          "pointerdown",
          ({ target, pointerType, timeStamp }) => {
            rested = pointerType === "touch" ? timeStamp + REST : 0;
            if (!(target as Element).closest(`[${Sortable.handle}]`)) refuse();
          },
          { signal },
        );
        document.addEventListener(
          "pointermove",
          ({ buttons, clientX, clientY, timeStamp }) => {
            moved = timeStamp;
            if (!buttons) return;
            host.style.setProperty("--lf-hand-x", `${clientX}px`);
            host.style.setProperty("--lf-hand-y", `${clientY}px`);
          },
          { signal },
        );
      });
      // `Sortable` listens first, so a press it is to let go of is one it has taken.
      yield* Stream.merge(
        Sortable.trackDrag(host, { disabled: false }, Stream.fromQueue(args)),
        heard,
      ).pipe(
        Stream.runForEach((event) =>
          Effect.sync(() => {
            if (event._tag === "Started") {
              dragging = moved >= rested;
              if (!dragging) refuse();
            }
            if (!dragging) return;
            Queue.offerUnsafe(queue, BoardMessage.Dragged({ event }));
            const grip = host.querySelector<HTMLElement>(
              `#${CSS.escape(event.id)} > .lf-grip`,
            );
            if (!grip) return;
            if (event._tag === "Started") {
              focusDestination(grip, "press");
              grip.blur();
            }
            if (event._tag === "Dropped" || event._tag === "Cancelled")
              nextFrame(() => {
                if (document.activeElement === document.body)
                  focusDestination(grip, "return");
              });
          }),
        ),
      );
    }),
  ),
);

export default defineWidget("lf-board", Board);
