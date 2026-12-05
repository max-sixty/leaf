/* Contextual thread preview: a card with a nested conversation lifetime.

   One Floating UI driver follows this card across conversation changes and stops
   when the card closes. Each selected conversation owns its originating control,
   reading region, pending placement, and growth out of the comment box Send
   replaced (`sent`). Replacing it retires that work before margin
   preparation can synchronously render again.
   A retained refresh preserves the selection's reading and draft continuity.
   Margin disclosure remains the margin's; selection records only whether a walk
   opened a cluster so its end can return that disclosure.

   The card opens only on a window wider than a phone's 40rem breakpoint: on a narrower
   one, its thread opens in the floating panel (margin-projection.js, `showPreview`), and
   nothing here places a card for a phone-width window.

   ThreadView owns conversation rendering; comment-placement.js owns the side,
   frame adoption and opening-scroll policy. Floating UI follows the attachment within
   the reading region or viewport, under the chrome; regions clip it at their edges. A
   scroll never closes the card: it leaves with its target and comes back with it. A
   target hidden by the document withholds the card's native draft and focus until it
   is drawn again.

   As it grows, the card keeps one line of itself still (comment-placement.js,
   `keeps`): what stands over that line grows it up, and what stands under it grows it
   down. The line is the edge the card is attached by (`attachedEdge`): its foot above
   its subject, so it grows up over its transcript and leaves the words the thread is
   about in view, and its top beside or below it. Beside
   its subject it also rises (`rises`; `size-rises` in placement-rules.json): it may
   outgrow the room below its top, and the window's foot lifts it, so an answer
   arriving stays in view with the turn it answers, and its top stays where it stood,
   so a shorter thread brings it back down. While the user writes words in its reply
   box (readings/user-place.js, `focusPlace`), a card beside its subject keeps the top of that
   box instead (`underReply`): the conversation grows
   above that line, as above its subject, and the words typed grow the card down from
   it, as a field in the page grows, so neither moves the line the draft starts on or
   the turn it answers. A send leaves the box for the thread (records/thread/landing.js,
   `landSent`), so the card holds its top through the send and grows down past the
   box, keeping still the transcript the user was reading; so does the empty box a
   click's opening leaves the caret in (records/thread/focus.js, `openingPart`), and the box
   a user empties themselves. A refusal gives back what the send took: its turn goes,
   and its words return under the refusal's cover (transport/errors.js), which shows no line
   being typed either, so the card holds its top through the refusal too, and the
   box's top once the user comes back to the words. The user chose this over letting
   the card drop, which moves both its edges and slides it out from under the
   pointer. A message's rewrite, whose field stands in the transcript, holds the top
   as well, so the rewrite grows down. Below its subject the card keeps its top even
   while the user writes, so it never grows up over the words it is about. Over its
   subject it keeps its foot while the user writes too. What they type grows the card
   up, and once the card fills the room above those words, the draft takes its room
   from the transcript. A card that already covers those words, as where the window's
   head holds it over a section taller than the window, grows down as the user types
   instead (comment-placement.js, `stood`). Its send gives back the lines the draft
   took, and its transcript scrolls to the sent turn, where a card beside its subject
   grows down past the box.
   Nothing else chooses the line, whatever the user pressed, and the card remembers no
   press or send (`keptLine`). News at the thread's end shows at once where that line
   keeps still what the user is on, and waits otherwise (`endNewsMoves`;
   thread-card.js, `newsMoves`). A pointer resting on Resolve or a message's control is
   not where the user is, so that news may carry the control from under it, as the
   floating panel's growth does (panel/floating-panel.js, the user's choice).

   The user chose this rule as the platform's: CSS scroll anchoring
   prefers a focused text field or the find match as the node it keeps still, and
   neither it nor Floating UI holds a pressed control. Anchoring keeps that node's
   start, so what grows above the field moves the content above it and the field's
   own growth moves what follows it, which is the line the card holds. They asked for
   a send to grow the card down: holding the foot whenever the caret is in the box
   lifts the whole transcript at each send, and an empty box has no typed line to keep
   still. Rejected: keeping a pressed
   control under the pointer, by remembering each press until
   the change it caused has fitted, and each send until the next words arrive, which
   ties the card's layout to every gesture's lifetime; the attached edge with no
   exception for typing, under which an answer arriving while the user types in a card
   beside its words waits behind the thread's notice, or moves the line they type
   down; and holding the card's foot while the user writes, under which each line the
   draft gains lifts the head and every turn, and a card whose head meets the
   window's scrolls the turn being answered out of its transcript while room shows
   below it. The rule
   keeps two other choices: the foot above the subject, over keeping a
   written card's top there, which grows the draft down over its subject; and rising
   beside it for an answer, over keeping a read card's top, which scrolls
   the transcript once the card meets the window's foot and hides the question above the
   answer. Rising ends at the room's height. Past it, the thread keeps the user's turn
   in sight and says New reply at the transcript's foot (thread-card.js), as the
   floating panel does, to unify the two under the
   user's request for one thread view; the user did not pick it.

   A selection holds its placement side, and its width once widened. Wherever it stands
   a card starts at the least width, or, where Send opened it out of the comment box, at
   the box's width, so the comment keeps the lines the box broke it into; the box is
   as wide as its words' longest line, up to the measure (annotation-chrome.css). It
   widens to the measure when a message outgrows that width (`size-width`;
   comment-placement.js, `standsTall`), so it widens at most once, away from the edge
   its placement holds, which keeps room for it (comment-placement.js, `holds`). A long
   comment widens the card Send opens; a long answer widens it as it arrives, carrying
   what stands at its far edge, its controls, or, held by the edge its words end at,
   its words
   (`data-lf-widens`; browser/AGENTS.md, "Controls stay where the user aims"), or,
   while the user writes a reply, as they send it. A narrower room caps either width,
   and a card the user carried keeps the width it was carried at. The user chose these slim
   cards, and a box that widens with its words, over three rules: a card as wide as its
   first words, kept while it is open, which wraps every answer, however long, in a
   card 320px wide; a box and card at the measure, which stands a short comment in a
   mostly empty card; and a box kept at the least width however much is typed in it.
   The card's one widening moves its controls without a press, which they accept,
   calling those controls secondary. They chose where a message outgrows its width, a
   block taller than it is wide, over four lines, a count that widens far more
   comments at Send and answers. Another selection chooses afresh, from the least
   width. Floating UI supplies room from the held edge; native
   grid tracks share it between transcript and reply, growing to their words before
   scrolling. Reply continuity retains removed turns as flexible space and lets the
   transcript yield writing room without losing the visible lines. Rejected: holding
   the transcript's height as a `min-height` while writing in a top-held card, which
   locked a full card's reply box to one line and clipped its first line as soon as a
   draft wrapped.

   The maintainer approved the user-visible card behavior this module shares with
   `comment-placement.js`: typing-width growth and slim-to-wide card widening
   (`size-width`), split growth around the reply box (`underReply`, `rises`, and
   `comment-placement.js`'s `stood`), and inner `data-bound` block clipping
   (`room-block`). They also chose outward frame expansion for comment-box Send (the
   card's border, shadow and focus ring expand from the comment field around opaque,
   stationary typed words) and smooth frame expansion for card reply sends, over both a
   detached FLIP backdrop (which carried a ~1,500-line layer and separate ring/clip
   bookkeeping) and a fade-and-rise opening stub (which blinked and shifted the words the
   user had just typed); stepping between threads (Previous/Next/Resolve) lands without
   a tween (`browser/AGENTS.md`, "Motion is brief and keeps the user oriented"). That
   approval covers the user-visible outcome, not the implementation; a simpler design
   that preserves the same behavior can replace this code.

   Placement changes geometry, never rebuilds contents. Retained state reads hold the
   reader's message and scroll position; another thread opens at its first unread
   message, else its latest, and the thread a comment's Send opened where the box's
   words stood (`showArrival`).
   A reader at the transcript's end follows it, whatever moves it: a turn drawn or
   growing, as a picture in it loads, or the room the card gives it; a reader read back
   stays where they are (dom/scrolling.js, `followEnd`). The user asked for that one keeper
   over two partial ones: one keeping the end through a change of
   room, and the fit following the growth a reading of the thread draws; growth after a
   reading, such as a picture loading, reaches neither. An answer to the user's own turn
   instead stays the thread's to place (`answering`), by the floating panel's rule: their
   turn stays in sight above it, and New reply stands at the transcript's foot where it
   runs past, or where they had read back. An opening that leaves a reply unread offers
   Next unread on the head line. The thread draws both (thread-card.js): the card names
   its transcript as the box scrolling the thread, and tells the thread it stands each
   time a placement lands (`settled`). Landing, Send and stepping may move the reading;
   keepThreadLanding retains their destination through fitting until a newer reading
   gesture or an answer ends that authority. Size is fitted before paint, so a sent reply
   does not grow twice. Margin location and its keyboard ladder own dismissal
   and target landing; the card keeps Send's focus on the thread that received it.

   Resolve moves the card on to the next open thread at its passage, the one after the
   resolved thread in the card's count ("1/3"), else the one before, and stands the user
   on it, so the page never moves. Where its passage holds no other thread, the card
   moves on to one on another passage of the same target, the one a keyboard arrival at
   the target shows (margin-projection.js, `showNextAtTarget`); at a target with no other
   thread the card closes, and a user who was in it is let go beside the target, as the
   card's Escape does, so nothing stands where the card stood. Landing that user on the
   target instead raised the empty comment box that rests beside a focused target
   (composing/surface.js, `restFab`) in the card's place, and the thread read as giving
   way to a new comment rather than as done. A user who resolved with `r` while standing
   on the target stays on it, and the box rests there as at any target they stand on:
   their `r` settled the thread beside them and left their place to them, which may be
   an ask still waiting on its answer, and Escape is the key that lets go of a place.
   Undo opens the
   thread again in the card where it was resolved (records/undo.js, the page's reader).
   The user chose this
   over closing the card onto its passage whatever else stands there, which
   leaves the card and the floating panel doing different things, and over moving on to
   the next open thread on the page, as the panel does, which scrolls the page under the
   user after each Resolve.

   A step to another thread at the passage, by Resolve, Previous or Next, places the card
   afresh, so a shorter thread brings it back beside its passage, with the controls on
   its head line. The user chose this over keeping the frame it stood
   in, which holds ✓ under a pointer resolving several threads in a row but takes a
   placement rule and a press hold of its own, and still moves ✓ on a card above its
   subject. */
