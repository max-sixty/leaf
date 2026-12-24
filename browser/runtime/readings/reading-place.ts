/* The user's place in a scroller, written down as a landmark rather than an offset.
 *
 * A place names what stands at the scroller's landing edge. Where the edge cuts a
 * drawing (a replaced element such as an image or an svg, or a widget's custom
 * element), the place is that box and how far through its height the edge cuts it, so
 * the reader keeps seeing the same part of it as it scales or as content arrives around
 * it. Where a box that scrolls its words on its own stands at the edge, or between the
 * edge and the first line below it, the place is that box's top, so the box keeps its
 * place as it grows to show every line it holds. It is
 * a live node, held weakly, so a revision that replaces it loses it, and the line below
 * it stands for it. Otherwise the place is a line near the edge, quoted from its first
 * character with the context a comment's capture gives a quote (anchor-resolution.js,
 * `anchorForPassage`), and that line's distance below the edge. The line is the first
 * whose middle stands at or below the edge, read down the blocks on screen in document
 * order, or, where the page holds its words more than once, the first line below it in
 * the same column whose words the page holds once. Context tells copies apart only
 * while the words beside them stand, and a revision often rewrites exactly the words
 * beside the reader, so the line at the edge stands on its context only where no line
 * on screen names one copy. A projected passage retains that anchor's datum identity
 * and source, so repeated words on another row cannot take its place. The lines above
 * it in its paragraph can rewrap or be rewritten without moving the line the reader
 * sees. A heading or a short line names a place as a long line does. Words in
 * navigation (`nav`, or ARIA's `navigation` role) are routes beside the reading and
 * name no place, nor do words in a stuck box, which ride with every scroll, or in a box
 * scrolling on its own. Where blocks stand side by side at that line, as columns do,
 * the line is taken from the one across the reader's column: where their pointer last
 * named their place, or failing that where focus stands. Failing a line, the place is
 * the first block's section; failing that, the raw offset, which only the same
 * scroller, at the same width and, where it shows the document, in the same revision,
 * can take back: otherwise it names other content, and the browser's own scroll
 * anchoring keeps what the reader saw better than it can. Leaf's own interface, such as
 * the Threads list, draws what the log holds
 * rather than the revision, and its words name no place, so where a revision reloads
 * the document and nothing is left to anchor, the box that replaces the one that read
 * the offset takes it back. A bounded block
 * following its newest entry has its end as its place (`bounds.js`, `followingItsEnd`),
 * however many entries have arrived since. A box standing at its start is read from its
 * top: its own box returns to its start, across a resize or a revision, so a page read
 * from its top keeps its title in view, and only a box its words are handed to takes
 * the landmark. The user chose this over keeping the first line at the
 * edge, which scrolls the title away where a header fixed beside that line drops into
 * the flow above it as the window narrows.
 * `capturePlace` reads one, of the page or of a reading region, and `restorePlace`
 * returns the user to it: the passage is found again by its words, so a place survives
 * what moved the pixels under it — a new revision, a resize, a view that was hidden
 * while its width changed.
 *
 * Where the user is on a control they can see (user-place.js, `focusPlace`), the control
 * is the place instead, ahead of the box's start or end, and a restore puts its top back
 * where it stood. They are on it while focus named their place last, while it is a text
 * field, wherever the pointer has gone since, until they scroll, and while the pointer
 * rests on it. A pointer resting anywhere else names what they read there. So a field
 * they type in or an option they press stays put, and the words above it move by whatever
 * a revision adds between. The passage stands in once the control is gone, hidden or no
 * longer holds focus. It is also the place where the control can't mark one: where it rides a stuck
 * box (dom/geometry.js, `stuckBox`) or one Leaf anchors to words, as a margin card, which
 * follows them only as the browser next renders (scroll-containers.js, `scrollersOf`),
 * or where it holds the passage at the edge, as an option cut at its top and a section a
 * fragment landed on do. The control's DOM identity stays
 * local; serialized places and replaced elements use the passage alone, and the node is
 * held weakly, since a place can outlive the document that drew it.
 *
 * A restore jumps rather than glides. It keeps the reader's
 * current disclosures and views: a landmark they concealed supplies no geometry. It
 * returns the reader to a place they had rather than choosing one, so it says where it
 * left each box it moved (dom/scrolling.js, `placeKept`).
 *
 * Whoever remembers a place owns when to take it and where to keep it: version
 * continuity (features/version.js) across revisions, reading-region shifts and the subjects a
 * region shows in turn, records/views.js for each view of the page's flow that a widget shows
 * in turn, and history for each entry the user leaves, in the entry's record
 * (records/history.js).
 * `readingBlock` is the block on screen the reader reads in one region or the page,
 * across the column their pointer or focus names, the column a captured place reads its
 * line from; `sectionsInView` names the sections of every block and drawing on screen,
 * which a page comment records; `pageReadingBlock` is what the user is reading where
 * focus is not where they are (user-place.js, `focusPlace`), where a walk starts; and
 * `landingPlace` is where a let-go puts them, beside what they let go of where they see
 * it.
 */
import { Context, Effect, Layer } from "/vendor/effect-ui.js";
import { LAYOUT } from "../lib/widget-events.js";
import { getService } from "../base/document-context.js";
import { setScroll } from "../dom/arrivals.js";
import {
  clippedContents,
  landingBand,
  placeHolder,
  seenAtRest,
  seenRect,
  shownBox,
  shownWindow,
  stuckBox,
  drawsText,
  placedBy,
  scrollsBy,
  stickyHolder,
} from "../dom/geometry.js";
import { userScrollsDown } from "../lib/scroll-range.js";
import { scrollAxes } from "../dom/element-axes.js";
import { DRAWING, draws } from "../lib/shown-box.js";
import {
  builtIn,
  composedParentNode,
  drawn,
  isElement,
  isHTML,
  skipped,
  skipper,
  renderedOrder,
  renderedParent,
  under,
  upFrom,
  closestAcross,
} from "../lib/shadow-tree.js";
import { inUi, inChrome } from "../base/ui-marks.js";
import {
  blockAt,
  inPage,
  layoutBox,
  pageDocument,
  pageRuns,
  pageText,
  readingFrom,
  readingParts,
} from "./passages.js";
import { rangeOf, segmentsBox } from "./passage-geometry.js";
import {
  ADDRESSABLE,
  anchorForPassage,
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
  aimedTop,
  moveScrollerBy,
  pageScroller,
  placeKept,
  scrollToEnd,
} from "../dom/scrolling.js";
import { runtime } from "../state/context.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { recentPlaceInput, focused } from "../dom/focus.js";
import { typesText } from "../dom/focus-targets.js";
import { readAtom } from "../base/state-atom.js";
import {
  focusPlace,
  pointsAt,
  readingAt,
  readingLine,
  scrolledSinceFocus,
} from "./user-place.js";
import { scrollIntoView } from "./landing-scroll.js";
import { scrollersOf } from "./scroll-containers.js";
import { union } from "../lib/rect.js";
import { pointerAt } from "../base/pointer.js";
import { objectIds } from "../base/ids.js";
import type { BlockRun, PageReading, Segment } from "./passages.js";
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
  [READ_BOX]?: WeakRef<Element>;
  [FOCUSED_PLACE]?: {
    node: WeakRef<Element>;
    body: WeakRef<Element>;
    region: string | undefined;
    intent: UserIntent;
    top: number;
  };
  [DRAWN_PLACE]?: { node: WeakRef<Element> } & Cut;
  [REGION_BAND]?: number;
} & ({ quote: string; quoteTop: number } | { quote?: never; quoteTop?: never }) &
  (
    | { element: string; elementTop: number | null }
    | { element?: null; elementTop?: null }
  );
