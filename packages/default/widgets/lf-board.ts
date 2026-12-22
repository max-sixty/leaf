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
 * Escape also cancels a pointer drag. A finger rests on a grip before it drags, so a
 * swipe that starts on a grip moves nothing.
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
 * - A pointer's drag follows the card's grip, which hears the press wherever it goes.
 *   Each move asks `Follow` for the slot under the pointer, which only the browser's
 *   hit-testing can say, and where the pointer stands at an edge of the board or its
 *   scroller, frames scroll it (`onAnimationFrame`) until it can go no further. A
 *   scroll under a still pointer asks again (`onWindow("scroll")`), which hears the
 *   document's scrollers, not a panel's shadow tree, where the slot follows at the next
 *   move or frame.
 * - The hold and a keyboard grab's end as focus leaves are Subscriptions that stand
 *   while the Model holds a card. So is Escape while a pointer drags one, which the
 *   document hears, since the dragged card holds no focus (`LeaveGrip`).
 * - One Mount on `<lf-board>`, `MoveCards`, glides each card from where the board drew
 *   it to where it draws it now, from where it is painted when a move supersedes one
 *   still under way, and brings a moved card the user is on into view where it lands.
 *   Keys act on the card they move, so the view goes with it. A card a pointer drags, or
 *   a tap on a phone's button moves, holds no focus as it moves, so the view stays at the
 *   card the user takes next: on a stacked board the one they moved can land many screens
 *   away.
 *
 * Rejected simpler alternatives (maintainer decision):
 * - Native HTML5 `draggable` / `dropTarget` was rejected: iOS Safari does not fire HTML5
 *   drag events (breaking touch drag), desktop drags draw a translucent OS ghost with
 *   `dragenter`/`dragleave` flicker, and within-column reordering still requires
 *   midpoint hit-testing on `dragover`. Revisit if platform drag-and-drop gains mobile
 *   touch support and custom live slot previews without a translucent OS ghost.
 * - Dropping `MoveCards` FLIP (~150 LOC) was rejected: the glide animates both pointer
 *   drops and keyboard `Space` + Arrow moves. Revisit if CSS view-transitions or native
 *   layout animations cover multi-card reorders cleanly across engines. */
