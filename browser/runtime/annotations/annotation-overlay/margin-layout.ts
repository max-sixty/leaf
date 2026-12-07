/* One geometry owner for the rows that stand in the margin or over the page.

   Every margin row lives in the chrome's margin layer, in document coordinates, so
   nothing Leaf draws is inserted into the page's content and nothing it
   draws moves that content. A row stands in one of two postures (`margin-placement.js`):
   in the rail, the strip beside `main` where the room there holds one, or as a pin over the
   page by its target, on the first seat touching it that covers no words, controls or
   media, and where none does, over the target itself (`pin-seating.js`, `pinSeating`).
   Hiding annotations reveals what a pin covers. User-held controls retain their seat.
   The stylesheet places each row from what this pass writes on it
   (annotation-theme.css, at .lf-margin-cluster): its posture as `data-lf-place`, and
   its seat, including the push rail packing gives it, as the row's own `margin-left`
   and `margin-top`. A custom property for the seat would be inherited, and every move
   would restyle the row's whole subtree. Layout reads the full length. The style
   attribute prints it to six significant digits, so from 10,000px down a page a
   sub-pixel move can leave the attribute's text as it was, which the suite's write
   watch (tests/write_watch.js), judging a write by its text, reads as a write that
   changed nothing.
   Rows take their final places once, in one shared held-and-arrival order. Each posture's
   solver avoids the final rectangles and held labels already placed. A pin's chosen
   seat is its final place: no second packing pass can translate it into words or
   controls. Every pass seats every row, each against only the footprints level with
   its seats (`Footprints`, margin-placement.js). A change to the rows alone reads only
   the rows it changes. A change that may move the page reads nearby rows again and
   carries distant document rows with their subjects. Focus in a carried row refreshes
   its seat synchronously. Native Tab scrolls toward the old seat, then the focus
   reader corrects it in the same task before it paints. A scroll into a stale band
   refreshes it when Leaf hears the scroll. A browser scroll off the main thread,
   such as End, Home or a scrollbar drag, can cross the band and paint before that
   pass. So can a native focus scroll during an animation-frame callback.
   Scrolling moves a row with its target in the frame that scrolls it, whether the
   document scrolls or a pane does.
   Mutation checkpoints and resize deliveries run the pass before native paint;
   deferring that pass to the next frame would show a row at its stale seat after its
   target changed.

   Rows follow scrolled content through CSS-anchor carriers, lanes and cut frames
   (`margin-carriers.js`). A row that quotes a passage follows its words, which a box
   inside the target can scroll, and is withheld as they leave its view (`wordsShown`).
   Layout owners announce same-size view rearrangements with `lf-layout`; resize
   observation covers the target's layout siblings and ancestors, including a bounded
   region whose outer height stayed fixed.
   Rows whose targets scroll with
   the document stand in the root lane; each
   bounded reading region (one whose body scrolls on its own) gets a lane of its own,
   cut to what that region shows, and across to the rail for a bounded block in the
   column's flow. A target or its rendered part leaving
   withholds the row before the next paint; layout withholds it when its region or a
   closed box (`closedOver`, such as a closed disclosure, unchosen tab, or hidden deck
   card) hides it, or the top layer holds it (`unshown`).

   A control carries its label as a native descendant. This owner chooses its place
   before CSS reveals it and clears that readiness while the label is inactive, so a
   later reveal reads the room afresh. Label offsets use the control's padding box,
   the containing block for absolute descendants, rather than its border-box origin.

   Visibility reads `shownParts`, not the target's raw client rect: a project may set
   `display: contents` while its rendered descendants remain usable, and a collapsed
   target has no rendered part to offer. */
import { onCurrentLocation } from "../../dom/focus.js";
import { afterScript } from "../../base/rendering.js";
import { registerMarginBoxes } from "../../records/block-controls.js";
import { cancelRender, nextRender, sizeObserver } from "../../lib/frame-pass.js";
import {
  clippedContents,
  clippedRect,
  scrollsContent,
  shellRight,
  shownExtent,
} from "../../dom/geometry.js";
import {
  closedOver,
  nativeLayerHolding,
  openRoot,
  skipped,
  skipper,
  composedParentNode,
  renderedParent,
  renderedUnder,
  closestAcross,
} from "../../lib/shadow-tree.js";
import { enclosingScroller } from "../../readings/scroll-containers.js";
import { boundedBlockOf } from "../../readings/bounds.js";
import { pageScroller } from "../../dom/scrolling.js";
import { hearScrollsIn, watchScrollEnds, watchScrolls } from "../../dom/arrivals.js";
import { layoutBox } from "../../readings/passages.js";
import {
  Footprints,
  arrivals,
  inSeatingOrder,
  rowPlacement,
  shiftedPin,
} from "./margin-placement.js";
import { clamp, overlaps, shifted, union } from "../../lib/rect.js";
import {
  passageBoxes,
  rangeContext,
  targetRange,
  targetSegments,
} from "../../readings/resolved-target.js";
import { proseMeasure, proseRect, railStands } from "../../readings/content-layout.js";
import { layoutPx, inlineStyle } from "../../lib/keeps.js";
import { offerActionElement } from "../../lib/controls.js";
import { LAYOUT } from "../../lib/widget-events.js";
import { registry } from "../../state/registry.js";
import { visibleTargetParts } from "../../readings/visible-target-parts.js";
import { anchorBox, anchorHolder } from "../../dom/css-anchors.js";
import { inChrome } from "../../base/ui-marks.js";
import {
  EVERYWHERE,
  SURFACES,
  clearFolded,
  pinSeating,
  seatEntry,
  standsFolded,
} from "./pin-seating.js";
import {
  arrangeLanesAndCarriers,
  hasVerticalCarriers,
  isCarrier,
  laneOf,
  paintCarrier,
  placeCarriedRows,
  readCarriersAndRegions,
  targetBox,
} from "./margin-carriers.js";

import type { Box } from "../../base/box.js";
import type { ResolvedTarget } from "../../readings/resolved-target.js";
import type { Anchor } from "../../dom/css-anchors.js";
import type { ClipCache } from "../../dom/geometry.js";
import type { CompleteUnion } from "../../../types/contract.js";
import type { Pin } from "./margin-placement.js";
import type { Band, Fold } from "./pin-seating.js";
import type {
  CarrierPaint,
  CarrierStand,
  HeaderLevel,
  Layer,
} from "./margin-carriers.js";

type RowOptions = {
  anchor: () => Element | null;
  point: () => Element | null;
  passage: () => ResolvedTarget | null;
  order: number;
  fold: Fold;
};
type TargetRead = {
  row: HTMLElement;
  options: RowOptions;
  target: Element;
  point: Element | null;
  words: DOMRect[] | null;
  passageNode: Text | null;
  block: { node: Element; box: Box } | null;
  shownWords: Box[];
  preformatted: Box | null;
  anchor: Element;
  scroller: Element;
  lane: HTMLElement | null;
  shown: boolean;
  place: "pin" | "rail";
  box: DOMRect;
  subject: DOMRect;
  extent: Box | null;
  view: Box | null;
  top: number | undefined;
  carrier: Anchor | null;
  cuts: HeaderLevel[];
  cutKey: string;
  carrierStand: CarrierStand | null;
  carrierPaint: CarrierPaint | null;
  home?: Element;
  container?: Element;
  axes?: "xy" | "y";
};
type ShownRead = TargetRead & { shown: true; extent: Box; top: number };
type HiddenRead = {
  row: HTMLElement;
  options: RowOptions;
  lane: HTMLElement;
  shown: false;
  target?: never;
  home?: Element;
  container?: Element | null;
};
type Read = CompleteUnion<TargetRead | HiddenRead>;
type Move = { x: number; y: number };
type Seating = {
  frame: Move;
  read: ShownRead;
  home: Box;
  pin: Pin | null;
  fold: Fold | null;
  band: Band;
  pass: number;
  moved: Move | null;
};
type PlacedRow = {
  key: HTMLElement;
  rect: Box;
  held: boolean;
  came: number | undefined;
  pushed: number | undefined;
  read: ShownRead;
  holding?: Box;
  step?: number;
  visualLeft?: number;
  fold?: Fold | null;
  pin?: Pin | null;
  push?: number;
  home?: Box;
  kept?: Seating;
  dx?: number;
  dy?: number;
  band?: Band;
};
type PassContext = {
  windowX: number;
  windowY: number;
  checked: Band;
  outsideWindow: (top: number, bottom: number) => boolean;
  holding: ReturnType<typeof heldRows>;
  documentScrolls: boolean;
  main: Element;
  shell: number;
  stands: boolean;
  pinInset: number;
  railInner: number;
  bands: ClipCache;
};