type DrawnRun = { segments: Segment[]; boxes: DOMRect[] };
// Where the landing edge stands in a box: `through` its height, and `below` its top.
type Cut = { through: number; below: number };

// A live focused place belongs to this DOM, not a serialized history record. Its
// symbol keeps that node out of JSON; the passage stands alone when a replacement or a
// later gesture has given focus elsewhere. The node and its reading surface are held
// weakly: a place outlives the revision that removes them until the reader next records
// one.
const FOCUSED_PLACE = Symbol("live focused place");
const focusedPlace = (reading: ReadingPlace | null | undefined) => {
  const place = reading?.[FOCUSED_PLACE];
  const node = place?.node.deref();
  return place &&
    node?.checkVisibility() &&
    !stuckBox(node) &&
    node === focused(readAtom) &&
    under(node, place.body.deref()) &&
    containingReadingRegionFor(node)?.id === place.region &&
    place.intent()
    ? { node, kept: place.top, top: () => shownBox(node).top }
    : null;
};
// The box that read a raw offset, as local to this DOM as a focused place: a reading
// that crosses a reload arrives without it (`rawOffsetFits`).
const READ_BOX = Symbol("box that read the offset");
// A box that draws what the reader sees at the edge without words of the page, and where
// the edge stands in it: live like a focused place, and as local
// to this DOM. A revision that keeps the node keeps the place; one that replaces it
// leaves its section to stand for it.
const DRAWN_PLACE = Symbol("live drawn place");
// Where a region's landing band stood in the window, so the words or the control that the
// box around the region takes over from it keep their place there.
const REGION_BAND = Symbol("band of the region in the window");
const drawnPlace = (reading: ReadingPlace | null | undefined) => {
  const place = reading?.[DRAWN_PLACE];
  const node = place?.node.deref();
  if (!place || !node?.isConnected || !drawsText(node)) return null;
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

// Whether a part of the page's reading (passages.js, `pageRuns`) may show words: rendered
// (`checkVisibility`), or with a rendered child, as an element whose display is
// `contents` has no box and shows through its children. A part the browser skips while it
// is far from the window (`content-visibility: auto`) shows its words as it nears it, so
// it may. A part the page skips, as in a closed tab, is asked nothing more: asking its box
// or its style has the browser style everything it holds.
const showsWords = (part: Element) =>
  part.checkVisibility() || [...part.children].some((child) => child.checkVisibility());
// Whether it may show words in the window now: drawn (`drawn`), or with a drawn child,
// and with a box that reaches the window, or none of its own.
export const mayShow = (part: Element) => {
  if (!drawn(part) && ![...part.children].some(drawn)) return false;
  const { top, right, bottom, left, width, height } = part.getBoundingClientRect();
  return (
    !(width || height) ||
    (bottom > 0 && top < innerHeight && right > 0 && left < innerWidth)
  );
};

// Source blocks include concealed words, since an anchor can reveal them. A reading
// place instead requires words the browser draws (dom/geometry.js, `drawsText`).
// The browser can bound a block's text in one Range read, including positioned
// children outside its own box. A Range cannot cross shadow roots or read skipped
// contents without forcing their layout; those blocks keep the per-segment reading.
const textEnvelope = (
  block: Element,
  segments: Segment[],
  range: Range,
  blocks: Map<Element, DOMRect | null>,
) => {
  if (!segments.every(({ node }) => block.contains(node))) return null;
  if (blocks.has(block)) return blocks.get(block)!;
  const rect = [...block.querySelectorAll("*")].some(skipped)
    ? null
    : (range.selectNodeContents(block), range.getBoundingClientRect());
  blocks.set(block, rect);
  return rect;
};
// Where each run's words stood the last time a reading of the screen laid the page out,
// so a later reading measures only the runs that stood in its band rather than every
// block of the page on each scroll, key and focus. An observer of every block would read
// them all itself on each frame of a scroll, a cost on every wheel step that grows
// with the page.
//
// The page is laid out in frames: boxes whose runs keep their places relative to the box
// as anything scrolls, each laid out in its own coordinates (`originOf`). The box a
// reading reads is one, and so is every box inside it that moves what it holds against
// that box, or may hold it unlaid: one that scrolls, one sticky, one a box outside it
// places (dom/geometry.js, `placedBy`), as the window places a box fixed in it, and one that
// may skip its contents, a disclosure or a box with `content-visibility`, laid out once
// it draws them. A run stands where its own box and its words reach (`envelope`). A frame stands
// in the layout around it as one entry, which a reading descends into where its band
// reaches it: at its own box, or for a sticky box at the block it moves within
// (dom/geometry.js, `stickyHolder`). A box placed from outside moves with nothing the box
// around it holds, and a sticky box whose block is that box moves anywhere in it, so
// every reading of that box descends into them.
//
// A frame's layout stands while the page's words, the parts drawn, the window, and the
// frame's size, scroll axes and skipping are as they were, until a widget says its
// layout changed (`ReadingGeometry`), and while every entry a reading
// finds in its band, and the first past it, stands where the layout has it: a change in
// flow at or above the band's foot moves one of those. A box moved by none of these, such
// as a paragraph a script transforms or one an anchor places, stays where the layout has
// it until a change lays the page out again. Any widget's notice lays out every frame
// again.
type Member = { run: BlockRun; order: number };
type Span = { top: number; bottom: number; left: number; right: number };
type Entry = Span &
  ({ member: Member; byBox: boolean } | { frame: Element; at: Element });
type Layout = { key: string; laid: Entry[]; reach: number[]; held: Element[] };
type Frame = { source: string; members: Member[]; layout: Layout | null };
type ShownRuns = { key: string; runs: BlockRun[] };
type BlockIndex = {
  key: string;
  blocks: Set<Element>;
  holdsBlocks: WeakSet<Element>;
  holding: WeakSet<Element>;
};
type Geometry = {
  frames: WeakMap<Element, Frame>;
  shown: ShownRuns | null;
  index: BlockIndex | null;
};
/** Where the page's blocks stand on screen, as reading places read it: the layout, the
 *  runs shown and their blocks, which hold the page's nodes, so they are kept with the
 *  page's reading (passages.js, `pageText`) and go with it, and a revision that removes
 *  a block leaves none of them holding it. A widget's notice that its layout changed
 *  (`LAYOUT`) forgets them too, so every frame is laid out again. One for each document,
 *  which a scoped Layer of its core services builds (document-root.js). */
export class ReadingGeometry extends Context.Service<
  ReadingGeometry,
  { readonly of: (reading: PageReading) => Geometry }
>()("leaf/ReadingGeometry") {
  static readonly layer = Layer.effect(
    ReadingGeometry,
    Effect.gen(function* () {
      let held: { reading: PageReading; geometry: Geometry } | null = null;
      const laidOut = () => void (held = null);
      window.addEventListener(LAYOUT, laidOut, { capture: true });
      yield* Effect.addFinalizer(() =>
        Effect.sync(() =>
          window.removeEventListener(LAYOUT, laidOut, { capture: true }),
        ),
      );
      return ReadingGeometry.of({
        of: (reading) => {
          if (held?.reading !== reading)
            held = {
              reading,
              geometry: { frames: new WeakMap(), shown: null, index: null },
            };
          return held.geometry;
        },
      });
    }),
  );
}
// The geometry of the page's reading as it stands, for code outside Effect: the one
// lookup of it in the document's context.
const geometry = () => getService(ReadingGeometry).of(pageText());
const idOf = objectIds();
// How a box frames what it holds wherever it is placed (`frameOf` adds a box placed from
// outside): `sticky` in the block it moves within, `flow` where it scrolls what it holds
// or may skip it, as a disclosure or a box with `content-visibility` does (`skipper`);
// null where it frames nothing.
function framing(
  element: Element,
  style: CSSStyleDeclaration,
): "sticky" | "flow" | null {
  if (style.position === "sticky") return "sticky";
  return scrollsBy(style) ||
    style.contentVisibility !== "visible" ||
    isHTML(element, "details")
    ? "flow"
    : null;
}
// Whether a frame skips what it holds now: a disclosure while it is closed, or a box
// skipping its first run.
const skipping = (box: Element, first: Element | null | undefined) =>
  isHTML(box, "details") ? !box.open : Boolean(first && skipper(first) === box);
// Where a frame puts the origin of what it holds, in the window's coordinates: where its
// box stands, less what it has scrolled, as far as one scrolled pixel moves its contents
// in the window (`scrollAxes`).
function originOf(
  box: Element,
  axes: ReturnType<typeof scrollAxes>,
): { x: number; y: number } {
  if (box === pageScroller) return { x: -scrollX, y: -scrollY };
  const { left, top } = box.getBoundingClientRect();
  return {
    x: left - box.scrollLeft * axes.x.x - box.scrollTop * axes.y.x,
    y: top - box.scrollLeft * axes.x.y - box.scrollTop * axes.y.y,
  };
}
// The band a run's words may be drawn in: its block's own box, and the box a Range of
// its words reads, or failing that each word's; and whether that band is the block's own
// box (`byBox`), so a later reading can check the run by that box alone rather than by
// each of its words, which for a long text document's block is every line.
function envelope(
  { block, segments }: BlockRun,
  range: Range,
  blocks: Map<Element, DOMRect | null>,
): (Span & { byBox: boolean }) | null {
  if (!block) return null;
  const own = block.getBoundingClientRect();
  const words =
    textEnvelope(block, segments, range, blocks) ?? wordsBox(segments, range);
  const drawn: Box[] = [];
  for (const rect of [own, words])
    if (rect && (rect.width || rect.height)) drawn.push(rect);
  const reached = union(drawn);
  if (!reached) return null;
  const { top, bottom, left, right } = reached;
  const byBox =
    Math.abs(top - own.top) <= 1 &&
    Math.abs(bottom - own.bottom) <= 1 &&
    Math.abs(left - own.left) <= 1 &&
    Math.abs(right - own.right) <= 1;
  return { top, bottom, left, right, byBox };
}
const wordsBox = (segments: Segment[], range: Range) =>
  union([...drawnSegments(segments, range)].flatMap((one) => one?.[1] ?? []));
// Each segment with the boxes its words are drawn in, or null for one the browser draws
// none of: in a parent that draws no text (dom/geometry.js, `drawsText`), and every later one
// inside the box skipping it, which passes unasked, since asking for a box inside skipped
// content lays it out. `drawn` keeps each parent's answer across the calls sharing it.
function* drawnSegments(
  segments: Segment[],
  range: Range,
  drawn: Map<Element | null, boolean> = new Map(),
): Generator<[Segment, DOMRect[]] | null> {
  // Whether a null already stands for the segments since the last drawn one, so a long
  // run of skipped lines yields once.
  let broken = false;
  for (let at = 0; at < segments.length; at++) {
    const segment = segments[at] as Segment;
    const { node, start, end } = segment;
    let rects = null;
    const parent = renderedParent(node);
    if (!drawn.has(parent)) drawn.set(parent, drawsText(parent));
    if (drawn.get(parent)) {
      range.setStart(node, start);
      range.setEnd(node, end);
      rects = [...range.getClientRects()].filter((rect) => rect.width && rect.height);
    } else {
      const hidden = parent && skipper(parent);
      if (hidden) at = lastHeld(segments, at, hidden);
    }
    if (rects?.length) {
      broken = false;
      yield [segment, rects];
    } else if (!broken) {
      broken = true;
      yield null;
    }
  }
}
// The last of `segments` from `at` on that `box` holds. A walk meets what a box holds
// together, so they are found by doubling a step past `at` and then halving it, and a
// long text document's skipped lines cost a few questions a run of them rather than one
// a line. A segment `box` draws without
// holding it, as a slot draws what is assigned to it, can stand among those it holds.
// The search may stop at it, and `drawnSegments` asks it its own question, or step over
// it, which gives it the same answer: whatever a skipped box draws is undrawn too.
function lastHeld(segments: readonly Segment[], at: number, box: Element) {
  const holds = (i: number) => box.contains((segments[i] as Segment).node);
  let low = at;
  let step = 1;
  for (; low + step < segments.length && holds(low + step); step *= 2) low += step;
  let high = Math.min(low + step, segments.length);
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (holds(middle)) low = middle;
    else high = middle;
  }
  return low;
}
// The page's runs the user may see, in reading order, with what names that reading of
// the page: its words and the parts shown, read again only when either changes. A reading
// place reads them to find which passage the user returns to and where a walk starts;
// its landmark is the top of a block's first line (a range), not its border box, and a
// restore measures the matched text the same way, so the line box's leading cancels out.
// The blocks are the page reading's (passages.js, `pageRuns`) rather than a query of the
// light DOM: a declared shadow root renders authored words at its host's place in reading
// order, and those words are pointable and resolvable through the same reading, so
// version continuity must be able to choose the same blocks as landmarks. A part of the
// reading that can't show any (`showsWords`), as in a closed tab, is left out. Whether a
// part reaches the window is left to the layout, so a part scrolling into view reads no
// run again.
function shownRuns(): ShownRuns {
  const parts = readingParts().filter(showsWords);
  const key = parts.map(idOf).join(" ");
  const kept = geometry();
  if (kept.shown?.key !== key) {
    const showing = new Set(parts);
    kept.shown = { key, runs: pageRuns((part) => showing.has(part)) };
  }
  return kept.shown;
}
// The blocks of those runs, every element holding one (`holdsBlocks`), and every element
// holding one or a part of the page's reading (`holding`), read once for each reading of
// the page and parts shown, so a question about one node asks no list of the page.
function blockIndex(): BlockIndex {
  const { runs, key } = shownRuns();
  const kept = geometry();
  if (kept.index?.key === key) return kept.index;
  const blocks = new Set<Element>();
  const holdsBlocks = new WeakSet<Element>();
  const holding = new WeakSet<Element>();
  const hold = (element: Element, ...sets: WeakSet<Element>[]) => {
    for (let at = element as Node | null; at; at = composedParentNode(at)) {
      if (!isElement(at)) continue;
      const held = at;
      if (sets.every((set) => set.has(held))) return;
      for (const set of sets) set.add(held);
    }
  };
  for (const { block } of runs)
    if (block && !blocks.has(block)) {
      blocks.add(block);
      hold(block, holdsBlocks, holding);
    }
  for (const part of readingParts()) hold(part, holding);
  return (kept.index = { key, blocks, holdsBlocks, holding });
}
// The runs whose words stood in `band` where the page was last laid out for `box`, in
// reading order, laying out again each frame that no longer stands. A box scrolling in
// the page shows only what stands across its band; the page's reading takes in what
// stands beside the window too, as `blocksOnScreen` asks only how far down it is.
function runsIn(
  box: Element,
  band: Pick<Box, "top" | "bottom"> & Partial<Pick<Box, "left" | "right">>,
  range: Range,
) {
  const { key, runs } = shownRuns();
  let frame = geometry().frames.get(box);
  if (frame?.source !== key) {
    const members: Member[] = [];
    runs.forEach((run, order) => {
      if (run.block && under(run.block, box)) members.push({ run, order });
    });
    geometry().frames.set(box, (frame = { source: key, members, layout: null }));
  }
  const found: Member[] = [];
  const page = [key, innerWidth, innerHeight].join(" ");
  const across = {
    top: band.top,
    bottom: band.bottom,
    left: box === pageScroller ? -Infinity : (band.left ?? -Infinity),
    right: box === pageScroller ? Infinity : (band.right ?? Infinity),
  };
  readFrame(box, frame, page, across, range, found);
  return found.sort((a, b) => a.order - b.order).map(({ run }) => run);
}
function readFrame(
  box: Element,
  frame: Frame,
  page: string,
  band: Span,
  range: Range,
  found: Member[],
) {
  const axes = scrollAxes(box);
  const first = frame.members[0]?.run.block;
  const key = [
    page,
    box.clientWidth,
    box.scrollWidth,
    box.scrollHeight,
    axes.x.x,
    axes.x.y,
    axes.y.x,
    axes.y.y,
    skipping(box, first),
  ].join(" ");
  for (let fresh = frame.layout?.key !== key; ; fresh = true) {
    const origin = originOf(box, axes);
    if (fresh || !frame.layout) frame.layout = layOut(box, frame, key, origin, range);
    const { laid, reach, held } = frame.layout;
    const top = band.top - origin.y;
    const bottom = band.bottom - origin.y;
    const left = band.left - origin.x;
    const right = band.right - origin.x;
    let low = 0;
    let high = laid.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((reach[middle] ?? -Infinity) > top) high = middle;
      else low = middle + 1;
    }
    const inBand: Entry[] = [];
    let at = low;
    for (let one = laid[at]; one && one.top < bottom; one = laid[++at])
      if (one.bottom > top && one.right > left && one.left < right) inBand.push(one);
    const past = laid[at];
    const blockEnvelopes = new Map<Element, DOMRect | null>();
    const stands = (one: Entry) => {
      if ("frame" in one) return standsAt(one, one.at.getBoundingClientRect());
      const { block } = one.member.run;
      if (block === box) return true;
      if (!block || skipped(block)) return false;
      return one.byBox
        ? standsAt(one, block.getBoundingClientRect())
        : standsAt(one, envelope(one.member.run, range, blockEnvelopes));
    };
    const standsAt = (
      one: Entry,
      now: Pick<Box, "top" | "bottom" | "left" | "right"> | null,
    ) => {
      return (
        now !== null &&
        Math.abs(now.top - origin.y - one.top) <= 1 &&
        Math.abs(now.bottom - origin.y - one.bottom) <= 1 &&
        Math.abs(now.left - origin.x - one.left) <= 1 &&
        Math.abs(now.right - origin.x - one.right) <= 1
      );
    };
    if (!fresh && !(inBand.every(stands) && (!past || stands(past)))) continue;
    for (const one of inBand) {
      if ("member" in one) found.push(one.member);
      else readInner(one.frame, page, band, range, found);
    }
    for (const inner of held) readInner(inner, page, band, range, found);
    return;
  }
}
// A frame inside the box a reading reads that scrolls what it holds shows only what
// stands in its own box, so its band is cut to that box, which a scroll of the box around
// it carries with what it holds. The box a reading reads scrolls what it holds against its
// own box, so its band is the reading's.
function readInner(
  box: Element,
  page: string,
  band: Span,
  range: Range,
  found: Member[],
) {
  const frame = geometry().frames.get(box);
  if (!frame) return;
  if (scrollsBy(getComputedStyle(box))) {
    const { top, bottom, left, right } = box.getBoundingClientRect();
    band = {
      top: Math.max(band.top, top),
      bottom: Math.min(band.bottom, bottom),
      left: Math.max(band.left, left),
      right: Math.min(band.right, right),
    };
    if (band.bottom <= band.top || band.right <= band.left) return;
  }
  readFrame(box, frame, page, band, range, found);
}
// Lays out the runs a frame holds, each run outside the frames inside it as an entry of
// its own, and each such frame as one entry, or among those every reading descends into,
// with the runs it holds left for it to lay out where a reading reaches it.
function layOut(
  box: Element,
  frame: Frame,
  key: string,
  origin: { x: number; y: number },
  range: Range,
): Layout {
  const kinds = new Map<Element, ReturnType<typeof framing>>();
  const holders = new Map<Element, Element>();
  const placed = new Set<Element>();
  // The frame `node` stands in inside `box`: the outermost box between them, climbing by
  // what places each (`placedBy`), that frames what it holds or that a box outside `box`
  // places; `box` itself where none does.
  const frameOf = (node: Element): Element => {
    if (node === box) return box;
    let holder = holders.get(node);
    if (holder === undefined) {
      const style = getComputedStyle(node);
      const kind = framing(node, style);
      kinds.set(node, kind);
      const placer = placedBy(node, style);
      const carrier = placer === undefined ? renderedParent(node) : placer;
      const outer =
        carrier && (placer === undefined || carrier === box || under(carrier, box))
          ? frameOf(carrier)
          : null;
      if (!outer) placed.add(node);
      holder = !outer || (outer === box && kind) ? node : outer;
      holders.set(node, holder);
    }
    return holder;
  };
  const span = ({
    top,
    bottom,
    left,
    right,
  }: {
    top: number;
    bottom: number;
    left: number;
    right: number;
  }): Span => ({
    top: top - origin.y,
    bottom: bottom - origin.y,
    left: left - origin.x,
    right: right - origin.x,
  });
  const laid: Entry[] = [];
  const inner = new Map<Element, Member[]>();
  const blockEnvelopes = new Map<Element, DOMRect | null>();
  for (const member of frame.members) {
    const { block } = member.run;
    if (!block || inChrome(block)) continue;
    // A block the browser skips stands in the frame of the box skipping it, which is
    // drawn: asking the block's own style has the browser style what it skips.
    const skip = skipper(block);
    const holder = frameOf(skip ?? block);
    if (holder !== box) {
      const members = inner.get(holder);
      if (members) members.push(member);
      else inner.set(holder, [member]);
      continue;
    }
    if (skip) continue;
    // The frame's own block, such as a `pre` scrolling its lines, shows its words only
    // where the frame shows, so it stands in every band and is measured as it is read.
    if (block === box) {
      const all = {
        top: -Infinity,
        bottom: Infinity,
        left: -Infinity,
        right: Infinity,
      };
      laid.push({ member, ...all, byBox: false });
      continue;
    }
    const at = envelope(member.run, range, blockEnvelopes);
    if (at) laid.push({ member, ...span(at), byBox: at.byBox });
  }
  const held: Element[] = [];
  for (const [holder, members] of inner) {
    geometry().frames.set(holder, { source: frame.source, members, layout: null });
    const at = placed.has(holder)
      ? box
      : kinds.get(holder) === "sticky"
        ? stickyHolder(holder, box)
        : holder;
    if (at === box) held.push(holder);
    else if (at && !skipped(at)) {
      const rect = at.getBoundingClientRect();
      if (rect.bottom > rect.top) laid.push({ frame: holder, at, ...span(rect) });
    }
  }
  laid.sort((a, b) => a.top - b.top);
  const reach: number[] = [];
  for (const { bottom } of laid)
    reach.push(Math.max(reach.at(-1) ?? -Infinity, bottom));
  return { key, laid, reach, held };
}
// Each block's drawn words, with the union of their boxes, of the blocks under `inside`
// where one is given, from the runs `box` showed in `band` (`runsIn`).
function* renderedBlocks(
  box: Element,
  inside: Element | null,
  band: Pick<Box, "top" | "bottom"> & Partial<Pick<Box, "left" | "right">>,
): Generator<[Element, DOMRect, DrawnRun[]]> {
  // A datum can split its parent's words. Keep the parent's later continuation after
  // that datum, rather than collecting both sides under the parent's first occurrence.
  const drawn = new Map();
  const range = document.createRange();
  for (const blockRun of runsIn(box, band, range)) {
    const { block, segments } = blockRun;
    if (!block || (inside && !under(block, inside))) continue;
    // Skipped content stays unmeasured: asking for a box inside it lays it out.
    if (inChrome(block) || skipped(block)) continue;
    const boxes: DOMRect[] = [];
    const runs: DrawnRun[] = [];
    let run: DrawnRun | null = null;
    for (const one of drawnSegments(segments, range, drawn)) {
      if (!one) {
        run = null;
        continue;
      }
      const [segment, rects] = one;
      if (!run) runs.push((run = { segments: [], boxes: [] }));
      run.segments.push(segment);
      run.boxes.push(...rects);
      boxes.push(...rects);
    }
    const rect = union(boxes);
    if (rect)
      yield [block, new DOMRect(rect.left, rect.top, rect.width, rect.height), runs];
  }
}