import {
  Command,
  Component,
  Effect,
  Html,
  HtmlSubscription,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  Subscription,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  focusDestination,
  motion,
  onCurrentLocation,
  scrollerFor,
  scrollIntoView,
} from "/runtime/widget-api.js";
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
import { offerAttributes } from "/runtime/lib/controls.js";
import { listenEvents } from "/runtime/lib/effect-helpers.js";
import { nextFrame, sizeObserver } from "/runtime/lib/frame-pass.js";
import { motionTime } from "/runtime/lib/motion-timing.js";
import { scrollMoves } from "/runtime/lib/scroll-range.js";
import { byRank, rankAt } from "/runtime/lib/rank.js";
import { hold, layoutChanged } from "/runtime/lib/widget-events.js";
import { Choice } from "./choice-schema.js";
import {
  BOARD_CARD_MESSAGES,
  BOARD_CARD_TAGS,
  BoardCardShare,
  CardChoiceReport,
  CardFace,
  Point,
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

/** A pointer on a card: where it stands, and how it holds the card: which pointer,
 *  the press's offset from the card's corner, and the card's width, which the label
 *  under the pointer keeps. */
const Hand = Schema.Struct({
  pointer: Schema.Number,
  offset: Point,
  width: Schema.Number,
});
type Hand = typeof Hand.Type;
const Held = Schema.Struct({ at: Point, hand: Hand });

const Drag = Schema.Struct({
  card: Schema.String,
  // Where the card was picked up, which a cancel returns it to.
  from: Slot,
  // The placement drawn while the user holds the card: the placement as the gesture
  // began, with the card where it would land.
  placement: Placement,
  // The pointer holding the card, and whether it stands where a frame scrolls the board
  // or its scroller; null for a grab.
  pointer: Schema.NullOr(Schema.Struct({ ...Held.fields, edge: Schema.Boolean })),
  // Each card's rank as the gesture began, which the drop ranks the card among.
  ranks: Schema.Record(Schema.String, Schema.String),
});
type Drag = typeof Drag.Type;

const BoardModel = Schema.Struct({
  drag: Schema.NullOr(Drag),
  // A pointer pressing a grip, not yet moved far enough to drag its card, and whether
  // it may drag: a finger's press only once it has rested (`Rest`).
  press: Schema.NullOr(
    Schema.Struct({
      card: Schema.String,
      ...Held.fields,
      rested: Schema.Boolean,
    }),
  ),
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
  // A finger's press has rested long enough to drag.
  Rested: { pointer: Schema.Number },
  // What `Follow` found under the pointer: the slot, null where it stands over no
  // column that takes the card, and whether it stands where a frame scrolls.
  Followed: { to: Schema.NullOr(Slot), edge: Schema.Boolean },
  // The slot under the pointer as it let go.
  Released: { to: Schema.NullOr(Slot) },
  TickedFrame: {},
  ScrolledPage: {},
  LeftGrip: {},
  // The move's record settled, admitted, refused or unrecorded (`landed`).
  CompletedRecordAction: {},
  // A `<lf-card>` reported its current bound `choice` through `BoardCardShare`.
  CardChoice: { card: Schema.String, choice: Schema.NullOr(Choice) },
  // The board's writing direction, read on mount when right-to-left.
  MeasuredDirection: { rtl: Schema.Boolean },
});
type Message = typeof BoardMessage.Type;

// How far a pressed pointer moves before it drags its card, so a press that stays put
// stays a press, and how long a finger rests on a grip before it can drag, in ms, so a
// swipe that starts on a grip moves nothing.
const TOLERANCE = 4;
const REST = 120;

// The board's own `<lf-board>`, where `Follow` reads the slot under the pointer and
// `ChooseShown` resolves the target widget in the board's tree scope.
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

const gripOf = (host: HTMLElement, card: string) =>
  host.querySelector<HTMLElement>(`#${CSS.escape(card)} > .lf-grip`);

// How near an edge of a scroller the pointer brings it to scroll, and how far it
// scrolls in a frame at the very edge, in px.
const EDGE = 32;
const SPEED = 12;

// How far to scroll `box` this frame along one axis, for a pointer at `at` between the
// box's visible `low` and `high` edges: toward the edge it stands near, faster nearer.
const edgeScroll = (at: number, low: number, high: number) =>
  at < low + EDGE
    ? -Math.ceil(SPEED * (1 - Math.max(0, at - low) / EDGE))
    : at > high - EDGE
      ? Math.ceil(SPEED * (1 - Math.max(0, high - at) / EDGE))
      : 0;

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
    .find((hit) => hit.localName === "lf-column" && hit.parentElement === host);
  if (!(column instanceof HTMLElement) || !takes.has(column.id)) return null;
  const box = column.getBoundingClientRect();
  // Layout offsets are the column's own px, which a transform around the board scales.
  const scale = column.offsetHeight ? box.height / column.offsetHeight : 1;
  const middle = (shown: HTMLElement) =>
    box.top + (column.clientTop + shown.offsetTop + shown.offsetHeight / 2) * scale;
  const cards = [...column.querySelectorAll<HTMLElement>(":scope > lf-card")];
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

/** The slot under a dragging pointer at `at`, and whether it stands where a frame
 *  scrolls. With `scroll`, the frame's scroll first: the board scrolls sideways where
 *  its columns run past its width, and its scroller, the document or a panel's list,
 *  scrolls down the page, each until it can go no further, which moves the slot under
 *  a still pointer. `release` answers the pointer letting go there. */
export const Follow = Command.make(
  "BoardFollow",
  {
    args: {
      card: Schema.String,
      takes: Schema.Array(Schema.String),
      at: Point,
      scroll: Schema.Boolean,
      release: Schema.Boolean,
    },
  },
  ({ card, takes, at, scroll, release }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const host = Option.getOrNull(yield* refs.lookup(BoardRoot));
      let to: Slot | null = null;
      let edge = false;
      if (host) {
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
        edge = sideways || downwards;
        if (scroll && sideways) host.scrollTo({ left, behavior: "instant" });
        if (scroll && downwards) scroller.scrollTo({ top: down, behavior: "instant" });
        to = slotAt(host, card, new Set(takes), at);
      }
      return release
        ? BoardMessage.Released({ to })
        : BoardMessage.Followed({ to, edge });
    }),
);

/** Takes focus off `card`'s grip as a pointer starts to drag it, so the page holds still
 *  as the card moves: `MoveCards` brings a moved card that holds focus into view, and
 *  Chromium scrolls to one by itself (browser-support.md, "State-preserving content
 *  reordering"). `StandOnGrip` puts the focus back. */