const shownRead = (read: Read): read is ShownRead => read.shown;

const rows = new Map<HTMLElement, RowOptions>();
// A contents target's first shown part can leave while its declaration remains.
// Withhold its row at the mutation checkpoint, before another frame can paint it.
const anchors = new WeakMap<HTMLElement, Element>();
// The rows withheld now that a scroll can bring back, kept where they are withheld, so
// a scroll of the document, which carries every other row, reads only these again
// (`scheduleStirReading`). A row withheld because its target is gone, skipped, or inside
// a closed box comes back only with a pass, so a scroll reads none of those.
const withheldRows = new Set<HTMLElement>();
function withhold(row: HTMLElement, on: boolean, scrollReturns = on) {
  row.classList.toggle("lf-withheld", on);
  if (scrollReturns) withheldRows.add(row);
  else withheldRows.delete(row);
}
// The boxes whose size can move a row, which the layer's one observer (`layer.sizes`)
// watches: each target's ancestors and their siblings, each lane's scroller, and,
// while the margin holds a row, the body and the column. A resize several of them see
// arrives in one callback and runs one pass; with an observer of their own, the body
// and the column ran a second pass over the same layout. Only `subscribe` observes and
// unobserves, from the one set each pass states, so a box that leaves one use while
// another still needs it stays watched.
let observedGeometry = new Set<Element>();
let geometryObservation = 0;
let wantedGeometry = new Set<Element>();

function subscribe(layer: Layer) {
  for (const node of observedGeometry)
    if (!wantedGeometry.has(node)) layer.sizes.unobserve(node);
  for (const node of wantedGeometry)
    if (!observedGeometry.has(node)) layer.sizes.observe(node);
  observedGeometry = wantedGeometry;
}

function watchGeometry(geometry: Set<Element>, layer: Layer) {
  wantedGeometry = geometry;
  if (geometryObservation) return;
  if (
    geometry.size === observedGeometry.size &&
    [...geometry].every((node) => observedGeometry.has(node))
  )
    return;
  // Observing a new ancestor during a resize delivery gives it an initial delivery
  // below that cycle's depth, which the browser reports as an undelivered resize.
  // Register before the next resize cycle; this pass already placed its new rows.
  geometryObservation = nextRender(() => {
    geometryObservation = 0;
    subscribe(layer);
  });
}

const onSurface = (node: Node) => Boolean(closestAcross(node, SURFACES));
// The id of the thread card a margin row opens (thread-preview.js).
export const THREAD_CARD = "lf-margin-preview";
// A row the user holds, which packing seats before every other (`packRow`): one under
// the pointer, with focus in it, with an entry a finger holds to read (annotations/preview.js),
// with its options open, or whose entry has the thread
// card open, as that entry's disclosure relation says (margin-projection.js,
// `syncReadingRelation`). Opening options can move focus before the next layout pass;
// the open face itself keeps its controls reachable. The card stands relative to its
// row (thread-preview.js), so a seated row whose target moves into it would
// otherwise push the row down and the card the user is reading with it.
// `optionsOpen` includes ordinary inline peers; only a requested expansion holds a seat.
// The selector names a held row or the part inside it that holds it (`heldRows`), so
// one query over the layer finds them all without asking `:has()` of every row.
const ROW = ".lf-margin-cluster";
const HOLDS_ROW = ":is(:hover, :focus-within, [data-lf-options-expanded])";
const HOLDS_PART = `:is([data-lf-touch-held], [aria-controls="${THREAD_CARD}"][aria-expanded="true"])`;
const HELD = `${ROW}${HOLDS_ROW}, ${ROW} ${HOLDS_PART}`;
const heldRows = (layer: Layer) =>
  new Set(
    [...layer.projection.querySelectorAll(HELD)].map((part) => part.closest(ROW)),
  );
let pending = 0;
// The rows the last pass held (`layoutMountedRows`), which `letGo` asks after.
let heldAtPass: ReturnType<typeof heldRows> = new Set();

// A row in the document's flow can keep its seating. A change that may move the page
// makes older readings stale. Read those within a window's height of the viewport
// afresh and carry the others with their subjects until the window approaches them.
// A record's `moved` is set when it was carried this way, even if its offset was zero.
// A face change drops its own record, and a carrier, pane or held row always reads
// the page where it stands.
const seatings = new Map<HTMLElement, Seating>();
let pageMoved = 0;
// Where the document can scroll before a carried seat needs a fresh reading.
let readWindow = { top: -Infinity, bottom: Infinity };
let layer: Layer | null = null;

// The page's sideways scroll as the last pass placed rows.
let laidOutScrollX = 0;
// Where the last pass stood each row it placed, as offsets from what carries it: its
// carrier's anchor, as the pass measured it (`anchorBox`), on the axes the carrier
// follows it (`across` where both, the window's left edge otherwise), or, for a row in
// the root lane, the document's origin, and whether the pass kept it `level` with its
// passage's lines (`targetShown`); and where the box it stands by stood (`subject`),
// from the same origin on both axes (`subjectMoved`).
const standsBy = new WeakMap<
  HTMLElement,
  {
    anchor: Anchor | null;
    across: boolean;
    top: number;
    bottom: number;
    right: number;
    level: boolean;
    carried: boolean;
    subject: { top: number; left: number };
  }
>();
// Where `row` stands now, by those offsets from where what carries it stands now: the
// place the browser moved it to in the frame that scrolled it, which reading the row's own
// box finds a frame late (`scheduleStirReading`). Null where the pass placed it nowhere,
// or its anchor has left.
function standsNow(row: HTMLElement) {
  const by = standsBy.get(row);
  if (!by || (by.anchor && !anchorHolder(by.anchor).isConnected)) return null;
  const at = by.anchor && anchorBox(by.anchor);
  const top = at ? at.top : -scrollY;
  const left = at ? (by.across ? at.left : 0) : -scrollX;
  return {
    top: top + by.top,
    bottom: top + by.bottom,
    right: left + by.right,
    level: by.level,
  };
}

// Whether the box `row` stands by, `subject` now, has moved from where the pass stood the
// row by it, measured from what carries the row: a transform moves words without
// layout, and carries the row with them only where it stands in a carrier anchored to
// them, in an engine whose anchors follow transforms (Chromium and WebKit).
function subjectMoved(row: HTMLElement, subject: DOMRect) {
  const by = standsBy.get(row);
  if (!by || (by.anchor && !anchorHolder(by.anchor).isConnected)) return false;
  const at = by.anchor && anchorBox(by.anchor);
  const top = subject.top - (at ? at.top : -scrollY);
  const left = subject.left - (at ? at.left : -scrollX);
  return Math.abs(top - by.subject.top) > 1 || Math.abs(left - by.subject.left) > 1;
}

// The margin follows `main` or, on a page without one, the body.
export const marginColumn = () => layoutBox() || document.body;

// Where the rows `scroller` scrolls stand: the bounded blocks around them, innermost
// first, each by the box that scrolls it (`blocks`), and the box whose flow holds the
// outermost (`flow`). A bounded block scrolls inside the box around it as a paragraph
// does, so the flow is the first box out that is not one: the page, or a pane.
export const flowOf = (scroller: Element) => {
  const blocks: Element[] = [];
  for (let block: Element | null; (block = boundedBlockOf(scroller));) {
    blocks.push(scroller);
    scroller = enclosingScroller(block);
  }
  return { blocks, flow: scroller };
};
// The rail lies beside the column, so it stands beside the rows of what flows in the
// column: the document's own, and a bounded block's. A pane is not in that flow, so its
// rows pin wherever it stands.
const railBeside = (scroller: Element) => flowOf(scroller).flow === pageScroller;
// Whether the rail stands beside `target`, so its rows stand in the rail rather than
// as pins: the margin layer is mounted, the rail stands, and `target` flows in the
// column it lies beside.
export const railStandsBeside = (target: Node) =>
  Boolean(layer) && railStands(marginColumn()) && railBeside(enclosingScroller(target));