// The page block a node stands in, among those the user may see.
function passageBlock(node: Node, blocks: ReadonlySet<Element>) {
  for (
    let at = node instanceof Element ? node : node.parentElement;
    at;
    at = upFrom(at)
  )
    if (blocks.has(at)) return at;
  return null;
}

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

// With `inside`, only the blocks under it are read. With `band`, only blocks whose words
// reach that band are measured.
export function* blocksOnScreen(
  region: ReadingRegion | null = null,
  inside: Element | null = null,
  band: Pick<Box, "top" | "bottom"> | null = null,
): Generator<[Element, DOMRect, Segment[][]]> {
  const bounds = readingBounds(region);
  if (!bounds) return;
  const box = region ? effectiveScroller(region) : pageScroller;
  for (const [block, rect, runs] of renderedBlocks(box, inside, band ?? bounds)) {
    if (region ? !under(block, region.body) : effectiveScroller(block) !== pageScroller)
      continue;
    const clips = new Map();
    const onScreen = runs.filter(({ boxes }) =>
      boxes.some((box) => {
        const seen = clippedContents(box, block, clips);
        return seen && seen.bottom > bounds.top && seen.top < bounds.bottom;
      }),
    );
    if (onScreen.length) yield [block, rect, onScreen.map(({ segments }) => segments)];
  }
}
// The block the reader reads in a reading region, or with none given in the page outside
// the regions that bound themselves, of those `within` an element where one is given:
// the first on screen across their column (`readerColumn`), the column a captured place
// takes its line from, else the first on screen. So where blocks stand side by side, a
// walk, a let-go and alignment start where the reader's pointer or focus is rather than
// at the top of the first column. A stuck
// box, such as a site header fixed over the page, rides along with every scroll, so
// it is never the block the reader is on (dom/geometry.js, `stuckBox`). Where every block
// on screen reads as stuck, as in an app shell fixed over the window that scrolls its
// own content, the first stands.
export function readingBlock(
  region: ReadingRegion | null = null,
  within: Element | undefined = region?.body,
) {
  const bounds = readingBounds(region);
  const body = region?.body ?? pageDocument();
  const column = bounds ? readerColumn(bounds, body) : null;
  let first: Element | null = null;
  let unstuck: Element | null = null;
  for (const [block, rect] of blocksOnScreen(region, within ?? null)) {
    first ??= block;
    if (stuckBox(block, region?.body ?? null)) continue;
    if (column === null || spans(block, rect, column)) return block;
    unstuck ??= block;
  }
  return unstuck ?? first;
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
  if (node && !under(layoutBox(), node)) return node;
  const last = lastDrawn(pageDocument());
  if (last && last.getBoundingClientRect().bottom <= readingLine()) return last;
  return node && node !== document.body ? node : null;
};
// The last block the page draws: the deepest of its last children that draw a box, past
// Leaf's chrome and what the page doesn't show, as a tab not chosen.
function lastDrawn(body: Element) {
  let last: Element | null = null;
  for (let at = body.lastElementChild; at;) {
    if (!inChrome(at) && at.checkVisibility() && at.getBoundingClientRect().height) {
      last = at;
      at = at.lastElementChild;
    } else at = at.previousElementSibling;
  }
  return last;
}
export const pageReadingBlock = () => pageReading({ bodies: false });

