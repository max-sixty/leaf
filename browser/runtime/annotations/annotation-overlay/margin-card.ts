/* The margin card: an Effect UI card (`MarginCard`) that draws the open thread
   where the reading of where it is drawn puts it in the card
   (records/thread/destination.js, `drawnAtom`), at the place the card keeps for it
   (`CardIntent`, margin-place.js), against the annotation inventory the margin drew. The
   card is the margin's chrome (annotations/margin-chrome.js), which the document's root
   draws (`chrome`).

   Only the card's place for the thread (`CardIntent`) is stored; which thread record,
   row, and margin control the card hangs from are derived from the inventory and margin
   hosts. One Mount on the card places it (`CardMount`): one Floating UI driver follows the
   card across conversation changes and stops when the card finishes fading out, and the
   placement of the thread it draws (`PlacementSession`) starts afresh with each thread
   and forgets its side with each row or opener of its own. Keying the card's section by
   `threadKey` (the thread's constant event id) keeps the same thread card
   (records/thread/card.js, `ThreadCard`), transcript scroll position, and DOM focus
   across admission and across revisions that move a quoted thread to another margin row.
   Switching to a different `threadKey` replaces the section cleanly; a margin move that
   lands on the card puts the user on the new thread as the card draws it
   (`setIntent`, `land`). A route that opens the card waits for its placement to stand it
   (`show`), which may wait for the margin to draw the row it hangs from.

   The card closes by its draw, as Leaf's layers do (records/dialog-opening.js,
   `handOn`). A close that lets go of the user the card holds records where it hands
   them on, in the card's place (`close`, `Leaving`). The view hears the card close in
   its props and hands them on once that draw has committed (`LeaveCard`), unless a
   newer gesture or the close's own act has placed them. Its own Close hands them back
   to the entry it hung from as the rail draws it (margin-projection.js,
   `closePreview`; margin-rail.js, `landing`).

   The card opens only on a window wider than a phone's 40rem breakpoint: on a narrower
   one, its thread opens in the floating panel (margin-projection.js, `showPreview`), and
   nothing here places a card for a phone-width window.

   The thread's card owns conversation rendering; comment-placement.js owns the side, frame
   adoption and opening-scroll policy. Floating UI follows the attachment within the
   reading region or viewport, under the chrome; regions clip it at their edges. A scroll
   never closes the card: it leaves with its target and comes back with it. A card stands
   its thread only while its target is drawn: a target the document hides, as a tab
   switched away or a closed disclosure does, or a revision, gives the thread to the
   floating panel, with a user who was in it, and it comes back to the card once the
   target draws again, unless the user is in the panel then (margin-projection.js,
   `standsCard`). One hidden by the user going elsewhere leaves the card standing until
   they land (records/thread/destination.js, `reportTravel`).

   An answer that moves its thread to another passage leaves the open card by the words it
   stood by (`Subject`), so the user reads the answer where they asked for it. The card
   goes to the new passage once the user closes it or goes there, by the mark or any route
   to the thread. Rejected: following the thread, which takes the card out of the window,
   and scrolling the page after it, which moves the page under a user who did nothing.

   As it grows, the card keeps one line of itself still (comment-placement.js, `keeps`):
   what stands over that line grows it up, and what stands under it grows it down. The line
   is the edge the card is attached by (`attachedEdge`): its foot above its subject, so it
   grows up over its transcript and leaves the words the thread is about in view, and its
   top beside or below it. Beside or above its subject it also rises (`rises`; `size-rises`
   in placement-rules.json): it may outgrow the room on its line's side, and the window's
   edge it meets holds it in. Beside, the window's foot lifts it, so an answer arriving stays
   in view with the turn it answers, and its top stays where it stood, so a shorter thread
   brings it back down. Above, the window's head holds it over its subject's top, as over a
   screenshot that fills the window, so the answer shows whole rather than in a transcript
   scrolling inside the room above the subject. Below a subject that leaves the window no
   room for a card clear of it, the card rises over it for the same reason. While the user writes words in its
   reply box (readings/user-place.js, `focusInSight`), a card beside its subject keeps the
   top of that box instead (the placement's `under`): the conversation grows above that line, as above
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
   as well, so the rewrite grows down. Below a subject it has room to stand clear of,
   the card keeps its top even while the user writes, so it never grows up over it. Over
   its subject it keeps its foot while the user writes too. What they type grows the
   card up, and once the card fills the room above those words, the draft takes its room
   from the transcript. A card that already covers those words, as where the window's
   head holds it over a section taller than the window, grows down as the user types
   instead (comment-placement.js, `stood`). Its send gives back the lines the draft took
   and leaves the box for the thread, so the card rises, as beside its subject: it grows
   up from its foot until the window's head holds it, then down past the box. Nothing
   else chooses the line, whatever the user pressed, and the card remembers no press or
   send (`keptLine`). News at the thread's end waits behind the thread's notice while it
   would move what the user has in hand, and shows once they let go (`endNewsMoves`;
   records/editor-sessions.js, `inHandAtom`): a press, an open list, or a box they write
   in, unless the line kept is that box's own. Over words selected in the thread the
   card keeps its height, so news goes on below them, behind New reply. Held by its foot, the card also keeps
   still what they read above it, except on a question they have answered there, where
   they wait for the reply. Otherwise news shows at once. A pointer resting on
   Resolve or a message's control has nothing in hand, so that news may carry the
   control from under it, as the floating panel's growth does (panel/panel.js, the
   user's choice).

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
   user's turn in sight, with New reply for an answer out of sight (answers.ts), as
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
   (`size-width`), split growth around the reply box (the placement's `under`, `rises`, and
   `comment-placement.js`'s `stood`), and inner `data-scrollable` block clipping (`room-block`).
   They also chose outward frame expansion for comment-box Send (the card's border, shadow
   and focus ring expand from the comment field around opaque, stationary typed words) and
   smooth reply growth (unfolding arriving turns via `unfoldBlock` in
   `records/thread/answers.ts`), over both a detached FLIP backdrop (which carried a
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
   such as a picture loading, reaches neither. The replies to the user's own turn are the
   thread's to place instead, by the floating panel's rule (answers.ts). An opening that
   leaves a reply unread offers Next
   unread on the head line. The thread's card draws both (card.js, answers.js): its
   transcript scrolls itself, its own end follower keeps the reader at the end, and the
   card here tells it it stands each time a placement lands (`FloatingThread`,
   `placement`), and the card asks this one, as it decides whether news waits, whether
   growth at the thread's end moves what the user is on (`FloatingThread`,
   `endNewsMoves`). Landing, Send and stepping may move the reading; keepThreadLanding
   retains their destination through fitting until a newer reading gesture or an
   answer ends that authority. Size is fitted before paint, so a sent reply does not
   grow twice. Margin location and its keyboard ladder own dismissal and target
   landing; the card keeps Send's focus on the thread that received it. */
