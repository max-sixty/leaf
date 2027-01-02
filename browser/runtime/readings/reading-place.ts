/* The user's place in a scroller, written down as a landmark rather than an offset.
 *
 * What stands on the screen is the browser's own answer: a reading steps down the reader's
 * column asking the hit test (`elementsFromPoint`) what the page shows there, so it
 * measures only what the window shows, keeps nothing, and is right wherever a transform, a
 * sticky box or a fold puts the page's words. The column is where the pointer last named
 * the user's place, or failing that where focus stands. The middle of the page, then its
 * quarters, stand in for it where it is unknown or its words start further down.
 *
 * A place names what stands at the scroller's landing edge:
 *
 * - The start or, for a scrollable block following its newest entry (`bounds.js`,
 *   `followingItsEnd`), the end, whatever has arrived since. A page read from its top keeps
 *   its title in view, which the user chose over keeping the first line at the edge.
 * - The control the user is on and can see (user-place.js, `focusInSight`), ahead of the
 *   box's start or end, by its top. They are on it while focus named their place last,
 *   while it is a text field, wherever the pointer has gone since, until they scroll, and
 *   while the pointer rests on it. A pointer that named their place last and rests on
 *   another control, or on a question (user-place.js, `underPointer`), makes that the
 *   place while it stays there. So a field they type in or an option they are about to press
 *   stays put, and the words above it move. A control a version draws anew is the same one
 *   by its name (control-name.js). What follows stands in once the control is gone,
 *   hidden or left, and where the control can't mark a place: where it rides a
 *   stuck box (dom/geometry.js, `stuckBox`) or a margin row, which the margin seats by
 *   its words only after they have moved, or holds the passage being read, as a section a
 *   fragment landed on does.
 * - While focus is on a surface floating over the page, as the comment box and a thread's
 *   card are, the top of what that surface is about (off-flow.js, `subjectOf`). That marks
 *   no place once a version removes it, while it is out of sight, or where it is the block
 *   being read and starts above the edge.
 * - The words the user has selected, by their top, through a revision, while it is in
 *   sight and no control above marks the place. Focus on what holds the words, as a press in a code pane leaves
 *   it, gives way to them, and focus moved elsewhere ends them. At the box's start, the
 *   start stands ahead of them, by the same choice as for the first line.
 * - What the edge cuts where no words stand: a drawing, by how far through its height the
 *   edge cuts it, or a box scrolling its words on its own, by its top, so it keeps its
 *   place as it grows to show every line it holds. A pane that ends between the edge and
 *   the first line below it stands for the place too.
 * - The first line whose middle stands at or below the edge, quoted from its first character
 *   with the context a comment's capture gives a quote (anchor-resolution.js,
 *   `anchorForPassage`), and its distance below the edge. A revision often rewrites the words
 *   beside the reader, so where the page holds the line's words more than once, the first
 *   line below it that names one copy stands for it. Words in navigation, in a stuck box or
 *   in a box scrolling on its own name no place.
 * - The line's block, by its top, where a revision rewrote its words, or the element after
 *   it where the revision took the block out and put nothing in its place.
 * - The section around the first block read, or, where no words on screen name a place, as
 *   in a chart or a form that fills a phone, around what stands at the edge, once a revision
 *   or a reload has replaced that. Failing that, the raw offset, which only the
 *   same scroller can take back, at the same width and, where it shows the document, in the
 *   same revision. Leaf's own interface draws the log rather than the revision, so the box
 *   that replaces one of its boxes takes the offset back too.
 *
 * A revision can fold what the user points at or has focus on, which the line at the edge
 * says nothing of. So a revision also takes that passage (`pointedPassage`), and where it
 * folds it, opens it and keeps it as their place, but for a control they have just answered
 * a question with (features/version-continuity.js, `restoreThroughRevision`), and but where
 * that would switch a view switcher that stood before it. Otherwise the place above stands
 * and opens nothing: where its line is folded away, the fold stands for it.
 *
 * `capturePlace` reads one, of the page or of a reading region, and `restorePlace` returns
 * the user to it. The live nodes in one are held weakly, so a revision that replaces them
 * leaves the line or the section to stand for them, as does writing the place to history. A
 * restore jumps rather than glides, reopens nothing the reader has since concealed, and
 * says where it left each box it moved (dom/scrolling.js, `placeKept`).
 *
 * Whoever remembers a place owns when to take it and where to keep it: version continuity
 * (features/version-continuity.js) across revisions, reading-region shifts and the subjects
 * a region shows in turn, records/views.js for each view of the page's flow that a widget
 * shows in turn, and records/history.js for each entry the user leaves.
 */
import { setScroll } from "../dom/arrivals.js";
import {
  clippedContents,
  elementsAt,
  landingBand,
  placeBox,
  placeHolder,
  seenAtRest,
  seenRect,
  shownBox,
  shownWindow,
  showsContents,
  stuckBox,
  drawsText,
  drawsTextInView,
} from "../dom/geometry.js";
import { nativeModalAdmits } from "../dom/layer-stack.js";
import { holds, intersect, overlaps } from "../shared/rect.js";
import { userScrollsDown } from "../shared/scroll-range.js";
import { contentsRects, DRAWING, draws } from "../shared/shown-box.js";
import { isWithin, upFrom } from "../lib/composed-tree.js";
import { viewChildren } from "../lib/source-nodes.js";
import {
  builtIn,
  closedOver,
  closings,
  drawn,
  eachRenderedElement,
  isText,
  renderedOrder,
  renderedParent,
  closestAcross,
  nativeLayerHolding,
  skipped,
  viewHolder,
} from "../shared/shadow-tree.js";
import { DIRECT_PRESSES } from "../dom/control-selectors.js";
import { inUi, inChrome } from "../base/ui-marks.js";
import {
  blockAt,
  layoutBox,
  pageBlocks,
  pageDocument,
  pageRuns,
  pageSelection,
} from "./passages.js";
import { segmentsBox } from "./passage-geometry.js";
import {
  ADDRESSABLE,
  addressableAt,
  anchorForPassage,
  awaitsDrawing,
  quoteRepeats,
  resolveAnchor,
  elementOf,
} from "./anchor-resolution.js";
import { targetElement, targetSegments } from "./resolved-target.js";
import {
  containingReadingRegionFor,
  effectiveScroller,
  readingRegionFor,
  scrollerFor,
  readingRegionOfBody,
  shownRegionBounds,
  pageReadingRegion,
  unconcealedReadingRegions,
} from "./reading-regions.js";
import { followingItsEnd } from "./bounds.js";
import {
  SCROLL_SLACK,
  aimedTop,
  moveScrollerBy,
  pageScroller,
  placeKept,
  scrollToEnd,
} from "../dom/scrolling.js";
import { runtimeAtoms } from "../state/context.js";
import { sourceHolds, type SourceIndex } from "../state/page-source.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { focused } from "../dom/focus.js";
import { pageRange } from "../dom/native-selection.js";
import { typesText } from "../dom/focus-targets.js";
import { readAtom } from "../base/state-atom.js";
import {
  focusInSight,
  recentPlaceInput,
  underPointer,
  pointsAt,
  pointsInPage,
  readingAt,
  readingLine,
  scrolledSinceFocus,
} from "./user-place.js";
import { drawForLanding, scrollIntoView } from "./landing-scroll.js";
import { sameControl } from "./control-name.js";
import { subjectOf } from "./off-flow.js";
import { scrollChainOf, scrollersOf } from "./scroll-containers.js";
import { pointerAt } from "../base/pointer.js";
import type { BlockRun, Segment } from "./passages.js";
import type { ReadingRegion } from "./reading-regions.js";
import type { Box } from "../base/box.js";
import type { UserIntent } from "../dom/user-intent.js";
import type { Anchor } from "../../types/domain.js";