export const LeaveGrip = Command.make(
  "BoardLeaveGrip",
  { args: { card: Schema.String } },
  ({ card }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const host = Option.getOrNull(yield* refs.lookup(BoardRoot));
      if (host) gripOf(host, card)?.blur();
      return Component.noop;
    }),
);

/** Puts the user back on `card`'s grip once a pointer has let it go, so the next key acts
 *  on the card they moved. It waits for the next frame, since a card that moves while it
 *  holds focus takes the page along. By then the board has drawn the drop, and has moved a
 *  card with `for` to where its owner's answer puts it. A user who has gone elsewhere by
 *  then, such as into a text box, stays there. */
export const StandOnGrip = Command.make(
  "BoardStandOnGrip",
  { args: { card: Schema.String } },
  ({ card }) =>
    Effect.gen(function* () {
      yield* Effect.callback<void>((resume) => {
        nextFrame(() => resume(Effect.void));
      });
      const refs = yield* Renderer.Refs;
      const host = Option.getOrNull(yield* refs.lookup(BoardRoot));
      const grip = host && gripOf(host, card);
      if (grip && document.activeElement === document.body)
        focusDestination(grip, "return");
      return Component.noop;
    }),
);

/** Gives a dragging pointer back to `card`'s grip, which hears the drag, once the board
 *  has moved the card: WebKit's move ends the grip's capture (browser-support.md,
 *  "State-preserving content reordering"). It runs in the draw's own task, so no release
 *  comes between. */
export const KeepPointer = Command.make(
  "BoardKeepPointer",
  { args: { card: Schema.String, pointer: Schema.Number } },
  ({ card, pointer }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const host = Option.getOrNull(yield* refs.lookup(BoardRoot));
      const grip = host && gripOf(host, card);
      if (grip && !grip.hasPointerCapture(pointer)) grip.setPointerCapture(pointer);
      return Component.noop;
    }),
);

