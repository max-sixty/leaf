/* A pile of authored cards, each answered with the controls it already holds.
 *
 * The page's obligations decide what still waits. A gesture that answers the open
 * card moves the deck in the same task, including when a draft saves as the gesture
 * leaves it. An answer from another tab moves it too. A comment that leaves the
 * question with the agent, or a question ended without an answer, leaves the card
 * open. Later keeps the card waiting and steps past it. Back returns in authored
 * order. At the end, the recap links to each question's answer target, even when the
 * card itself has no id.
 *
 * Leaf owns which authored member is visible and remembers it for the tab. Its
 * beforematch reveals the member for a fragment, the On Me walk, browser Find and
 * Undo. A tab with no kept member starts at the first waiting card once the reading
 * arrives. The model owns the pass and the current gesture. The toolbar and recap
 * share one light-DOM view. Commands act on the authored cards in place, then
 * measure the height the committed view gives the deck, including its recap.
 *
 * Motion holds the tallest height shown so Back at the page's end doesn't pull the
 * bar out from under the pointer. Outgoing cards take no focus, and an answer
 * briefly shields the next card from a second press. Delayed scroll and focus follow
 * the gesture only while it is current. Touch drags keep revisions and Undo from
 * replacing a held card. Mouse and pen drags remain text selection. Before upgrade
 * and on paper the authored content stands in the page.
 */