export type ReadingPlace = Partial<Anchor> & {
  y: number;
  scroller: string | undefined;
  width: number;
  revision: number | null;
  start?: true;
  end?: true;
  quoteTop?: number;
  elementTop?: number | null;
  [READ_BOX]?: WeakRef<Element>;
  [FOCUSED_PLACE]?: {
    on: () => Element | null;
    // What marks it, or null for words: those a surface is about, or those selected.
    mark: (() => Element | null) | null;
    surface: WeakRef<Element>;
    intent: UserIntent;
    pointer: ReturnType<typeof pointerAt> | null;
    top: number;
  };
  [DRAWN_PLACE]?: LiveCut;
  [WORDLESS]?: WeakRef<Element>;
  [LINE_BLOCKS]?: {
    before: WeakRef<Element> | null;
    own: LiveCut;
    next: LiveCut | null;
  };
  [REGION_BAND]?: number;
};
// Where the landing edge stands in a box: `through` its height, and `below` its top.
type Cut = { through: number; below: number };
type LiveCut = { node: WeakRef<Element> } & Cut;

// A live focused place belongs to this DOM, not a serialized history record. Its
// symbol keeps that node out of JSON; the ordinary passage reading remains the
// fallback when a replacement or a later gesture has given focus elsewhere. A control
// drawn anew in the same reading surface stands for the one it was (control-name.js,
// `sameControl`).
const FOCUSED_PLACE = Symbol("live focused place");
const rests = ({ x, y }: ReturnType<typeof pointerAt>) =>
  pointerAt().x === x && pointerAt().y === y;
const surfaceOf = (node: Element) =>
  containingReadingRegionFor(node)?.host ?? pageDocument();
const focusedNow = () => focused(readAtom);
// The words the user has selected in the page while focus is on `on`, where it holds
// either end of them.
function selectedOn(on: Element | null) {
  const selection = pageSelection();
  const words = selection && pageRange(selection);
  return words &&
    [words.startContainer, words.endContainer].some((end) => isWithin(end, on))
    ? words
    : null;
}
const focusedPlace = (reading: ReadingPlace | null | undefined) => {
  const place = reading?.[FOCUSED_PLACE];
  const on = place?.on();
  if (!place || !on) return null;
  const mark = subjectOf(on) ?? (place.mark ? on : selectedOn(on));
  if (!mark) return null;
  if (place.mark ? mark !== place.mark() : mark instanceof Element) return null;
  const node = placeHolder(mark);
  const { pointer, top: was } = place;
  return node &&
    showsContents(node) &&
    !stuckBox(node) &&
    (pointer ? rests(pointer) : on === focusedNow()) &&
    surfaceOf(node) === place.surface.deref() &&
    place.intent()
    ? { node, on, mark, pointer, was, top: () => placeBox(mark).top }
    : null;
};
// The box that read a raw offset, as local to this DOM as a focused place: a reading
// that crosses a reload arrives without it (`rawOffsetFits`).
const READ_BOX = Symbol("box that read the offset");
// A box that draws what the reader sees at the edge without words of the page, and where
// the edge stands in it: live like a focused place, and as local to this DOM. A revision
// that keeps the node keeps the place; one that replaces it leaves its section to stand
// for it.
const DRAWN_PLACE = Symbol("live drawn place");
// What stood at the edge of a screen whose words name no place. While it stands, the
// browser's anchoring keeps it better than the top of its section would, which can be far
// above it, so the section stands for it only once it is gone.
const WORDLESS = Symbol("live element of a place without words");
// The element before the block whose line names the place, that block, and the one after.
const LINE_BLOCKS = Symbol("live blocks of the line");
// Where a region's landing band stood in the window, so the words or the control that the
// box around the region takes over from it keep their place there.
const REGION_BAND = Symbol("band of the region in the window");
const drawnPlace = (place: LiveCut | null | undefined) => {
  const node = place?.node.deref();
  if (!place || !node?.isConnected || !drawsTextInView(node)) return null;
  const top = () => {
    const rect = shownBox(node);
    return rect.top + place.through * rect.height + place.below;
  };
  // What carries the box, rather than the box, which may scroll its own words.
  return { node: upFrom(node) ?? node, top };
};
const LANDMARK_CAP = 160;
// Navigation as HTML and ARIA declare it, whose words name no reading place
// (`capturePlace`).
const NAVIGATION = "nav, [role='navigation']";
const MARGIN_ROW = "[data-lf-margin-row]";

// What the reader can see of a region, or with none given of the page: null where they
// see none of it. A flowing region is read through the part of the window the page
// shows: a line hidden under the chrome is not where the user is.
function readingBounds(region: ReadingRegion | null | undefined) {
  const shown = region ? shownRegionBounds(region) : shownWindow();
  if (!shown) return null;
  return region && effectiveScroller(region) === pageScroller
    ? shownWindow({ within: shown })
    : shown;
}

// Less than the height of a line of words.
const PROBE = 8;
// The page's elements a box of the window shows, asked down a few columns of it, so words
// in a narrow box between two of them can go unfound.
export function shownIn({ left, right, top, bottom }: Box): Set<Element> {
  const shown = new Set<Element>();
  for (const part of [1, 3, 5, 7])
    for (let y = top + 1; y < bottom; y += 2 * PROBE) {
      const hits = elementsAt(left + ((right - left) * part) / 8, y);
      const hit = hits.find((at) => !inChrome(at) && !inUi(at));
      if (hit) shown.add(hit);
    }
  return shown;
}
// Where to look in `within` for what the reader reads there: down their own column
// (`readerColumn`), its middle and its quarters. Null where they see none of its region.
function columnIn(region: ReadingRegion | null, within: Element) {
  const bounds = readingBounds(region);
  if (!bounds) return null;
  const { left, right } = intersect(shownBox(within), bounds);
  const own = readerColumn(bounds, region?.body ?? pageDocument());
  const xs = [1 / 2, 1 / 4, 3 / 4].map((part) => left + (right - left) * part);
  if (own !== null && own >= left && own <= right) xs.unshift(own);
  return { region, within, own, xs, top: bounds.top, bottom: bounds.bottom };
}
type Column = NonNullable<ReturnType<typeof columnIn>>;
// Whether an element is the page's own in a column, so neither Leaf's nor another reading
// region's, and, unless `stuck`, rides no box stuck in the window (dom/geometry.js,
// `stuckBox`).
const standsIn =
  ({ region, within }: Column, stuck: boolean) =>
  (node: Element) =>
    isWithin(node, within) &&
    !inChrome(node) &&
    !inUi(node) &&
    effectiveScroller(node) === (region ? effectiveScroller(region) : pageScroller) &&
    (stuck || !stuckBox(node, region?.body ?? null));
