/* The entries this document adds to session history, and the traversals among them.
 *
 * Every same-document entry is a place the user can come Back to. `pushEntry` adds one;
 * `replaceEntry` renames the entry the user is on and keeps its `history.state`. A new
 * entry starts with no state of its own, since state belongs to the entry that set it.
 * Travel prepares the record of where the user is before revealing a destination and
 * commits it only after arrival succeeds. Failed or canceled routes add no return stop.
 *
 * Only a route the user's gesture began on the entry being left adds an entry: a
 * followed link, a press on a tab the address names (views.js), a walk's step, a list's
 * row (`prepareNavigationStep`), and the first match of a page search that opens such a
 * tab, whose later matches rename that entry (annotations/composing/page-search.js). The
 * keys that type a search are the user's activation in every engine. What the address
 * doesn't name, such as a `<details>` or a tab inside a tab, adds no entry as it opens,
 * whoever opens it. A return, an arrival, a revision or news never adds one,
 * nor does a widget's move to a question inside itself, as a deck's to its next card
 * (features/question-view.js), nor a view opened, put away or handed to another reader
 * where the user stands, which renames the entry at most (thread views,
 * thread/address.js): each opens its thread with `travel: false` or `history: false`
 * (thread/destination.js), and so takes no departure. Browsers keep that rule too:
 * Chromium marks a document's entries skippable by Back once one is added without the
 * user's activation, and Firefox 135 and later skip such entries, so an entry added
 * without a gesture would cost the user the Back steps they made. A rename waits for a
 * navigation under way to end (`replaceEntry`), since a history write aborts it. A
 * reload's rename doesn't wait (`reloadAt`): the reload ends any navigation under way
 * anyway, and an intercepted navigation commits its URL at once, so the address the
 * reload marks is the entry the user is on.
 *
 * Which thread view an entry shows is its URL's (`?thread=`, thread/address.js). Where
 * the user was on it is the entry's record (`readRecord`). A step within the document
 * keeps it in the entry's own state, the Navigation API's; a departure from the
 * document keeps it, as the entry's checkpoint, in the tab's storage under the entry's
 * key, which outlives the document, and the document arriving there moves it into the
 * entry's state (prepaint.js, `lfCheckpoint`).
 *
 * The record holds the page, by what stood on screen (readings/reading-place.js,
 * `capturePlace`), and, leaving the document, each reading region's place as an
 * in-place revision reads it (features/version-continuity.js, `captureView`); the reply
 * or summary at the top of the open thread's view and how far into it
 * (thread/reply-landing.js, `readingIn`), since the view a return opens is a new drawing
 * of the thread; whether focus showed, and focus, where it is in a draft's own box, as a new
 * comment's or a message's being rewritten, by that draft (draft-editors.js, `draftFocus`),
 * since the arriving document draws that box only once its owner's route reopens it,
 * and anywhere else, a thread's reply included, by the identity a revision's reload
 * carries it by, with the caret (carry.js, `focusKey`); the selection
 * (`readSelection`); and the list
 * the floating panel showed, with the row the user was on, which the URL's claim shows
 * again (thread/address.js). Leaving the document, it also holds the values typed into
 * the page's authored controls and their disclosures (records/carry.js, `pageState`),
 * with the words typed into a field no id names, which the arrival moves to the page's
 * draft. It holds no copy of the thread the URL names: a part of
 * the open view names that view's thread as `null`. Until the reader a thread opens in
 * is the tab's setting, it also holds which reader the open view was, which the URL's
 * claim passes on. Where what focus was on is gone, the user comes back to the reading
 * place beside the page's landmark (readings/let-go.js, `landAtReading`); a draft's box opens
 * again by its owner's Resume writing route, its words coming from the drafts store,
 * which history never copies.
 *
 * The user leaves an entry whenever they leave it for another entry, by a reload, or
 * for another document, and history writes the record then, and never earlier: the
 * user may change where they are on an entry until they leave it, and a rename, which
 * writes the entry's URL with `history.state`, drops the entry's own state in Chromium
 * and Firefox alike. A route reads its record before it reveals anything, and the push
 * it commits writes that record (`prepareEntry`). A departure from the document writes
 * its checkpoint at `pagehide`, once the last word typed while the next document loads
 * has landed, into the tab's storage, which both engines keep there: Firefox hands the
 * next document an entry's own state as it stood at `beforeunload`. A hidden page may
 * never see that moment, since a phone or a desktop's memory saver discards a hidden
 * tab without it, so the checkpoint is written as the page is hidden too, and written
 * again at whatever departure follows. The document that arrives at the entry takes
 * it once (prepaint.js), by a reload or by Back or Forward from another document. Where
 * the browser refuses the tab's storage, a reload carries nothing. The user arrives
 * at an entry by a traversal within the document, or by a reload or a traversal from
 * another document, and each returns them to its record the same way, as one
 * restoration under one intent, which every route it starts runs under
 * (`beginRestoration`): a newer one or a navigation away ends it, one taken while the
 * page still starts returns once the page has presented, and until it settles a
 * departure writes what it owes. Rejected: a map of live nodes and pixel offsets by
 * entry key, which a reload emptied, so Back after it had nothing to return to, and whose offsets
 * named content a revision had moved.
 *
 * Every reload returns to this one record, the checkpoint, whoever asked for it: the
 * user, or Leaf for an update, a revision it can't patch in place, startup recovery or
 * the root's own failure (`reloadAt`, transport/server-client.js `reloadDocument`). What
 * the record doesn't hold, such as an open popover, the comparison or the pointer, a
 * reload loses whoever asked for it (the maintainer's pick). The record's thread opens
 * where the user stands, moving no scroller, so a card whose passage the revision hid
 * opens in the floating panel
 * (thread/address.js, `claim`). The panel's hold of where the user stepped in from
 * (`readPlace`) reads the same page place, focus identity and thread reading, and stays
 * apart from this record: it is read as the user steps into the panel and used while
 * they stand there, in this document, so it keeps the node they left and its page
 * place, read before the step put away the card that drew it, where a record could
 * name only what the arriving document draws.
 *
 * Chrome's native restoration can lose the saved offset when Back interrupts a smooth
 * scroll; its pending compositor update can also overwrite an immediate restoration.
 * A traversal cancels the outgoing placement, waits for that cancellation's rendering
 * update, then places the page. The browser applies the traversal some time after its
 * navigate event, and Firefox and WebKit change the page as they do, even though the
 * traversal is intercepted with `scroll: "manual"`. Both reveal the element the
 * entry's fragment names where a `hidden="until-found"` fold holds it, WebKit then
 * scrolls to it, and Firefox restores the destination's saved offset (Firefox 157 and
 * WebKit 27.2; Firefox's nsDocShell never reads the suppression the Navigation API
 * sets). That overwrote the placement: Back
 * to a since-hidden `#tabbed` left it 471px down in Firefox, where Chromium landed it
 * at 59px. So once the browser has applied the traversal (`traversalApplied`), and once
 * more a frame later, the page scrolls back by however far the first block on screen
 * moved since the placement. Focus the browser moved as it applied the traversal, as
 * Firefox drops it to the body and WebKit gives it to the element the fragment names,
 * goes back to where the return put it, while focus the page's own listeners moved stays
 * (browser/browser-support.md, "Scrolling, history and frames"). Scroll anchoring holds
 * that block still through a change above it, but a change inside it in that frame moves
 * it as the browser does, and a pinned block stays put while the browser scrolls. The
 * view's reveal and travel read the page before the browser applies the traversal, while
 * it still hides what the user hid since.
 * Rejected: placing only after the browser applies the traversal, which let Firefox
 * and WebKit reveal a root view's target before travel read the page, and let a quick
 * second Back save the entry between before it was placed; putting back the
 * placement's own offset, which undid scroll anchoring; and
 * `history.scrollRestoration = "manual"`, under which Firefox put a traversal Leaf had
 * no record for at the top of the page.
 * Nested reading regions stop with that placement but keep their current offsets;
 * a record restores the document viewport on a step within the document.
 *
 * Without a record, the browser restores its saved offset, except that
 * Chrome answers a traversal to an entry whose fragment names an element by scrolling to that element
 * instead (measured: Back to `#s2` after reading 3000px down landed on `#s2` at 666).
 * So every same-document traversal comes through here, through the Navigation API.
 * Where the page doesn't show the place the entry's fragment names, as in a tab or a
 * `<details>` closed since, or a widget's part it draws in another state, the page shows
 * it again first (readings/anchor-resolution.js, `revealFragment`), all but a `<details>`
 * that stood closed as the user left (`folded`). The entry's record then returns the user
 * to where they were, or, where that can't be found, to the place itself. An entry with
 * no record, whose place showed already, returns to the browser's saved offset. Back
 * and Forward restore that place after the view is shown, so the next command reads the
 * returned place from the browser. A record is where the user was, never a reading of
 * where they are now; a newer gesture cancels a delayed return, and what it names that
 * the page no longer draws is not returned to.
 *
 * A fragment navigation, a followed `#id` link, is not a traversal: it adds its entry
 * and is a navigation step to the element it names. The browser follows it, which moves
 * the document's target (`:target`), and where the fragment names an element of the page
 * travel then clears and reveals the way and lands there (`followFragment`). An entry
 * this document writes through `pushEntry` or `replaceEntry`, as travel and a switch
 * between the page's views do, is not a fragment navigation and is never claimed.
 *
 * A page that shows a view for each address draws it on `hashchange`, which engines
 * leave out of the traversals Leaf intercepts, all but Firefox (Playwright's Chromium
 * 160, Firefox 162 and WebKit 27.2). So Leaf fires `hashchange` for each, and stops the
 * one Firefox adds, without which a page there would draw every Back and Forward twice.
 * Chromium also leaves `:target` where it was on those traversals, so there Back doesn't
 * close a popup a page draws by `:target` alone. Moving it takes a navigation of
 * Leaf's own, which scrolls, takes focus and ends the traversal's signal. */

