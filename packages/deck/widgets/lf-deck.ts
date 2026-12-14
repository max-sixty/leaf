/* A pile of authored cards, each answered with the controls it already holds.
 *
 * The deck opens on the card its `activeView` names (the address, the tab or the
 * user's last move), else on the first card that waits. It holds each card it shows or
 * moves by the card's key (`cardKey`), and a revision that keeps it drawn leaves the
 * reader on their card wherever it now stands, or, where it took that card away, on the
 * one that came after it (`revise`). The page's obligations decide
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
 * - The deck's marks (`data-lf-deck-behind`, `data-lf-deck-floor`, `data-lf-deck-flying`,
 *   `--lf-deck-leave-top`) are attributes and style the view draws on `<lf-deck>`, and
 *   `WatchDeck`, the Mount that follows the deck's direction, size, focus and touches,
 *   stands on it. */
import {
  Atom,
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
  SourceNodes,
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
const FLOOR = "data-lf-deck-floor";
const EMPTY_CHILDREN: readonly SourceNode[] = Object.freeze([]);
const CardMark = Schema.Literals(["", "waiting", "agent", "done"]);
const PIP_STATES: Record<typeof CardMark.Type, string> = {
  "": "",
  done: "answered",
  agent: "waiting on agent",
  waiting: "waiting",
};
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
  mark: CardMark,
});
const Reading = Schema.NullOr(
  Schema.Struct({
    cards: Schema.Array(CardReading),
    byId: Schema.optional(ObligationsById),
    count: Schema.String,
  }),
);
type CardReading = typeof CardReading.Type;
export type DeckReadingValue = typeof Reading.Type;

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

// The first id a card holds, its own or a descendant's, as the page's views name it.
const firstId = (node: SourceElement): string | null => {
  if (node.attrs.id) return node.attrs.id;
  if (node.tag === "template" || node.opaque) return null;
  for (const child of node.children)
    if (typeof child !== "string") {
      const id = firstId(child);
      if (id) return id;
    }
  return null;
};
// A card's key: the first id it holds, else its place (`#2`), all a card with no id has.
const cardKey = (card: SourceElement, index: number) => firstId(card) ?? `#${index}`;
const keyAt = (cards: readonly SourceElement[], index: number | null) => {
  const card = index === null ? undefined : cards[index];
  return card && index !== null ? cardKey(card, index) : null;
};
// Where the card `key` names stands among `cards`, or null where none does.
const indexOfKey = (cards: readonly SourceElement[], key: string | null) => {
  if (key === null) return null;
  const index = cards.findIndex((card, at) => cardKey(card, at) === key);
  return index < 0 ? null : index;
};

