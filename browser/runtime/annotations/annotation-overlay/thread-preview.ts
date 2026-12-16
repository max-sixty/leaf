/* Contextual thread preview: an Effect UI card (`MarginCard`) that draws the open thread
   where the reading of where it is drawn puts it in the card
   (records/thread/destination.js, `drawnAtom`), at the place the card keeps for it
   (`CardIntent`, margin-place.js), against the live annotation inventory.

   One Floating UI driver follows this card across conversation changes and stops when the
   card finishes fading out. Only the card's place for the thread (`CardIntent`) is
   stored; which thread record, row, and margin control the card hangs from are derived
   from the live inventory and margin hosts. Keying the card's section by `threadKey` keeps the same thread card
   (records/thread/card.js, `ThreadCard`), transcript scroll position, and DOM focus across pending -> canonical server ID
   upgrades and across revisions that move a quoted thread to another margin row.
   Switching to a different `threadKey` replaces the section cleanly and lands focus once
   via `HtmlCommand.focus`.

   The card opens only on a window wider than a phone's 40rem breakpoint: on a narrower
   one, its thread opens in the floating panel (margin-projection.js, `showPreview`), and
   nothing here places a card for a phone-width window.

   The thread's card owns conversation rendering; comment-placement.js owns the side, frame
   adoption and opening-scroll policy. Floating UI follows the attachment within the
   reading region or viewport, under the chrome; regions clip it at their edges. A scroll
   never closes the card: it leaves with its target and comes back with it. A target hidden
   by the document withholds the card's native draft and focus until it is drawn again.

   As it grows, the card keeps one line of itself still (comment-placement.js, `keeps`):
   what stands over that line grows it up, and what stands under it grows it down. The line
   is the edge the card is attached by (`attachedEdge`): its foot above its subject, so it
   grows up over its transcript and leaves the words the thread is about in view, and its
   top beside or below it. Beside its subject it also rises (`rises`; `size-rises` in
   placement-rules.json): it may outgrow the room below its top, and the window's foot lifts
   it, so an answer arriving stays in view with the turn it answers, and its top stays where
   it stood, so a shorter thread brings it back down. While the user writes words in its
   reply box (readings/user-place.js, `focusPlace`), a card beside its subject keeps the
   top of that box instead (`underReply`): the conversation grows above that line, as above
   its subject, and the words typed grow the card down from it, as a field in the page
   grows, so neither moves the line the draft starts on or the turn it answers. A send
   leaves the box for the thread (records/thread/landing.js, `landSent`), so the card holds
   its top through the send and grows down past the box, keeping still the transcript the
   user was reading; so does the empty box a click's opening leaves the caret in
   (records/thread/focus.js, `openingPart`), and the box a user empties themselves. A
   refusal gives back what the send took: its turn goes, and its words return under the
   refusal's cover (transport/errors.js), which shows no line being typed either, so the
   card holds its top through the refusal too, and the box's top once the user comes back
   to the words. The user chose this over letting the card drop, which moves both its
   edges and slides it out from under the pointer. A message's rewrite, whose field stands
   in the transcript, holds the top
   as well, so the rewrite grows down. Below its subject the card keeps its top even while
   the user writes, so it never grows up over the words it is about. Over its subject it
   keeps its foot while the user writes too. What they type grows the card up, and once the
   card fills the room above those words, the draft takes its room from the transcript. A
   card that already covers those words, as where the window's head holds it over a section
   taller than the window, grows down as the user types instead (comment-placement.js,
   `stood`). Its send gives back the lines the draft took, and its transcript scrolls to
   the sent turn, where a card beside its subject grows down past the box. Nothing else
   chooses the line, whatever the user pressed, and the card remembers no press or send
   (`keptLine`). News at the thread's end shows at once where that line keeps still what
   the user is on, and waits otherwise (`endNewsMoves`; held-news.js, `holds`). A
   pointer resting on Resolve or a message's control is not where the user is, so that
   news may carry the control from under it, as the floating panel's growth does
   (panel/floating-panel.js, the user's choice).

   The user chose this rule as the platform's: CSS scroll anchoring prefers a focused text
   field or the find match as the node it keeps still, and neither it nor Floating UI
   holds a pressed control. Anchoring keeps that node's start, so what grows above the
   field moves the content above it and the field's own growth moves what follows it,
   which is the line the card holds. They asked for a send to grow the card down: holding
   the foot whenever the caret is in the box lifts the whole transcript at each send, and
   an empty box has no typed line to keep still. Rejected: keeping a pressed control under
   the pointer, by remembering each press until the change it caused has fitted, and each
   send until the next words arrive, which ties the card's layout to every gesture's
   lifetime; the attached edge with no exception for typing, under which an answer
   arriving while the user types in a card beside its words waits behind the thread's
   notice, or moves the line they type down; and holding the card's foot while the user
   writes, under which each line the draft gains lifts the head and every turn, and a card
   whose head meets the window's scrolls the turn being answered out of its transcript
   while room shows below it. The rule keeps two other choices: the foot above the
   subject, over keeping a written card's top there, which grows the draft down over its
   subject; and rising beside it for an answer, over keeping a read card's top, which
   scrolls the transcript once the card meets the window's foot and hides the question
   above the answer. Rising ends at the room's height. Past it, the thread keeps the
   user's turn in sight and says New reply at the transcript's foot (thread-card.js), as
   the floating panel does, to unify the two under the user's request for one thread view;
   the user did not pick it.

   A selection holds its placement side, and its width once widened. Wherever it stands a
   card starts at the least width, or, where Send opened it out of the comment box, at the
   box's width, so the comment keeps the lines the box broke it into; the box is as wide as
   its words' longest line, up to the measure (annotation-chrome.css). It widens to the
   measure when a message outgrows that width (`size-width`; comment-placement.js,
   `standsTall`), so it widens at most once, away from the edge its placement holds, which
   keeps room for it (comment-placement.js, `holds`). A long comment widens the card Send
   opens; a long answer widens it as it arrives, carrying what stands at its far edge, its
   controls, or, held by the edge its words end at, its words (`data-lf-widens`;
   browser/AGENTS.md, "Controls stay where the user aims"), or, while the user writes a
   reply, as they send it. A narrower room caps either width, and a card the user carried
   keeps the width it was carried at. The user chose these slim cards, and a box that
   widens with its words, over three rules: a card as wide as its first words, kept while
   it is open, which wraps every answer, however long, in a card 320px wide; a box and
   card at the measure, which stands a short comment in a mostly empty card; and a box
   kept at the least width however much is typed in it. The card's one widening moves its
   controls without a press, which they accept, calling those controls secondary. They
   chose where a message outgrows its width, a block taller than it is wide, over four
   lines, a count that widens far more comments at Send and answers. Another selection
   chooses afresh, from the least width.

   The maintainer approved the user-visible card behavior this module shares with
   `comment-placement.js`: typing-width growth and slim-to-wide card widening
   (`size-width`), split growth around the reply box (`underReply`, `rises`, and
   `comment-placement.js`'s `stood`), and inner `data-bound` block clipping (`room-block`).
   They also chose outward frame expansion for comment-box Send (the card's border, shadow
   and focus ring expand from the comment field around opaque, stationary typed words) and
   smooth reply growth (unfolding arriving turns via `unfoldBlock` in
   `records/thread/transcript.ts`), over both a detached FLIP backdrop (which carried a
   ~1,500-line layer and separate ring/clip bookkeeping) and a fade-and-rise opening stub
   (which blinked and shifted the words the user had just typed); stepping between threads
   (Previous/Next/Resolve) lands without a tween (`browser/AGENTS.md`, "Motion is brief
   and keeps the user oriented"). That approval covers the user-visible outcome, not the
   implementation; a simpler design that preserves the same behavior can replace this
   code.

   Placement changes geometry, never rebuilds contents. Retained state reads hold the
   reader's message and scroll position; another thread opens at its first unread message,
   else its latest, and the thread a comment's Send opened where the box's words stood
   (`showArrival`). A reader at the transcript's end follows it, whatever moves it: a turn
   drawn or growing, as a picture in it loads, or the room the card gives it; a reader
   read back stays where they are (dom/scrolling.js, `followEnd`). The user asked for
   that one keeper over two partial ones: one keeping the end through a change of room,
   and the fit following the growth a reading of the thread draws; growth after a reading,
   such as a picture loading, reaches neither. An answer to the user's own turn instead
   stays the thread's to place (`answering`), by the floating panel's rule: their turn
   stays in sight above it, and New reply stands at the transcript's foot where it runs
   past, or where they had read back. An opening that leaves a reply unread offers Next
   unread on the head line. The thread's card draws both (card.js, answers.js): its
   transcript scrolls itself, its own end follower keeps the reader at the end, and the
   card here tells it it stands each time a placement lands (`FloatingThread`,
   `placements`), and the card
   asks this one, as it decides whether news waits, whether growth at the thread's end
   moves what the user is on (`FloatingThread`, `endNewsMoves`). Landing, Send and stepping may move the reading;
   keepThreadLanding retains their destination through fitting until a newer reading
   gesture or an answer ends that authority. Size is fitted before paint, so a sent reply
   does not grow twice. Margin location and its keyboard ladder own dismissal and target
   landing; the card keeps Send's focus on the thread that received it. */
