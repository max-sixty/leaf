/* A pile of authored cards, each answered with the controls it already holds.
 *
 * The deck opens on the card its `activeView` names (the address, the tab or the
 * user's last move), else on the first card that waits. It holds the card it shows and
 * the ends of a move by each card's Source `key`, which a revision keeps for the card
 * it stands for, so a revision that keeps the deck drawn leaves the reader on their
 * card wherever it now stands, or, where it took that card away, on the one that came
 * after it (lib/held-member.js). The page's questions decide
 * what still waits. A gesture that answers the open card moves the deck in the same
 * task, including when a draft saves as the gesture leaves it. An answer from another
 * tab moves it too, but not from under words the user is writing in it. A comment that
 * leaves the question with the agent, or a question ended without an answer, leaves the
 * card open. Back and Forward step through the
 * cards in authored order (and Forward from the last card opens the recap); the index
 * pips jump directly to any card or the recap, while answering a card or walking Questions
 * (`q`) moves to the next waiting card. At the end, the recap links to each question's
 * answer target, even when the card itself has no id.
 *
 * Single-tree Effect UI:
 * - The view draws `<lf-deck>` itself (`drawRoot`), with the authored cards as its
 *   children via `drawSource`, toggling `hidden` and `inert` synchronously on `open`
 *   alongside `data-lf-view`, `tabindex`, and `data-lf-deck-settling`.
 * - Card and recap transitions run in CSS (`defaults.css`) via
 *   `transition-behavior: allow-discrete` and `@starting-style`, driven by
 *   `data-lf-deck-dir` (plus `data-lf-deck-answered` while an answer move is in flight
 *   so the outgoing card holds on top for a brief beat before dealing off, and
 *   `data-lf-deck-swipe` on touch swipe) on `<lf-deck>`. Because Firefox does not
 *   animate `display` (browser/browser-support.md, bug 1834877), `WatchDeck` feature-
 *   detects `display` animation and, only where missing and motion plays, measures the
 *   open member's computed `display` so the view holds that value inline while the
 *   member leaves — leaving open cards' author `display` untouched in every engine.
 * - `DeckReading` derives per-card and deck questions purely over `Source` via
 *   `readWork(get, cardSource)` and triggers `Msg.ReadingChanged` via `reads.onChange`.
 * - `WatchDeck`, the single Mount on `<lf-deck>`, handles direction (`:dir(rtl)`),
 *   monotone height floor, touch-swipe drag, selection/focus/scroll landing,
 *   settling click-guard timing, and `lf-layout` on slide completion. */
import {
  Atom,
  AtomRegistry,
  Command,
  Component,
  Effect,
  FiberHandle,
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
  drawInline,
  inlineText,
  joinInline,
  type Inline,
} from "/runtime/lib/inline.js";
import {
  agentName,
  answerWords,
  focusDestination,
  nameOf,
  onUserInput,
  placeOf,
  type readAtom,
  readWork,
  retainUserIntent,
  scrollIntoView,
  sourceById,
} from "/runtime/widget-api.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { hold, layoutChanged } from "/runtime/lib/widget-events.js";
import { under } from "/runtime/lib/shadow-tree.js";
import { atLayoutPrecision } from "/runtime/lib/keeps.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { heldMember } from "/runtime/lib/held-member.js";
import { userScrollsAcross } from "/runtime/lib/scroll-range.js";
import { tally, tallyWords } from "/runtime/lib/tally.js";
import { counted } from "/runtime/lib/words.js";

const SWIPE = 80;
const FLICK = 0.11;
const REST_MS = 100;
// Rapid-step suppression window, matching `--lf-motion-fold`'s 220 ms card transition.
const RAPID_MS = 220;
// Brief pointer-shield and exit-completion fallback window after an answer, matching
// `--lf-motion-disclosure` (120 ms hold) + `--lf-motion-fold` (220 ms deal-off).
const SETTLE_MS = 340;
const EMPTY_CHILDREN: readonly SourceNode[] = Object.freeze([]);
type CardMark = "" | "waiting" | "agent" | "done";
const PIP_STATES: Record<CardMark, string> = {
  "": "",
  done: "answered",
  agent: "waiting on agent",
  waiting: "waiting on me",
};
const TOUCH_CONTROLS =
  "button, a, input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=button], [role=radio], [role=checkbox], [data-lf-offer]";