// The column's edge the rail hangs off: the right of `main`'s prose. What stands right
// of a box ending short of it stands over the column, not in the rail's margin.
export const railEdge = () => proseRect(marginColumn()).right;
// Prospective placement measures the same primitive a first contribution will draw.
// The native cascade resolves the entry's aim floor and the row's focus clearance,
// including package or author overrides. No existing entry, cached size, or parsed
// token expression can supply that allocation on a page's first comment.
const railMeasureRow = document.createElement("div");
railMeasureRow.className = "lf-margin-cluster";
railMeasureRow.dataset.lfPlace = "rail";
railMeasureRow.inert = true;
railMeasureRow.setAttribute("aria-hidden", "true");
railMeasureRow.style.visibility = "hidden";
const railMeasureEntry = offerActionElement(
  document.createElement("button"),
  "entry",
  "lf-margin-entry",
);
railMeasureEntry.dataset.lfBehavior = "disclosure";
railMeasureRow.append(railMeasureEntry);
function restingRail(layer: Layer) {
  // A live single-entry row is already the native primitive we need. Multi-entry
  // clusters allocate a different width, so they cannot stand in for a new row.
  const liveRows = layer.projection.querySelectorAll<HTMLElement>(
    '.lf-margin-cluster[data-lf-place="rail"]',
  );
  for (const row of liveRows) {
    if (!row.checkVisibility()) continue;
    const parts = row.querySelectorAll<HTMLElement>(":scope > *");
    const children = [...parts].filter((child) => child.checkVisibility());
    const [only] = children;
    if (only && children.length === 1 && only.matches(".lf-margin-entry"))
      return { entry: only.offsetWidth, row: row.getBoundingClientRect().width };
  }
  // Append and remove within this synchronous read, so the measuring primitive
  // never paints or enters the keyboard route. Chrome mutations do not invalidate
  // the page targets observed below.
  // With no contributions the real projection is hidden. Its shallow clone keeps
  // the same styling ancestry while measuring outside that hidden subtree.
  const projection = layer.projection.cloneNode(false);
  projection.hidden = false;
  projection.inert = true;
  projection.setAttribute("aria-hidden", "true");
  const lane = layer.root.cloneNode(false);
  lane.append(railMeasureRow);
  projection.append(lane);
  layer.projection.after(projection);
  const entry = railMeasureEntry.offsetWidth;
  const row = railMeasureRow.getBoundingClientRect().width;
  projection.remove();
  return { entry, row };
}

// Where across the page the margin row for a comment on `target` stands, at `point`
// inside it if a pointing gesture named one (readings/pointed-place.js), or by the `passage` it
// quotes (a range), each of which stands a row of its own: the row standing there
// now where one is shown, else where a rail row would stand at rest, `--lf-rail-hang` off
// `main`'s edge and one entry wide, and nothing where the rail does not stand beside
// `target`, whose rows are pins placed as they come. comment-placement.js keeps this
// row clear when the full preferred message width fits beyond it; otherwise the
// message takes priority over marker clearance.
export function marginSpot(
  target: Element,
  point: Element | null = null,
  passage: Range | null = null,
) {
  for (const [row, options] of rows)
    if (
      options.anchor() === target &&
      options.point() === point &&
      samePassage(options.passage(), passage) &&
      row.checkVisibility()
    ) {
      const { left, right } = row.getBoundingClientRect();
      return { left, right };
    }
  if (!layer || !railStandsBeside(point ?? (passage ? rangeContext(passage) : target)))
    return null;
  const hang =
    parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--lf-rail-hang"),
    ) || 0;
  const left = railEdge() + hang;
  return { left, right: left + restingRail(layer).row };
}

// The boxes of the words a row's comments quote, where it stands by a passage rather
// than a pointed row (none otherwise): the subject both the layout pass and a scroll's
// reading of visibility measure.
function quotedBoxes(options: RowOptions) {
  if (options.point()) return [];
  return passageBoxes(options.passage());
}
// The text node those words start in.
const wordsStart = (options: RowOptions) =>
  targetSegments(options.passage())[0]?.node ?? null;

// What shows of each line of a passage's words, those `boxes` starting in `start`, short
// of `stop`'s band, in order, the lines nothing shows left out: what every box holding
// them leaves, counting the one holding them, which can scroll them out of view while
// their target shows, as a reveal.js `pre code` scrolls its lines inside the `pre`. The
// row shows while one of them does, and a pin level with its passage's line stands by
// the first (`pin-seating.js`, `pinSeating`).
function wordsShown(
  boxes: DOMRect[],
  start: Node,
  bands: ClipCache,
  stop: Element,
): Box[] {
  const holder = renderedParent(start);
  if (!holder) return [];
  return boxes.flatMap((box) => clippedContents(box, holder, bands, stop) ?? []);
}
// The block a passage's pin tries seats by once none by its words is clear
// (`pin-seating.js`, `pinSeating`): the outermost box from the words out to the target
// that every scroll moving them moves too. A box that scrolls them past its own edges,
// or a sticky, fixed or absolute one, moves them as nothing outside it does, so the walk
// takes no box past it: it stops short of the first, and at the second. Words standing
// directly in a box that scrolls them have none.
function passageBlock(words: Node, target: Element) {
  let block: Element | null = null;
  for (
    let at = renderedParent(words);
    at && !scrollsContent(at);
    at = renderedParent(at)
  ) {
    block = at;
    if (at === target || !/^(static|relative)$/.test(getComputedStyle(at).position))
      break;
  }
  return block;
}
// What shows of a block of preformatted lines, a code block for one, whose pins stand
// at its right edge (`pin-seating.js`, `pinSeating`): a passage's level with its line,
// the block's own above its top-right corner. `at` is the box holding a passage's words,
// or the target of a row about the block itself: preformatted where it keeps its spaces
// and either doesn't wrap its lines or stands in a <pre>, whose lines the reading face
// wraps only where they run past the block (code-face.css, `pre`). Other text that keeps
// its spaces and wraps, as a quoted message might, reaches that edge on every line.
// The answer is the nearest block from `at` out, cut by every box around it, its own
// clip included; null for text that isn't preformatted, which takes prose seats.
function preformattedBlock(at: Element | null, bands: ClipCache, stop: Element) {
  if (!at) return null;
  const style = getComputedStyle(at);
  if (
    !/^(preserve|break-spaces)$/.test(style.whiteSpaceCollapse) ||
    (style.textWrapMode !== "nowrap" && !at.closest("pre"))
  )
    return null;
  while (at && /^(inline|contents)$/.test(getComputedStyle(at).display))
    at = renderedParent(at);
  return at && clippedContents(at.getBoundingClientRect(), at, bands, stop);
}

// Whether a row's passage (a resolved anchor, or none) is the range `words` (or none).
function samePassage(passage: ResolvedTarget | null, words: Range | null) {
  const range = passage && targetRange(passage);
  if (!range || !words) return !passage && !words;
  return (
    range.startContainer === words.startContainer &&
    range.startOffset === words.startOffset &&
    range.endContainer === words.endContainer &&
    range.endOffset === words.endOffset
  );
}

export function syncMarginContentLayout(changed: boolean) {
  if (changed) scheduleMarginLayout();
}

// Standing margin rows intersecting [top, bottom] in viewport coordinates, so a
// transient block control (heading-links.js) clears them without moving a pin.
function standingMarginBoxes(top: number, bottom: number): Box[] {
  const boxes: Box[] = [];
  for (const row of rows.keys()) {
    const stands = standsNow(row);
    if (!stands || stands.bottom <= top || stands.top >= bottom) continue;
    if (!row.checkVisibility({ visibilityProperty: true })) continue;
    const box = paintedBox(row, row);
    if (box.width && box.height && box.bottom > top && box.top < bottom)
      boxes.push(box);
  }
  return boxes;
}

// The layer's root lane, where rows whose targets scroll with the document stand, and one
// lane per bounded reading region, keyed by the box that scrolls it. A scroll anywhere
// but the document's may take a target out of view or bring it back, so it is heard once,
// here, rather than per lane: a table or a board scrolled sideways is no lane of its own.
export function mountMarginLayer(root: HTMLElement, projection: HTMLElement) {
  layer = { root, projection, lanes: new Map(), sizes: sizeObserver(layoutMovedPage) };
  seatings.clear();
  registerMarginBoxes(standingMarginBoxes);
  // A window resize can change the posture and bounds of every row.
  window.addEventListener("resize", () => {
    seatings.clear();
    scheduleMarginLayout();
  });
  faces.observe(projection, {
    childList: true,
    subtree: true,
    attributes: true,
    characterData: true,
  });
  onCurrentLocation((node) => {
    const row = node && closestAcross(node, ROW);
    if (row instanceof HTMLElement && standsBy.get(row)?.carried) layoutMarginRows();
  });
  hearTargetChanges(document);
  watchScrolls((source) => {
    if (!source) return;
    if (source === pageScroller) afterScript(refreshWindow);
    else if (!inChrome(source)) pageMoved = pass;
    stirred.add(source);
    scheduleStirReading();
  });
  watchScrollEnds((box) => placeCarriedRows(box, scheduleMarginLayout));
}