import {
  AtomRegistry,
  Cause,
  Context,
  Effect,
  Exit,
  FiberHandle,
  Layer,
  type Scope,
} from "/vendor/effect-ui.js";
import {
  drawnEnds,
  holdSelection,
  nodeLength,
  pageRange,
  selectEnds,
  selectionBackward,
} from "../dom/native-selection.js";
import { setScroll } from "../dom/arrivals.js";
import { deepFocus, drawn, readCaret } from "../dom/focus-targets.js";
import { entryInputCount, inputCount } from "../dom/user-inputs.js";
import {
  focusDestination,
  focused,
  shownFocusAtom,
  resumePress,
  visibleFocus,
} from "../dom/focus.js";
import { eventInvalidation, readAtom, type AtomRead } from "../base/state-atom.js";
import { landAtReading } from "../readings/let-go.js";
import { passOn, restrictUserIntent, retainUserIntent } from "../dom/user-intent.js";
import { isRestoredNavigation, readNavigationKind } from "./document-arrival.js";
import type { NavigationKind } from "./document-arrival.js";
import { placeOf } from "./current-target.js";
import { closestAcross, renderedUnder, under, upFrom } from "../lib/shadow-tree.js";
import { inChrome, MESSAGE_BODY } from "../base/ui-marks.js";
import { presented } from "../dom/geometry.js";
import { landTarget, targetShown } from "../readings/landing-scroll.js";
import { stopReadingScrolls } from "../readings/reading-regions.js";
import {
  capturePlace,
  placeNode,
  rawOffsetFits,
  readingBlock,
  restorePlace,
} from "../readings/reading-place.js";
import { pageScroller } from "../dom/scrolling.js";
import { drawnThreadId, THREAD, wholeThread } from "./thread/selectors.js";
import { readingIn, showReading } from "./thread/reply-landing.js";
import {
  anchorForRange,
  fragmentTarget,
  resolveAnchor,
  revealFragment,
} from "../readings/anchor-resolution.js";
import { targetSegments } from "../readings/resolved-target.js";
import {
  authoredScope,
  blockAt,
  findQuote,
  messageReading,
  pageDocument,
  pageWords,
  passageIn,
  segmentsIn,
  spanIn,
  wholePage,
} from "../readings/passages.js";
import { pointAt } from "../readings/segment-text.js";
import { focusByKey, focusKey } from "./carry.js";
import { draftFocus } from "./draft-editors.js";
import { cancelRender, nextFrame, nextRender } from "../lib/frame-pass.js";
import { registered } from "../lib/effect-helpers.js";
import { afterPresentation } from "../readings/presentation.js";
import { pagePresented } from "../base/page-paint.js";
import { aborted } from "../base/abort.js";
import { ServerClient } from "../transport/server-client.js";
import type { WorkingPlace, ThreadReading } from "../base/held-place.js";
import type { OpenThread } from "./thread/address.js";
import type { CarryRecord, FocusKey, TypedWords } from "./carry.js";
import type { CapturedAnchor } from "../readings/anchor-resolution.js";
import type { UserIntent } from "../dom/user-intent.js";
import type { ReadingPlace } from "../readings/reading-place.js";
import type { SelectionEnd } from "../dom/native-selection.js";
import type { LandingTarget, NavigationStep } from "../dom/arrival-plan.js";
import type { PageReading, Segment } from "../readings/passages.js";

type HeldSelectionEnd = NonNullable<WorkingPlace["ends"]>[number];
type ThreadPlace = NonNullable<WorkingPlace["thread"]>;
type ViewReading = ThreadReading & { reader: "primary" | "card" };
type RecordFocus =
  | (Omit<FocusKey, "thread"> & { thread?: string | null })
  | NonNullable<ReturnType<typeof draftFocus>>;
type RecordSelection =
  | { anchor: CapturedAnchor; ends: [number, number] }
  | {
      thread: string | null;
      message: string;
      quote: string;
      prefix?: string;
      suffix?: string;
      ends: [number, number];
    };