// Whether the reader sees a node where they read `block` (`readingBlock`): in its
// reading region, on screen, and passing each test
// `readingBlock` chose the block by, so outside a stuck box unless the block stands in
// one, as it does where every block on screen rides a fixed shell, and across the
// reader's column wherever the block stands across it. A walk asks it of its stops,
// which need hold no words (records/current-target.js, `stepFrom`). The block's own readings
// are taken once, for every node asked. The block is on screen, so a node a window's
// height or more above or below it is off screen. Skip measuring what
// clips it, since a walk asks this of every stop the page holds.
export function seenWhereRead(block: Element): (node: Element) => boolean {
  const region = readingRegionFor(block) ?? null;
  const box = region?.body ?? null;
  const stuck = Boolean(stuckBox(block, box));
  const bounds = readingBounds(region);
  const body = box ?? pageDocument();
  const reader = bounds ? readerColumn(bounds, body) : null;
  const read = shownBox(block);
  const column = reader !== null && spans(block, read, reader) ? reader : null;
  const afar = (shown: DOMRect) =>
    (shown.width > 0 || shown.height > 0) &&
    (shown.bottom <= read.top - innerHeight || shown.top >= read.bottom + innerHeight);
  return (node) => {
    if (readingRegionFor(node)?.id !== region?.id) return false;
    const shown = shownBox(node);
    return (
      !afar(shown) &&
      Boolean(seenRect(node, new Map())) &&
      (stuck || !stuckBox(node, box)) &&
      (column === null || spans(node, shown, column))
    );
  };
}