function readCard(
  get: typeof readAtom,
  card: SourceElement,
  agent: string,
): CardReading {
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
    held: all,
    waiting,
    waitingIds,
    recap: recap && { ...recap, ...recapWords(get, all, waiting, agent) },
    mark: waiting ? "waiting" : !total ? "" : open ? "agent" : "done",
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
      const cardReadings = cards.map((card) => readCard(get, card, agent));
      const hostObs = selfSource ? readObligations(get, selfSource) : null;
      const allObs = hostObs ? hostObs.all : cardReadings.flatMap((card) => card.held);
      const userObs = hostObs
        ? hostObs.user
        : cards.flatMap((card) => readObligations(get, card).user);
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

function nextWaiting(open: number, length: number, reading: DeckReadingValue) {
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
// A card by its key (`cardKey`), or null for the deck's end.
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
const PointerPosition = {
  id: Schema.Number,
  x: Schema.Number,
  y: Schema.Number,
  t: Schema.Number,
};
export const DeckMessage = UiSchema.TaggedEnum({
  ReadingChanged: {},
  MeasuredDirection: { rtl: Schema.Boolean },
  Revealed: { card: Schema.Number },
  Revised: { before: SourceNodes },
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
  SwitchedCard: {
    id: Schema.Number,
    leaving: Schema.Boolean,
    leaveTop: Schema.NullOr(Schema.Number),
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
  FinishedReturn: { id: Schema.Number },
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
        viewsOf(host).show(next);
        return Msg.ReadingChanged();
      } else if (route === "revealed") {
        return Msg.HeldFloor({ floor: measuredFloor(host, 0) });
      } else {
        viewsOf(host).show(next);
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
                let finishExit: (() => void) | null = null;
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
                  finishExit?.();
                  finishExit = null;
                  Queue.offerUnsafe(queue, Msg.EndedLeaving({ id: move.id }));
                };
                const release = hold(host);
                yield* Effect.addFinalizer(() =>
                  Effect.sync(() => {
                    finishExit?.();
                    finishExit = null;
                    for (const animation of played) animation.cancel();
                    release();
                  }),
                );

                const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
                const canLeave = Boolean(previous && !rapid && !reduced);
                const leaveTop = canLeave && previous ? previous.offsetTop : null;
                finishExit = viewsOf(host).show(next, canLeave ? previous : null);
                Queue.offerUnsafe(
                  queue,
                  Msg.SwitchedCard({
                    id: move.id,
                    leaving: canLeave,
                    leaveTop,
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

const Drag = Mount.make(
  "DeckDrag",
  { args: { card: Schema.Number, id: Schema.Number, shown: Schema.Number } },
  (_pips: HTMLElement, { card: index, id }, changes) =>
    Effect.gen(function* () {
      const deck = yield* findDeck;
      const card = deck && cardAt(deck.cards, index);
      if (!deck || !card?.isConnected) return Component.noop;
      const { host } = deck;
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
  (_count: HTMLElement, { card: index, from, id }) =>
    Effect.gen(function* () {
      const deck = yield* findDeck;
      const card = deck && cardAt(deck.cards, index);
      const animation =
        card &&
        motion(
          card,
          [{ transform: from }, { transform: "none" }],
          motionTime("--lf-motion-fold", card),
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
      exhibit: Schema.Boolean,
      aim: Schema.Number,
      pending: Index,
    },
  },
  (host: HTMLElement, { exhibit }, changes) =>
    Stream.callback<typeof Msg.Type>((queue) =>
      Effect.gen(function* () {
        const send = (message: typeof Msg.Type) => Queue.offerUnsafe(queue, message);
        const views = viewsOf(host);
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
            if (exhibit) return controller;
            let width: number | undefined;
            const sizes = sizeObserver(([entry]) => {
              const inline = entry?.borderBoxSize[0]?.inlineSize;
              if (inline === undefined || inline === width) return;
              if (width !== undefined) send(Msg.HeldFloor({ floor: null }));
              width = inline;
            });
            sizes.observe(host);
            signal.addEventListener("abort", () => sizes.disconnect());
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
        let intent: ReturnType<typeof retainUserIntent> | undefined;
        yield* changes.pipe(
          Stream.zipWithPrevious,
          Stream.runForEach(([previous, { aim, pending }]) =>
            Effect.sync(() => {
              const before = Option.getOrUndefined(previous);
              if (before?.aim !== aim)
                intent = aim ? retainUserIntent({ source: host }) : undefined;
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
});
const DeckModel = Schema.Struct({
  open: Key,
  defaulted: Schema.Boolean,
  rtl: Schema.Boolean,
  waitedIds: Schema.Array(Schema.String),
  answers: Schema.String,
  aim: Schema.Number,
  drag: Schema.NullOr(Gesture),
  move: Schema.NullOr(Move),
  leaving: Key,
  leavingTop: Schema.NullOr(Schema.Number),
  floor: Schema.NullOr(Schema.Number),
  flying: Schema.Boolean,
  settling: Key,
  returning: Schema.NullOr(
    Schema.Struct({ id: Schema.Number, card: Schema.String, from: Schema.String }),
  ),
  serial: Schema.Number,
});
type Props = typeof DeckProps.Type;
type DeckStep = Component.Step<typeof DeckModel.Type, typeof Msg.Type, never>;

const dragTransform = ({ shown }: typeof Gesture.Type) =>
  `translateX(${shown}px) rotate(${shown / 30}deg)`;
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
  extra?: Partial<
    Pick<typeof DeckModel.Type, "leaving" | "leavingTop" | "settling" | "floor">
  >,
) {
  return $.evolve({
    ...cardState(reading, indexOfKey(cards, open)),
    open,
    defaulted: false,
    aim: 0,
    drag: null,
    returning: null,
    leaving: null,
    leavingTop: null,
    flying: false,
    settling: null,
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
) {
  const { drag, serial, aim } = $.model;
  const next = keyAt(cards, open);
  if (next === $.model.open) return $;
  return $.evolve({
    move: {
      id: serial + 1,
      next,
      previous: $.model.open,
      reason,
      aimed: reason === "answer" ? (aim ? null : false) : true,
      drag: drag?.moving ? dragTransform(drag) : null,
    },
    leaving: null,
    leavingTop: null,
    flying: false,
    settling: null,
    returning: null,
    serial: serial + 1,
  });
}

function followReading(
  $: DeckStep,
  cards: readonly SourceElement[],
  reading: DeckReadingValue,
) {
  const { drag, defaulted, waitedIds, answers, move } = $.model;
  const open = indexOfKey(cards, $.model.open);
  if (open === null || !reading || drag?.moving || (move && move.next !== $.model.open))
    return $;
  const current = reading.cards[open];
  if (!current) return $;
  if (defaulted && !current.waiting) {
    const first = firstWaiting(reading);
    if (first !== null) return showCard($, first, "waiting", cards, reading);
  }
  const nextIds = nextWaited(waitedIds, current, reading);
  if (cardSettled(waitedIds, current, reading))
    return requestMove($, cards, nextWaiting(open, cards.length, reading), "answer");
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

// The deck once a revision that keeps it drawn changes its cards, of those it held
// before (`before`). Each card it holds by its key stays itself wherever it now stands,
// and one the revision took away draws as nothing. Where it took away the card the deck
// shows, the deck shows the one that came after it then that still stands, else the
// last, and a move to or from a card it took away ends.
function revise(
  $: DeckStep,
  cards: readonly SourceElement[],
  before: readonly SourceElement[],
) {
  const { open, move } = $.model;
  const gone = (key: string | null) => key !== null && indexOfKey(cards, key) === null;
  const from = indexOfKey(before, open);
  const shown = !gone(open)
    ? open
    : (before
        .slice((from ?? before.length) + 1)
        .map((card, at) => cardKey(card, (from ?? 0) + 1 + at))
        .find((key) => !gone(key)) ??
      keyAt(cards, cards.length ? cards.length - 1 : null));
  const ended = move !== null && (gone(move.next) || gone(move.previous));
  const at = indexOfKey(cards, shown);
  if (shown === open && at === from && !ended) return $;
  const kept = $.evolve({
    open: shown,
    ...(shown !== open && { waitedIds: [], answers: "", aim: 0 }),
    ...(ended && {
      move: null,
      flying: false,
      leaving: null,
      leavingTop: null,
      settling: null,
    }),
  });
  return at !== null && at !== from
    ? kept.run(ShowCards.make({ next: at, route: "waiting" }))
    : kept;
}

function endDrag(
  $: DeckStep,
  cards: readonly SourceElement[],
  reading: DeckReadingValue,
) {
  const { drag, open, serial } = $.model;
  const ended = $.evolve({ drag: null });
  return drag?.moving && open !== null
    ? followReading(
        ended.evolve({
          returning: { id: serial + 1, card: open, from: dragTransform(drag) },
          serial: serial + 1,
        }),
        cards,
        reading,
      )
    : ended;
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
      drag: null,
      move: null,
      leaving: null,
      leavingTop: null,
      floor: null,
      flying: false,
      settling: null,
      returning: null,
      serial: 0,
    }).run(ShowCards.make({ next: open, route: "opening" }));
  },
  // A revision that keeps the deck drawn may reorder or remove its cards.
  onPropsChange: (props, previous) =>
    props.children === previous.children
      ? undefined
      : Msg.Revised({ before: previous.children ?? [] }),
  update: {
    ReadingChanged: ($) =>
      followReading($, cardNodesOf($.props.children), $.reads.reading),
    Revised: ($, { before }) =>
      revise($, cardNodesOf($.props.children), cardNodesOf(before)),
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
    Back: ($) => {
      const cards = cardNodesOf($.props.children);
      const previous = (indexOfKey(cards, $.model.open) ?? cards.length) - 1;
      return previous < 0 ? $ : requestMove($, cards, previous, "back");
    },
    Forward: ($) => {
      const cards = cardNodesOf($.props.children);
      const open = indexOfKey(cards, $.model.open);
      if (open === null) return $;
      return requestMove($, cards, nextStep(open, cards.length), "step");
    },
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
    SwitchedCard: ($, { id, leaving, leaveTop, settling, floor }) => {
      const move = $.model.move;
      return move?.id === id
        ? openCard($, cardNodesOf($.props.children), move.next, $.reads.reading, {
            leaving: leaving ? move.previous : null,
            leavingTop: leaving ? leaveTop : null,
            settling: settling ? move.next : null,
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
      $.model.move?.id === id ? $.evolve({ leaving: null, leavingTop: null }) : $,
    EndedSettling: ($, { id }) =>
      $.model.move?.id === id ? $.evolve({ settling: null }) : $,
    FinishedMotion: ($, { id }) =>
      $.model.move?.id === id
        ? followReading(
            $.evolve({
              move: null,
              leaving: null,
              leavingTop: null,
              flying: false,
              settling: null,
            }),
            cardNodesOf($.props.children),
            $.reads.reading,
          )
        : $,
    FinishedReturn: ($, { id }) =>
      $.model.returning?.id === id ? $.evolve({ returning: null }) : $,
    FocusReady: ($, { id }) => {
      if ($.model.move?.id !== id) return $;
      const open = indexOfKey(cardNodesOf($.props.children), $.model.open);
      if (open === null) return $.run(HtmlCommand.focus(Again, noop));
      const reading = $.reads.reading?.cards[open];
      const question = reading?.waiting ?? reading?.held[0]?.id;
      if (question) return $.run(Navigate.make({ to: { obligation: question } }));
      return $.run(FocusCard.make({ card: open }));
    },
    PressedCard: ($, { card, id, x, y, t }) => {
      const { drag } = $.model;
      const open = indexOfKey(cardNodesOf($.props.children), $.model.open);
      if (drag?.moving || card !== open) return $;
      return $.evolve({
        returning: null,
        drag: { id, x, y, t, vx: 0, dx: 0, shown: 0, moving: false, stays: false },
      });
    },
    Dragged: ($, { id, x, y, t }) => {
      const { drag } = $.model;
      const open = indexOfKey(cardNodesOf($.props.children), $.model.open);
      if (open === null || drag?.id !== id) return $;
      const dx = x - drag.x;
      if (!drag.moving) {
        if (Math.abs(y - drag.y) > Math.abs(dx)) return $.evolve({ drag: null });
        if (Math.abs(dx) < 8) return $;
      }
      const stays = drag.moving ? drag.stays : !!$.reads.reading?.cards[open]?.waiting;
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
      const { drag } = $.model;
      const cards = cardNodesOf($.props.children);
      const open = indexOfKey(cards, $.model.open);
      const reading = $.reads.reading;
      if (drag?.id !== id || open === null) return $;
      if (!drag.moving) return endDrag($, cards, reading);
      const reach = Math.abs(drag.dx);
      const speed = t - drag.t > REST_MS ? 0 : drag.vx;
      const sent =
        reach >= SWIPE ||
        (reach >= SWIPE / 4 &&
          Math.sign(speed) === Math.sign(drag.dx) &&
          Math.abs(speed) > FLICK);
      if (sent && (drag.dx < 0 || !reading?.cards[open]?.waiting)) {
        const destination = nextStep(open, cards.length);
        if (destination !== open) return requestMove($, cards, destination);
      }
      return endDrag($, cards, reading);
    },
    Cancelled: ($, { id }) => {
      const { drag, move, open } = $.model;
      return drag?.id === id && (!move || move.next === open)
        ? endDrag($, cardNodesOf($.props.children), $.reads.reading)
        : $;
    },
  },
  view: (h, model) => {
    const cardNodes = cardNodesOf(h.props.children);
    const cards = cardNodes.length;
    const reading = h.reads.reading;
    const [back, ahead] = model.rtl
      ? (["ArrowRight", "ArrowLeft"] as const)
      : (["ArrowLeft", "ArrowRight"] as const);
    const exhibit = Boolean(h.props.exhibit);
    if (!cards) return drawRoot(h, (root) => root);
    const { aim, drag, leavingTop, floor, flying, returning } = model;
    // The cards the deck holds by their keys, at their places in what it draws.
    const open = indexOfKey(cardNodes, model.open);
    const leaving = indexOfKey(cardNodes, model.leaving);
    const settling = indexOfKey(cardNodes, model.settling);
    const move = model.move && {
      ...model.move,
      next: indexOfKey(cardNodes, model.move.next),
      previous: indexOfKey(cardNodes, model.move.previous),
    };
    const returnedTo = returning && indexOfKey(cardNodes, returning.card);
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
          keys: [back],
          title: "Back",
          when: canBack,
          message: Msg.Back(),
        },
        {
          id: "deck.forward",
          keys: [ahead],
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
    const pipLabel = (index: number, mark: typeof CardMark.Type) => {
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
          (open !== null && drag?.moving
            ? pips.onMount(Drag({ card: open, id: drag.id, shown: drag.shown }))
            : pips
          ).children(
            Array.from({ length: cards }, (_, index) => {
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
                { key: `pip:${index}`, name: pipLabel(index, mark) },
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
          (returning && returnedTo !== null
            ? count.onMount(
                Return({
                  card: returnedTo,
                  id: returning.id,
                  from: returning.from,
                }),
              )
            : count
          ).children(countWords),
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

    return drawRoot(h, (root) =>
      root
        .ref(DeckRoot)
        .attr("data-lf-deck-behind", String(Math.min(behind, 2)))
        .attr(FLOOR, floor === null ? undefined : String(floor))
        .attr("data-lf-deck-flying", flying ? "" : undefined)
        .style({
          "--lf-deck-leave-top": leavingTop === null ? undefined : `${leavingTop}px`,
        })
        .onMount(
          WatchDeck({ exhibit, aim, pending: move?.aimed === null ? move.id : null }),
        )
        .children(withKeys(h, deckKeys, bar), authoredCards, end),
    );
  },
});

export default defineWidget("lf-deck", Deck);