export type RecordList = {
  view: string;
  tab: "user" | "agent" | null;
  row: string | null;
  rowTop: number | null;
  scroll: number;
};
// Where the user stands on the page and in each reading region
// (features/version-continuity.js, `captureView`).
export type CapturedView = {
  page: ReadingPlace | null;
  // Whether the page showed the part of a widget that its address names.
  partShown?: boolean;
  revision?: number | null;
  activeRegion?: string | undefined;
  regions?: Record<string, ReadingPlace>;
};
export type EntryRecord = CapturedView & {
  focus: RecordFocus | null;
  shown: boolean;
  selection: RecordSelection | null;
  thread: ViewReading | null;
  list: RecordList | null;
  // Whether the `<details>` the entry's fragment names stood closed.
  folded: boolean;
  controls?: readonly (CarryRecord | TypedWords)[] | null;
};
type TraversalHandler = () => void | boolean | Promise<void | boolean>;
export type ThreadClaim = (
  url: URL,
  record: EntryRecord | null,
  intent: ReturnType<typeof retainUserIntent>,
) => TraversalHandler | null | undefined;

// The user's working place, read once as they step into the floating panel, whose
// place-keeping commands hand it back. `focus` is the node they had focused, when the
// reading comes after focus has left it. `thread` is the thread view that node stood
// in, which outlasts the view's drawing (`returnPlace`). Plain endpoints keep a removed
// passage from being silently retargeted by a live Range. The selection's ends are read
// where the page draws them, anchor first (`drawnEnds`), so the words come back as the
// user selected them, inside an open shadow tree too, and with the same working end
// wherever the platform reports which end that is.
export function readPlace(focus: Element | null = deepFocus()): WorkingPlace {
  const place = placeOf(readAtom, focus);
  const selection = getSelection();
  const held = selection && drawnEnds(selection);
  const ends: [HeldSelectionEnd, HeldSelectionEnd] | null = held && [
    [new WeakRef(held[0][0]), held[0][1]],
    [new WeakRef(held[1][0]), held[1][1]],
  ];
  return {
    focus: focus && new WeakRef(focus),
    place: place && new WeakRef(place),
    caret: readCaret(focus),
    ends,
    thread: threadPlaceOf(focus),
  };
}

// The thread view `focus` stands in: the whole of the thread drawn there, a margin
// card's or the floating panel's, and where it was read to (thread/reply-landing.js).
function threadPlaceOf(focus: Element | null): ThreadPlace | null {
  const drawn = focus && closestAcross(focus, THREAD);
  if (!drawn || !inChrome(drawn)) return null;
  const whole = wholeThread(drawn);
  const id = drawnThreadId(whole);
  return id ? { id, reading: readingIn(whole) } : null;
}

// Select between two ends, or none where either is gone. Editing the passage can remove
// a saved end; the place returned to then supplies the next walk's origin.
function returnSelection(ends: [SelectionEnd | null, SelectionEnd | null] | null) {
  const selection = getSelection();
  if (!selection) return;
  selection.removeAllRanges();
  if (ends?.[0] && ends[1]) selectEnds(ends[0], ends[1]);
}

function returnEnd([ref, offset]: HeldSelectionEnd): SelectionEnd | null {
  const node = ref.deref();
  if (!node || !drawn(node instanceof Element ? node : upFrom(node))) return null;
  const length = nodeLength(node);
  return [node, Math.min(offset, length)];
}

// ---------- an entry's record ----------
// A press on a tab focuses it before its view opens, while the user still stands on the
// one that shows.
const shownTab = (at: Element | null) =>
  (at?.matches('[role="tab"][aria-selected="false"]') &&
    at
      .closest('[role="tablist"]')
      ?.querySelector('[role="tab"][aria-selected="true"]')) ||
  at;

// `part`, with the open view's thread, which the entry's URL names, named as `null`
// (the header).
const unnamed = <T extends object | null>(part: T, open: OpenThread | null): T =>
  part && "thread" in part && part.thread === open?.id
    ? { ...part, thread: null }
    : part;

// The page's selection: the passage a comment on its words would quote, or on its
// block's words for a caret or a run of spaces (readings/anchor-resolution.js, `anchorForRange`),
// found again by its words in whatever revision draws them; and each of its ends, anchor
// end first, as how far it stands from that passage's start in the reading of the page
// that holds it (readings/passages.js, `spanIn`; readings/segment-text.js, `pointAt`). The quote alone can't hold the ends:
// it trims the spaces at its edges and holds no caret, so a caret before a space came
// back after it. Words selected in Leaf's own interface are no passage of the page.
function readSelection(): EntryRecord["selection"] {
  const selection = getSelection();
  const range = selection?.rangeCount ? pageRange(selection) : null;
  if (!selection || !range) return null;
  const directed = (ends: [number, number]): [number, number] =>
    selectionBackward(selection, range) ? [ends[1], ends[0]] : ends;
  const turn = closestAcross(range.startContainer, "[data-lf-message]");
  if (turn && renderedUnder(range.endContainer, turn))
    return inMessage(turn, range, directed);
  if (!pageWords(range.startContainer)) return null;
  const words = /\S/.test(range.toString()) ? range : blockWords(range.startContainer);
  const anchor = words && anchorForRange(words);
  const segments = anchor?.quote ? targetSegments(resolveAnchor(anchor)) : [];
  if (!anchor || !segments[0]) return null;
  const reading = wholePage();
  const [base] = spanIn(reading, segments);
  const start = readingIndex(reading, range.startContainer, range.startOffset);
  const end = readingIndex(reading, range.endContainer, range.endOffset);
  if (start === null || end === null) return null;
  return { anchor, ends: directed([start - base, end - base]) };
}
// A selection inside one message of a thread, which the page's reading doesn't hold:
// the message, by its thread and its id, and the passage the selection is, in the
// reading of the message's body (readings/passages.js, `messageReading`, `passageIn`), with each
// end as how far it stands from that passage's start, as a page selection keeps its
// ends. The message's head, whose age changes as time passes, is no part of that
// reading, and a rewrite of the message finds the words again by the quote rules,
// never by an offset among copies (`messageEnds`).
function inMessage(
  turn: Element,
  range: AbstractRange,
  directed: (ends: [number, number]) => [number, number],
): RecordSelection | null {
  const drawing = closestAcross(turn, THREAD);
  const thread = drawing && drawnThreadId(wholeThread(drawing));
  const message = turn.getAttribute("data-lf-message");
  const body = authoredScope(range.startContainer);
  if (!thread || !message || !turn.contains(body) || !body.contains(range.endContainer))
    return null;
  const reading = messageReading(body);
  const start = readingIndex(reading, range.startContainer, range.startOffset);
  const end = readingIndex(reading, range.endContainer, range.endOffset);
  // A caret holds no words to find it again by.
  if (start === null || end === null || start === end) return null;
  const passage = passageIn(reading, Math.min(start, end), Math.max(start, end));
  if (!passage) return null;
  const { at, ...quoted } = passage;
  return { thread, message, ...quoted, ends: directed([start - at, end - at]) };
}
// The words of the block holding `node`, as a range.
function blockWords(node: Node) {
  const block = blockAt(node);
  if (!block) return null;
  const words = document.createRange();
  words.selectNodeContents(block);
  return words;
}
// Where a point stands in `reading`: its text's place there and its offset, or, for a
// point between elements, the first character after it in its block, else the end of
// the last before it; null for a point the reading doesn't hold.
function readingIndex(reading: PageReading, node: Node, offset: number) {
  let text: Node = node;
  let at = offset;
  if (!(node instanceof Text)) {
    const block = blockAt(node) ?? pageDocument();
    const after = document.createRange();
    after.setStart(node, offset);
    after.setEnd(block, block.childNodes.length);
    const before = document.createRange();
    before.setStart(block, 0);
    before.setEnd(node, offset);
    const next = segmentsIn(after)[0];
    const last = next ? null : segmentsIn(before).at(-1);
    if (next) [text, at] = [next.node, next.start];
    else if (last) [text, at] = [last.node, last.end];
    else return null;
  }
  const start = text instanceof Text ? reading.positions.get(text) : undefined;
  return start === undefined ? null : start + at;
}