import {
  followEnd,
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
import { Atom } from "/vendor/effect-ui.js";
import { tweenMotion } from "../../dom/motion.js";
import { motionEasing, motionTime } from "../../lib/motion-timing.js";
import { spokenSubject } from "../../base/contribution-model.js";
import { labelWords } from "../../lib/words.js";
import { THREAD_CARD } from "./margin-layout.js";
import { elementBorderFrame } from "../../dom/element-axes.js";
import { focusDestination, onCurrentLocation, focused } from "../../dom/focus.js";
import { holdFocus } from "../../dom/focus-holds.js";
import { inputCount, tabStops, typesText } from "../../dom/focus-targets.js";
import { openLayer } from "../../dom/focus-layers.js";
import { focusPlace, standingAt } from "../../readings/user-place.js";
import { TEXT_FIELD } from "../../dom/control-selectors.js";
import { closeControl } from "../../dom/widget-elements.js";
import { el } from "../../lib/elements.js";
import { offerAction } from "../../lib/controls.js";
import { keeps, keepsHidden, keepsText, layoutPx } from "../../lib/keeps.js";
import { setChildren } from "../../dom/dom-children.js";
import { move } from "../../dom/dom-move.js";
import { registerReadingRegion } from "../../readings/reading-regions.js";
import { enclosingScroller } from "../../readings/scroll-containers.js";
import { declareOffFlowSurface } from "../../readings/off-flow.js";
import { chromeRoot, chromeForeground } from "../../base/chrome.js";
import { drawnThreadsWithId } from "../../records/thread/selectors.js";
import { placedThread } from "../../records/thread/placement.js";
import { scrollToElement } from "../../features/anchor-travel.js";
import { threadIdNamed, threadStateAtom } from "../../records/thread/state.js";
import { threadKey } from "../../state/thread/model.js";
import {
  anchorLabel,
  releaseAuthoredUnder,
  threadHeadingWords,
  threadPassage,
} from "../../records/thread/messages.js";
import { coarsePointer } from "../../base/pointer.js";
import {
  attachedEdge,
  cardMeasure,
  cardMinimum,
  COMMENT_GAP,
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
import { surfaceGrip } from "./surface-grip.js";
import {
  renderedOrder,
  renderedUnder,
  under,
  closestAcross,
} from "../../lib/shadow-tree.js";
import { keys } from "../../dom/keyboard/scopes.js";
import { retainUserIntent } from "../../dom/user-intent.js";
import { threadFocusDestination } from "../../records/thread/focus.js";
import { claimSeatReplies, pruneThreadSeat } from "../../records/thread/inline.js";
import {
  dismissReply,
  releaseReplies,
  replyIsEditing,
} from "../../records/thread/replies.js";
import { IN_PANEL } from "../../records/thread/threads-in-panel.js";
import {
  keepThreadLanding,
  showReturnTurn,
} from "../../records/thread/reply-landing.js";
import { errorOver } from "../../transport/errors.js";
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
  ThreadPart,
  createThreadDestinations,
} from "../../records/thread/destination.js";
import type { BoxExtent, EndKeeper } from "../../dom/scrolling.js";
import type { ViewOutlets } from "../../records/thread/thread-card.js";
import type { renderMarginThread as renderMarginThreadView } from "../../records/thread/inline.js";
import type { ThreadPlacements } from "../../records/thread/placement.js";
import type { Side } from "./comment-placement.js";

type Selection = {
  entry: Entry;
  choice: Choice;
  threadItem: string;
  control: Element | null;
  accompanies: boolean;
  forced: boolean;
  disclosed: boolean;
};
type Session = Selection & {
  item: Item;
  preparing: boolean;
  arriving: boolean;
  sent: Pick<Origin, "fromEnd" | "field" | "width"> | null;
  away: boolean;
  positionFrame: number;
  positionResult: PromiseWithResolvers<boolean> | null;
  withheldFocus: ReturnType<typeof holdFocus>;
  transcript: HTMLElement | null;
  settled: (() => void) | null;
  answering: (() => boolean) | null;
  placesEnd: ((before: BoxExtent) => boolean) | null;
  bar: ((recount?: boolean) => void) | null;
  stopRegion: (() => void) | null;
  end: EndKeeper | null;
  side: ReturnType<typeof commentPlacement>;
  reading: { input: number; scroll: number } | null;
  itemView: { node: HTMLElement; body: HTMLElement } | null;
  width: number | null;
  wide: boolean;
  scroller: Element;
  followed: boolean;
};
// What the open card shows, with the session holding its work.
type Shown = Readonly<Selection & { item: Item; session: Session }>;
type Reading = {
  latest: boolean;
  scroll: number;
  keepTop: boolean;
  transcript: HTMLElement;
};

// A margin card's reply box.
const REPLY_BOX = `.lf-thread-reply ${TEXT_FIELD}`;

// Where a reading region cuts the card, inward from each of its edges.
const CUT_EDGES = [
  "--lf-cut-top",
  "--lf-cut-right",
  "--lf-cut-bottom",
  "--lf-cut-left",
];

export function createThreadPreview({
  inventory,
  renderMarginThread,
  placedAt = placedThread,
  openPageThread,
  openInPanel,
  onClose,
}: {
  inventory: ReturnType<typeof createAnnotationInventory>;
  renderMarginThread: (
    host: HTMLElement,
    thread: ThreadRecord,
    outlets: ViewOutlets,
  ) => ReturnType<typeof renderMarginThreadView>;
  placedAt?: ThreadPlacements["placedAt"];
  openPageThread: ReturnType<typeof createThreadDestinations>["openPageThread"];
  openInPanel: (id: string) => unknown;
  onClose: (selection: Selection | null) => void;
}) {
  // What the open card shows, one value each time that changes (`reselect`): it opens,
  // closes, moves to another entry or thread, or hangs from another control. A row
  // asking whether the user is on the entry the card hangs from reads it through `get`
  // (`onOpener`, `atCardEdge`), as it reads where the user is.
  const showing = createStateAtom<Shown | null>(null, { equals: sameFields });
  // The open card's session, else null.
  const current = () => showing.peek()?.session ?? null;
  // What the open card shows, else null.
  const selection = (get: AtomRead): Selection | null => get(showing.atom);
  const publish = (session: Session | null) =>
    showing.set(
      session &&
        Object.freeze({
          session,
          entry: session.entry,
          choice: session.choice,
          item: session.item,
          threadItem: session.threadItem,
          control: session.control,
          accompanies: session.accompanies,
          forced: session.forced,
          disclosed: session.disclosed,
        }),
    );
  // Changes what `session` shows, and where it is the open card's, what the card shows.
  const reselect = (
    session: Session,
    selected: Partial<Pick<Shown, keyof Selection | "item">>,
  ) => {
    Object.assign(session, selected);
    if (session === current()) publish(session);
  };
  // The thread the open card shows.
  const shownThreadAtom = Atom.make((get) => get(showing.atom)?.item.thread.id ?? null);
  // Whether the open card stands away from what it discusses, scrolled past its place,
  // which what the card accompanies reads through `get` (`accompanied`).
  const cardAway = createStateAtom(false);
  const { targetFor, entryPoint, entryPlace } = inventory;
  // The card is the margin's, as the cluster it hangs from is, rather than a layer over
  // the page: a top-layer popover made every press on the page a light dismissal and
  // tiered the keyboard over it, so being on the passage it discusses took it down.
  // It shows while the user is at its target (`followCurrentLocation`).
  const preview = el("aside", "lf-ui lf-margin-preview");
  preview.id = THREAD_CARD;
  // A public part a theme restyles (`layer.chrome_restyle`), its ground inside it.
  preview.setAttribute("part", "card");
  preview.hidden = true;
  preview.setAttribute("role", "dialog");
  const previewOpen = () => current() !== null;
  const previewClose = closeControl({
    name: "Dismiss thread view",
    className: "lf-margin-preview-close",
  });
  const previewNav = el("span", "lf-margin-preview-nav");
  const previewPosition = el("span", "lf-margin-preview-position");
  const previewPrevious = offerAction(
    "symbol",
    "lf-margin-preview-step",
    "Previous thread",
    { action: "previous" },
  );
  const previewNext = offerAction("symbol", "lf-margin-preview-step", "Next thread", {
    action: "next",
  });
  previewNav.append(previewPrevious, previewPosition, previewNext);
  // The card's own controls name themselves to focus's identity (records/carry.js, `focusKey`),
  // so a return to the card, a reload's included, puts the user back on the one they
  // were on. Close dismisses the card, as the panel's Close doesn't, so its key is its
  // own, and a return that opens the thread in the panel lands on the thread.
  previewClose.setAttribute("data-lf-carry", "dismiss");
  previewPrevious.setAttribute("data-lf-carry", "previous");
  previewNext.setAttribute("data-lf-carry", "next");
  // Open in panel moves the card's thread into the floating panel's view of it, which
  // reads a long thread wider than the card's room beside the column, and chooses the
  // panel for the threads after it (panel/panel-thread-controller.ts, `openThread`), which its
  // preview says. The card closes, so one thread stands open, and the view's Show on page comes
  // back. It is the card's press that moves its thread (`lf-thread-move`,
  // records/thread/selectors.js), which `p` presses (records/thread/landing.js).
  const previewOpenInPanel = offerAction(
    "symbol",
    "lf-margin-preview-expand lf-thread-move",
    undefined,
    { action: "open-in-panel" },
  );
  previewOpenInPanel.setAttribute("data-lf-carry", "expand");
  previewOpenInPanel.lfPreview = () => ({ detail: [`${IN_PANEL} from now on`] });
  // The card's head line: the thread's title, then its notice of held news and Next
  // unread, Previous and Next, Open in panel, the thread's Resolve or Reopen, and Close.
  // It stands in the thread, above its messages (annotation-chrome.css), which draws it
  // with its own parts among the card's controls (thread-card.js, `CardOutlets`, `line`).
  // The title says what the floating panel's view of the thread says over it
  // (`previewItemNode`).
  const previewList = el("div", "lf-margin-preview-list");
  // The body of the thread the card shows, whose seat goes when it draws another.
  let shownBody: HTMLElement | null = null;
  let dismiss = () => {};
  // Carried by its grip, the card stands where the user drops it, relative to what it is
  // about, at the width it was carried at, until its placement chooses afresh.
  const carry = surfaceGrip({
    surface: preview,
    bounds: () => commentBoundary({ scroller: current()?.scroller }),
    dropped(box) {
      const session = current();
      if (!session) return;
      if (box) {
        session.width = box.width;
        session.side.adopt({
          box,
          placement: { ...session.side.capture(), moved: true },
        });
      }
      cardMotion.cancel();
      placeThreadPreview();
    },
  });
  const face = el("div", "lf-margin-preview-card");
  face.append(previewList);
  // Constant-footprint WAAPI frame motion for comment-box Send and card reply sends:
  // `face` animates `height` with `margin-top`/`margin-bottom` whose sum equals `toH`
  // (keeping `.lf-margin-preview` at its resting footprint from frame 0, so placement,
  // scrollbars, and `followEnd` never see transient compression) while `previewList`
  // holds its natural height and counter-shifts `-dTop -> 0` so typed words stay still.
  type RunningMotion = {
    outer: Animation;
    inner: Animation | null;
    scrollH: number;
    width: number;
  };
  let capturedBox: DOMRect | null = null;
  let running: RunningMotion | null = null;
  const clearMotion = () => {
    if (!running) return;
    const { outer, inner } = running;
    running = null;
    outer.cancel();
    inner?.cancel();
  };
  const isMoving = () =>
    running !== null &&
    running.outer.playState !== "finished" &&
    running.outer.playState !== "idle";
  const cardMotion = {
    capture() {
      if (capturedBox !== null) return;
      const box = face.getBoundingClientRect();
      if (box.height > 0) capturedBox = box;
      else clearMotion();
    },
    suspendForFit(roomH: number) {
      if (!isMoving() || !running) return;
      if (
        capturedBox === null &&
        Math.abs(previewList.scrollHeight - running.scrollH) <= 1 &&
        Math.abs(elementBorderFrame(preview).width - running.width) <= 1 &&
        elementBorderFrame(preview).height <= roomH + 0.5
      )
        return;
      clearMotion();
    },
    play(card: DOMRect, scaleY: number, from?: DOMRect | null) {
      const source = from ?? capturedBox;
      capturedBox = null;
      if (!source) return;
      clearMotion();
      const toH = elementBorderFrame(face).height;
      const listH = elementBorderFrame(previewList).height;
      if (toH <= 0 || listH <= 0) return;
      const rawTop = (source.top - card.top) / scaleY;
      const rawBot = (card.bottom - source.bottom) / scaleY;
      if (!from && (rawTop < -1 || rawBot < -1)) return;
      const dTop = Math.max(0, rawTop);
      const dBot = Math.max(0, rawBot);
      const fromH = toH - dTop - dBot;
      if (fromH <= 0 || dTop + dBot < 1) return;
      const scrollH = previewList.scrollHeight;
      const width = elementBorderFrame(preview).width;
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
          },
          {
            height: `${toH}px`,
            maxHeight: "none",
            marginTop: "0px",
            marginBottom: "0px",
          },
        ],
        { duration, easing },
        (finished) => {
          if (running?.outer !== finished) return;
          const sibling = running.inner;
          running = null;
          if (
            sibling &&
            sibling.playState !== "finished" &&
            sibling.playState !== "idle"
          )
            sibling.cancel();
        },
      );
      if (!outer) return;
      const innerFrames: Keyframe[] = dTop
        ? [
            { flexShrink: 0, height: `${listH}px`, marginTop: `${-dTop}px` },
            { flexShrink: 0, height: `${listH}px`, marginTop: "0px" },
          ]
        : [
            { flexShrink: 0, height: `${listH}px` },
            { flexShrink: 0, height: `${listH}px` },
          ];
      const inner = tweenMotion(previewList, innerFrames, { duration, easing });
      running = { outer, inner, scrollH, width };
    },
    cancel() {
      capturedBox = null;
      clearMotion();
    },
    active: isMoving,
  };
  const shadowReach = () => {
    const style = getComputedStyle(preview);
    const drop = Number.parseFloat(style.getPropertyValue("--lf-raise-3-drop")) || 0;
    const blur = Number.parseFloat(style.getPropertyValue("--lf-raise-3-blur")) || 0;
    return drop + 2 * blur;
  };
  // Typing cancels any in-flight card motion so edits land in one frame.
  preview.addEventListener("input", () => cardMotion.cancel());
  // Re-place the card in the same frame before paint when its face changes height (for
  // example typing a line near the window's foot), skipping ResizeObserver echoes while
  // the card's own motion is running.
  const observeFace = sizeObserver(() => {
    const session = current();
    if (
      !session ||
      !preview.hasAttribute("data-lf-thread-placement") ||
      preview.hasAttribute("data-lf-carried") ||
      cardMotion.active()
    )
      return;
    placeNow(session, true);
  });
  observeFace.observe(face);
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
  preview.append(carry.grip, face);
  // The card follows the margin entry it hangs from (`session.control`) in the Tab
  // order, as a popover follows its invoker: Tab on the entry enters the card, Shift+Tab
  // from before the card's first stop returns to the entry, and Tab past the card's last
  // stop, or Shift+Tab from the entry, goes on from the entry as though the card weren't
  // there. The browser's own order doesn't: the card stands in the chrome after the
  // page and just before the margin, so Shift+Tab out of it reached the page's last
  // stop, which scrolled the page there and, being away from the card's target,
  // closed the card. To pass over the card, a row puts the user on the entry, or on the
  // card's own box just before the margin, and leaves the browser to take the step from
  // there, as the floating panel's menu does.
  const opener = (get: AtomRead) => {
    const control = selection(get)?.control;
    return control?.checkVisibility() ? control : null;
  };
  // Whether the user is on the entry the card hangs from, which the margin's keys ask
  // (`openerKeys`), so their reflection follows the card as it opens, closes, moves or
  // hangs from another control while focus stays where it is.
  const onOpener = (get: AtomRead) => {
    const target = opener(get);
    return Boolean(target) && focused(get) === target;
  };
  // Moved as the card's own nodes change, as it is built and as it is shown or made
  // inert to fade out, so a reading of its tab stops asks them again (base/state-atom.js,
  // "Invalidations"). The card's readiness is this fact of its own: what it shows is
  // published as the selection changes (`showing`), before the card is built, since the
  // margin reads the card being opened as it prepares the card's entry.
  const cardDrawn = invalidation();
  const cardStops = (get: AtomRead, root: Element) => {
    get(cardDrawn);
    return tabStops(root);
  };
  // The stops in `root` before (-1) or after (1) `at`, in the browser's order.
  const stopsBeside = (get: AtomRead, root: Element, at: Element, side: number) =>
    cardStops(get, root).filter(
      (stop) =>
        stop !== at &&
        !renderedUnder(at, stop) &&
        Math.sign(renderedOrder(stop, at)) === side,
    );
  const atCardEdge = (get: AtomRead, side: number) => {
    const at = focused(get);
    return (
      at !== null &&
      Boolean(opener(get)) &&
      stopsBeside(get, preview, at, side).length === 0
    );
  };
  keys(preview, null, [
    {
      id: "margin.card.back",
      keys: ["Shift+Tab"],
      title: "back to the margin entry",
      repeat: true,
      runFromCommandReference: false,
      when: (get) => atCardEdge(get, -1),
      run: () => {
        const target = opener(readAtom);
        if (target) focusDestination(target, "step");
      },
    },
    {
      id: "margin.card.onward",
      keys: ["Tab"],
      title: "on past the margin entry",
      native: true,
      repeat: true,
      runFromCommandReference: false,
      when: (get) => atCardEdge(get, 1),
      run: () => {
        const target = opener(readAtom);
        if (target) focusDestination(target, "return");
      },
    },
  ]);
  // The entry's half, which the margin declares on its rows.
  const openerKeys = [
    {
      id: "margin.card.enter",
      keys: ["Tab"],
      title: "into the thread card",
      repeat: true,
      runFromCommandReference: false,
      when: (get: AtomRead) => onOpener(get) && cardStops(get, preview).length > 0,
      run: () => {
        const [target] = tabStops(preview);
        if (target) focusDestination(target, "step");
      },
    },
    {
      id: "margin.card.over",
      keys: ["Shift+Tab"],
      title: "back past the thread card",
      native: true,
      repeat: true,
      runFromCommandReference: false,
      when: (get: AtomRead) => {
        const target = onOpener(get) ? opener(get) : null;
        return (
          target !== null &&
          under(stopsBeside(get, chromeRoot, target, -1).at(-1), preview)
        );
      },
      run: () => focusDestination(preview, "return"),
    },
  ];
  let previewRegionMounted = false;
  // The card's transcript is re-rendered on every reading of its thread.
  function syncPreviewTranscript(
    session: Session,
    {
      transcript,
      settled,
      answering,
      placesEnd,
    }: ReturnType<typeof renderMarginThreadView>[number],
  ) {
    session.settled = settled;
    session.answering = answering;
    session.placesEnd = placesEnd;
    invalidate(cardDrawn);
    if (transcript === session.transcript) {
      session.bar?.(true);
      return;
    }
    session.stopRegion?.();
    session.stopRegion = null;
    session.transcript = transcript;
    // The card scrolls its transcript, which grows only at its end (browser/AGENTS.md,
    // `data-lf-reflow`).
    keeps(transcript, "data-lf-reflow", "append");
    // A reader at the transcript's end stays there, whatever moves the end: the reply
    // box taking room or giving it back, a fit, a turn drawn or growing. One read back
    // keeps their offset, as the card hangs from its passage (dom/scrolling.js,
    // `followEnd`). The end is another's to place while the card arrives on its opening
    // turn (`showArrival`), and where the thread places an answer to the user's turn
    // (thread-card.js, `placesEnd`).
    session.end?.stop();
    session.end = followEnd(
      transcript,
      (before) => session.arriving || Boolean(session.placesEnd?.(before)),
    );
    session.bar = null;
    if (previewRegionMounted) {
      // Once its turns overflow, the transcript shows its scrollbar
      // (`data-lf-overflows`, annotation-chrome.css) until its width or the number of
      // turns it shows changes. Where bars take room, the bar narrows the turns, and a
      // narrowed picture is shorter, so turns can overflow without the bar and fit with
      // it: hiding the bar whenever they fit brought it back the next frame, and so on
      // every frame. A send's ride draws the turns below where they stand, which the
      // browser counts as overflow, so the decision reads where layout stands them
      // (`scrollLimit`). The bar resizes the transcript's box, so the card's fit decides
      // it in the script that changes the card's room (`measureThreadCard`), before the
      // size delivery that reports the transcript; each reading of the transcript's
      // reach decides it for a change no fit answers, as a picture loading in a turn
      // is. Each reading of the thread counts its turns again (`syncPreviewTranscript`);
      // a reading of the reach where the bar already says whether the turns overflow and
      // the width stands, as every scroll's is, decides nothing, so a wheel step reads
      // three lengths and counts no turns.
      // The transcript's width and shown turns when its bar was last decided.
      let decided = "";
      let width = -1;
      const bar = (recount = false) => {
        const overflows = scrollLimit(transcript) > 0;
        const wide = transcript.offsetWidth;
        if (
          !recount &&
          wide === width &&
          overflows === transcript.hasAttribute("data-lf-overflows")
        )
          return;
        width = wide;
        const shown = [
          ...transcript.querySelectorAll<HTMLElement>(":scope > .lf-msg"),
        ].filter((message) => !message.hidden).length;
        const shape = `${wide} ${shown}`;
        if (overflows || shape !== decided)
          keeps(transcript, "data-lf-overflows", overflows ? "" : null);
        decided = shape;
      };
      session.bar = bar;
      session.stopRegion = registerReadingRegion({
        id: THREAD_CARD,
        host: preview,
        body: transcript,
        onReach: () => bar(),
      });
    }
  }
  const placementDriver = floatingPlacement({
    floating: preview,
    update: () => scheduleThreadPreviewPosition(),
  });

  // A placement lands in the microtasks after it starts, before the frame paints. One
  // that cannot land yet — its owner not connected, no room — is answered by a later
  // placement, or by the close that abandons it.
  const placedThreadPreview = (session: Session) => {
    session.positionResult ??= Promise.withResolvers();
    placeNow(session);
    return session.positionResult.promise;
  };
  // Places the card now, in place of any placement a frame has queued.
  function placeNow(session: Session, delivered = false) {
    cancelRender(session.positionFrame);
    session.positionFrame = 0;
    return placeThreadPreview(delivered);
  }
  // The landing of the placement that stands a card whose size has changed since it
  // last stood (readings/off-flow.js, `standing`), started here, since the frame that follows
  // the change has yet to ask for it. Nothing where the card stands at its size, where
  // the grip carries it, or where no placement can start, as with its entry gone: the
  // card is then judged as it stands rather than whenever a later placement lands.
  const standingThreadPreview = () => {
    const session = current();
    if (
      !session ||
      preview.hasAttribute("data-lf-carried") ||
      !placementDriver.resized()
    )
      return null;
    session.positionResult ??= Promise.withResolvers();
    const { promise } = session.positionResult;
    return placeNow(session) ? promise : null;
  };
  // Floating UI follows what moves the card's target: its scroll containers, the window
  // and visual viewport, and the target and card changing size or moving.
  // A card that stays open keeps its spot while its next placement is worked out from
  // nothing it held: the edge it was held by, the frame queued, and any answer in flight
  // are dropped, and the placement rewrites only what moved. A card with no spot yet is
  // unplaced, and chrome.css keeps an unplaced card unseen and out of reach.
  function forgetThreadPreviewPlacement(session: Session) {
    placementDriver.supersede();
    cancelRender(session.positionFrame);
    session.positionFrame = 0;
    session.side.forget();
    session.away = false;
    if (session === current()) cardAway.set(false);
  }
  function retirePreviewSession(switching = false) {
    carry.placed();
    const session = current();
    if (!session) return;
    keeps(preview, "data-lf-grows", null);
    session.positionResult?.resolve(false);
    cancelRender(session.positionFrame);
    placementDriver.supersede();
    session.stopRegion?.();
    session.end?.stop();
    preview.style.removeProperty("visibility");
    // A selection switching to another publishes the next as it is made (`select`).
    if (!switching) publish(null);
  }

  // The line a card on `side` keeps still now (the header's rule): the edge it is
  // attached by, but beside its subject its own line, the top of its reply box
  // (`underReply`), while the user writes words in that box, where they are
  // (readings/user-place.js, `focusPlace`), and no error covers them (transport/errors.js). Also where
  // they are, if in the card, whether they type there, whether they write words in its
  // reply box, and whether the card stands beside its subject.
  function keptLine(side: Side) {
    const place = focusPlace();
    const at = place && under(place, preview) ? place : null;
    const typing = typesText(at);
    const words = closestAcross(at, ".lf-thread-reply")?.querySelector(TEXT_FIELD);
    const writing =
      typing &&
      Boolean(words && "value" in words && words.value) &&
      !errorOver(readAtom, words);
    const beside = side === "left" || side === "right";
    const line: "top" | "foot" | "line" =
      writing && beside ? "line" : attachedEdge(side);
    return { line, typing, writing, at, beside };
  }

  // How much of the card stands under its own line, which a card beside its subject
  // keeps while the user writes (the header's rule): the height of its reply box, the field that
  // ends its reply row at the card's foot (annotation-chrome.css), in client pixels.
  // The shelf of pictures the row holds over the field stands over the line, so a
  // picture pasted into a draft lifts the turns as an answer does and leaves the
  // words where they are.
  const underReply = () =>
    previewList
      .querySelector(".lf-thread-reply .lf-compose-field")
      ?.getBoundingClientRect().height ?? 0;

  // Whether news at the thread's end, which grows the card away from the line it
  // keeps, would move what the user is on (thread-card.js, `newsMoves`). Keeping its top,
  // the card grows down past its reply row, which the user is on while they write a
  // reply there (replies.js, `replyIsEditing`), not while the caret only rests in the
  // empty box an opening left, so the answer they wait for shows. Keeping its
  // foot, or its reply box's top, it grows up under the head and transcript, which
  // the user is on unless they stand at the reply row: in it, or on the thread
  // itself, as a send leaves them, which waits at its reply box unless a click left
  // the caret in its words (readings/user-place.js, `standingAt`).
  function endNewsMoves(session: Session) {
    const { side } = session.side.capture();
    if (!side) return false;
    const { line, at } = keptLine(side);
    const inReply = Boolean(at && closestAcross(standingAt(at), ".lf-thread-reply"));
    return line !== "top"
      ? !inReply
      : inReply && replyIsEditing(readAtom, threadKey(session.item.thread));
  }

  // Placement supplies the outer bounds; the native tracks share them between
  // reading and writing. A scroll that only carries a fitting card writes nothing;
  // clipped contents receive newly available room without requiring a complete fit.
  // A card keeping its reply box's top (`ownLine`) also caps a transcript that scrolls
  // at its share of the cap: the cap less everything else the card holds. A line the
  // draft loses then shortens the card in the layout that takes it, and the placement
  // that follows only moves the card. Under the card's cap alone, that layout gave the
  // line to the transcript, the browser clamped its scroll, and the placement's cap
  // took the line back within the frame: no size reading saw the transcript change, so
  // its reader was left a line short of its end (dom/scrolling.js, `followEnd`) wherever
  // scroll anchoring did not put them back. The card keeps its own cap, which its
  // other tracks share once the transcript has none left to give.
  function measureThreadCard(
    room: number,
    cap: number,
    reading: Reading | null,
    session: Session,
    delivered: boolean,
    ownLine: boolean,
  ) {
    if (delivered && preview.style.getPropertyValue("width") !== layoutPx(room)) {
      scheduleThreadPreviewPosition();
      return preview.getBoundingClientRect().height;
    }
    preview.style.setProperty("width", layoutPx(room));
    const transcript = session.transcript;
    // The heights the caps are written from, to the fraction layout draws: a whole
    // pixel's rounding, written back, would move the card's head by it.
    const height = elementBorderFrame(preview).height;
    // Growing a top-held card may reveal new words below, but must not reveal lines
    // the reader had already scrolled past. Leave that scroll travel in its transcript.
    // Follow the tail only after this fit, when the available room is known.
    if (reading?.keepTop && transcript)
      cap = Math.min(
        cap,
        height + Math.max(0, scrollLimit(transcript) - reading.scroll),
      );
    const worn = parseFloat(preview.style.getPropertyValue("max-height"));
    const scrolls = (box: Element | null) =>
      Boolean(box && box.scrollHeight > box.clientHeight + 0.5);
    const overflow = [transcript, ...previewList.querySelectorAll(REPLY_BOX)].some(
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
      if (fits) preview.style.setProperty("max-height", layoutPx(cap));
      if (shares)
        transcript?.style.setProperty(
          "max-height",
          share === null ? "" : layoutPx(share),
        );
    }
    session.bar?.();
    // A reader at the end stays there through this fit by the transcript's own keeper
    // (`syncPreviewTranscript`).
    if (reading?.latest) showArrival(session, reading.transcript);
    return preview.getBoundingClientRect().height;
  }
  // A card opens on its first unread turn, else its latest, at that turn's start
  // (`showReturnTurn`). A card Send opened stands
  // its words as far above its end as the box it replaces stood them, which shares
  // its text column and its foot, so the words the user was reading stay where they
  // were.
  function showArrival(session: Session, transcript: HTMLElement) {
    if (!session.sent) return showReturnTurn(transcript, threadCardThread(session));
    scrollToEnd(transcript);
    moveScrollerBy(transcript, -session.sent.fromEnd);
  }
  // The row the card hangs from where its thread has no target to stand by. A row the
  // rail has no room for is withheld and has no box; it stands by the row's target
  // instead, at the row inside it the cluster would stand level with (readings/pointed-place.js).
  function threadCardCluster(session: Session, control: Element) {
    const row = control.closest("[data-lf-margin-for]") ?? control;
    if (row.checkVisibility()) return row;
    return entryPlace(session.entry) ?? row;
  }
  // The thread the card shows, and the first line of the words it quotes, if it does.
  const threadCardThread = (session: Session) => {
    return session.item.thread;
  };
  // What the card stands by, read as the comment box reads it (comment-placement.js):
  // its target's shown box, or the row a pointing gesture named in it, and the line it
  // stands level with, a quoted passage's first. A thread with no target stands by its
  // cluster.
  function threadCardPlace(session: Session, control: Element) {
    const target = targetFor(session.entry);
    const point = entryPoint(session.entry);
    if (!target) {
      const near = clusterClearance(threadCardCluster(session, control));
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
    const thread = threadCardThread(session);
    const placed = placedAt(readAtom, thread.id);
    const words = !point && thread.anchor?.quote ? passageGeometry(placed) : null;
    const place = commentAttachment({
      target,
      point,
      passage: words && { ...words, whole: Boolean(passageBlock(placed)) },
    });
    // Floating UI follows the scrollers around what the card stands by, so a card on a
    // row deep in a target follows the box that scrolls that row, not only the target's.
    return { element: place?.element ?? target, place };
  }
  // What the card stands clear of, as `threadCardPlace` reads it, without the lines and
  // rows it hangs from: what making its room reads at each frame of a glide
  // (comment-placement.js, `makeRoom`).
  function threadCardClearance(session: Session, control: Element) {
    const target = targetFor(session.entry);
    return target
      ? attachmentClearance(target, entryPoint(session.entry))
      : clusterClearance(threadCardCluster(session, control));
  }
  function clusterClearance(cluster: Element) {
    const box = cluster.getBoundingClientRect();
    return {
      element: cluster,
      clear: box,
      extent: box,
      room: markRoom(cluster, box, COMMENT_GAP),
    };
  }
  const THREAD_SIDES = { right: "right", left: "left", bottom: "below", top: "above" };
  // Feed the shared placement policy the current conversation and native draft;
  // fitting and landing below retain the transcript's reading through that geometry.
  /** @param delivered a size-observer delivery asked for it (`measureThreadCard`) */
  function placeThreadPreview(delivered = false) {
    const session = current();
    if (!session || !session.control?.isConnected) return false;
    const control = session.control;
    const placement = placementDriver.begin();
    let reading: Reading | null = null;
    const stillCurrent = () =>
      current() === session &&
      placementDriver.current(placement) &&
      session.control?.isConnected;
    const { element, place } = threadCardPlace(session, control);
    // Floating UI follows what moves what the card stands by, so a card with no room yet
    // is placed once something gives it some. Element resize is skipped on `autoUpdate`
    // because `observeFace` watches `face` directly without re-solving during card motion;
    // a reference resize still triggers through `cardAutoUpdate`.
    const watch = (ui: Awaited<ReturnType<typeof floatingUi>>) =>
      placementDriver.watch(
        element,
        {
          contextElement: element,
          getBoundingClientRect: () => {
            const box =
              threadCardPlace(session, control).place?.clear ??
              element.getBoundingClientRect();
            return new DOMRect(box.left, box.top, box.width, box.height);
          },
        },
        cardAutoUpdate(ui.autoUpdate),
        ui.getOverflowAncestors,
      );
    if (!place) {
      const withhold = () => {
        if (preview.style.visibility !== "hidden") {
          session.withheldFocus = holdFocus(preview);
          preview.style.visibility = "hidden";
        }
        session.away = true;
        cardAway.set(true);
        void floatingUi().then((ui) => stillCurrent() && watch(ui));
      };
      // A target that has left the document went with a change whose reading paints in
      // this task and follows the thread to where it now stands, or closes the card
      // (margin-projection.js, `followCardThread`). The card withholds itself in the
      // frame, after that reading, so a card it moves or closes is not hidden for
      // nothing; a target back by then places the card as it stands.
      const target = targetFor(session.entry);
      if (target && !target.isConnected) {
        cancelRender(session.positionFrame);
        session.positionFrame = nextRender(() => {
          session.positionFrame = 0;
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
    session.scroller = place.scroller;
    if (!boundary.width || !boundary.height) {
      void floatingUi().then((ui) => stillCurrent() && watch(ui));
      return false;
    }
    const { scroller } = boundary;
    const seat = session.side.choose({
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
        // Adoption keeps the editor's attachment, so the card Send grows out of the
        // box stands where it stood. Otherwise the card keeps the line the header's rule
        // names, rising beside its subject where that is its top. It says at every
        // placement how much of it stands under its reply box's top (`under`), so the
        // first line a draft gains already grows it down beside its subject, or over
        // words it covers.
        const held = keptLine(side);
        const line = seat.adopted ? attachedEdge(side) : held.line;
        const rises = !seat.adopted && line === "top" && held.beside;
        // Keeping its foot or its reply box's top, or rising, the card's growth lifts
        // its head, which news may do here as in the floating panel's thread view
        // (tests/shift_watch.js, `appendGrowth`).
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
            // Capture when fitting actually starts, after the module load and any
            // Send landing. Hold this reading through every middleware measurement:
            // an intermediate cap must not turn an earlier offset into end-following.
            const priorReading =
              session.reading?.input === inputCount() ? session.reading : null;
            reading ??= session.transcript && {
              scroll: priorReading?.scroll ?? session.transcript.scrollTop,
              keepTop: stationary && !fresh && line === "top" && !held.typing,
              latest: session.arriving,
              transcript: session.transcript,
            };
            if (fresh) session.width = null;
            // A card starts at the least width, or at the width of the box Send opened
            // it from, whose words keep their lines there, and widens to the measure,
            // away from the edge its placement holds (comment-placement.js, `holds`),
            // once a message outgrows that width (`size-width`). It stays at the
            // measure until another selection, so it widens at most once (the header's
            // rule), and never while the user writes words in its reply box: news that
            // shows meanwhile, above a card held by its foot, widens it once they send.
            // The room caps either where the room is narrower. One the user
            // carried keeps the width it was carried at (`session.width`) until its
            // side is chosen again.
            const carried = (session.width ?? Infinity) / scale.x;
            const narrow = Math.min(
              Math.max(cardMinimum(), session.sent?.width ?? 0),
              cardMeasure(),
              width,
              carried,
            );
            const room = () =>
              session.wide ? Math.min(cardMeasure(), width, carried) : narrow;
            // Only the messages it shows count: the turns under a closed checkpoint
            // fold (`hidden="until-found"`) and still lay out when measured.
            const outgrown = () =>
              !held.writing &&
              standsTall(preview.querySelectorAll(".lf-msg-text:not([hidden] *)"));
            // A card at the width it starts at, the least width where `select` leaves
            // it, reads its messages there before this fit writes, so news widens it in
            // one write; one standing at another width lays out there first.
            const stoodNarrow = Math.abs(preview.offsetWidth - narrow) < 0.5;
            if (!session.wide && stoodNarrow && outgrown()) session.wide = true;
            // Choosing its spot, the card is capped by the boundary alone, and slides
            // inside it rather than shrinking. Held, it has the room from the line it
            // keeps to the boundary's far edge, or the tallest it has stood since its
            // line last moved where that is more. Beside its subject, it has the
            // boundary's whole height (`rises`): a growing editor or an arriving
            // answer lifts it from the window's foot, then it scrolls internally.
            const measure = () =>
              measureThreadCard(
                room(),
                Math.max(stood, height),
                reading,
                session,
                delivered,
                line === "line",
              );
            let fitted = measure();
            if (!session.wide && !stoodNarrow && outgrown()) {
              session.wide = true;
              fitted = measure();
            }
            // A card at the width it starts at declares that it may yet widen,
            // carrying what stands at its far edge (tests/shift_watch.js,
            // `permittedWidening`).
            keeps(
              preview,
              "data-lf-widens",
              room() === narrow && narrow < cardMeasure() ? "" : null,
            );
            // Fitting the width settles wrapping before opening the card spends
            // scroll travel. A scroll supersedes this answer's attachment geometry.
            if (
              opening &&
              (side === "top" || side === "bottom") &&
              makeRoom(
                side,
                () => current() === session && threadCardClearance(session, control),
                fitted,
                boundary,
                scroller,
              )
            ) {
              session.side.scrolled();
              placeThreadPreview();
            }
          },
          keeps: line,
          under: underReply,
          rises,
        });
        watch(ui);
        return placementDriver.position(
          ui.computePosition,
          commentReference(place, reference),
          { placement, middleware },
          plane,
          place.element,
        );
      })
      .then((position) => {
        if (!position || !stillCurrent()) return;
        session.arriving = false;
        session.reading = null;
        // The spot the rule stood the card at before the boundary shifted it in, so a
        // card opened low in the window rises back to it once a scroll gives it room.
        const { scale } = session.side.landed(position);
        // The card's first spot lands at rest, or expands symmetrically outward from the
        // comment box's field when opened by Send (`session.sent`).
        const anew = !session.followed;
        if (anew) session.followed = true;
        // A drag the grip carried ends where the placement stands the card.
        placementDriver.stand(position);
        carry.placed();
        keeps(preview, "data-lf-thread-placement", THREAD_SIDES[side]);
        const card = placementDriver.clientBox(position);
        cardMotion.play(
          card,
          scale.y,
          anew && session.sent ? session.sent.field : null,
        );
        preview.style.removeProperty("visibility");
        session.withheldFocus?.();
        session.withheldFocus = null;
        session.away = card.bottom <= boundary.top || card.top >= boundary.bottom;
        cardAway.set(session.away);
        // Leaving with what it is about, the card passes under the chrome, which stacks
        // over it, and a reading region it stands in cuts it at the region's edge as it
        // cuts the words, as does the edge of a block its row has crossed (`cut`). An
        // edge further out than the card paints cuts nothing, and stands at that reach,
        // so a scroll that moves it there writes nothing. Each
        // edge's cut is its own property, which the card's clip reads (annotation-chrome.css).
        const region = boundary.cut;
        if (region) {
          const reach = shadowReach();
          const cuts = {
            "--lf-cut-top": (region.top - card.top) / scale.y,
            "--lf-cut-right": (card.right - region.right) / scale.x,
            "--lf-cut-bottom": (card.bottom - region.bottom) / scale.y,
            "--lf-cut-left": (region.left - card.left) / scale.x,
          };
          for (const [edge, cut] of Object.entries(cuts))
            preview.style.setProperty(edge, layoutPx(Math.max(cut, -reach)));
        } else for (const edge of CUT_EDGES) preview.style.removeProperty(edge);
        if (!session.answering?.())
          keepThreadLanding(previewList.querySelector(".lf-page-thread"));
        session.settled?.();
        session.positionResult?.resolve(true);
        session.positionResult = null;
      })
      .catch((error) => {
        // A card Floating UI cannot place would stand open and unseen, so it closes, as
        // the comment box withdraws, and the failure surfaces.
        if (stillCurrent()) close();
        throw error;
      });
    return true;
  }
  function scheduleThreadPreviewPosition() {
    const session = current();
    if (!session || session.positionFrame || preview.hasAttribute("data-lf-carried"))
      return;
    session.positionFrame = nextRender(() => {
      session.positionFrame = 0;
      if (current() === session) placeThreadPreview();
    });
  }
  // The card hangs from another entry, and a user on the entry it hung from goes
  // with it: the same place, the thread's own entry, under a new control.
  function transferThreadCard(
    button: Element | null,
    carry = focused(readAtom) === current()?.control,
  ) {
    const session = current();
    if (!session || session.control === button) return;
    forgetThreadPreviewPlacement(session);
    reselect(session, { control: button });
    if (carry && button) focusDestination(button, "return");
  }

  function select({
    entry,
    choice,
    item,
    control,
    origin,
    accompanies,
    forced = false,
    disclosed = false,
  }: Omit<Selection, "threadItem"> & { item: Item; origin?: Origin | null }): Session {
    cardMotion.cancel();
    retirePreviewSession(true);
    let session: Session | null = null;
    try {
      session = {
        entry,
        choice,
        item,
        threadItem: item.id,
        control,
        accompanies,
        forced,
        disclosed,
        preparing: false,
        arriving: true,
        // The box Send replaced, whose reading the card keeps (`showArrival`), whose
        // field it grows out of and whose width it starts at (`placeThreadPreview`).
        sent: origin
          ? { fromEnd: origin.fromEnd, field: origin.field, width: origin.width }
          : null,
        away: false,
        positionFrame: 0,
        positionResult: null,
        withheldFocus: null,
        transcript: null,
        settled: null,
        answering: null,
        placesEnd: null,
        reading: null,
        bar: null,
        stopRegion: null,
        end: null,
        side: commentPlacement(),
        // The width the user carried the card at for this selection, in client pixels
        // (`placeThreadPreview`), which it keeps in place of the measure.
        itemView: null,
        width: null,
        // Whether a message has stood taller than wide at the width the card started
        // at, which holds it at the measure for this selection (`placeThreadPreview`).
        wide: false,
        scroller: pageScroller,
        // Whether the card's placement has landed for this selection, whose first spot its
        // motion follows from (`placeThreadPreview`).
        followed: false,
      };
      cardAway.set(session.away);
    } finally {
      publish(session);
    }
    // Another selection chooses its width afresh, from the least width the stylesheet
    // stands an unsized card at, so its first fit reads its messages there rather than
    // at the width the last selection left (`placeThreadPreview`).
    preview.style.removeProperty("width");
    if (origin) session.side.adopt(origin);
    // A card Send opened stands at once where its box stood and grows out of the box's
    // field, rather than fade in (annotation-chrome.css).
    keeps(preview, "data-lf-grows", origin ? "" : null);
    return session;
  }

  function buildThreadCard(
    entry: Entry,
    choice: Choice,
    standing: Session,
    requestedItem: string | null = null,
  ) {
    const restoreFocus = holdFocus(preview);
    const focusedItem = restoreFocus
      ? (focused(readAtom, document)
          ?.closest("[data-lf-margin-entry]")
          ?.getAttribute("data-lf-margin-entry") ?? null)
      : null;
    const threadItems = choice.items;
    const wanted = requestedItem ?? standing.threadItem;
    // A thread that left the cluster the card shows, as one resolved there leaves it,
    // gives its place to the thread after it, else the one before (`landing`).
    const stood = standing.choice.items.findIndex((item) => item.id === wanted);
    const selected =
      threadItems.find((item) => item.id === wanted) ??
      threadItems[Math.min(stood, threadItems.length - 1)] ??
      threadItems[0];
    const arriving = standing.threadItem !== selected.id || !standing.transcript;
    const session =
      arriving && standing.threadItem !== selected.id
        ? select({ ...standing, entry, choice, item: selected })
        : standing;
    reselect(session, { entry, choice, item: selected });
    session.reading = session.transcript && {
      input: inputCount(),
      scroll: session.transcript.scrollTop,
    };
    const present = () => {
      // The card's label, which assistive tech reads, names the passage the selected
      // thread quotes, words a revision rewrote included (`threadPassage`), else its
      // margin entry's title: a label "aside · The fallback cookie is read-only…" over
      // a comment on the aside's last sentence was a third name for one thread, and
      // the least exact.
      const passage = threadPassage(selected.thread);
      const quoted = passage ? anchorLabel(passage, selected.thread.root.about) : null;
      const title = labelWords(quoted || entry.title);
      keeps(preview, "aria-label", `Thread for ${spokenSubject(title)}`);
      keepsHidden(previewNav, threadItems.length < 2);
      const selectedIndex = Math.max(0, threadItems.indexOf(selected));
      // Every other walk says "1 of 3" (records/walk-position.js). This one stands on the card's
      // head line, which on a card in a narrow room (`--lf-thread-card-min`) already
      // leaves the title little room; " of " would widen it enough to push the
      // actions past the start of a narrow card.
      keepsText(previewPosition, `${selectedIndex + 1}/${threadItems.length}`);
      previewPrevious.toggleAttribute("disabled", selectedIndex === 0);
      previewNext.toggleAttribute("disabled", selectedIndex === threadItems.length - 1);
      const item = previewItemNode(selected, session);
      const replaced = shownBody !== item.body ? shownBody : null;
      setChildren(previewList, [item.node]);
      shownBody = item.body;
      // The thread renders before the card shows it, and takes the reply being written
      // in it once it stands in the document (records/thread/inline.js, `claimSeatReplies`).
      claimSeatReplies(item.body);
      // The thread the card showed before goes with its seat (records/thread/inline.js,
      // `pruneThreadSeat`), so a card that opens on a thread again, as one closed on a
      // choice an agent's reply asks and opened by `m`, draws the choice.
      if (replaced) pruneThreadSeat(replaced);
      // The list holds the one thread the card shows, so a user whose place in a thread
      // the rebuild took lands on that thread; a step button it hid hands them to Close.
      restoreFocus?.(
        focusedItem ? previewList.querySelector(".lf-page-thread") : null,
        previewClose,
      );
    };
    if (!arriving && session.transcript) present();
    else {
      present();
      const transcript = session.transcript;
      session.arriving = transcript !== null;
      if (transcript) showArrival(session, transcript);
    }
    invalidate(cardDrawn);
  }

  function stepPreviewThread(step: number) {
    const session = current();
    if (!session) return;
    const threadItems = session.choice.items;
    const at = threadItems.findIndex((item) => item.id === session.threadItem);
    const next = Math.max(0, Math.min(threadItems.length - 1, at + step));
    const item = threadItems[next];
    if (next === at || !item) return;
    // Stepping away from a thread ends the editing of its reply, keeping its draft, as
    // the floating panel's leaving a thread does: a press on the card's head line is a
    // press in the thread, which keeps it (records/thread/replies.js), and the reply going on
    // would carry the card back to the thread it stood in. The step lands where every
    // opening of a thread does (records/thread/focus.js, `openingPart`).
    dismissReply(threadKey(session.item.thread));
    void openPageThread(item.thread.id);
  }
  function previewItemNode(item: Item, session: Session) {
    let view = session.itemView;
    if (!view) {
      const node = el("section", "lf-margin-thread");
      const body = el("div", "lf-margin-thread-body");
      node.append(body);
      view = { node, body };
      session.itemView = view;
    }
    const { node, body } = view;
    const shownThread = item.thread;
    // The panel's view carries the reply being written along from the closed card
    // (records/thread/replies.js, `carry`).
    previewOpenInPanel.onclick = () => {
      dismiss();
      openInPanel(shownThread.id);
    };
    const rendered = renderMarginThread(body, shownThread, {
      // The card's head line, which the thread draws with its notice, Next unread and
      // settlement among the card's own controls (thread-view.js, `HeadLine`). Its title
      // says what the floating panel's view of the thread says over it, from the thread
      // as it stands, so a title arriving with news the thread holds shows there at
      // once, as in the panel (panel/floating-panel.js, `VIEWS`, `thread`).
      line: () => ({
        head: "lf-margin-thread-controls",
        heading: "lf-margin-thread-title",
        title: threadHeadingWords(readAtom, shownThread),
        between: [...(previewNav.hidden ? [] : [previewNav]), previewOpenInPanel],
        after: [previewClose],
      }),
      // Capture the card's face rect before a reply send draws so the frame expands
      // smoothly to the new size on `--lf-motion-box-resize`. Draft edits — words,
      // newlines, pasted pictures, or clearing the box — change `keptLine` and the card's
      // cap in the same frame rather than waiting for ResizeObserver delivery.
      reply: {
        options: {
          sending: () => cardMotion.capture(),
          onChange: scheduleThreadPreviewPosition,
        },
      },
      // The card caps its transcript, which scrolls the thread's messages.
      scroller: (transcript) => transcript,
      endNewsMoves: () => endNewsMoves(session),
      // Whether the reader stands at the end the transcript's keeper follows
      // (dom/scrolling.js, `followEnd`).
      standsAtEnd: () => Boolean(session.end?.standsAtEnd()),
      // Resolve stands the user on the thread that took the resolved one's place in the
      // card, from its passage (`buildThreadCard`) or another passage of its target
      // (margin-projection.js, `showNextAtTarget`). Where the target held no other, the
      // card's close lets a user who was in it go beside the target, as it does for
      // every thread that leaves a card empty, and a user on the target stays there, so
      // this lands no one (header).
      // Reopen lands as the thread's own does.
      landing: (resolved) => {
        if (resolved) return null;
        const mayLand = retainUserIntent({
          source: focused(readAtom),
          available: previewOpen,
        });
        return () => {
          const next = previewOpen()
            ? previewList.querySelector(".lf-page-thread")
            : null;
          if (!next) return false;
          return mayLand.handoff(() => focusDestination(next, "move"));
        };
      },
    });
    keeps(node, "data-lf-margin-entry", item.id);
    for (const reading of rendered) syncPreviewTranscript(session, reading);
    return view;
  }

  // The card's threads the margin no longer holds give up the reply being written in
  // them, whether the card is open or closed (records/thread/replies.js, `releaseReplies`). A
  // thread still in the margin keeps it while the card stands. Once a closed card has
  // faded, its row leaves the document with its seat (`close`), dictation into it
  // stopped, and the card that opens on the thread again claims it, with its words,
  // caret and history.
  function releaseLeft(items: Set<string>) {
    for (const node of previewList.children)
      if (!items.has(node.getAttribute("data-lf-margin-entry") ?? ""))
        releaseReplies(node);
  }

  function show({
    entry,
    choice,
    threadItem = null,
    control = null,
    origin = null,
    accompanies = false,
    forced = false,
    disclosed = false,
    prepare = null,
  }: {
    entry: Entry;
    choice: Choice;
    threadItem?: string | null;
    control?: Element | null;
    origin?: Origin | null;
    accompanies?: boolean;
    forced?: boolean;
    disclosed?: boolean;
    prepare?: (() => Element | null) | null;
  }) {
    const items = choice.items;
    const selected = items.find((item) => item.id === threadItem) ?? items[0];
    const open = current();
    const session =
      open && open.entry.key === entry.key && open.threadItem === selected.id
        ? open
        : select({
            entry,
            item: selected,
            choice,
            control,
            origin,
            accompanies,
            forced,
            disclosed,
          });
    reselect(session, { entry, accompanies, forced, disclosed });
    session.preparing = true;
    let preparedControl: Element | null;
    try {
      preparedControl = prepare ? prepare() : control;
    } finally {
      session.preparing = false;
    }
    if (current() !== session) return null;
    transferThreadCard(preparedControl);
    if (!session.control?.isConnected) {
      close();
      return null;
    }
    keepsHidden(preview, false);
    keeps(preview, "inert", null);
    openLayer(preview);
    buildThreadCard(entry, choice, session, selected.id);
    return placedThreadPreview(session);
  }

  function refresh(
    entry: Entry,
    choice: Choice,
    control: Element | null,
    carry = focused(readAtom) === current()?.control,
  ) {
    const session = current();
    if (!session || session.preparing) return;
    transferThreadCard(control, carry);
    buildThreadCard(entry, choice, session);
    placeThreadPreview();
  }

  function close() {
    if (!current()) return;
    cardMotion.cancel();
    const closed = selection(readAtom);
    retirePreviewSession();
    // Unplaced, the card fades out where it stood (annotation-chrome.css), inert, and
    // hides once the fade ends, unless a card opened meanwhile. Its placement holds it
    // there until then.
    placementDriver.supersede();
    delete preview.dataset.lfThreadPlacement;
    // The card this close fades, which a later close of another card takes over.
    const fading = shownBody;
    const hide = () => {
      if (current() || shownBody !== fading) return;
      placementDriver.stop();
      for (const edge of CUT_EDGES) preview.style.removeProperty(edge);
      keepsHidden(preview, true);
      keeps(preview, "inert", null);
      // The thread the card showed goes with its seat once it has faded, its view and
      // what that view keeps with it (records/thread/inline.js, `pruneThreadSeat`), as
      // when another card takes its place.
      const shown = shownBody;
      shownBody = null;
      setChildren(previewList, []);
      if (shown) pruneThreadSeat(shown);
      invalidate(cardDrawn);
    };
    const fade = preview.hidden
      ? null
      : preview
          .getAnimations()
          .find(
            (played) =>
              played instanceof CSSTransition &&
              played.transitionProperty === "opacity",
          );
    if (fade) {
      keeps(preview, "inert", "");
      invalidate(cardDrawn);
      fade.finished.then(hide, hide);
    } else hide();
    // The widgets of a reply the card held go back to another drawing of it.
    releaseAuthoredUnder(preview);
    onClose(closed);
  }

  function focusTarget(name: string, { part = null }: { part?: ThreadPart } = {}) {
    const id = threadIdNamed(name, readAtom(threadStateAtom));
    const thread = drawnThreadsWithId(previewList, id)[0];
    return thread ? threadFocusDestination(thread, { part, message: name }) : null;
  }

  function mount(onDismiss: () => void) {
    dismiss = onDismiss;
    previewClose.onclick = onDismiss;
    previewPrevious.onclick = () => stepPreviewThread(-1);
    previewNext.onclick = () => stepPreviewThread(1);
    onCurrentLocation((node, cause, left) => {
      if (
        node &&
        under(node, preview) &&
        closestAcross(node, ".lf-thread-reply") &&
        cause !== "return" &&
        cause !== "drop"
      )
        scheduleThreadPreviewPosition();
      const row =
        left && under(left, preview) && closestAcross(left, ".lf-thread-reply");
      if (row && !(node && under(node, row))) scheduleThreadPreviewPosition();
    });
    declareOffFlowSurface(preview, {
      standing: standingThreadPreview,
      bringBack: (behavior) =>
        scrollToElement(
          entryPlace(current()?.entry) ?? current()?.control ?? null,
          behavior,
          "nearest",
        ),
    });
    move(chromeRoot, preview, chromeForeground);
    previewRegionMounted = true;
    const open = current();
    if (open?.itemView) previewItemNode(open.item, open);
  }

  return {
    element: preview,
    isOpen: previewOpen,
    // The thread the open card shows, published in `documentRuntime.registry`, which
    // the entry's thread address follows (records/thread/address.js).
    shownThreadAtom,
    selection,
    show,
    refresh,
    releaseLeft,
    close,
    focusTarget,
    openerKeys,
    thread: () => previewList.querySelector(".lf-page-thread"),
    accompanied: (get: AtomRead) =>
      get(shownThreadAtom) !== null && !get(cardAway.atom)
        ? previewList.querySelector(".lf-page-thread")
        : null,
    // Whether the user is in the card's reply box.
    replying: () =>
      under(focused(readAtom), preview) &&
      Boolean(closestAcross(focused(readAtom), REPLY_BOX)),
    // Whether the open card has a placement (`threadCardPlace`).
    hasPlacement: () => {
      const session = current();
      return Boolean(
        session?.control && threadCardPlace(session, session.control).place,
      );
    },
    place: placeThreadPreview,
    schedulePosition: scheduleThreadPreviewPosition,
    mount,
  };
}