import {
  Atom,
  Component,
  Effect,
  Equal,
  Html,
  Layer,
  ListNavigation,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { strictRef } from "../../lib/effect-helpers.js";
import {
  moveScrollerBy,
  pageScroller,
  scrollToEnd,
  scrollLimit,
} from "../../dom/scrolling.js";
import {
  type AtomRead,
  createStateAtom,
  invalidate,
  invalidation,
  readAtom,
} from "../../base/state-atom.js";
import { sameFields } from "../../base/snapshot.js";
import { cancelRender, nextRender, sizeObserver } from "../../lib/frame-pass.js";
import { tweenMotion } from "../../dom/motion.js";
import { motionEasing, motionTime } from "../../lib/motion-timing.js";
import { spokenSubject } from "../../base/contribution-model.js";
import { labelWords } from "../../lib/words.js";
import { THREAD_CARD } from "./margin-layout.js";
import { elementBorderFrame } from "../../dom/element-axes.js";
import { focusDestination, onCurrentLocation, focused } from "../../dom/focus.js";
import { holdFocus } from "../../dom/focus-holds.js";
import { tabStops, typesText } from "../../dom/focus-targets.js";
import { inputCount } from "../../dom/user-inputs.js";
import { focusPlace, standingAt } from "../../readings/user-place.js";
import { TEXT_FIELD } from "../../dom/control-selectors.js";
import { keeps, layoutPx } from "../../lib/keeps.js";
import { move } from "../../dom/dom-move.js";
import { enclosingScroller } from "../../readings/scroll-containers.js";
import { declareOffFlowSurface } from "../../readings/off-flow.js";
import { chromeRoot, chromeForeground } from "../../base/chrome.js";
import { drawnThreadsWithId } from "../../records/thread/selectors.js";
import { placedThread } from "../../records/thread/placement.js";
import { scrollToElement } from "../../features/anchor-travel.js";
import { threadIdNamed, threadStateAtom } from "../../records/thread/state.js";
import { seatedThreadsAtom } from "../../records/thread/outlets.js";
import {
  anchorLabel,
  threadHeadingWords,
  threadPassage,
} from "../../records/thread/messages.js";
import { inlineText } from "../../lib/inline.js";
import { coarsePointer } from "../../base/pointer.js";
import {
  attachedEdge,
  cardMeasure,
  cardMinimum,
  COMMENT_GAP,
  commentMarkSpan,
  attachmentClearance,
  commentAttachment,
  commentReference,
  commentBoundary,
  commentPlacement,
  makeRoom,
  standsTall,
} from "./comment-placement.js";
import { markRoom } from "../../readings/mark-room.js";
import { passageBlock, passageGeometry } from "../../readings/resolved-target.js";
import { floatingPlacement, floatingUi, floatingGeometry } from "./floating.js";
import { DRAG_TITLE, surfaceGrip } from "./surface-grip.js";
import {
  renderedOrder,
  renderedUnder,
  under,
  closestAcross,
} from "../../lib/shadow-tree.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import { KeyScopeRows } from "../../dom/keyboard/key-scopes.js";
import type { KeyRow, KeyScope } from "../../dom/keyboard/key-reading.js";
import { threadFocusDestination } from "../../records/thread/focus.js";
import {
  cardsDrawnAtom,
  FloatingThread,
  ThreadCard,
  type ThreadCardEvents,
} from "../../records/thread/card.js";
import type { HeadLine } from "../../records/thread/thread-view.js";
import { dismissReply, replyIsEditing } from "../../records/thread/replies.js";
import { showReturnTurn } from "../../records/thread/reply-landing.js";
import { errorOver } from "../../transport/errors.js";
import { draftIn } from "../../records/draft-editors.js";
import { mountChrome, type ChromeView } from "../../readings/effect-root.js";
import {
  resolveCard,
  type CardIntent,
  type CardOrigin,
  type ResolvedCard,
} from "./margin-place.js";
import type {
  InventoryEntry as Entry,
  createAnnotationInventory,
} from "../../features/annotation-inventory.js";
import type {
  ThreadItem as Item,
  ThreadChoice as Choice,
} from "../../features/margin-model.js";
import type { ThreadRecord } from "../../records/thread/workflow.js";
import type {
  SendFrame as Origin,
  ThreadDrawn,
  ThreadPart,
  ThreadReader,
  createThreadDestinations,
} from "../../records/thread/destination.js";
import type { ThreadPlacements } from "../../records/thread/placement.js";
import type { Side } from "./comment-placement.js";

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null;
const isFunction = (value: unknown): value is (...args: never[]) => unknown =>
  typeof value === "function";

/** Mechanical placement and transcript bookkeeping for one open conversation, keyed by
 *  `threadKey`. Semantic card state lives in the reading of where the open thread is
 *  drawn and the card's place for it (`cardPlace`), and derives via `resolveCard`. */
type PlacementSession = {
  readonly threadKey: string;
  preparing: boolean;
  arriving: boolean;
  sent: Pick<CardOrigin, "fromEnd" | "field" | "width"> | null;
  positionFrame: number;
  positionResult: PromiseWithResolvers<boolean> | null;
  withheldFocus: ReturnType<typeof holdFocus>;
  side: ReturnType<typeof commentPlacement>;
  reading: { input: number; scroll: number } | null;
  width: number | null;
  wide: boolean;
  scroller: Element;
  followed: boolean;
};

type Reading = {
  latest: boolean;
  scroll: number;
  keepTop: boolean;
  transcript: HTMLElement;
};

type ShownCardProps = {
  readonly threadKey: string;
  readonly itemId: string;
  readonly ariaLabel: string;
  readonly grows: boolean;
  // The card's head line: the thread's title and its place in the row it opened from.
  readonly line: HeadLine;
};

type GripBounds = Parameters<typeof surfaceGrip>[0]["bounds"];

const MarginCardProps = Schema.Struct({
  shown: Schema.NullOr(
    Schema.declare((value): value is ShownCardProps => isObject(value)),
  ),
  // Whether the entry the card hangs from stands to be returned to (`cardKeys`).
  opener: Schema.Boolean,
  bounds: strictRef(isFunction),
});
type MarginCardProps = (typeof MarginCardProps)["Type"];

// Where the user stands among the card's tab stops, as its focus last moved: at the
// first, which Shift+Tab leaves for the entry, and at the last, which Tab leaves past it.
const CardEdge = Schema.Struct({ first: Schema.Boolean, last: Schema.Boolean });
type CardEdge = typeof CardEdge.Type;
const AWAY: CardEdge = { first: false, last: false };

const FocusAsk = Schema.Struct({ thread: Schema.String, n: Schema.Number });

const MarginCardModel = Schema.Struct({
  // Keeps the last shown thread inert while the closing opacity transition plays.
  fading: Schema.NullOr(
    Schema.declare((value): value is ShownCardProps => isObject(value)),
  ),
  edge: CardEdge,
  // The latest ask to put the user on the card's thread (`FocusThread`), naming that
  // thread, so a card drawn for it as the ask comes takes the user; none once the card
  // closes or shows another thread.
  focus: Schema.NullOr(FocusAsk),
});

const MarginCardMessage = UiSchema.TaggedEnum({
  Opened: {},
  Closing: {
    snapshot: Schema.declare((value): value is ShownCardProps => isObject(value)),
  },
  FadeFinished: {},
  // The card shows another thread.
  Switched: { threadKey: Schema.String },
  FocusThread: {},
  Stepped: { delta: Schema.Literals([-1, 1]) },
  OpenedInPanel: { id: Schema.String },
  Dismissed: {},
  TypedInput: {},
  FaceResized: {},
  ReplyMoved: {},
  SurfaceDrawn: {},
  GripReady: { placed: strictRef(isFunction) },
  GripDropped: {
    box: Schema.NullOr(Schema.declare((value): value is DOMRect => isObject(value))),
  },
  MovedFocus: { edge: CardEdge },
  PressedKey: { command: Schema.String },
});
type MarginCardMessage = (typeof MarginCardMessage)["Type"];

const MarginCardEvent = UiSchema.TaggedEnum({
  FadedOut: {},
  // The card stopped drawing a thread.
  Left: {},
  // A key asked to leave the card for the entry it hangs from: back onto it, or on past
  // it, as the browser's Tab goes on from there.
  LeftForOpener: { onward: Schema.Boolean },
  // The thread's head line asked for the previous or next thread, for the thread in
  // the panel, or to close the card.
  Stepped: { delta: Schema.Literals([-1, 1]) },
  OpenedInPanel: { id: Schema.String },
  Dismissed: {},
  TypedInput: {},
  FaceResized: {},
  ReplyMoved: {},
  SurfaceDrawn: {},
  GripReady: { placed: strictRef(isFunction) },
  GripDropped: {
    box: Schema.NullOr(Schema.declare((value): value is DOMRect => isObject(value))),
  },
});
type MarginCardEvent = (typeof MarginCardEvent)["Type"];

/** The key scope the card carries, which says the user is in it. */
export const CARD_SCOPE = "margin.card";

// Where `node` stands among the tab stops of `card` (`CardEdge`).
const edgeIn = (card: Element, node: Element | null): CardEdge => {
  if (!node || !under(node, card)) return AWAY;
  const beside = tabStops(card)
    .filter((stop) => stop !== node && !renderedUnder(node, stop))
    .map((stop) => Math.sign(renderedOrder(stop, node)));
  return { first: !beside.includes(-1), last: !beside.includes(1) };
};

// The card's half of its Tab order, which the margin's entry completes
// (`openerRows`): from the card's first stop Shift+Tab goes back onto the entry the card
// hangs from, and from its last Tab goes on past that entry, as though the card stood
// right after it.
const cardKeys = (
  threadKey: string,
  opener: boolean,
  { first, last }: CardEdge,
): KeyScope => ({
  scope: CARD_SCOPE,
  of: threadKey,
  stands: "around",
  title: null,
  rows: [
    {
      command: "margin.card.back",
      keys: ["Shift+Tab"],
      title: "back to the margin entry",
      repeat: true,
      listed: "keys",
      does: opener && first ? "runs" : "unavailable",
    },
    {
      command: "margin.card.onward",
      keys: ["Tab"],
      title: "on past the margin entry",
      native: true,
      repeat: true,
      listed: "keys",
      does: opener && last ? "runs" : "unavailable",
    },
  ],
});

// Owns where focus stands among the card's stops, reply-row location tracking, and the
// opacity fade-out wait on `<aside>`. Reopening while fading replaces `currentFade` and
// cancels completion.
const CardSurfaceMount = Mount.makeStream(
  "MarginCard.surface",
  { args: { fading: Schema.Boolean } },
  (preview: HTMLElement, _args, changes) =>
    Stream.callback<MarginCardMessage>((queue) =>
      Effect.gen(function* () {
        let currentFade: Animation | null = null;
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const moved = (node: Element | null) =>
              Queue.offerUnsafe(
                queue,
                MarginCardMessage.MovedFocus({ edge: edgeIn(preview, node) }),
              );
            moved(focused(readAtom));
            const stopLocation = onCurrentLocation((node, cause, left) => {
              moved(node);
              if (
                node &&
                under(node, preview) &&
                closestAcross(node, ".lf-thread-reply") &&
                cause !== "return" &&
                cause !== "drop"
              )
                Queue.offerUnsafe(queue, MarginCardMessage.ReplyMoved());
              const row =
                left && under(left, preview) && closestAcross(left, ".lf-thread-reply");
              if (row && !(node && under(node, row)))
                Queue.offerUnsafe(queue, MarginCardMessage.ReplyMoved());
            });
            const onInput = () =>
              Queue.offerUnsafe(queue, MarginCardMessage.TypedInput());
            preview.addEventListener("input", onInput);
            return () => {
              currentFade = null;
              preview.removeEventListener("input", onInput);
              stopLocation();
            };
          }),
          (stop) => Effect.sync(() => stop()),
        );
        yield* Stream.runForEach(changes, ({ fading }) =>
          Effect.sync(() => {
            currentFade = null;
            Queue.offerUnsafe(queue, MarginCardMessage.SurfaceDrawn());
            if (!fading) return;
            delete preview.dataset.lfThreadPlacement;
            const fade = preview.hidden
              ? null
              : preview
                  .getAnimations?.()
                  .find(
                    (played) =>
                      played instanceof CSSTransition &&
                      played.transitionProperty === "opacity",
                  );
            if (!fade) {
              Queue.offerUnsafe(queue, MarginCardMessage.FadeFinished());
              return;
            }
            currentFade = fade;
            const done = () => {
              if (currentFade !== fade) return;
              currentFade = null;
              Queue.offerUnsafe(queue, MarginCardMessage.FadeFinished());
            };
            fade.finished.then(done, done);
          }),
        ).pipe(Effect.forkScoped);
      }),
    ),
);