export const Rest = Command.make(
  "BoardRest",
  { args: { pointer: Schema.Number } },
  ({ pointer }) => Effect.sleep(REST).pipe(Effect.as(BoardMessage.Rested({ pointer }))),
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

const released = { drag: null, press: null };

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
    lifted: Schema.Boolean,
    dragged: Schema.Boolean,
  }),
  model: Schema.Null,
  message: CardSlotEvent,
  events: CardSlotEvent,
}).make({
  init: () => null,
  update: ($, msg) => $.emit(msg),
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
// choice asks its owner instead (`ChooseShown`), and a move within its column asks for
// nothing.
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
    if (to.column === from) return $.evolve(next);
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

// The card held, put down where it stands in `drag`: recorded where it moved, else let
// go.
function drop(
  $: Step,
  columns: readonly ParsedColumn[],
  cards: readonly CardView[],
  drag: Drag,
) {
  const to = slotOf(drag.placement, drag.card);
  if (!to || (to.column === drag.from.column && to.index === drag.from.index))
    return $.evolve(released);
  return send($, columns, cards, released, drag.card, drag.from.column, to, drag);
}

// The card held, returned to where it was picked up. A pointer's drag puts the user back
// on its grip, where Escape on a grabbed card leaves them; focus leaving takes no one
// back.
function cancel($: Step, cards: readonly CardView[], next: Partial<Model> = released) {
  const { drag } = $.model;
  if (!drag) return $.evolve(next);
  const step = $.evolve(next).run(
    Announce.make({ words: `${titleOf(cards, drag.card)} — move cancelled` }),
  );
  return drag.pointer ? step.run(StandOnGrip.make({ card: drag.card })) : step;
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

// Where the pointer dragging `drag`'s card is, asked of `Follow`.
const following = (
  $: Step,
  drag: Drag,
  at: Point,
  { scroll = false, release = false } = {},
) => {
  const { columns, cards } = parseBoard($.props.children, $.model.choices);
  const card = cardOf(cards, drag.card);
  return Follow.make({
    card: drag.card,
    takes: card ? takesOf(columns, card, drag.from.column) : [],
    at,
    scroll,
    release,
  });
};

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
  const pressed = press?.card ?? dragged;
  for (const card of cards) {
    const at = standing.get(card.id) ?? null;
    const canMove = movable(props, columns, card, at);
    const isLifted = lifted === card.id;
    faces[card.id] = {
      title: card.title,
      column: at ? labelOf(columns, at) : "",
      movable: canMove,
      held: drag?.card === card.id,
      pressing: pressed === card.id,
      shows: Boolean(card.shows),
      rtl: model.rtl,
      open: {
        grab: canMove && !holding,
        held: isLifted,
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
    press: null,
    landed: null,
    choices: {},
    rtl: false,
  }),
  // While the user holds a card, their hand on the board; while a keyboard grab holds
  // one, focus leaving its grip; while a pointer drags one, Escape, scrolls under it, and
  // frames scrolling at an edge.
  subscriptions: ({ model }) => [
    model.drag !== null && Holding,
    model.drag !== null && model.drag.pointer === null && LeavingGrip,
    model.drag?.pointer &&
      HtmlSubscription.onDocument(
        "keydown",
        ({ key }) => (key === "Escape" ? BoardMessage.PressedCancel() : undefined),
        { capture: true, preventDefault: true },
      ),
    model.drag?.pointer &&
      HtmlSubscription.onWindow("scroll", BoardMessage.ScrolledPage(), {
        capture: true,
      }),
    model.drag?.pointer?.edge &&
      HtmlSubscription.onAnimationFrame(BoardMessage.TickedFrame()),
  ],
  update: {
    // One gesture at a time: a grab, or a pointer's press or drag, holds the board.
    PressedGrab: ($, { card }) => {
      const { props, model } = $;
      const { columns, cards } = parseBoard(props.children, model.choices);
      const grab = !model.drag && !model.press && taken(props, columns, cards, card);
      if (!grab) return model;
      return $.evolve({ drag: { ...grab, pointer: null } }).run(
        Announce.make({
          words: `${titleOf(cards, card)} grabbed — ${where(columns, grab.placement, card)}`,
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
        const ids = takesOf(columns, shown, at.column);
        target = ids[ids.indexOf(at.column) + dCol];
        index = at.index;
      }
      if (!target) return $.model;
      const placement = withCard(drag.placement, drag.card, { column: target, index });
      return $.evolve({ drag: { ...drag, placement } }).run(
        Announce.make({
          words: `${shown.title} — ${where(columns, placement, drag.card)}`,
        }),
      );
    },
    PressedDrop: ($) => {
      const { drag } = $.model;
      if (!drag || drag.pointer) return $.model;
      const { columns, cards } = parseBoard($.props.children, $.model.choices);
      return drop($, columns, cards, drag);
    },
    PressedCancel: ($) => {
      if (!$.model.drag) return $.model;
      const { cards } = parseBoard($.props.children, $.model.choices);
      return cancel($, cards);
    },
    // A press on a grip becomes a drag once it moves. A press on the grabbed card's grip
    // folds the grab into the drag, so unsent arrow steps become part of the one
    // recorded move; a press on another card lets the grab go, as focus leaving would.
    // A finger's press drags only once it has rested (`Rest`).
    PressedGrip: ($, { card, at, pointer, touch }) => {
      const { drag, press } = $.model;
      if (press || drag?.pointer) return $.model;
      const { columns, cards } = parseBoard($.props.children, $.model.choices);
      if (drag?.card !== card && !taken($.props, columns, cards, card)) return $.model;
      const hand: Hand = { pointer, offset: { x: 0, y: 0 }, width: 0 };
      const next = { press: { card, at, hand, rested: !touch } };
      const step =
        drag && drag.card !== card
          ? cancel($, cards, { drag: null, ...next })
          : $.evolve(next);
      return touch ? step.run(Rest.make({ pointer })) : step;
    },
    Rested: ($, { pointer }) => {
      const { press } = $.model;
      return press && press.hand.pointer === pointer && !press.rested
        ? $.evolve({ press: { ...press, rested: true } })
        : $.model;
    },
    // The pressed card's box, which the label under the pointer keeps.
    MeasuredCard: ($, { card, box }) => {
      const { press } = $.model;
      const holding = (at: Point, hand: Hand) => ({
        ...hand,
        offset: { x: at.x - box.x, y: at.y - box.y },
        width: box.width,
      });
      if (press?.card === card)
        return $.evolve({ press: { ...press, hand: holding(press.at, press.hand) } });
      return $.model;
    },
    MovedPointer: ($, { at }) => {
      const { drag, press } = $.model;
      if (drag?.pointer)
        return $.evolve({ drag: { ...drag, pointer: { ...drag.pointer, at } } }).run(
          following($, drag, at),
        );
      if (!press) return $.model;
      const moved = Math.hypot(at.x - press.at.x, at.y - press.at.y) >= TOLERANCE;
      if (!press.rested) return moved ? $.evolve({ press: null }) : $.model;
      if (!moved) return $.model;
      const { columns, cards } = parseBoard($.props.children, $.model.choices);
      const held =
        drag?.card === press.card ? drag : taken($.props, columns, cards, press.card);
      if (!held) return $.evolve({ press: null });
      const dragging = {
        ...held,
        pointer: { at, hand: press.hand, edge: false },
      };
      return $.evolve({ press: null, drag: dragging })
        .run(LeaveGrip.make({ card: held.card }))
        .run(following($, dragging, at));
    },
    Followed: ($, { to, edge }) => {
      const { drag } = $.model;
      if (!drag?.pointer) return $.model;
      const was = slotOf(drag.placement, drag.card);
      const held = { ...drag, pointer: { ...drag.pointer, edge } };
      if (!to || (was?.column === to.column && was?.index === to.index))
        return $.evolve({ drag: held });
      return $.evolve({
        drag: { ...held, placement: withCard(drag.placement, drag.card, to) },
      }).run(KeepPointer.make({ card: drag.card, pointer: drag.pointer.hand.pointer }));
    },
    TickedFrame: ($) => {
      const { drag } = $.model;
      return drag?.pointer?.edge
        ? $.run(following($, drag, drag.pointer.at, { scroll: true }))
        : $.model;
    },
    ScrolledPage: ($) => {
      const { drag } = $.model;
      return drag?.pointer ? $.run(following($, drag, drag.pointer.at)) : $.model;
    },
    ReleasedPointer: ($, { at }) => {
      const { drag, press } = $.model;
      if (drag?.pointer) return $.run(following($, drag, at, { release: true }));
      return press ? $.evolve({ press: null }) : $.model;
    },
    Released: ($, { to }) => {
      const { drag } = $.model;
      if (!drag?.pointer) return $.model;
      const { columns, cards } = parseBoard($.props.children, $.model.choices);
      return drop(
        $,
        columns,
        cards,
        to ? { ...drag, placement: withCard(drag.placement, drag.card, to) } : drag,
      ).run(StandOnGrip.make({ card: drag.card }));
    },
    CancelledPointer: ($) => {
      if ($.model.drag?.pointer) {
        const { cards } = parseBoard($.props.children, $.model.choices);
        return cancel($, cards);
      }
      return $.model.press ? $.evolve({ press: null }) : $.model;
    },
    // A phone's button moves the card to the end of the column it names.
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
        {},
        card,
        held.from.column,
        { column, index },
        held,
      );
    },
    CompletedRecordAction: ($) =>
      $.model.landed ? $.evolve({ landed: null }) : $.model,
    LeftGrip: ($) => {
      if (!$.model.drag || $.model.drag.pointer) return $.model;
      const { cards } = parseBoard($.props.children, $.model.choices);
      return cancel($, cards);
    },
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
    const exhibit = Boolean(props.exhibit);
    const { columns, cards } = parseBoard(props.children, model.choices);
    const placement =
      model.drag?.placement ?? placementOf(props, columns, cards, model.landed);
    const cardIds = new Set(cards.map((card) => card.id));
    const { drag } = model;
    const pointer = drag?.pointer ? { card: drag.card, ...drag.pointer } : null;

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

    // The board's columns scroll sideways in its own `<lf-board>`.
    return drawRoot(h, (root) =>
      root
        .pipe(asReadingRegion({ name: "" }))
        .ref(BoardRoot)
        .onMount(MoveCards({ placement: exhibit ? null : placement }))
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
                })
                .children(titleOf(cards, pointer.card))
            : null,
        ),
    );
  },
});