import {
  Atom,
  AtomRegistry,
  Command,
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
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { scrollDrawn } from "../../dom/arrivals.js";
import { roomChanged } from "../page-geometry.js";
import { moveScrollerBy, scrollToEnd } from "../../dom/scrolling.js";
import { scrollLimit } from "../../shared/scroll-range.js";
import {
  type AtomRead,
  createStateAtom,
  invalidate,
  invalidation,
  readAtom,
  firstReading,
  until,
} from "../../base/state-atom.js";
import { sameFields } from "../../base/snapshot.js";
import { randomId } from "../../base/ids.js";
import {
  cancelRender,
  deliveringSizes,
  nextRender,
  sizeObserver,
} from "../../shared/frame-pass.js";
import { tweenMotion } from "../../dom/motion.js";
import { motionEasing, motionTime } from "../../shared/motion-timing.js";
import { spokenSubject } from "../../base/contribution-model.js";
import { labelWords } from "../../lib/text-format.js";
import { elementBorderFrame } from "../../dom/element-axes.js";
import { focusDestination, onLocationChange, focused } from "../../dom/focus.js";
import { selectionAtom, selectsIn } from "../../dom/native-selection.js";
import { afterPress } from "../../dom/press.js";
import { leaveCommand, type Leaving } from "../../records/dialog-opening.js";
import { holdFocus } from "../../dom/focus-holds.js";
import { tabStops, typesText } from "../../dom/focus-targets.js";
import { inputCount } from "../../dom/user-inputs.js";
import { focusInSight, standingAt } from "../../readings/user-place.js";
import { TEXT_FIELD } from "../../dom/control-selectors.js";
import { setAttrIfChanged, layoutPx } from "../../lib/dom-diff.js";
import { enclosingScroller } from "../../readings/scroll-containers.js";
import { declareOffFlowSurface } from "../../readings/off-flow.js";
import { drawnThreadsWithId, THREAD } from "../../records/thread/selectors.js";
import { questionHolding } from "../../records/current-target.js";
import { readWork } from "../../records/work/place.js";
import { placedThread } from "../../records/thread/placement.js";
import { scrollToElement } from "../../features/anchor-travel.js";
import { threadIdNamed, threadStateAtom } from "../../records/thread/state.js";
import { THREAD_CARD, outletThreadsAtom } from "../../records/thread/outlets.js";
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
import {
  passageBlock,
  passageGeometry,
  targetRange,
} from "../../readings/resolved-target.js";
import { floatingPlacement, floatingUi } from "./floating.js";
import { surfaceGrip } from "./surface-grip.js";
import { gripView } from "../composing/grip-view.js";
import { Writing, WritingBeacon } from "./writing-beacon.js";
import { under } from "../../lib/composed-tree.js";
import {
  renderedOrder,
  renderedUnder,
  closestAcross,
} from "../../shared/shadow-tree.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import { KeyScopeRows } from "../../dom/keyboard/key-scopes.js";
import { runsIf, type KeyScope } from "../../dom/keyboard/key-reading.js";
import { threadFocusDestination } from "../../records/thread/focus.js";
import {
  cardsDrawnAtom,
  FloatingThread,
  ThreadCard,
  ThreadCardEvents,
} from "../../records/thread/card.js";
import { inkStands } from "../composing/drawing-ink.js";
import type { DrawingInk } from "../composing/drawing-record.js";
import type { HeadLine } from "../../records/thread/thread-view.js";
import { dismissReply } from "../../records/thread/replies.js";
import { inHandAtom } from "../../records/editor-sessions.js";
import { showReturnTurn } from "../../records/thread/reply-landing.js";
import { errorOver } from "../../transport/errors.js";
import { draftIn } from "../../records/draft-editors.js";
import { alike } from "../../base/snapshot.js";
import { MarginChrome } from "../margin-chrome.js";
import { contents, objectSchema, registered } from "../../lib/effect-helpers.js";
import type { createMarginRail } from "./margin-rail.js";
import type { createMarginRoving } from "./margin-roving.js";
import {
  resolveCard,
  type CardIntent,
  type CardOrigin,
  type ResolvedCard,
} from "./margin-place.js";
import {
  annotationInventory,
  type InventoryRow as Entry,
} from "../../features/annotation-inventory.js";
import type {
  ThreadItem as Item,
  ThreadChoice as Choice,
} from "../../features/margin-model.js";
import type { ThreadRecord } from "../../records/thread/workflow.js";
import {
  drawn as destinationDrawn,
  record,
  release,
  type SendFrame as Origin,
  type ThreadDrawn,
  type ThreadPart,
  type ThreadReader,
  type OpenThread,
} from "../../records/thread/destination.js";
import type { AutoUpdateOptions, VirtualElement } from "@floating-ui/dom";
import type { Side } from "./comment-placement.js";

/** Placement and transcript bookkeeping for the thread the card draws, which the card's
 *  placement (`CardMount`) keeps for as long as it draws that thread. Which thread it
 *  is, and the row and index it stands at, are the card's place (`cardPlace`), from
 *  which everything about its live entry derives (`resolveCard`). */
type PlacementSession = {
  readonly threadKey: string;
  arriving: boolean;
  sent: CardOrigin | null;
  positionFrame: number;
  withheldFocus: ReturnType<typeof holdFocus>;
  side: ReturnType<typeof commentPlacement>;
  // The opener the card was last placed from, whose change places it afresh.
  opener: Element | null;
  width: number | null;
  // How tall the card last stood, in its own layout pixels.
  height: number | null;
  wide: boolean;
  context: Node | null;
  followed: boolean;
};

/** What the card stands by, which everything that asks where the card is reads
 *  (`subjectNow`): its thread's row, and what the thread's `anchor` resolved to. An
 *  answer that moves the anchor leaves the card by the subject it had, while the page
 *  draws it, where the user reads that answer. The next showing of the card (`route`),
 *  as a route to the thread makes, stands it by the new one. */
type Subject = {
  readonly threadKey: string;
  readonly route: string | null;
  readonly anchor: ThreadRecord["anchor"];
  readonly entry: Entry;
  readonly target: Element | null;
  readonly point: Element | null;
  readonly ink: DrawingInk | null;
  readonly placement: ReturnType<typeof placedThread>;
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
  readonly entryKey: string;
  readonly route: string | null;
  readonly ariaLabel: string;
  readonly grows: boolean;
  // The card's head line: the thread's title and its place in the row it opened from.
  readonly line: HeadLine;
};

type GripBounds = Parameters<typeof surfaceGrip>[0]["bounds"];
// The margin's rail, which the margin's chrome draws after the card (`chrome`).
type RailView = ReturnType<typeof createMarginRail>["MarginRail"];
type KeysView = ReturnType<typeof createMarginRoving>["MarginKeys"];
/** The margin's chrome layer, as the card composes it with the rail. */
export type MarginCardChrome = ReturnType<
  ReturnType<typeof createMarginCard>["chrome"]
>;

const ShownCardPropsSchema = objectSchema<ShownCardProps>();
const ShownCard = Schema.NullOr(ShownCardPropsSchema);
const MarginCardProps = Schema.Struct({
  shown: ShownCard,
  // Whether the entry the card hangs from stands to be returned to (`cardKeys`).
  opener: Schema.Boolean,
});
type MarginCardProps = (typeof MarginCardProps)["Type"];

const MarginCardModel = Schema.Struct({
  // Keeps the last shown thread inert while the closing opacity transition plays.
  fading: ShownCard,
  // Whether focus, as it last moved, stands on the card's first tab stop, which
  // Shift+Tab leaves for the entry (`cardKeys`).
  first: Schema.Boolean,
});

const MarginCardMessage = UiSchema.TaggedEnum({
  Opened: {},
  Closing: {
    snapshot: ShownCardPropsSchema,
  },
  FadeFinished: {},
  // What the thread the card draws said (`actOn`).
  Heard: { event: ThreadCardEvents },
  MovedFocus: { first: Schema.Boolean },
  PressedKey: { command: Schema.String },
});

/** The key scope the card carries, which says the user is in it. */
export const CARD_SCOPE = "margin.card";

const MarginCardAction = UiSchema.TaggedEnum({
  Heard: { event: ThreadCardEvents },
  Retire: {},
  LeaveForOpener: {},
});

class MarginCardAct extends Command.Service<MarginCardAct>()("MarginCard.act", {
  args: { act: MarginCardAction },
}) {}

// Whether `node` is the first of the card's tab stops.
const firstIn = (card: Element, node: Element | null) =>
  node !== null &&
  under(node, card) &&
  !tabStops(card).some(
    (stop) =>
      stop !== node && !renderedUnder(node, stop) && renderedOrder(stop, node) < 0,
  );

// The card stands in the chrome right after the margin's rail, which holds the entry
// it hangs from, so the browser's own Tab order goes from the rail's stop into the card
// and on from its last stop past the rail, as a popover's goes after its invoker
// (`MarginChromeView`). The rail's one stop is the entry only while the user stands on
// it, so from the card's first stop Shift+Tab goes back onto the entry the card hangs
// from rather than onto whatever row holds the rail's stop.
const cardKeys = (threadKey: string, opener: boolean, first: boolean): KeyScope => ({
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
      does: runsIf(opener && first),
    },
  ],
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

// What moves the card besides the scrolls and covers its driver hears: the window's size,
// a shift of what it stands by, and that element's size.
const cardAutoUpdate = (
  reference: VirtualElement & { contextElement: Element },
  card: HTMLElement,
  update: () => void,
  options: AutoUpdateOptions,
) => {
  const stopAuto = floatingUi.autoUpdate(reference, card, update, {
    ...options,
    elementResize: false,
  });
  const sizes = sizeObserver(() => update());
  sizes.observe(reference.contextElement);
  return () => {
    sizes.disconnect();
    stopAuto();
  };
};

const THREAD_SIDES = { right: "right", left: "left", bottom: "below", top: "above" };

// The card, its face and the list its thread stands in, as the view draws them.
const CardRef = Html.ref("MarginCard.card", "div");
const cardElement = () => document.getElementById(THREAD_CARD);
const faceOf = (card: Element | null) =>
  card?.querySelector<HTMLElement>(":scope > .lf-margin-preview-card") ?? null;
const listOf = (card: Element | null) =>
  faceOf(card)?.querySelector<HTMLElement>(":scope > .lf-margin-preview-list") ?? null;
// The card's transcript, which its thread draws (card.ts).
const transcriptOf = (card: Element | null) =>
  listOf(card)?.querySelector<HTMLElement>(
    ".lf-margin-thread .lf-page-thread .lf-thread-transcript",
  ) ?? null;

function cardAriaLabel(entry: Entry, item: Item) {
  const passage = threadPassage(item.thread);
  const quoted = passage
    ? inlineText(anchorLabel(passage, item.thread.root.about))
    : null;
  const title = labelWords(quoted || inlineText(entry.title));
  return `Thread for ${spokenSubject(title)}`;
}

export function createMarginCard({
  inventoryAtom,
  controlFor,
  openPageThread,
  openInPanel,
  onClose,
  dismiss,
  drawn = destinationDrawn,
  opening = { record, release },
}: {
  // The inventory as the card's place was last decided against (margin-projection.js,
  // `followCard`), which the card resolves its place in.
  inventoryAtom: Atom.Atom<readonly Entry[]>;
  controlFor: (get: AtomRead, entry: Entry, accompanies: boolean) => Element | null;
  openPageThread: OpenThread;
  openInPanel: (id: string) => unknown;
  onClose: (closed: CardIntent | null) => void;
  // The card's own close, from its Close and its Escape, which the margin lands.
  dismiss: () => void;
  drawn?: (get: AtomRead) => ThreadDrawn | null;
  opening?: Readonly<{ record: typeof record; release: typeof release }>;
}) {
  // Where the card stands for the thread the opening puts in it (margin-place.js,
  // `CardIntent`): the row and index it stands at, and how it was opened, kept for the
  // thread it was set for while the card draws it. Which thread the card shows is the
  // reading's (`drawn`); everything about its live entry, thread record, and opener
  // control derives from the inventory.
  // A close that takes the card away records with it where it lets go of the user the
  // card held (`close`), which the view hands on as it hears the close (`LeaveCard`);
  // the card standing again owes no one that landing.
  const cardPlace = createStateAtom<{
    readonly place: CardIntent | null;
    readonly leaving: Leaving | null;
  }>(
    { place: null, leaving: null },
    { equals: (a, b) => a.leaving === b.leaving && sameFields(a.place, b.place) },
  );
  const ownPlace = () => cardPlace.peek().place;
  // The place the reading puts in the card: the card's place, for the thread the
  // reading draws there, whether or not the margin has drawn its row yet.
  const placed = (get: AtomRead) => {
    const at = drawn(get);
    const { place } = get(cardPlace.atom);
    return at?.at === "card" && place?.threadKey === at.id ? place : null;
  };
  const shownCardAtom: Atom.Atom<ResolvedCard | null> = Atom.make((get) => {
    const place = placed(get);
    return place
      ? resolveCard(place, get(inventoryAtom), get(outletThreadsAtom))
      : null;
  });
  const placedAtom = Atom.make((get) => placed(get));
  const placedNow = () => readAtom(placedAtom);
  // Whether the card stands clear of the room it is placed in, as its placement last
  // found it (`CardMount`).
  const cardAway = createStateAtom(false);
  const { targetFor, entryPoint, entryPlace } = annotationInventory;
  // What the card shows now, which its own acts read.
  const shownNow = () => readAtom(shownCardAtom);
  const previewOpen = () => shownNow() !== null;
  const selection = (get: AtomRead): ResolvedCard | null => get(shownCardAtom);
  const openerControl = (get: AtomRead): Element | null => {
    const shown = get(shownCardAtom);
    if (!shown) return null;
    const control = controlFor(get, shown.entry, shown.intent.accompanies);
    return control?.isConnected ? control : null;
  };
  const visibleOpener = (get: AtomRead): Element | null => {
    const control = openerControl(get);
    return control?.checkVisibility() ? control : null;
  };

  // What a move of the card leaves for its placement, which it reads as it places: where
  // the transcript stood as a route moved the card's place, which the fit holds while
  // the user has done nothing since (`held`); and the thread a margin move puts the user
  // on once the card draws it (`setIntent`, `landing`).
  let held: { key: string; input: number; scroll: number } | null = null;
  let landing: string | null = null;
  // Whether a route's show is under way, which the margin's pass leaves alone.
  let preparing = false;
  // Moved as what the card is placed by moves while its place stands (`CardMount`): its
  // row, which it follows at once, and the room it has, which it follows in the next frame.
  const rowMoved = invalidation();
  const roomMoved = invalidation();
  // The card's placement as it last landed (`CardMount`): the route it answers, which
  // the card's place named as it began, the thread it stands for and on which side;
  // none while the card stands for no thread. Each landing is a value of its own.
  const landed = createStateAtom<{
    readonly route: string | null;
    readonly key: string;
    readonly side: Side;
  } | null>(null);
  // What the card was last placed by; none while the card stands for no thread.
  const placedBy = createStateAtom<Subject | null>(null, { equals: sameFields });
  // Whether the card stands for `key` as its place now asks, by a landing after
  // `before`: false once the reading puts another thread or none in the card, and null
  // until either holds.
  const answered =
    (key: string, before: unknown = null) =>
    (get: AtomRead) => {
      const place = get(placedAtom);
      if (place?.threadKey !== key) return false;
      const stood = get(landed.atom);
      return stood && stood !== before && stood.route === place.route ? true : null;
    };

  // Moved as the card's own nodes change, as it is built and as it is shown or made
  // inert to fade out, so a reading of its tab stops or of the thread it draws asks
  // them again; its thread's card moves its own (card.ts, `cardsDrawnAtom`).
  const cardDrawn = invalidation();

  function stepPreviewThread(step: -1 | 1) {
    const shown = shownNow();
    if (!shown) return;
    const threadItems = shown.choice.items;
    const next = ListNavigation.step(shown.index, threadItems.length - 1, step, "none");
    const item = threadItems[next];
    if (next === shown.index || !item) return;
    dismissReply(shown.threadKey);
    void openPageThread(item.thread.id);
  }

  const cardPropsAtom: Atom.Atom<MarginCardProps> = Atom.make((get) => {
    const shown = get(shownCardAtom);
    return {
      shown: shown && {
        threadKey: shown.threadKey,
        itemId: shown.item.id,
        entryKey: shown.entry.key,
        route: shown.intent.route,
        ariaLabel: cardAriaLabel(shown.entry, shown.item),
        grows: Boolean(shown.intent.origin),
        line: {
          title: threadHeadingWords(get, shown.item.thread),
          index: shown.index,
          count: shown.choice.items.length,
        },
      },
      opener: shown !== null && openerControl(get) !== null,
    };
  }).pipe(Atom.withEquality(Equal.equals));
  const CardProps = UiAtom.share(cardPropsAtom, { name: "MarginCardProps" });

  function keptLine(card: Element, side: Side) {
    const active = focused(readAtom);
    const typing = Boolean(
      active && under(active, card) && typesText(active) && focusInSight(),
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
    return { active, line, typing, writing, beside };
  }

  // What the user has in hand, and the page's questions with their answers.
  const newsHoldAtom = Atom.make((get) => [get(inHandAtom), readWork(get)] as const);

  // Whether growth at the end of the card's thread moves what the user is on (card.ts,
  // `FloatingThread`), by the line the card keeps still where it stands.
  function endNewsMoves() {
    const card = cardElement();
    const shown = shownNow();
    const standing = landed.peek();
    if (!card || !standing || standing.key !== shown?.threadKey) return false;
    const [hand, work] = readAtom(newsHoldAtom);
    if (hand === "press") return true;
    // Over words selected in the thread the card keeps its height (`measureThreadCard`).
    if (selectsIn(transcriptOf(card))) return false;
    const { active, line } = keptLine(card, standing.side);
    // Held by its top the card still rises for an answer that outgrows the room under it,
    // and widens for a long one, so either moves what the user has in hand.
    if (line === "top") return Boolean(hand && under(hand, card));
    const at = active && under(active, card) ? focusInSight() : null;
    // On a question they have answered in the card they wait for the reply, as on the
    // thread, where a send leaves them. While they still choose, its answers keep their
    // place. A question the thread is about (`questionAt`) says nothing of where they are.
    if (at && !hand && questionHolding(work, at)?.answered) return false;
    const on = at && standingAt(at);
    return !(on && (on.matches(THREAD) || closestAcross(on, ".lf-thread-reply")));
  }

  // The margin row a card with no target stands by, for which its opener is drawn.
  function threadCardCluster(entry: Entry) {
    const control = openerControl(readAtom)!;
    const row = control.closest("[data-lf-margin-for]") ?? control;
    if (row.checkVisibility()) return row;
    return entryPlace(entry) ?? row;
  }

  // What the card stands by now, against what it was last placed by (`Subject`).
  function subjectAt(get: AtomRead): Subject | null {
    const shown = get(shownCardAtom);
    if (!shown) return null;
    const { intent, entry, threadKey } = shown;
    const { thread } = shown.item;
    const { id, anchor } = thread;
    const by = get(placedBy.atom);
    const last = by?.threadKey === threadKey && by.route === intent.route ? by : null;
    if (last?.target?.isConnected && !alike(last.anchor, anchor)) return last;
    return {
      threadKey,
      route: intent.route,
      anchor,
      entry,
      target: targetFor(entry),
      point: entryPoint(entry),
      ink: (inkStands(get, thread) && thread.root.drawing) || null,
      placement: placedThread(get, id),
    };
  }
  const subjectNow = () => subjectAt(readAtom);

  // The placement of the words the card stands by. Words a revision rewrote left their
  // ranges, and the card stands by their element.
  const passageOf = ({ anchor, point, placement }: Subject) =>
    !point && anchor?.quote && placement?.ranges?.every((range) => !range.collapsed)
      ? placement
      : null;

  function threadCardPlace(subject: Subject) {
    const { entry, target, point, ink } = subject;
    if (!target) {
      const near = clusterClearance(threadCardCluster(entry));
      const { element: cluster, extent } = near;
      return {
        element: cluster,
        place: {
          ...near,
          contextNode: cluster,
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
    const passage = passageOf(subject);
    const words = passageGeometry(passage);
    const place = commentAttachment({
      target,
      point,
      ink,
      passage: words && { ...words, whole: Boolean(passageBlock(passage)) },
    });
    return { element: place?.element ?? target, place };
  }

  function threadCardClearance({ entry, target, point, ink }: Subject) {
    return target
      ? attachmentClearance(target, point, ink)
      : clusterClearance(threadCardCluster(entry));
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

  // The card's placement, for as long as the card stands: one Floating UI driver follows
  // it across the threads it draws and stops once it has faded out (`fading`); a
  // thread of its own starts a session afresh (`PlacementSession`), and a row or an
  // opener of its own forgets the side it stood on. Size is fitted before paint, after
  // the draw that changed what the card shows commits, as its args reach it, a
  // route's own `route` among them. It places again as its row or its room moves
  // (`rowMoved`, `roomMoved`), as its face resizes, as the user moves into or out of its
  // reply or types there, and as its grip drops it.
  const PlaceArgs = Schema.Struct({
    thread: Schema.NullOr(Schema.String),
    entry: Schema.NullOr(Schema.String),
    route: Schema.NullOr(Schema.String),
    fading: Schema.Boolean,
  });
  type PlaceArgs = typeof PlaceArgs.Type;
  const CardMount = Mount.makeStream(
    "MarginCard.card",
    { args: PlaceArgs.fields },
    (card: HTMLElement, _args, changes: Stream.Stream<PlaceArgs>) =>
      Stream.unwrap(
        Effect.map(AtomRegistry.AtomRegistry, (registry) =>
          Stream.callback<typeof MarginCardMessage.Type>((queue) =>
            Effect.gen(function* () {
              // Whether focus stands on the card's first stop, which its keys read
              // (`cardKeys`).
              yield* registered(() => {
                const moved = (node: Element | null) =>
                  Queue.offerUnsafe(
                    queue,
                    MarginCardMessage.MovedFocus({ first: firstIn(card, node) }),
                  );
                moved(focused(readAtom));
                return onLocationChange((node) => moved(node));
              });
              // The opacity fade-out wait on the card. Reopening while fading replaces
              // `currentFade` and cancels completion.
              let currentFade: Animation | null = null;
              const fadeOut = (fading: boolean) => {
                currentFade = null;
                invalidate(cardDrawn);
                if (!fading) return;
                delete card.dataset.lfThreadPlacement;
                const fade = card.hidden
                  ? null
                  : card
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
              };
              yield* Effect.addFinalizer(() =>
                Effect.sync(() => {
                  currentFade = null;
                }),
              );
              const face = faceOf(card)!;
              const list = listOf(card)!;
              let session: PlacementSession | null = null;
              let carryPlaced: (() => void) | null = null;
              const driver = yield* floatingPlacement({
                floating: card,
                update: () => schedule(),
              }).pipe(Effect.provideService(AtomRegistry.AtomRegistry, registry));

              // Constant-footprint WAAPI outward expansion for comment-box Send
              // (`session.sent.field`).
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
              const contentScrollH = () =>
                list.scrollHeight + (transcriptOf(card)?.scrollHeight ?? 0);
              const cardMotion = {
                suspendForFit(roomH: number) {
                  if (!running) return;
                  if (
                    Math.abs(contentScrollH() - running.scrollH) <= 1 &&
                    Math.abs(elementBorderFrame(card).width - running.width) <= 1 &&
                    elementBorderFrame(card).height <= roomH + 0.5
                  )
                    return;
                  clearMotion();
                },
                play(box: DOMRect, scaleY: number, from: DOMRect) {
                  clearMotion();
                  const toH = elementBorderFrame(face).height;
                  const listH = elementBorderFrame(list).height;
                  if (toH <= 0 || listH <= 0) return;
                  const dTop = Math.max(0, (from.top - box.top) / scaleY);
                  const dBot = Math.max(0, (box.bottom - from.bottom) / scaleY);
                  const fromH = toH - dTop - dBot;
                  if (fromH <= 0 || dTop + dBot < 1) return;
                  const scrollH = contentScrollH();
                  const width = elementBorderFrame(card).width;
                  const restTop =
                    Number.parseFloat(getComputedStyle(list).marginTop) || 0;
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
                    list,
                    [
                      {
                        flexShrink: 0,
                        height: `${listH}px`,
                        marginTop: `${restTop - dTop}px`,
                      },
                      {
                        flexShrink: 0,
                        height: `${listH}px`,
                        marginTop: `${restTop}px`,
                      },
                    ],
                    { duration, easing },
                  );
                  running = { outer, inner, scrollH, width };
                },
              };

              const shadowReach = () => {
                const style = getComputedStyle(card);
                const drop =
                  Number.parseFloat(style.getPropertyValue("--lf-raise-3-drop")) || 0;
                const blur =
                  Number.parseFloat(style.getPropertyValue("--lf-raise-3-blur")) || 0;
                return drop + 2 * blur;
              };

              function placeNow(active: PlacementSession) {
                cancelRender(active.positionFrame);
                active.positionFrame = 0;
                return placeThread();
              }
              function schedule() {
                const active = session;
                if (
                  !active ||
                  active.positionFrame ||
                  card.hasAttribute("data-lf-carried")
                )
                  return;
                active.positionFrame = nextRender(() => {
                  active.positionFrame = 0;
                  if (session === active) placeThread();
                });
              }
              function forget(active: PlacementSession, clearHeightCap = false) {
                cancelRender(active.positionFrame);
                active.positionFrame = 0;
                active.side.forget();
                if (clearHeightCap) card.style.removeProperty("max-height");
                cardAway.set(false);
              }
              function retire() {
                carryPlaced?.();
                const active = session;
                session = null;
                landed.set(null);
                placedBy.set(null);
                if (!active) return;
                cancelRender(active.positionFrame);
                driver.place(Effect.void);
                card.style.removeProperty("visibility");
              }
              function start(key: string, intent: CardIntent): PlacementSession {
                clearMotion();
                retire();
                const origin = intent.origin;
                const created: PlacementSession = {
                  threadKey: key,
                  arriving: true,
                  sent: origin,
                  positionFrame: 0,
                  withheldFocus: null,
                  side: commentPlacement(),
                  opener: null,
                  width: null,
                  height: null,
                  wide: false,
                  context: null,
                  followed: false,
                };
                session = created;
                cardAway.set(false);
                card.style.removeProperty("width");
                card.style.removeProperty("max-height");
                if (origin) created.side.adopt(origin);
                return created;
              }

              function measureThreadCard(
                room: number,
                cap: number,
                reading: Reading | null,
                active: PlacementSession,
                thread: ThreadRecord,
                ownLine: boolean,
              ) {
                // An arriving card fits itself at once, since the turn it opens at is
                // scrolled to in this same measure.
                const delivering = !active.arriving && deliveringSizes();
                if (
                  delivering &&
                  card.style.getPropertyValue("width") !== layoutPx(room)
                ) {
                  schedule();
                  return card.getBoundingClientRect().height;
                }
                card.style.setProperty("width", layoutPx(room));
                const transcript = transcriptOf(card);
                const height = elementBorderFrame(card).height;
                if (reading?.keepTop && transcript)
                  cap = Math.min(
                    cap,
                    height + Math.max(0, scrollLimit(transcript) - reading.scroll),
                  );
                // Words selected in the thread stay where they are: what arrives goes on
                // below the transcript's fold, behind New reply.
                if (active.height !== null && selectsIn(transcript))
                  cap = Math.min(cap, active.height);
                const worn = parseFloat(card.style.getPropertyValue("max-height"));
                const scrolls = (box: Element | null) =>
                  Boolean(box && box.scrollHeight > box.clientHeight + 0.5);
                const overflow = [transcript, ...list.querySelectorAll(REPLY_BOX)].some(
                  scrolls,
                );
                const fits =
                  !(worn >= 0) ||
                  cap < height - 0.5 ||
                  (overflow && cap > height + 0.5);
                const wornShare = parseFloat(
                  transcript?.style.getPropertyValue("max-height") ?? "",
                );
                const share =
                  ownLine && transcript && scrolls(transcript)
                    ? Math.max(
                        0,
                        cap - (height - elementBorderFrame(transcript).height),
                      )
                    : null;
                const shares =
                  share === null
                    ? wornShare >= 0
                    : !(Math.abs(wornShare - share) < 0.5);
                if (delivering) {
                  if (fits || shares) schedule();
                } else {
                  if (fits) card.style.setProperty("max-height", layoutPx(cap));
                  if (shares)
                    transcript?.style.setProperty(
                      "max-height",
                      share === null ? "" : layoutPx(share),
                    );
                }
                if (reading?.latest) showArrival(active, thread, reading.transcript);
                return card.getBoundingClientRect().height;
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

              // Says whether a placement is under way.
              const placeThread = (): boolean =>
                driver.place(placing).pollUnsafe() === undefined;
              const placing = Effect.gen(function* () {
                const active = session;
                const shown = readAtom(shownCardAtom);
                const control = openerControl(readAtom);
                const subject = subjectNow();
                if (
                  !active ||
                  !shown ||
                  active.threadKey !== shown.threadKey ||
                  !control ||
                  !subject
                )
                  return;
                // A row of its own, or an opener the margin drew anew, places the card afresh,
                // and a row of its own lets go of the height its last row capped it at.
                const last = placedBy.peek();
                placedBy.set(subject);
                if (last && last.entry.key !== subject.entry.key) forget(active, true);
                else if (last && last !== subject && active.opener !== control)
                  forget(active);
                active.opener = control;
                const thread = shown.item.thread;
                const { route, scroll } = shown.intent;
                let reading: Reading | null = null;
                const { element, place } = threadCardPlace(subject);
                const watch = () =>
                  driver.watch(
                    element,
                    {
                      contextElement: element,
                      getBoundingClientRect: () => {
                        const live = openerControl(readAtom) && subjectNow();
                        const box =
                          (live && threadCardPlace(live).place?.clear) ??
                          element.getBoundingClientRect();
                        return new DOMRect(box.left, box.top, box.width, box.height);
                      },
                    },
                    cardAutoUpdate,
                  );
                if (!place) {
                  const withhold = () => {
                    if (card.style.visibility !== "hidden") {
                      active.withheldFocus = holdFocus(card);
                      card.style.visibility = "hidden";
                    }
                    cardAway.set(true);
                    watch();
                  };
                  const { target } = subject;
                  if (target && !target.isConnected) {
                    cancelRender(active.positionFrame);
                    active.positionFrame = nextRender(() => {
                      active.positionFrame = 0;
                      if (target.isConnected) placeThread();
                      else if (openerControl(readAtom)) withhold();
                    });
                  } else withhold();
                  return;
                }
                const boundary = commentBoundary({
                  scroller: place.scroller,
                  context: place.contextNode,
                  at: { x: place.column ?? place.extent.left, y: place.row },
                });
                active.context = place.contextNode;
                if (!boundary.width || !boundary.height) {
                  watch();
                  return;
                }
                const { scroller } = boundary;
                const seat = active.side.choose({
                  ...place,
                  boundary,
                  scroller,
                  coarse: coarsePointer.matches,
                });
                const { side, fresh, opening } = seat;
                const kept = keptLine(card, side);
                const line = seat.adopted ? attachedEdge(side) : kept.line;
                const rises =
                  !seat.adopted &&
                  (line === "top"
                    ? kept.beside || seat.cramped
                    : line === "foot" && !kept.writing);
                setAttrIfChanged(
                  card,
                  "data-lf-rises",
                  line !== "top" || rises ? "" : null,
                );
                const signal = yield* Effect.abortSignal;
                const { reference, placement, middleware, plane } = seat.options({
                  ...place,
                  boundary,
                  fit({ width, height, stood: room, scale, stationary }) {
                    if (signal.aborted) return;
                    cardMotion.suspendForFit(Math.max(room, height));
                    const prior =
                      held?.key === active.threadKey && held.input === inputCount()
                        ? held
                        : null;
                    const transcript = transcriptOf(card);
                    reading ??= transcript && {
                      scroll: prior?.scroll ?? transcript.scrollTop,
                      keepTop: stationary && !fresh && line === "top" && !kept.typing,
                      latest: active.arriving,
                      transcript,
                    };
                    if (fresh) active.width = null;
                    const carried = (active.width ?? Infinity) / scale.x;
                    const narrow = Math.min(
                      Math.max(cardMinimum(), active.sent?.width ?? 0),
                      cardMeasure(),
                      width,
                      carried,
                    );
                    const roomFor = () =>
                      active.wide ? Math.min(cardMeasure(), width, carried) : narrow;
                    const outgrown = () =>
                      !kept.writing &&
                      !selectsIn(transcript) &&
                      standsTall(card.querySelectorAll(".lf-msg-text:not([hidden] *)"));
                    const stoodNarrow = Math.abs(card.offsetWidth - narrow) < 0.5;
                    if (!active.wide && stoodNarrow && outgrown()) active.wide = true;
                    const measure = () =>
                      measureThreadCard(
                        roomFor(),
                        Math.max(room, height),
                        reading,
                        active,
                        thread,
                        line === "line",
                      );
                    let fitted = measure();
                    if (!active.wide && !stoodNarrow && outgrown()) {
                      active.wide = true;
                      fitted = measure();
                    }
                    setAttrIfChanged(
                      card,
                      "data-lf-widens",
                      roomFor() === narrow && narrow < cardMeasure() ? "" : null,
                    );
                    if (
                      opening &&
                      scroll &&
                      (side === "top" || side === "bottom") &&
                      makeRoom(
                        side,
                        threadCardClearance(subject),
                        fitted,
                        boundary,
                        scroller,
                      )
                    ) {
                      active.side.scrolled();
                      placeThread();
                    }
                  },
                  keeps: line,
                  under: () =>
                    list
                      .querySelector(".lf-thread-reply .lf-compose-field")
                      ?.getBoundingClientRect().height ?? 0,
                  rises,
                });
                watch();
                const position = yield* driver.position(
                  floatingUi.computePosition,
                  commentReference(place, reference),
                  { placement, middleware },
                  plane,
                  place.element,
                );
                active.arriving = false;
                active.height = elementBorderFrame(card).height;
                if (held?.key === active.threadKey) held = null;
                const { scale } = active.side.landed(position);
                const anew = !active.followed;
                if (anew) active.followed = true;
                const region = boundary.cut;
                const reach = region ? shadowReach() : 0;
                driver.stand(position);
                carryPlaced?.();
                setAttrIfChanged(card, "data-lf-thread-placement", THREAD_SIDES[side]);
                const box = driver.clientBox(position);
                if (anew && active.sent)
                  cardMotion.play(box, scale.y, active.sent.field);
                card.style.removeProperty("visibility");
                if (region) {
                  const cuts = {
                    "--lf-cut-top": (region.top - box.top) / scale.y,
                    "--lf-cut-right": (box.right - region.right) / scale.x,
                    "--lf-cut-bottom": (box.bottom - region.bottom) / scale.y,
                    "--lf-cut-left": (region.left - box.left) / scale.x,
                  };
                  for (const [edge, cut] of Object.entries(cuts))
                    card.style.setProperty(edge, layoutPx(Math.max(cut, -reach)));
                } else for (const edge of CUT_EDGES) card.style.removeProperty(edge);
                active.withheldFocus?.();
                active.withheldFocus = null;
                cardAway.set(box.bottom <= boundary.top || box.top >= boundary.bottom);
                // Its thread fits its answer to where the card stands in this task,
                // which may follow a draw that changed the card's content.
                landed.set({
                  route,
                  key: active.threadKey,
                  side,
                });
                if (driver.resized()) placeNow(active);
              }).pipe(
                Effect.scoped,
                Effect.tapDefect(() => Effect.sync(close)),
              );

              // The thread the card draws, as each draw that changes it commits: a thread of its
              // own starts a session, and the card places, unless it is fading out, when its
              // driver stops once the fade has ended.
              const follow = ({ thread, fading }: PlaceArgs) => {
                if (thread === null) {
                  retire();
                  clearMotion();
                  if (!fading) {
                    driver.stop();
                    for (const edge of CUT_EDGES) card.style.removeProperty(edge);
                  }
                  return;
                }
                const intent = ownPlace();
                if (!intent) return;
                if (session?.threadKey !== thread) start(thread, intent);
                const active = session!;
                // A margin move that lands on the card puts the user on its thread once the
                // card draws it (`setIntent`, `land`); one the card draws another thread
                // before is let go.
                if (landing !== null) {
                  const asked = landing;
                  landing = null;
                  const destination =
                    asked === thread ? focusTarget(thread, { part: "thread" }) : null;
                  if (destination) focusDestination(destination, "move");
                }
                placeNow(active);
              };

              yield* registered(() => {
                const carry = surfaceGrip({
                  surface: card,
                  bounds: (() =>
                    commentBoundary({
                      context: session?.context,
                    })) as GripBounds,
                  dropped: (box) => {
                    const active = session;
                    if (!active) return;
                    if (box) {
                      active.width = box.width;
                      active.side.adopt({
                        box,
                        placement: { ...active.side.capture(), moved: true },
                      });
                    }
                    clearMotion();
                    placeThread();
                  },
                });
                carryPlaced = carry.placed;
                const faceSizes = sizeObserver(() => {
                  const active = session;
                  if (
                    !active ||
                    !card.hasAttribute("data-lf-thread-placement") ||
                    card.hasAttribute("data-lf-carried") ||
                    running
                  )
                    return;
                  placeNow(active);
                });
                faceSizes.observe(face);
                // Words typed in the card stop its opening's motion, and a move into or out
                // of its reply places it again, as the line it keeps still may change.
                const typed = () => clearMotion();
                card.addEventListener("input", typed);
                const stopLocation = onLocationChange((node, cause, left) => {
                  const into =
                    node &&
                    under(node, card) &&
                    closestAcross(node, ".lf-thread-reply") &&
                    cause !== "return" &&
                    cause !== "drop";
                  const row =
                    left &&
                    under(left, card) &&
                    closestAcross(left, ".lf-thread-reply");
                  if (into) schedule();
                  else if (row && !(node && under(node, row))) afterPress(schedule);
                });
                const offFlow = declareOffFlowSurface(card, {
                  standing: () => {
                    const active = session;
                    if (!active || card.hasAttribute("data-lf-carried")) return null;
                    if (driver.resized()) {
                      const before = landed.peek();
                      return placeNow(active)
                        ? until(answered(active.threadKey, before))
                        : null;
                    }
                    // Tab can finish a walk and enter its card in one task.
                    // The CSS anchor follows the passage at the next layout.
                    return scrollDrawn()?.then(() => session === active) ?? null;
                  },
                  subject: () => {
                    const subject = subjectNow();
                    if (!subject) return null;
                    const words = targetRange(passageOf(subject));
                    return words && !words.collapsed
                      ? words
                      : (subject.point ?? subject.target);
                  },
                  bringBack: () => {
                    const subject = subjectNow();
                    return scrollToElement(
                      subject?.point ?? subject?.target ?? openerControl(readAtom),
                      "nearest",
                    );
                  },
                });
                return () => {
                  offFlow();
                  stopLocation();
                  card.removeEventListener("input", typed);
                  faceSizes.disconnect();
                  carry.stop();
                  retire();
                  clearMotion();
                  driver.stop();
                };
              });
              yield* registered(() =>
                registry.subscribe(rowMoved, () => session && placeNow(session)),
              );
              // The card takes its own height again once the user lets go of the words.
              let selecting = false;
              yield* registered(() =>
                registry.subscribe(selectionAtom, () => {
                  const selects = selectsIn(transcriptOf(card));
                  if (selecting && !selects) afterPress(schedule);
                  selecting = selects;
                }),
              );
              for (const moved of [roomMoved, roomChanged])
                yield* registered(() => registry.subscribe(moved, schedule));
              yield* Stream.runForEach(changes, (args) =>
                Effect.sync(() => {
                  fadeOut(args.fading);
                  follow(args);
                }),
              ).pipe(Effect.forkScoped);
            }),
          ),
        ),
      ),
  );

  // What the card does on the margin and the opening for what its thread said.
  function actOn(event: ThreadCardEvents) {
    switch (event._tag) {
      case "Stepped":
        stepPreviewThread(event.delta);
        break;
      case "Dismissed":
        dismiss();
        break;
      // The panel takes the thread, and the card goes as the reading moves it.
      case "OpenedInPanel":
        openInPanel(event.id);
        break;
      // The line the card keeps still may follow what the reply box holds (`keptLine`),
      // so the card places again in the next frame (`CardMount`).
      case "ReplyChanged":
        invalidate(roomMoved);
        break;
    }
  }
  const cardCommandsLayer = MarginCardAct.toLayer(
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const run = MarginCardAction.match({
        Heard: ({ event }) => actOn(event),
        // The reading moved the card's thread elsewhere (`close`); a place the margin
        // has yet to draw the row of stays.
        Retire: () => {
          if (!placedNow()) close();
        },
        // Shift+Tab from the card's first stop goes back onto the entry it hangs from
        // (`cardKeys`).
        LeaveForOpener: () => {
          const target = visibleOpener((atom) => registry.get(atom));
          if (target) focusDestination(target, "step");
        },
      });
      return ({ act }) => Effect.sync(() => run(act));
    }),
  );
  // Hands on the user whom the card's close let go of, as the card's place records
  // (`close`). The card's own fields stand inert as it fades, so the landing lets go of
  // one still holding focus (records/dialog-opening.js, `leaveCommand`).
  const LeaveCard = leaveCommand(
    "MarginCard.leave",
    () => cardPlace.peek().leaving,
    CardRef,
  );

  const MarginCard = Html.component({
    name: "MarginCard",
    props: MarginCardProps,
    model: MarginCardModel,
    message: MarginCardMessage,
  }).make({
    init: () => ({ fading: null, first: false }),
    onPropsChange: (props, previous) => {
      if (props.shown === null && previous.shown !== null)
        return MarginCardMessage.Closing({ snapshot: previous.shown });
      if (props.shown !== null && previous.shown === null)
        return MarginCardMessage.Opened();
      return undefined;
    },
    update: {
      Opened: ($) => $.evolve({ fading: null }),
      Closing: ($, { snapshot }) =>
        $.evolve({ fading: snapshot })
          .run(MarginCardAct.make({ act: MarginCardAction.Retire() }))
          .run(LeaveCard.make({})),
      FadeFinished: ($) =>
        $.props.shown !== null || $.model.fading === null
          ? $.model
          : $.evolve({ fading: null }),
      Heard: ($, { event }) =>
        $.run(MarginCardAct.make({ act: MarginCardAction.Heard({ event }) })),
      MovedFocus: ($, { first }) =>
        first === $.model.first ? $.model : $.evolve({ first }),
      // A press the card's keys still offer.
      PressedKey: ($, { command }) => {
        const { shown, opener } = $.props;
        const row = shown
          ? cardKeys(shown.threadKey, opener, $.model.first).rows.find(
              (one) => one.command === command,
            )
          : undefined;
        return row?.does === "runs"
          ? $.run(MarginCardAct.make({ act: MarginCardAction.LeaveForOpener() }))
          : $.model;
      },
    },
    view: (h, model) => {
      const shown = h.props.shown;
      const active = shown ?? model.fading;
      const fading = shown === null && model.fading !== null;
      return h.div
        .ref(CardRef)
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
        .onMount(
          CardMount({
            thread: shown?.threadKey ?? null,
            entry: shown?.entryKey ?? null,
            route: shown?.route ?? null,
            fading,
          }),
        )
        .children(
          shown
            ? KeyScopeRows(h, {
                key: "keys",
                props: {
                  scope: cardKeys(shown.threadKey, h.props.opener, model.first),
                },
                onEmit: {
                  Pressed: ({ command }) => MarginCardMessage.PressedKey({ command }),
                },
              })
            : null,
          gripView(h),
          h.div
            .key("face")
            .class("lf-margin-preview-card")
            .attr("data-lf-focus-face", "over")
            .children(
              h.div.class("lf-margin-preview-list").children(
                active
                  ? h.div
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
                              leaving: fading,
                              line: active.line,
                              region: "margin-thread",
                            },
                            onEmit: (event: ThreadCardEvents) =>
                              MarginCardMessage.Heard({ event }),
                          }),
                        ),
                      )
                  : null,
              ),
            ),
        );
    },
  });

  // The margin's chrome (annotations/margin-chrome.js): the rail (margin-rail.js), and
  // after it the card, which its thread asks the margin's growth rule as it decides
  // (card.ts, `FloatingThread`), with what follows the page's readings for them
  // (`follows`), the beacon toward a comment box a scroll carried away
  // (writing-beacon.js), and the margin's keys. The card follows the rail so that Tab
  // reaches it from the rail's stop and leaves it past the rail (`cardKeys`); their
  // z-indexes, not this order, decide which paints over the other. The application
  // builds it on Effect UI's sync Scheduler, with the root's other views
  // (application.js, `applicationLayer`): what the user types in the card's reply
  // reaches its draft in the task they type in.
  const chrome = (
    rail: RailView,
    keys: readonly KeysView[],
    follows: Layer.Layer<never, never, AtomRegistry.AtomRegistry>,
  ) => {
    const MarginChromeView = Html.component({
      name: "MarginChromeView",
      props: Schema.Struct({}),
      model: Schema.Null,
      message: Schema.Never,
      reads: { card: CardProps, writing: Writing },
    }).make({
      init: () => null,
      update: {},
      view: (h) =>
        contents(h, [
          rail(h, { key: "rail", props: {} }),
          MarginCard(h, { key: "card", props: h.reads.card }),
          h.reads.writing ? WritingBeacon(h, { key: "beacon" }) : null,
          ...keys.map((Keys) => Keys(h, {})),
        ]),
    });
    return MarginChrome.toLayer(
      Component.provide(
        MarginChromeView,
        Layer.mergeAll(
          Layer.succeed(FloatingThread, { endNewsMoves, placement: landed.atom }),
          cardCommandsLayer,
          follows,
        ),
      ),
    );
  };

  function show({
    entry,
    choice,
    threadItem = null,
    origin = null,
    accompanies = false,
    disclosed = false,
    prepare,
    reader,
    scroll = true,
  }: {
    entry: Entry;
    choice: Choice;
    threadItem?: string | null;
    origin?: Origin | null;
    accompanies?: boolean;
    disclosed?: boolean;
    // Readies the row the card hangs from, told whether the user standing on the card's
    // last opener goes with the card (`carry`).
    prepare?: (carry: boolean) => void;
    // The reader a route or the card's own opening asked for, which the card records
    // as the opening it shows; none where the opening already puts the thread in the
    // card, as Leaf moving it back does (features/thread-routes.js, `carry`).
    reader?: ThreadReader | undefined;
    scroll?: boolean | undefined;
  }) {
    const items = choice.items;
    const selectedIndex = Math.max(
      0,
      items.findIndex((item) => item.id === threadItem),
    );
    const selected = items[selectedIndex] ?? items[0];
    const selectedKey = selected.thread.id;
    const prevIntent = ownPlace();
    const control = () => controlFor(readAtom, entry, accompanies);
    const beforeControl = openerControl(readAtom) ?? control();
    const carryOpener = beforeControl !== null && focused(readAtom) === beforeControl;
    const sameThread = prevIntent?.threadKey === selectedKey;
    const nextIntent: CardIntent = {
      threadKey: selectedKey,
      entryKey: entry.key,
      index: selectedIndex,
      accompanies,
      disclosed,
      origin: sameThread ? (prevIntent?.origin ?? origin) : origin,
      scroll,
      route: randomId(),
    };
    if (sameThread) holdReading(selectedKey);
    else held = null;
    preparing = true;
    try {
      Atom.batch(() => {
        if (reader !== undefined) opening.record(selectedKey, reader);
        cardPlace.set({ place: nextIntent, leaving: null });
      });
      prepare?.(carryOpener);
    } finally {
      preparing = false;
    }
    if (ownPlace()?.threadKey !== selectedKey) return null;
    // A control the margin has yet to show takes the user once it draws it (`prepare`).
    const liveControl = control();
    if (
      carryOpener &&
      liveControl &&
      liveControl !== beforeControl &&
      liveControl.checkVisibility()
    )
      focusDestination(liveControl, "return");
    // The card stands once its placement has stood it beside its row, which may be a
    // row the margin has yet to draw (`CardMount`); a thread the reading doesn't put in
    // the card never stands there.
    return firstReading(answered(selectedKey));
  }

  // The transcript's scroll as a route moves the card's place, which the next fit holds
  // while the user has done nothing since.
  function holdReading(key: string) {
    const transcript = transcriptOf(cardElement());
    held = transcript
      ? { key, input: inputCount(), scroll: transcript.scrollTop }
      : null;
  }

  /** Updates the open card's place (or keeps it when equal), for the thread the opening
   *  names, as a step on to the next thread at the passage does; its placement places
   *  it again after the draw, afresh where its row moved. A margin move that lands on
   *  the card (`land`) puts the user on its thread once the card draws it. */
  function setIntent(next: CardIntent, land: boolean) {
    if (land) landing = next.threadKey;
    const before = ownPlace();
    if (before?.threadKey === next.threadKey) holdReading(next.threadKey);
    cardPlace.set({ place: next, leaving: null });
    // A thread or a row of its own places as its draw commits (`CardMount`).
    if (before?.threadKey === next.threadKey && before.entryKey === next.entryKey)
      invalidate(rowMoved);
  }

  // The card closing lets the thread it shows go (records/thread/destination.js,
  // `release`); one the reading moved elsewhere, as the floating panel or a seat taking
  // it, retires only the card's own place, as the card stops drawing it (`Left`). A user
  // the close holds is handed on as `landing` says once the draw that closed the card
  // has committed (`LeaveCard`).
  function close(landing: Leaving | null = null) {
    const closed = ownPlace();
    if (!closed) return;
    const showing = previewOpen();
    Atom.batch(() => {
      yieldPlace(landing);
      if (showing) opening.release(closed.threadKey);
    });
    onClose(closed);
  }
  // The card gives up its place, and so its thread, which stays open: while the card
  // holds a place the reading draws the thread there (`stands`), so a thread the card
  // can no longer stand beside its passage goes to a seat or the floating panel only
  // once the card lets go (margin-place.js, `decideCardTransition`'s yield).
  function yieldPlace(leaving: Leaving | null = null) {
    landing = null;
    cardPlace.set({ place: null, leaving });
  }

  function focusTarget(name: string, { part = null }: { part?: ThreadPart } = {}) {
    const list = listOf(cardElement());
    if (!list) return null;
    const id = threadIdNamed(name, readAtom(threadStateAtom));
    const thread = drawnThreadsWithId(list, id)[0];
    return thread ? threadFocusDestination(thread, { part, message: name }) : null;
  }

  return {
    get element() {
      return cardElement();
    },
    chrome,
    isOpen: previewOpen,
    // What the card stands by, and what it was last placed by, which the reading of where
    // its thread is drawn asks as it decides whether the card shows it (`Subject`).
    subject: subjectAt,
    subjectNow,
    placedBy: placedBy.atom,
    // The place the reading puts in the card, whether or not the margin has drawn its
    // row yet, which the margin's pass moves on as the inventory changes.
    intent: placedNow,
    // The thread the card holds a place for, read through `get`.
    placeFor: (get: AtomRead) => get(cardPlace.atom).place?.threadKey ?? null,
    // The place the reading puts in the card, read through `get`.
    placedFor: (get: AtomRead) => get(placedAtom),
    preparing: () => preparing,
    selection,
    opener: openerControl,
    // The card's visible thread while open and in view, which commands read through `get`
    // (`threadAt`), as the card draws it.
    accompanied: (get: AtomRead) => {
      const shown = get(shownCardAtom);
      const list = listOf(cardElement());
      if (!shown || !list || get(cardAway.atom)) return null;
      get(cardDrawn);
      get(cardsDrawnAtom);
      return (
        [...drawnThreadsWithId(list, shown.threadKey)].find(
          (thread) => thread.getBoundingClientRect().height > 0,
        ) ?? null
      );
    },
    show,
    setIntent,
    close,
    yieldPlace,
    place: () => invalidate(rowMoved),
    focusTarget,
    thread: () =>
      listOf(cardElement())?.querySelector<HTMLElement>(".lf-page-thread") ?? null,
  };
}
