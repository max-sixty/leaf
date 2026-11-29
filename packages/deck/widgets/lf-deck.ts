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
import { KeepInTab, OpenObligation } from "/runtime/widget-services.js";
import {
  agentName,
  answerWords,
  focusDestination,
  keepView,
  motion,
  nameOf,
  onUserInput,
  openingView,
  placeOf,
  readObligations,
  retainUserIntent,
  scrollIntoView,
  tabStore,
  viewMembers,
} from "/runtime/widget-api.js";
import {
  actionPress,
  offerAttributes,
  pressAttributes,
} from "/runtime/lib/controls.js";
import { rowArrows } from "/runtime/lib/keys.js";
import { HOLD, layoutChanged } from "/runtime/lib/widget-events.js";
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

const Side = Schema.Literals(["left", "right", "back", "rise"]);
const Gesture = Schema.Struct({
  id: Schema.Number,
  x: Schema.Number,
  y: Schema.Number,
  t: Schema.Number,
  dx: Schema.Number,
  vx: Schema.Number,
  shown: Schema.Number,
  moving: Schema.Boolean,
  stays: Schema.Boolean,
});
const Pointer = Schema.instanceOf(PointerEvent);
const BlockSize = Schema.Struct({ content: Schema.Number, border: Schema.Number });
export const DeckMessage = UiSchema.TaggedEnum({
  Attached: {},
  ReadingChanged: { reading: Reading },
  Revealed: { card: Card },
  Aimed: {},
  WidthChanged: {},
  RevealMeasured: { size: BlockSize },
  DragEnded: {},
  Back: {},
  Forward: {},
  PressedCard: { event: Pointer },
  Dragged: { event: Pointer },
  Released: { event: Pointer },
  Cancelled: { event: Pointer, lost: Schema.Boolean },
  FocusReady: { serial: Schema.Number },
});
const Msg = DeckMessage;
const Again = Html.ref("Deck.again", "button");

// Only Commands own physical resources. They release them on interruption or
// disconnect. Model generations identify the move that may still hand over focus.
const motions = new WeakMap<HTMLElement, () => void>();
const drags = new WeakMap<HTMLElement, () => void>();
const returns = new WeakMap<HTMLElement, Animation>();
const aims = new WeakMap<HTMLElement, ReturnType<typeof retainUserIntent>>();
const awaitingRevealSize = new WeakSet<HTMLElement>();

// A deck hears a gesture in its own path. Route the document's observation once,
// so a key in one deck doesn't ask every other deck where it landed.
const aimListeners = new Map<EventTarget, () => void>();
let stopAims: (() => boolean) | undefined;
function listenForAim(host: HTMLElement, aimed: () => void) {
  stopAims ??= onUserInput((event) => {
    if (event.type === "pointerdown" || event.type === "keydown")
      for (const target of event.composedPath()) aimListeners.get(target)?.();
  });
  aimListeners.set(host, aimed);
  return () => {
    aimListeners.delete(host);
    if (!aimListeners.size) {
      stopAims?.();
      stopAims = undefined;
    }
  };
}

const RememberAim = Command.make(
  "RememberDeckAim",
  { args: { host: Card } },
  ({ host }) =>
    Effect.sync(() => {
      aims.set(host, retainUserIntent());
      return Component.noop;
    }),
);

function focused() {
  let at = document.activeElement;
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  return at;
}

function hold(host: HTMLElement) {
  const { promise, resolve } = Promise.withResolvers<void>();
  host.dispatchEvent(
    Object.assign(new Event(HOLD, { bubbles: true, composed: true }), {
      complete: promise,
    }),
  );
  return { promise, resolve };
}

function setFloor(host: HTMLElement, size: number) {
  const height = layoutPx(size);
  if (host.style.minBlockSize !== height) host.style.minBlockSize = height;
}

function holdHeight(host: HTMLElement, before: number) {
  const after = Math.max(before, parseFloat(getComputedStyle(host).height));
  setFloor(host, after);
  return after;
}

