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
 * share one light-DOM view. A native reveal already shows the authored card. A
 * move measures the outgoing view, switches the card, and animates the new view.
 *
 * Motion holds the tallest height shown so Back at the page's end doesn't pull the
 * bar out from under the pointer. Outgoing cards take no focus, and an answer
 * briefly shields the next card from a second press. Steps repeated within a card's
 * arrival time land in one frame instead of trailing each press. Delayed scroll and
 * focus follow the gesture only while it is current. Touch drags keep revisions and
 * Undo from replacing a held card. Mouse and pen drags remain text selection. Before
 * upgrade and on paper the authored content stands in the page.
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
import { defineWidget, Keys, widgetProps } from "/runtime/effect-widget.js";
import { noop } from "/runtime/lib/effect-helpers.js";
import { OpenObligation } from "/runtime/widget-services.js";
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
import { atLayoutPrecision, keeps } from "/runtime/lib/keeps.js";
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
const FLOOR = "data-lf-deck-floor";
const TOUCH_CONTROLS =
  "button, a, input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=button], [role=radio], [role=checkbox], [data-lf-offer]";

const Card = Schema.instanceOf(HTMLElement);
const Cards = Schema.Array(Card);
type Held = ReturnType<typeof readObligations>["all"];
type ObligationsById = ReadonlyMap<string, Held[number]>;
const Held = Schema.declare<Held>(Array.isArray);
const ObligationsById = Schema.declare<ObligationsById>(
  (value): value is ObligationsById => value instanceof Map,
);
const RecapEntry = Schema.Struct({
  name: Schema.String,
  href: Schema.NullOr(Schema.String),
  ids: Schema.optional(Schema.Array(Schema.String)),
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
    agent: Schema.String,
  }),
);
type RecapEntry = typeof RecapEntry.Type;
type CardReading = typeof CardReading.Type;
type Reading = typeof Reading.Type;

function readCard(card: HTMLElement): CardReading {
  const { all, user } = readObligations(card);
  const { open, total } = tally(all, user);
  const waitingIds = user.map((item) => item.id);
  const waiting = waitingIds[0];
  const first = all[0];
  const recap = first
    ? {
        name: nameOf(first),
        href: first.prompt.target ? `#${first.prompt.target}` : null,
      }
    : user[0]
      ? {
          name: nameOf(card) || nameOf(user[0]),
          href: card.id ? `#${card.id}` : null,
          ids: waitingIds,
        }
      : null;
  return {
    held: all,
    waiting,
    waitingIds,
    recap,
    mark: waiting ? "waiting" : !total ? "" : open ? "agent" : "done",
  };
}

const answersOf = (held: Held) =>
  JSON.stringify(held.map((item) => item.answer?.value ?? null));
const waitingIdsOf = (card: CardReading | undefined): readonly string[] =>
  card ? (card.waitingIds ?? (card.waiting ? [card.waiting] : [])) : [];
const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, index) => id === b[index]);
const cardKey = (card: HTMLElement | undefined, index: number) =>
  card?.id ? `id:${card.id}` : `idx:${index}`;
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
function nextRecap(
  seen: Readonly<Record<string, RecapEntry>>,
  cards: readonly HTMLElement[],
  reading: Reading,
): { seen: Record<string, RecapEntry>; changed: boolean } {
  if (!reading) return { seen: { ...seen }, changed: false };
  let next: Record<string, RecapEntry> | null = null;
  reading.cards.forEach((card, index) => {
    if (!card.recap || card.held.length) return;
    const key = cardKey(cards[index], index);
    const prev = seen[key];
    const incoming = card.recap.ids ?? waitingIdsOf(card);
    const ids = prev?.ids ? [...new Set([...prev.ids, ...incoming])] : [...incoming];
    if (
      prev &&
      prev.name === card.recap.name &&
      prev.href === card.recap.href &&
      sameIds(prev.ids ?? [], ids)
    )
      return;
    (next ??= { ...seen })[key] = { ...card.recap, ids };
  });
  return next ? { seen: next, changed: true } : { seen: { ...seen }, changed: false };
}

