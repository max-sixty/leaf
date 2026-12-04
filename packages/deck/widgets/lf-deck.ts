/* A pile of authored cards, each answered with the controls it already holds.
 *
 * The page's obligations decide what still waits. A gesture that answers the open
 * card moves the deck in the same task, including when a draft saves as the gesture
 * leaves it. An answer from another tab moves it too. A comment that leaves the
 * question with the agent, or a question ended without an answer, leaves the card
 * open. Back and Forward step through the cards in authored order (and Forward from
 * the last card opens the recap); the index pips jump directly to any card or the
 * recap, while answering a card or walking On Me (`m`) moves to the next waiting
 * card. At the end, the recap links to each question's answer target, even when the
 * card itself has no id.
 *
 * Leaf owns which authored member is visible and remembers it for the tab. Its
 * beforematch reveals the member for a fragment, the On Me walk, browser Find and
 * Undo. A tab with no kept member starts at the first waiting card once the reading
 * arrives. The model owns the pass and the current gesture. The toolbar and recap
 * share one light-DOM view. The props and Model name each card by its place among the
 * deck's members, where each Command and Mount finds it from a node the view drew
 * (`deckOf`). A native reveal already shows the authored card. A
 * move measures the outgoing view, switches the card, and animates the new view.
 *
 * Motion holds the tallest height shown so Back at the page's end doesn't pull the
 * bar out from under the pointer. When the user answers, the outgoing card shows the
 * pick and drifts away immediately as the destination slides in from the edge its arrow
 * points to, so the selection and card transition run concurrently and an answer and a
 * forward step bring a card in the same way. A step lands directly on the card's
 * first question that waits on the user, or else on its first question, answered or
 * not, so a number answers or revises it at once without flickering focus onto the
 * outer deck. A card with no question takes focus itself. Outgoing cards take no
 * focus. An answer briefly shields the next card from a second pointer click. Steps
 * repeated during an arrival land in one frame. Delayed scroll and focus follow the
 * gesture only while it is current. Touch drags keep revisions and Undo from
 * replacing a held card. Mouse and pen drags remain text selection. Before upgrade
 * and on paper the authored content stands in the page.
 */
import {
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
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
  defineWidget,
  Contribute,
  widgetProps,
  Navigate,
  viewsOf,
} from "/runtime/effect-widget.js";
import { noop } from "/runtime/lib/effect-helpers.js";
import {
  agentName,
  answerWords,
  focusDestination,
  motion,
  nameOf,
  onUserInput,
  placeOf,
  readObligations,
  retainUserIntent,
  scrollIntoView,
  readAtom,
} from "/runtime/widget-api.js";
import {
  actionPress,
  offerAttributes,
  pressAttributes,
} from "/runtime/lib/controls.js";
import { rowArrows } from "/runtime/lib/keys.js";
import { hold, layoutChanged } from "/runtime/lib/widget-events.js";
import { under } from "/runtime/lib/shadow-tree.js";
import { atLayoutPrecision, keeps } from "/runtime/lib/keeps.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { motionTime } from "/runtime/lib/motion-timing.js";
import { tally, tallyWords } from "/runtime/lib/obligation-tally.js";
import { counted } from "/runtime/lib/words.js";

const SWIPE = 80;
const FLICK = 0.11;
const REST_MS = 100;
const ARRIVE_MS = 280;
const RETURN_MS = 220;
const SETTLE_MS = 250;
const FLOOR = "data-lf-deck-floor";
const TOUCH_CONTROLS =
  "button, a, input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=button], [role=radio], [role=checkbox], [data-lf-offer]";

type Held = ReturnType<typeof readObligations>["all"];
type ObligationsById = ReadonlyMap<string, Held[number]>;
const Held = Schema.declare<Held>(Array.isArray);
const ObligationsById = Schema.declare<ObligationsById>(
  (value): value is ObligationsById => value instanceof Map,
);
const RecapEntry = Schema.Struct({
  name: Schema.String,
  href: Schema.NullOr(Schema.String),
  words: Schema.String,
  voice: Schema.optional(Schema.Literal("leaf")),
});
const CardReading = Schema.Struct({
  held: Held,
  waiting: Schema.optional(Schema.String),
  waitingIds: Schema.optional(Schema.Array(Schema.String)),
  recap: Schema.optional(Schema.NullOr(RecapEntry)),
  mark: Schema.String,
});
const Reading = Schema.NullOr(
  Schema.Struct({
    cards: Schema.Array(CardReading),
    byId: Schema.optional(ObligationsById),
    count: Schema.String,
  }),
);
type CardReading = typeof CardReading.Type;
type Reading = typeof Reading.Type;

function readCard(get: typeof readAtom, card: HTMLElement, agent: string): CardReading {
  const { all, user } = readObligations(get, card);
  const { open, total } = tally(all, user);
  const waitingIds = user.map((item) => item.id);
  const waiting = waitingIds[0];
  const first = all[0];
  const recap = first
    ? {
        name: nameOf(get, first),
        href: first.prompt.target ? `#${first.prompt.target}` : null,
      }
    : user[0]
      ? {
          name: nameOf(get, card) || nameOf(get, user[0]),
          href: card.id ? `#${card.id}` : null,
        }
      : null;
  return {
    held: all,
    waiting,
    waitingIds,
    recap: recap && { ...recap, ...recapWords(get, all, waiting, agent) },
    mark: waiting ? "waiting" : !total ? "" : open ? "agent" : "done",
  };
}