import {
  Command,
  Component,
  Effect,
  Equal,
  Html,
  HtmlCommand,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { defineWidget, Keys, widgetProps } from "/runtime/effect-widget.js";
import {
  FocusDestination,
  HoldWidget,
  KeepView,
  LayoutChanged,
  OpenObligation,
  RevealElement,
} from "/runtime/widget-services.js";
import {
  agentName,
  answerWords,
  motion,
  nameOf,
  onUserInput,
  openingView,
  placeOf,
  readObligations,
  retainUserIntent,
  viewMembers,
} from "/runtime/widget-api.js";
import {
  actionPress,
  offerAttributes,
  pressAttributes,
} from "/runtime/lib/controls.js";
import { rowArrows } from "/runtime/lib/keys.js";
import { under } from "/runtime/lib/shadow-tree.js";
import { keeps, layoutPx } from "/runtime/lib/keeps.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { tally, tallyWords } from "/runtime/lib/obligation-tally.js";

const SWIPE = 80;
const FLICK = 0.11;
const REST_MS = 100;
const LEAVE_MS = 200;
const ARRIVE_MS = 260;
const RETURN_MS = 200;
const FADE_MS = 140;
const SETTLE_MS = 250;
const TOUCH_CONTROLS =
  "button, a, input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=button], [role=radio], [role=checkbox], [data-lf-offer]";

const Card = Schema.instanceOf(HTMLElement);
const Cards = Schema.Array(Card);
const Intent = Schema.declare(
  (value): value is () => boolean => typeof value === "function",
);
type Held = ReturnType<typeof readObligations>["all"];
const Held = Schema.declare<Held>(Array.isArray);
const CardReading = Schema.Struct({
  held: Held,
  waiting: Schema.optional(Schema.String),
  mark: Schema.String,
});
const Reading = Schema.NullOr(
  Schema.Struct({
    cards: Schema.Array(CardReading),
    count: Schema.String,
    agent: Schema.String,
  }),
);
type CardReading = typeof CardReading.Type;
type Reading = typeof Reading.Type;

function readCard(card: HTMLElement): CardReading {
  const { all, user } = readObligations(card);
  const { onUser, open, total } = tally(all);
  const waiting = onUser ? user[0]?.id : undefined;
  return {
    held: all,
    waiting,
    mark: !total ? "" : waiting ? "waiting" : open ? "agent" : "done",
  };
}

const answersOf = (held: Held) =>
  JSON.stringify(held.map((item) => item.answer?.value ?? null));

function recapWords({ held, waiting }: CardReading, agent: string) {
  if (waiting) return { words: "Still waiting", voice: "leaf" };
  if (held.some((item) => item.state !== "done"))
    return { words: `Waiting on ${agent}`, voice: "leaf" };
  const words = held.map(answerWords).filter(Boolean).join("; ");
  return words ? { words } : { words: "Answered", voice: "leaf" };
}

function after(open: number, length: number, reading: Reading, stepping: boolean) {
  const readings = reading?.cards;
  if (!readings || (stepping && !readings.some((card) => card.waiting)))
    return open + 1 < length ? open + 1 : null;
  const next = readings.findIndex((card, index) => index > open && card.waiting);
  return next < 0 ? null : next;
}

function focusedElement() {
  let at = document.activeElement;
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  return at;
}

// DOM resources belong to the mounted deck. The model identifies the active move;
// these handles let the next one finish the physical motion before measuring.
export class DeckSurface {
  animations: Animation[] = [];
  departing: HTMLElement | null = null;
  returning: Animation | null = null;
  dragHold: { card: HTMLElement; release: () => void } | undefined;
  settleTimer: ReturnType<typeof setTimeout> | undefined;
  settling: HTMLElement | undefined;

  readonly host: HTMLElement;
  readonly end: HTMLElement;
  readonly forward: HTMLButtonElement;

  constructor(host: HTMLElement, end: HTMLElement, forward: HTMLButtonElement) {
    this.host = host;
    this.end = end;
    this.forward = forward;
  }

  finish() {
    for (const animation of this.animations)
      if (animation.playState === "running") animation.finish();
    this.animations = [];
    keeps(this.host, "data-lf-deck-flying", null);
  }

  putAway() {
    const card = this.departing;
    if (!card) return;
    this.departing = null;
    keeps(card, "data-lf-deck-leaving", null);
    keeps(card, "inert", null);
    card.style.removeProperty("--lf-deck-leave-top");
  }

  releaseDrag(card: HTMLElement) {
    this.dragHold?.release();
    this.dragHold = undefined;
    card.style.removeProperty("translate");
    card.style.removeProperty("rotate");
  }

  prepareMove(drag: Gesture | null) {
    this.finish();
    if (drag) this.releaseDrag(drag.card);
    this.clearSettling();
    if (this.returning?.playState === "running") this.returning.finish();
  }

  clearSettling() {
    clearTimeout(this.settleTimer);
    if (this.settling) keeps(this.settling, "data-lf-deck-settling", null);
    this.settling = undefined;
  }

  close() {
    this.finish();
    this.putAway();
    this.returning?.cancel();
    if (this.dragHold) this.releaseDrag(this.dragHold.card);
    this.clearSettling();
  }
}

const Surface = Schema.instanceOf(DeckSurface);
const Side = Schema.Literals(["left", "right", "back", "rise"]);
const Move = Schema.Struct({
  open: Schema.NullOr(Schema.Number),
  side: Side,
  from: Schema.String,
  answered: Schema.Boolean,
  intent: Intent,
});
const Snapshot = Schema.Struct({
  before: Schema.Number,
  above: Schema.Boolean,
  keyed: Schema.Boolean,
  leaving: Schema.NullOr(Card),
  departure: Schema.NullOr(Schema.instanceOf(Animation)),
});
const Gesture = Schema.Struct({
  card: Card,
  id: Schema.Number,
  x: Schema.Number,
  y: Schema.Number,
  t: Schema.Number,
  vx: Schema.Number,
  dx: Schema.Number,
  shown: Schema.Number,
  moving: Schema.Boolean,
  stays: Schema.Boolean,
});
type Gesture = typeof Gesture.Type;
const Pointer = Schema.instanceOf(PointerEvent);
const Complete = Schema.instanceOf(Promise);
export const DeckMessage = UiSchema.TaggedEnum({
  Attached: { surface: Surface },
  ReadingChanged: { reading: Reading },
  Revealed: { card: Card },
  Aimed: { intent: Intent },
  WidthChanged: {},
  DragHeld: { complete: Complete },
  DragEnded: {},
  Back: {},
  Forward: {},
  PressedCard: { event: Pointer },
  Dragged: { event: Pointer },
  Released: { event: Pointer },
  Cancelled: { event: Pointer, lost: Schema.Boolean },
  MeasuredMove: { move: Move, snapshot: Snapshot },
  Arranged: { serial: Schema.Number, move: Move, above: Schema.Boolean },
  Departed: { serial: Schema.Number },
  Landed: { serial: Schema.Number, move: Move, above: Schema.Boolean },
  MoveFocus: { serial: Schema.Number, move: Move },
});
const Msg = DeckMessage;

const ClearHeight = Command.make(
  "ClearDeckHeight",
  { args: { host: Card } },
  ({ host }) =>
    Effect.sync(() => {
      host.style.removeProperty("min-block-size");
      return Component.noop;
    }),
);

const fade = (from: number, to: number, length: number): Keyframe[] => [
  { opacity: from },
  { opacity: to, offset: FADE_MS / length },
  { opacity: to },
];

function play(
  surface: DeckSurface,
  node: Element,
  frames: Keyframe[],
  duration: number,
) {
  const animation = motion(node, frames, duration);
  if (animation) surface.animations.push(animation);
  return animation;
}

const MeasureMove = Command.make(
  "MeasureDeckMove",
  {
    args: {
      surface: Surface,
      previous: Schema.NullOr(Card),
      move: Move,
      drag: Schema.NullOr(Gesture),
    },
  },
  ({ surface, previous, move, drag }) =>
    Effect.sync(() => {
      surface.prepareMove(drag);

      const { host, end, forward } = surface;
      const { answered, side, from } = move;
      const before = parseFloat(getComputedStyle(host).height);
      const above = host.getBoundingClientRect().top < 0;
      let leaving = null;
      let departure = null;
      // Read focus while the old card or toolbar control is still in flow. Focus in
      // a margin entry or reply box can stand for the same card.
      const hidden =
        move.open === null ? [previous ?? end, forward] : [previous ?? end];
      const here = focusedElement();
      const place = here && placeOf(here);
      const inside = hidden.some(
        (node) => (here !== document.body && under(here, node)) || under(place, node),
      );
      const keyed = inside && !!here?.matches(":focus-visible");
      const selection = getSelection();
      if (
        selection?.rangeCount &&
        hidden.some((node) => under(selection.anchorNode, node))
      )
        selection.removeAllRanges();
      if (
        inside &&
        (!keyed || answered) &&
        (here instanceof HTMLElement || here instanceof SVGElement)
      )
        here.blur();

      if (previous) {
        const top = previous.offsetTop;
        const toward = side === "left" ? -1 : 1;
        departure =
          side === "back"
            ? play(surface, previous, fade(1, 0, ARRIVE_MS), ARRIVE_MS)
            : play(
                surface,
                previous,
                [
                  { transform: from },
                  { transform: `translateX(${toward * 40}%) rotate(${toward * 3}deg)` },
                ],
                LEAVE_MS,
              );
        if (departure) {
          leaving = previous;
          previous.style.setProperty("--lf-deck-leave-top", `${top}px`);
          keeps(previous, "data-lf-deck-leaving", side);
          keeps(previous, "inert", "");
          if (side !== "back") play(surface, previous, fade(1, 0, LEAVE_MS), LEAVE_MS);
        }
      }
      surface.putAway();
      surface.departing = leaving;
      return Msg.MeasuredMove({
        move,
        snapshot: { before, above, keyed, leaving, departure },
      });
    }),
);

function holdHeight(host: HTMLElement, before: number) {
  const after = Math.max(before, parseFloat(getComputedStyle(host).height));
  const height = layoutPx(after);
  if (host.style.minBlockSize !== height) host.style.minBlockSize = height;
  return after;
}

function markOpen(
  surface: DeckSurface,
  cards: readonly HTMLElement[],
  next: HTMLElement | null,
) {
  for (const card of cards) keeps(card, "data-lf-deck-open", card === next ? "" : null);
  surface.host.classList.toggle("lf-rendered", true);
}

const MarkOpening = Command.make(
  "MarkDeckOpening",
  { args: { surface: Surface, cards: Cards, next: Schema.NullOr(Card) } },
  ({ surface, cards, next }) =>
    Effect.sync(() => {
      markOpen(surface, cards, next);
      return Component.noop;
    }),
);

const MarkReveal = Command.make(
  "MarkDeckReveal",
  {
    args: { surface: Surface, cards: Cards, next: Card, drag: Schema.NullOr(Gesture) },
  },
  ({ surface, cards, next, drag }) =>
    Effect.sync(() => {
      // A finished resize still supplies its end frame until a microtask releases
      // it. Cancel the old effect before reading the revealed card's height.
      for (const animation of surface.animations) animation.cancel();
      surface.prepareMove(drag);
      surface.putAway();
      markOpen(surface, cards, next);
      // The authored card's box stands before the toolbar and recap draw again.
      holdHeight(surface.host, 0);
      return Component.noop;
    }),
);

const MoveCards = Command.make(
  "MoveDeckCards",
  {
    stream: true,
    mode: "switch",
    args: {
      surface: Surface,
      cards: Cards,
      next: Schema.NullOr(Card),
      serial: Schema.Number,
      move: Move,
      snapshot: Snapshot,
    },
  },
  ({ surface, cards, next, serial, move, snapshot }) =>
    Stream.callback<typeof Msg.Type>((queue) =>
      Effect.gen(function* () {
        const { host, end } = surface;
        const { before, above, keyed, departure } = snapshot;
        markOpen(surface, cards, next);
        if (next && move.answered) {
          surface.settling = next;
          keeps(next, "data-lf-deck-settling", "");
          surface.settleTimer = setTimeout(() => surface.clearSettling(), SETTLE_MS);
        }

        // The recap and forward control must be committed before measuring the height
        // and animating the destination. This still runs before the next frame.
        const animations = surface.animations;
        yield* Effect.promise(() => Promise.resolve());
        if (!host.isConnected || surface.animations !== animations) {
          Queue.endUnsafe(queue);
          return;
        }
        const arriving = next ?? end;
        const back = move.side === "back";
        const edge = 1 - 12 / Math.max(host.offsetWidth, 12);
        play(
          surface,
          arriving,
          [
            {
              transform: back
                ? "translateX(-40%) rotate(-3deg)"
                : `translateY(12px) scale(${edge})`,
            },
            { transform: "none" },
          ],
          ARRIVE_MS,
        );
        if (back) play(surface, arriving, fade(0, 1, ARRIVE_MS), ARRIVE_MS);
        const after = holdHeight(host, before);
        if (surface.animations.length && after - before > 1)
          play(
            surface,
            host,
            [
              { height: `${before}px`, minBlockSize: `${before}px` },
              { height: `${after}px`, minBlockSize: `${after}px` },
            ],
            ARRIVE_MS,
          );
        keeps(host, "data-lf-deck-flying", surface.animations.length ? "" : null);
        const send = (message: typeof Msg.Type) => Queue.offerUnsafe(queue, message);
        send(Msg.Arranged({ serial, move, above }));

        const departed = departure
          ? Effect.promise(() => Promise.allSettled([departure.finished])).pipe(
              Effect.tap(() => Effect.sync(() => send(Msg.Departed({ serial })))),
            )
          : Effect.void;
        const landed = Effect.promise(() =>
          Promise.allSettled(animations.map((animation) => animation.finished)),
        ).pipe(
          Effect.tap(() =>
            Effect.sync(() => send(Msg.Landed({ serial, move, above }))),
          ),
        );
        const focus = !keyed
          ? Effect.void
          : Effect.gen(function* () {
              if (move.answered) {
                yield* Effect.sleep(SETTLE_MS);
                if (document.activeElement && document.activeElement !== document.body)
                  return;
              }
              send(Msg.MoveFocus({ serial, move }));
            });
        yield* Effect.all([departed, landed, focus], {
          concurrency: "unbounded",
          discard: true,
        });
        Queue.endUnsafe(queue);
      }),
    ),
);

const ClearDeparture = Command.make(
  "ClearDeckDeparture",
  { args: { surface: Surface } },
  ({ surface }) =>
    Effect.sync(() => {
      surface.putAway();
      return Component.noop;
    }),
);

const FinishMotion = Command.make(
  "FinishDeckMotion",
  { args: { surface: Surface } },
  ({ surface }) =>
    Effect.sync(() => {
      surface.finish();
      return Component.noop;
    }),
);

const BeginDrag = Command.make(
  "BeginDeckDrag",
  { args: { surface: Surface } },
  ({ surface }) =>
    Effect.sync(() => {
      if (surface.returning?.playState === "running") surface.returning.finish();
      return Component.noop;
    }),
);

const DrawDrag = Command.make(
  "DrawDeckDrag",
  { args: { surface: Surface, drag: Gesture, starting: Schema.Boolean } },
  ({ surface, drag, starting }) =>
    Effect.sync(() => {
      let message: typeof Msg.Type | typeof Component.noop = Component.noop;
      if (starting) {
        drag.card.setPointerCapture(drag.id);
        const { promise, resolve } = Promise.withResolvers<void>();
        surface.dragHold = { card: drag.card, release: resolve };
        message = Msg.DragHeld({ complete: promise });
      }
      drag.card.style.translate = `${drag.shown}px`;
      drag.card.style.rotate = `${drag.shown / 30}deg`;
      return message;
    }),
);

const ReturnDrag = Command.make(
  "ReturnDeckDrag",
  { args: { surface: Surface, card: Card, from: Schema.String } },
  ({ surface, card, from }) =>
    Effect.sync(() => {
      surface.releaseDrag(card);
      surface.returning = motion(
        card,
        [{ transform: from }, { transform: "none" }],
        RETURN_MS,
      );
      return Msg.DragEnded();
    }),
);

const WatchDeck = Mount.makeStream(
  "WatchDeck",
  { args: { host: Card, reading: Reading, exhibit: Schema.Boolean } },
  (end: HTMLElement, { host, exhibit }, changes) =>
    Stream.callback<typeof Msg.Type>((queue) =>
      Effect.gen(function* () {
        const send = (message: typeof Msg.Type) => Queue.offerUnsafe(queue, message);
        const forward = end.parentElement?.querySelector(".lf-deck-forward");
        if (!(forward instanceof HTMLButtonElement)) return;
        const surface = new DeckSurface(host, end, forward);
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const controller = new AbortController();
            const { signal } = controller;
            send(Msg.Attached({ surface }));
            host.addEventListener(
              "beforematch",
              (event) => {
                const { target } = event;
                if (target instanceof HTMLElement && target.parentElement === host)
                  send(Msg.Revealed({ card: target }));
              },
              { signal },
            );
            if (!exhibit) {
              const forget = onUserInput((event) => {
                if (
                  (event.type === "pointerdown" || event.type === "keydown") &&
                  event.composedPath().includes(host)
                )
                  send(Msg.Aimed({ intent: retainUserIntent() }));
              });
              signal.addEventListener("abort", forget);
              let width = 0;
              const widths = sizeObserver(([entry]) => {
                const next = entry?.borderBoxSize[0]?.inlineSize ?? 0;
                if (next === width) return;
                width = next;
                if (host.style.minBlockSize) send(Msg.WidthChanged());
              });
              widths.observe(host);
              signal.addEventListener("abort", () => widths.disconnect());
              host.addEventListener(
                "pointerdown",
                (event) => send(Msg.PressedCard({ event })),
                { signal },
              );
              host.addEventListener(
                "pointermove",
                (event) => send(Msg.Dragged({ event })),
                { signal },
              );
              host.addEventListener(
                "pointerup",
                (event) => send(Msg.Released({ event })),
                { signal },
              );
              host.addEventListener(
                "pointercancel",
                (event) => send(Msg.Cancelled({ event, lost: false })),
                { signal },
              );
              host.addEventListener(
                "lostpointercapture",
                (event) => send(Msg.Cancelled({ event, lost: true })),
                { signal },
              );
            }
            return controller;
          }),
          (controller) =>
            Effect.sync(() => {
              controller.abort();
              surface.close();
            }),
        );
        yield* Stream.runForEach(changes, ({ reading }) =>
          Effect.sync(() => {
            send(Msg.ReadingChanged({ reading }));
          }),
        ).pipe(Effect.forkScoped);
      }),
    ),
);