function recapWords(
  entry: RecapEntry,
  card: CardReading,
  reading: NonNullable<Reading>,
) {
  const { held, waiting } = card;
  if (waiting) return { words: "Still waiting", voice: "leaf" };
  if (held.length) {
    if (held.some((item) => item.state !== "done"))
      return { words: `Waiting on ${reading.agent}`, voice: "leaf" };
    const words = held.map(answerWords).filter(Boolean).join("; ");
    return words ? { words } : { words: "Answered", voice: "leaf" };
  }
  const byId = reading.byId;
  if (!byId) return { words: "Answered", voice: "leaf" };
  const records = (entry.ids ?? [])
    .map((id) => byId.get(id))
    .filter((record): record is NonNullable<typeof record> => Boolean(record));
  if (records.some((record) => record.next_actor === "agent"))
    return { words: `Waiting on ${reading.agent}`, voice: "leaf" };
  if (records.some((record) => record.state === "done" && record.answered))
    return { words: "Answered", voice: "leaf" };
  return null;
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
const Index = Schema.NullOr(Schema.Number);
const Move = Schema.Struct({
  id: Schema.Number,
  next: Index,
  side: Side,
  from: Schema.String,
  answered: Schema.Boolean,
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
const End = Html.ref("Deck.end", "div");
const Forward = Html.ref("Deck.forward", "button");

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
  return resolve;
}

function holdHeight(host: HTMLElement, before: number) {
  const after = Math.max(before, parseFloat(getComputedStyle(host).height));
  // The floor holds the size the deck already draws. A late style mutation
  // here asks Leaf to place every margin row again after a native reveal.
  keeps(host, FLOOR, String(atLayoutPrecision(after)));
  return after;
}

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
    Effect.gen(function* () {
      if (route === "opening") {
        keepView(host, next);
        if (!host.classList.contains("lf-rendered")) host.classList.add("lf-rendered");
      } else if (route === "revealed") {
        // The native reveal already switched the card and Leaf places its pins.
        // Refs.lookup waits for the scheduled draw to commit before it answers.
        // Measure after that draw hides the recap and releases any resize.
        const refs = yield* Renderer.Refs;
        yield* refs.lookup(End);
        holdHeight(host, 0);
      } else {
        keepView(host, next);
        holdHeight(host, 0);
        layoutChanged(host);
      }
      return Component.noop;
    }),
);

const fade = (from: number, to: number, length: number): Keyframe[] => [
  { opacity: from },
  { opacity: to, offset: FADE_MS / length },
  { opacity: to },
];

// Kept outside `Motion`, which unmounts whenever a move settles. Answers (`answered`)
// and touch throws (`from !== "none"`) still animate within `ARRIVE_MS`, since each
// completes a distinct card rather than stepping through a run.
const lastStep = new WeakMap<HTMLElement, number>();

const Motion = Mount.makeStream(
  "DeckMotion",
  {
    args: {
      host: Card,
      previous: Schema.NullOr(Card),
      next: Schema.NullOr(Card),
      move: Move,
      switched: Schema.Boolean,
    },
  },
  (end: HTMLDivElement, _, changes) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        const forward = Option.getOrUndefined(yield* refs.lookup(Forward));
        return changes.pipe(
          Stream.changesWith((a, b) => a.move.id === b.move.id),
          Stream.switchMap(({ host, previous, next, move }) =>
            Stream.callback<typeof Msg.Type>((queue) =>
              Effect.gen(function* () {
                const here = focused();
                const place = here && placeOf(here);
                const hidden = [previous ?? end, next ? undefined : forward];
                const inside = hidden.some(
                  (node) =>
                    (here !== document.body && under(here, node)) || under(place, node),
                );
                const keyed = inside && !!here?.matches(":focus-visible");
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
                if (
                  inside &&
                  (!keyed || move.answered) &&
                  (here instanceof HTMLElement || here instanceof SVGElement)
                )
                  here.blur();

                const played: Animation[] = [];
                let leaving: HTMLElement | null = null;
                const back = move.side === "back";
                const now = performance.now();
                const rapid =
                  !move.answered &&
                  move.from === "none" &&
                  now - (lastStep.get(host) ?? -Infinity) < ARRIVE_MS;
                lastStep.set(host, now);
                const play = (node: HTMLElement, frames: Keyframe[], time: number) => {
                  if (rapid) return null;
                  const animation = motion(node, frames, time);
                  if (animation) played.push(animation);
                  return animation;
                };
                const putAway = () => {
                  if (!leaving) return;
                  keeps(leaving, "data-lf-deck-leaving", null);
                  keeps(leaving, "inert", null);
                  leaving.style.removeProperty("--lf-deck-leave-top");
                  if (openingView(host, null) === next) keepView(host, next);
                  leaving = null;
                };
                const release = hold(host);
                yield* Effect.addFinalizer(() =>
                  Effect.sync(() => {
                    putAway();
                    for (const animation of played) animation.cancel();
                    if (next && move.answered)
                      keeps(next, "data-lf-deck-settling", null);
                    keeps(host, "data-lf-deck-flying", null);
                    release();
                  }),
                );
                const departure =
                  previous &&
                  play(
                    previous,
                    back
                      ? fade(1, 0, ARRIVE_MS)
                      : [
                          { transform: move.from },
                          {
                            transform:
                              move.side === "left"
                                ? "translateX(-40%) rotate(-3deg)"
                                : "translateX(40%) rotate(3deg)",
                          },
                        ],
                    back ? ARRIVE_MS : LEAVE_MS,
                  );
                if (previous && departure) {
                  leaving = previous;
                  previous.style.setProperty(
                    "--lf-deck-leave-top",
                    `${previous.offsetTop}px`,
                  );
                  keeps(previous, "data-lf-deck-leaving", move.side);
                  keeps(previous, "inert", "");
                  if (!back) play(previous, fade(1, 0, LEAVE_MS), LEAVE_MS);
                }
                keepView(host, next, leaving);
                if (next && move.answered) keeps(next, "data-lf-deck-settling", "");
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
                  scrollIntoView(host, {
                    behavior: rapid ? "instant" : "smooth",
                    block: "start",
                  });
                yield* Effect.all(
                  [
                    Effect.promise(() =>
                      Promise.allSettled(played.map((one) => one.finished)),
                    ),
                    departure
                      ? Effect.promise(() =>
                          Promise.allSettled([departure.finished]),
                        ).pipe(Effect.tap(() => Effect.sync(putAway)))
                      : Effect.void,
                    Effect.gen(function* () {
                      if (move.answered) {
                        yield* Effect.sleep(SETTLE_MS);
                        if (next) keeps(next, "data-lf-deck-settling", null);
                      }
                      // A departing animation can still be running when the new card takes focus.
                      if (keyed && canMove())
                        Queue.offerUnsafe(queue, Msg.FocusReady({ id: move.id }));
                    }),
                  ],
                  { concurrency: "unbounded", discard: true },
                );
                if (next && !above && canMove())
                  scrollIntoView(next, {
                    behavior: rapid ? "instant" : "smooth",
                    block: "nearest",
                  });
                Queue.offerUnsafe(queue, Msg.FinishedMotion({ id: move.id }));
              }),
            ),
          ),
        );
      }),
    ),
);