// What the end frame says of a card: what still waits, or the answers given, worded
// here in `inputs` from the reading that holds them (`answerWords`).
function recapWords(
  get: typeof readAtom,
  held: Held,
  waiting: string | undefined,
  agent: string,
) {
  if (waiting) return { words: "Still waiting", voice: "leaf" } as const;
  if (held.some((item) => item.state !== "done"))
    return { words: `Waiting on ${agent}`, voice: "leaf" } as const;
  const words = held
    .map((item) => answerWords(get, item))
    .filter(Boolean)
    .join("; ");
  return words ? { words } : ({ words: "Answered", voice: "leaf" } as const);
}

const answersOf = (held: Held) =>
  JSON.stringify(held.map((item) => item.answer?.value ?? null));
const waitingIdsOf = (card: CardReading | undefined): readonly string[] =>
  card ? (card.waitingIds ?? (card.waiting ? [card.waiting] : [])) : [];
const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, index) => id === b[index]);
function isAnswered(id: string, card: CardReading, reading: NonNullable<Reading>) {
  if (reading.byId) {
    const record = reading.byId.get(id);
    return Boolean(record && record.state === "done" && record.answered);
  }
  return (
    card.held.length > 0 &&
    card.held.every((item) => item.state === "done" && item.answered)
  );
}
function isStillOpen(id: string, card: CardReading, reading: NonNullable<Reading>) {
  if (reading.byId) {
    const record = reading.byId.get(id);
    return Boolean(record && record.state !== "done" && record.next_actor !== null);
  }
  return card.held.some((item) => item.state !== "done");
}
function nextWaited(
  waitedIds: readonly string[],
  card: CardReading,
  reading: NonNullable<Reading>,
): readonly string[] {
  const current = waitingIdsOf(card);
  // Keep every item currently waiting on the user plus any previously tracked item that
  // is still open (e.g., handed to the agent while another item on the card still waits),
  // dropping anything already done or cleared without a next actor.
  const kept = waitedIds.filter(
    (id) => !current.includes(id) && isStillOpen(id, card, reading),
  );
  const combined = kept.length ? [...kept, ...current] : current;
  return sameIds(waitedIds, combined) ? waitedIds : combined;
}
function cardSettled(
  waitedIds: readonly string[],
  card: CardReading,
  reading: NonNullable<Reading>,
) {
  if (!waitedIds.length || card.waiting) return false;
  if (card.held.some((item) => item.state !== "done")) return false;
  return waitedIds.every((id) => isAnswered(id, card, reading));
}

function nextWaiting(open: number, length: number, reading: Reading) {
  const readings = reading?.cards;
  if (!readings) return open + 1 < length ? open + 1 : null;
  const next = readings.findIndex((card, index) => index > open && card.waiting);
  return next < 0 ? null : next;
}
const nextStep = (open: number, length: number) =>
  open + 1 < length ? open + 1 : null;

const MoveReason = Schema.Literals(["step", "back", "answer"]);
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
const Index = Schema.NullOr(Schema.Number);
const Move = Schema.Struct({
  id: Schema.Number,
  next: Index,
  previous: Index,
  reason: MoveReason,
  drag: Schema.NullOr(Schema.String),
  aimed: Schema.NullOr(Schema.Boolean),
});
const PointerPosition = {
  id: Schema.Number,
  x: Schema.Number,
  y: Schema.Number,
  t: Schema.Number,
};
export const DeckMessage = UiSchema.TaggedEnum({
  ReadingChanged: {},
  Revealed: { card: Schema.Number },
  Aimed: {},
  CheckedAim: { id: Schema.Number, aimed: Schema.Boolean },
  Back: {},
  Forward: {},
  Review: {},
  Jump: { card: Index },
  PressedCard: { ...PointerPosition, card: Schema.Number },
  Dragged: PointerPosition,
  Released: { id: Schema.Number, t: Schema.Number },
  Cancelled: { id: Schema.Number },
  SwitchedCard: { id: Schema.Number },
  FinishedMotion: { id: Schema.Number },
  FinishedReturn: { id: Schema.Number },
  FocusReady: { id: Schema.Number },
});
const Msg = DeckMessage;
const Again = Html.ref("Deck.again", "button");
const Drawing = Html.ref("Deck.drawing", "div");
const Forward = Html.ref("Deck.forward", "button");

// The deck whose view drew `node`, and its cards, the members Leaf shows one of.
function deckOf(node: Element) {
  const host = node.closest<HTMLElement>("lf-deck")!;
  return { host, cards: viewsOf(host).members as readonly HTMLElement[] };
}
// The deck whose view a Command's update drew, found from the view's own node once
// that draw has committed.
const findDeck = Effect.gen(function* () {
  const refs = yield* Renderer.Refs;
  const drawing = Option.getOrNull(yield* refs.lookup(Drawing));
  return drawing && deckOf(drawing);
});
const cardAt = (cards: readonly HTMLElement[], index: number | null) =>
  index === null ? null : (cards[index] ?? null);

function focused() {
  let at = document.activeElement;
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  return at;
}

function holdHeight(host: HTMLElement, before: number) {
  const after = Math.max(before, parseFloat(getComputedStyle(host).height));
  // The floor holds the size the deck already draws. A late style mutation
  // here asks Leaf to place every margin row again after a native reveal.
  keeps(host, FLOOR, String(atLayoutPrecision(after)));
  return after;
}