// The sections whose words or pictures the user sees, by id in page order: the
// addressable element around each text block and each drawing on screen, on the page
// and in every reading region it shows. A comment on the page as a whole records them
// (events.md, `viewing`), so on a page that shows one section at a time, "this one"
// still says which, even of a slide that is only a chart. An id a script or a shadow
// tree repeats is listed once, since the record refuses a repeated id.
export function sectionsInView() {
  const sections = new Set<Element>();
  const add = (node: Element) => {
    const section = closestAcross(node, ADDRESSABLE);
    if (section) sections.add(section);
  };
  for (const region of [null, ...unconcealedReadingRegions()]) {
    for (const [block] of blocksOnScreen(region)) add(block);
    const bounds = readingBounds(region);
    const body = region?.body ?? pageDocument();
    if (!bounds) continue;
    const clips = new Map();
    for (const drawing of body.querySelectorAll(DRAWING)) {
      if (!region && (!inPage(drawing) || effectiveScroller(drawing) !== pageScroller))
        continue;
      const seen = drawing.checkVisibility() && seenRect(drawing, clips);
      if (seen && seen.bottom > bounds.top && seen.top < bounds.bottom) add(drawing);
    }
  }
  return [
    ...new Set(
      [...sections].sort(renderedOrder).map((section) => builtIn(section, "id")),
    ),
  ];
}