// What stands topmost in a column at each step down `x` from `top`, behind a modal dialog
// nothing. A picture or blank space is asked at longer steps, so a line of small type
// below or over one can go unfound.
function* shownDown(column: Column, x: number, top: number, stuck: boolean) {
  if (!nativeModalAdmits(column.within)) return;
  const stands = standsIn(column, stuck);
  const { runsAt } = pageBlocks();
  const known = new Map<Element, boolean>();
  let blank = 0;
  for (let y = Math.max(top, column.top) + 1; y < column.bottom; y += PROBE) {
    const hit = elementsAt(x, y).find((at) => {
      if (!known.has(at)) known.set(at, stands(at));
      return known.get(at);
    });
    const block = hit && blockAt(hit);
    blank = block && runsAt.has(block) ? 0 : blank + 1;
    if (blank > 3) y += 2 * PROBE;
    if (hit) yield hit;
  }
}
type Line = NonNullable<ReturnType<typeof lineAt>> & { block: Element };
// The lines of the page's words down a column: those of the blocks `reads` takes whose
// middles stand at or below `edge`. Of a column's `xs`, the first is read, or a later one
// whose words start more than a line above its own, and unless it is the reader's own, the
// blocks on screen just before it in the document come ahead, as a row's first cells do.
// Where a column's `xs` all miss, and behind a modal dialog, where the page answers no hit
// test, there are none. A hit test can cost the browser a walk of the page, so a reader
// takes only the lines it needs.
function* linesDown(
  column: Column,
  edge: number = column.top,
  stuck: boolean = false,
  reads: (block: Element) => boolean = () => true,
): Generator<Line> {
  const range = document.createRange();
  const clips = new Map();
  const stands = standsIn(column, stuck);
  const runs = pageRuns();
  const { runsAt } = pageBlocks();
  const onScreen = ({ block, segments }: BlockRun) =>
    block !== null &&
    seenRect(block, clips) !== null &&
    stands(block) &&
    lineAt(segments, 0, edge, column.bottom, range) !== null;
  // The lines of the blocks shown, each from the element that showed it on, since a run can
  // be a log of thousands of lines.
  function* lines(shown: ReadonlyMap<Element, Element>): Generator<Line> {
    const at = [...shown.keys()].flatMap((block) => runsAt.get(block) ?? []);
    for (const { block, segments } of at.sort((a, b) => a - b).map((i) => runs[i]!)) {
      if (!block || !reads(block)) continue;
      let line = lineAt(
        segments,
        startOf(segments, shown.get(block)!),
        edge,
        column.bottom,
        range,
      );
      while (line) {
        yield { block, ...line };
        line = lineAt(segments, line.at, line.box.bottom, column.bottom, range);
      }
    }
  }
  function* down(x: number, bottom: number, known = new Set<Element>()) {
    for (const hit of shownDown({ ...column, bottom }, x, edge, stuck)) {
      const shown = new Map<Element, Element>();
      // An inline block's words share their line with those of the block around it.
      for (let block = blockAt(hit); block; block = blockAt(upFrom(block)))
        if (!known.has(block)) shown.set(block, hit);
      // Another block can stand between two lines of the one around it.
      const at = [...shown.keys()].flatMap((block) => runsAt.get(block) ?? []);
      for (const run of runs.slice(Math.min(...at), Math.max(...at))) {
        const { block } = run;
        if (!block || shown.has(block) || known.has(block)) continue;
        if (spans(block, x) && onScreen(run)) shown.set(block, block);
      }
      for (const block of shown.keys()) known.add(block);
      if (shown.size) yield* lines(shown);
    }
  }
  let nearest: (Line & { x: number }) | null = null;
  for (const x of column.xs) {
    const [first]: Iterable<Line> = down(x, nearest?.box.top ?? column.bottom);
    if (first && (!nearest || first.box.bottom + first.box.height <= nearest.box.top))
      nearest = { ...first, x };
  }
  if (!nearest) return;
  const { x, block } = nearest;
  const before = new Map<Element, Element>();
  if (x !== column.own) {
    for (let i = runsAt.get(block)![0]! - 1; i >= 0; i--) {
      const run = runs[i]!;
      if (!run.block) continue;
      if (!onScreen(run)) break;
      before.set(run.block, run.block);
    }
    yield* lines(before);
  }
  yield* down(x, column.bottom, new Set(before.keys()));
}
// The block the reader reads in a reading region, or with none given in the page outside
// the regions that bound themselves, of those `within` an element where one is given: the
// first down their own column, or else the first a captured place would read (`linesDown`).
// Where every block on screen is stuck, as in an app shell fixed over the window that
// scrolls its own content, the first of those stands.
export function readingBlock(
  region: ReadingRegion | null = null,
  within: Element = region?.body ?? pageDocument(),
): Element | null {
  const column = columnIn(region, within);
  if (!column) return null;
  const own = { ...column, xs: column.own === null ? [] : [column.own] };
  const others = { ...column, xs: column.xs.filter((x) => x !== column.own) };
  const middle = { ...column, xs: others.xs.slice(0, 1) };
  for (const [at, stuck] of [[own], [others], [middle, true]] as const) {
    const [first] = linesDown(at, column.top, stuck);
    if (first) return first.block;
  }
  return null;
}