// Shows the card at `next`, once the draw its update caused has committed, so each
// measure follows that draw.
const ShowCards = Command.make(
  "ShowDeckCards",
  {
    args: {
      next: Index,
      route: Schema.Literals(["opening", "waiting", "revealed"]),
    },
  },
  ({ next: index, route }) =>
    Effect.gen(function* () {
      const deck = yield* findDeck;
      if (!deck) return Component.noop;
      const { host } = deck;
      const next = cardAt(deck.cards, index);
      if (route === "opening") {
        viewsOf(host).show(next);
        if (!host.classList.contains("lf-rendered")) host.classList.add("lf-rendered");
      } else if (route === "revealed") {
        // The native reveal already switched the card and Leaf places its pins.
        // Measure after the draw hides the recap and releases any resize.
        holdHeight(host, 0);
      } else {
        viewsOf(host).show(next);
        holdHeight(host, 0);
        layoutChanged(host);
      }
      return Component.noop;
    }),
);

// Kept outside `Motion`, which unmounts whenever a move settles. Answers
// and touch throws still animate within `ARRIVE_MS`, since each
// completes a distinct card rather than stepping through a run.
const lastStep = new WeakMap<HTMLElement, number>();

const Motion = Mount.makeStream(
  "DeckMotion",
  { args: { move: Move, switched: Schema.Boolean } },
  (end: HTMLDivElement, _, changes) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        const forward = Option.getOrUndefined(yield* refs.lookup(Forward));
        return changes.pipe(
          Stream.changesWith((a, b) => a.move.id === b.move.id),
          Stream.switchMap(({ move }) =>
            Stream.callback<typeof Msg.Type>((queue) =>
              Effect.gen(function* () {
                const { host, cards } = deckOf(end);
                const previous = cardAt(cards, move.previous);
                const next = cardAt(cards, move.next);
                const answered = move.reason === "answer";
                const here = focused();
                const place = here && placeOf(readAtom, here);
                const hidden = [previous ?? end, next ? undefined : forward];
                const inside = hidden.some(
                  (node) =>
                    (here !== document.body && under(here, node)) || under(place, node),
                );
                const canMove = retainUserIntent({
                  source: here,
                  available: () => move.aimed === true,
                });
                const before = parseFloat(getComputedStyle(host).height);
                const above = host.getBoundingClientRect().top < 0;
                const selection = getSelection();
                if (
                  selection?.rangeCount &&
                  hidden.some((node) => under(selection.anchorNode, node))
                )
                  selection.removeAllRanges();
                if (inside && (!under(here, host) || !canMove())) {
                  if (here instanceof HTMLElement || here instanceof SVGElement)
                    here.blur();
                }

                const played: Animation[] = [];
                let leaving: HTMLElement | null = null;
                let finishExit: (() => void) | null = null;
                const now = performance.now();
                const rapid =
                  !answered &&
                  move.drag === null &&
                  now - (lastStep.get(host) ?? -Infinity) < ARRIVE_MS;
                lastStep.set(host, now);
                const fadeMs = motionTime("--lf-motion-fold", host);
                const play = (
                  node: HTMLElement,
                  frames: Keyframe[],
                  duration: number,
                ) => {
                  if (rapid) return null;
                  const animation = motion(node, frames, duration);
                  if (animation) played.push(animation);
                  return animation;
                };
                const putAway = () => {
                  if (!leaving) return;
                  keeps(leaving, "data-lf-deck-leaving", null);
                  keeps(leaving, "inert", null);
                  leaving.style.removeProperty("--lf-deck-leave-top");
                  finishExit?.();
                  finishExit = null;
                  leaving = null;
                };
                const release = hold(host);
                yield* Effect.addFinalizer(() =>
                  Effect.sync(() => {
                    putAway();
                    for (const animation of played) animation.cancel();
                    if (next && answered) keeps(next, "data-lf-deck-settling", null);
                    keeps(host, "data-lf-deck-flying", null);
                    release();
                  }),
                );
                const outgoing = previous ?? end;
                const departure = play(
                  outgoing,
                  [{ opacity: 1 }, { opacity: 0 }],
                  fadeMs,
                );
                if (previous && departure) {
                  leaving = previous;
                  // Hold the deck's current height before taking the outgoing card out
                  // of flow so the document never shrinks transiently and clamps scrollY.
                  keeps(host, FLOOR, String(atLayoutPrecision(before)));
                  previous.style.setProperty(
                    "--lf-deck-leave-top",
                    `${previous.offsetTop}px`,
                  );
                  keeps(previous, "data-lf-deck-leaving", "");
                  keeps(previous, "inert", "");
                }
                finishExit = viewsOf(host).show(next, leaving);
                if (next && answered) keeps(next, "data-lf-deck-settling", "");
                Queue.offerUnsafe(queue, Msg.SwitchedCard({ id: move.id }));
                // The next draw shows the destination and releases the drag's hold.
                yield* Stream.runHead(
                  changes.pipe(
                    Stream.filter(
                      ({ switched, move: current }) =>
                        switched && current.id === move.id,
                    ),
                  ),
                );
                const arriving = next ?? end;
                const [backKey, forwardKey] = rowArrows(host);
                const edge = move.reason === "back" ? backKey : forwardKey;
                const sign = edge === "ArrowLeft" ? -1 : 1;
                play(
                  outgoing,
                  [
                    { transform: move.drag ?? "none" },
                    {
                      transform: move.drag
                        ? `translateX(${-sign * 32}%) rotate(${-sign * 3}deg)`
                        : `translateX(${-sign * 14}%) rotate(${-sign * 1.5}deg)`,
                    },
                  ],
                  ARRIVE_MS,
                );
                play(
                  arriving,
                  [
                    { transform: `translateX(${sign * 24}%) rotate(${sign * 2}deg)` },
                    { transform: "none" },
                  ],
                  ARRIVE_MS,
                );
                play(arriving, [{ opacity: 0 }, { opacity: 1 }], fadeMs);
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
                // Hand focus directly to the destination (next question, card, or
                // recap button) once drawn so keyboard answers work immediately without
                // flickering onto the outer deck.
                if (inside && under(here, host) && canMove())
                  Queue.offerUnsafe(queue, Msg.FocusReady({ id: move.id }));
                layoutChanged(host);
                if (above && canMove())
                  scrollIntoView(host, {
                    behavior: rapid ? "instant" : "smooth",
                    block: "start",
                  });
                yield* Effect.all(
                  [
                    Effect.promise(() =>
                      Promise.allSettled(played.map((one) => one.finished)),
                    ).pipe(
                      Effect.tap(() =>
                        Effect.sync(() => {
                          if (played.length) layoutChanged(host);
                        }),
                      ),
                    ),
                    departure
                      ? Effect.promise(() =>
                          Promise.allSettled([departure.finished]),
                        ).pipe(Effect.tap(() => Effect.sync(putAway)))
                      : Effect.void,
                    answered && next
                      ? Effect.sleep(SETTLE_MS).pipe(
                          Effect.tap(() =>
                            Effect.sync(() =>
                              keeps(next, "data-lf-deck-settling", null),
                            ),
                          ),
                        )
                      : Effect.void,
                  ],
                  { concurrency: "unbounded", discard: true },
                );
                Queue.offerUnsafe(queue, Msg.FinishedMotion({ id: move.id }));
              }),
            ),
          ),
        );
      }),
    ),
);