type Held = ReturnType<typeof readWork>["all"];
type RecordsById = ReadonlyMap<string, Held[number]>;
type RecapEntry = Readonly<{
  name: Inline;
  href: string | null;
  words: Inline;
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
  byId?: RecordsById | undefined;
  count: string;
}> | null;

// ---------------------------------------------------------------------------
// Pure Source helpers & reactive DeckReading atom
// ---------------------------------------------------------------------------

const isCardNode = (node: SourceNode): node is SourceElement =>
  typeof node !== "string" && Boolean(node.view);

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
  const { all, user } = readWork(get, card);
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
  if (waiting) return { words: "Waiting on me", voice: "leaf" } as const;
  if (held.some((item) => item.state !== "ended"))
    return { words: `Waiting on ${agent}`, voice: "leaf" } as const;
  const words = joinInline(
    held.map((item) => answerWords(get, item)),
    "; ",
  );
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
      const questions = readWork(get);
      if (questions.phase !== "ready") return null;
      const agent = agentName(get);
      const cards = cardNodesOf(key.children);
      const selfSource = key.id
        ? (sourceById(get, key.id, key.scope || undefined) as SourceElement | undefined)
        : undefined;
      const read = cards.map((card) => readCard(get, card, agent));
      const cardReadings = read.map((item) => item.reading);
      const hostObs = selfSource ? readWork(get, selfSource) : null;
      const allObs = hostObs ? hostObs.all : cardReadings.flatMap((card) => card.held);
      const userObs = hostObs ? hostObs.user : read.flatMap((item) => item.user);
      return {
        cards: cardReadings,
        byId: questions.byId,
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
    return Boolean(record && record.state === "ended" && record.answered);
  }
  return (
    card.held.length > 0 &&
    card.held.every((item) => item.state === "ended" && item.answered)
  );
}
function isStillOpen(
  id: string,
  card: CardReading,
  reading: NonNullable<DeckReadingValue>,
) {
  if (reading.byId) {
    const record = reading.byId.get(id);
    return Boolean(record && record.state !== "ended" && record.next_actor !== null);
  }
  return card.held.some((item) => item.state !== "ended");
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
  if (card.held.some((item) => item.state !== "ended")) return false;
  return waitedIds.every((id) => isAnswered(id, card, reading));
}

function nextWaiting(open: number, reading: NonNullable<DeckReadingValue>) {
  const next = reading.cards.findIndex((card, index) => index > open && card.waiting);
  return next < 0 ? null : next;
}

// Firefox parses `allow-discrete` yet does not animate `display` (bug 1834877,
// browser/browser-support.md); detect via a detached animation without touching the DOM.
const animatesDisplay = () => {
  const probe = document
    .createElement("div")
    .animate([{ display: "block" }, { display: "none" }], 1);
  const supported =
    probe.effect instanceof KeyframeEffect &&
    probe.effect.getKeyframes().some((frame) => "display" in frame);
  probe.cancel();
  return supported;
};

const MoveReason = Schema.Literals(["step", "back", "answer"]);
const Index = Schema.NullOr(Schema.Number);
// A card by its Source `key`, or null for the deck's end.
const Key = Schema.NullOr(Schema.String);
const moveFields = {
  id: Schema.Number,
  reason: MoveReason,
  rapid: Schema.Boolean,
  swipe: Schema.Boolean,
  leavingDisplay: Schema.NullOr(Schema.String),
};
const Move = Schema.Struct({ ...moveFields, next: Key, previous: Key });
// A move as `WatchDeck` lands it, by the cards' places in the deck it draws.
const MoveAt = Schema.Struct({ ...moveFields, next: Index, previous: Index });
export const DeckMessage = UiSchema.TaggedEnum({
  ReadingChanged: {},
  MeasuredHost: {
    rtl: Schema.Boolean,
    openDisplay: Schema.NullOr(Schema.String),
  },
  Revealed: { card: Schema.Number },
  Revised: { before: Schema.Array(Schema.String) },
  Back: {},
  Forward: {},
  Swiped: {},
  Review: {},
  Jump: { card: Index },
  HeldFloor: { floor: Schema.NullOr(Schema.Number) },
  Cooled: { id: Schema.Number },
  EndedMoving: { id: Schema.Number },
  FocusReady: { id: Schema.Number },
  Left: { next: Index },
});
const Msg = DeckMessage;
const Again = Html.ref("Deck.again", "button");
const Forward = Html.ref("Deck.forward", "button");
const End = Html.ref("Deck.end", "div");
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