const ClearHeight = Command.make(
  "ClearDeckHeight",
  { args: { host: Card } },
  ({ host }) =>
    Effect.sync(() => {
      awaitingRevealSize.delete(host);
      host.style.removeProperty("min-block-size");
      return Component.noop;
    }),
);

const HoldRevealedHeight = Command.make(
  "HoldRevealedDeckHeight",
  { args: { host: Card, size: BlockSize } },
  ({ host, size }) =>
    Effect.sync(() => {
      if (awaitingRevealSize.delete(host)) {
        const height =
          getComputedStyle(host).boxSizing === "border-box"
            ? size.border
            : size.content;
        setFloor(host, Math.max(parseFloat(host.style.minBlockSize) || 0, height));
      }
      return Component.noop;
    }),
);

const ShowCards = Command.make(
  "ShowDeckCards",
  {
    args: {
      host: Card,
      next: Schema.NullOr(Card),
      route: Schema.Literals(["opening", "waiting", "revealed"]),
    },
  },
  ({ host, next, route }) =>
    Effect.sync(() => {
      const interrupted = motions.get(host);
      interrupted?.();
      drags.get(host)?.();
      returns.get(host)?.cancel();
      aims.delete(host);
      awaitingRevealSize.delete(host);
      // Leaf already switched a native reveal unless a move was taking the deck over.
      if (route !== "revealed" || interrupted) keepView(host, next, null, false);
      if (!host.classList.contains("lf-rendered")) host.classList.add("lf-rendered");
      // A native reveal lands on the new box. Take its floor from the next browser
      // measurement unless we just released a resize animation's held frame.
      if (interrupted) holdHeight(host, 0);
      else if (route === "revealed") awaitingRevealSize.add(host);
      layoutChanged(host);
      return Component.noop;
    }),
);

const fade = (from: number, to: number, length: number): Keyframe[] => [
  { opacity: from },
  { opacity: to, offset: FADE_MS / length },
  { opacity: to },
];