const FocusCard = Command.make("FocusDeckCard", { args: { card: Card } }, ({ card }) =>
  Effect.sync(() => {
    focusDestination(card, "move");
    return Component.noop;
  }),
);

const Drag = Mount.make(
  "DeckDrag",
  { args: { host: Card, card: Card, id: Schema.Number, shown: Schema.Number } },
  (_, { host, card, id }, changes) =>
    Effect.gen(function* () {
      if (!card.isConnected) return Component.noop;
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
  { args: { card: Card, from: Schema.String, id: Schema.Number } },
  (_, { card, from, id }) =>
    Effect.gen(function* () {
      const animation = motion(
        card,
        [{ transform: from }, { transform: "none" }],
        RETURN_MS,
      );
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
      host: Card,
      exhibit: Schema.Boolean,
      aim: Schema.Number,
      pending: Index,
      behind: Schema.Number,
    },
  },
  (_, { host, exhibit }, changes) =>
    Stream.callback<typeof Msg.Type>((queue) =>
      Effect.gen(function* () {
        const send = (message: typeof Msg.Type) => Queue.offerUnsafe(queue, message);
        const focus = yield* Queue.sliding<boolean>(1);
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const controller = new AbortController();
            const { signal } = controller;
            host.addEventListener(
              "beforematch",
              ({ target }) => {
                if (!(target instanceof HTMLElement) || target.parentElement !== host)
                  return;
                const card = viewMembers(host).indexOf(target);
                if (card >= 0) send(Msg.Revealed({ card }));
              },
              { signal },
            );
            if (exhibit) return controller;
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
                const card = viewMembers(host).findIndex((one) => one.contains(target));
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
                  !viewMembers(host).some((card) =>
                    card.hasPointerCapture(event.pointerId),
                  )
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
          Stream.runForEach(([previous, { aim, pending, behind }]) =>
            Effect.sync(() => {
              const before = Option.getOrUndefined(previous);
              if (before?.behind !== behind)
                keeps(host, "data-lf-deck-behind", String(behind));
              if (before?.aim !== aim) intent = aim ? retainUserIntent() : undefined;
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
  host: Card,
  cards: Cards,
  opening: Schema.Number,
  reading: Reading,
  arrows: Schema.Tuple([Schema.String, Schema.String]),
  exhibit: Schema.Boolean,
});
const DeckModel = Schema.Struct({
  open: Index,
  defaulted: Schema.Boolean,
  waitedIds: Schema.Array(Schema.String),
  seenRecap: Schema.Record(Schema.String, RecapEntry),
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
  { host, cards, reading }: Props,
) {
  const next = cards[open];
  if (!next || open === $.model.open) return $;
  return openCard($, open, reading)
    .evolve({ move: null })
    .run(ShowCards.make({ host, next, route }));
}

function requestMove(
  $: DeckStep,
  open: number | null,
  side: typeof Side.Type,
  answered = false,
) {
  const { drag, serial, aim } = $.model;
  if (open === $.model.open) return $;
  return $.evolve({
    move: {
      id: serial + 1,
      next: open,
      side,
      answered,
      aimed: answered ? (aim ? null : false) : true,
      from: drag?.moving ? dragTransform(drag) : "none",
    },
    returning: null,
    serial: serial + 1,
  });
}

function followReading($: DeckStep, props: Props) {
  const { open, drag, defaulted, waitedIds, seenRecap, answers, move } = $.model;
  const { reading, cards } = props;
  if (open === null || !reading || drag?.moving || (move && move.next !== open))
    return $;
  const current = reading.cards[open];
  if (!current) return $;
  const recap = nextRecap(seenRecap, cards, reading);
  if (defaulted && !current.waiting) {
    const first = firstWaiting(reading);
    if (first !== null)
      return showCard($.evolve({ seenRecap: recap.seen }), first, "waiting", props);
  }
  const nextIds = nextWaited(waitedIds, current, reading);
  if (cardSettled(waitedIds, current, reading))
    return requestMove(
      $.evolve({ seenRecap: recap.seen }),
      after(open, cards.length, reading, false),
      "right",
      true,
    );
  const latest = answersOf(current.held);
  const waitingChanged = nextIds !== waitedIds;
  if (!defaulted && !waitingChanged && latest === answers && !recap.changed) return $;
  return $.evolve({
    defaulted: false,
    waitedIds: [...nextIds],
    seenRecap: recap.seen,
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
    const { host, opening, cards, reading } = $.props;
    const open =
      opening >= 0 ? opening : (firstWaiting(reading) ?? (cards.length ? 0 : null));
    return $.set({
      ...cardState(reading, open),
      seenRecap: nextRecap({}, cards, reading).seen,
      open,
      defaulted: opening < 0 && !reading,
      aim: 0,
      drag: null,
      move: null,
      returning: null,
      serial: 0,
    }).run(
      ShowCards.make({
        host,
        next: open === null ? null : (cards[open] ?? null),
        route: "opening",
      }),
    );
  },
  subscriptions: ({
    props: { reading, cards },
    model: { open, defaulted, waitedIds, seenRecap, answers, drag, move },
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
    const recapChanged = nextRecap(seenRecap, cards, reading).changed;
    if (!(defaulted || waitingChanged || latest !== answers || settled || recapChanged))
      return [];
    const next =
      defaulted && !waiting
        ? firstWaiting(reading)
        : settled
          ? after(open, cards.length, reading, false)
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
          recapChanged,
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
      const waiting = $.props.reading?.cards[open]?.waiting;
      if (waiting) return $.run(OpenObligation.make({ id: waiting }));
      const card = $.props.cards[open];
      return card ? $.run(FocusCard.make({ card })) : $;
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
        const destination = after(open, cards.length, reading, true);
        if (destination !== open)
          return requestMove($, destination, drag.dx < 0 ? "left" : "right");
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
      host,
      exhibit,
    } = h.props;
    if (!cards.length) return h.span.attr("hidden", "");
    const { open, move, aim, drag, returning } = model;
    const current = open === null ? null : (cards[open] ?? null);
    const returned = returning ? cards[returning.card] : undefined;
    const left = reading?.cards.filter((card) => card.waiting).length ?? 0;
    const review = left ? `Go through the ${left} left` : "Review from the start";
    const word =
      open === null ? review : reading?.cards[open]?.waiting ? "Later" : "Next";
    const behind =
      open === null
        ? 0
        : (reading?.cards.slice(open + 1).filter((card) => card.waiting).length ?? 0);
    const pips = h.span.class("lf-deck-pips").attr("aria-hidden", "true");
    // Back and Forward hear their own presses, which their keys make too. A quoted
    // deck's take none, as it declares no keys.
    const backPress = actionPress(h, "symbol", "lf-deck-back", "Back", {
      action: "previous",
    });
    const forwardPress = actionPress(h, "symbol", "lf-deck-forward", word, {
      action: open === null ? "start" : "next",
    })
      .attr("hidden", open === null ? "" : undefined)
      .ref(Forward);
    const count = h.span.class("lf-deck-count").attr("role", "status");
    const bar = h.div
      .attrs(offerAttributes("div", "lf-deck-bar"))
      .onMount(
        WatchDeck({
          host,
          exhibit,
          aim,
          pending: move?.aimed === null ? move.id : null,
          behind: Math.min(behind, 2),
        }),
      )
      .children(
        exhibit
          ? backPress
          : (open ?? cards.length) > 0
            ? backPress.on("click", Msg.Back())
            : backPress.attr("aria-disabled", "true"),
        h.span
          .class("lf-deck-status")
          .children(
            (current && drag?.moving
              ? pips.onMount(
                  Drag({ host, card: current, id: drag.id, shown: drag.shown }),
                )
              : pips
            ).children(
              ...cards.map((_, index) =>
                h.span
                  .class("lf-deck-pip")
                  .attr(
                    "data-lf-state",
                    index === open ? "open" : (reading?.cards[index]?.mark ?? ""),
                  ),
              ),
            ),
            (returning && returned
              ? count.onMount(
                  Return({ card: returned, id: returning.id, from: returning.from }),
                )
              : count
            ).children(reading?.count ?? ""),
          ),
        exhibit ? forwardPress : forwardPress.on("click", Msg.Forward()),
      );
    const rows =
      open === null && reading
        ? reading.cards.flatMap((card, index) => {
            const first = card.held[0];
            const key = cardKey(cards[index], index);
            const entry =
              card.recap ??
              (first
                ? {
                    name: nameOf(first),
                    href: first.prompt.target ? `#${first.prompt.target}` : null,
                  }
                : (model.seenRecap[key] ?? null));
            if (!entry) return [];
            const status = recapWords(entry, card, reading);
            if (!status) return [];
            return [
              h.li
                .key(key)
                .children(
                  h.a.attr("href", entry.href ?? undefined).children(entry.name),
                  h.span.attr("data-lf-voice", status.voice).children(status.words),
                ),
            ];
          })
        : [];
    const frame = h.div
      .attrs(offerAttributes("div", "lf-deck-end"))
      .attr("hidden", open === null ? undefined : "")
      .ref(End);
    const end = (
      move && move.aimed !== null
        ? frame.onMount(
            Motion({
              host,
              previous: current,
              next: move.next === null ? null : (cards[move.next] ?? null),
              move,
              switched: open === move.next,
            }),
          )
        : frame
    ).children(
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
              },
              {
                id: "deck.forward",
                keys: [ahead],
                title: word,
                control: ".lf-deck-forward",
                touch: false,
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
      return card;
    });
    const agent = agentName();
    const opening = openingView(host, null);
    const obligations = readObligations();
    const hostObs = obligations.phase === "ready" ? readObligations(host) : null;
    return {
      host,
      cards,
      opening: opening instanceof HTMLElement ? cards.indexOf(opening) : -1,
      reading: hostObs
        ? {
            cards: cards.map(readCard),
            byId: obligations.byId,
            agent,
            count: tallyWords(tally(hostObs.all, hostObs.user), agent),
          }
        : null,
      arrows: rowArrows(host),
      exhibit: host.matches("[data-lf-exhibit] *"),
    };
  },
});