// A row's face redrawn. The projection draws a row whenever what it shows changes, and a
// seat reads a face only through its size and the controls it holds, so controls put in or
// taken out bring a pass, and a changed attribute or text brings one only where the face
// no longer measures the size the last pass seated it at (`seatedFaces`). Either is a
// change to that row alone, which drops its record (`seatings`). A face can be redrawn
// and laid out in one task, as a contribution's hand-off lays out a row its draw just
// made before it places focus there (margin-projection.js, `placeContribution`), before
// these records are delivered, so a pass first hears the ones still waiting
// (`takeFaceRecords`). The pass's own writes to its rows are taken back at its
// end, so they bring no pass of their own.
const seatedFaces = new WeakMap<Element, { width: number; height: number }>();
const restyled = new Set<HTMLElement>();
let faceCheck = 0;
function heardFaces(records: MutationRecord[]) {
  for (const record of records) {
    let row: Node | null = record.target;
    while (row && !(row instanceof HTMLElement && rows.has(row))) row = row.parentNode;
    if (!(row instanceof HTMLElement)) continue;
    const controls = [...record.addedNodes, ...record.removedNodes].some(
      (node) => node instanceof Element,
    );
    if (controls) {
      seatings.delete(row);
      scheduleRowLayout();
    } else restyled.add(row);
  }
  if (!restyled.size || faceCheck) return;
  faceCheck = nextRender(() => {
    faceCheck = 0;
    if (resizedFaces()) layoutMarginRows();
  });
}
const faces = new MutationObserver(heardFaces);
// Whether a restyled face measures another size than its row was seated at, or belongs
// to a row the last pass held that is held no longer, dropping the record of each.
function resizedFaces() {
  let resized = false;
  for (const row of restyled) {
    if (!rows.has(row)) continue;
    const face = seatedFaces.get(row);
    if (face && !letGo(row)) {
      const { width, height } = row.getBoundingClientRect();
      if (width === face.width && height === face.height) continue;
    }
    seatings.delete(row);
    resized = true;
  }
  restyled.clear();
  return resized;
}
// Whether a row the last pass held, as an open card or options hold one, is held no
// longer. A held row keeps no record and stands where it stood, as a row since gone
// pushed it, so a pass seats it afresh beside its target. The attribute that lets it go
// changes the row's own face but no size, so `resizedFaces` asks it of that row, in the
// rendering of the gesture that let it go, rather than leaving the row at its old seat
// until some later change takes it there with no input. Another row's change asks it of
// no held row, so it moves no row the user isn't acting on.
const letGo = (row: HTMLElement) =>
  heldAtPass.has(row) && !row.matches(HOLDS_ROW) && !row.querySelector(HOLDS_PART);
// Takes in the face records a pass would otherwise drop with its own (`heardFaces`).
function takeFaceRecords() {
  heardFaces(faces.takeRecords());
  resizedFaces();
}

// What changed in the page, on the document or a shadow tree holding a target. A change on
// Leaf's own surfaces moves no seat. The marks the runtime draws on page boxes stand in
// attributes this does not hear (base/page-paint.js); an anchor name it writes inline into a
// box's style is heard as any other restyle. The head is watched as the body's sibling,
// so a stylesheet put in or taken out there is heard, but not the tab's count title,
// which the runtime puts in and takes out as On Me fills and empties (base/tab-title.js).
// Like a change on Leaf's surfaces, it is Leaf's own: a page's CSS that matches it
// could move a target unheard.
function heardPage(records: MutationRecord[]) {
  if (!records.length) return false;
  const countTitle = ({ type, addedNodes, removedNodes }: MutationRecord) =>
    type === "childList" &&
    [...addedNodes, ...removedNodes].every(
      (node) => node instanceof Element && node.matches("title[data-lf-runtime]"),
    );
  const page = records.filter(
    (record) => !onSurface(record.target) && !countTitle(record),
  );
  // An attribute written inside a closed box, which draws nothing it holds (a closed
  // tab's panel, `display: none`, a fold under `content-visibility: hidden`, or a closed
  // disclosure), moves no target: the box keeps its size whatever it holds, and a row
  // whose target stands there is withheld until the box draws. Opening the box is a write on the box
  // itself, which is heard. A document a closed tab holds, drawn once the page has
  // presented, writes only such attributes. A page's CSS can still reach out of the box
  // for such a write, as `:has()` can, and move a target unheard where no watched box
  // resizes. An `auto` box skips only while off screen, and a child it draws no box for
  // may be one just hidden, so a write in one is heard.
  const closedIn = (element: Element) => {
    const box = skipper(element);
    return box !== null && getComputedStyle(box).contentVisibility !== "auto";
  };
  const movedPage = page.some(
    (record) =>
      (record.target instanceof Element && wantedGeometry.has(record.target)) ||
      covered.has(record.target.getRootNode()) ||
      (record.type === "attributes" && !closedIn(record.target as Element)),
  );
  // Each row climbs once from its target and its anchor, rather than asking of every
  // moved node whether it holds them: a first paint moves a node per widget.
  const moved = new Set<Node>(
    page
      .flatMap((record) => [...record.removedNodes, ...record.addedNodes])
      .filter((node) => node instanceof Element),
  );
  if (!moved.size) return movedPage;
  const movedWith = (node: Node | null | undefined) => {
    for (let at = node; at; at = composedParentNode(at)) if (moved.has(at)) return true;
    return false;
  };
  for (const [row, options] of rows) {
    const target = options.anchor();
    const anchor = anchors.get(row);
    if (!movedWith(target) && !movedWith(anchor)) continue;
    if (!target?.isConnected || (anchor && !anchor.isConnected)) withhold(row, true);
    scheduleMarginLayout();
  }
  return movedPage;
}
const pageChanges = new MutationObserver((records) => {
  if (!heardPage(records)) return;
  pageMoved = pass;
  afterScript(flushMarginLayout);
});
// The shadow trees of the standing rows' own targets, which `coverIn` reads within,
// stated by each pass as it states the boxes it watches.
let covered = new Set<Node>();

// Neither scroll events nor mutation records leave their shadow tree, so a target
// inside one is heard on each tree holding it as well as on the document.
const heard = new WeakSet<Document | ShadowRoot>();
function hearTargetChanges(root: Document | ShadowRoot) {
  if (heard.has(root)) return;
  heard.add(root);
  root.addEventListener(LAYOUT, scheduleMarginLayout);
  root.addEventListener("slotchange", scheduleMarginLayout);
  // Resize delivery follows layout. A target or its anchored part removed by a widget
  // would therefore paint the row's fallback before the next layout pass withheld it.
  // Child-list changes in the measured layout can move a target without resizing it,
  // including when native scroll anchoring preserves its viewport position.
  // Hear those changes and target moves at their mutation checkpoint, before paint;
  // a remove-and-reinsert in one batch is a move, not a departure (`heardPage`).
  pageChanges.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["style", "class", "hidden", "open"],
  });
  if (root instanceof ShadowRoot) hearScrollsIn(root);
  // A transition or animation can show a target to the reader, or take it away, with
  // no resize and no mutation after the one that started it, which was read at the old
  // value: a reveal.js fragment, whose `visibility` turns visible only after the
  // transition's first frame, or a slide moved out of the box that clips it. So the rows
  // under a box whose transition or animation ends are read again as a scroll's are, and,
  // as the motion may have carried words or controls past a pin beside it whose record
  // read them where they started, earlier readings are stale (`seatings`).
  const settled = ({ target }: Event) => {
    if (!(target instanceof Element) || inChrome(target)) return;
    pageMoved = pass;
    stirred.add(target);
    scheduleStirReading();
  };
  root.addEventListener("transitionend", settled);
  root.addEventListener("animationend", settled);
}