const DeckProps = Schema.Struct({
  ...widgetProps,
  host: Card,
  cards: Cards,
  opening: Schema.NullOr(Card),
  reading: Reading,
  arrows: Schema.Tuple([Schema.String, Schema.String]),
  exhibit: Schema.Boolean,
});
const DeckModel = Schema.Struct({
  open: Schema.NullOr(Schema.Number),
  defaulted: Schema.Boolean,
  waited: Schema.Boolean,
  answers: Schema.String,
  intent: Schema.NullOr(Intent),
  drag: Schema.NullOr(Gesture),
  surface: Schema.NullOr(Surface),
  moving: Schema.Boolean,
  serial: Schema.Number,
});
type DeckUpdate = Component.Update<
  typeof DeckModel.Type,
  typeof Msg.Type,
  never,
  typeof DeckProps.Type
>;

const noIntent = () => false;
const Again = Html.ref("Deck.again", "button");

function openCard($: DeckUpdate, open: number | null) {
  const current = open === null ? undefined : $.props.reading?.cards[open];
  return $.set({
    ...$.model,
    open,
    defaulted: false,
    waited: !!current?.waiting,
    answers: current ? answersOf(current.held) : "",
    intent: null,
    drag: null,
    moving: false,
    serial: $.model.serial + 1,
  });
}