// The ends a record's selection names now, or none where its words are gone. An end
// standing on an edge between elements, which holds no character, comes back just after
// the character before it.
function passageEnds({
  anchor,
  ends,
}: Extract<RecordSelection, { anchor: unknown }>): [SelectionEnd, SelectionEnd] | null {
  const segments = targetSegments(resolveAnchor(anchor));
  // Words the page draws, since a passage resolves through what a reader has shut too.
  if (!segments[0] || !segments.every(({ node }) => drawn(upFrom(node)))) return null;
  return endsFrom(wholePage(), segments, ends);
}

// The ends `ends` name from the start of the passage `segments` in `reading`.
function endsFrom(
  reading: PageReading,
  segments: readonly Segment[],
  ends: [number, number],
): [SelectionEnd, SelectionEnd] | null {
  const [base] = spanIn(reading, segments);
  const point = (i: number): SelectionEnd | null => {
    const at = pointAt(reading, base + i);
    if (at) return [at.node, at.offset];
    const before = pointAt(reading, base + i - 1);
    return before ? [before.node, before.offset + 1] : null;
  };
  const from = point(ends[0]);
  const to = point(ends[1]);
  return from && to ? [from, to] : null;
}

// Whether a record can place the page itself: a landmark it can find again, its start,
// or a raw offset read in this scroller at this width and revision (readings/reading-place.js).
const placesPage = (page: ReadingPlace) =>
  page.start || page.end || placeNode(page) || rawOffsetFits(page, pageScroller);

const entryMoved = window.navigation
  ? eventInvalidation(window.navigation, "currententrychange")
  : null;

/** Earlier history entries, from the one just behind back to the start. */
export function earlierEntries(get: AtomRead) {
  const current = window.navigation?.currentEntry;
  if (!entryMoved || !current) return [];
  get(entryMoved);
  return window.navigation.entries().slice(0, current.index).reverse();
}

// The values and words typed into the page that a document arriving by a reload or a
// traversal puts back: those the checkpoint of the entry it arrived at carries, which
// is the entry the user stands on unless they stepped to another of the document's
// before Leaf started, as with Back while the page loads. They are the document's,
// wherever in it the user stands (prepaint.js passes them on the same way).
export const arrivedControls = (navigation: NavigationKind) =>
  isRestoredNavigation(navigation)
    ? ((window.lfCheckpoint.arrived as EntryRecord | null)?.controls ?? null)
    : null;

export type Restoration = {
  record: EntryRecord | null;
  intent: ReturnType<typeof retainUserIntent>;
  abort: () => void;
  run: (work: () => PromiseLike<unknown>) => Promise<void>;
  owes: () => boolean;
  countFromNow: () => void;
  settled: Promise<void>;
};

export type HistoryHost = Readonly<{
  followFragment: (url: URL) => TraversalHandler | null | undefined | false;
  // Travel, told of a traversal's return for as long as it runs.
  returnUnder: (
    intent: ReturnType<typeof retainUserIntent>,
    work: () => Promise<void>,
  ) => Promise<void>;
  // The thread view an entry names (thread/address.js): `claim` opens it or puts it away
  // on a traversal, as it reads the entry's record, and resolves to false, since it places
  // nothing; `open` is the thread view standing open, the floating panel's or a margin
  // card's, and the reader it is; `focusTarget` is a part of a thread, its drawing or its
  // reply, wherever the thread's route drew it (thread/destination.js); and `name` names
  // the open thread in a URL this document writes.
  thread: {
    claim: ThreadClaim;
    open: () => OpenThread | null;
    focusTarget: (id: string, part: "thread" | "reply") => Element | null;
    name: (url: URL) => URL;
  };
  // The list the floating panel shows, which a thread opened from it stands over.
  list: () => RecordList | null;
  draft: (
    key: NonNullable<ReturnType<typeof draftFocus>>,
    intent: ReturnType<typeof retainUserIntent>,
  ) => unknown;
  place: () => CapturedView;
  controls: () => readonly (CarryRecord | TypedWords)[];
}>;

export type HistoryService = Readonly<{
  returnPlace: (checkpoint: WorkingPlace) => void;
  keepSelectionAcross: () => () => void;
  pushEntry: (url: string | URL | null | undefined, state?: unknown) => void;
  replaceEntry: (url?: string | URL | null | undefined, state?: unknown) => void;
  retarget: () => void;
  holdCheckpoint: () => void;
  reloadAt: (url: URL) => void;
  prepareNavigationStep: (url?: URL) => NavigationStep;
  beginArrival: (navigation?: NavigationKind) => Restoration;
  pendingRestoration: () => Restoration | null;
  returnToRecord: (
    restoration: Restoration,
    restoreView: (view: CapturedView, intent: UserIntent) => void,
  ) => Promise<void>;
  attach: (host: HistoryHost) => Effect.Effect<void, never, Scope.Scope>;
}>;

// What the checkpoint holds as the user leaves (`attach`): where they stand and the
// page's controls, read as it is written, unless the root's failure held a reading taken
// before its fallback drew over the page (`holdCheckpoint`).
type Checkpoint = Parameters<typeof window.lfCheckpoint.keep>[0];