// Stay beside the control the user let go of while it is visible. Otherwise
// resume where they read, so Tab after `g g` carries on from the top.
export function landingPlace(from: Element | null = null) {
  if (from && from !== document.body && !inChrome(from)) {
    const own = blockIndex().holdsBlocks.has(from) ? from : blockAt(from);
    const region = readingRegionFor(from) ?? null;
    const shown = own && blocksOnScreen(region, own).next().value?.[0];
    if (shown) return shown;
    // A widget holding no text block, such as an ask's options, is its own landing.
    if (!own && seenAtRest(from)) return from;
  }
  return pageReading({ bodies: true });
}

// Where across the box the reader works: their pointer, where it last named their place
// over what they see of the box, else the focus they stand on in it, else null, which
// leaves every column to count.
function readerColumn(bounds: Box, body: Element) {
  if (recentPlaceInput() === "pointer") {
    const { x, y } = pointerAt();
    return x >= bounds.left &&
      x <= bounds.right &&
      y >= bounds.top &&
      y <= bounds.bottom
      ? x
      : null;
  }
  const at = focusPlace();
  if (!at || !under(at, body)) return null;
  const rect = shownBox(at);
  return (rect.left + rect.right) / 2;
}
// Whether a block stands across `column`: its own box where it draws one, else the box
// its words make.
const spans = (block: Element, rect: Box, column: number) => {
  const own = block.getBoundingClientRect();
  const across = own.width ? own : rect;
  return column >= across.left && column <= across.right;
};

// The run's segments from the first character of its first line whose middle stands at
// or below `edge`; null where the whole run stands above the edge. A run's lines follow
// one another down the page, so that character is found by halving.
function lineAt(run: Segment[], edge: number, range: Range) {
  const boxes = (node: Text, start: number, end: number) => {
    range.setStart(node, start);
    range.setEnd(node, end);
    return [...range.getClientRects()].filter((rect) => rect.width && rect.height);
  };
  const reaches = (rect: DOMRect | undefined) =>
    rect !== undefined && (rect.top + rect.bottom) / 2 >= edge;
  for (const [at, segment] of run.entries()) {
    const { node, start, end } = segment;
    if (!reaches(boxes(node, start, end).at(-1))) continue;
    let low = start;
    let high = end - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (reaches(boxes(node, middle, end)[0])) high = middle;
      else low = middle + 1;
    }
    // Half a surrogate pair is no character of its own.
    const unit = node.data.charCodeAt(low);
    if (unit >= 0xdc00 && unit <= 0xdfff && low > start) low -= 1;
    return [{ ...segment, start: low }, ...run.slice(at + 1)];
  }
  return null;
}
// A line's words as a comment's capture quotes a passage: at most LANDMARK_CAP
// characters from its first, with the context that names this occurrence among the
// page's words, and the range they span. Null where no context can.
function lineAnchor(segments: Segment[]) {
  const { text, units } = readingFrom(segments);
  if (!text) return null;
  const from = units[0]?.start;
  const to = units[Math.min(units.length, LANDMARK_CAP) - 1]?.end;
  if (!from || !to) return null;
  const quoted: Segment[] = [];
  for (const segment of segments) {
    if (!quoted.length && segment.node !== from.node) continue;
    const start = quoted.length ? segment.start : from.offset;
    const end = segment.node === to.node ? to.offset : segment.end;
    if (end > start) quoted.push({ ...segment, start, end });
    if (segment.node === to.node) break;
  }
  const range = rangeOf(quoted);
  const anchor = anchorForPassage(quoted, range.commonAncestorContainer);
  return anchor?.quote && !anchor.detached
    ? { anchor: { ...anchor, quote: anchor.quote }, range, segments: quoted }
    : null;
}
// Whether an anchor names its words by themselves: a datum's identity names its own,
// and a quote the page holds once where the anchor looks for it needs no context.
const namesOneCopy = (anchor: NonNullable<ReturnType<typeof lineAnchor>>["anchor"]) =>
  Boolean(anchor.datum || anchor.part || (anchor.quote && !quoteRepeats(anchor)));