const CardGripMount = Mount.makeStream(
  "MarginCard.grip",
  { args: { bounds: strictRef(isFunction) } },
  (grip: HTMLElement, args) =>
    Stream.callback<MarginCardMessage>((queue) =>
      Effect.gen(function* () {
        const surface = grip.parentElement;
        if (!surface) return;
        const carry = yield* Effect.acquireRelease(
          Effect.sync(() =>
            surfaceGrip({
              surface,
              grip,
              bounds: args.bounds as GripBounds,
              dropped: (box) =>
                Queue.offerUnsafe(queue, MarginCardMessage.GripDropped({ box })),
            }),
          ),
          (bound) => Effect.sync(() => bound.stop()),
        );
        Queue.offerUnsafe(queue, MarginCardMessage.GripReady({ placed: carry.placed }));
      }),
    ),
);

const ObserveFaceMount = Mount.makeStream("MarginCard.face", {}, (face: HTMLElement) =>
  Stream.callback<void>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const observer = sizeObserver(() => Queue.offerUnsafe(queue, undefined));
        observer.observe(face);
        return observer;
      }),
      (observer) => Effect.sync(() => observer.disconnect()),
    ).pipe(Effect.asVoid),
  ),
);

const MarginCard = Html.component({
  name: "MarginCard",
  props: MarginCardProps,
  model: MarginCardModel,
  message: MarginCardMessage,
  events: MarginCardEvent,
}).make({
  init: () => ({ fading: null, edge: AWAY, focus: null }),
  onPropsChange: (props, previous) => {
    if (props.shown === null && previous.shown !== null)
      return MarginCardMessage.Closing({ snapshot: previous.shown });
    if (props.shown !== null && previous.shown === null)
      return MarginCardMessage.Opened();
    if (
      props.shown &&
      previous.shown &&
      props.shown.threadKey !== previous.shown.threadKey
    )
      return MarginCardMessage.Switched({ threadKey: props.shown.threadKey });
    return undefined;
  },
  update: {
    Opened: ($) => $.evolve({ fading: null }),
    Closing: ($, { snapshot }) =>
      $.evolve({ fading: snapshot, focus: null }).emit(MarginCardEvent.Left()),
    Switched: ($, { threadKey }) =>
      $.model.focus === null || $.model.focus.thread === threadKey
        ? $.model
        : $.evolve({ focus: null }),
    FadeFinished: ($) =>
      $.props.shown !== null || $.model.fading === null
        ? $.model
        : $.evolve({ fading: null }).emit(MarginCardEvent.FadedOut()),
    FocusThread: ($) => {
      const shown = $.props.shown;
      return shown
        ? $.evolve({
            focus: (was) => ({ thread: shown.threadKey, n: (was?.n ?? 0) + 1 }),
          })
        : $.model;
    },
    Stepped: ($, { delta }) => $.emit(MarginCardEvent.Stepped({ delta })),
    OpenedInPanel: ($, { id }) => $.emit(MarginCardEvent.OpenedInPanel({ id })),
    Dismissed: ($) => $.emit(MarginCardEvent.Dismissed()),
    TypedInput: ($) => $.emit(MarginCardEvent.TypedInput()),
    FaceResized: ($) => $.emit(MarginCardEvent.FaceResized()),
    ReplyMoved: ($) => $.emit(MarginCardEvent.ReplyMoved()),
    SurfaceDrawn: ($) => $.emit(MarginCardEvent.SurfaceDrawn()),
    GripReady: ($, { placed }) => $.emit(MarginCardEvent.GripReady({ placed })),
    GripDropped: ($, { box }) => $.emit(MarginCardEvent.GripDropped({ box })),
    MovedFocus: ($, { edge }) =>
      Equal.equals(edge, $.model.edge) ? $.model : $.evolve({ edge }),
    // A press the card's keys still offer.
    PressedKey: ($, { command }) => {
      const { shown, opener } = $.props;
      const row = shown
        ? cardKeys(shown.threadKey, opener, $.model.edge).rows.find(
            (one) => one.command === command,
          )
        : undefined;
      return row?.does === "runs"
        ? $.emit(
            MarginCardEvent.LeftForOpener({ onward: command === "margin.card.onward" }),
          )
        : $.model;
    },
  },
  view: (h, model) => {
    const shown = h.props.shown;
    const active = shown ?? model.fading;
    const fading = shown === null && model.fading !== null;
    return h.aside
      .attr("id", THREAD_CARD)
      .class("lf-ui lf-margin-preview")
      .attr("part", "card")
      .attr("role", "dialog")
      .attr("aria-label", active?.ariaLabel ?? undefined)
      .attr("data-lf-scroll-host", "margin-thread")
      .attr("hidden", active === null ? "" : undefined)
      .attr("inert", fading ? "" : undefined)
      .attr("data-lf-grows", shown?.grows ? "" : undefined)
      .attr(KEY_SCOPE, CARD_SCOPE)
      .onMount(CardSurfaceMount({ fading }))
      .children(
        shown
          ? KeyScopeRows(h, {
              key: "keys",
              props: { scope: cardKeys(shown.threadKey, h.props.opener, model.edge) },
              onEmit: {
                Pressed: ({ command }) => MarginCardMessage.PressedKey({ command }),
              },
            })
          : null,
        h.div
          .key("grip")
          .class("lf-ui lf-surface-grip")
          .attr("title", DRAG_TITLE)
          .onMount(CardGripMount({ bounds: h.props.bounds })),
        h.div
          .key("face")
          .class("lf-margin-preview-card")
          .attr("data-lf-focus-face", "over")
          .onMount(
            ObserveFaceMount().pipe(Mount.map(() => MarginCardMessage.FaceResized())),
          )
          .children(
            h.div.class("lf-margin-preview-list").children(
              active
                ? h.section
                    .key(active.threadKey)
                    .class("lf-margin-thread")
                    .attr("data-lf-margin-entry", active.itemId)
                    .children(
                      h.div.class("lf-margin-thread-body").children(
                        ThreadCard(h, {
                          key: active.threadKey,
                          props: {
                            thread: active.threadKey,
                            surface: "margin",
                            folded: false,
                            line: active.line,
                            region: "margin-thread",
                            focus: model.focus,
                          },
                          onEmit: (event: ThreadCardEvents) => {
                            switch (event._tag) {
                              case "Stepped":
                                return MarginCardMessage.Stepped({
                                  delta: event.delta,
                                });
                              case "OpenedInPanel":
                                return MarginCardMessage.OpenedInPanel({
                                  id: event.id,
                                });
                              case "Dismissed":
                                return MarginCardMessage.Dismissed();
                              case "ReplyChanged":
                                return MarginCardMessage.ReplyMoved();
                              default:
                                return undefined;
                            }
                          },
                        }),
                      ),
                    )
                : null,
            ),
          ),
      );
  },
});