// How far right the figure a target belongs to reaches: the furthest of its own box and
// the boxes holding it inside `main`, so a card in a board grown past the rail stands its
// comment on the board as a figure does. Read off the boxes rather than the declared
// widths, so a block an agent widened with its own CSS counts too. A scroller cuts what
// it holds to what it shows: a cell far along a wide table is not a figure past the rail.
function reach(
  anchor: Element,
  box: Box,
  main: Element,
  reaches: Map<Element, { right: number; clip: number | null }>,
) {
  let right = proseMeasure(anchor) > 0 ? -Infinity : box.right;
  for (let el = renderedParent(anchor); el && el !== main; el = renderedParent(el)) {
    let edge = reaches.get(el);
    if (edge === undefined) {
      const b = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      // A box holding the page's prose, the column or a flow in it, is the page's
      // flow, not a figure extending into its rail, however wide its box, whether it
      // holds the target or is the target. Any other target's own box and ordinary
      // framed ancestors still count in full.
      edge = {
        right: proseMeasure(el) > 0 ? -Infinity : b.right,
        clip:
          style.overflowX === "visible"
            ? null
            : b.left + el.clientLeft + el.clientWidth,
      };
      reaches.set(el, edge);
    }
    if (edge.clip !== null) right = Math.min(right, edge.clip);
    right = Math.max(right, edge.right);
  }
  return right;
}

// Whether the row holding `node` is withheld because its target doesn't show: a scroll
// carried it out of view, or the document hides it. The row is not gone, so what hangs
// from it, its card or its keyboard stop, waits for it to come back.
export const standsWithheld = (node: Element) => Boolean(node.closest(".lf-withheld"));

// Where `part` of `row`, or the row itself, is painted. A carried row's own box reads a
// frame late after a scroll (`scheduleStirReading`), so it is read where the row stands
// now (`standsNow`). Any other row's box is where it is painted.
export function paintedBox(part: HTMLElement, row: HTMLElement | null) {
  const box = part.getBoundingClientRect();
  const options = row && isCarrier(row.parentElement) ? rows.get(row) : null;
  const target = options?.anchor() ?? null;
  if (!row || !target?.isConnected || skipped(target)) return box;
  const stands = standsNow(row);
  if (!stands) return box;
  const own = part === row ? box : row.getBoundingClientRect();
  const across = row.dataset.lfPlace === "pin" ? stands.right - own.right : 0;
  return new DOMRect(
    box.x + across,
    box.y + stands.top - own.top,
    box.width,
    box.height,
  );
}

// A pass for a change that may have moved the page.
function scheduleMarginLayout() {
  pageMoved = pass;
  scheduleRowLayout();
}
// A pass for a change to the rows alone, which leaves `pageMoved` where it stood. The
// pass still reads the page's geometry (`createPassContext`) and seats every row, each
// from what `keptSeating` keeps of it.
function scheduleRowLayout() {
  if (pending) return;
  pending = nextRender(layoutMarginRows);
}
// Whether a row stands where the page doesn't show its target until the target is drawn
// (`skippedUntilDrawn`) or the closed box round it opens (lib/shadow-tree.js,
// `closedOver`), which a stylesheet may lay out unseen. Opening the box changes its
// `hidden` or `open`, which the page's observer hears (`heardPage`). A row's pointed
// line or quoted words can also sit inside a closed box while its anchor target itself
// is drawn, as when the target is a closed `<details>` or a section holding one, or a
// paragraph whose gloss keeps its explanation in a closed popover. A row stands beside
// the page alone: one whose target or words an open popover or modal holds, over the
// page in the top layer, is withheld too, since no lane or carrier the margin stands in
// reaches an anchor there (dom/css-anchors.js, `anchorReaches`). A popover hidden while
// closed withholds its rows open or shut, so its toggling moves none; one the page draws
// in flow while closed, as a rail, is read again at the next pass after it opens.
const aside = (node: Node) => Boolean(closedOver(node) || nativeLayerHolding(node));
const unshown = (target: Element, options?: RowOptions) => {
  if (skippedUntilDrawn(target) || aside(target)) return true;
  const subject = options && (options.point() ?? wordsStart(options));
  return Boolean(subject && aside(subject));
};

// Whether `target` stands in content the browser skips (`skipped`), whose row is
// withheld until a pass after it is drawn. Revealing a panel or opening a disclosure
// resizes what holds it, which brings that pass. A box that skips what it holds while
// it is out of view (`content-visibility: auto`), as a run of a long text document's
// lines, keeps its size as it draws them (notes/browser-support.md, "A skipped
// `content-visibility: auto` box keeps its drawn height"), and a scroll that brings it
// into view is read before it draws, so the box is heard saying it drew. A withheld row
// keeps no record (`seatings`), so a pass for the rows reads it again.
function skippedUntilDrawn(target: Element) {
  const skipping = skipper(target);
  skipping?.addEventListener("contentvisibilityautostatechange", drawnAgain);
  return Boolean(skipping);
}
function drawnAgain(event: Event) {
  if ((event as ContentVisibilityAutoStateChangeEvent).skipped) return;
  event.currentTarget?.removeEventListener(
    "contentvisibilityautostatechange",
    drawnAgain,
  );
  scheduleRowLayout();
}

// Each row states its target (`anchor`), the row inside it it stands level with, if any
// (`point`, readings/pointed-place.js), and its place among the others in the layer
// (`order`). The projection registers every row each time it renders, so a pass is asked
// for only where a row is new or names another target, point, passage or place in the
// order, and it reads again only a row that is new or names another target, point or
// passage.
export function registerMarginRow(row: HTMLElement, options: RowOptions) {
  const named = {
    target: options.anchor(),
    point: options.point(),
    passage: options.passage(),
    order: options.order,
  };
  const was = registered.get(row);
  rows.set(row, options);
  // The first row starts the body's and the column's watch, so their first deliveries
  // come with the page's first paint: started by a later pass, they land while the page
  // settles, and the pass they run resizes boxes the loop has already delivered (a
  // ResizeObserver loop error). The pass keeps the column watched as it changes, so the
  // rows after the first read no column: a column read restyles the page, and a first
  // paint registers every row.
  if (layer && !observedGeometry.size && !geometryObservation) {
    wantedGeometry = new Set([document.body, marginColumn()]);
    subscribe(layer);
  }
  registered.set(row, named);
  if (
    was &&
    was.target === named.target &&
    was.point === named.point &&
    samePassages(was.passage, named.passage)
  ) {
    // A new place in the order moves the row among its lane's children, not its seat.
    if (was.order !== named.order) scheduleRowLayout();
    return;
  }
  seatings.delete(row);
  scheduleRowLayout();
}
// What each row named when it was last registered (`registerMarginRow`).
const registered = new WeakMap<
  HTMLElement,
  {
    target: Element | null;
    point: Element | null;
    passage: ResolvedTarget | null;
    order: number | undefined;
  }
>();
// Whether two resolved passages are the same words.
function samePassages(a: ResolvedTarget | null, b: ResolvedTarget | null) {
  const [one, other] = [targetSegments(a), targetSegments(b)];
  return (
    one.length === other.length &&
    one.every(
      ({ node, start, end }, i) =>
        other[i]?.node === node && other[i].start === start && other[i].end === end,
    )
  );
}

export function unregisterMarginRow(row: HTMLElement) {
  // The projection discards this host. Clear retained references without
  // repainting a face that will leave the document in the same turn.
  rows.delete(row);
  registered.delete(row);
  restyled.delete(row);
  seatings.delete(row);
  standsBy.delete(row);
  anchors.delete(row);
  withheldRows.delete(row);
  pushes.delete(row);
  clearFolded(row);
  scheduleRowLayout();
}

// A style property written, or removed for null. The platform makes no write of a
// value the property already holds (lib/keeps.js).
function setStyle(row: Element, property: string, value: string | null) {
  if (value === null) inlineStyle(row).removeProperty(property);
  else inlineStyle(row).setProperty(property, value);
}