// ---------- MoveCards Mount (each card's glide) ----------

// The id each card's glide carries, so a move that supersedes it finds it.
const GLIDE = "lf-board-glide";
const glideOf = (card: Element) =>
  card.getAnimations().find((played) => played.id === GLIDE);

type Box = { readonly left: number; readonly top: number };
type Boxes = Readonly<Record<string, Box>>;

// The board's cards, and each one's box from the board's corner, so the board's own
// sideways scroll moves none of them.
const cardsOn = (host: HTMLElement) => [
  ...host.querySelectorAll<HTMLElement>(":scope > lf-column > lf-card"),
];
const boxIn = (host: HTMLElement, hostBox: DOMRect, card: HTMLElement): Box => {
  const box = card.getBoundingClientRect();
  return {
    left: box.left - hostBox.left + host.scrollLeft,
    top: box.top - hostBox.top + host.scrollTop,
  };
};

// Where each card stands now, keeping a gliding card's last box, which its glide's
// transform would otherwise move.
const measured = (host: HTMLElement, boxes: Boxes): Boxes => {
  const hostBox = host.getBoundingClientRect();
  return Object.fromEntries(
    cardsOn(host).map((card) => [
      card.id,
      (glideOf(card) && boxes[card.id]) || boxIn(host, hostBox, card),
    ]),
  );
};