const FocusCard = Command.make(
  "FocusDeckCard",
  { args: { card: Schema.Number } },
  ({ card: index }) =>
    Effect.gen(function* () {
      const deck = yield* findDeck;
      const card = deck && cardAt(deck.cards, index);
      if (card) focusDestination(card, "move");
      return Component.noop;
    }),
);

const Drag = Mount.make(
  "DeckDrag",
  { args: { card: Schema.Number, id: Schema.Number, shown: Schema.Number } },
  (pips: HTMLElement, { card: index, id }, changes) =>
    Effect.gen(function* () {
      const { host, cards } = deckOf(pips);
      const card = cardAt(cards, index);
      if (!card?.isConnected) return Component.noop;
      card.setPointerCapture(id);
      const release = hold(host);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          card.style.removeProperty("translate");
          card.style.removeProperty("rotate");
          release();
        }),
      );
      yield* Stream.runForEach(changes, ({ shown }) =>
        Effect.sync(() => {
          card.style.translate = `${shown}px`;
          card.style.rotate = `${shown / 30}deg`;
        }),
      );
      return Component.noop;
    }),
);

const Return = Mount.make(
  "DeckReturn",
  { args: { card: Schema.Number, from: Schema.String, id: Schema.Number } },
  (count: HTMLElement, { card: index, from, id }) =>
    Effect.gen(function* () {
      const card = cardAt(deckOf(count).cards, index);
      const animation =
        card && motion(card, [{ transform: from }, { transform: "none" }], RETURN_MS);
      if (animation) {
        yield* Effect.addFinalizer(() => Effect.sync(() => animation.cancel()));
        yield* Effect.promise(() => Promise.allSettled([animation.finished]));
      }
      return Msg.FinishedReturn({ id });
    }),
);

const pointerPosition = (event: PointerEvent) => ({
  id: event.pointerId,
  x: event.clientX,
  y: event.clientY,
  t: event.timeStamp,
});