function showCard($: DeckUpdate, open: number) {
  const { surface, drag, moving } = $.model;
  const { cards } = $.props;
  const next = cards[open];
  if (!surface || !next || moving || open === $.model.open) return $;
  return openCard($, open)
    .run(KeepView.make({ member: next }))
    .run(MarkReveal.make({ surface, cards, next, drag }))
    .run(LayoutChanged.make({}));
}

function requestMove(
  $: DeckUpdate,
  open: number | null,
  side: typeof Side.Type,
  {
    from = "none",
    answered = false,
    intent = retainUserIntent(),
  }: {
    from?: string;
    answered?: boolean;
    intent?: () => boolean;
  } = {},
) {
  const { surface } = $.model;
  if (!surface || $.model.moving || open === $.model.open) return $;
  return $.evolve({ moving: true }).run(
    MeasureMove.make({
      surface,
      previous: $.model.open === null ? null : ($.props.cards[$.model.open] ?? null),
      drag: $.model.drag,
      move: { open, side, from, answered, intent },
    }),
  );
}

function firstWaiting(reading: Reading) {
  const first = reading?.cards.findIndex((card) => card.waiting) ?? -1;
  return first < 0 ? null : first;
}

function followReading($: DeckUpdate, reading: Reading) {
  const { open, drag, defaulted, waited, answers } = $.model;
  if (open === null || !reading || drag?.moving || $.model.moving) return $;
  const current = reading.cards[open];
  if (!current) return $;
  const first = firstWaiting(reading);
  if (defaulted && first !== null && !current.waiting) return showCard($, first);
  const { held } = current;
  if (
    waited &&
    held.length &&
    held.every((item) => item.state === "done" && item.answered)
  )
    return requestMove($, after(open, $.props.cards.length, reading, false), "right", {
      answered: true,
      intent: $.model.intent ?? noIntent,
    });
  const latest = answersOf(held);
  const hasWaited = waited || !!current.waiting;
  if (!defaulted && hasWaited === waited && latest === answers) return $;
  return $.set({
    ...$.model,
    defaulted: false,
    waited: hasWaited,
    answers: latest,
    // A margin control representing this card can answer one part of it even
    // though the user's gesture did not target the deck's DOM.
    intent:
      current.waiting && answers && answers !== latest
        ? retainUserIntent()
        : $.model.intent,
  });
}