// Each line of the runs whose middle stands at or below `edge` and whose top stands
// above `foot`, down the page, as `lineAnchor` quotes it, with its first box's foot.
// The next line's middle stands below that foot.
function* linesDown(runs: Segment[][], edge: number, foot: number, range: Range) {
  for (const run of runs) {
    for (let from = edge; ;) {
      const segments = lineAt(run, from, range);
      const landmark = segments && lineAnchor(segments);
      if (!landmark) break;
      const first = [...landmark.range.getClientRects()].find(
        (r) => r.width && r.height,
      );
      if (!first || first.top >= foot) return;
      yield { landmark, bottom: first.bottom };
      if (first.bottom <= from) break;
      from = first.bottom;
    }
  }
}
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
// What the landing edge cuts at `x` when no words stand there, and where the edge
// stands in it: how far through a drawing's height, or how far below the top of a box
// scrolling on its own, whose words say nothing about the page's place. Null where the edge stands in words, between blocks,
// in a box that draws nothing, or in another scroller's region. The browser's hit test
// names it: the page's topmost element under that point, past anything Leaf draws over
// the page. A drawing is widened to the largest box around it that holds no text
// block, so a chart is its host rather than a mark it drew, and a picture whose caption
// is a block of its own is the picture. A part of the page's reading holds words wherever
// it stands, shown or not, so a box holding one holds text.
function drawnAt(body: Element, box: Element, x: number, edge: number) {
  const { blocks, holding } = blockIndex();
  const holdsText = (element: Element) => holding.has(element);
  for (const hit of document.elementsFromPoint(x, edge + 1)) {
    if (inChrome(hit) || inUi(hit)) continue;
    if (hit === body || !under(hit, body) || effectiveScroller(hit) !== box)
      return null;
    const alone = scrollsAlone(hit, box);
    let found = alone ?? hit;
    if (!alone) {
      if (passageBlock(hit, blocks) || holdsText(hit)) return null;
      let drawing = draws(hit);
      for (
        let up = upFrom(found);
        up && up !== body && !holdsText(up);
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
  return null;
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
    revision: runtime.currentRevision,
    [READ_BOX]: new WeakRef(box),
  };
  if (region) view[REGION_BAND] = band.top;
  if (box.scrollTop === 0) view.start = true;
  // Focus names a place in what it stands over only where it rides with it.
  const at = focusPlace();
  const currentLocation = at && !stuckBox(at) ? at : null;
  const body = region?.body ?? pageDocument();
  const currentLocationBody = readingRegionFor(currentLocation)?.body ?? body;
  const focusedRecord =
    currentLocation &&
    (recentPlaceInput() === "focus" ||
      (typesText(currentLocation) && !scrolledSinceFocus(box)) ||
      pointsAt(currentLocation)) &&
    [...scrollersOf(currentLocation)].includes(box) &&
    under(currentLocation, body) &&
    !under(currentLocationBody, currentLocation)
      ? {
          node: new WeakRef(currentLocation),
          body: new WeakRef(body),
          region: containingReadingRegionFor(currentLocation)?.id,
          intent: retainUserIntent({ source: currentLocation }),
          top: shownBox(currentLocation).top - boxTop,
        }
      : null;
  if (region && followingItsEnd(box))
    return {
      ...view,
      ...(focusedRecord && { [FOCUSED_PLACE]: focusedRecord }),
      end: true,
    };
  const bounds = readingBounds(region);
  const column = bounds && readerColumn(bounds, body);
  // The block whose words name the place, or the drawing the edge cuts.
  let named = null;
  // The first line at or below the edge, read down the blocks on screen in document
  // order. Where blocks stand side by side at that line, as columns do, the one across
  // the reader's column is theirs; a block lower down that alone reaches their column
  // is not. A stuck box rides along with every scroll, so its words say nothing about
  // where in the box the reader is (dom/geometry.js, `stuckBox`).
  const range = document.createRange();
  const lineOf = (block: Element, rect: DOMRect, runs: Segment[][]) => {
    if (closestAcross(block, NAVIGATION)) return null;
    for (const run of runs) {
      const segments = lineAt(run, boxTop, range);
      if (!segments) continue;
      const landmark = lineAnchor(segments);
      if (!landmark) return null;
      const box = [...landmark.range.getClientRects()].find((r) => r.width && r.height);
      return { block, rect, landmark, bottom: box?.bottom ?? -Infinity };
    }
    return null;
  };
  let sectioned: { block: Element; section: Element } | null = null;
  let line: ReturnType<typeof lineOf> = null;
  for (const [block, rect, runs] of blocksOnScreen(region)) {
    if (stuckBox(block, box) || scrollsAlone(block, box)) continue;
    const section = closestAcross(block, ADDRESSABLE);
    sectioned ??= section && { block, section };
    line = lineOf(block, rect, runs);
    if (line) break;
  }
  if (line && column !== null && !spans(line.block, line.rect, column)) {
    const row = { top: boxTop, bottom: line.bottom };
    for (const [block, rect, runs] of blocksOnScreen(region, null, row)) {
      if (
        block === line.block ||
        stuckBox(block, box) ||
        scrollsAlone(block, box) ||
        !spans(block, rect, column)
      )
        continue;
      const beside = lineOf(block, rect, runs);
      if (beside && beside.landmark.range.getBoundingClientRect().top < line.bottom) {
        line = beside;
        break;
      }
    }
  }
  // Words the page holds more than once name the line only by the words around them,
  // which a revision may change; words it holds once name it whatever changes beside
  // them. So the place stands on the first line from that one down, in the same column,
  // whose words name one copy, and on that one, with its context, only where no line on
  // screen does. The line's block stays the one at the edge, which the reader reads
  // through, so focus on a section holding it still names the passage.
  if (line && bounds && !namesOneCopy(line.landmark.anchor)) {
    const { block: from } = line;
    let reached = false;
    found: for (const [block, rect, runs] of blocksOnScreen(region)) {
      reached ||= block === from;
      if (
        !reached ||
        stuckBox(block, box) ||
        scrollsAlone(block, box) ||
        closestAcross(block, NAVIGATION) ||
        (column !== null && !spans(block, rect, column))
      )
        continue;
      for (const once of linesDown(runs, boxTop, bounds.bottom, range))
        if (namesOneCopy(once.landmark.anchor)) {
          line = { ...line, ...once };
          break found;
        }
    }
  }
  // The section the first block stands in, kept only until a line supplies its own: a
  // page with nothing quotable on screen still has somewhere to land.
  if (sectioned) {
    const { block, section } = sectioned;
    named = block;
    view = {
      ...view,
      element: builtIn(section, "id"),
      elementTop: shownBox(section).top - boxTop,
    };
  }
  if (line) {
    const { block, landmark } = line;
    named = block;
    // The complete canonical anchor keeps a projected passage's identity as well as
    // its words. Its element replaces the fallback section's even when null, so
    // restoration cannot search in an earlier block's unrelated section.
    const section = elementOf(landmark.anchor);
    view = {
      ...view,
      ...landmark.anchor,
      // Measured as `restorePlace` measures the words it finds, so an inline box's padding
      // around them can't move a place taken back unchanged.
      quoteTop: segmentsBox(landmark.segments).top - boxTop,
      ...(landmark.anchor.element
        ? {
            element: landmark.anchor.element,
            elementTop: section && shownBox(section).top - boxTop,
          }
        : { element: null, elementTop: null }),
    };
  }
  // What the edge cuts in the reader's column, or in the middle of what the box shows,
  // is what they see there, ahead of the line below it, which stands for it where the
  // node is gone.
  if (bounds) {
    // A pointer resting in the margin beside the box's contents names no column there.
    const across = shownBox(body);
    const left = Math.max(across.left, bounds.left);
    const right = Math.min(across.right, bounds.right);
    const x =
      column !== null && column >= left && column <= right
        ? column
        : (left + right) / 2;
    const drawn =
      drawnAt(body, box, x, boxTop) ??
      paneAbove(box, x, boxTop, line ? line.rect.top : Infinity);
    if (drawn) {
      named = drawn.box;
      const { box: node, ...cut } = drawn;
      view[DRAWN_PLACE] = { node: new WeakRef(node), ...cut };
    }
  }
  // Focus on a box holding the passage marks no place of its own.
  if (focusedRecord && !(named && under(named, currentLocation)))
    view[FOCUSED_PLACE] = focusedRecord;
  return view;
}

// The quote's words where the page draws every one of them, else none.
const drawnQuote = (view: ReadingPlace) => {
  const segments = targetSegments(
    view.quote ? resolveAnchor({ ...view, quote: view.quote }) : null,
  );
  return segments.every(({ node }) => drawsText(renderedParent(node))) ? segments : [];
};
// What a place stands on now, found as `restorePlace` finds it: the control the user is
// on, the drawing the edge cut, the passage's drawn words, or the drawn section. `node`
// names it and `top` reads where the point it keeps stands. Null where the place has no
// landmark the page draws, so only its own scroller's offset can take it.
function landmarkOf(view: ReadingPlace) {
  const live = focusedPlace(view);
  if (live) return live;
  const drawn = drawnPlace(view);
  if (drawn) return drawn;
  const segments = drawnQuote(view);
  const [first] = segments;
  if (first)
    return {
      node: first.node,
      top: () => segmentsBox(segments).top,
    };
  const section =
    view.element && targetElement(resolveAnchor({ element: view.element }));
  return section && drawsText(section)
    ? { node: section, top: () => shownBox(section).top }
    : null;
}
// Whether the page has yet to draw the passage a place names, which only its section
// stands for meanwhile.
export const passageUndrawn = (view: ReadingPlace) =>
  Boolean(view.quote) &&
  !focusedPlace(view) &&
  !drawnPlace(view) &&
  !drawnQuote(view).length;
export const placeNode = (view: ReadingPlace) => landmarkOf(view)?.node ?? null;
// How far below its box's landing edge a place's landmark stands now, or null.
export function placeOffset(view: ReadingPlace, region: ReadingRegion | null = null) {
  const landmark = landmarkOf(view);
  const box = region ? effectiveScroller(region) : pageScroller;
  const band = landingBand(box);
  return landmark && band ? landmark.top() - band.top : null;
}

export const hasLandmark = (reading: ReadingPlace | null | undefined) =>
  Boolean(
    focusedPlace(reading) ||
    drawnPlace(reading) ||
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
  (reading.revision === runtime.currentRevision ||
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
  const control = live && under(live.node, body) ? live : null;
  const band = landingBand(box);
  const stood = ({ top, bottom }: { top: number; bottom: number }, kept: number) => {
    const from = sameScroller(view, box) ? top : (view[REGION_BAND] ?? top);
    return (from + kept < bottom ? from : top) + kept;
  };
  const reveal = () => {
    if (control && focusPlace() !== control.node)
      scrollIntoView(control.node, { block: "nearest", kept: true });
  };
  if (control) {
    if (!band) return;
    // A box of its own that rewrapped may have carried the control out of what it shows,
    // and bringing it back moves it, so that comes before its place in `box`. Then a
    // window or pane shorter than the one the place was read in may not reach that place.
    reveal();
    moveScrollerBy(box, control.top() - stood(band, control.kept));
    reveal();
  } else if (view.end) {
    scrollToEnd(box);
  } else if (view.start && sameScroller(view, box)) {
    setScroll(box, { top: 0 });
  } else {
    if (!band) return;
    const boxTop = band.top;
    // Restoration keeps the reader's disclosures and chosen views: a landmark
    // the user has since concealed supplies no geometry, and nothing reopens
    // it. Explicit navigation reveals a destination before restoring a place.
    const drawn = drawnPlace(view);
    const segments = drawn && under(drawn.node, body) ? [] : drawnQuote(view);
    if (drawn && under(drawn.node, body)) {
      moveScrollerBy(box, drawn.top() - boxTop);
    } else if (segments.length && view.quote) {
      moveScrollerBy(box, segmentsBox(segments).top - stood(band, view.quoteTop));
    } else {
      const found = view.element
        ? targetElement(resolveAnchor({ element: view.element }))
        : null;
      const section = found && drawsText(found) ? found : null;
      if (section && view.element) {
        // A section containing the scroller cannot align its contents by its
        // outer rectangle. Keep the old offset only where it still fits.
        if (under(box, section))
          setScroll(box, {
            top: rawOffsetFits(view, box) ? view.y : 0,
          });
        else
          moveScrollerBy(box, shownBox(section).top - boxTop - Number(view.elementTop));
      } else if (rawOffsetFits(view, box)) setScroll(box, { top: view.y });
    }
  }
  placeKept(box, ...(control ? scrollersOf(control.node) : []));
}