const WatchDeck = Mount.makeStream(
  "WatchDeck",
  {
    args: {
      exhibit: Schema.Boolean,
      cards: Schema.Number,
      aim: Schema.Number,
      pending: Index,
      behind: Schema.Number,
    },
  },
  (bar: HTMLElement, { exhibit }, changes) =>
    Stream.callback<typeof Msg.Type>((queue) =>
      Effect.gen(function* () {
        const { host } = deckOf(bar);
        const send = (message: typeof Msg.Type) => Queue.offerUnsafe(queue, message);
        const views = viewsOf(host);
        const focus = yield* Queue.sliding<boolean>(1);
        const lentCards = new Set<HTMLElement>();
        const markCardStops = () => {
          if (exhibit) return;
          for (const member of views.members) {
            if (member instanceof HTMLElement && !member.hasAttribute("tabindex")) {
              member.tabIndex = -1;
              lentCards.add(member);
            }
          }
        };
        yield* Stream.runForEach(views.reveals, (target) =>
          Effect.sync(() => {
            const card = views.members.indexOf(target);
            if (card >= 0) send(Msg.Revealed({ card }));
          }),
        ).pipe(Effect.forkScoped);
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const controller = new AbortController();
            const { signal } = controller;
            if (exhibit) return controller;
            // A press on card text focuses the card (not the outer deck), so arrows,
            // obligation digits and comments act on the open card without adding a Tab stop.
            markCardStops();
            // Mark the sticky bar with `data-lf-stuck` while scrolled past the deck's
            // top so CSS draws a bottom hairline only when card content slides beneath it.
            // Re-evaluate root and sticky inset on resize so workspace breakpoint changes
            // and late-measured sticky headers stay in sync.
            const sentinel = bar.previousElementSibling;
            if (
              sentinel instanceof HTMLElement &&
              sentinel.classList.contains("lf-deck-sentinel") &&
              typeof IntersectionObserver === "function"
            ) {
              const scrollerOf = (start: Element): Element | null => {
                for (let at: Element | null = start; at; at = at.parentElement) {
                  if (at === document.scrollingElement) return null;
                  if (/^(auto|scroll)$/.test(getComputedStyle(at).overflowY)) return at;
                }
                return null;
              };
              let stuck: IntersectionObserver | null = null;
              let lastRoot: Element | null | undefined;
              let lastInset = -1;
              const syncStuck = () => {
                const root = scrollerOf(host);
                const inset = Math.ceil(parseFloat(getComputedStyle(bar).top) || 0);
                if (stuck && root === lastRoot && inset === lastInset) return;
                stuck?.disconnect();
                lastRoot = root;
                lastInset = inset;
                stuck = new IntersectionObserver(
                  ([entry]) => {
                    if (!entry) return;
                    const above =
                      !entry.isIntersecting &&
                      entry.boundingClientRect.top <= (entry.rootBounds?.top ?? 0) + 1;
                    keeps(bar, "data-lf-stuck", above ? "" : null);
                  },
                  { root, rootMargin: `${-inset}px 0px 0px 0px`, threshold: 0 },
                );
                stuck.observe(sentinel);
              };
              syncStuck();
              const stuckSizes = sizeObserver(syncStuck);
              stuckSizes.observe(host);
              stuckSizes.observe(document.documentElement);
              window.addEventListener("resize", syncStuck, { signal });
              signal.addEventListener("abort", () => {
                stuckSizes.disconnect();
                stuck?.disconnect();
                keeps(bar, "data-lf-stuck", null);
              });
            }
            signal.addEventListener("abort", () => {
              for (const card of lentCards)
                if (card.getAttribute("tabindex") === "-1")
                  card.removeAttribute("tabindex");
              lentCards.clear();
            });
            const focusMarked = () =>
              Queue.offerUnsafe(focus, host.hasAttribute("data-lf-focus-within"));
            const focusMarks = new MutationObserver(focusMarked);
            focusMarks.observe(host, { attributeFilter: ["data-lf-focus-within"] });
            signal.addEventListener("abort", () => focusMarks.disconnect());
            focusMarked();
            let width: number | undefined;
            const sizes = sizeObserver(([entry]) => {
              const inline = entry?.borderBoxSize[0]?.inlineSize;
              if (inline === undefined || inline === width) return;
              if (width !== undefined) keeps(host, FLOOR, null);
              width = inline;
            });
            sizes.observe(host);
            signal.addEventListener("abort", () => sizes.disconnect());
            host.addEventListener(
              "pointerdown",
              (event) => {
                send(Msg.Aimed());
                const { target } = event;
                if (
                  event.pointerType !== "touch" ||
                  !(target instanceof Element) ||
                  target.closest("lf-deck") !== host ||
                  target.closest(TOUCH_CONTROLS)
                )
                  return;
                const card = views.members.findIndex((one) => one.contains(target));
                if (card >= 0)
                  send(Msg.PressedCard({ ...pointerPosition(event), card }));
              },
              { signal, capture: true },
            );
            host.addEventListener(
              "pointermove",
              (event) => {
                if (event.pointerType === "touch")
                  send(Msg.Dragged(pointerPosition(event)));
              },
              { signal },
            );
            host.addEventListener(
              "pointerup",
              (event) => {
                if (event.pointerType === "touch")
                  send(Msg.Released({ id: event.pointerId, t: event.timeStamp }));
              },
              { signal },
            );
            const cancel = (event: PointerEvent) => {
              if (event.pointerType === "touch")
                send(Msg.Cancelled({ id: event.pointerId }));
            };
            host.addEventListener("pointercancel", cancel, { signal });
            host.addEventListener(
              "lostpointercapture",
              (event) => {
                if (
                  !views.members.some((card) => card.hasPointerCapture(event.pointerId))
                )
                  cancel(event);
              },
              { signal },
            );
            return controller;
          }),
          (controller) => Effect.sync(() => controller.abort()),
        );
        // A key can only aim at a deck on the focused node's path.
        yield* Stream.fromQueue(focus).pipe(
          Stream.changes,
          Stream.switchMap((within) =>
            within
              ? Stream.callback<never>(() =>
                  Effect.acquireRelease(
                    Effect.sync(() =>
                      onUserInput((event) => {
                        if (
                          event.type === "keydown" &&
                          event.composedPath().includes(host)
                        )
                          send(Msg.Aimed());
                      }),
                    ),
                    (stop) => Effect.sync(stop),
                  ),
                )
              : Stream.empty,
          ),
          Stream.runDrain,
          Effect.forkScoped,
        );
        let intent: ReturnType<typeof retainUserIntent> | undefined;
        yield* changes.pipe(
          Stream.zipWithPrevious,
          Stream.runForEach(([previous, { cards, aim, pending, behind }]) =>
            Effect.sync(() => {
              const before = Option.getOrUndefined(previous);
              if (before?.cards !== cards) markCardStops();
              if (before?.behind !== behind)
                keeps(host, "data-lf-deck-behind", String(behind));
              if (before?.aim !== aim)
                intent = aim ? retainUserIntent({ source: host }) : undefined;
              // Admit an answer's delayed scroll or focus only if the input
              // that aimed at the card still holds Leaf's intent.
              if (pending !== null && before?.pending !== pending)
                send(Msg.CheckedAim({ id: pending, aimed: intent?.() ?? false }));
            }),
          ),
          Effect.forkScoped,
        );
      }),
    ),
);