export const Deck = Html.component({
  name: "Deck",
  props: DeckProps,
  model: DeckModel,
  message: Msg,
}).make({
  init: ($) => {
    const selected = $.props.opening ? $.props.cards.indexOf($.props.opening) : -1;
    return {
      open:
        selected >= 0
          ? selected
          : (firstWaiting($.props.reading) ?? ($.props.cards.length ? 0 : null)),
      defaulted: selected < 0,
      waited: false,
      answers: "",
      intent: null,
      drag: null,
      surface: null,
      moving: false,
      serial: 0,
    };
  },
  update: {
    Attached: ($, { surface }) => {
      const open = $.model.open ?? 0;
      const current = $.props.reading?.cards[open];
      const next = $.props.cards[open] ?? null;
      return (
        $.evolve({
          surface,
          open,
          defaulted: $.model.defaulted && !$.props.reading,
          waited: !!current?.waiting,
          answers: current ? answersOf(current.held) : "",
        })
          .run(KeepView.make({ member: next }))
          // The first width observation would release a floor taken on mount. The
          // first navigation measures the box the user actually leaves.
          .run(MarkOpening.make({ surface, cards: $.props.cards, next }))
          .run(LayoutChanged.make({}))
      );
    },
    ReadingChanged: ($, { reading }) => followReading($, reading),
    Revealed: ($, { card }) => showCard($, $.props.cards.indexOf(card)),
    Aimed: ($, { intent }) => $.set({ ...$.model, intent }),
    WidthChanged: ($) => $.run(ClearHeight.make({ host: $.props.host })),
    DragHeld: ($, { complete }) => $.run(HoldWidget.make({ complete })),
    DragEnded: ($) => followReading($, $.props.reading),
    Back: ($) => {
      const previous = ($.model.open ?? $.props.cards.length) - 1;
      return previous < 0 ? $ : requestMove($, previous, "back");
    },
    Forward: ($) => {
      const { open } = $.model;
      const { reading, cards } = $.props;
      if (open === null) return requestMove($, firstWaiting(reading) ?? 0, "rise");
      return requestMove(
        $,
        after(open, cards.length, reading, true),
        reading?.cards[open]?.waiting ? "left" : "right",
      );
    },
    MeasuredMove: ($, { move, snapshot }) => {
      const { surface } = $.model;
      if (!surface) return $;
      const { cards } = $.props;
      const next = move.open === null ? null : (cards[move.open] ?? null);
      const opened = openCard($, move.open);
      return opened.run(KeepView.make({ member: next, leaving: snapshot.leaving })).run(
        MoveCards.make({
          surface,
          cards,
          next,
          serial: opened.model.serial,
          move,
          snapshot,
        }),
      );
    },
    Arranged: ($, { serial, move, above }) => {
      if ($.model.serial !== serial) return $;
      const arranged = $.run(LayoutChanged.make({}));
      return above && move.intent()
        ? arranged.run(RevealElement.make({ target: $.props.host, block: "start" }))
        : arranged;
    },
    Departed: ($, { serial }) => {
      const { surface, open } = $.model;
      if (!surface || $.model.serial !== serial) return $;
      const member = open === null ? null : ($.props.cards[open] ?? null);
      return $.run(KeepView.make({ member })).run(ClearDeparture.make({ surface }));
    },
    Landed: ($, { serial, move, above }) => {
      const { surface, open } = $.model;
      if (!surface || $.model.serial !== serial) return $;
      const landed = $.run(FinishMotion.make({ surface }));
      const target = open === null ? null : $.props.cards[open];
      return !above && target && move.intent()
        ? landed.run(RevealElement.make({ target, block: "nearest" }))
        : landed;
    },
    MoveFocus: ($, { serial, move }) => {
      if ($.model.serial !== serial || !move.intent()) return $;
      const { open } = move;
      if (open === null) return $.run(HtmlCommand.focus(Again, () => Component.noop));
      const card = $.props.cards[open];
      if (!card) return $;
      const waiting = $.props.reading?.cards[open]?.waiting;
      return waiting
        ? $.run(OpenObligation.make({ id: waiting }))
        : $.run(FocusDestination.make({ target: card }));
    },
    PressedCard: ($, { event }) => {
      const { open, surface, drag } = $.model;
      const card = open === null ? null : $.props.cards[open];
      const { target } = event;
      if (
        !surface ||
        drag?.moving ||
        !card ||
        event.pointerType !== "touch" ||
        !(target instanceof Element) ||
        !card.contains(target) ||
        target.closest("lf-deck") !== surface.host ||
        target.closest(TOUCH_CONTROLS)
      )
        return $;
      return $.evolve({
        drag: {
          card,
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          t: event.timeStamp,
          vx: 0,
          dx: 0,
          shown: 0,
          moving: false,
          stays: false,
        },
      }).run(BeginDrag.make({ surface }));
    },
    Dragged: ($, { event }) => {
      const { drag, surface, open } = $.model;
      if (!surface || drag?.id !== event.pointerId || open === null) return $;
      const dx = event.clientX - drag.x;
      if (!drag.moving) {
        // Vertical moves remain native page scrolls.
        if (Math.abs(event.clientY - drag.y) > Math.abs(dx))
          return $.evolve({ drag: null });
        if (Math.abs(dx) < 8) return $;
      }
      const stays = drag.moving ? drag.stays : !!$.props.reading?.cards[open]?.waiting;
      const moved = {
        ...drag,
        dx,
        stays,
        moving: true,
        shown: dx > 0 && stays ? 24 * Math.log1p(dx / 24) : dx,
        t: event.timeStamp,
        vx: (dx - drag.dx) / Math.max(1, event.timeStamp - drag.t),
      };
      return $.evolve({ drag: moved }).run(
        DrawDrag.make({ surface, drag: moved, starting: !drag.moving }),
      );
    },
    Released: ($, { event }) => {
      const { drag, surface, open } = $.model;
      if (!surface || drag?.id !== event.pointerId || open === null) return $;
      if (!drag.moving) return $.evolve({ drag: null });
      const from = dragTransform(drag);
      const reach = Math.abs(drag.dx);
      const speed = event.timeStamp - drag.t > REST_MS ? 0 : drag.vx;
      const sent =
        reach >= SWIPE ||
        (reach >= SWIPE / 4 &&
          Math.sign(speed) === Math.sign(drag.dx) &&
          Math.abs(speed) > FLICK);
      const { reading, cards } = $.props;
      if (sent && (drag.dx < 0 || !reading?.cards[open]?.waiting))
        return requestMove(
          $,
          after(open, cards.length, reading, true),
          drag.dx < 0 ? "left" : "right",
          { from },
        );
      return endDrag($, surface, drag);
    },
    Cancelled: ($, { event, lost }) => {
      const { drag, surface } = $.model;
      if (
        !surface ||
        drag?.id !== event.pointerId ||
        (lost && drag.card.hasPointerCapture(event.pointerId))
      )
        return $;
      return endDrag($, surface, drag);
    },
  },
  view: (h, model) => {
    const {
      cards,
      reading,
      arrows: [back, ahead],
      host,
      exhibit,
    } = h.props;
    if (!cards.length) return h.span.attr("hidden", "");
    const { open } = model;
    const left = reading?.cards.filter((card) => card.waiting).length ?? 0;
    const review = left ? `Go through the ${left} left` : "Review from the start";
    const word =
      open === null ? review : reading?.cards[open]?.waiting ? "Later" : "Next";
    const behind =
      open === null
        ? 0
        : (reading?.cards.slice(open + 1).filter((card) => card.waiting).length ?? 0);
    const bar = h.div
      .attrs(offerAttributes("div", "lf-deck-bar"))
      .attr("data-lf-deck-behind", String(Math.min(behind, 2)))
      .children(
        actionPress(h, "symbol", "lf-deck-back", "Back", { action: "previous" }),
        h.span.class("lf-deck-status").children(
          h.span
            .class("lf-deck-pips")
            .attr("aria-hidden", "true")
            .children(
              ...cards.map((_, index) =>
                h.span
                  .class("lf-deck-pip")
                  .attr(
                    "data-lf-state",
                    index === open ? "open" : (reading?.cards[index]?.mark ?? ""),
                  ),
              ),
            ),
          h.span
            .class("lf-deck-count")
            .attr("role", "status")
            .children(reading?.count ?? ""),
        ),
        actionPress(h, "symbol", "lf-deck-forward", word, {
          action: open === null ? "start" : "next",
        }).attr("hidden", open === null ? "" : undefined),
      );
    const rows =
      open === null && reading
        ? reading.cards.flatMap((card, index) => {
            const first = card.held[0];
            if (!first) return [];
            const target = first.prompt.target ?? cards[index]?.id;
            const { words, voice } = recapWords(card, reading.agent);
            return [
              h.li
                .key(String(index))
                .children(
                  h.a
                    .attr("href", target ? `#${target}` : undefined)
                    .children(nameOf(first)),
                  h.span.attr("data-lf-voice", voice).children(words),
                ),
            ];
          })
        : [];
    const end = h.div
      .attrs(offerAttributes("div", "lf-deck-end"))
      .attr("hidden", open === null ? undefined : "")
      .onMount(WatchDeck({ host, reading, exhibit }))
      .children(
        h.p.children(
          left
            ? `You've been through every card. ${left === 1 ? "One still waits" : `${left} still wait`} on you.`
            : "You've been through every card, and none waits on you.",
        ),
        h.button
          .attrs(pressAttributes("word", "lf-deck-again"))
          .ref(Again)
          .on("click", Msg.Forward())
          .children(review),
        rows.length ? h.ol.class("lf-deck-recap").children(...rows) : null,
      );
    return h.div
      .class("lf-deck-drawing")
      .onMount(
        Keys<typeof Msg.Type>({
          scope: {
            title: "In a deck",
            rows: [
              {
                id: "deck.back",
                keys: [back],
                title: "Back",
                control: ".lf-deck-back",
                touch: false,
                when: (open ?? cards.length) > 0,
                message: Msg.Back(),
              },
              {
                id: "deck.forward",
                keys: [ahead],
                title: word,
                control: ".lf-deck-forward",
                touch: false,
                message: Msg.Forward(),
              },
            ],
          },
        }),
      )
      .children(bar, end);
  },
});

const dragTransform = (drag: Gesture) =>
  `translateX(${drag.shown}px) rotate(${drag.shown / 30}deg)`;

function endDrag($: DeckUpdate, surface: DeckSurface, drag: Gesture) {
  if (!drag.moving) return $.evolve({ drag: null });
  return $.evolve({ drag: null }).run(
    ReturnDrag.make({ surface, card: drag.card, from: dragTransform(drag) }),
  );
}

defineWidget("lf-deck", Deck, {
  statics: { lfPatch: "members" },
  inputs: (host) => {
    const cards = viewMembers(host).map((card) => {
      if (!(card instanceof HTMLElement))
        throw new Error("A deck card must be an HTML element");
      return Equal.byReferenceUnsafe(card);
    });
    const agent = agentName();
    const opening = openingView(host, null);
    return {
      host,
      cards,
      opening: opening instanceof HTMLElement ? opening : null,
      reading:
        readObligations().phase === "ready"
          ? {
              cards: cards.map(readCard),
              agent,
              count: tallyWords(tally(readObligations(host).all), agent),
            }
          : null,
      arrows: rowArrows(host),
      exhibit: host.matches("[data-lf-exhibit] *"),
    };
  },
});