// Whether a row has somewhere to stand: its target is drawn (`visibleTargetParts`), its
// scrollers leave some of it in view — the pane that scrolls it, a table or board it has
// been scrolled sideways out of, or a scroller inside the shadow tree it anchors through,
// which can take the target away while the host it anchors through still shows — and
// the row itself stands inside what those scrollers show. `stands` is where the row
// stands: a rail row's top is its target's, and a pin's is its seat, which may lie above
// or beside its target. Its top line counts, since a row standing above a pane's top
// would be clipped by its lane and still take the keyboard, and for a pin its right edge
// too: a card half past a board's edge would stand its pin outside the board, beside
// nothing and past the page. A pin not yet seated passes `stands` null, and is asked
// again once it is. `extent` is what shows of the target, or of the passage a row
// quotes (`wordsShown`), and none where its scrollers show none. A pin kept `level`
// with its passage's lines stands somewhere only while its middle stands beside what
// shows of them: a scroll that carries it past them answers no here, and the pass that
// answer brings seats it by the first line that still shows.
const targetShown = (
  target: Element,
  scroller: Element,
  extent: Box | null,
  stands: {
    top: number | undefined;
    right?: number;
    bottom?: number;
    level?: boolean;
  } | null,
  bands: ClipCache,
) => shownWithin(targetView(target, scroller, bands), extent, stands);
// What the target's scrollers leave of the window across it, or null where no part of it
// is drawn there (`targetShown`), read once for a row and asked again of its seat.
// When the row's subject is scrolled by a reading region inside `target` (such as a
// captured document's listing), clip to that region's band as `pinSeating` does, without
// tightening against non-region clips inside `target`.
function targetView(target: Element, scroller: Element, bands: ClipCache) {
  const shown = (part: Element) =>
    clippedRect(part.getBoundingClientRect(), part, bands, pageScroller);
  if (!visibleTargetParts(target).some(shown)) return null;
  if (scroller !== pageScroller && renderedUnder(scroller, target))
    return clippedContents(EVERYWHERE, scroller, bands, pageScroller);
  return clippedRect(EVERYWHERE, target, bands, pageScroller);
}
function shownWithin(
  view: Box | null,
  extent: Box | null,
  stands: {
    top: number | undefined;
    right?: number;
    bottom?: number;
    level?: boolean;
  } | null,
) {
  if (!extent || !view || !overlaps(extent, view)) return false;
  if (!stands) return true;
  if (stands.level) {
    const middle = (Number(stands.top) + Number(stands.bottom)) / 2;
    return middle >= extent.top - 1 && middle <= extent.bottom + 1;
  }
  return (
    Number(stands.top) >= view.top - 1 &&
    (stands.right === undefined || stands.right <= view.right + 1)
  );
}

const pushes = new Map<HTMLElement, number>();
// The layout pass each row came at (`arrivals`). One shared order seats held rows
// first, then earlier arrivals, across both postures. Each row takes the room left
// by final rectangles already seated: news moves nothing already seated.
let pass = 0;
let came = new Map<Node, number>();
// A scroll inside anything but the document moves its rows in the frame that scrolls
// them. What it can change is which of them still have somewhere to stand, and whether
// each still stands by its subject where the engine carries an anchor another distance
// than the words move, as Firefox does inside a scaled box (dom/css-anchors.js). So only
// rows under a box that scrolled are read again, once a frame, and a row that changes
// answer, or whose subject has left it (`subjectMoved`), brings the whole pass, which
// places it, scrollers inside shadow trees included. A transition or animation ending is
// read the same way (`hearTargetChanges`).
const stirred = new Set<Element>();
let stirReading = 0;

// Read a stale band when `watchScrolls` hears a scroll into it. Leaf hears instant
// scroll writes in their task. The browser can paint before delivering a scroll event
// for a scroll off the main thread or to native focus during rendering.
function refreshWindow() {
  const top = scrollY;
  if (
    (pending && pageMoved === pass) ||
    top < readWindow.top ||
    top > readWindow.bottom
  )
    layoutMarginRows();
}

function scheduleStirReading() {
  if (stirReading) return;
  stirReading = nextRender(() => {
    stirReading = 0;
    const boxes = [...stirred];
    stirred.clear();
    if (
      boxes.includes(pageScroller) &&
      scrollX !== laidOutScrollX &&
      hasVerticalCarriers()
    ) {
      scheduleMarginLayout();
      return;
    }
    const bands: ClipCache = new Map();
    // The document carries ordinary rows and their lanes together, and scrolls every
    // target, so its scroll alone reads again only the rows it may bring back.
    const documentOnly = boxes.every((box) => box === pageScroller);
    for (const row of documentOnly ? [...withheldRows] : [...rows.keys()]) {
      const options = rows.get(row);
      const target = options?.anchor();
      if (!options || !target?.isConnected) continue;
      const withheld = row.classList.contains("lf-withheld");
      // A box inside the target that scrolls a passage's words moves them too.
      const from = (options.point() ? null : wordsStart(options)) ?? target;
      const moving =
        documentOnly ||
        boxes.some((box) => {
          for (let at: Node | null = from; at; at = renderedParent(at))
            if (at === box) return true;
          return false;
        });
      if (!moving) continue;
      if (!withheld && documentOnly) continue;
      if (withheld && unshown(target, options)) continue;
      const words = quotedBoxes(options);
      const start = words.length ? wordsStart(options) : null;
      // A transform that moved the row's subject brings the pass, which stands the row
      // by it again.
      const point = options.point();
      const subject =
        point?.getBoundingClientRect() ??
        words[0] ??
        targetBox(target).getBoundingClientRect();
      const moved = subjectMoved(row, subject);
      if (!withheld && moved) {
        scheduleMarginLayout();
        return;
      }
      // The row's own box is not read: a carried row's box is read a frame late
      // after a scroll, which is not where it is painted. A row withheld because its
      // seat scrolled out while its target still overlaps the view keeps its `standsBy`
      // reading, so scrolls past a tall target stay quiet until the seat returns.
      const now = moved ? null : standsNow(row);
      const stands = now && (row.dataset.lfPlace === "pin" ? now : { top: now.top });
      const scroller = enclosingScroller(point ?? start ?? target);
      const extent = start
        ? union(wordsShown(words, start, bands, pageScroller))
        : shownExtent(target);
      if (targetShown(target, scroller, extent, stands, bands) === withheld) {
        scheduleMarginLayout();
        return;
      }
    }
  });
}

export function layoutMarginRows() {
  // Face changes this pass would otherwise take back with its own writes.
  takeFaceRecords();
  cancelRender(pending);
  pending = 0;
  const mounted = layer;
  if (!mounted) return;
  layoutMountedRows(mounted);
  // The pass's own writes to its rows, which need no pass of their own.
  faces.takeRecords();
}

// A reading hold needs the folded page's scroll range in the fold's own task.
// Read any changes the observer has yet to deliver and replace the old row seats
// before they can extend the range the hold scrolls in.
export function flushMarginLayout() {
  if (heardPage(pageChanges.takeRecords())) pageMoved = pass;
  if (pending || (rows.size && pageMoved === pass)) layoutMarginRows();
}
// The pass for a change the page's observers heard, which may have moved the page.
function layoutMovedPage() {
  pageMoved = pass;
  layoutMarginRows();
}

// Reads the page-wide geometry and held-row set shared across one layout pass.
function createPassContext(layer: Layer): PassContext {
  const { scrollX: windowX, scrollY: windowY } = window;
  const height = innerHeight;
  const checked = { top: -Infinity, bottom: Infinity };
  // Leave a screenful of room either side of the viewport. The nearest stale
  // bounds tell a scroll whether it needs a pass without looking through the rows.
  const outsideWindow = (top: number, bottom: number) => {
    if (bottom <= -height)
      checked.top = Math.max(checked.top, windowY + bottom + height);
    else if (top >= 2 * height)
      checked.bottom = Math.min(checked.bottom, windowY + top - 2 * height);
    else return false;
    return true;
  };
  // A row the user holds is read afresh, so it is seated from where it stands.
  const holding = heldRows(layer);
  heldAtPass = holding;
  const documentScrolls = !/^(hidden|clip)$/.test(
    getComputedStyle(pageScroller).overflowY,
  );
  const main = marginColumn();
  const columnRect = proseRect(main);
  const shell = shellRight();
  const stands = railStands(main);
  const rootStyle = getComputedStyle(document.documentElement);
  const hang = parseFloat(rootStyle.getPropertyValue("--lf-rail-hang")) || 0;
  const pinInset = parseFloat(rootStyle.getPropertyValue("--lf-pin-inset")) || 0;
  const railInner = columnRect.right + hang;
  return {
    windowX,
    windowY,
    checked,
    outsideWindow,
    holding,
    documentScrolls,
    main,
    shell,
    stands,
    pinInset,
    railInner,
    bands: new Map(),
  };
}