const MoveCards = Command.make(
  "MoveDeckCards",
  {
    stream: true,
    mode: "switch",
    args: {
      host: Card,
      previous: Schema.NullOr(Card),
      next: Schema.NullOr(Card),
      end: Schema.NullOr(Card),
      forward: Schema.NullOr(Card),
      recapBox: Schema.NullOr(
        Schema.Struct({ height: Schema.Number, above: Schema.Boolean }),
      ),
      side: Side,
      from: Schema.String,
      focus: Schema.NullOr(Schema.instanceOf(Element)),
      focusedByKey: Schema.Boolean,
      answered: Schema.Boolean,
      serial: Schema.Number,
    },
  },
  ({
    host,
    previous,
    next,
    end,
    forward,
    recapBox,
    side,
    from,
    focus: here,
    focusedByKey,
    answered,
    serial,
  }) => {
    const played: Animation[] = [];
    let leaving: HTMLElement | null = null;
    let stopped = false;
    let release: (() => void) | undefined;
    const putAway = () => {
      if (!leaving) return;
      keeps(leaving, "data-lf-deck-leaving", null);
      keeps(leaving, "inert", null);
      leaving.style.removeProperty("--lf-deck-leave-top");
      if (openingView(host, null) === next) keepView(host, next, null, false);
      leaving = null;
    };
    const cleanup = () => {
      if (stopped) return;
      stopped = true;
      putAway();
      for (const animation of played) animation.cancel();
      if (answered && next) keeps(next, "data-lf-deck-settling", null);
      keeps(host, "data-lf-deck-flying", null);
      motions.delete(host);
      release?.();
    };
    const play = (node: Element, frames: Keyframe[], time: number) => {
      const animation = motion(node, frames, time);
      if (animation) played.push(animation);
      return animation;
    };
    return Stream.callback<typeof Msg.Type>((queue) =>
      Effect.gen(function* () {
        motions.get(host)?.();
        awaitingRevealSize.delete(host);
        const before = recapBox?.height ?? parseFloat(getComputedStyle(host).height);
        const above = recapBox?.above ?? host.getBoundingClientRect().top < 0;
        const canMove = answered
          ? (aims.get(host) ?? (() => false))
          : retainUserIntent({ source: here });
        aims.delete(host);
        const hidden = [previous ?? end, next ? null : forward].filter(Boolean);
        const place = here && placeOf(here);
        const inside = hidden.some(
          (node) => (here !== document.body && under(here, node)) || under(place, node),
        );
        const keyed = inside && focusedByKey;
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

        // The motion takes the hold before letting a swipe's hold go.
        release = hold(host).resolve;
        motions.set(host, cleanup);
        drags.get(host)?.();
        returns.get(host)?.cancel();
        const back = side === "back";
        const departure =
          previous &&
          play(
            previous,
            back
              ? fade(1, 0, ARRIVE_MS)
              : [
                  { transform: from },
                  {
                    transform: `translateX(${side === "left" ? -40 : 40}%) rotate(${side === "left" ? -3 : 3}deg)`,
                  },
                ],
            back ? ARRIVE_MS : LEAVE_MS,
          );
        if (previous && departure) {
          leaving = previous;
          previous.style.setProperty("--lf-deck-leave-top", `${previous.offsetTop}px`);
          keeps(previous, "data-lf-deck-leaving", side);
          keeps(previous, "inert", "");
          if (!back) play(previous, fade(1, 0, LEAVE_MS), LEAVE_MS);
        }
        keepView(host, next, leaving, false);
        if (next && answered) keeps(next, "data-lf-deck-settling", "");

        // Commit the toolbar and recap before reading the destination's height.
        yield* Effect.promise(() => Promise.resolve());
        if (stopped || !host.isConnected) return;
        const arriving = next ?? end;
        if (arriving) {
          const edge = 1 - 12 / Math.max(host.offsetWidth, 12);
          play(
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
          if (back) play(arriving, fade(0, 1, ARRIVE_MS), ARRIVE_MS);
        }
        const after = holdHeight(host, before);
        if (played.length && after - before > 1)
          play(
            host,
            [
              { height: `${before}px`, minBlockSize: `${before}px` },
              { height: `${after}px`, minBlockSize: `${after}px` },
            ],
            ARRIVE_MS,
          );
        if (played.length) keeps(host, "data-lf-deck-flying", "");
        layoutChanged(host);
        if (above && canMove())
          scrollIntoView(host, { behavior: "smooth", block: "start" });
        const animations = Effect.promise(() =>
          Promise.allSettled(played.map((one) => one.finished)),
        );
        const exit = departure
          ? Effect.promise(() => Promise.allSettled([departure.finished])).pipe(
              Effect.tap(() => Effect.sync(putAway)),
            )
          : Effect.void;
        const settle = Effect.gen(function* () {
          // Focus can reach the new card even while the departing card is still inert.
          if (answered) {
            yield* Effect.sleep(SETTLE_MS);
            if (next && !stopped) keeps(next, "data-lf-deck-settling", null);
          }
          // Leaf's retained intent recognizes focus temporarily carried to the
          // deck when the old card disappears, and yields to newer user input.
          if (!stopped && host.isConnected && keyed && canMove())
            Queue.offerUnsafe(queue, Msg.FocusReady({ serial }));
        });
        yield* Effect.all([animations, exit, settle], {
          concurrency: "unbounded",
          discard: true,
        });
        if (!stopped && host.isConnected && next && !above && canMove())
          scrollIntoView(next, { behavior: "smooth", block: "nearest" });
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            cleanup();
            Queue.endUnsafe(queue);
          }),
        ),
      ),
    );
  },
);

const FocusCard = Command.make("FocusDeckCard", { args: { card: Card } }, ({ card }) =>
  Effect.sync(() => {
    focusDestination(card, "move");
    return Component.noop;
  }),
);