// Leaves an answered card for the one at `next`, unless the user is in one of its text
// boxes with words they haven't sent. A `leaf-text` empties or closes as it sends, so
// one that holds words has some unsent, which a page's own field doesn't say.
const LeaveCard = Command.make("LeaveDeckCard", { args: { next: Index } }, ({ next }) =>
  Effect.map(findDeck, (deck) => {
    const at = focused();
    const writing =
      at?.matches("leaf-text") &&
      (at as HTMLElementTagNameMap["leaf-text"]).value.trim() &&
      under(at, deck?.host);
    return writing ? Component.noop : Msg.Left({ next });
  }),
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

interface DragState {
  readonly card: HTMLElement;
  readonly id: number;
  readonly x: number;
  readonly y: number;
  t: number;
  dx: number;
  vx: number;
  moving: boolean;
  stays: boolean;
  release: (() => void) | null;
}

const WatchDeck = Mount.makeStream(
  "WatchDeck",
  {
    args: {
      exhibit: Schema.Boolean,
      open: Index,
      waiting: Schema.Boolean,
      move: Schema.NullOr(MoveAt),
      moving: Schema.Boolean,
      floor: Schema.NullOr(Schema.Number),
    },
  },
  (host: HTMLElement, initial, changes) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        const registry = yield* AtomRegistry.AtomRegistry;
        const get: typeof readAtom = (atom) => registry.get(atom);
        return Stream.callback<typeof Msg.Type>((queue) =>
          Effect.gen(function* () {
            const timers = yield* FiberHandle.make();
            const send = (message: typeof Msg.Type) =>
              Queue.offerUnsafe(queue, message);
            const views = viewsOf(host);
            let current = initial;
            let drag: DragState | null = null;
            let intent: ReturnType<typeof retainUserIntent> | undefined;
            let lastFocusedInHost: Element | null = (() => {
              const at = focused();
              return at && under(at, host) ? at : null;
            })();
            let lastBlock = 0;
            let handledMoveId = initial.move?.id ?? 0;
            const noteIntent = () => {
              intent = retainUserIntent({ source: host });
            };
            const clearDrag = () => {
              const active = drag;
              if (!active) return;
              drag = null;
              if (!active.moving) return;
              active.card.style.removeProperty("transition");
              active.card.style.removeProperty("translate");
              active.card.style.removeProperty("rotate");
              active.release?.();
            };
            const slideRunning = () =>
              [...host.children].some(
                (child) =>
                  (child.hasAttribute("data-lf-view") ||
                    child.classList.contains("lf-deck-end")) &&
                  (child
                    .getAnimations?.()
                    .some(
                      (animation) =>
                        animation.playState === "running" ||
                        animation.playState === "paused",
                    ) ??
                    false),
              );
            const needsDisplayHold = !initial.exhibit && !animatesDisplay();
            const reduced = matchMedia("(prefers-reduced-motion: reduce)");
            const measureOpenDisplay = (openIndex: number | null): string | null => {
              if (!needsDisplayHold || reduced.matches) return null;
              const card = cardAt(views.members as readonly HTMLElement[], openIndex);
              if (!card) return "flex";
              const display = getComputedStyle(card).display;
              return display && display !== "none" ? display : "block";
            };
            let lastOpenDisplay = measureOpenDisplay(initial.open);
            const reportHost = (openIndex: number | null) => {
              lastOpenDisplay = measureOpenDisplay(openIndex);
              send(
                Msg.MeasuredHost({
                  rtl: host.matches(":dir(rtl)"),
                  openDisplay: lastOpenDisplay,
                }),
              );
            };
            reportHost(initial.open);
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
                if (initial.exhibit) return controller;
                let width: number | undefined;
                const sizes = sizeObserver(([entry]) => {
                  const inline = entry?.borderBoxSize[0]?.inlineSize;
                  if (inline === undefined) return;
                  if (width !== undefined && inline !== width) {
                    width = inline;
                    lastBlock = 0;
                    send(Msg.HeldFloor({ floor: null }));
                    return;
                  }
                  width = inline;
                  lastBlock = parseFloat(getComputedStyle(host).height) || 0;
                });
                sizes.observe(host);
                signal.addEventListener("abort", () => {
                  sizes.disconnect();
                  clearDrag();
                });
                if (needsDisplayHold)
                  reduced.addEventListener("change", () => reportHost(current.open), {
                    signal,
                  });
                host.addEventListener(
                  "focusin",
                  () => {
                    const at = focused();
                    lastFocusedInHost = at && under(at, host) ? at : null;
                  },
                  { signal, capture: true },
                );
                host.addEventListener(
                  "focusout",
                  (event) => {
                    const related = event.relatedTarget;
                    if (related instanceof Node && under(related, host)) return;
                    const target = event.target;
                    // Keep the last focused node when hiding/inerting the outgoing card drops
                    // DOM focus to `body` before this Mount's `changes` stream runs.
                    if (
                      related === null &&
                      target instanceof Element &&
                      target.closest("[hidden], [inert]")
                    )
                      return;
                    lastFocusedInHost = null;
                  },
                  { signal, capture: true },
                );
                const endSlide = (event: TransitionEvent) => {
                  if (
                    !(event.target instanceof Element) ||
                    event.target.parentElement !== host ||
                    event.propertyName !== "translate"
                  )
                    return;
                  if (event.type === "transitionend") layoutChanged(host);
                  if (current.move && !slideRunning())
                    send(Msg.EndedMoving({ id: current.move.id }));
                };
                host.addEventListener("transitionend", endSlide, { signal });
                host.addEventListener("transitioncancel", endSlide, { signal });
                // A key or edit the user makes while on the deck, heard rather than answered
                // (dom/user-inputs.js), captures intent synchronously before the reading updates.
                const stopKeys = onUserInput((event) => {
                  if (
                    (event.type === "keydown" || event.type === "input") &&
                    event.composedPath().includes(host)
                  )
                    noteIntent();
                });
                signal.addEventListener("abort", stopKeys);
                // The window hears a click before the field in a card that sends at it.
                window.addEventListener(
                  "click",
                  (event) => {
                    if (event.composedPath().includes(host)) noteIntent();
                  },
                  { signal, capture: true },
                );
                host.addEventListener(
                  "pointerdown",
                  (event) => {
                    noteIntent();
                    const { target } = event;
                    // A second finger zooms the page, unless the first has begun a swipe.
                    if (!event.isPrimary) {
                      if (!drag?.moving) drag = null;
                      return;
                    }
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
                    // A box holding more than it shows sideways scrolls under the finger.
                    const path = event.composedPath();
                    if (
                      path
                        .slice(0, path.indexOf(card))
                        .some(
                          (node) => node instanceof Element && userScrollsAcross(node),
                        )
                    )
                      return;
                    drag = {
                      card,
                      id: event.pointerId,
                      x: event.clientX,
                      y: event.clientY,
                      t: event.timeStamp,
                      dx: 0,
                      vx: 0,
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
                      drag.id !== event.pointerId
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
                      drag.card.style.transition = "none";
                      if (drag.card.isConnected) drag.card.setPointerCapture(drag.id);
                      drag.release = hold(host);
                    }
                    const shown = dx > 0 && drag.stays ? 24 * Math.log1p(dx / 24) : dx;
                    drag.vx = (dx - drag.dx) / Math.max(1, event.timeStamp - drag.t);
                    drag.dx = dx;
                    drag.t = event.timeStamp;
                    drag.card.style.translate = `${shown}px`;
                    drag.card.style.rotate = `${shown / 30}deg`;
                  },
                  { signal },
                );
                // The browser takes a sideways drag for any box that may scroll that way,
                // as a table or a code block may, though it has nowhere to scroll.
                host.addEventListener(
                  "touchmove",
                  (event) => {
                    if (drag?.moving) event.preventDefault();
                  },
                  { signal, passive: false },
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
                      clearDrag();
                      send(Msg.Swiped());
                      return;
                    }
                    clearDrag();
                  },
                  { signal },
                );
                const cancel = (event: PointerEvent) => {
                  if (event.pointerType === "touch" && drag?.id === event.pointerId)
                    clearDrag();
                };
                host.addEventListener("pointercancel", cancel, { signal });
                host.addEventListener(
                  "lostpointercapture",
                  (event) => {
                    if (
                      !views.members.some((card) =>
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
            yield* changes.pipe(
              Stream.zipWithPrevious,
              Stream.runForEach(([previous, next]) =>
                Effect.gen(function* () {
                  const before = Option.getOrUndefined(previous);
                  const prevOpen = current.open;
                  current = next;
                  if (prevOpen !== next.open) {
                    clearDrag();
                    if (needsDisplayHold) {
                      const nextDisplay = measureOpenDisplay(next.open);
                      if (nextDisplay !== lastOpenDisplay) reportHost(next.open);
                    }
                  }
                  const move = next.move;
                  if (!move) {
                    if (before?.move) yield* FiberHandle.clear(timers);
                    return;
                  }
                  if (move.id === handledMoveId) return;
                  handledMoveId = move.id;

                  const cards = views.members as readonly HTMLElement[];
                  const previousCard = cardAt(cards, move.previous);
                  const nextCard = cardAt(cards, move.next);
                  const forward = Option.getOrUndefined(yield* refs.lookup(Forward));
                  const end = Option.getOrUndefined(yield* refs.lookup(End));
                  const answered = move.reason === "answer";
                  const active = focused();
                  const droppedFromHost =
                    (!active || active === document.body) && lastFocusedInHost
                      ? lastFocusedInHost
                      : null;
                  if (droppedFromHost) lastFocusedInHost = null;
                  const here = droppedFromHost ?? active;
                  const place = here && placeOf(get, here);
                  const hidden = [previousCard ?? end, nextCard ? undefined : forward];
                  const inside = hidden.some(
                    (node) =>
                      (here !== document.body && under(here, node)) ||
                      under(place, node),
                  );
                  const aimed = answered ? (intent?.() ?? false) : true;
                  intent = undefined;
                  const canMove = retainUserIntent({
                    source: here,
                    available: () => aimed,
                  });
                  const above = host.getBoundingClientRect().top < 0;
                  if (next.moving && !slideRunning())
                    send(Msg.EndedMoving({ id: move.id }));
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

                  yield* views.show(nextCard);
                  const floor = measuredFloor(
                    host,
                    Math.max(next.floor ?? 0, lastBlock),
                  );
                  lastBlock = floor;
                  if (floor !== next.floor) send(Msg.HeldFloor({ floor }));
                  if (inside && under(here, host) && canMove())
                    send(Msg.FocusReady({ id: move.id }));
                  layoutChanged(host);
                  if (above && canMove())
                    scrollIntoView(host, {
                      block: "start",
                    });
                  yield* FiberHandle.run(
                    timers,
                    Effect.sleep(answered ? SETTLE_MS : RAPID_MS).pipe(
                      Effect.tap(() =>
                        Effect.sync(() => {
                          send(Msg.Cooled({ id: move.id }));
                          if (!slideRunning()) send(Msg.EndedMoving({ id: move.id }));
                        }),
                      ),
                    ),
                  );
                }),
              ),
              Effect.forkScoped,
            );
          }),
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
  openDisplay: Schema.NullOr(Schema.String),
  waitedIds: Schema.Array(Schema.String),
  answers: Schema.String,
  move: Schema.NullOr(Move),
  floor: Schema.NullOr(Schema.Number),
  settling: Schema.Boolean,
  cooling: Schema.Boolean,
  moving: Schema.Boolean,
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

function showCard(
  $: DeckStep,
  open: number,
  route: "waiting" | "revealed",
  cards: readonly SourceElement[],
  reading: DeckReadingValue,
) {
  const key = keyAt(cards, open);
  if (key === null || key === $.model.open) return $;
  return $.evolve({
    ...cardState(reading, open),
    open: key,
    defaulted: false,
    move: null,
    settling: false,
    cooling: false,
    moving: false,
  }).run(ShowCards.make({ next: open, route }));
}

function requestMove(
  $: DeckStep,
  cards: readonly SourceElement[],
  open: number | null,
  reading: DeckReadingValue,
  reason: typeof MoveReason.Type = "step",
  swipe = false,
) {
  const next = keyAt(cards, open);
  if (next === $.model.open) return $;
  const rapid = reason !== "answer" && !swipe && $.model.cooling;
  const id = $.model.serial + 1;
  return $.evolve({
    ...cardState(reading, open),
    open: next,
    defaulted: false,
    move: {
      id,
      next,
      previous: $.model.open,
      reason,
      rapid,
      swipe,
      leavingDisplay: rapid ? null : $.model.openDisplay,
    },
    settling: reason === "answer" && next !== null,
    cooling: true,
    moving: !rapid,
    serial: id,
  });
}

// The move one stop back or on from the open card, through the deck's cards and then
// the Summary at index `cards.length`, which `keyAt` names as null. A step past either
// end stays put, and `requestMove` ignores a move to the card already open.
function stepMove(
  $: DeckStep,
  cards: readonly SourceElement[],
  reading: DeckReadingValue,
  direction: 1 | -1,
  swipe = false,
) {
  const at = indexOfKey(cards, $.model.open) ?? cards.length;
  const to = ListNavigation.step(at, cards.length, direction, "none");
  return requestMove($, cards, to, reading, direction < 0 ? "back" : "step", swipe);
}

function followReading(
  $: DeckStep,
  cards: readonly SourceElement[],
  reading: DeckReadingValue,
) {
  const { defaulted, waitedIds, answers } = $.model;
  const open = indexOfKey(cards, $.model.open);
  if (open === null || !reading) return $;
  const current = reading.cards[open];
  if (!current) return $;
  if (defaulted && !current.waiting) {
    const first = firstWaiting(reading);
    if (first !== null) return showCard($, first, "waiting", cards, reading);
  }
  const nextIds = nextWaited(waitedIds, current, reading);
  if (cardSettled(waitedIds, current, reading))
    return $.run(LeaveCard.make({ next: nextWaiting(open, reading) }));
  const latest = answersOf(current.held);
  const waitingChanged = nextIds !== waitedIds;
  if (!defaulted && !waitingChanged && latest === answers) return $;
  return $.evolve({
    defaulted: false,
    waitedIds: [...nextIds],
    answers: latest,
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
    ...(shown !== open && { waitedIds: [], answers: "" }),
    ...(moved || ended
      ? { move: null, settling: false, cooling: false, moving: false }
      : {}),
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
      openDisplay: null,
      waitedIds: [],
      answers: "",
      move: null,
      floor: null,
      settling: false,
      cooling: false,
      moving: false,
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
    Left: ($, { next }) =>
      requestMove($, cardNodesOf($.props.children), next, $.reads.reading, "answer"),
    MeasuredHost: ($, { rtl, openDisplay }) =>
      $.model.rtl === rtl && $.model.openDisplay === openDisplay
        ? $
        : $.evolve({ rtl, openDisplay }),
    Revealed: ($, { card }) =>
      showCard($, card, "revealed", cardNodesOf($.props.children), $.reads.reading),
    Back: ($) => stepMove($, cardNodesOf($.props.children), $.reads.reading, -1),
    Forward: ($) => stepMove($, cardNodesOf($.props.children), $.reads.reading, 1),
    Swiped: ($) => stepMove($, cardNodesOf($.props.children), $.reads.reading, 1, true),
    Review: ($) =>
      requestMove(
        $,
        cardNodesOf($.props.children),
        firstWaiting($.reads.reading) ?? 0,
        $.reads.reading,
        "step",
      ),
    Jump: ($, { card }) => {
      const cards = cardNodesOf($.props.children);
      const open = indexOfKey(cards, $.model.open);
      return requestMove(
        $,
        cards,
        card,
        $.reads.reading,
        card !== null && open !== null && card < open ? "back" : "step",
      );
    },
    HeldFloor: ($, { floor }) => $.evolve({ floor }),
    Cooled: ($, { id }) =>
      $.model.move?.id === id ? $.evolve({ cooling: false, settling: false }) : $,
    EndedMoving: ($, { id }) =>
      $.model.move?.id === id && $.model.moving ? $.evolve({ moving: false }) : $,
    FocusReady: ($, { id }) => {
      if ($.model.move?.id !== id) return $;
      const open = indexOfKey(cardNodesOf($.props.children), $.model.open);
      if (open === null) return $.run(HtmlCommand.focus(Again, noop));
      const reading = $.reads.reading?.cards[open];
      const question = reading?.waiting ?? reading?.held[0]?.id;
      if (question) return $.run(Navigate.make({ to: { work: question } }));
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
    const { floor } = model;
    // The cards the deck holds by their keys, at their places in what it draws.
    const open = indexOfKey(cardNodes, model.open);
    const move = model.move && {
      ...model.move,
      next: indexOfKey(cardNodes, model.move.next),
      previous: indexOfKey(cardNodes, model.move.previous),
    };
    const dir =
      move && !move.rapid
        ? (move.reason === "back" ? -1 : 1) * (model.rtl ? -1 : 1)
        : null;
    const settling = model.settling ? open : null;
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
      const title = inlineText(reading?.cards[index]?.recap?.name);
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

    const moving = dir !== null && model.moving;
    const leaving = moving ? move?.previous : undefined;
    const leavingDisplay = moving ? (move?.leavingDisplay ?? null) : null;
    let cardIndex = 0;
    const authoredCards = (h.props.children ?? []).map((child) => {
      if (!isCardNode(child)) return drawSource(h, child);
      const idx = cardIndex++;
      const isOpen = idx === open;
      const isSettling = idx === settling;
      const tabindex =
        !exhibit && !Object.hasOwn(child.attrs, "tabindex")
          ? "-1"
          : child.attrs.tabindex;
      return drawSource(h, child, {
        attrs: {
          "data-lf-view": "",
          ...(leaving === idx &&
            leavingDisplay && {
              style: `${child.attrs.style ? `${child.attrs.style};` : ""}display: ${leavingDisplay} !important`,
            }),
          hidden: isOpen ? undefined : "",
          inert: isOpen ? undefined : "",
          ...(tabindex !== undefined && { tabindex }),
          "data-lf-deck-settling": isSettling ? "" : undefined,
        },
      });
    });

    const showRecap = open === null || (dir !== null && move?.previous === null);
    const rows =
      showRecap && reading
        ? cardNodes.flatMap((card, index) => {
            const entry = reading.cards[index]?.recap;
            if (!entry) return [];
            return [
              h.li
                .key(card.key)
                .children(
                  h.a
                    .attr("href", entry.href ?? undefined)
                    .children(drawInline(h, entry.name)),
                  h.span
                    .attr("data-lf-voice", entry.voice)
                    .children(drawInline(h, entry.words)),
                ),
            ];
          })
        : [];
    const end = h.div
      .ref(End)
      .attrs(offerAttributes("div", "lf-deck-end"))
      .attr("tabindex", "-1")
      .attr(
        "style",
        leaving === null && leavingDisplay
          ? `display: ${leavingDisplay} !important`
          : undefined,
      )
      .attr("hidden", open === null ? undefined : "")
      .attr("inert", open === null ? undefined : "")
      .attr("data-lf-complete", left === 0 ? "" : undefined)
      .children(
        h.p.children(
          left
            ? `${counted(left, "card")} waiting on me.`
            : reading
              ? "Nothing waiting on me."
              : "",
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
      return root
        .ref(DeckRoot)
        .attr("data-lf-deck-behind", String(Math.min(behind, 2)))
        .attr("data-lf-deck-dir", dir !== null ? String(dir) : undefined)
        .attr(
          "data-lf-deck-answered",
          moving && move?.reason === "answer" ? "" : undefined,
        )
        .attr("data-lf-deck-moving", moving ? "" : undefined)
        .attr("data-lf-deck-swipe", dir !== null && move?.swipe ? "" : undefined)
        .style(floor === null ? {} : { minBlockSize: `${floor}px` })
        .onMount(
          WatchDeck({
            exhibit,
            open,
            waiting: Boolean(open !== null && reading?.cards[open]?.waiting),
            move,
            moving,
            floor,
          }),
        )
        .children(withKeys(h, deckKeys, bar), authoredCards, end);
    });
  },
});

export default defineWidget("lf-deck", Deck);