// Returns a row's retained seating record if it is still valid for this pass or can be
// carried outside the viewport, or null when the row must be read afresh.
function keptSeating(row: HTMLElement, options: RowOptions, context: PassContext) {
  const { holding, windowX, windowY, outsideWindow } = context;
  const seating = holding.has(row) ? null : seatings.get(row);
  if (!seating || seating.pass > pageMoved) return seating;
  const { read, frame } = seating;
  const subject = read.point ?? read.anchor;
  if (!subject.isConnected || !subject.checkVisibility({ contentVisibilityAuto: true }))
    return null;
  const now = read.passageNode
    ? quotedBoxes(options)[0]
    : subject.getBoundingClientRect();
  if (!now) return null;
  const y = now.top + windowY - (read.subject.top + frame.y);
  const bandShift = frame.y + y - windowY;
  const stands = standsBy.get(row);
  const seatShift = y - (seating.moved?.y ?? 0) - windowY;
  if (
    !outsideWindow(
      Math.min(
        now.top,
        seating.band.top + bandShift,
        (stands?.top ?? Infinity) + seatShift,
      ),
      Math.max(
        now.bottom,
        seating.band.bottom + bandShift,
        (stands?.bottom ?? -Infinity) + seatShift,
      ),
    )
  )
    return null;
  const x =
    read.place === "pin" ? now.left + windowX - (read.subject.left + frame.x) : 0;
  seating.moved = { x, y };
  return seating;
}

// Phase 1: Every read before any write — measures each target, decides posture and
// visibility, updates arrivals, and collects geometry and shadow-tree observers.
function readRows(layer: Layer, context: PassContext) {
  const { main, stands, railInner, bands } = context;
  const keeping = new Map<HTMLElement, Seating>();
  const present: { row: Node; at: Node | null }[] = [];
  // The half that decides rail or pin is a rail marker's: a pin's entries are smaller.
  // Read once a row could stand in the rail, since every other row pins whatever the
  // size, and with no rail entry live the reading inserts and removes a measuring
  // clone, which restyles the whole document (`restingRail`).
  let railEntry: number | undefined;
  const railEntrySize = () => {
    const nativeEntry = layer.projection.querySelector<HTMLElement>(
      '.lf-margin-cluster:not([data-lf-place="pin"]) .lf-margin-entry:not([hidden])',
    );
    return (railEntry ??= nativeEntry?.offsetWidth || restingRail(layer).entry);
  };
  const reaches = new Map<Element, { right: number; clip: number | null }>();
  const reads: Read[] = [];
  // A row kept from its record stays watched as the pass that read it watched it, and a
  // row gone stays watched until a pass reads every row, at the cost of a pass should one
  // of its boxes resize meanwhile.
  const geometry = new Set(
    seatings.size ? [...wantedGeometry].filter((node) => node.isConnected) : [],
  );
  const crossed = new Set(
    seatings.size ? [...covered].filter((node) => node.isConnected) : [],
  );
  const parents = new Set<ParentNode>();
  // What a picture draws (a tag declaring `visual`) is the picture's to report as it
  // moves (state/visual-parts.js, `update`), and the picture may draw it afresh inside a size
  // delivery (lf-chart.js), where a box the layer watched leaving the page is a
  // ResizeObserver loop error. So a row standing by a part of a picture has the
  // picture's box watched, and those around it, never a box the picture draws.
  function observeGeometry(target: Element) {
    let boxes: Element[] = [];
    let around: ParentNode[] = [];
    let at: Element | null = target;
    for (; at && at !== pageScroller; at = renderedParent(at)) {
      if (at instanceof Element) {
        if (registry[at.localName]?.visual) {
          boxes = [];
          around = [];
        }
        boxes.push(at);
        // Scroll and slot changes stay in their shadow tree. A slotted target's
        // own root is the document; the rendered walk reaches the roots that
        // actually move and clip it, and re-arms them after a slot or parent move.
        const root = at.getRootNode();
        if (root instanceof ShadowRoot) hearTargetChanges(root);
      }
      if (at.parentNode) around.push(at.parentNode);
    }
    // The walk that keeps a pin off what it covers crosses the target's own shadow tree
    // (`coverIn`), so any change there places the pins again (`heardPage`).
    const own = openRoot(target);
    if (own) {
      crossed.add(own);
      hearTargetChanges(own);
    }
    for (const box of boxes) geometry.add(box);
    for (const parent of around) {
      if (parents.has(parent)) continue;
      parents.add(parent);
      for (const sibling of parent.children)
        if (!inChrome(sibling)) geometry.add(sibling);
    }
  }
  for (const [row, options] of rows) {
    const seating = keptSeating(row, options, context);
    if (seating) {
      const { read } = seating;
      read.options = options;
      keeping.set(row, seating);
      present.push({ row, at: read.point ?? read.passageNode ?? read.target });
      reads.push(read);
      continue;
    }
    const target = options.anchor();
    if (!target?.isConnected) {
      present.push({ row, at: null });
      reads.push({ row, options, lane: layer.root, shown: false });
      continue;
    }
    // A target inside skipped content or a closed box (a closed disclosure, an unchosen
    // tab, or a hidden deck card) has nowhere to stand, and every reading below would
    // force skipped content's style and layout to say so. Withheld like a target that has
    // scrolled away, it is anchored by the pass that runs once it is drawn or opened
    // (`unshown`), and keeps the lane it stands in meanwhile.
    if (unshown(target, options)) {
      present.push({ row, at: null });
      const home = row.parentElement ?? layer.root;
      const container = isCarrier(home) ? home.parentElement : home;
      reads.push({
        row,
        options,
        lane: laneOf(container, layer),
        container,
        home,
        shown: false,
      });
      continue;
    }
    const anchor = targetBox(target);
    anchors.set(row, anchor);
    // Level with the row a gesture pointed into, where the row's comment has one
    // (readings/pointed-place.js), or with the first line of the passage its comments quote;
    // otherwise level with the target's top.
    const point = options.point();
    const words = quotedBoxes(options);
    const passageNode = words.length ? wordsStart(options) : null;
    observeGeometry(point ?? target);
    const at = point ?? passageNode ?? target;
    present.push({
      row,
      at,
    });
    const scroller = enclosingScroller(at);
    const rootLane = scroller === pageScroller;
    const box = anchor.getBoundingClientRect();
    const whole = shownExtent(target);
    // A passage's row is about its words, so it stands within what shows of them and
    // is withheld once they are scrolled away, though the rest of the target shows.
    const shownWords = passageNode
      ? wordsShown(words, passageNode, bands, scroller)
      : [];
    const extent =
      whole &&
      (passageNode ? union(shownWords) : clippedRect(whole, target, bands, scroller));
    const preformatted = preformattedBlock(
      passageNode ? renderedParent(passageNode) : point ? null : target,
      bands,
      scroller,
    );
    const blockNode = passageNode && !preformatted && passageBlock(passageNode, target);
    const blockWhole = blockNode && shownExtent(blockNode);
    const blockBox = blockWhole && clippedRect(blockWhole, blockNode, bands, scroller);
    const block = blockNode && blockBox ? { node: blockNode, box: blockBox } : null;
    const line = point?.getBoundingClientRect() ?? words[0];
    const top =
      extent && line ? clamp(line.top, extent.top, extent.bottom) : extent?.top;
    const besideRail = railBeside(scroller);
    const size = stands && besideRail ? railEntrySize() : 0;
    const place = rowPlacement({
      railStands: stands,
      besideRail,
      blockRight: reach(anchor, box, main, reaches),
      railInner,
      half: size / 2,
    });
    const view = targetView(target, scroller, bands);
    const shown = shownWithin(view, extent, place === "pin" ? null : { top });
    reads.push({
      row,
      options,
      target,
      point,
      words: words.length ? words : null,
      shownWords,
      passageNode,
      block,
      preformatted: preformatted || null,
      anchor,
      scroller,
      lane: rootLane ? layer.root : null,
      shown,
      place,
      box,
      subject: line ?? box,
      extent,
      view,
      top,
      carrier: null,
      cuts: [],
      cutKey: "",
      carrierStand: null,
      carrierPaint: null,
    });
  }
  came = arrivals(came, present, pass);
  return { reads, keeping, geometry, crossed };
}

// Phase 2: Posture determines row size. Write every posture before measuring those sizes;
// every coordinate is then written together after packing.
function writePostures(
  reads: readonly Read[],
  keeping: ReadonlyMap<HTMLElement, Seating>,
) {
  for (const { row, target, shown, place } of reads) {
    if (keeping.has(row)) continue;
    if (!shown) standsBy.delete(row);
    withhold(row, !shown, !shown && Boolean(target));
    if (!target) continue;
    if (row.dataset.lfPlace !== place) {
      // A push in one posture says nothing of where the row stands in the other.
      pushes.delete(row);
      row.dataset.lfPlace = place;
    }
  }
}