const DrawDrag = Command.make(
  "DrawDeckDrag",
  {
    args: {
      host: Card,
      card: Card,
      pointer: Schema.Number,
      shown: Schema.Number,
      starting: Schema.Boolean,
    },
  },
  ({ host, card, pointer, shown, starting }) => {
    const draw = () => {
      card.style.translate = `${shown}px`;
      card.style.rotate = `${shown / 30}deg`;
    };
    if (!starting)
      return Effect.sync(() => {
        draw();
        return Component.noop;
      });
    return Effect.acquireUseRelease(
      Effect.sync(() => {
        returns.get(host)?.cancel();
        card.setPointerCapture(pointer);
        const held = hold(host);
        const release = () => {
          if (drags.get(host) !== release) return;
          drags.delete(host);
          card.style.removeProperty("translate");
          card.style.removeProperty("rotate");
          held.resolve();
        };
        drags.set(host, release);
        draw();
        return { ...held, release };
      }),
      ({ promise }) => Effect.promise(() => promise).pipe(Effect.as(Component.noop)),
      ({ release }) => Effect.sync(release),
    );
  },
);

const ReturnDrag = Command.make(
  "ReturnDeckDrag",
  { args: { host: Card, card: Card, from: Schema.String } },
  ({ host, card, from }) =>
    Effect.sync(() => {
      drags.get(host)?.();
      const animation = motion(
        card,
        [{ transform: from }, { transform: "none" }],
        RETURN_MS,
      );
      if (animation) returns.set(host, animation);
      return Msg.DragEnded();
    }),
);