// Each card whose place changed from `prev` to `next` glides from where it was
// painted to where it stands: from its last box, or, where a glide still moves it,
// from that glide's current frame. Each moved card is measured where it lands, before
// its glide starts. A moved card the user is on first comes into view where it lands.
function glided(
  host: HTMLElement,
  boxes: Boxes,
  prev: Placement,
  next: Placement,
): Boxes {
  const changed = new Set<string>();
  for (const column of new Set([...Object.keys(prev), ...Object.keys(next)])) {
    const was = prev[column] ?? [];
    const now = next[column] ?? [];
    if (was.length !== now.length || was.some((id, i) => id !== now[i]))
      for (const id of now) changed.add(id);
  }
  const moved = cardsOn(host).flatMap((card) => {
    if (!changed.has(card.id)) return [];
    const before = boxes[card.id];
    const prior = glideOf(card);
    let from = before;
    if (
      prior &&
      before &&
      prior.playState !== "finished" &&
      prior.playState !== "idle"
    ) {
      const transform = getComputedStyle(card).transform;
      if (transform && transform !== "none") {
        const shift = new window.DOMMatrix(transform);
        from = { left: before.left + shift.m41, top: before.top + shift.m42 };
      }
    }
    prior?.cancel();
    return [{ card, from }];
  });
  if (!moved.length) return measured(host, boxes);
  const on = (host.getRootNode() as Document | ShadowRoot).activeElement;
  const followed = on && moved.find(({ card }) => card.contains(on));
  if (followed) scrollIntoView(followed.card, { block: "nearest" });
  const hostBox = host.getBoundingClientRect();
  const landed: Record<string, Box> = {};
  const glides = moved.flatMap(({ card, from }) => {
    const to = boxIn(host, hostBox, card);
    landed[card.id] = to;
    if (!from || (from.left === to.left && from.top === to.top)) return [];
    const played = motion(
      card,
      [
        { transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)` },
        { transform: "none" },
      ],
      motionTime("--lf-motion-mark", card),
    );
    if (!played) return [];
    played.id = GLIDE;
    return [played.finished];
  });
  layoutChanged(host);
  if (glides.length) void Promise.allSettled(glides).then(() => layoutChanged(host));
  return { ...measured(host, boxes), ...landed };
}

/** Each placement the board draws glides the cards it moves (`glided`), and
 *  each change to the board's size reads their boxes again.
 *
 *  A FLIP needs where each card stood before the draw that moves it. Effect UI's form
 *  for that, `Renderer.onFlush`, hears every write to the tree, which is the whole
 *  page, so it would read every card's box on every draw anywhere, a keystroke in a
 *  comment included. So the Mount keeps each card's box from the board's last draw
 *  instead, and hears only its own args. What that costs: a box goes stale where a
 *  card moves or changes size without a draw of the board's placement or a change to
 *  the board's size, such as one whose words reflow in a column that keeps its width.
 *  Its next move then glides from where it stood, a short slide the user takes in at a
 *  glance, so it stays as it is. */
const MoveCards = Mount.makeStream(
  "BoardMoveCards",
  { args: { placement: Schema.NullOr(Placement) } },
  (host: HTMLElement, _args, changes) =>
    Stream.callback<Message>((queue) =>
      Effect.gen(function* () {
        if (host.matches(":dir(rtl)"))
          Queue.offerUnsafe(queue, BoardMessage.MeasuredDirection({ rtl: true }));
        yield* Stream.merge(
          changes,
          listenEvents<undefined>((send) => {
            const observer = sizeObserver(() => send(undefined));
            observer.observe(host);
            return () => observer.disconnect();
          }),
        ).pipe(
          Stream.runFold(
            () => ({ placement: null as Placement | null, boxes: {} as Boxes }),
            (state, change) =>
              change?.placement && state.placement
                ? {
                    placement: change.placement,
                    boxes: glided(host, state.boxes, state.placement, change.placement),
                  }
                : {
                    placement: change?.placement ?? state.placement,
                    boxes: measured(host, state.boxes),
                  },
          ),
        );
      }),
    ),
);

export default defineWidget("lf-board", Board);