// Phase 3: Packing reads every row's size, prepares pin obstacles and solves every row's
// final seat in one shared held-and-arrival order.
function solveSeating(
  reads: readonly Read[],
  keeping: ReadonlyMap<HTMLElement, Seating>,
  context: PassContext,
) {
  const {
    windowX,
    windowY,
    holding,
    bands,
    shell,
    pinInset,
    railInner,
    documentScrolls,
  } = context;
  // Position comes directly from the target reading, independently of the row's previous
  // spot. A kept row stands as its record read it, where the scroll since has carried it.
  const placed: PlacedRow[] = reads.filter(shownRead).map((read) => {
    const seating = keeping.get(read.row);
    if (seating) {
      const dx = seating.frame.x - windowX + (seating.moved?.x ?? 0);
      const dy = seating.frame.y - windowY + (seating.moved?.y ?? 0);
      return {
        key: read.row,
        rect: shifted(seating.home, dx, dy),
        held: false,
        came: came.get(read.row),
        pushed: pushes.get(read.row),
        read,
        kept: seating,
        dx,
        dy,
      };
    }
    const box = read.row.getBoundingClientRect();
    seatedFaces.set(read.row, { width: box.width, height: box.height });
    return {
      key: read.row,
      rect: {
        left:
          read.place === "pin" ? read.extent.right - pinInset - box.width : railInner,
        right:
          read.place === "pin" ? read.extent.right - pinInset : railInner + box.width,
        top: read.top,
        bottom: read.top + box.height,
      },
      // Keep a seat the user is holding. Focus moving into a carried row could hold
      // its stale seat before the pass has checked it.
      held:
        pushes.has(read.row) &&
        holding.has(read.row) &&
        !standsBy.get(read.row)?.carried,
      came: came.get(read.row),
      pushed: pushes.get(read.row),
      read,
    };
  });
  // Read retained pin footprints once for their posture solver. The shared seating
  // order retains held rows before either posture takes any remaining room.
  for (const entry of placed) {
    const stands =
      entry.read.place === "pin" && entry.held && standsNow(entry.read.row);
    if (!stands) continue;
    const width = entry.rect.right - entry.rect.left;
    const height = entry.rect.bottom - entry.rect.top;
    entry.holding = {
      left: stands.right - width,
      right: stands.right,
      top: stands.top,
      bottom: stands.top + height,
    };
  }
  pinSeating(placed, { bands, shell, pinInset, documentScrolls });
  // A record no row of this pass seats is dropped with its row's seat.
  const taken = new Set(placed.map(({ key }) => key));
  for (const row of seatings.keys()) if (!taken.has(row)) seatings.delete(row);
  const occupied = new Footprints();
  // One held-and-arrival order owns both postures. A posture solver produces its final
  // rectangle once; later rows avoid it rather than translating an earlier clear seat.
  for (const entry of inSeatingOrder(placed)) {
    const { kept: seating, dx = 0, dy = 0 } = entry;
    if (seating) {
      // Seated from its record, the scroll and its subject's move since carrying what it
      // read.
      const scroll = { x: seating.frame.x - windowX, y: seating.frame.y - windowY };
      const pin =
        seating.pin &&
        (dx || dy
          ? shiftedPin(seating.pin, scroll, seating.moved ?? undefined)
          : seating.pin);
      entry.pin = pin && { ...pin, folded: standsFolded(entry.key) };
      entry.fold = seating.fold;
    }
    entry.home = entry.rect;
    occupied.add(seatEntry(entry, occupied, shell));
  }
  return { placed, taken };
}

// Phase 4: Evaluates pin visibility after seating, records state for future passes,
// writes carrier and row coordinates together, and notifies listeners.
function writeLayout(
  placed: readonly PlacedRow[],
  taken: ReadonlySet<HTMLElement>,
  context: PassContext,
) {
  const { windowX, windowY, checked, outsideWindow, holding, documentScrolls } =
    context;
  // A push says where a seated row stands, so a row that no longer stands has none.
  for (const row of pushes.keys()) if (!taken.has(row)) pushes.delete(row);
  // What the next pass may seat this row from without reading it (`seatings`), where the
  // row is one that keeps a record: a record read afresh this pass, or the one it kept.
  const recordSeating = (entry: PlacedRow, withheld: boolean) => {
    const { key: row, read } = entry;
    const keeps =
      documentScrolls &&
      !holding.has(row) &&
      !withheld &&
      read.scroller === pageScroller &&
      !read.carrier &&
      !read.cuts.length;
    if (!keeps) seatings.delete(row);
    else if (!entry.kept)
      seatings.set(row, {
        frame: { x: windowX, y: windowY },
        read,
        home: entry.home ?? entry.rect,
        pin: entry.pin ?? null,
        fold: entry.fold ?? null,
        band: entry.band!,
        pass,
        moved: null,
      });
  };
  // A pin seated beside its target can stand outside what its pane shows though the
  // target is inside it, so a seated pin is withheld by where it stands. Every pin is
  // read before any row is written: a read after a write lays the page out again, once
  // per row. A row seated from its record reads what the record read, where the scroll
  // since has carried it.
  const seated = placed.map((entry) => {
    const { key: row, rect, read, visualLeft, step = 0, push = 0 } = entry;
    const { dx = 0, dy = 0 } = entry;
    const now = (box: Box) => (dx || dy ? shifted(box, dx, dy) : box);
    const top = rect.top + push;
    const level = read.place === "pin" && Boolean(read.preformatted && read.words);
    const withheld =
      read.place === "pin" &&
      !shownWithin(read.view && now(read.view), now(read.extent), {
        top,
        bottom: rect.bottom + push,
        right: rect.right,
        level,
      });
    return {
      entry,
      row,
      rect,
      read,
      push,
      left: (visualLeft ?? rect.left) + step,
      top,
      level,
      withheld,
      subject: now(read.subject),
    };
  });
  for (const {
    entry,
    row,
    rect,
    read,
    push,
    left,
    top,
    level,
    withheld,
    subject,
  } of seated) {
    const carried = Boolean(entry.kept?.moved);
    if (carried && !outsideWindow(top, rect.bottom + push))
      afterScript(layoutMarginRows);
    pushes.set(row, push);
    if (read.place === "pin") withhold(row, withheld);
    const across = read.axes === "xy";
    const at = read.carrierPaint?.box;
    const fromTop = at ? at.top : -windowY;
    standsBy.set(row, {
      anchor: at ? read.carrier : null,
      across,
      top: top - fromTop,
      bottom: rect.bottom + push - fromTop,
      right: rect.right - (at ? (across ? at.left : 0) : -windowX),
      level,
      carried,
      subject: {
        top: subject.top - fromTop,
        left: subject.left - (at ? at.left : -windowX),
      },
    });
    recordSeating(entry, withheld);
    if (read.carrierPaint) {
      paintCarrier(read.carrierPaint);
      setStyle(row, "margin-left", layoutPx(left));
      setStyle(row, "margin-top", layoutPx(top));
      continue;
    }
    setStyle(row, "margin-left", layoutPx(left + windowX));
    setStyle(row, "margin-top", layoutPx(top + windowY));
  }

  readWindow = checked;
  document.dispatchEvent(new CustomEvent("lf-margin-layout"));
}

// A pass prepares fresh seats only where a row has no usable record (`seatings`).
// It still walks and packs every row, including rows carried from their records, and
// checks each seat for writes. That work grows with the page: after a page move, a
// wheel step that reaches a stale seat runs a pass over every row.
function layoutMountedRows(layer: Layer) {
  pass += 1;
  laidOutScrollX = scrollX;
  const context = createPassContext(layer);
  const { reads, keeping, geometry, crossed } = readRows(layer, context);
  writePostures(reads, keeping);
  const { placed, taken } = solveSeating(reads, keeping, context);
  const regions = readCarriersAndRegions(reads, keeping, layer.root, {
    bands: context.bands,
    shell: context.shell,
    stands: context.stands,
    railBeside,
  });
  arrangeLanesAndCarriers(layer, reads, regions);
  if (rows.size) geometry.add(document.body).add(context.main);
  for (const scroller of layer.lanes.keys()) geometry.add(scroller);
  watchGeometry(geometry, layer);
  covered = crossed;
  writeLayout(placed, taken, context);
}