// The block the user is reading on the page, for a walk's origin, the keyboard
// reference's hand-back and a let-go's landing: in the page region they last acted in
// (`pageReadingRegion`), or, where that region shows none, in the region carrying it, and
// so on out to the page. In a workspace whose panes bound themselves, the page outside
// them holds only its header, so a reading that started there left the pane the user
// was reading for the top of the page. With `bodies`, a region on screen that shows no
// text block (a figure, a widget) answers with its own body, so a landing there keeps
// the user in that region rather than on the document's body, which names the page.
function pageReading({ bodies }: { bodies: boolean }) {
  for (
    let region = pageReadingRegion();
    region;
    region = readingRegionFor(region.host.parentElement)
  ) {
    const block = readingBlock(region);
    if (block) return block;
    if (bodies && shownRegionBounds(region)) return region.body;
  }
  return readingBlock() ?? shownAtLine();
}
// What the user is at where the screen shows no text block, as a stretch of blank space
// between two asks or a figure: what stands at the reading line (user-place.js,
// `readingAt`), so a walk steps on from there and a let-go lands there, rather than at
// the top of the page. Where the line meets only the page's own boxes below the last
// block the page draws, as in the room a document keeps below its last line
// (layouts.css), the user has read to the end and is at that last block.
const shownAtLine = () => {
  const at = readingAt(pageDocument());
  const node = at && placeHolder(at);
  if (node && !isWithin(layoutBox(), node)) return node;
  const last = lastDrawn(pageDocument());
  if (last && last.getBoundingClientRect().bottom <= readingLine()) return last;
  return node && node !== document.body ? node : null;
};
// The last element the page draws, past Leaf's chrome.
const lastDrawn = (body: Element) =>
  [...body.querySelectorAll("*")].findLast(
    (at) => !inChrome(at) && at.checkVisibility() && at.getBoundingClientRect().height,
  );
export const pageReadingBlock = () => pageReading({ bodies: false });

// Whether the reader sees a node where they read `block` (`readingBlock`): in its reading
// region, on screen, outside a stuck box unless the block stands in one, and across the
// reader's column wherever the block stands across it. A walk asks it of its stops, which
// need hold no words (records/walks.js, `stepFrom`), so the block's own readings
// are taken once, for every node asked.
export function seenWhereRead(block: Element): (node: Element) => boolean {
  const region = readingRegionFor(block) ?? null;
  const box = region?.body ?? null;
  const stuck = Boolean(stuckBox(block, box));
  const bounds = readingBounds(region);
  const reader = bounds ? readerColumn(bounds, box ?? pageDocument()) : null;
  const column = reader !== null && spans(block, reader) ? reader : null;
  const clips = new Map();
  return (node) =>
    readingRegionFor(node)?.id === region?.id &&
    seenRect(node, clips) !== null &&
    (stuck || !stuckBox(node, box)) &&
    (column === null || spans(node, column));
}

// Each element that stands in `window`, by its own box. A few hit tests (`shownIn`) say
// where in the page to start, and from each element they meet the walk steps to those
// beside it until one in the flow stands outside the window, and down into what none of
// them met. So it finds a box too narrow for any hit test, and costs what the window
// shows.
function standingIn(window: Box): Set<Element> {
  const met = new Map<Element | null, Set<Element>>();
  for (const hit of shownIn(window))
    for (let at: Element | null = hit; at; at = renderedParent(at)) {
      const holder = renderedParent(at);
      const among = met.get(holder);
      if (among?.has(at)) break;
      if (among) among.add(at);
      else met.set(holder, new Set([at]));
    }
  const standing = new Set<Element>();
  // Whether the walk goes on past `at` to the elements beside it.
  const visit = (at: Element): boolean => {
    if (standing.has(at)) return false;
    if (inChrome(at) || skipped(at)) return true;
    const { left, right, top, bottom } = at.getBoundingClientRect();
    const reaches =
      left <= window.right &&
      right >= window.left &&
      top <= window.bottom &&
      bottom >= window.top;
    const { display, position } = getComputedStyle(at);
    const inside = met.get(at);
    // What a hit test met can stand outside the box of an element over it.
    if (!reaches && !inside && display !== "contents")
      return /absolute|fixed/.test(position);
    standing.add(at);
    if (at.matches(DRAWING)) return true;
    if (!inside) eachRenderedElement(at, (child) => void visit(child));
    for (const child of inside ?? []) {
      if (standing.has(child)) continue;
      let next = child.previousElementSibling;
      while (next && visit(next)) next = next.previousElementSibling;
      next = child;
      while (next && visit(next)) next = next.nextElementSibling;
    }
    return true;
  };
  for (const root of met.get(null) ?? []) visit(root);
  return standing;
}
// The sections whose words or pictures the user sees, by id in page order: the
// addressable element around each line of words and each drawing on screen, on the page
// and in every reading region it shows. A comment on the page as a whole records them
// (events.md, `viewing`), so on a page that shows one section at a time, "this one"
// still says which, even of a slide that is only a chart. An id a script or a shadow
// tree repeats is listed once, since the record refuses a repeated id.
export function sectionsInView() {
  const window = shownWindow();
  const clips = new Map();
  const ours = (at: Element) => !inChrome(at) && !inUi(at);
  // Whether the user sees any of `box`, already cut by what clips `holder`'s contents:
  // some of it stands in the window, with nothing of the page's over its middle.
  const sees = (box: Box | null, holder: Element) => {
    if (!box || !overlaps(box, window)) return false;
    const { left, right, top, bottom } = intersect(box, window);
    const over = elementsAt((left + right) / 2, (top + bottom) / 2).find(ours);
    return Boolean(over && (isWithin(over, holder) || isWithin(holder, over)));
  };
  const seesWords = (at: Element) =>
    [...at.childNodes].some(
      (node) =>
        isText(node) &&
        node.data.trim() &&
        drawsText(at) &&
        contentsRects(node).some(
          (line) =>
            overlaps(line, window) && sees(clippedContents(line, at, clips), at),
        ),
    );
  const sections = new Set<Element>();
  for (const at of standingIn(window)) {
    if (!ours(at)) continue;
    const shows = at.matches(DRAWING)
      ? sees(seenRect(at, clips), at) && at
      : seesWords(at) && (blockAt(at) ?? at);
    const named = shows && closestAcross(shows, ADDRESSABLE);
    if (named) sections.add(named);
  }
  return [
    ...new Set(
      [...sections].sort(renderedOrder).map((section) => builtIn(section, "id")),
    ),
  ];
}

// Where the user is once a box in the popover or modal dialog holding `from` has scrolled
// it out of sight: the first thing to start in that box's view, so Tab goes on to a control
// they see, but nothing Space or Enter would press. The box itself where it shows none.
function shownInLayer(from: Element) {
  const layer = seenAtRest(from) ? null : nativeLayerHolding(from);
  const box =
    layer &&
    [...scrollChainOf(from)].find((at) => isWithin(at, layer) && seenAtRest(at));
  const lands = (at: Element) =>
    at.getBoundingClientRect().top >= shownBox(box!).top &&
    seenAtRest(at) &&
    !closestAcross(at, `${DIRECT_PRESSES}, summary`) &&
    !stuckBox(at, box);
  return box && ([...box.querySelectorAll("*")].find(lands) ?? box);
}