// A margin card's reply box.
const REPLY_BOX = `.lf-thread-reply ${TEXT_FIELD}`;

// Where a reading region cuts the card, inward from each of its edges.
const CUT_EDGES = [
  "--lf-cut-top",
  "--lf-cut-right",
  "--lf-cut-bottom",
  "--lf-cut-left",
];

const THREAD_SIDES = { right: "right", left: "left", bottom: "below", top: "above" };

function cardAriaLabel(entry: Entry, item: Item) {
  const passage = threadPassage(item.thread);
  const quoted = passage
    ? inlineText(anchorLabel(passage, item.thread.root.about))
    : null;
  const title = labelWords(quoted || inlineText(entry.title));
  return `Thread for ${spokenSubject(title)}`;
}

export function createThreadPreview({
  inventory,
  inventoryAtom,
  controlFor,
  placedAt = placedThread,
  openPageThread,
  openInPanel,
  onClose,
  drawn,
  opening,
}: {
  inventory: ReturnType<typeof createAnnotationInventory>;
  inventoryAtom: Atom.Atom<readonly Entry[]>;
  controlFor: (
    get: AtomRead,
    entry: Entry,
    options: { accompanies: boolean },
  ) => Element | null;
  placedAt?: ThreadPlacements["placedAt"];
  openPageThread: ReturnType<typeof createThreadDestinations>["openPageThread"];
  openInPanel: (id: string) => unknown;
  onClose: (closed: CardIntent | null) => void;
  // Where the open thread is drawn (records/thread/destination.js, `drawnAtom`), which
  // says which thread the card shows.
  drawn: (get: AtomRead) => ThreadDrawn | null;
  // The opening the card's own acts change: a card shown for no route records its
  // thread, a step to the next thread at its passage moves it on, and a close lets it go.
  opening: Pick<
    ReturnType<typeof createThreadDestinations>,
    "record" | "advance" | "release"
  >;
}) {
  // Where the card stands for the thread the opening puts in it (margin-place.js,
  // `CardIntent`): the row and index it stands at, and how it was opened, kept for the
  // thread it was set for while the card draws it. Which thread the card shows is the
  // reading's (`drawn`); everything about its live entry, thread record, and opener
  // control derives from the inventory.
  const cardPlace = createStateAtom<CardIntent | null>(null, { equals: sameFields });
  const shownCardAtom: Atom.Atom<ResolvedCard | null> = Atom.make((get) => {
    const at = drawn(get);
    const place = get(cardPlace.atom);
    return at?.at === "card" && place?.threadKey === at.key
      ? resolveCard(place, get(inventoryAtom), get(seatedThreadsAtom))
      : null;
  });
  const cardAway = createStateAtom(false);
  const { targetFor, entryPoint, entryPlace } = inventory;
  // What the card shows now, which its own acts read.
  const shownNow = () => readAtom(shownCardAtom);
  const previewOpen = () => shownNow() !== null;
  const selection = (get: AtomRead): ResolvedCard | null => get(shownCardAtom);
  const openerControl = (get: AtomRead): Element | null => {
    const shown = get(shownCardAtom);
    if (!shown) return null;
    const control = controlFor(get, shown.entry, {
      accompanies: shown.intent.accompanies,
    });
    return control?.isConnected ? control : null;
  };
  const visibleOpener = (get: AtomRead): Element | null => {
    const control = openerControl(get);
    return control?.checkVisibility() ? control : null;
  };

  let session: PlacementSession | null = null;
  let dismiss = () => {};
  let carryPlaced: (() => void) | null = null;
  // Tells the open card's thread that a placement of the card has landed (card.ts,
  // `FloatingThread`, `placements`): the latest card's, as one closing fades out
  // beside it.
  let stood: (() => void) | null = null;
  const placements = Stream.callback<void>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const tell = () => Queue.offerUnsafe(queue, undefined);
        stood = tell;
        return tell;
      }),
      (tell) =>
        Effect.sync(() => {
          if (stood === tell) stood = null;
        }),
    ).pipe(Effect.asVoid),
  );
  // The open card's transcript, which its thread draws (card.ts).
  const transcriptOf = () =>
    previewList?.querySelector<HTMLElement>(
      ".lf-margin-thread .lf-page-thread .lf-thread-transcript",
    ) ?? null;

  // Moved as the card's own nodes change, as it is built and as it is shown or made
  // inert to fade out, so a reading of its tab stops or of the thread it draws asks
  // them again; its thread's card moves its own (card.ts, `cardsDrawnAtom`).
  const cardDrawn = invalidation();
  const cardStops = (get: AtomRead, root: Element) => {
    get(cardDrawn);
    get(cardsDrawnAtom);
    return tabStops(root);
  };
  const stopsBeside = (get: AtomRead, root: Element, at: Element, side: number) =>
    cardStops(get, root).filter(
      (stop) =>
        stop !== at &&
        !renderedUnder(at, stop) &&
        Math.sign(renderedOrder(stop, at)) === side,
    );
  const onOpener = (get: AtomRead) => {
    const control = openerControl(get);
    return control !== null && focused(get) === control;
  };

  // Constant-footprint WAAPI outward expansion for comment-box Send (`session.sent.field`).
  type RunningMotion = {
    outer: Animation;
    inner: Animation | null;
    scrollH: number;
    width: number;
  };
  let running: RunningMotion | null = null;
  const clearMotion = () => {
    if (!running) return;
    const { outer, inner } = running;
    running = null;
    outer.cancel();
    inner?.cancel();
  };
  const isMoving = () => running !== null;
  const contentScrollH = () =>
    (previewList?.scrollHeight ?? 0) + (transcriptOf()?.scrollHeight ?? 0);
  const cardMotion = {
    suspendForFit(roomH: number) {
      if (!running || !preview) return;
      if (
        Math.abs(contentScrollH() - running.scrollH) <= 1 &&
        Math.abs(elementBorderFrame(preview).width - running.width) <= 1 &&
        elementBorderFrame(preview).height <= roomH + 0.5
      )
        return;
      clearMotion();
    },
    play(card: DOMRect, scaleY: number, from: DOMRect) {
      clearMotion();
      if (!preview || !face || !previewList) return;
      const toH = elementBorderFrame(face).height;
      const listH = elementBorderFrame(previewList).height;
      if (toH <= 0 || listH <= 0) return;
      const dTop = Math.max(0, (from.top - card.top) / scaleY);
      const dBot = Math.max(0, (card.bottom - from.bottom) / scaleY);
      const fromH = toH - dTop - dBot;
      if (fromH <= 0 || dTop + dBot < 1) return;
      const scrollH = contentScrollH();
      const width = elementBorderFrame(preview).width;
      const restTop = Number.parseFloat(getComputedStyle(previewList).marginTop) || 0;
      const duration = motionTime("--lf-motion-box-resize", face);
      const easing = motionEasing("--lf-motion-ease", face);
      const outer = tweenMotion(
        face,
        [
          {
            height: `${fromH}px`,
            maxHeight: "none",
            marginTop: `${dTop}px`,
            marginBottom: `${dBot}px`,
            overflow: "clip",
          },
          {
            height: `${toH}px`,
            maxHeight: "none",
            marginTop: "0px",
            marginBottom: "0px",
            overflow: "clip",
          },
        ],
        { duration, easing },
        (finished) => {
          if (running?.outer === finished) running = null;
        },
      );
      if (!outer) return;
      const inner = tweenMotion(
        previewList,
        [
          { flexShrink: 0, height: `${listH}px`, marginTop: `${restTop - dTop}px` },
          { flexShrink: 0, height: `${listH}px`, marginTop: `${restTop}px` },
        ],
        { duration, easing },
      );
      running = { outer, inner, scrollH, width };
    },
    cancel: clearMotion,
    active: isMoving,
  };

  function stepPreviewThread(step: -1 | 1) {
    const shown = readAtom(shownCardAtom);
    if (!shown) return;
    const threadItems = shown.choice.items;
    const next = ListNavigation.step(shown.index, threadItems.length - 1, step, "none");
    const item = threadItems[next];
    if (next === shown.index || !item) return;
    dismissReply(shown.threadKey);
    void openPageThread(item.thread.id);
  }

  const gripBounds: GripBounds = () => commentBoundary({ scroller: session?.scroller });
  const sameShown = (a: ShownCardProps | null, b: ShownCardProps | null) =>
    a === b ||
    (a !== null &&
      b !== null &&
      a.threadKey === b.threadKey &&
      a.itemId === b.itemId &&
      a.ariaLabel === b.ariaLabel &&
      a.grows === b.grows &&
      a.line.index === b.line.index &&
      a.line.count === b.line.count &&
      sameFields(a.line.title, b.line.title));
  const cardPropsAtom: Atom.Atom<MarginCardProps> = Atom.make((get) => {
    const shown = get(shownCardAtom);
    return {
      shown: shown && {
        threadKey: shown.threadKey,
        itemId: shown.item.id,
        ariaLabel: cardAriaLabel(shown.entry, shown.item),
        grows: Boolean(shown.intent.origin),
        line: {
          title: threadHeadingWords(get, shown.item.thread),
          index: shown.index,
          count: shown.choice.items.length,
        },
      },
      opener: shown !== null && openerControl(get) !== null,
      bounds: gripBounds,
    };
  }).pipe(
    Atom.withEquality<MarginCardProps>(
      (a, b) => a.opener === b.opener && sameShown(a.shown, b.shown),
    ),
  );

  const host = document.createElement("div");
  host.className = "lf-margin-card-host";
  let cardView: ChromeView<MarginCardMessage> | null = null;
  let preview: HTMLElement | null = null;
  let face: HTMLElement | null = null;
  let previewList: HTMLElement | null = null;
  let placementDriver: ReturnType<typeof floatingPlacement> | null = null;

  const shadowReach = () => {
    const style = getComputedStyle(preview!);
    const drop = Number.parseFloat(style.getPropertyValue("--lf-raise-3-drop")) || 0;
    const blur = Number.parseFloat(style.getPropertyValue("--lf-raise-3-blur")) || 0;
    return drop + 2 * blur;
  };

  const autoUpdates = new WeakMap<
    Awaited<ReturnType<typeof floatingUi>>["autoUpdate"],
    (
      ref: Parameters<Awaited<ReturnType<typeof floatingUi>>["autoUpdate"]>[0],
      fl: HTMLElement,
      upd: () => void,
      opts: { ancestorScroll: false },
    ) => () => void
  >();
  const cardAutoUpdate = (
    base: Awaited<ReturnType<typeof floatingUi>>["autoUpdate"],
  ) => {
    let wrapped = autoUpdates.get(base);
    if (!wrapped) {
      wrapped = (ref, fl, upd, opts) => {
        const stopAuto = base(ref, fl, upd, { ...opts, elementResize: false });
        const context = "contextElement" in ref ? ref.contextElement : ref;
        const refSizes = context instanceof Element ? sizeObserver(() => upd()) : null;
        if (context instanceof Element && refSizes) refSizes.observe(context);
        return () => {
          refSizes?.disconnect();
          stopAuto();
        };
      };
      autoUpdates.set(base, wrapped);
    }
    return wrapped;
  };

  // The entry's half of the card's Tab order (`cardKeys`), which the margin reports with
  // its own keys: on the entry the card hangs from, Tab goes into the card, and
  // Shift+Tab goes on back past it where the card stands just before the entry in the
  // document's order, as the browser's own Shift+Tab goes on from there.
  const openerRows = (get: AtomRead): KeyRow[] => {
    const does = get(shownCardAtom) && onOpener(get) ? "runs" : "unavailable";
    return [
      {
        command: "margin.card.enter",
        keys: ["Tab"],
        title: "into the thread card",
        repeat: true,
        listed: "keys",
        does,
      },
      {
        command: "margin.card.over",
        keys: ["Shift+Tab"],
        title: "back past the thread card",
        native: true,
        repeat: true,
        listed: "keys",
        does,
      },
    ];
  };
  const pressOpener = (command: string) => {
    if (!preview) return;
    if (command === "margin.card.enter") {
      const [target] = tabStops(preview);
      if (target) focusDestination(target, "step");
      return;
    }
    const opener = openerControl(readAtom);
    const before = opener && stopsBeside(readAtom, chromeRoot, opener, -1).at(-1);
    if (command === "margin.card.over" && under(before, preview))
      focusDestination(preview, "return");
  };

  // A placement lands in the microtasks after the Effect UI draw commits, before paint.
  const placedThreadPreview = (active: PlacementSession) => {
    active.positionResult ??= Promise.withResolvers();
    void (cardView?.committed() ?? Promise.resolve()).then(() => {
      if (session === active) placeNow(active);
    });
    return active.positionResult.promise;
  };
  function placeNow(active: PlacementSession, delivered = false) {
    cancelRender(active.positionFrame);
    active.positionFrame = 0;
    return placeThreadPreview(delivered);
  }
  const standingThreadPreview = () => {
    const active = session;
    if (
      !active ||
      !preview ||
      !placementDriver ||
      preview.hasAttribute("data-lf-carried") ||
      !placementDriver.resized()
    )
      return null;
    active.positionResult ??= Promise.withResolvers();
    const { promise } = active.positionResult;
    return placeNow(active) ? promise : null;
  };

  function forgetThreadPreviewPlacement(
    active: PlacementSession,
    clearHeightCap = false,
  ) {
    placementDriver?.supersede();
    cancelRender(active.positionFrame);
    active.positionFrame = 0;
    active.side.forget();
    if (clearHeightCap) preview?.style.removeProperty("max-height");
    if (active === session) cardAway.set(false);
  }
  function retireSession() {
    carryPlaced?.();
    const active = session;
    session = null;
    if (!active) return;
    active.positionResult?.resolve(false);
    cancelRender(active.positionFrame);
    placementDriver?.supersede();
    preview?.style.removeProperty("visibility");
  }

  function keptLine(side: Side) {
    const active = focused(readAtom);
    const typing = Boolean(
      active && under(active, preview) && typesText(active) && focusPlace(),
    );
    const words = typing
      ? closestAcross(active, ".lf-thread-reply")?.querySelector(TEXT_FIELD)
      : null;
    const writing =
      typing &&
      Boolean(words && "value" in words && words.value) &&
      !errorOver(readAtom, words && draftIn(words));
    const beside = side === "left" || side === "right";
    const line: "top" | "foot" | "line" =
      writing && beside ? "line" : attachedEdge(side);
    return { line, typing, writing, beside };
  }

  const underReply = () =>
    previewList
      ?.querySelector(".lf-thread-reply .lf-compose-field")
      ?.getBoundingClientRect().height ?? 0;

  function endNewsMoves(active: PlacementSession) {
    const { side } = active.side.capture();
    if (!side) return false;
    const { line } = keptLine(side);
    const focusedNode = focused(readAtom);
    const at = focusedNode && under(focusedNode, preview) ? focusPlace() : null;
    const inReply = Boolean(at && closestAcross(standingAt(at), ".lf-thread-reply"));
    return line !== "top"
      ? !inReply
      : inReply && replyIsEditing(readAtom, active.threadKey);
  }

  function measureThreadCard(
    room: number,
    cap: number,
    reading: Reading | null,
    active: PlacementSession,
    thread: ThreadRecord,
    delivered: boolean,
    ownLine: boolean,
  ) {
    const cardEl = preview!;
    if (delivered && cardEl.style.getPropertyValue("width") !== layoutPx(room)) {
      scheduleThreadPreviewPosition();
      return cardEl.getBoundingClientRect().height;
    }
    cardEl.style.setProperty("width", layoutPx(room));
    const transcript = transcriptOf();
    const height = elementBorderFrame(cardEl).height;
    if (reading?.keepTop && transcript)
      cap = Math.min(
        cap,
        height + Math.max(0, scrollLimit(transcript) - reading.scroll),
      );
    const worn = parseFloat(cardEl.style.getPropertyValue("max-height"));
    const scrolls = (box: Element | null) =>
      Boolean(box && box.scrollHeight > box.clientHeight + 0.5);
    const overflow = [transcript, ...previewList!.querySelectorAll(REPLY_BOX)].some(
      scrolls,
    );
    const fits = !(worn >= 0) || cap < height - 0.5 || (overflow && cap > height + 0.5);
    const wornShare = parseFloat(
      transcript?.style.getPropertyValue("max-height") ?? "",
    );
    const share =
      ownLine && transcript && scrolls(transcript)
        ? Math.max(0, cap - (height - elementBorderFrame(transcript).height))
        : null;
    const shares =
      share === null ? wornShare >= 0 : !(Math.abs(wornShare - share) < 0.5);
    if (delivered) {
      if (fits || shares) scheduleThreadPreviewPosition();
    } else {
      if (fits) cardEl.style.setProperty("max-height", layoutPx(cap));
      if (shares)
        transcript?.style.setProperty(
          "max-height",
          share === null ? "" : layoutPx(share),
        );
    }
    if (reading?.latest) showArrival(active, thread, reading.transcript);
    return cardEl.getBoundingClientRect().height;
  }

  function showArrival(
    active: PlacementSession,
    thread: ThreadRecord,
    transcript: HTMLElement,
  ) {
    if (!active.sent) return showReturnTurn(transcript, thread);
    scrollToEnd(transcript);
    moveScrollerBy(transcript, -active.sent.fromEnd);
  }

  function threadCardCluster(entry: Entry, control: Element) {
    const row = control.closest("[data-lf-margin-for]") ?? control;
    if (row.checkVisibility()) return row;
    return entryPlace(entry) ?? row;
  }

  function threadCardPlace(entry: Entry, thread: ThreadRecord, control: Element) {
    const target = targetFor(entry);
    const point = entryPoint(entry);
    if (!target) {
      const near = clusterClearance(threadCardCluster(entry, control));
      const { element: cluster, extent } = near;
      return {
        element: cluster,
        place: {
          ...near,
          contextNode: cluster,
          geometry: floatingGeometry([cluster]),
          row: extent.top,
          firstRow: extent.top,
          lastRow: extent.top,
          column: null,
          direction: "ltr" as const,
          margin: null,
          scroller: enclosingScroller(cluster),
        },
      };
    }
    const placed = placedAt(readAtom, thread.id);
    const words = !point && thread.anchor?.quote ? passageGeometry(placed) : null;
    const place = commentAttachment({
      target,
      point,
      passage: words && { ...words, whole: Boolean(passageBlock(placed)) },
    });
    return { element: place?.element ?? target, place };
  }

  function threadCardClearance(entry: Entry, control: Element) {
    const target = targetFor(entry);
    return target
      ? attachmentClearance(target, entryPoint(entry))
      : clusterClearance(threadCardCluster(entry, control));
  }
  function clusterClearance(cluster: Element) {
    const box = cluster.getBoundingClientRect();
    return {
      element: cluster,
      clear: box,
      extent: box,
      room: markRoom(cluster, box, COMMENT_GAP, commentMarkSpan()),
    };
  }

  /** @param delivered a size-observer delivery asked for it (`measureThreadCard`) */
  function placeThreadPreview(delivered = false) {
    const active = session;
    const shown = readAtom(shownCardAtom);
    const control = openerControl(readAtom);
    const cardEl = preview;
    const listEl = previewList;
    const driver = placementDriver;
    if (
      !active ||
      !shown ||
      active.threadKey !== shown.threadKey ||
      !control ||
      !cardEl ||
      !listEl ||
      !driver
    )
      return false;
    const { entry } = shown;
    const thread = shown.item.thread;
    const placement = driver.begin();
    let reading: Reading | null = null;
    const stillCurrent = () =>
      session === active &&
      driver.current(placement) &&
      Boolean(openerControl(readAtom));
    const { element, place } = threadCardPlace(entry, thread, control);
    const watch = (ui: Awaited<ReturnType<typeof floatingUi>>) =>
      driver.watch(
        element,
        {
          contextElement: element,
          getBoundingClientRect: () => {
            const liveShown = readAtom(shownCardAtom);
            const liveControl = openerControl(readAtom);
            const box =
              (liveShown &&
                liveControl &&
                threadCardPlace(liveShown.entry, liveShown.item.thread, liveControl)
                  .place?.clear) ??
              element.getBoundingClientRect();
            return new DOMRect(box.left, box.top, box.width, box.height);
          },
        },
        cardAutoUpdate(ui.autoUpdate),
        ui.getOverflowAncestors,
      );
    if (!place) {
      const withhold = () => {
        if (cardEl.style.visibility !== "hidden") {
          active.withheldFocus = holdFocus(cardEl);
          cardEl.style.visibility = "hidden";
        }
        cardAway.set(true);
        void floatingUi().then((ui) => stillCurrent() && watch(ui));
      };
      const target = targetFor(entry);
      if (target && !target.isConnected) {
        cancelRender(active.positionFrame);
        active.positionFrame = nextRender(() => {
          active.positionFrame = 0;
          if (!stillCurrent()) return;
          if (target.isConnected) placeThreadPreview();
          else withhold();
        });
      } else withhold();
      return false;
    }
    const boundary = commentBoundary({
      scroller: place.scroller,
      at: { x: place.column ?? place.extent.left, y: place.row },
    });
    active.scroller = place.scroller;
    if (!boundary.width || !boundary.height) {
      void floatingUi().then((ui) => stillCurrent() && watch(ui));
      return false;
    }
    const { scroller } = boundary;
    const seat = active.side.choose({
      clear: place.clear,
      room: place.room,
      row: place.row,
      column: place.column,
      extent: place.extent,
      boundary,
      scroller,
      element: place.element,
      context: place.contextNode,
      coarse: coarsePointer.matches,
    });
    const { side, fresh, opening } = seat;
    void floatingUi()
      .then((ui) => {
        if (!stillCurrent()) return null;
        const held = keptLine(side);
        const line = seat.adopted ? attachedEdge(side) : held.line;
        const rises = !seat.adopted && line === "top" && held.beside;
        keeps(preview, "data-lf-rises", line !== "top" || rises ? "" : null);
        const { reference, placement, middleware, plane } = seat.options(ui, {
          clear: place.clear,
          extent: place.extent,
          room: place.room,
          row: place.row,
          firstRow: place.firstRow,
          lastRow: place.lastRow,
          column: place.column,
          direction: place.direction,
          margin: place.margin,
          boundary,
          fit({ width, height, stood, scale, stationary }) {
            if (!stillCurrent()) return;
            cardMotion.suspendForFit(Math.max(stood, height));
            const priorReading =
              active.reading?.input === inputCount() ? active.reading : null;
            const list = transcriptOf();
            reading ??= list && {
              scroll: priorReading?.scroll ?? list.scrollTop,
              keepTop: stationary && !fresh && line === "top" && !held.typing,
              latest: active.arriving,
              transcript: list,
            };
            if (fresh) active.width = null;
            const carried = (active.width ?? Infinity) / scale.x;
            const narrow = Math.min(
              Math.max(cardMinimum(), active.sent?.width ?? 0),
              cardMeasure(),
              width,
              carried,
            );
            const room = () =>
              active.wide ? Math.min(cardMeasure(), width, carried) : narrow;
            const outgrown = () =>
              !held.writing &&
              standsTall(cardEl.querySelectorAll(".lf-msg-text:not([hidden] *)"));
            const stoodNarrow = Math.abs(cardEl.offsetWidth - narrow) < 0.5;
            if (!active.wide && stoodNarrow && outgrown()) active.wide = true;
            const measure = () =>
              measureThreadCard(
                room(),
                Math.max(stood, height),
                reading,
                active,
                thread,
                delivered,
                line === "line",
              );
            let fitted = measure();
            if (!active.wide && !stoodNarrow && outgrown()) {
              active.wide = true;
              fitted = measure();
            }
            keeps(
              preview,
              "data-lf-widens",
              room() === narrow && narrow < cardMeasure() ? "" : null,
            );
            if (
              opening &&
              (side === "top" || side === "bottom") &&
              makeRoom(
                side,
                () => {
                  const liveShown = readAtom(shownCardAtom);
                  const liveControl = openerControl(readAtom);
                  return (
                    session === active &&
                    liveShown &&
                    liveControl &&
                    threadCardClearance(liveShown.entry, liveControl)
                  );
                },
                fitted,
                boundary,
                scroller,
              )
            ) {
              active.side.scrolled();
              placeThreadPreview();
            }
          },
          keeps: line,
          under: underReply,
          rises,
        });
        watch(ui);
        return driver.position(
          ui.computePosition,
          commentReference(place, reference),
          { placement, middleware },
          plane,
          place.element,
        );
      })
      .then((position) => {
        if (!position || !stillCurrent()) return;
        active.arriving = false;
        active.reading = null;
        // The card's thread fits its answer to where it now stands, every placement,
        // since the card's content may have changed with the draw before it.
        stood?.();
        const { scale } = active.side.landed(position);
        const anew = !active.followed;
        if (anew) active.followed = true;
        const region = boundary.cut;
        const reach = region ? shadowReach() : 0;
        driver.stand(position);
        carryPlaced?.();
        keeps(cardEl, "data-lf-thread-placement", THREAD_SIDES[side]);
        const card = driver.clientBox(position);
        if (anew && active.sent) cardMotion.play(card, scale.y, active.sent.field);
        cardEl.style.removeProperty("visibility");
        if (region) {
          const cuts = {
            "--lf-cut-top": (region.top - card.top) / scale.y,
            "--lf-cut-right": (card.right - region.right) / scale.x,
            "--lf-cut-bottom": (card.bottom - region.bottom) / scale.y,
            "--lf-cut-left": (region.left - card.left) / scale.x,
          };
          for (const [edge, cut] of Object.entries(cuts))
            cardEl.style.setProperty(edge, layoutPx(Math.max(cut, -reach)));
        } else for (const edge of CUT_EDGES) cardEl.style.removeProperty(edge);
        active.withheldFocus?.();
        active.withheldFocus = null;
        cardAway.set(card.bottom <= boundary.top || card.top >= boundary.bottom);
        active.positionResult?.resolve(true);
        active.positionResult = null;
      })
      .catch((error) => {
        if (stillCurrent()) close();
        throw error;
      });
    return true;
  }

  function scheduleThreadPreviewPosition() {
    const active = session;
    if (!active || active.positionFrame || preview?.hasAttribute("data-lf-carried"))
      return;
    active.positionFrame = nextRender(() => {
      active.positionFrame = 0;
      if (session === active) placeThreadPreview();
    });
  }

  function startSession(key: string, origin: CardOrigin | null): PlacementSession {
    cardMotion.cancel();
    retireSession();
    const created: PlacementSession = {
      threadKey: key,
      preparing: false,
      arriving: true,
      sent: origin
        ? { fromEnd: origin.fromEnd, field: origin.field, width: origin.width }
        : null,
      positionFrame: 0,
      positionResult: null,
      withheldFocus: null,
      side: commentPlacement(),
      reading: null,
      width: null,
      wide: false,
      scroller: pageScroller,
      followed: false,
    };
    session = created;
    cardAway.set(false);
    preview?.style.removeProperty("width");
    preview?.style.removeProperty("max-height");
    if (origin) created.side.adopt(origin);
    return created;
  }

  function show({
    entry,
    choice,
    threadItem = null,
    origin = null,
    accompanies = false,
    forced = false,
    disclosed = false,
    prepare = null,
    reader,
  }: {
    entry: Entry;
    choice: Choice;
    threadItem?: string | null;
    origin?: Origin | null;
    accompanies?: boolean;
    forced?: boolean;
    disclosed?: boolean;
    prepare?: (() => Element | null) | null;
    // The reader a route or the card's own opening asked for, which the card records
    // as the opening it shows; none where the opening already puts the thread in the
    // card, as Leaf moving it back does (records/thread/destination.js, `carry`).
    reader?: ThreadReader | undefined;
  }) {
    const items = choice.items;
    const selectedIndex = Math.max(
      0,
      items.findIndex((item) => item.id === threadItem),
    );
    const selected = items[selectedIndex] ?? items[0];
    const selectedKey = selected.thread.key;
    const prevIntent = shownNow()?.intent ?? null;
    const beforeControl =
      openerControl(readAtom) ?? controlFor(readAtom, entry, { accompanies });
    const carryOpener = beforeControl !== null && focused(readAtom) === beforeControl;
    const sameThread = session !== null && session.threadKey === selectedKey;
    const active = sameThread ? session! : startSession(selectedKey, origin);
    const nextIntent: CardIntent = {
      threadKey: selectedKey,
      entryKey: entry.key,
      index: selectedIndex,
      accompanies,
      forced,
      disclosed,
      origin: sameThread ? (prevIntent?.origin ?? origin) : origin,
    };
    active.preparing = true;
    let preparedControl: Element | null;
    try {
      Atom.batch(() => {
        if (reader !== undefined) opening.record(selectedKey, reader);
        cardPlace.set(nextIntent);
      });
      preparedControl = prepare ? prepare() : openerControl(readAtom);
    } finally {
      active.preparing = false;
    }
    if (session !== active) return null;
    const rowChanged = prevIntent !== null && prevIntent.entryKey !== entry.key;
    const liveControl = preparedControl ?? openerControl(readAtom);
    if (sameThread && (liveControl !== beforeControl || rowChanged)) {
      forgetThreadPreviewPlacement(active, rowChanged);
    }
    if (carryOpener && liveControl && liveControl !== beforeControl)
      focusDestination(liveControl, "return");
    if (!liveControl?.isConnected) {
      close();
      return null;
    }
    const list = transcriptOf();
    active.reading = list && { input: inputCount(), scroll: list.scrollTop };
    return placedThreadPreview(active);
  }

  /** Updates the open card's intent (or keeps it when equal) and repositions it after
   *  the Effect UI commit. */
  function setIntent(
    next: CardIntent,
    {
      resetPlacement = false,
      clearHeightCap = false,
    }: { resetPlacement?: boolean; clearHeightCap?: boolean } = {},
  ) {
    const shown = shownNow();
    const sameThread = session !== null && session.threadKey === next.threadKey;
    const active = sameThread ? session! : startSession(next.threadKey, next.origin);
    if (sameThread) {
      const list = transcriptOf();
      active.reading = list && { input: inputCount(), scroll: list.scrollTop };
      if (resetPlacement || clearHeightCap)
        forgetThreadPreviewPlacement(active, clearHeightCap);
    }
    // A step to another thread at the passage moves the opening on to it.
    Atom.batch(() => {
      if (shown && shown.threadKey !== next.threadKey)
        opening.advance(shown.threadKey, next.threadKey);
      cardPlace.set(next);
    });
    void (cardView?.committed() ?? Promise.resolve()).then(() => {
      if (session === active) placeThreadPreview();
    });
  }

  function focusThread() {
    void cardView?.send(MarginCardMessage.FocusThread());
  }

  // The card closing lets the thread it shows go (records/thread/destination.js,
  // `release`); one the reading moved elsewhere, as the floating panel or a seat taking
  // it, retires only the card's own place, as the card stops drawing it (`Left`).
  function close() {
    const closed = cardPlace.peek();
    if (!closed) return;
    const showing = previewOpen();
    cardMotion.cancel();
    retireSession();
    Atom.batch(() => {
      cardPlace.set(null);
      if (showing) opening.release(closed.threadKey);
    });
    onClose(closed);
  }

  function focusTarget(name: string, { part = null }: { part?: ThreadPart } = {}) {
    if (!previewList) return null;
    const id = threadIdNamed(name, readAtom(threadStateAtom));
    const thread = drawnThreadsWithId(previewList, id)[0];
    return thread ? threadFocusDestination(thread, { part, message: name }) : null;
  }

  // The card's thread reads the margin's growth rule as it decides (card.ts,
  // `FloatingThread`).
  const FloatingCard = Component.provide(
    MarginCard,
    Layer.succeed(FloatingThread, {
      endNewsMoves: () => (session ? endNewsMoves(session) : false),
      placements,
    }),
  );

  function mount(onDismiss: () => void) {
    dismiss = onDismiss;
    const view = mountChrome(FloatingCard, host, cardPropsAtom, {
      onEmit: (event) => {
        switch (event._tag) {
          case "LeftForOpener": {
            const target = visibleOpener(readAtom);
            if (target) focusDestination(target, event.onward ? "return" : "step");
            break;
          }
          // The reading moved the card's thread elsewhere (`close`).
          case "Left":
            if (!previewOpen()) close();
            break;
          case "FadedOut":
            if (!previewOpen()) {
              placementDriver?.stop();
              if (preview)
                for (const edge of CUT_EDGES) preview.style.removeProperty(edge);
            }
            invalidate(cardDrawn);
            break;
          case "Stepped":
            stepPreviewThread(event.delta);
            break;
          // The panel takes the thread, and the card goes as the reading moves it.
          case "OpenedInPanel":
            openInPanel(event.id);
            break;
          case "Dismissed":
            dismiss();
            break;
          case "TypedInput":
            cardMotion.cancel();
            break;
          case "FaceResized": {
            const active = session;
            if (
              !active ||
              !preview?.hasAttribute("data-lf-thread-placement") ||
              preview.hasAttribute("data-lf-carried") ||
              cardMotion.active()
            )
              return;
            placeNow(active, true);
            break;
          }
          case "ReplyMoved":
            scheduleThreadPreviewPosition();
            break;
          case "SurfaceDrawn":
            invalidate(cardDrawn);
            break;
          case "GripReady":
            carryPlaced = event.placed as () => void;
            break;
          case "GripDropped": {
            const active = session;
            if (!active) return;
            if (event.box) {
              active.width = event.box.width;
              active.side.adopt({
                box: event.box,
                placement: { ...active.side.capture(), moved: true },
              });
            }
            cardMotion.cancel();
            placeThreadPreview();
            break;
          }
        }
      },
    });
    const cardEl = host.firstElementChild as HTMLElement;
    const cardFace = cardEl.lastElementChild as HTMLElement;
    const cardList = cardFace.firstElementChild as HTMLElement;
    cardView = view;
    preview = cardEl;
    face = cardFace;
    previewList = cardList;
    placementDriver = floatingPlacement({
      floating: cardEl,
      update: () => scheduleThreadPreviewPosition(),
    });
    declareOffFlowSurface(cardEl, {
      standing: standingThreadPreview,
      bringBack: (behavior) => {
        const shown = readAtom(shownCardAtom);
        return scrollToElement(
          (shown ? entryPlace(shown.entry) : null) ?? openerControl(readAtom),
          behavior,
          "nearest",
        );
      },
    });
    move(chromeRoot, host, chromeForeground);
  }

  return {
    get element() {
      return preview;
    },
    isOpen: previewOpen,
    intent: () => shownNow()?.intent ?? null,
    // The thread the card holds a place for, read through `get`.
    placeFor: (get: AtomRead) => get(cardPlace.atom)?.threadKey ?? null,
    preparing: () => Boolean(session?.preparing),
    selection,
    opener: openerControl,
    // The card's visible thread while open and in view, which commands read through `get`
    // (`threadAt`), as the card draws it.
    accompanied: (get: AtomRead) => {
      const shown = get(shownCardAtom);
      if (!shown || !previewList || get(cardAway.atom)) return null;
      get(cardDrawn);
      get(cardsDrawnAtom);
      return (
        [...drawnThreadsWithId(previewList, shown.threadId)].find(
          (thread) => thread.getBoundingClientRect().height > 0,
        ) ?? null
      );
    },
    openerRows,
    pressOpener,
    show,
    setIntent,
    focusThread,
    close,
    place: () => placeThreadPreview(),
    schedulePosition: scheduleThreadPreviewPosition,
    focusTarget,
    thread: () => previewList?.querySelector<HTMLElement>(".lf-page-thread") ?? null,
    replying: () =>
      under(focused(readAtom), preview) &&
      Boolean(closestAcross(focused(readAtom), REPLY_BOX)),
    hasPlacement: () => {
      const shown = readAtom(shownCardAtom);
      const control = openerControl(readAtom);
      return Boolean(
        shown &&
        control &&
        threadCardPlace(shown.entry, shown.item.thread, control).place,
      );
    },
    mount,
  };
}