export class History extends Context.Service<History, HistoryService>()(
  "leaf/History",
) {
  static readonly layer = Layer.effect(
    History,
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const serverClient = yield* ServerClient;
      const read: AtomRead = (atom) => registry.get(atom);

      // Whether the user's focus shows, or did as the window last held focus: no engine
      // matches `:focus-visible` while the window is away, as while the user talks to the agent.
      let showed = false;
      const focusShows = () => {
        if (document.hasFocus()) showed = visibleFocus() !== null;
        return showed;
      };
      let writing = false;
      let leaving: EntryRecord | null = null;
      let restoring: Restoration | null = null;
      let heldCheckpoint: Checkpoint | null = null;
      let host: HistoryHost | null = null;

      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          restoring?.abort();
          restoring = null;
          host = null;
        }),
      );

      // Put the user back in a place `readPlace` read. A live revision may have removed or
      // shortened what it named since, so a node no longer drawn is not returned to, and a
      // selection end past its node's current length returns to what is left of that node,
      // its end. The thread view that drew the focused node may have closed since, as a card
      // closes when the user leaves its passage; where a route has drawn the thread again, the
      // user goes into that drawing of it, at the offset they had read it to. Elsewhere the
      // user returns to the node's page target, the same working place seen from the page.
      // They are there once it returns, so a command acting on the returned place runs after
      // it, in the same gesture.
      function returnPlace(checkpoint: WorkingPlace) {
        const focus = checkpoint.focus?.deref();
        const thread = checkpoint.thread;
        const drawing = thread && host?.thread.focusTarget(thread.id, "thread");
        if (focus !== document.body && focus?.isConnected && presented(focus)) {
          focusDestination(focus, "return", { caret: checkpoint.caret });
          // A field's caret is its whole selection, and clearing the document's would
          // collapse it.
          if (checkpoint.caret) return;
        } else if (thread && drawing && presented(drawing)) {
          focusDestination(drawing, "return");
          if (thread.reading) showReading(drawing, thread.reading);
        } else {
          const place = checkpoint.place?.deref();
          if (place?.isConnected && presented(place)) focusDestination(place, "return");
          else landAtReading();
        }
        const ends = checkpoint.ends;
        returnSelection(ends && [returnEnd(ends[0]), returnEnd(ends[1])]);
      }

      // The ends a message selection names in the drawing of its thread: from the start of
      // its passage, found in the message's body by the quote rules a comment is found by, a
      // unique match in its context or its sole copy (readings/passages.js, `findQuote`); none where
      // the message is gone or shut, or a rewrite took the words out or leaves no one copy.
      function messageEnds(
        {
          message,
          quote,
          ends,
          ...context
        }: Extract<RecordSelection, { message: string }>,
        thread: string | null,
      ): [SelectionEnd, SelectionEnd] | null {
        const drawing = thread ? host?.thread.focusTarget(thread, "thread") : null;
        const turn = drawing?.querySelector(
          `[data-lf-message="${CSS.escape(message)}"]`,
        );
        const body = turn?.querySelector(MESSAGE_BODY);
        if (!body || !drawn(body)) return null;
        const reading = messageReading(body);
        const segments = findQuote(reading, quote, context);
        return segments[0] ? endsFrom(reading, segments, ends) : null;
      }

      // While a restoration still owes the user its record, that record is where they are
      // (`beginRestoration`).
      function readRecord(
        readView: () => CapturedView = () => ({ page: capturePlace(null) }),
      ): EntryRecord {
        if (restoring?.owes()) return restoring.record as EntryRecord;
        const view = readView();
        const open = host?.thread.open() ?? null;
        const drawing = open && host?.thread.focusTarget(open.id, "thread");
        const reading = drawing && readingIn(drawing);
        const at = shownTab(deepFocus());
        // Focus in a draft's own box names the draft, whose owner draws the box again only
        // as its route reopens it; its words stay in the drafts store.
        const focus = draftFocus(at) ?? focusKey(at);
        return {
          ...view,
          // The open view's thread is the one the entry's URL names (the header).
          focus: unnamed(focus, open),
          shown: focusShows(),
          selection: unnamed(readSelection(), open),
          thread: open && reading ? { ...reading, reader: open.reader } : null,
          list: host?.list() ?? null,
          folded: Boolean(
            fragmentTarget(location.hash)?.matches("details:not([open])"),
          ),
        };
      }

      /** Capture the words selected on the page, or the caret or words in an editor the user
       *  is in, before an in-place revision or a surface whose field takes the selection, and
       *  return a restorer that re-applies them if that collapsed, moved or detached the native
       *  selection while its words survive. */
      function keepSelectionAcross(): () => void {
        const at = deepFocus();
        if (at instanceof HTMLElement && at.isContentEditable)
          return holdSelection([document.body]) ?? (() => {});
        const native = getSelection();
        if (!native || native.isCollapsed || !native.rangeCount) return () => {};
        const open = host?.thread.open() ?? null;
        const saved = readSelection();
        if (!saved) return () => {};
        const range = native.getRangeAt(0);
        const startNode = range.startContainer;
        const endNode = range.endContainer;
        const beforeText = range.toString();
        return () => {
          const after = getSelection();
          if (
            after &&
            !after.isCollapsed &&
            after.rangeCount > 0 &&
            startNode.isConnected &&
            endNode.isConnected &&
            after.getRangeAt(0).toString() === beforeText
          )
            return;
          const ends =
            "message" in saved
              ? messageEnds(saved, saved.thread ?? open?.id ?? null)
              : passageEnds(saved);
          if (ends) returnSelection(ends);
        };
      }

      // Put the user back where a record says they were, once the views the entry names
      // stand open and the page stands where the record places it: at the reading
      // they had in the open thread's view, then on what focus was on (carry.js,
      // `focusByKey`), or, where the page no longer draws it, at the reading place beside the
      // page's landmark, unless focus was in the floating panel's list, which the address's
      // claim has shown standing on its row (thread/address.js). The return settles once they
      // are there, so a command acting on the returned place awaits it.
      async function returnTo(
        record: EntryRecord,
        intent: ReturnType<typeof retainUserIntent>,
      ) {
        const open = host?.thread.open() ?? null;
        const drawing = open && host?.thread.focusTarget(open.id, "thread");
        if (record.thread && drawing) showReading(drawing, record.thread);
        const key = record.focus;
        const drawingOf = (id: string) =>
          host?.thread.focusTarget(id, "thread") ?? null;
        // A draft's box opens again where the user stands, by its owner's Resume writing
        // route, with the user on the box or in its words at their caret.
        if (key && "draft" in key) {
          await host?.draft(key, intent);
          return;
        }
        const thread = key?.thread === null ? (open?.id ?? null) : key?.thread;
        // Focus that puts the user somewhere: on a drawn element, not the page's body, which
        // finds nothing where a revision dropped the control.
        const lands = (target: Element | null) =>
          target !== null && target !== document.body && presented(target);
        const focus =
          key && thread !== null
            ? focusByKey({ ...key, thread } as FocusKey, drawingOf, lands)
            : null;
        // A field's caret is its whole selection, and clearing the document's would
        // collapse it.
        if (focus && key?.caret) return;
        if (!focus && !record.list) landAtReading();
        const { selection } = record;
        returnSelection(
          selection &&
            ("message" in selection
              ? messageEnds(selection, selection.thread ?? open?.id ?? null)
              : passageEnds(selection)),
        );
      }

      function write(
        method: "pushState" | "replaceState",
        state: unknown,
        url: string | URL | null | undefined,
      ) {
        writing = true;
        try {
          history[method](state, "", url);
        } finally {
          writing = false;
        }
      }

      // Each entry this document writes names the thread view standing open as it is
      // written (thread/address.js, `name`), so no URL a route, a widget or a waiting rename
      // captured earlier carries a thread name the page no longer shows.
      const named = (url: string | URL | null | undefined) => {
        const parsed = new URL(url ?? location.href, location.href);
        return host ? host.thread.name(parsed) : parsed;
      };

      function pushEntry(url: string | URL | null | undefined, state: unknown = null) {
        write("pushState", state, named(url));
      }

      // A rename renames the entry the user is on, at `url`, or at its own address where
      // `url` is absent. One asked for while a navigation is under way waits for it to end,
      // since a history write aborts the navigation in Chromium and Firefox alike, and a
      // rename is no step of the user's that should end one, as naming the view a traversal
      // revealed would end that traversal before its place came back. It
      // renames only the entry it was asked on: where a newer navigation has moved the user to
      // another, it is dropped. Without `state`, the entry keeps its own, read when the rename
      // is written. A rename that would change nothing writes nothing, and one the browser
      // refuses over its rate limit, as Safari does by throwing past 100 in 30 seconds, is
      // dropped, since the next write names the entry again.
      function replaceEntry(url?: string | URL | null | undefined, state?: unknown) {
        const transition = window.navigation?.transition;
        if (transition) {
          const asked = window.navigation.currentEntry?.key;
          const rename = () => {
            if (window.navigation.currentEntry?.key === asked) replaceEntry(url, state);
          };
          transition.finished.then(rename, rename);
          return;
        }
        const address = named(url);
        const kept = state === undefined ? history.state : state;
        if (address.href === location.href && kept === history.state) return;
        try {
          write("replaceState", kept, address);
        } catch (error) {
          if (!(error instanceof DOMException && error.name === "SecurityError"))
            throw error;
        }
      }

      /** Point the document's target (`:target`) at the element the address's fragment names
       *  as it now stands, which the browser does only as it navigates to the fragment, so a
       *  node drawn in place of the one it targeted takes no target. The navigation is this
       *  document's own write, no step of the user's, and keeps the entry's state. The
       *  browser scrolls to the target as its layout next settles, so only an arrival that
       *  lands there anyway asks (features/version-continuity.js, `landFragment`). An
       *  address with no fragment would load the document again. A document the browser
       *  keeps no entries for, as a sample's opaque frame, hears the navigation only as a
       *  `popstate`, which counts as the user's step (dom/user-inputs.js), so it keeps
       *  no target. The navigation also focuses a target that takes focus, which is the
       *  browser's doing and not the user's, so focus is let go. */
      function retarget() {
        if (!window.navigation?.currentEntry) return;
        const state = history.state;
        writing = true;
        try {
          location.replace(location.href);
          (deepFocus() as HTMLElement | null)?.blur();
        } finally {
          writing = false;
        }
        write("replaceState", state, location.href);
      }

      const readCheckpoint = (): Checkpoint | null => {
        if (!host || !window.navigation?.currentEntry) return null;
        const record = readRecord(host.place);
        const held = host.controls();
        return held.length ? { ...record, controls: held } : record;
      };

      /** Read the checkpoint now, while the page still stands, for the departure that follows
       *  to write. The root's fallback, which draws over the page and its editors before the
       *  reload it asks for leaves, takes it first (document-root.js). */
      function holdCheckpoint() {
        heldCheckpoint = readCheckpoint();
      }

      /** Rename the entry the user is on to `url`, which names the thread its view shows as the
       *  caller read it, and reload it as Leaf's own reload (transport/server-client.js,
       *  `reloadDocument`), without waiting for a navigation under way. */
      function reloadAt(url: URL) {
        write("replaceState", history.state, url);
        serverClient.reloadDocument();
      }

      // A route can reveal or hydrate before it knows whether arrival will succeed. Read
      // where the user is now, before anything moves, and write it to the entry they leave
      // only as the step is pushed, on success (`leaving`).
      function prepareEntry() {
        const record = readRecord();
        const sourceUrl = location.href;
        const sourceState = history.state;
        return (url: string | URL) => {
          // Exposing another view renames this entry. Its original URL and state belong to
          // the entry left; the exposed destination belongs to the new entry.
          if (location.href !== sourceUrl || history.state !== sourceState)
            write("replaceState", sourceState, sourceUrl);
          leaving = record;
          try {
            pushEntry(url);
          } finally {
            leaving = null;
          }
        };
      }

      // Travel's departure transaction, the one rule for whether a route that travels is a
      // Back step: it is where it moves the page, or lands the user on a stop they weren't
      // on, which is where its arrival puts focus on something the user's focus wasn't in
      // (records/walks.js). So every stop of a walk is a step, as each
      // followed link is, though the stop already shows: the first `t` to a thread on
      // screen, which once left Back leaving the page from the card it opened, and `q` or
      // `t` between stops the window already shows. An arrival that puts focus nowhere new,
      // as on the stop the user is on, is a step only where it moves the page. A route that
      // opens or puts away a view where the user stands doesn't travel (`travel: false`,
      // records/thread/destination.js) and takes no departure, and neither does a widget's move
      // to a question inside itself (features/question-view.js). Capture where the user is
      // before any reveal; plan answers whether the arrival moves the page, which a caller
      // may use to decide its scroll, and arrive commits only its successful handoff, after
      // it has placed focus. A step commits once, by the last plan made before it, so a route
      // that lands in two places in turn, as a thread's view and then its passage, commits
      // after the last landing it reached. Failure or newer intent leaves history untouched.
      // A destination not yet placed (a datum a widget has yet to hydrate) is somewhere else.
      // `there` is the caller's reading of already being there where it asks more than the
      // destination's own (a question's arrival region), built on the reading it is handed.
      function prepareNavigationStep(url?: URL): NavigationStep {
        // Travel lands a destination at its start or centre, alike for one taller than its
        // room, so it is already there where that landing would move nothing.
        const travelShown = (where: LandingTarget) =>
          targetShown(where, { block: "start" });
        const writeEntry = prepareEntry();
        const left = focused(read);
        let moving: boolean | undefined;
        return {
          plan(where, { there } = {}) {
            moving = !(where && (there ? there(travelShown) : travelShown(where)));
            return moving;
          },
          commit() {
            if (moving === undefined) return;
            const on = focused(read);
            const stayed = on === left || (left !== document.body && under(left, on));
            if (moving || !stayed) writeEntry(url ?? window.location.href);
            // No departure, but the entry the user stays on now names where they are.
            else if (url) replaceEntry(url);
            moving = undefined;
          },
        };
      }

      // ---------- returning to an entry ----------
      // One restoration at a time returns the user to the record of an entry they arrive at:
      // the document's own arrival, by a reload or by Back or Forward from another document
      // (`beginArrival`), or a traversal within the document (`attach`). Each
      // is one ordered operation under one intent, which its every step and every route it
      // starts runs under: a newer restoration, or any navigation but this document's own
      // rename, aborts it, as the platform aborts a traversal's own (`NavigateEvent.signal`),
      // and the user's own input within the entry ends it, for a route that moves no focus
      // as for one that does (`stands`; dom/user-inputs.js, `entryInputCount`), and the intent it runs
      // under counts that input alone. A step Back or Forward is no such input: every
      // restoration begins once the document handles its traversals (`attach`), so a
      // later step is a navigation, which aborts it, and an earlier one brought the user to
      // the entry it returns to. Nor is leaving the window, from which the user comes back
      // to the same place. Until it settles, a departure, a reload Leaf asks for among them,
      // or the hidden page's checkpoint writes the record it owes, rather than a reading of
      // the page it is still putting back (`owes`, `readRecord`), the step that leaves the
      // entry among them. It settles once every piece of work it runs has
      // (`run`), its fresh thread arrival and last fragment landing among them (leaf.js), so
      // a navigation finds it to abort until the last has run.
      function beginRestoration(
        record: EntryRecord | null,
        ended: AbortSignal | null,
        since: number,
      ): Restoration {
        restoring?.abort();
        const controller = new AbortController();
        const signal = ended
          ? AbortSignal.any([ended, controller.signal])
          : controller.signal;
        // One count of the user's inputs within the entry, from `since`, or from a later moment
        // where what came before had nothing to act on (`countFromNow`), which the intent and
        // what the restoration owes both read.
        let idle = 0;
        const count = () => entryInputCount() - idle;
        const intent = retainUserIntent({ count, since });
        const moved = () => count() !== since;
        const stands = () => !signal.aborted && !moved();
        const settled: PromiseWithResolvers<void> = Promise.withResolvers();
        const restoration: Restoration = {
          record,
          intent: restrictUserIntent(intent, stands),
          abort: () => {
            controller.abort();
            settle();
          },
          run: async (work) => {
            held += 1;
            try {
              await work();
            } finally {
              held -= 1;
              if (!held) settle();
            }
          },
          owes: () => restoring === restoration && Boolean(record) && !moved(),
          countFromNow: () => {
            idle = entryInputCount() - since;
          },
          settled: settled.promise,
        };
        let held = 0;
        const settle = () => {
          if (restoring === restoration) restoring = null;
          settled.resolve();
        };
        restoring = restoration;
        return restoration;
      }

      // The document's arrival at the entry it stands on as the arrival begins: the
      // restoration of the record that entry kept, where the document came by a reload or by
      // Back or Forward from another document (records/document-arrival.js, `readNavigationKind`),
      // and of none for a fresh visit, whose address alone says where to go, under the arrival's
      // intent still. Its intent counts the user's inputs within the entry from the document's
      // start, as a document arrival's does (dom/user-intent.js).
      function beginArrival(navigation: NavigationKind = readNavigationKind()) {
        const currentEntry = window.navigation?.currentEntry;
        const { arrived, arrivedAt } = window.lfCheckpoint;
        // The entry's state holds its record: the checkpoint the document arriving there
        // moved in (prepaint.js), or what a step within the document wrote, as when the user
        // stepped to another of the document's entries before Leaf started. A reload whose
        // departure left no checkpoint, as where the tab's storage is blocked, carries none.
        // The entry the document arrived at is the one prepaint read as it started: Firefox
        // can crash the content process reading `navigation.activation.entry` in a live
        // sample's frame.
        const kept =
          navigation === "traverse" ||
          arrived !== null ||
          (!!arrivedAt && arrivedAt !== currentEntry?.key);
        const record =
          isRestoredNavigation(navigation) && kept
            ? ((currentEntry?.getState() as EntryRecord | null | undefined) ?? null)
            : null;
        return beginRestoration(record, null, 0);
      }

      // The thread view `url` names opened or put away by its claim (thread/address.js), then
      // the user put back where `record` says they were (`returnTo`), under `intent`.
      async function claimAndReturn(
        url: URL,
        record: EntryRecord | null,
        intent: ReturnType<typeof retainUserIntent>,
      ) {
        let work: unknown;
        intent.handoff(() => {
          work = host?.thread.claim(url, record, intent)?.();
        });
        await work;
        if (!record || !intent()) return;
        intent.handoff(() => {
          work = returnTo(record, intent);
        });
        await work;
      }

      // Return to an arrival's record once the page has presented, as a traversal within the
      // document returns to its destination's: the page and its reading regions placed by its
      // record (features/version-continuity.js, `restoreView`), the thread or
      // list the entry shows opened by the URL's claim (thread/address.js), then where the user
      // was in it (`returnTo`).
      async function returnToRecord(
        { record, intent }: Restoration,
        restoreView: (view: CapturedView, intent: UserIntent) => void,
      ) {
        await afterPresentation(() => undefined);
        if (!record || !intent()) return;
        if ((record.focus || record.list) && !record.shown) resumePress();
        restoreView(record, intent);
        await claimAndReturn(new URL(location.href), record, intent);
      }

      const attach: HistoryService["attach"] = (nextHost) =>
        Effect.gen(function* () {
          host = nextHost;
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              if (host === nextHost) host = null;
              restoring?.abort();
            }),
          );
          // A document the browser keeps no entries for, as a sample's sandboxed frame, whose
          // origin is opaque, has no entry to keep a record in.
          if (!window.navigation?.currentEntry) return;
          const scopeSignal = yield* Effect.abortSignal;
          const traversals = yield* FiberHandle.make();
          const runTraversal = yield* FiberHandle.runtime(traversals)();
          // Leaving for another document, by a reload or a link out of the page, leaves the
          // entry too, and hiding the page may be the last the page sees of it (the header):
          // each writes the checkpoint, the record with the page's controls (never during a
          // step within the document, where live controls stay mounted), whether or not the
          // page's words are anchored yet, since a reload Leaf asks for can come before then.
          showed = (window.lfCheckpoint.arrived as EntryRecord | null)?.shown ?? false;
          const readShown = () => nextRender(focusShows);
          yield* registered(() => registry.subscribe(shownFocusAtom, readShown));
          addEventListener("focus", readShown, { signal: scopeSignal });
          const keep = () => {
            const checkpoint = heldCheckpoint ?? readCheckpoint();
            if (checkpoint) window.lfCheckpoint.keep(checkpoint);
          };
          addEventListener("pagehide", keep, { signal: scopeSignal });
          document.addEventListener(
            "visibilitychange",
            () => {
              if (document.visibilityState === "hidden") keep();
            },
            { signal: scopeSignal },
          );
          // The addresses of the last traversal Leaf told the page of. Firefox's own `hashchange`
          // for it comes after, in a task queued as the step applies, and stops here, ahead of the
          // page's listeners, since Leaf mounts before any script of the page runs. It goes by the
          // addresses, since a page may answer the step by moving on, and hears of that step too.
          let told = "";
          addEventListener(
            "hashchange",
            (event) => {
              if (event.isTrusted && told === `${event.oldURL} ${event.newURL}`)
                event.stopImmediatePropagation();
            },
            { capture: true, signal: scopeSignal },
          );
          window.navigation.addEventListener(
            "navigate",
            (event) => {
              if (!event.destination.sameDocument || !event.canIntercept) return;
              const url = new URL(event.destination.url);
              // False for `pushState` and `replaceState`, for which no browser fires `hashchange`.
              const { hashChange } = event;
              const step = { oldURL: location.href, newURL: url.href };
              if (hashChange) told = "";
              if (event.navigationType !== "replace")
                window.navigation.updateCurrentEntry({
                  state: leaving ?? readRecord(),
                });
              // Any navigation but this document's own rename ends the restoration under way.
              if (!writing || event.navigationType !== "replace") restoring?.abort();
              if (event.navigationType === "traverse") {
                const stepSignal = AbortSignal.any([event.signal, scopeSignal]);
                const applied = traversalApplied(stepSignal);
                const traverse = (restoration: Restoration) => async () => {
                  const { intent: mayReturn, record } = restoration;
                  // A traversal taken while the page still starts returns once it has presented.
                  if (!pagePresented()) await afterPresentation(() => undefined);
                  if (!mayReturn()) return;
                  // Stop native scrolling, including in nested reading regions.
                  // The browser's compositor update can outlive this task, so restore only after
                  // a complete rendering update has carried the cancellation to the browser.
                  await stopReadingScrolls();
                  if (!mayReturn()) return;
                  let work: unknown;
                  mayReturn.handoff(() => {
                    if (!record?.folded) work = revealFragment(url.hash, mayReturn);
                  });
                  if (work) await work;
                  if (!mayReturn()) return;
                  const place = fragmentTarget(url.hash);
                  if (record?.page && placesPage(record.page))
                    restorePlace(record.page, null, mayReturn);
                  else if (place && (record || work))
                    landTarget(place, { block: "start" });
                  else event.scroll();
                  // Firefox and WebKit may apply the traversal after this placement and move
                  // the page as they do (above), even while the thread view below is still
                  // opening, which moves no scroller. Once they have, the first block on screen
                  // goes back to where the placement stood it.
                  const mark = readingBlock() ?? document.documentElement;
                  const stood = mark.getBoundingClientRect().top;
                  const holdPlace = () => {
                    const moved = mark.isConnected
                      ? mark.getBoundingClientRect().top - stood
                      : 0;
                    if (moved)
                      mayReturn.handoff(() =>
                        setScroll(pageScroller, {
                          top: pageScroller.scrollTop + moved,
                        }),
                      );
                  };
                  // The thread view opens or goes once the page stands where the entry left it,
                  // so a card takes its side against the page the user returns to: opened
                  // against the page they leave, it stood below its words and over them once
                  // the page moved back. What it does is decided then too, from the views the
                  // earlier steps left open: revealing the fragment can put away the panel's
                  // view of the very thread the entry names.
                  await claimAndReturn(url, record, mayReturn);
                  if (!mayReturn() || !record) return;
                  // Firefox also drops focus to the body as it applies the traversal (Firefox
                  // 160), and collapses the page's selection, and WebKit focuses the element the
                  // fragment names, as a tab's panel (WebKit 27.2), so the node the return put the
                  // user on takes focus back, with its caret or the words the return selected.
                  const returned = deepFocus();
                  const caret = readCaret(returned);
                  const selection = getSelection();
                  const selected =
                    returned && !caret && selection && !selection.isCollapsed
                      ? drawnEnds(selection)
                      : null;
                  const given = await applied;
                  const at = deepFocus();
                  if (returned?.isConnected && at === given && restoration.owes()) {
                    if (at !== returned)
                      focusDestination(returned, "return", { caret });
                    if (selected && selection?.isCollapsed) selectEnds(...selected);
                  }
                  if (!mayReturn()) return;
                  holdPlace();
                  // WebKit scrolls to the element once more, in a task the placement above queued
                  // (WebKit 27.2), so the frame that undoes it comes after a later task.
                  await new Promise<void>((resolve) => {
                    let frame: ReturnType<typeof nextFrame> | null = null;
                    const finish = () => {
                      stepSignal.removeEventListener("abort", cancel);
                      resolve();
                    };
                    const cancel = () => {
                      clearTimeout(timer);
                      if (frame) cancelRender(frame);
                      resolve();
                    };
                    const timer = setTimeout(() => {
                      frame = nextFrame(finish);
                    });
                    if (stepSignal.aborted) cancel();
                    else stepSignal.addEventListener("abort", cancel, { once: true });
                  });
                  if (mayReturn()) holdPlace();
                };
                // The return reads the user's intent once the step has committed, from where
                // that leaves them: a layer that belongs to the place the step leaves closes as
                // it commits, returning them to where they stood as it opened, as the command
                // reference does (panel/page-keys/command-reference.js, `KeepPlace`).
                const start = () => {
                  // WebKit gives a traversal's destination no state; the entry itself has it once
                  // the step commits.
                  const record = (event.destination.getState() ??
                    window.navigation.currentEntry?.getState() ??
                    null) as EntryRecord | null;
                  const restoration = beginRestoration(
                    record,
                    stepSignal,
                    entryInputCount(),
                  );
                  return new Promise<void>((resolve, reject) => {
                    const fiber = runTraversal(
                      Effect.promise(() =>
                        nextHost.returnUnder(restoration.intent, () =>
                          restoration.run(traverse(restoration)),
                        ),
                      ).pipe(
                        Effect.onInterrupt(() =>
                          Effect.sync(() => restoration.abort()),
                        ),
                      ),
                    );
                    fiber.addObserver((exit) => {
                      if (Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause))
                        resolve();
                      else reject(Cause.squash(exit.cause));
                    });
                  });
                };
                event.intercept({
                  scroll: "manual",
                  focusReset: "manual",
                  handler: start,
                });
                // Every engine fires `popstate` as it applies the step, before any `hashchange`.
                const tellTraversal = () => {
                  window.dispatchEvent(new window.HashChangeEvent("hashchange", step));
                  told = `${step.oldURL} ${step.newURL}`;
                };
                if (hashChange)
                  addEventListener("popstate", tellTraversal, {
                    once: true,
                    signal: stepSignal,
                  });
                return;
              }
              // A followed link again to the fragment already shown is a `replace` with no hash
              // change, and still a navigation step: its target may have been shut since.
              if (event.formData || !(hashChange || event.sourceElement)) return;
              // Travel goes once the browser has followed the link, moving the page and focus, and
              // the page has heard it, unless the page cancelled it or answered by moving on, or
              // the user has acted since.
              const followedAt = inputCount();
              const land = () => {
                const arrive =
                  !event.defaultPrevented &&
                  location.href === url.href &&
                  inputCount() === followedAt &&
                  nextHost.followFragment(url);
                if (arrive) void arrive();
              };
              // No `hashchange` comes of a link the page handles itself, so the next one heard may
              // be the one Leaf fires for a later step Back to this address (`tellTraversal`).
              const hear = ({ isTrusted }: Event) => isTrusted && land();
              if (hashChange)
                window.addEventListener("hashchange", hear, {
                  once: true,
                  signal: scopeSignal,
                });
              else nextRender(land);
            },
            { signal: scopeSignal },
          );
        });

      return History.of({
        returnPlace,
        keepSelectionAcross,
        pushEntry,
        replaceEntry,
        retarget,
        holdCheckpoint,
        reloadAt,
        prepareNavigationStep,
        beginArrival,
        pendingRestoration: () => restoring,
        returnToRecord,
        attach,
      });
    }),
  );
}

// Resolves in the first rendering update after the traversal's `popstate`, which every
// engine fires as it applies a same-document traversal, or when the traversal is
// aborted. Firefox restores the entry's saved offset just after that `popstate`, in
// the same task, so the rendering update is the first point past it that comes
// before the next paint. It resolves with what the browser left focus on, read as
// `popstate` captures, before the page's own listeners can move it.
function traversalApplied(signal: AbortSignal): Promise<Element | null | void> {
  const applied = new Promise<Element | null>((resolve) =>
    addEventListener(
      "popstate",
      () => {
        const given = deepFocus();
        // The browser's move, not the user's, so a return still under way goes on.
        if (given) passOn(document.body, given);
        nextRender(() => resolve(given));
      },
      { capture: true, once: true, signal },
    ),
  );
  return Promise.race([applied, aborted(signal)]);
}