// Stay beside the control the user let go of while it is visible, and in the layer they
// opened while that shows. Otherwise resume where they read, so Tab after `g g` carries
// on from the top.
export function landingPlace(from: Element | null = null) {
  if (from && from !== document.body && !inChrome(from)) {
    const region = readingRegionFor(from) ?? null;
    const shown = shownInLayer(from) ?? readingBlock(region, blockAt(from) ?? from);
    if (shown) return shown;
    // A widget holding no text block, such as an ask's options, is its own landing.
    if (!holdsWords(from) && seenAtRest(from)) return from;
  }
  return pageReading({ bodies: true });
}

// Where across the box the reader works: their pointer, where it last named their place
// over what they see of the box, else the focus they stand on in it, else null, which
// leaves every column to count.
function readerColumn(bounds: Box, body: Element) {
  if (recentPlaceInput() === "pointer") {
    const { x, y } = pointerAt();
    return holds(bounds, x, y) ? x : null;
  }
  const at = focusInSight();
  if (!at || !isWithin(at, body)) return null;
  const rect = shownBox(at);
  return (rect.left + rect.right) / 2;
}
const spans = (block: Element, column: number) => {
  const { left, right } = shownBox(block);
  return column >= left && column <= right;
};

// An offset into a text node, moved off the middle of a surrogate pair.
const whole = ({ data }: Text, at: number) =>
  at - Number(/[\uDC00-\uDFFF]/.test(data[at] ?? ""));
// Where in a run its segments inside `hit` start, or would.
function startOf(run: readonly Segment[], hit: Element) {
  let low = 0;
  let high = run.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (renderedOrder(run[middle]!.node, hit) > 0) high = middle;
    else low = middle + 1;
  }
  return low;
}
// The run's first line whose middle stands at or below `edge`: its words from its first
// character on, as far as a place quotes them without a gap, its box and the segment it
// starts in. Null where no line stands between `edge` and `foot`.
// A run's lines follow one another down the page, so they are looked for either way from
// the segment at `from`, and the character by halving.
function lineAt(
  run: readonly Segment[],
  from: number,
  edge: number,
  foot: number,
  range: Range,
) {
  const boxes = (node: Text, start: number, end: number) => {
    range.setStart(node, start);
    range.setEnd(node, end);
    return [...range.getClientRects()].filter((rect) => rect.width && rect.height);
  };
  const reaches = (rect: DOMRect | undefined) =>
    rect !== undefined && (rect.top + rect.bottom) / 2 >= edge;
  const drawnBoxes = ({ node, start, end }: Segment) =>
    drawsText(renderedParent(node)) ? boxes(node, start, end) : [];
  const drawnTo = (segment: Segment) => reaches(drawnBoxes(segment).at(-1));
  const starts = (segment: Segment) => (drawnBoxes(segment)[0]?.top ?? foot) < foot;
  while (from && drawnTo(run[from - 1]!) && starts(run[from - 1]!)) from--;
  let at = from;
  while (run[at] && !drawnTo(run[at]!)) at++;
  const segment = run[at];
  if (!segment) return null;
  const { node, start, end } = segment;
  let low = start;
  let high = end - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (reaches(boxes(node, middle, end)[0])) high = middle;
    else low = middle + 1;
  }
  // The space a line wraps at ends the line above.
  low = whole(node, low + Math.max(0, node.data.slice(low, end).search(/\S/)));
  const [box] = boxes(node, low, end);
  if (!box || box.top >= foot) return null;
  const segments: Segment[] = [];
  let left = LANDMARK_CAP;
  for (const next of [{ ...segment, start: low }, ...run.slice(at + 1)]) {
    if (left <= 0 || (segments.length && !drawnBoxes(next).length)) break;
    const cut = whole(next.node, Math.min(next.end, next.start + left));
    segments.push({ ...next, end: cut });
    left -= next.end - next.start;
  }
  return { segments, box, at };
}
// A line's words as a comment's capture quotes a passage, with the context that names this
// occurrence among the page's words. Null where no context can.
function lineAnchor(segments: Segment[]) {
  const anchor = anchorForPassage(segments, segments[0]!.node);
  return anchor?.quote && !anchor.detached
    ? { anchor: { ...anchor, quote: anchor.quote }, segments }
    : null;
}
// Whether an anchor names its words by themselves: a datum's identity names its own,
// and a quote the page holds once where the anchor looks for it needs no context.
const namesOneCopy = (anchor: Anchor & { quote: string }) =>
  Boolean(anchor.item || anchor.part || !quoteRepeats(anchor));
