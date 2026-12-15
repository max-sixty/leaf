/* A pile of authored cards, each answered with the controls it already holds.
 *
 * The deck opens on the card its `activeView` names (the address, the tab or the
 * user's last move), else on the first card that waits. It holds the card it shows and
 * the ends of a move by each card's Source `key`, which a revision keeps for the card
 * it stands for, so a revision that keeps the deck drawn leaves the reader on their
 * card wherever it now stands, or, where it took that card away, on the one that came
 * after it (lib/held-member.js). The page's obligations decide
 * what still waits. A gesture that answers the open card moves the deck in the same
 * task, including when a draft saves as the gesture leaves it. An answer from another
 * tab moves it too. A comment that leaves the question with the agent, or a question
 * ended without an answer, leaves the card open. Back and Forward step through the
 * cards in authored order (and Forward from the last card opens the recap); the index
 * pips jump directly to any card or the recap, while answering a card or walking On Me
 * (`m`) moves to the next waiting card. At the end, the recap links to each question's
 * answer target, even when the card itself has no id.
 *
 * Single-tree Effect UI:
 * - The view draws `<lf-deck>` itself (`drawRoot`), with the authored cards as its
 *   children via `drawSource`, with declarative `data-lf-view`, `hidden`, `tabindex`,
 *   `data-lf-deck-leaving`, `inert`, and `data-lf-deck-settling`.
 * - `DeckReading` derives per-card and deck obligations purely over `Source` via
 *   `readObligations(get, cardSource)` and triggers `Msg.ReadingChanged` via `reads.onChange`.
 * - The deck's marks (`data-lf-deck-behind`, `data-lf-deck-flying`, inline
 *   `min-block-size`) are attributes and style the view draws on `<lf-deck>`, and
 *   `WatchDeck`, the Mount that follows the deck's direction, size, focus and touches,
 *   stands on it. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
  ListNavigation,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  defineWidget,
  type DrawnKeys,
  drawRoot,
  drawSource,
  Navigate,
  type SourceElement,
  type SourceNode,
  viewsOf,
  type WidgetKeys,
  widgetProps,
  withKeys,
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
  readAtom,
  readObligations,
  retainUserIntent,
  scrollIntoView,
  sourceById,
} from "/runtime/widget-api.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { rowArrows } from "/runtime/lib/keys.js";
import { hold, layoutChanged } from "/runtime/lib/widget-events.js";
import { under } from "/runtime/lib/shadow-tree.js";
import { atLayoutPrecision } from "/runtime/lib/keeps.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { heldMember } from "/runtime/lib/held-member.js";
import { motionTime } from "/runtime/lib/motion-timing.js";
import { tally, tallyWords } from "/runtime/lib/obligation-tally.js";
import { counted } from "/runtime/lib/words.js";

const SWIPE = 80;
const FLICK = 0.11;
const REST_MS = 100;
// Card glide duration, shared with the rapid-step suppression window.
const ARRIVE_MS = 280;
// Brief pointer-shield window after an answer so a double-click doesn't answer the next card.
const SETTLE_MS = 250;
const EMPTY_CHILDREN: readonly SourceNode[] = Object.freeze([]);
type CardMark = "" | "waiting" | "agent" | "done";
const PIP_STATES: Record<CardMark, string> = {
  "": "",
  done: "answered",
  agent: "waiting on agent",
  waiting: "waiting",
};
const TOUCH_CONTROLS =
  "button, a, input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=button], [role=radio], [role=checkbox], [data-lf-offer]";

type Held = ReturnType<typeof readObligations>["all"];
type ObligationsById = ReadonlyMap<string, Held[number]>;
type RecapEntry = Readonly<{
  name: string;
  href: string | null;
  words: string;
  voice?: "leaf" | undefined;
}>;
type CardReading = Readonly<{
  held: Held;
  waiting?: string | undefined;
  waitingIds?: readonly string[] | undefined;
  recap?: RecapEntry | null | undefined;
  mark: CardMark;
}>;
export type DeckReadingValue = Readonly<{
  cards: readonly CardReading[];
  byId?: ObligationsById | undefined;
  count: string;
}> | null;

// ---------------------------------------------------------------------------
// Pure Source helpers & reactive DeckReading atom
// ---------------------------------------------------------------------------

const isCardNode = (node: SourceNode): node is SourceElement =>
  typeof node !== "string" &&
  node.tag !== "script" &&
  node.tag !== "style" &&
  node.tag !== "template";

const cardNodesOf = (children: readonly SourceNode[] | undefined): SourceElement[] =>
  (children ?? []).filter(isCardNode);

const sourceContainsId = (node: SourceElement, targetId: string): boolean => {
  if (node.attrs.id === targetId) return true;
  if (node.tag === "template" || node.opaque) return false;
  for (const child of node.children)
    if (typeof child !== "string" && sourceContainsId(child, targetId)) return true;
  return false;
};

// The card a key names, as a place among `cards`, and back.
const keyAt = (cards: readonly SourceElement[], index: number | null) =>
  index === null ? null : (cards[index]?.key ?? null);
const indexOfKey = (cards: readonly SourceElement[], key: string | null) => {
  if (key === null) return null;
  const index = cards.findIndex((card) => card.key === key);
  return index < 0 ? null : index;
};

function readCard(
  get: typeof readAtom,
  card: SourceElement,
  agent: string,
): { reading: CardReading; user: Held } {
  const { all, user } = readObligations(get, card);
  const { open, total } = tally(all, user);
  const waitingIds = user.map((item) => item.id);
  const waiting = waitingIds[0];
  const first = all[0];
  const cardId = card.attrs.id ?? "";
  const recap = first
    ? {
        name: nameOf(get, first),
        href: first.prompt.target ? `#${first.prompt.target}` : null,
      }
    : user[0]
      ? {
          name: nameOf(get, card) || nameOf(get, user[0]),
          href: cardId ? `#${cardId}` : null,
        }
      : null;
  return {
    user,
    reading: {
      held: all,
      waiting,
      waitingIds,
      recap: recap && { ...recap, ...recapWords(get, all, waiting, agent) },
      mark: waiting ? "waiting" : !total ? "" : open ? "agent" : "done",
    },
  };
}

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

type DeckReadingKey = Readonly<{
  id: string;
  scope: string;
  children: readonly SourceNode[];
}>;

const deckReadingKeyFor = (props: Props): DeckReadingKey => ({
  id: props.id ?? props.attrs?.id ?? "",
  scope: props.scope ?? "",
  children: props.children ?? EMPTY_CHILDREN,
});

export const DeckReading = UiAtom.family(
  Atom.family((key: DeckReadingKey) =>
    Atom.make((get): DeckReadingValue => {
      const obligations = readObligations(get);
      if (obligations.phase !== "ready") return null;
      const agent = agentName(get);
      const cards = cardNodesOf(key.children);
      const selfSource = key.id
        ? (sourceById(get, key.id, key.scope || undefined) as SourceElement | undefined)
        : undefined;
      const read = cards.map((card) => readCard(get, card, agent));
      const cardReadings = read.map((item) => item.reading);
      const hostObs = selfSource ? readObligations(get, selfSource) : null;
      const allObs = hostObs ? hostObs.all : cardReadings.flatMap((card) => card.held);
      const userObs = hostObs ? hostObs.user : read.flatMap((item) => item.user);
      return {
        cards: cardReadings,
        byId: obligations.byId,
        count: tallyWords(tally(allObs, userObs), agent),
      };
    }),
  ),
  { name: "Deck.reading" },
);

const answersOf = (held: Held) =>
  JSON.stringify(held.map((item) => item.answer?.value ?? null));
const waitingIdsOf = (card: CardReading | undefined): readonly string[] =>
  card ? (card.waitingIds ?? (card.waiting ? [card.waiting] : [])) : [];
const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, index) => id === b[index]);
function isAnswered(
  id: string,
  card: CardReading,
  reading: NonNullable<DeckReadingValue>,
) {
  if (reading.byId) {
    const record = reading.byId.get(id);
    return Boolean(record && record.state === "done" && record.answered);
  }
  return (
    card.held.length > 0 &&
    card.held.every((item) => item.state === "done" && item.answered)
  );
}
function isStillOpen(
  id: string,
  card: CardReading,
  reading: NonNullable<DeckReadingValue>,
) {
  if (reading.byId) {
    const record = reading.byId.get(id);
    return Boolean(record && record.state !== "done" && record.next_actor !== null);
  }
  return card.held.some((item) => item.state !== "done");
}
function nextWaited(
  waitedIds: readonly string[],
  card: CardReading,
  reading: NonNullable<DeckReadingValue>,
): readonly string[] {
  const current = waitingIdsOf(card);
  const kept = waitedIds.filter(
    (id) => !current.includes(id) && isStillOpen(id, card, reading),
  );
  const combined = kept.length ? [...kept, ...current] : current;
  return sameIds(waitedIds, combined) ? waitedIds : combined;
}
function cardSettled(
  waitedIds: readonly string[],
  card: CardReading,
  reading: NonNullable<DeckReadingValue>,
) {
  if (!waitedIds.length || card.waiting) return false;
  if (card.held.some((item) => item.state !== "done")) return false;
  return waitedIds.every((id) => isAnswered(id, card, reading));
}

function nextWaiting(open: number, reading: NonNullable<DeckReadingValue>) {
  const next = reading.cards.findIndex((card, index) => index > open && card.waiting);
  return next < 0 ? null : next;
}

const MoveReason = Schema.Literals(["step", "back", "answer"]);
const Index = Schema.NullOr(Schema.Number);
// A card by its Source `key`, or null for the deck's end.
const Key = Schema.NullOr(Schema.String);
const moveFields = {
  id: Schema.Number,
  reason: MoveReason,
  drag: Schema.NullOr(Schema.String),
  aimed: Schema.NullOr(Schema.Boolean),
};
const Move = Schema.Struct({ ...moveFields, next: Key, previous: Key });
// A move as `Motion` plays it, by the cards' places in the deck it draws.
const MoveAt = Schema.Struct({ ...moveFields, next: Index, previous: Index });
export const DeckMessage = UiSchema.TaggedEnum({
  ReadingChanged: {},
  MeasuredDirection: { rtl: Schema.Boolean },
  Revealed: { card: Schema.Number },
  Revised: { before: Schema.Array(Schema.String) },
  Aimed: {},
  CheckedAim: { id: Schema.Number, aimed: Schema.Boolean },
  Back: {},
  Forward: {},
  Swiped: { drag: Schema.String },
  Review: {},
  Jump: { card: Index },
  SwitchedCard: {
    id: Schema.Number,
    leaving: Schema.Boolean,
    settling: Schema.Boolean,
    floor: Schema.optional(Schema.NullOr(Schema.Number)),
  },
  HeldFloor: {
    floor: Schema.NullOr(Schema.Number),
    flying: Schema.optional(Schema.Boolean),
  },
  EndedLeaving: { id: Schema.Number },
  EndedSettling: { id: Schema.Number },
  FinishedMotion: { id: Schema.Number },
  FocusReady: { id: Schema.Number },
});
const Msg = DeckMessage;
const Again = Html.ref("Deck.again", "button");
const Forward = Html.ref("Deck.forward", "button");
// The deck's own element, `<lf-deck>`.
const DeckRoot = Renderer.ref<HTMLElement>("Deck.root");

// The deck's element and its cards, once the view has drawn it.
const findDeck = Effect.gen(function* () {
  const refs = yield* Renderer.Refs;
  const host = Option.getOrNull(yield* refs.lookup(DeckRoot));
  return host && { host, cards: viewsOf(host).members as readonly HTMLElement[] };
});
const cardAt = (cards: readonly HTMLElement[], index: number | null) =>
  index === null ? null : (cards[index] ?? null);

function focused() {
  let at = document.activeElement;
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  return at;
}

const measuredFloor = (host: HTMLElement, before: number) =>
  atLayoutPrecision(Math.max(before, parseFloat(getComputedStyle(host).height)));

// Shows the card at `next`, once the draw its update caused has committed.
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
      if (!deck) return route === "opening" ? Msg.ReadingChanged() : Component.noop;
      const { host } = deck;
      const next = cardAt(deck.cards, index);
      if (route === "opening") {
        yield* viewsOf(host).show(next);
        return Msg.ReadingChanged();
      } else if (route === "revealed") {
        return Msg.HeldFloor({ floor: measuredFloor(host, 0) });
      } else {
        yield* viewsOf(host).show(next);
        const floor = measuredFloor(host, 0);
        layoutChanged(host);
        return Msg.HeldFloor({ floor });
      }
    }),
);

// Kept outside `Motion`, which unmounts whenever a move settles.
const lastStep = new WeakMap<HTMLElement, number>();

const Motion = Mount.makeStream(
  "DeckMotion",
  { args: { move: MoveAt, switched: Schema.Boolean } },
  (end: HTMLDivElement, _, changes) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        const forward = Option.getOrUndefined(yield* refs.lookup(Forward));
        const host = Option.getOrNull(yield* refs.lookup(DeckRoot));
        if (!host) return Stream.empty;
        return changes.pipe(
          Stream.changesWith((a, b) => a.move.id === b.move.id),
          Stream.switchMap(({ move }) =>
            Stream.callback<typeof Msg.Type>((queue) =>
              Effect.gen(function* () {
                const cards = viewsOf(host).members as readonly HTMLElement[];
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
                let leftSent = false;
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
                const finishLeaving = () => {
                  if (leftSent) return;
                  leftSent = true;
                  Queue.offerUnsafe(queue, Msg.EndedLeaving({ id: move.id }));
                };
                const release = hold(host);
                yield* Effect.addFinalizer(() =>
                  Effect.sync(() => {
                    for (const animation of played) animation.cancel();
                    release();
                  }),
                );

                const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
                const canLeave = Boolean(previous && !rapid && !reduced);
                yield* viewsOf(host).show(next);
                Queue.offerUnsafe(
                  queue,
                  Msg.SwitchedCard({
                    id: move.id,
                    leaving: canLeave,
                    settling: answered && next !== null,
                    ...(canLeave && { floor: atLayoutPrecision(before) }),
                  }),
                );
                // Wait until Effect UI commits the switched card & leaving/settling attrs.
                yield* Stream.runHead(
                  changes.pipe(
                    Stream.filter(
                      ({ switched, move: current }) =>
                        switched && current.id === move.id,
                    ),
                  ),
                );
                const outgoing = previous ?? end;
                const departure = play(
                  outgoing,
                  [{ opacity: 1 }, { opacity: 0 }],
                  fadeMs,
                );
                if (canLeave && !departure) finishLeaving();
                const arriving = next ?? end;
                const arrows = rowArrows(host);
                const edge = move.reason === "back" ? arrows.previous : arrows.next;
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
                const after = Math.max(
                  before,
                  parseFloat(getComputedStyle(host).height),
                );
                if (played.length && after - before > 1)
                  play(
                    host,
                    [
                      { height: `${before}px`, minBlockSize: `${before}px` },
                      { height: `${after}px`, minBlockSize: `${after}px` },
                    ],
                    ARRIVE_MS,
                  );
                Queue.offerUnsafe(
                  queue,
                  Msg.HeldFloor({
                    floor: atLayoutPrecision(after),
                    flying: played.length > 0,
                  }),
                );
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
                        ).pipe(Effect.tap(() => Effect.sync(finishLeaving)))
                      : Effect.void,
                    answered && next
                      ? Effect.sleep(SETTLE_MS).pipe(
                          Effect.tap(() =>
                            Effect.sync(() => {
                              Queue.offerUnsafe(
                                queue,
                                Msg.EndedSettling({ id: move.id }),
                              );
                            }),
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

const dragTransform = (shown: number) =>
  `translateX(${shown}px) rotate(${shown / 30}deg)`;

interface DragState {
  readonly card: HTMLElement;
  readonly cardIndex: number;
  readonly id: number;
  readonly x: number;
  readonly y: number;
  t: number;
  dx: number;
  vx: number;
  shown: number;
  moving: boolean;
  stays: boolean;
  release: (() => void) | null;
}

const WatchDeck = Mount.makeStream(
  "WatchDeck",
  {
    args: {
      aim: Schema.Number,
      pending: Index,
      open: Index,
      waiting: Schema.Boolean,
    },
  },
  (host: HTMLElement, initial, changes) =>
    Stream.callback<typeof Msg.Type>((queue) =>
      Effect.gen(function* () {
        const send = (message: typeof Msg.Type) => Queue.offerUnsafe(queue, message);
        const views = viewsOf(host);
        let current = initial;
        let drag: DragState | null = null;
        let returnAnim: Animation | null = null;
        const clearDrag = (springBack: boolean) => {
          const active = drag;
          if (!active) return;
          drag = null;
          if (!active.moving) return;
          active.card.style.removeProperty("translate");
          active.card.style.removeProperty("rotate");
          active.release?.();
          if (springBack && active.card.isConnected) {
            returnAnim?.cancel();
            returnAnim =
              motion(
                active.card,
                [{ transform: dragTransform(active.shown) }, { transform: "none" }],
                motionTime("--lf-motion-fold", active.card),
              ) ?? null;
          }
        };
        send(Msg.MeasuredDirection({ rtl: host.matches(":dir(rtl)") }));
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
            let width: number | undefined;
            const sizes = sizeObserver(([entry]) => {
              const inline = entry?.borderBoxSize[0]?.inlineSize;
              if (inline === undefined || inline === width) return;
              if (width !== undefined) send(Msg.HeldFloor({ floor: null }));
              width = inline;
            });
            sizes.observe(host);
            signal.addEventListener("abort", () => {
              sizes.disconnect();
              clearDrag(false);
              returnAnim?.cancel();
              returnAnim = null;
            });
            // A key the user presses while on the deck, which goes down through its host,
            // heard rather than answered (dom/user-inputs.js).
            const stopKeys = onUserInput((event) => {
              if (event.type === "keydown" && event.composedPath().includes(host))
                send(Msg.Aimed());
            });
            signal.addEventListener("abort", stopKeys);
            host.addEventListener(
              "pointerdown",
              (event) => {
                send(Msg.Aimed());
                const { target } = event;
                if (
                  event.pointerType !== "touch" ||
                  !(target instanceof Element) ||
                  target.closest("lf-deck") !== host ||
                  target.closest(TOUCH_CONTROLS) ||
                  drag?.moving
                )
                  return;
                const cardIndex = views.members.findIndex((one) =>
                  one.contains(target),
                );
                if (cardIndex < 0 || cardIndex !== current.open) return;
                const card = views.members[cardIndex];
                if (!(card instanceof HTMLElement)) return;
                returnAnim?.cancel();
                returnAnim = null;
                drag = {
                  card,
                  cardIndex,
                  id: event.pointerId,
                  x: event.clientX,
                  y: event.clientY,
                  t: event.timeStamp,
                  dx: 0,
                  vx: 0,
                  shown: 0,
                  moving: false,
                  stays: false,
                  release: null,
                };
              },
              { signal, capture: true },
            );
            host.addEventListener(
              "pointermove",
              (event) => {
                if (
                  event.pointerType !== "touch" ||
                  !drag ||
                  drag.id !== event.pointerId ||
                  current.open === null
                )
                  return;
                const dx = event.clientX - drag.x;
                if (!drag.moving) {
                  if (Math.abs(event.clientY - drag.y) > Math.abs(dx)) {
                    drag = null;
                    return;
                  }
                  if (Math.abs(dx) < 8) return;
                  drag.stays = current.waiting;
                  drag.moving = true;
                  if (drag.card.isConnected) drag.card.setPointerCapture(drag.id);
                  drag.release = hold(host);
                }
                const shown = dx > 0 && drag.stays ? 24 * Math.log1p(dx / 24) : dx;
                drag.vx = (dx - drag.dx) / Math.max(1, event.timeStamp - drag.t);
                drag.dx = dx;
                drag.t = event.timeStamp;
                drag.shown = shown;
                drag.card.style.translate = `${shown}px`;
                drag.card.style.rotate = `${shown / 30}deg`;
              },
              { signal },
            );
            host.addEventListener(
              "pointerup",
              (event) => {
                if (
                  event.pointerType !== "touch" ||
                  !drag ||
                  drag.id !== event.pointerId
                )
                  return;
                if (!drag.moving) {
                  drag = null;
                  return;
                }
                const reach = Math.abs(drag.dx);
                const speed = event.timeStamp - drag.t > REST_MS ? 0 : drag.vx;
                const sent =
                  reach >= SWIPE ||
                  (reach >= SWIPE / 4 &&
                    Math.sign(speed) === Math.sign(drag.dx) &&
                    Math.abs(speed) > FLICK);
                if (sent && (drag.dx < 0 || !current.waiting)) {
                  const from = dragTransform(drag.shown);
                  clearDrag(false);
                  send(Msg.Swiped({ drag: from }));
                  return;
                }
                clearDrag(true);
              },
              { signal },
            );
            const cancel = (event: PointerEvent) => {
              if (event.pointerType === "touch" && drag?.id === event.pointerId)
                clearDrag(true);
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
        let intent: ReturnType<typeof retainUserIntent> | undefined;
        yield* changes.pipe(
          Stream.zipWithPrevious,
          Stream.runForEach(([previous, next]) =>
            Effect.sync(() => {
              const before = Option.getOrUndefined(previous);
              current = next;
              if (before && before.open !== next.open) {
                clearDrag(false);
                returnAnim?.cancel();
                returnAnim = null;
              }
              if (before?.aim !== next.aim)
                intent = next.aim ? retainUserIntent({ source: host }) : undefined;
              if (next.pending !== null && before?.pending !== next.pending)
                send(Msg.CheckedAim({ id: next.pending, aimed: intent?.() ?? false }));
            }),
          ),
          Effect.forkScoped,
        );
      }),
    ),
);

const DeckProps = Schema.Struct({
  ...widgetProps,
});
const DeckModel = Schema.Struct({
  open: Key,
  defaulted: Schema.Boolean,
  rtl: Schema.Boolean,
  waitedIds: Schema.Array(Schema.String),
  answers: Schema.String,
  aim: Schema.Number,
  move: Schema.NullOr(Move),
  // Whether the move's card it left (`move.previous`) is still leaving, and whether
  // the card it opened (`move.next`) is settling.
  leaving: Schema.Boolean,
  floor: Schema.NullOr(Schema.Number),
  flying: Schema.Boolean,
  settling: Schema.Boolean,
  serial: Schema.Number,
});
type Props = typeof DeckProps.Type;
type DeckStep = Component.Step<typeof DeckModel.Type, typeof Msg.Type, never>;

const firstWaiting = (reading: DeckReadingValue) => {
  const first = reading?.cards.findIndex((card) => card.waiting) ?? -1;
  return first < 0 ? null : first;
};

function cardState(reading: DeckReadingValue, open: number | null) {
  const card = open === null ? undefined : reading?.cards[open];
  return {
    waitedIds: [...waitingIdsOf(card)],
    answers: card ? answersOf(card.held) : "",
  };
}

function openCard(
  $: DeckStep,
  cards: readonly SourceElement[],
  open: string | null,
  reading: DeckReadingValue,
  extra?: Partial<Pick<typeof DeckModel.Type, "leaving" | "settling" | "floor">>,
) {
  return $.evolve({
    ...cardState(reading, indexOfKey(cards, open)),
    open,
    defaulted: false,
    aim: 0,
    leaving: false,
    flying: false,
    settling: false,
    ...extra,
  });
}

function showCard(
  $: DeckStep,
  open: number,
  route: "waiting" | "revealed",
  cards: readonly SourceElement[],
  reading: DeckReadingValue,
) {
  const key = keyAt(cards, open);
  if (key === null || key === $.model.open) return $;
  return openCard($, cards, key, reading)
    .evolve({ move: null, flying: false })
    .run(ShowCards.make({ next: open, route }));
}

function requestMove(
  $: DeckStep,
  cards: readonly SourceElement[],
  open: number | null,
  reason: typeof MoveReason.Type = "step",
  drag: string | null = null,
) {
  const { serial, aim } = $.model;
  const next = keyAt(cards, open);
  if (next === $.model.open) return $;
  return $.evolve({
    move: {
      id: serial + 1,
      next,
      previous: $.model.open,
      reason,
      aimed: reason === "answer" ? (aim ? null : false) : true,
      drag,
    },
    leaving: false,
    flying: false,
    settling: false,
    serial: serial + 1,
  });
}

// The move one stop back or on from the open card, through the deck's cards and then
// the Summary at index `cards.length`, which `keyAt` names as null. A step past either
// end stays put, and `requestMove` ignores a move to the card already open.
function stepMove(
  $: DeckStep,
  cards: readonly SourceElement[],
  direction: 1 | -1,
  drag: string | null = null,
) {
  const at = indexOfKey(cards, $.model.open) ?? cards.length;
  const to = ListNavigation.step(at, cards.length, direction, "none");
  return requestMove($, cards, to, direction < 0 ? "back" : "step", drag);
}

function followReading(
  $: DeckStep,
  cards: readonly SourceElement[],
  reading: DeckReadingValue,
) {
  const { defaulted, waitedIds, answers, move } = $.model;
  const open = indexOfKey(cards, $.model.open);
  if (open === null || !reading || (move && move.next !== $.model.open)) return $;
  const current = reading.cards[open];
  if (!current) return $;
  if (defaulted && !current.waiting) {
    const first = firstWaiting(reading);
    if (first !== null) return showCard($, first, "waiting", cards, reading);
  }
  const nextIds = nextWaited(waitedIds, current, reading);
  if (cardSettled(waitedIds, current, reading))
    return requestMove($, cards, nextWaiting(open, reading), "answer");
  const latest = answersOf(current.held);
  const waitingChanged = nextIds !== waitedIds;
  if (!defaulted && !waitingChanged && latest === answers) return $;
  return $.evolve({
    defaulted: false,
    waitedIds: [...nextIds],
    answers: latest,
    aim: $.model.aim + Number(!!current.waiting && !!answers && answers !== latest),
  });
}

// The deck once a revision that keeps it drawn changes its cards, whose keys were
// `before` and are `keys`: the card it shows stays itself wherever it now stands, or
// gives way to the one after it (`heldMember`), which the tab then keeps (`ShowCards`).
// A move to or from a card the revision took away ends.
function revise($: DeckStep, keys: readonly string[], before: readonly string[]) {
  const { open, move } = $.model;
  const shown = heldMember(open, before, keys);
  const gone = (key: string | null) => key !== null && !keys.includes(key);
  const ended = move !== null && (gone(move.next) || gone(move.previous));
  const moved = shown !== open;
  if (!moved && !ended) return $;
  const kept = $.evolve({
    open: shown,
    ...(shown !== open && { waitedIds: [], answers: "", aim: 0 }),
    ...(ended && {
      move: null,
      flying: false,
      leaving: false,
      settling: false,
    }),
  });
  const at = shown === null ? -1 : keys.indexOf(shown);
  return moved && at >= 0
    ? kept.run(ShowCards.make({ next: at, route: "waiting" }))
    : kept;
}

export const Deck = Html.component({
  name: "Deck",
  props: DeckProps,
  model: DeckModel,
  message: Msg,
  reads: {
    reading: {
      provider: DeckReading,
      select: (_model, props) => deckReadingKeyFor(props),
      onChange: () => Msg.ReadingChanged(),
    },
  },
}).make({
  init: ($) => {
    const cards = cardNodesOf($.props.children);
    // The card the address, the tab or the user's last move names, else the first card,
    // which gives way to the first card that waits once the reading arrives.
    const named = $.props.activeView;
    const opening = named
      ? cards.findIndex((card) => sourceContainsId(card, named))
      : -1;
    const open = opening >= 0 ? opening : cards.length ? 0 : null;
    const rtl = $.props.attrs?.dir === "rtl";
    return $.set({
      open: keyAt(cards, open),
      defaulted: opening < 0,
      rtl,
      waitedIds: [],
      answers: "",
      aim: 0,
      move: null,
      leaving: false,
      floor: null,
      flying: false,
      settling: false,
      serial: 0,
    }).run(ShowCards.make({ next: open, route: "opening" }));
  },
  // A revision that keeps the deck drawn may reorder or remove its cards.
  onPropsChange: (props, previous) =>
    props.children === previous.children
      ? undefined
      : Msg.Revised({ before: cardNodesOf(previous.children).map(({ key }) => key) }),
  update: {
    ReadingChanged: ($) =>
      followReading($, cardNodesOf($.props.children), $.reads.reading),
    Revised: ($, { before }) =>
      revise(
        $,
        cardNodesOf($.props.children).map(({ key }) => key),
        before,
      ),
    MeasuredDirection: ($, { rtl }) => ($.model.rtl === rtl ? $ : $.evolve({ rtl })),
    Revealed: ($, { card }) =>
      showCard($, card, "revealed", cardNodesOf($.props.children), $.reads.reading),
    Aimed: ($) => $.evolve({ aim: $.model.aim + 1 }),
    CheckedAim: ($, { id, aimed }) => {
      const move = $.model.move;
      return move?.id === id && move.aimed === null
        ? $.evolve({ move: { ...move, aimed } })
        : $;
    },
    Back: ($) => stepMove($, cardNodesOf($.props.children), -1),
    Forward: ($) => stepMove($, cardNodesOf($.props.children), 1),
    Swiped: ($, { drag }) => stepMove($, cardNodesOf($.props.children), 1, drag),
    Review: ($) =>
      requestMove(
        $,
        cardNodesOf($.props.children),
        firstWaiting($.reads.reading) ?? 0,
        "step",
      ),
    Jump: ($, { card }) => {
      const cards = cardNodesOf($.props.children);
      const open = indexOfKey(cards, $.model.open);
      return requestMove(
        $,
        cards,
        card,
        card !== null && open !== null && card < open ? "back" : "step",
      );
    },
    SwitchedCard: ($, { id, leaving, settling, floor }) => {
      const move = $.model.move;
      return move?.id === id
        ? openCard($, cardNodesOf($.props.children), move.next, $.reads.reading, {
            leaving,
            settling,
            ...(floor !== undefined && { floor }),
          })
        : $;
    },
    HeldFloor: ($, { floor, flying }) =>
      $.evolve({
        floor,
        ...(flying !== undefined && { flying }),
      }),
    EndedLeaving: ($, { id }) =>
      $.model.move?.id === id ? $.evolve({ leaving: false }) : $,
    EndedSettling: ($, { id }) =>
      $.model.move?.id === id ? $.evolve({ settling: false }) : $,
    FinishedMotion: ($, { id }) =>
      $.model.move?.id === id
        ? followReading(
            $.evolve({
              move: null,
              leaving: false,
              flying: false,
              settling: false,
            }),
            cardNodesOf($.props.children),
            $.reads.reading,
          )
        : $,
    FocusReady: ($, { id }) => {
      if ($.model.move?.id !== id) return $;
      const open = indexOfKey(cardNodesOf($.props.children), $.model.open);
      if (open === null) return $.run(HtmlCommand.focus(Again, noop));
      const reading = $.reads.reading?.cards[open];
      const question = reading?.waiting ?? reading?.held[0]?.id;
      if (question) return $.run(Navigate.make({ to: { obligation: question } }));
      return $.run(FocusCard.make({ card: open }));
    },
  },
  view: (h, model) => {
    const cardNodes = cardNodesOf(h.props.children);
    const cards = cardNodes.length;
    const reading = h.reads.reading;
    const arrows = ListNavigation.arrowKeys("horizontal", model.rtl);
    const exhibit = Boolean(h.props.exhibit);
    if (!cards) return drawRoot(h, (root) => root);
    const { aim, floor, flying } = model;
    // The cards the deck holds by their keys, at their places in what it draws.
    const open = indexOfKey(cardNodes, model.open);
    const move = model.move && {
      ...model.move,
      next: indexOfKey(cardNodes, model.move.next),
      previous: indexOfKey(cardNodes, model.move.previous),
    };
    const leaving = model.leaving ? (move?.previous ?? null) : null;
    const settling = model.settling ? (move?.next ?? null) : null;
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
    const canBack = !exhibit && (open ?? cards) > 0;
    const canForward = !exhibit && open !== null;
    // Back and Next each wear the key that presses them, on their corner (defaults.css).
    const deckKeys: DrawnKeys<typeof Msg.Type> = {
      title: "In a deck",
      at: "host",
      rows: [
        {
          id: "deck.back",
          keys: [arrows.previous],
          title: "Back",
          when: canBack,
          message: Msg.Back(),
        },
        {
          id: "deck.forward",
          keys: [arrows.next],
          title: word,
          when: canForward,
          message: Msg.Forward(),
        },
      ],
    };
    const backPress = (keys: WidgetKeys) =>
      actionPress(
        h,
        "symbol",
        "lf-deck-back",
        "Back",
        { action: "previous", key: "back" },
        (press) => {
          const keyed = keys
            .control(press, "deck.back")
            .children(keys.badge(h.span, "deck.back"));
          return exhibit
            ? keyed
            : canBack
              ? keyed.on("click", Msg.Back())
              : keyed.attr("aria-disabled", "true");
        },
      );
    const forwardPress = (keys: WidgetKeys) =>
      actionPress(
        h,
        "symbol",
        "lf-deck-forward",
        word,
        { action: "next", key: "forward" },
        (press) => {
          const named = keys
            .control(press.ref(Forward), "deck.forward")
            .children(keys.badge(h.span, "deck.forward"));
          return exhibit
            ? named
            : canForward
              ? named.on("click", Msg.Forward())
              : named.attr("aria-disabled", "true");
        },
      );
    const position = open === null ? "Summary" : `${open + 1} of ${cards}`;
    const countWords = reading?.count ? `${position} · ${reading.count}` : position;
    const count = h.span.class("lf-deck-count").attr("role", "status");
    const pipLabel = (index: number, mark: CardMark) => {
      const title = reading?.cards[index]?.recap?.name;
      const named = title
        ? `Card ${index + 1} of ${cards}: ${title}`
        : `Card ${index + 1} of ${cards}`;
      const state = PIP_STATES[mark];
      return state ? `${named} (${state})` : named;
    };
    const summaryPress = actionPress(
      h,
      "word",
      "lf-deck-summary",
      undefined,
      { key: "lf-deck-summary" },
      (press) =>
        press
          .attr("aria-pressed", open === null ? "true" : "false")
          .on("click", () => (exhibit ? undefined : Msg.Jump({ card: null })))
          .children("Summary"),
    );
    const bar = (keys: WidgetKeys) =>
      h.div.attrs(offerAttributes("div", "lf-deck-bar")).children(
        backPress(keys),
        h.span.class("lf-deck-status").children(
          pips.children(
            cardNodes.map((card, index) => {
              const mark = reading?.cards[index]?.mark ?? "";
              const current = index === open ? "step" : undefined;
              const pipMark = h.span
                .class("lf-deck-pip-mark")
                .attr("aria-hidden", "true");
              if (exhibit)
                return h.span
                  .class("lf-deck-pip")
                  .attr("aria-current", current)
                  .attr("data-lf-state", mark)
                  .children(pipMark);
              return actionPress(
                h,
                "inline",
                "lf-deck-pip",
                undefined,
                {
                  key: `pip:${card.key}`,
                  name: pipLabel(index, mark),
                },
                (press) =>
                  press
                    .attr("aria-label", pipLabel(index, mark))
                    .attr("aria-current", current)
                    .attr("data-lf-state", mark)
                    .on("click", Msg.Jump({ card: index }))
                    .children(pipMark),
              );
            }),
          ),
          count.children(countWords),
        ),
        summaryPress,
        forwardPress(keys),
      );

    let cardIndex = 0;
    const authoredCards = (h.props.children ?? []).map((child) => {
      if (!isCardNode(child)) return drawSource(h, child);
      const idx = cardIndex++;
      const isOpen = idx === open;
      const isLeaving = idx === leaving;
      const isSettling = idx === settling;
      const isShown = isOpen || isLeaving;
      const tabindex =
        !exhibit && !Object.hasOwn(child.attrs, "tabindex")
          ? "-1"
          : child.attrs.tabindex;
      return drawSource(h, child, {
        attrs: {
          "data-lf-view": "",
          hidden: isShown ? undefined : "",
          ...(tabindex !== undefined && { tabindex }),
          "data-lf-deck-leaving": isLeaving ? "" : undefined,
          inert: isLeaving ? "" : undefined,
          "data-lf-deck-settling": isSettling ? "" : undefined,
        },
      });
    });

    const leavingRecap = open !== null && move?.previous === null;
    const showRecap = open === null || leavingRecap;
    const rows =
      showRecap && reading
        ? cardNodes.flatMap((card, index) => {
            const entry = reading.cards[index]?.recap;
            if (!entry) return [];
            return [
              h.li
                .key(card.key)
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
      actionPress(
        h,
        "word",
        "lf-deck-again",
        undefined,
        { key: "lf-deck-again" },
        (press) => press.ref(Again).on("click", Msg.Review()).children(review),
      ),
      rows.length ? h.ol.class("lf-deck-recap").children(rows) : null,
    );

    return drawRoot(h, (root) => {
      // The deck holds the tallest height it has stood at (`measuredFloor`) via inline
      // `min-block-size` so a shorter card does not shrink the deck or pull the page
      // down behind Back.
      const deck = root
        .ref(DeckRoot)
        .attr("data-lf-deck-behind", String(Math.min(behind, 2)))
        .attr("data-lf-deck-flying", flying ? "" : undefined)
        .style(floor === null ? {} : { minBlockSize: `${floor}px` });
      return (
        exhibit
          ? deck
          : deck.onMount(
              WatchDeck({
                aim,
                pending: move?.aimed === null ? move.id : null,
                open,
                waiting: Boolean(open !== null && reading?.cards[open]?.waiting),
              }),
            )
      ).children(withKeys(h, deckKeys, bar), authoredCards, end);
    });
  },
});

export default defineWidget("lf-deck", Deck);