const DeckProps = Schema.Struct({
  ...widgetProps,
  // How many cards the deck holds, each named by its place among them.
  cards: Schema.Number,
  opening: Schema.Number,
  reading: Reading,
  arrows: Schema.Tuple([Schema.String, Schema.String]),
  exhibit: Schema.Boolean,
});
const DeckModel = Schema.Struct({
  open: Index,
  defaulted: Schema.Boolean,
  waitedIds: Schema.Array(Schema.String),
  answers: Schema.String,
  aim: Schema.Number,
  drag: Schema.NullOr(Gesture),
  move: Schema.NullOr(Move),
  returning: Schema.NullOr(
    Schema.Struct({ id: Schema.Number, card: Schema.Number, from: Schema.String }),
  ),
  serial: Schema.Number,
});
type Props = typeof DeckProps.Type;
type DeckUpdate = Component.Update<
  typeof DeckModel.Type,
  typeof Msg.Type,
  never,
  Props
>;
type DeckStep = Component.Step<typeof DeckModel.Type, typeof Msg.Type, never>;

const dragTransform = ({ shown }: typeof Gesture.Type) =>
  `translateX(${shown}px) rotate(${shown / 30}deg)`;
const firstWaiting = (reading: Reading) => {
  const first = reading?.cards.findIndex((card) => card.waiting) ?? -1;
  return first < 0 ? null : first;
};

function cardState(reading: Reading, open: number | null) {
  const card = open === null ? undefined : reading?.cards[open];
  return {
    waitedIds: [...waitingIdsOf(card)],
    answers: card ? answersOf(card.held) : "",
  };
}

function openCard($: DeckStep, open: number | null, reading: Reading) {
  return $.evolve({
    ...cardState(reading, open),
    open,
    defaulted: false,
    aim: 0,
    drag: null,
    returning: null,
  });
}

function showCard(
  $: DeckStep,
  open: number,
  route: "waiting" | "revealed",
  { cards, reading }: Props,
) {
  if (open < 0 || open >= cards || open === $.model.open) return $;
  return openCard($, open, reading)
    .evolve({ move: null })
    .run(ShowCards.make({ next: open, route }));
}

function requestMove(
  $: DeckStep,
  open: number | null,
  reason: typeof MoveReason.Type = "step",
) {
  const { drag, serial, aim } = $.model;
  if (open === $.model.open) return $;
  return $.evolve({
    move: {
      id: serial + 1,
      next: open,
      previous: $.model.open,
      reason,
      aimed: reason === "answer" ? (aim ? null : false) : true,
      drag: drag?.moving ? dragTransform(drag) : null,
    },
    returning: null,
    serial: serial + 1,
  });
}

function followReading($: DeckStep, props: Props) {
  const { open, drag, defaulted, waitedIds, answers, move } = $.model;
  const { reading, cards } = props;
  if (open === null || !reading || drag?.moving || (move && move.next !== open))
    return $;
  const current = reading.cards[open];
  if (!current) return $;
  if (defaulted && !current.waiting) {
    const first = firstWaiting(reading);
    if (first !== null) return showCard($, first, "waiting", props);
  }
  const nextIds = nextWaited(waitedIds, current, reading);
  if (cardSettled(waitedIds, current, reading))
    return requestMove($, nextWaiting(open, cards, reading), "answer");
  const latest = answersOf(current.held);
  const waitingChanged = nextIds !== waitedIds;
  if (!defaulted && !waitingChanged && latest === answers) return $;
  return $.evolve({
    defaulted: false,
    waitedIds: [...nextIds],
    answers: latest,
    // A margin control can answer part of the card from outside the deck.
    aim: $.model.aim + Number(!!current.waiting && !!answers && answers !== latest),
  });
}

function endDrag($: DeckUpdate) {
  const { drag, open, serial } = $.model;
  const ended = $.evolve({ drag: null });
  return drag?.moving && open !== null
    ? followReading(
        ended.evolve({
          returning: { id: serial + 1, card: open, from: dragTransform(drag) },
          serial: serial + 1,
        }),
        $.props,
      )
    : ended;
}