const WatchDeck = Mount.makeStream(
  "WatchDeck",
  { args: { host: Card, reading: Reading, exhibit: Schema.Boolean } },
  (_, { host, exhibit }, changes) =>
    Stream.callback<typeof Msg.Type>((queue) =>
      Effect.gen(function* () {
        const send = (message: typeof Msg.Type) => Queue.offerUnsafe(queue, message);
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const controller = new AbortController();
            const { signal } = controller;
            host.addEventListener(
              "beforematch",
              ({ target }) => {
                if (target instanceof HTMLElement && target.parentElement === host)
                  send(Msg.Revealed({ card: target }));
              },
              { signal },
            );
            if (!exhibit) {
              signal.addEventListener(
                "abort",
                listenForAim(host, () => send(Msg.Aimed())),
              );
              let width = 0;
              const sizes = sizeObserver(([entry]) => {
                const box = entry?.borderBoxSize[0];
                const content = entry?.contentBoxSize[0];
                if (!box || !content) return;
                if (box.inlineSize !== width) {
                  width = box.inlineSize;
                  if (host.style.minBlockSize) {
                    send(Msg.WidthChanged());
                    return;
                  }
                }
                if (awaitingRevealSize.has(host)) {
                  send(
                    Msg.RevealMeasured({
                      size: { content: content.blockSize, border: box.blockSize },
                    }),
                  );
                }
              });
              sizes.observe(host);
              signal.addEventListener("abort", () => sizes.disconnect());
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
            send(Msg.Attached());
            return controller;
          }),
          (controller) => Effect.sync(() => controller.abort()),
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
  opening: Schema.Number,
  saved: Schema.NullOr(Schema.String),
  reading: Reading,
  arrows: Schema.Tuple([Schema.String, Schema.String]),
  exhibit: Schema.Boolean,
});
const DeckModel = Schema.Struct({
  open: Schema.NullOr(Schema.Number),
  defaulted: Schema.Boolean,
  waited: Schema.Boolean,
  answers: Schema.String,
  drag: Schema.NullOr(Gesture),
  serial: Schema.Number,
});
type DeckUpdate = Component.Update<
  typeof DeckModel.Type,
  typeof Msg.Type,
  never,
  typeof DeckProps.Type
>;

const dragTransform = ({ shown }: typeof Gesture.Type) =>
  `translateX(${shown}px) rotate(${shown / 30}deg)`;
const firstWaiting = (reading: Reading) => {
  const first = reading?.cards.findIndex((card) => card.waiting) ?? -1;
  return first < 0 ? null : first;
};

function cardState(reading: Reading, open: number | null) {
  const card = open === null ? undefined : reading?.cards[open];
  return { waited: !!card?.waiting, answers: card ? answersOf(card.held) : "" };
}

function openCard($: DeckUpdate, open: number | null) {
  return $.evolve({
    ...cardState($.props.reading, open),
    open,
    defaulted: false,
    drag: null,
    serial: $.model.serial + 1,
  });
}

function showCard($: DeckUpdate, open: number, route: "waiting" | "revealed") {
  const { host, cards } = $.props;
  const next = cards[open];
  if (!next || open === $.model.open) return $;
  const shown = openCard($, open).run(ShowCards.make({ host, next, route }));
  return route === "waiting"
    ? shown.run(KeepInTab.make(window.lfViews.place(host, next)))
    : shown;
}

function requestMove(
  $: DeckUpdate,
  open: number | null,
  side: typeof Side.Type,
  answered = false,
) {
  if (open === $.model.open) return $;
  const { host, cards } = $.props;
  const { open: current, drag } = $.model;
  const previous = current === null ? null : (cards[current] ?? null);
  const next = open === null ? null : (cards[open] ?? null);
  // The retained recap and forward button can be named as nodes before the view
  // changes their visibility. The reveal and animation take their own arguments.
  const generated = (selector: string) =>
    host.querySelector<HTMLElement>(
      `:scope > [data-lf-gen] > .lf-deck-drawing ${selector}`,
    );
  const opened = openCard($, open);
  const focus = focused();
  // The model's next draw hides the generated recap. Authored cards stay in flow
  // until the Command measures and moves them.
  const recapBox = previous
    ? null
    : {
        height: parseFloat(getComputedStyle(host).height),
        above: host.getBoundingClientRect().top < 0,
      };
  const moving = opened.run(
    MoveCards.make({
      host,
      previous,
      next,
      side,
      answered,
      serial: opened.model.serial,
      end: generated(".lf-deck-end"),
      forward: next ? null : generated(".lf-deck-forward"),
      recapBox,
      from: drag?.moving ? dragTransform(drag) : "none",
      focus,
      focusedByKey: !!focus?.matches(":focus-visible"),
    }),
  );
  return next ? moving.run(KeepInTab.make(window.lfViews.place(host, next))) : moving;
}

function followReading($: DeckUpdate, reading: Reading) {
  const { open, drag, defaulted, waited, answers } = $.model;
  if (open === null || !reading || drag?.moving) return $;
  const current = reading.cards[open];
  if (!current) return $;
  const first = firstWaiting(reading);
  if (defaulted && first !== null && !current.waiting)
    return showCard($, first, "waiting");
  if (
    waited &&
    current.held.length &&
    current.held.every((item) => item.state === "done" && item.answered)
  )
    return requestMove(
      $,
      after(open, $.props.cards.length, reading, false),
      "right",
      true,
    );
  const latest = answersOf(current.held);
  const hasWaited = waited || !!current.waiting;
  if (!defaulted && hasWaited === waited && latest === answers) return $;
  const read = $.evolve({
    defaulted: false,
    waited: hasWaited,
    answers: latest,
  });
  // A margin control can answer part of the card without input inside the deck.
  return current.waiting && answers && answers !== latest
    ? read.run(RememberAim.make({ host: $.props.host }))
    : read;
}

function endDrag($: DeckUpdate) {
  const { drag, open } = $.model;
  const { host, cards } = $.props;
  const card = open === null ? null : cards[open];
  const ended = $.evolve({ drag: null });
  return drag?.moving && card
    ? ended.run(ReturnDrag.make({ host, card, from: dragTransform(drag) }))
    : ended;
}

export const Deck = Html.component({
  name: "Deck",
  props: DeckProps,
  model: DeckModel,
  message: Msg,
}).make({
  init: ({ props: { opening, cards, reading } }) => {
    const open =
      opening >= 0 ? opening : (firstWaiting(reading) ?? (cards.length ? 0 : null));
    return {
      ...cardState(reading, open),
      open,
      defaulted: opening < 0 && !reading,
      drag: null,
      serial: 0,
    };
  },
  update: {
    Attached: ($) => {
      const { host, cards, saved } = $.props;
      const next = $.model.open === null ? null : (cards[$.model.open] ?? null);
      const shown = $.run(ShowCards.make({ host, next, route: "opening" }));
      if (!next) return shown;
      const place = window.lfViews.place(host, next);
      return place.value === (saved ?? "") ? shown : shown.run(KeepInTab.make(place));
    },
    ReadingChanged: ($, { reading }) => followReading($, reading),
    Revealed: ($, { card }) => showCard($, $.props.cards.indexOf(card), "revealed"),
    Aimed: ($) => $.run(RememberAim.make({ host: $.props.host })),
    WidthChanged: ($) => $.run(ClearHeight.make({ host: $.props.host })),
    RevealMeasured: ($, { size }) =>
      $.run(HoldRevealedHeight.make({ host: $.props.host, size })),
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
    FocusReady: ($, { serial }) => {
      if ($.model.serial !== serial) return $;
      const { open } = $.model;
      if (open === null) return $.run(HtmlCommand.focus(Again, () => Component.noop));
      const waiting = $.props.reading?.cards[open]?.waiting;
      if (waiting) return $.run(OpenObligation.make({ id: waiting }));
      const card = $.props.cards[open];
      return card ? $.run(FocusCard.make({ card })) : $;
    },
    PressedCard: ($, { event }) => {
      const { open, drag } = $.model;
      const { host, cards } = $.props;
      const card = open === null ? null : cards[open];
      const { target } = event;
      if (
        drag?.moving ||
        !card ||
        event.pointerType !== "touch" ||
        !(target instanceof Element) ||
        !card.contains(target) ||
        target.closest("lf-deck") !== host ||
        target.closest(TOUCH_CONTROLS)
      )
        return $;
      return $.evolve({
        drag: {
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
      });
    },
    Dragged: ($, { event }) => {
      const { drag, open } = $.model;
      const { host, cards, reading } = $.props;
      const card = open === null ? null : cards[open];
      if (!card || open === null || drag?.id !== event.pointerId) return $;
      const dx = event.clientX - drag.x;
      if (!drag.moving) {
        // Vertical moves remain native page scrolls.
        if (Math.abs(event.clientY - drag.y) > Math.abs(dx))
          return $.evolve({ drag: null });
        if (Math.abs(dx) < 8) return $;
      }
      const stays = drag.moving ? drag.stays : !!reading?.cards[open]?.waiting;
      const shown = dx > 0 && stays ? 24 * Math.log1p(dx / 24) : dx;
      return $.evolve({
        drag: {
          ...drag,
          dx,
          stays,
          moving: true,
          shown,
          t: event.timeStamp,
          vx: (dx - drag.dx) / Math.max(1, event.timeStamp - drag.t),
        },
      }).run(
        DrawDrag.make({ host, card, pointer: drag.id, shown, starting: !drag.moving }),
      );
    },
    Released: ($, { event }) => {
      const { drag, open } = $.model;
      if (drag?.id !== event.pointerId || open === null) return $;
      if (!drag.moving) return endDrag($);
      const reach = Math.abs(drag.dx);
      const speed = event.timeStamp - drag.t > REST_MS ? 0 : drag.vx;
      const sent =
        reach >= SWIPE ||
        (reach >= SWIPE / 4 &&
          Math.sign(speed) === Math.sign(drag.dx) &&
          Math.abs(speed) > FLICK);
      const { reading, cards } = $.props;
      if (sent && (drag.dx < 0 || !reading?.cards[open]?.waiting)) {
        const destination = after(open, cards.length, reading, true);
        if (destination !== open)
          return requestMove($, destination, drag.dx < 0 ? "left" : "right");
      }
      return endDrag($);
    },
    Cancelled: ($, { event, lost }) => {
      const { drag, open } = $.model;
      if (
        drag?.id !== event.pointerId ||
        (lost && open !== null && $.props.cards[open]?.hasPointerCapture(drag.id))
      )
        return $;
      return endDrag($);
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
      opening: opening instanceof HTMLElement ? cards.indexOf(opening) : -1,
      saved: tabStore.get(window.lfViews.place(host).key),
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