// The box that scrolls `node`'s words on its own, outermost first, between it and `box`,
// the scroller a place is read for: content taller than its own box, under an overflow
// the reader can scroll. A box that only clips, as `overflow: hidden` around floats or
// a decoration hanging past its foot does, moves its words only with the page. Where a
// scrolling box is no reading region of its own, its words move with its scroll as well
// as the page's, so they name no place in `box`. The box itself stands between nothing,
// so its own words, as a bounded region's body draws them, scroll with it alone.
function scrollsAlone(node: Node, box: Element) {
  let alone = null;
  for (
    let at = node === box ? null : renderedParent(node);
    at?.nodeType === 1 && at !== box;
    at = renderedParent(at)
  )
    if (at !== document.body && userScrollsDown(at)) alone = at;
  return alone;
}
// Whether an element holds a text block of the page. A picture's own labels are none.
const holdsWords = (element: Element) => pageBlocks().holding.has(element);
// What the landing edge cuts at `x` when no words stand there, and where the edge stands
// in it: a drawing, or a box scrolling on its own, whose words say nothing about the
// page's place. Null where the edge stands in words, between blocks or in a box that
// draws nothing. A drawing is widened to the largest box around it that holds no words of
// the page, so a chart is its host rather than a mark it drew, and a picture whose caption
// is a block of its own is the picture.
function drawnAt(column: Column, box: Element, x: number, edge: number) {
  const [hit] = shownDown({ ...column, bottom: edge + 2 }, x, edge, false);
  if (!hit || hit === column.within) return null;
  const alone = scrollsAlone(hit, box);
  let found = alone ?? hit;
  if (!alone) {
    if (holdsWords(blockAt(hit) ?? hit)) return null;
    let drawing = draws(hit);
    for (
      let up = upFrom(found);
      up && up !== column.within && !holdsWords(up);
      up = upFrom(up)
    ) {
      found = up;
      drawing ||= draws(up);
    }
    if (!drawing) return null;
  }
  const rect = shownBox(found);
  if (!(rect.height && rect.top <= edge + 1 && rect.bottom > edge)) return null;
  const cut = Math.max(0, edge - rect.top);
  return alone
    ? { box: found, through: 0, below: cut }
    : { box: found, through: cut / rect.height, below: 0 };
}
// The first pane `box` carries across `x` that ends between `edge` and `foot`, where the
// first line below the edge starts.
function paneAbove(box: Element, x: number, edge: number, foot: number) {
  let first: ({ box: Element } & Cut) | null = null;
  for (const { body } of unconcealedReadingRegions()) {
    if (body === box) continue;
    const rect = shownBox(body);
    if (rect.bottom <= edge || rect.bottom > foot || rect.left > x || rect.right < x)
      continue;
    if (first && first.below >= edge - rect.top) continue;
    if (effectiveScroller(body) !== body || scrollerFor(upFrom(body)) !== box) continue;
    if (stuckBox(body, box)) continue;
    first = { box: body, through: 0, below: edge - rect.top };
  }
  return first;
}
// What stands nearest below the edge inside an element of `box` with an id, and that
// element, for a screen whose words name no place: a picture, a form, or a box scrolling on
// its own.
function wordlessAt(column: Column, box: Element, edge: number) {
  for (const x of column.xs)
    for (const hit of shownDown(column, x, edge, false)) {
      const node = scrollsAlone(hit, box) ?? hit;
      const section = addressableAt(node);
      if (section && section !== box && isWithin(section, box))
        return { node, section };
    }
  return null;
}
export function capturePlace(region: ReadingRegion | null = null): ReadingPlace | null {
  const box = region ? effectiveScroller(region) : pageScroller;
  // Places are measured from the top of the box's landing band, below whatever covers
  // its top edge (the window's head room), so a region handed from the page to its own body
  // keeps the landmark at the same distance below what the user can see. A box a move
  // left off its aim by its rounding is read as if it stood at the aim (dom/scrolling.js,
  // `aimedTop`).
  const band = landingBand(box);
  if (!band) return null;
  const boxTop = band.top + aimedTop(box) - box.scrollTop;
  // The raw offset, with the width that wrapped the box's contents and the revision
  // that drew the document when it was read.
  let view: ReadingPlace = {
    y: box.scrollTop,
    scroller: scrollerIdentity(box),
    width: box.clientWidth,
    revision: readAtom(runtimeAtoms.revision),
    [READ_BOX]: new WeakRef(box),
  };
  if (region) view[REGION_BAND] = band.top;
  if (box.scrollTop === 0) view.start = true;
  // Focus names a place in what it stands over only where it rides with it.
  const held = focusInSight();
  const byFocus =
    held &&
    (recentPlaceInput() === "focus" || (typesText(held) && !scrolledSinceFocus(box)));
  const onHeld = byFocus || (held && pointsAt(held));
  const control = onHeld
    ? held
    : recentPlaceInput() === "pointer"
      ? underPointer()
      : null;
  const subject = byFocus ? subjectOf(held) : null;
  const body = region?.body ?? pageDocument();
  const rides = (place: Element | Range) => {
    const node = placeHolder(place);
    return (
      node &&
      isWithin(node, body) &&
      !stuckBox(node) &&
      !closestAcross(node, MARGIN_ROW) &&
      [...scrollersOf(place)].includes(box)
    );
  };
  const on = focusedNow();
  const selected =
    !view.start && !subject && (!control || control === on || !rides(control))
      ? selectedOn(on)
      : null;
  const words =
    selected && placeBox(selected).top >= boxTop && seenAtRest(selected)
      ? selected
      : null;
  const at = words ? on : control;
  const about = subject ?? words;
  const mark = about ?? at;
  const currentLocation = mark && placeHolder(mark);
  const currentLocationBody = readingRegionFor(currentLocation)?.body ?? body;
  const focusedRecord =
    at &&
    mark &&
    currentLocation &&
    rides(mark) &&
    (!subject || seenAtRest(subject)) &&
    !isWithin(currentLocationBody, currentLocation)
      ? {
          on: sameControl(at),
          mark: mark instanceof Element ? sameControl(mark) : null,
          surface: new WeakRef(surfaceOf(currentLocation)),
          intent: retainUserIntent(onHeld ? { source: at } : {}),
          pointer: onHeld || words ? null : pointerAt(),
          top: placeBox(mark).top - boxTop,
        }
      : null;
  if (region && followingItsEnd(box)) view.end = true;
  const column = view.end ? null : columnIn(region, body);
  // The block whose words name the place, which focus on a container of it gives way to.
  let named: Element | null = null;
  if (column) {
    let section: Element | null = null;
    let landmark: ReturnType<typeof lineAnchor> = null;
    let foot = Infinity;
    const reads = (block: Element) =>
      !scrollsAlone(block, box) && !closestAcross(block, NAVIGATION);
    for (const { block, segments, box: line } of linesDown(
      column,
      boxTop,
      false,
      reads,
    )) {
      foot = Math.min(foot, line.top);
      named ??= block;
      section ??= closestAcross(block, ADDRESSABLE);
      const quoted = lineAnchor(segments);
      if (!quoted) continue;
      if (!landmark) named = block;
      landmark ??= quoted;
      // Words the page holds more than once name the line only by the words around them,
      // which a revision may change; words it holds once name it whatever changes beside
      // them. So the place stands on the first line down the column that names one copy,
      // and on the line at the edge, with its context, only where none on screen does.
      if (!namesOneCopy(quoted.anchor)) continue;
      landmark = quoted;
      break;
    }
    // What the edge cuts in the reader's column is what they see there, ahead of the line
    // below it. The section around a drawing stands for it where the node is gone, and the
    // line only where no section does.
    const x = column.xs[0] as number;
    const cut = drawnAt(column, box, x, boxTop);
    const around = cut && addressableAt(cut.box);
    if (around && around !== box && isWithin(around, box)) {
      section = around;
      landmark = null;
    }
    if (!section && !landmark) {
      const wordless = wordlessAt(column, box, boxTop);
      if (wordless) {
        section = wordless.section;
        view[WORDLESS] = new WeakRef(wordless.node);
      }
    }
    // The section the first block stands in, kept only until a line supplies its own: a
    // page with nothing quotable on screen still has somewhere to land.
    if (section)
      view = {
        ...view,
        element: builtIn(section, "id"),
        elementTop: shownBox(section).top - boxTop,
      };
    if (landmark) {
      // The complete canonical anchor keeps a projected passage's identity as well as
      // its words. Its element replaces the fallback section's even when null, so
      // restoration cannot search in an earlier block's unrelated section.
      const { anchor, segments } = landmark;
      const holder = anchor.element ? elementOf(anchor) : null;
      view = {
        ...view,
        ...anchor,
        // Measured as `restorePlace` measures the words it finds, so an inline box's
        // padding around them can't move a place taken back unchanged.
        quoteTop: segmentsBox(segments).top - boxTop,
        element: anchor.element ?? null,
        elementTop: holder && shownBox(holder).top - boxTop,
      };
    }
    if (named) {
      const stands = (at: Element) => ({
        node: new WeakRef(at),
        through: 0,
        below: boxTop - shownBox(at).top,
      });
      const { previousElementSibling: before, nextElementSibling: next } = named;
      view[LINE_BLOCKS] = {
        // Only compared with what stands there later, so it counts though a closed box hides it.
        before: before && new WeakRef(before),
        own: stands(named),
        // What a closed box holds stands nowhere, as the words after a closed summary.
        next: next && !closedOver(next) ? stands(next) : null,
      };
    }
    const drawing = cut ?? paneAbove(box, x, boxTop, foot);
    if (drawing) {
      const { box: node, ...at } = drawing;
      named = node;
      view[DRAWN_PLACE] = { node: new WeakRef(node), ...at };
    }
  }
  const holdsNamed = named && isWithin(named, currentLocation);
  if (focusedRecord && (!holdsNamed || (about && focusedRecord.top >= 0)))
    view[FOCUSED_PLACE] = focusedRecord;
  return view;
}