export const Deck = Html.component({
  name: "Deck",
  props: DeckProps,
  model: DeckModel,
  message: Msg,
}).make({
  init: ($) => {
    const { opening, cards, reading } = $.props;
    const open = opening >= 0 ? opening : (firstWaiting(reading) ?? (cards ? 0 : null));
    return $.set({
      ...cardState(reading, open),
      open,
      defaulted: opening < 0 && !reading,
      aim: 0,
      drag: null,
      move: null,
      returning: null,
      serial: 0,
    }).run(ShowCards.make({ next: open, route: "opening" }));
  },
  subscriptions: ({
    props: { reading, cards },
    model: { open, defaulted, waitedIds, answers, drag, move },
  }) => {
    if (open === null || !reading || drag?.moving || (move && move.next !== open))
      return [];
    const card = reading.cards[open];
    if (!card) return [];
    const nextIds = nextWaited(waitedIds, card, reading);
    const waiting = !!card.waiting;
    const latest = answersOf(card.held);
    const settled = cardSettled(waitedIds, card, reading);
    const waitingChanged = nextIds !== waitedIds;
    if (!(defaulted || waitingChanged || latest !== answers || settled)) return [];
    const next =
      defaulted && !waiting
        ? firstWaiting(reading)
        : settled
          ? nextWaiting(open, cards, reading)
          : null;
    return [
      Subscription.make(
        "DeckReading",
        [
          open,
          defaulted,
          waitedIds.join(","),
          nextIds.join(","),
          answers,
          latest,
          settled,
          next,
        ],
        () => Stream.make(Msg.ReadingChanged()),
      ),
    ];
  },
  update: {
    ReadingChanged: ($) => followReading($, $.props),
    Revealed: ($, { card }) => showCard($, card, "revealed", $.props),
    Aimed: ($) => $.evolve({ aim: $.model.aim + 1 }),
    CheckedAim: ($, { id, aimed }) => {
      const move = $.model.move;
      return move?.id === id && move.aimed === null
        ? $.evolve({ move: { ...move, aimed } })
        : $;
    },
    Back: ($) => {
      const previous = ($.model.open ?? $.props.cards) - 1;
      return previous < 0 ? $ : requestMove($, previous, "back");
    },
    Forward: ($) => {
      const { open } = $.model;
      if (open === null) return $;
      return requestMove($, nextStep(open, $.props.cards), "step");
    },
    Review: ($) => requestMove($, firstWaiting($.props.reading) ?? 0, "step"),
    Jump: ($, { card }) => {
      const { open } = $.model;
      if (card === open) return $;
      if (card === null) return requestMove($, null, "step");
      if (card < 0 || card >= $.props.cards) return $;
      return requestMove($, card, open !== null && card < open ? "back" : "step");
    },
    SwitchedCard: ($, { id }) => {
      const move = $.model.move;
      return move?.id === id ? openCard($, move.next, $.props.reading) : $;
    },
    FinishedMotion: ($, { id }) =>
      $.model.move?.id === id ? $.evolve({ move: null }) : $,
    FinishedReturn: ($, { id }) =>
      $.model.returning?.id === id ? $.evolve({ returning: null }) : $,
    FocusReady: ($, { id }) => {
      if ($.model.move?.id !== id) return $;
      const { open } = $.model;
      if (open === null) return $.run(HtmlCommand.focus(Again, noop));
      const reading = $.props.reading?.cards[open];
      const question = reading?.waiting ?? reading?.held[0]?.id;
      if (question) return $.run(Navigate.make({ to: { obligation: question } }));
      return $.run(FocusCard.make({ card: open }));
    },
    PressedCard: ($, { card, id, x, y, t }) => {
      const { open, drag } = $.model;
      if (drag?.moving || card !== open) return $;
      return $.evolve({
        returning: null,
        drag: { id, x, y, t, vx: 0, dx: 0, shown: 0, moving: false, stays: false },
      });
    },
    Dragged: ($, { id, x, y, t }) => {
      const { drag, open } = $.model;
      if (open === null || drag?.id !== id) return $;
      const dx = x - drag.x;
      if (!drag.moving) {
        // Vertical moves remain native page scrolls.
        if (Math.abs(y - drag.y) > Math.abs(dx)) return $.evolve({ drag: null });
        if (Math.abs(dx) < 8) return $;
      }
      const stays = drag.moving ? drag.stays : !!$.props.reading?.cards[open]?.waiting;
      const shown = dx > 0 && stays ? 24 * Math.log1p(dx / 24) : dx;
      return $.evolve({
        drag: {
          ...drag,
          dx,
          stays,
          moving: true,
          shown,
          t,
          vx: (dx - drag.dx) / Math.max(1, t - drag.t),
        },
      });
    },
    Released: ($, { id, t }) => {
      const { drag, open } = $.model;
      if (drag?.id !== id || open === null) return $;
      if (!drag.moving) return endDrag($);
      const reach = Math.abs(drag.dx);
      const speed = t - drag.t > REST_MS ? 0 : drag.vx;
      const sent =
        reach >= SWIPE ||
        (reach >= SWIPE / 4 &&
          Math.sign(speed) === Math.sign(drag.dx) &&
          Math.abs(speed) > FLICK);
      const { reading, cards } = $.props;
      if (sent && (drag.dx < 0 || !reading?.cards[open]?.waiting)) {
        const destination = nextStep(open, cards);
        if (destination !== open) return requestMove($, destination);
      }
      return endDrag($);
    },
    Cancelled: ($, { id }) => {
      const { drag, move, open } = $.model;
      // A swipe already leaving hands its hold to Motion before it releases capture.
      return drag?.id === id && (!move || move.next === open) ? endDrag($) : $;
    },
  },
  view: (h, model) => {
    const {
      cards,
      reading,
      arrows: [back, ahead],
      exhibit,
    } = h.props;
    if (!cards) return h.div.ref(Drawing).attr("hidden", "");
    const { open, move, aim, drag, returning } = model;
    const left = reading?.cards.filter((card) => card.waiting).length ?? 0;
    const review = left
      ? `Review ${counted(left, "remaining card")}`
      : "Review from the start";
    const word = open !== null && open + 1 === cards ? "Summary" : "Next";
    const behind =
      open === null
        ? 0
        : (reading?.cards.slice(open + 1).filter((card) => card.waiting).length ?? 0);
    const pips = h.div
      .class("lf-deck-pips")
      .attr("role", exhibit ? undefined : "group")
      .attr("aria-label", exhibit ? undefined : "Cards")
      .attr("aria-hidden", exhibit ? "true" : undefined);
    // Back and Forward hear their own presses, which their keys make too. A quoted
    // deck's take none, as it declares no keys.
    const backPress = actionPress(h, "symbol", "lf-deck-back", "Back", {
      action: "previous",
    });
    const forwardPress = actionPress(h, "symbol", "lf-deck-forward", word, {
      action: "next",
    }).ref(Forward);
    const position = open === null ? "Summary" : `${open + 1} of ${cards}`;
    const countWords = reading?.count ? `${position} · ${reading.count}` : position;
    const count = h.span.class("lf-deck-count").attr("role", "status");
    const pipLabel = (index: number, mark: string) => {
      const title = reading?.cards[index]?.recap?.name;
      const state =
        mark === "done"
          ? "answered"
          : mark === "agent"
            ? "waiting on agent"
            : mark === "waiting"
              ? "waiting"
              : "";
      const named = title
        ? `Card ${index + 1} of ${cards}: ${title}`
        : `Card ${index + 1} of ${cards}`;
      return state ? `${named} (${state})` : named;
    };
    const hereMark = (current: boolean) =>
      h.span
        .class("lf-deck-pip-here")
        .attr("aria-hidden", "true")
        .attr("data-lf-current", current ? "" : undefined);
    const summaryPress = h.button
      .attrs(pressAttributes("word", "lf-deck-summary"))
      .attr("aria-pressed", open === null ? "true" : "false")
      .children("Summary");
    const bar = h.div
      .attrs(offerAttributes("div", "lf-deck-bar"))
      .onMount(
        WatchDeck({
          exhibit,
          cards,
          aim,
          pending: move?.aimed === null ? move.id : null,
          behind: Math.min(behind, 2),
        }),
      )
      .children(
        exhibit
          ? backPress
          : (open ?? cards) > 0
            ? backPress.on("click", Msg.Back())
            : backPress.attr("aria-disabled", "true"),
        h.span.class("lf-deck-status").children(
          (open !== null && drag?.moving
            ? pips.onMount(Drag({ card: open, id: drag.id, shown: drag.shown }))
            : pips
          ).children(
            Array.from({ length: cards }, (_, index) => {
              const mark = reading?.cards[index]?.mark ?? "";
              const current = index === open;
              const pipBar = h.span
                .class("lf-deck-pip-bar")
                .attr("aria-hidden", "true")
                .attr("data-lf-state", mark);
              if (exhibit)
                return h.span.class("lf-deck-pip").children(hereMark(current), pipBar);
              return h.button
                .attrs(pressAttributes("inline", "lf-deck-pip"))
                .attr("aria-label", pipLabel(index, mark))
                .attr("aria-current", current ? "step" : undefined)
                .on("click", Msg.Jump({ card: index }))
                .children(hereMark(current), pipBar);
            }),
          ),
          (returning
            ? count.onMount(
                Return({
                  card: returning.card,
                  id: returning.id,
                  from: returning.from,
                }),
              )
            : count
          ).children(countWords),
        ),
        exhibit ? summaryPress : summaryPress.on("click", Msg.Jump({ card: null })),
        exhibit
          ? forwardPress
          : open !== null
            ? forwardPress.on("click", Msg.Forward())
            : forwardPress.attr("aria-disabled", "true"),
      );
    const leavingRecap = open !== null && move?.previous === null;
    const showRecap = open === null || leavingRecap;
    const rows =
      showRecap && reading
        ? reading.cards.flatMap((card, index) => {
            const entry = card.recap;
            if (!entry) return [];
            return [
              h.li
                .key(String(index))
                .children(
                  h.a.attr("href", entry.href ?? undefined).children(entry.name),
                  h.span.attr("data-lf-voice", entry.voice).children(entry.words),
                ),
            ];
          })
        : [];
    const frame = h.div
      .attrs(offerAttributes("div", "lf-deck-end"))
      .attr("tabindex", "-1")
      .attr("hidden", showRecap ? undefined : "")
      .attr("inert", leavingRecap ? "" : undefined)
      .attr("data-lf-complete", left === 0 ? "" : undefined)
      .attr("data-lf-deck-leaving", leavingRecap ? "" : undefined);
    const end = (
      move && move.aimed !== null
        ? frame.onMount(Motion({ move, switched: open === move.next }))
        : frame
    ).children(
      h.p.children(
        left
          ? `${left === 1 ? "One card still waits" : `${left} cards still wait`} on you.`
          : "All cards answered.",
      ),
      h.button
        .attrs(pressAttributes("word", "lf-deck-again"))
        .ref(Again)
        .on("click", Msg.Review())
        .children(review),
      rows.length ? h.ol.class("lf-deck-recap").children(rows) : null,
    );
    const sentinel = h.div.class("lf-deck-sentinel").attr("aria-hidden", "true");
    return h.div
      .ref(Drawing)
      .class("lf-deck-drawing")
      .onMount(
        Contribute<typeof Msg.Type>({
          keys: {
            title: "In a deck",
            rows: [
              {
                id: "deck.back",
                keys: [back],
                title: "Back",
                control: ".lf-deck-back",
                bindingBadge: null,
              },
              {
                id: "deck.forward",
                keys: [ahead],
                title: word,
                control: ".lf-deck-forward",
                bindingBadge: null,
              },
            ],
          },
        }),
      )
      .children(sentinel, bar, end);
  },
});

defineWidget("lf-deck", Deck, {
  statics: { lfPatch: "members" },
  inputs: (host, { get }) => {
    const views = viewsOf(host);
    const cards = views.members.map((card) => {
      if (!(card instanceof HTMLElement))
        throw new Error("A deck card must be an HTML element");
      return card;
    });
    const agent = agentName(get);
    const opening = views.opening(null);
    const obligations = readObligations(get);
    const hostObs = obligations.phase === "ready" ? readObligations(get, host) : null;
    return {
      cards: cards.length,
      opening: opening instanceof HTMLElement ? cards.indexOf(opening) : -1,
      reading: hostObs
        ? {
            cards: cards.map((card) => readCard(get, card, agent)),
            byId: obligations.byId,
            count: tallyWords(tally(hostObs.all, hostObs.user), agent),
          }
        : null,
      arrows: rowArrows(host),
      exhibit: host.matches("[data-lf-exhibit] *"),
    };
  },
});