const hasText = (at: Element) =>
  [...at.childNodes].some((node) => isText(node) && /\S/.test(node.data));
// The run of words in no text block, as an option's are, in the nearest box round `at` that
// holds any, or -1 where a text block stands in that box first, as round blank space. So
// what a widget generated, as the line drawn from an option's `<small>`, is beside the
// words it is about.
function looseRunAt(at: Element) {
  const runs = pageRuns();
  for (let box: Element | null = at; box && !holdsWords(box); box = upFrom(box)) {
    const run = runs.findIndex(
      ({ block, segments }) =>
        !block && isWithin(segments[startOf(segments, box!)]!.node, box),
    );
    if (run >= 0) return run;
  }
  return -1;
}
/** The passage the user is at, as a place read where `page`, the place the page is at, was:
 *  the line the pointer rests on, else the one that what holds their focus stands on or is
 *  about. Null where neither names words. */
export function pointedPassage(page: ReadingPlace | null): ReadingPlace | null {
  const band = landingBand(pageScroller);
  const body = pageDocument();
  if (!page || !band) return null;
  const point = pointsInPage();
  const held = recentPlaceInput() === "focus" ? focusInSight() : null;
  const mark = held && (subjectOf(held) ?? held);
  const at = mark
    ? placeHolder(mark)
    : point &&
      // Whatever scrolls it or sticks it in the window, as a playground's controls do.
      elementsAt(point.x, point.y, document).find(
        (node) => !inChrome(node) && !inUi(node),
      );
  if (!at || !isWithin(at, body) || inChrome(at) || (mark && !seenAtRest(mark)))
    return null;
  const y = mark ? placeBox(mark).top : point!.y;
  // What they are on can stand below the band, beside a strip of Leaf's at its foot.
  const foot = Math.max(band.bottom, mark ? placeBox(mark).bottom : y + 1);
  const runs = pageRuns();
  const { runsAt } = pageBlocks();
  let block = blockAt(at);
  while (block && !runsAt.has(block)) block = blockAt(upFrom(block));
  let run = block ? runsAt.get(block)![0]! : -1;
  if (!block && (mark || underPointer() || hasText(at))) run = looseRunAt(at);
  // A control with no words round it, as a diff's own, names the next below it.
  if (run < 0 && mark)
    run = runs.findIndex(({ segments }) => renderedOrder(segments[0]!.node, at) > 0);
  const range = document.createRange();
  // In the space between two lines they are at the lower, and under a block's last line, at
  // that one. A line whose words can't be told from others like them, as a diff's file name,
  // leaves it to the next that can.
  for (; run >= 0 && run < runs.length; run++) {
    const { segments } = runs[run]!;
    let line = lineAt(segments, startOf(segments, at), band.top, foot, range);
    while (line) {
      const next = lineAt(segments, line.at, line.box.bottom, foot, range);
      const quoted = (y < line.box.bottom || !next) && lineAnchor(line.segments);
      if (quoted)
        return {
          ...quoted.anchor,
          y: page.y,
          scroller: page.scroller,
          width: page.width,
          revision: page.revision,
          quoteTop: segmentsBox(line.segments).top - band.top,
        };
      line = next;
    }
  }
  return null;
}
/** What a revision folded of the words a place names, for its caller to open: the element
 *  holding them, or the widget to ask for them where it holds them undrawn. Null where the
 *  page shows them, where nothing can open them or its widget's data holds them no more,
 *  and where opening them would switch the user from a view they can stay on, in a view
 *  switcher that `before`, the source the revision replaced, has by the same `id`. */
export function foldedPassage(view: ReadingPlace, before?: SourceIndex) {
  if (!view.quote) return null;
  const anchor = { ...view, quote: view.quote, element: view.element ?? null };
  const at = resolveAnchor(anchor);
  const [words] = targetSegments(at);
  const holder = words ? renderedParent(words.node) : elementOf(view);
  for (let box = before && holder; before && box; box = renderedParent(box)) {
    const switcher = closings(box).includes("view") && viewHolder(box);
    if (!switcher) continue;
    const stood = viewChildren(before.byId.get(switcher.id)?.children);
    const theirs = stood.find((member) => sourceHolds(before, member, view.element));
    // A member with no id, as a deck's card may be, can't be told from the others, so it
    // stands.
    const id = theirs?.attrs.id;
    const gone = id && !switcher.querySelector(`#${CSS.escape(id)}`);
    if (stood.length && !gone) return null;
  }
  if (words) return closedOver(words.node) && { words: holder };
  const widget = awaitsDrawing(anchor, at) && holder;
  // A widget on show that is still drawing has folded nothing.
  if (!widget || (widget.ariaBusy === "true" && widget.checkVisibility())) return null;
  return { widget, anchor };
}

// The quote's words where the page shows every one of them, else none. Words that a
// `content-visibility: auto` box leaves undrawn until it comes near the window are shown:
// they have a place to go to, which is what draws them.
const drawnQuote = (view: ReadingPlace) => {
  const segments = targetSegments(
    view.quote ? resolveAnchor({ ...view, quote: view.quote }) : null,
  );
  // WebKit counts a widget's own words in a closed disclosure as drawn.
  return segments.every(
    ({ node }) => drawsTextInView(renderedParent(node)) && !closedOver(node),
  )
    ? segments
    : [];
};
// Where a place's content stands now, `was` below the landing edge when it was read: the
// drawing the edge cut, the passage's drawn words, or what stands for the line's block.
function passageOf(view: ReadingPlace, body: Element = pageDocument()) {
  const live = (place: LiveCut | null | undefined) => {
    const drawn = drawnPlace(place);
    return drawn && isWithin(drawn.node, body)
      ? { ...drawn, was: 0, quoted: false }
      : null;
  };
  const drawn = live(view[DRAWN_PLACE]);
  if (drawn) return drawn;
  const segments = drawnQuote(view);
  const rewritten = view.revision !== readAtom(runtimeAtoms.revision);
  const { before, own, next } = (rewritten && view[LINE_BLOCKS]) || {};
  const closedUp =
    next?.node.deref()?.previousElementSibling === (before?.deref() ?? null);
  return segments[0]
    ? {
        node: segments[0].node,
        top: () => segmentsBox(segments).top,
        was: Number(view.quoteTop),
        quoted: true,
      }
    : live(closedUp ? next : own);
}
// The closed box now over a passage's words, which stands where their line stood, as a
// fold made on the page does (user-place.js, `holdPlace`).
function foldOf(view: ReadingPlace, body: Element = pageDocument()) {
  const folded = foldedPassage(view);
  const fold = folded && closedOver(folded.widget ?? folded.words!);
  return fold && isWithin(fold, body) && drawn(fold)
    ? { node: fold, top: () => placeBox(fold).top, was: Number(view.quoteTop) }
    : null;
}
const standsWordless = (view: ReadingPlace) =>
  Boolean(view[WORDLESS]?.deref()?.isConnected);
function sectionOf(view: ReadingPlace) {
  if (standsWordless(view)) return null;
  const section =
    view.element && targetElement(resolveAnchor({ element: view.element }));
  return section && drawsTextInView(section)
    ? {
        node: section,
        top: () => shownBox(section).top,
        was: Number(view.elementTop),
      }
    : null;
}
// What a place stands on now: the live focused destination, or else what a restore finds.
// Null where the page draws none of it, so only its own scroller's offset can take it.
function landmarkOf(view: ReadingPlace) {
  return focusedPlace(view) ?? passageOf(view) ?? foldOf(view) ?? sectionOf(view);
}
// Whether the page has yet to draw what a place names: its passage, which only its section
// stands for meanwhile, or, for a place without words, its section down to the part that
// stood at the landing edge. What follows a picture can reach that far before the picture
// has a size, so each picture starting above the edge needs one too. Every drawing Leaf
// makes has an id of its own, so its own box says when it has drawn.
export const placeUndrawn = (view: ReadingPlace) =>
  !focusedPlace(view) &&
  !passageOf(view) &&
  (Boolean(view.quote) || sectionUndrawn(view));
export const sectionUndrawn = (view: ReadingPlace) => {
  if (!view.element || standsWordless(view)) return false;
  const section = sectionOf(view);
  if (!section) return true;
  const { top, height } = shownBox(section.node);
  return (
    section.was + height <= 0 ||
    [...section.node.querySelectorAll("img")].some(
      (img) =>
        !img.complete &&
        !img.naturalWidth &&
        shownBox(img).top - top + section.was <= 0,
    )
  );
};
export const placeNode = (view: ReadingPlace) => landmarkOf(view)?.node ?? null;
// How far below its box's landing edge a place's landmark stands now, or null.
export function placeOffset(view: ReadingPlace, region: ReadingRegion | null = null) {
  const landmark = landmarkOf(view);
  const box = region ? effectiveScroller(region) : pageScroller;
  const band = landingBand(box);
  return landmark && band ? landmark.top() - band.top : null;
}
// Whether `box` has moved the line a place named from the landing edge it was read at,
// which scroll anchoring keeps it at.
export function leftPlace(view: ReadingPlace, box: Element) {
  const line = drawnPlace(view[DRAWN_PLACE] ?? view[LINE_BLOCKS]?.own);
  const band = landingBand(box);
  return !line || !band || Math.abs(line.top() - band.top) > SCROLL_SLACK;
}

export const hasLandmark = (reading: ReadingPlace | null | undefined) =>
  Boolean(
    focusedPlace(reading) ||
    drawnPlace(reading?.[DRAWN_PLACE]) ||
    reading?.end ||
    reading?.quote ||
    reading?.element,
  );
const sameScroller = (reading: ReadingPlace, scroller: Element) =>
  reading.scroller !== undefined && reading.scroller === scrollerIdentity(scroller);
// A raw offset names the same content only in the box that read it, at the width it
// read it, in the revision that drew it: a box rewrapped to another width, or showing
// a revision that added or took away content, puts something else there, where the
// browser's own anchoring does better than the old offset. Leaf's interface shows the
// log, which a revision does not redraw, so a box of it that replaced the one that read
// the offset, as a reloaded document's does, has nothing else to keep the reader's place.
export const rawOffsetFits = (reading: ReadingPlace, scroller: Element) =>
  sameScroller(reading, scroller) &&
  reading.width === scroller.clientWidth &&
  (reading.revision === readAtom(runtimeAtoms.revision) ||
    (inUi(scroller) && reading[READ_BOX]?.deref() !== scroller));
function scrollerIdentity(scroller: Element) {
  if (scroller === pageScroller) return "$page";
  return readingRegionOfBody(scroller)?.id;
}

// A restore jumps rather than glides: a page is free to set scroll-behavior: smooth, and
// animating from the replacement's raw position is worse than the jump it replaces.
// Moving to a mark the user asked for is the other case, and says so.
export function restorePlace(
  view: ReadingPlace | null | undefined,
  region: ReadingRegion | null = null,
  currentIntent: UserIntent = retainUserIntent(),
) {
  if (!view || !currentIntent()) return;
  const box = region ? effectiveScroller(region) : pageScroller;
  const body = region?.body ?? pageDocument();
  const live = focusedPlace(view);
  const control = live && isWithin(live.node, body) ? live : null;
  const band = landingBand(box);
  const stood = ({ top, bottom }: { top: number; bottom: number }, was: number) => {
    const from = sameScroller(view, box) ? top : (view[REGION_BAND] ?? top);
    return (from + was < bottom ? from : top) + was;
  };
  const reveal = () => {
    if (!control || control.pointer) return;
    const { mark, on } = control;
    if (mark === on ? focusInSight() !== on : !seenAtRest(mark))
      scrollIntoView(mark, { block: "nearest", kept: true });
  };
  if (control) {
    if (!band) return;
    // A box of its own that rewrapped may have carried the control out of what it shows,
    // and bringing it back moves it, so that comes before its place in `box`. Then a
    // window or pane shorter than the one the place was read in may not reach that place.
    reveal();
    moveScrollerBy(box, control.top() - stood(band, control.was));
    reveal();
  } else if (view.end) {
    scrollToEnd(box);
  } else if (view.start && sameScroller(view, box)) {
    setScroll(box, { top: 0 });
  } else {
    if (!band) return;
    const passage = passageOf(view, body);
    const mark = passage ?? foldOf(view, body) ?? sectionOf(view);
    const fits = rawOffsetFits(view, box);
    const holder = mark && (isText(mark.node) ? renderedParent(mark.node) : mark.node);
    if (holder && !drawn(holder)) drawForLanding(holder);
    // A section containing the scroller can't align its contents by its own box.
    if (mark && (passage || !isWithin(box, mark.node)))
      moveScrollerBy(
        box,
        mark.top() - (passage?.quoted ? stood(band, mark.was) : band.top + mark.was),
      );
    else if (mark || fits) setScroll(box, { top: fits ? view.y : 0 });
  }
  placeKept(box, ...(control ? scrollersOf(control.mark) : []));
}
