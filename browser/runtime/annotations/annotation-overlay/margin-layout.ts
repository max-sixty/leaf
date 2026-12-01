/* One geometry owner for the rows that stand in the margin or over the page.

   Every margin row lives in the chrome's margin layer, in document coordinates, so
   nothing Leaf draws is inserted into the page's content and nothing it
   draws moves that content. A row stands in one of two postures (`margin-placement.js`):
   in the rail, the strip beside `main` where the room there holds one, or as a pin over the
   page by its target, on the first seat touching it that covers no words, controls or
   media, and where none does, over the target itself (`pinSeating`). Hiding annotations
   reveals what a pin covers. User-held controls retain their seat.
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

   Rows follow scrolled content as every such box does (dom/css-anchors.js): the root lane is
   a zero-size box at the document origin, so the root scroll carries its rows; a row
   whose target scrolls inside a box short of the document, or stands under a sticky,
   fixed or absolute box, stands in a carrier anchored to what that box's scroll carries
   beside the target, or to the target itself, so the browser carries it through those
   scrolls and offsets too (`carrierFor`); and a bounded region's lane is a frame
   anchored to the region's scroller and cut at its edge, inside one such frame for each
   scroller around it. A row passes under the sticky headers and footers a page declares
   over its target, as the target's words do: its carrier stands in frames cut where
   they stand (dom/css-anchors.js, `headerLevels`), one run of them for each run of rows
   the same headers cut, so a pin whose target scrolls under a stuck toolbar takes none
   of the toolbar's presses. A row that quotes a passage follows its words, which a box
   inside the target can scroll, and is withheld as they leave its view (`wordsShown`).
   Remeasuring after a scroll writes the same insets for a row outside a carrier. A carrier's
   inset and its rows' margins are measured from the window, so a pass after a scroll
   writes new values, and `placeCarriedRows` relies on that write: it makes an engine
   that misplaced a carrier after a scroll inside a scaled box resolve its anchor again.
   Layout owners announce same-size view rearrangements with `lf-layout`; resize
   observation covers the target's layout siblings and ancestors, including a bounded
   region whose outer height stayed fixed.
   No row names a CSS anchor of its own: such dependencies made unrelated editor and
   chrome reads lay out every margin row again, even with unchanged page content. A
   carrier is one anchor for every row its scroller holds. So a change that moves the
   page moves the root lane's rows by the pass's writes, not by carriers anchored to the
   blocks they stand by: Chromium 158 lays out every anchored fixed or absolute box again
   on each layout of the document, whatever changed, so a carrier for each section
   would add its cost to every layout of the page, as each keystroke into a field
   brings.
   Rows whose targets scroll with
   the document stand in the root lane; each
   bounded reading region (one whose body scrolls on its own) gets a lane of its own,
   cut to what that region shows, and across to the rail for a bounded block in the
   column's flow. A target or its rendered part leaving
   withholds the row before the next paint; layout withholds it when its region or a
   closed box (`closedOver`, such as a closed disclosure, unchosen tab, or hidden deck
   card) hides it.

   A control carries its label as a native descendant. This owner chooses its place
   before CSS reveals it and clears that readiness while the label is inactive, so a
   later reveal reads the room afresh. Label offsets use the control's padding box,
   the containing block for absolute descendants, rather than its border-box origin.

   Visibility reads `shownParts`, not the target's raw client rect: a project may set
   `display: contents` while its rendered descendants remain usable, and a collapsed
   target has no rendered part to offer. */
import { LENT_REACH_STOP, TAB_STOP } from "../../dom/control-selectors.js";
import { onCurrentLocation } from "../../dom/focus.js";
import { blockControlBoxes } from "../../records/block-controls.js";
import { contentsRects } from "../../lib/shown-box.js";
import { afterScript } from "../../base/rendering.js";
import { cancelRender, nextRender, sizeObserver } from "../../lib/frame-pass.js";
import {
  clippedContents,
  clippedRect,
  inWindow,
  scrolledBox,
  scrollsContent,
  shellRight,
  shownBand,
  shownExtent,
  shownParts,
  shownWindow,
  stuckShift,
} from "../../dom/geometry.js";
import {
  closedOver,
  eachRenderedChild,
  eachRenderedElement,
  isText,
  openRoot,
  skipped,
  skipper,
  composedParentNode,
  renderedParent,
  renderedUnder,
  upFrom,
  closestAcross,
} from "../../lib/shadow-tree.js";
import { scrollerFor } from "../../readings/reading-regions.js";
import { boundedBlockOf } from "../../readings/bounds.js";
import { pageScroller } from "../../dom/scrolling.js";
import { hearScrollsIn, watchScrollEnds, watchScrolls } from "../../dom/arrivals.js";
import { layoutBox, pageDocument } from "../../readings/passages.js";
import {
  Footprints,
  arrivals,
  inSeatingOrder,
  packRow,
  rowPlacement,
  seatRow,
  seatsBy,
  shiftedPin,
} from "./margin-placement.js";
import { clamp, clippingAxes, overlaps, shifted, union } from "../../dom/rect.js";
import {
  passageBoxes,
  targetRange,
  targetSegments,
} from "../../readings/resolved-target.js";
import { proseMeasure, proseRect, railStands } from "../../readings/content-layout.js";
import { layoutPx, inlineStyle } from "../../lib/keeps.js";
import { move } from "../../dom/dom-move.js";
import { objectIds } from "../../base/ids.js";
import { offerActionElement } from "../../lib/controls.js";
import { LAYOUT } from "../../lib/widget-events.js";
import { registry } from "../../state/registry.js";
import { visibleTargetParts } from "../../readings/visible-target-parts.js";
import {
  anchorBox,
  anchorFor,
  anchorElement,
  anchorHolder,
  anchorReading,
  carriedAnchor,
  cutFrames,
  headerLevels,
  nameAnchor,
  scrollMisplacesAnchors,
  scrollsWith,
} from "../../dom/css-anchors.js";
import { inChrome } from "../../base/ui-marks.js";

import type { Box } from "../../base/box.js";
import type { ResolvedTarget } from "../../readings/resolved-target.js";
import type { Anchor, CutLevel } from "../../dom/css-anchors.js";
import type { ClipCache } from "../../dom/geometry.js";
import type { CompleteUnion } from "../../../types/contract.js";
import type { Pin } from "./margin-placement.js";

type Fold = {
  able: () => boolean;
  controls: () => number;
  open: () => boolean;
  changed: () => void;
};
type RowOptions = {
  anchor: () => Element | null;
  point: () => Element | null;
  passage: () => ResolvedTarget | null;
  order: number;
  fold: Fold;
};
type Layer = {
  root: HTMLElement;
  projection: HTMLElement;
  lanes: Map<Element, HTMLElement>;
  sizes: ResizeObserver;
};
type HeaderLevel = ReturnType<typeof headerLevels>[number];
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
  carrierStand: { box: DOMRect; reading: ReturnType<typeof anchorReading> } | null;
  carrierPaint: {
    node: Element;
    box: DOMRect;
    reading: ReturnType<typeof anchorReading>;
  } | null;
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
type Band = { top: number; bottom: number };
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
const targetBox = (target: Element) => shownParts(target)[0] ?? target;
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

const GAP = 4;
// Leaf's own surfaces in and over the page, which no seat reads and no row stands by: the
// chrome, and the key hints command hints lend into a widget (`.lf-binding-seat`), which
// take no part in its flow (surfaces.css).
const SURFACES = ".lf-chrome, .lf-binding-seat";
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

// A row whose target scrolls inside a box short of the document stands in a carrier: a
// fixed box anchored to an element that box's scroll carries (`carriedAnchor`), so the
// browser moves the row with every scroll around its target, in the frame that scrolls
// it. Where a sticky, fixed or absolute box stands between the target and that scroll,
// or a sticky or fixed box holds a target only the document scrolls, the carrier is
// anchored to the target itself (`carrierAnchor`). Rows share carriers by anchor and
// axis set, never one per row: an anchor every row named made each layout pass revisit
// every target. A rail row moves with the column, not with its region's sideways
// scroll, so its carrier follows its anchor's block axis alone and stands across the
// page where the window holds it. A box follows only its default anchor through a
// scroll, not a second anchor `anchor()` names, so the column cannot carry it across;
// the document scrolls sideways only on a page wider than the window, which the render
// check refuses, and the pass that scroll brings places it again.
// A carrier holds one run of consecutive rows, so rows keep document order across
// carriers; a second run on the same anchor takes a second carrier. Carriers are kept
// by what holds them, a lane or the frames a header cuts, so a row never takes over a
// carrier another holder's withheld row keeps.
const carriers = new Map<
  Element,
  Map<Anchor, { xy: HTMLElement[]; y: HTMLElement[] }>
>(); // holder → anchor → its carriers by axes
const carrierDirections: readonly ("xy" | "y")[] = ["xy", "y"];
const carrierAxes = new WeakMap<Element, "xy" | "y">();
function carrierFor(holder: Element, anchor: Anchor, axes: "xy" | "y", run: number) {
  let byAnchor = carriers.get(holder);
  if (!byAnchor) carriers.set(holder, (byAnchor = new Map()));
  let held = byAnchor.get(anchor);
  if (!held) byAnchor.set(anchor, (held = { xy: [], y: [] }));
  let carrier = held[axes][run];
  if (!carrier) {
    carrier = document.createElement("div");
    carrier.className = "lf-ui lf-margin-carrier";
    carrierAxes.set(carrier, axes);
    held[axes][run] = carrier;
  }
  return carrier;
}
const isCarrier = (node: Element | null) =>
  node?.classList.contains("lf-margin-carrier");
// Each run of rows the same headers cut stands in one chain of frames cut where those
// headers stand (`headerLevels`), keyed by the lane and the cuts, its innermost frame
// holding the run's carriers.
const idOf = objectIds();
const cutFramesByKey = new Map<string, HTMLElement[]>(); // lane id + cut key → innermost frame of each run
const chains = new WeakMap<HTMLElement, { level: HeaderLevel; frame: HTMLElement }[]>(); // innermost frame → its chain, outermost first
const outerFrame = new WeakMap<Element, HTMLElement>(); // innermost frame → outermost
const makeCutFrame = () => {
  const frame = document.createElement("div");
  frame.className = "lf-margin-cut";
  return frame;
};
function cutRun(
  lane: HTMLElement,
  read: { cutKey: string; cuts: [HeaderLevel, ...HeaderLevel[]] },
  run: number,
) {
  const key = `${idOf(lane)}|${read.cutKey}`;
  let held = cutFramesByKey.get(key);
  if (!held) cutFramesByKey.set(key, (held = []));
  const prior = held[run];
  const chain = cutFrames(
    read.cuts,
    (prior ? (chains.get(prior) ?? []) : []).map(({ frame }) => frame),
    makeCutFrame,
  );
  let inner = chain[0].frame;
  for (const pair of chain) inner = pair.frame;
  if (prior && prior !== inner) chains.delete(prior);
  held[run] = inner;
  chains.set(inner, chain);
  outerFrame.set(inner, chain[0].frame);
  return inner;
}
// The lane a box of the margin stands in: itself, or the lane holding its frames.
const laneOf = (box: Element | null, layer: Layer) => {
  for (let at = box; at; at = at.parentElement) {
    if (at === layer.root) return layer.root;
    for (const lane of layer.lanes.values()) if (at === lane) return lane;
  }
  return layer.root;
};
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

// Every actual scrollport, including an inner table and a shadow root's scroller.
// Reading-region identity decides the clip lane, not which ancestors can move words.
function scrollSources(node: Node) {
  const sources: Element[] = [];
  for (
    let at = renderedParent(node);
    at && at !== pageScroller;
    at = renderedParent(at)
  ) {
    if (scrollsContent(at)) sources.push(at);
  }
  return sources;
}

// What a row for `subject` stands in a carrier anchored to, or null for a row the root
// lane's document coordinates carry: the subject's own box where something between it
// and its innermost scroller is sticky, fixed or absolute, else what that scroller's
// scroll carries beside it. A row in a bounded region always has a carrier, since its
// lane is a frame the region's scroll does not carry. The document's scroll carries an
// absolute box with everything else, so there only a sticky or fixed one parts a row
// from the root lane. A row quoting a passage follows its words, which a box inside the
// target can scroll, so the words are its subject, and a carrier for them is anchored to
// them (`anchorFor`).
//
// A row takes a carrier only where the root lane can't carry it. Layout moves the root
// lane in the task that scrolls the document, but a carrier only as the next frame
// renders, so until then a script reading the row's box or hit-testing it finds it where
// it stood (`paintedBox`). Painting and the user's presses are right either way, so what the root
// lane buys is a row scripts, Playwright's actions and probes find where it is drawn.
// Rejected: a carrier anchored to every passage's words, which in
// Chromium and WebKit also carried a row through a transform moving its words while the
// transform ran. A row in the root lane trails such a transform, as a row on an element
// does, and both are placed again once a CSS transition or animation ends
// (`subjectMoved`). A Web Animations motion (`element.animate`) fires no end event, so
// rows on what it moves wait for the next pass its owner brings.
const stuckOrFixed = (node: Node) => {
  let at: Node | null = isText(node) ? renderedParent(node) : node;
  for (; at instanceof Element; at = renderedParent(at))
    if (/^(sticky|fixed)$/.test(getComputedStyle(at).position)) return true;
  return false;
};
function carrierAnchor(subject: Element | Text, scroller: Element): Anchor | null {
  const inner =
    scrollSources(subject)[0] ?? (scroller === pageScroller ? null : scroller);
  const own = () =>
    isText(subject) ? anchorFor(subject) : anchorElement(targetBox(subject));
  if (!inner) return stuckOrFixed(subject) ? own() : null;
  if (isText(subject) || !scrollsWith(subject, inner)) return own();
  return carriedAnchor(inner) ?? own();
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
    scroller = scrollerFor(upFrom(block));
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
export const railStandsBeside = (target: Element) =>
  Boolean(layer) && railStands(marginColumn()) && railBeside(scrollerFor(target));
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
  if (!layer || !railStandsBeside(target)) return null;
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
// the first (`pinSeating`).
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
// (`pinSeating`): the outermost box from the words out to the target that every scroll
// moving them moves too. A box that scrolls them past its own edges, or a sticky, fixed
// or absolute one, moves them as nothing outside it does, so the walk takes no box past
// it: it stops short of the first, and at the second. Words standing directly in a box
// that scrolls them have none.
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
// at its right edge (`pinSeating`): a passage's level with its line, the block's own
// above its top-right corner. `at` is the box holding a passage's words, or the
// target of a row about the block itself: preformatted where it keeps its spaces and
// either doesn't wrap its lines or stands in a <pre>, whose lines the reading face
// wraps only where they run past the block (reading.css, `pre`). Other text that keeps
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

// The layer's root lane, where rows whose targets scroll with the document stand, and one
// lane per bounded reading region, keyed by the box that scrolls it. A scroll anywhere
// but the document's may take a target out of view or bring it back, so it is heard once,
// here, rather than per lane: a table or a board scrolled sideways is no lane of its own.
export function mountMarginLayer(root: HTMLElement, projection: HTMLElement) {
  layer = { root, projection, lanes: new Map(), sizes: sizeObserver(layoutMovedPage) };
  seatings.clear();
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
  watchScrollEnds(placeCarriedRows);
}

// A scroll inside a scaled box carried the rows whose carriers it moves away from their
// words in some engines (dom/css-anchors.js, `scrollMisplacesAnchors`), so the pass places
// them again once it ends.
function placeCarriedRows(box: Element) {
  const carries = [...carriers.values()].some((byAnchor) =>
    [...byAnchor.keys()].some((anchor) => renderedUnder(anchorHolder(anchor), box)),
  );
  if (carries && scrollMisplacesAnchors(box)) scheduleMarginLayout();
}

// A row's face redrawn. The projection draws a row whenever what it shows changes, and a
// seat reads a face only through its size and the controls it holds, so controls put in or
// taken out bring a pass, and a changed attribute or text brings one only where the face
// no longer measures the size the last pass seated it at (`seatedFaces`). Either is a
// change to that row alone, which drops its record (`seatings`). A face can be redrawn
// and laid out in one task, as an immediate contribution update flushes the layout
// (host/application.js), before these records are delivered, so a pass first hears the ones
// still waiting (`takeFaceRecords`). The pass's own writes to its rows are taken back at its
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
// box's style is heard as any other restyle.
//
function heardPage(records: MutationRecord[]) {
  const page = records.filter((record) => !onSurface(record.target));
  if (
    page.some(
      (record) =>
        record.type === "attributes" ||
        (record.target instanceof Element && wantedGeometry.has(record.target)) ||
        covered.has(record.target.getRootNode()),
    )
  )
    afterScript(layoutMovedPage);
  // Each row climbs once from its target and its anchor, rather than asking of every
  // moved node whether it holds them: a first paint moves a node per widget.
  const moved = new Set<Node>(
    page
      .flatMap((record) => [...record.removedNodes, ...record.addedNodes])
      .filter((node) => node instanceof Element),
  );
  if (!moved.size) return;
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
}
const pageChanges = new MutationObserver(heardPage);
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

// A bounded region's lane is the innermost of the frames its region is cut by
// (`cutFrames`), each a lane box too, so the lane holding the pointer or focus rises
// through every frame around it (annotation-chrome.css).
const laneFrames = new Map<
  HTMLElement,
  { root: HTMLElement; frames: { level: CutLevel; frame: HTMLElement }[] }
>(); // lane → its frames, outermost first, itself last
const makeLaneFrame = () => {
  const frame = document.createElement("div");
  frame.className = "lf-margin-lane";
  return frame;
};
function laneFor(scroller: Element, layer: Layer) {
  if (scroller === pageScroller) return layer.root;
  let lane = layer.lanes.get(scroller);
  if (!lane) {
    lane = makeLaneFrame();
    // Keep every materialized lane beside the root margin layer, before the native
    // foreground whose key chips may anchor to these rows.
    layer.root.after(lane);
    layer.lanes.set(scroller, lane);
  }
  return lane;
}

const EVERYWHERE = {
  left: -Infinity,
  top: -Infinity,
  right: Infinity,
  bottom: Infinity,
};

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

// The boxes a pin's target is drawn in: one per line for a run of text, so the room at the
// end of the line it ends on is seen as room rather than as part of its extent.
function partsOf(target: Element) {
  return shownParts(target)
    .flatMap((part) => [...part.getClientRects()])
    .filter((box) => box.width && box.height);
}

// What a pin keeps off across a band of the page (`cover`): every run of words, as far
// as the boxes holding it show it (a word clipped to nothing for a screen reader alone,
// as `.lf-quiet` is, covers nothing), each box that paints what no text node says (an
// image, a drawing, a widget's shadow tree), and every control, which `controls` also
// lists, since a pin with no clear seat may stand over words but not over a control a
// press would then miss. A box's fill, rule or shadow is not cover: a pin over the empty
// part of a card hides nothing. The target, and a box that holds it, are not ones to
// avoid, since the pin stands on them. The walk leaves any subtree whose box misses the
// band, and finds the children that meet it in an index the pass shares (`childIndex`),
// so a long page costs each pin what lies near its target.
//
// Anything the keyboard can reach is a control, so a package need declare nothing, but
// for the stop dom/reach.js lends a box so the keyboard can reach and scroll what it holds,
// which makes nothing there a press (dom/control-selectors.js, `LENT_REACH_STOP`): a pin on
// a code block's line stands by that line. A control the runtime stands over a block
// from chrome, out of the walk's reach, is one too, at rest as when it shows
// (records/block-controls.js, `blockControlBoxes`), so no pin stands on Copy.
// Every covered box counts as the part its own scrollers show, short of the one that
// scrolls the pin (`stop`): a pin can take no press from a control nobody can see, as a
// pane body's options scrolled behind the pane's footer, but a control scrolled with the
// pin counts whole, so the pane's scroll never moves the pin's seat.
//
// It also answers whether another block stands at a seat (`beside`): a shown box that
// is not the target's, does not hold it, and is not a run of words, since an inline
// box spans the empty ends of its lines and its words are cover already. A pin in a
// neighbour's box reads as the neighbour's even over its empty padding, as a card's pin
// in the gap between board columns reads as the next column's card (`seatsBy`). Only
// the boxes a seat meets are read further, so the walk costs one rect per element.
const OPAQUE = "img, svg, canvas, video, iframe, object, embed";
const CONTROL = `:is(${TAB_STOP}):not([${LENT_REACH_STOP}])`;

// Every control that paints inside a shadow host: the rendered tree beneath it, through
// its shadow trees and whatever their slots are assigned, forwarded slots included.
function controlsIn(host: Element) {
  const found: Element[] = [];
  const visit = (el: Element) =>
    eachRenderedElement(el, (node) => {
      if (node.matches(CONTROL)) found.push(node);
      visit(node);
    });
  visit(host);
  return found;
}

// The nodes `node` draws as its children (`eachRenderedChild`), which `childIndex` reads
// once a pass for each parent a seat's walk comes down through.
function drawnChildren(node: Node): Node[] {
  const children: Node[] = [];
  eachRenderedChild(node, (child) => void children.push(child));
  return children;
}
// What a seat's walk reads of each parent's children, once per layout pass for every pin
// (`coverIn`): each run of words' line boxes, and each element's box, leaving out the
// chrome and skipped content. Pins seat one after another with no write between, so the
// boxes hold for the whole pass. A walk that read every child's box for each pin would
// cost pins × the page; the index costs each parent's children once, and a pin a search
// for the children its band meets. Children stand sorted by their tops, so those from the
// first to start below the band's foot all miss it, and a tree holding the lowest bottom
// over each run of them skips every run that ends above the band's top, however the page
// lays them out: a tall early sibling, such as a sidebar beside the rest, costs one more
// child per band rather than every child before the band. A child with no box, such as
// a `display: contents` wrapper, spans what it draws (`drawnSpan`), so it meets only
// the bands that reach that. A sticky box is read where it is
// drawn and where it stands in its own place (`stuckShift`), and meets a band either
// reaches: the walk reads it at its own place unless it holds the target.
type Shift = { x: number; y: number };
type Child =
  | { node: Text; order: number; box: Box; lines: DOMRect[]; span: Box }
  | {
      node: Element;
      order: number;
      box: DOMRect;
      lines: null;
      span: Box;
      shift: Shift | null;
    };

// What a boxless element draws, through each boxless descendant, as one span, or null
// where it draws nothing: its words' line boxes and its boxed descendants', each sticky
// one where it is drawn and where it stands in its own place, as `childIndex` reads them.
// The caller has asked `skipped` of `node`, and a child of a box that draws none skips
// only where that box does, so the walk below asks it of nothing: asked of a boxless
// element, it climbs every ancestor.
function drawnSpan(node: Element): Box | null {
  // One that displays nothing draws nothing, whatever it holds, such as a widget's
  // controls for a layout the page isn't in.
  if (getComputedStyle(node).display === "none") return null;
  const parts: Box[] = [];
  eachRenderedChild(node, (child) => {
    if (child instanceof Text) {
      if (!child.data.trim()) return;
      const box = union(contentsRects(child));
      if (box) parts.push(box);
      return;
    }
    if (!(child instanceof Element) || child.matches(SURFACES)) return;
    const box = child.getBoundingClientRect();
    if (!box.width && !box.height) {
      const inner = drawnSpan(child);
      if (inner) parts.push(inner);
      return;
    }
    const moved = stuckShift(child);
    parts.push(moved.x || moved.y ? union([box, shifted(box, moved.x, moved.y)]) : box);
  });
  return parts.length ? union(parts) : null;
}
function childIndex() {
  const read = new Map<
    Element,
    { sized: Child[]; tops: number[]; lowest: Float64Array; leaves: number }
  >();
  const index = (children: Iterable<Node>) => {
    const sized: Child[] = [];
    let order = 0;
    for (const node of children) {
      order += 1;
      if (node instanceof Text) {
        if (!node.data.trim()) continue;
        const lines = contentsRects(node);
        const box = union(lines);
        if (box) sized.push({ node, order, box, lines, span: box });
        continue;
      }
      // The walk reaches what a surface holds only through the surface.
      if (!(node instanceof Element) || node.matches(SURFACES)) continue;
      if (skipped(node)) continue;
      const box = node.getBoundingClientRect();
      const moved = stuckShift(node);
      const shift = moved.x || moved.y ? moved : null;
      if (box.width || box.height) {
        sized.push({
          node,
          order,
          box,
          lines: null,
          span: shift ? union([box, shifted(box, shift.x, shift.y)]) : box,
          shift,
        });
        continue;
      }
      // A child that draws no box, such as a `display: contents` wrapper, stands where
      // what it draws stands, so it meets only the bands that reach that; one that draws
      // nothing meets none.
      const drawn = drawnSpan(node);
      if (drawn) sized.push({ node, order, box, lines: null, span: drawn, shift });
    }
    sized.sort((a, b) => a.span.top - b.span.top);
    // A binary tree over the sorted children: leaf `leaves + i` holds child i's bottom,
    // and every other node the lowest bottom beneath it.
    let leaves = 1;
    while (leaves < sized.length) leaves *= 2;
    const lowest = new Float64Array(2 * leaves).fill(-Infinity);
    sized.forEach(({ span }, i) => (lowest[leaves + i] = span.bottom));
    for (let node = leaves - 1; node > 0; node -= 1)
      lowest[node] = Math.max(lowest[2 * node]!, lowest[2 * node + 1]!);
    return { sized, tops: sized.map(({ span }) => span.top), lowest, leaves };
  };
  // The first index of an ascending list whose value is `past` a bound.
  const firstPast = (values: readonly number[], past: (value: number) => boolean) => {
    let low = 0;
    let high = values.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (past(values[middle]!)) high = middle;
      else low = middle + 1;
    }
    return low;
  };
  return (
    parent: Element,
    children: () => Iterable<Node>,
    band: Pick<Box, "top" | "bottom">,
  ) => {
    let held = read.get(parent);
    if (!held) read.set(parent, (held = index(children())));
    const { sized, tops, lowest, leaves } = held;
    const to = firstPast(tops, (top) => top >= band.bottom);
    const meeting: Child[] = [];
    // The children before `to` in the run node `at` covers, [start, end), that reach
    // below the band's top.
    const collect = (at: number, start: number, end: number) => {
      if (start >= to || lowest[at]! <= band.top) return;
      if (end - start === 1) meeting.push(sized[start]!);
      else {
        const middle = (start + end) >> 1;
        collect(2 * at, start, middle);
        collect(2 * at + 1, middle, end);
      }
    };
    collect(1, 0, leaves);
    return meeting.sort((a, b) => a.order - b.order);
  };
}

// A box that stands still in the window as the document scrolls past it: one fixed
// there. What it holds and what scrolls under it move apart with every scroll, so a pin
// reads the room in the one it stands in (`coverIn`), and the window bounds the seats of
// a pin in such a box, since no scroll brings any other into view.
function stillBox(target: Element) {
  let at: Element | null = target;
  for (; at; at = renderedParent(at)) if (inWindow(at)) return at;
  return null;
}

// `standing` is where the block controls stand (`blockControlBoxes`); `children` is the
// pass's index of what each parent holds.
function coverIn(
  root: Element,
  band: Pick<Box, "top" | "bottom">,
  target: Element,
  bands: ClipCache,
  stop: Element,
  standing: readonly DOMRect[],
  children: ReturnType<typeof childIndex>,
) {
  const cover: Box[] = [];
  const controls: Box[] = [];
  const boxes: { node: Element; box: Box; by: Shift }[] = [];
  const meets = (box: Box) => box.bottom > band.top && box.top < band.bottom;
  // What a sticky box holds is read where it is drawn and moved to the box's own place
  // by `by`, the sum of the shifts of the sticky boxes around it (`stuckShift`), so its
  // room is the same at every scroll. A sticky box holding the target moves with it, and
  // is read where it is drawn.
  const moved = (box: Box, by: Shift) =>
    by.x || by.y ? shifted(box, by.x, by.y) : box;
  const visit = (parent: Element, held: () => Iterable<Node>, by: Shift) => {
    const drawn = { top: band.top - by.y, bottom: band.bottom - by.y };
    for (const child of children(parent, held, drawn)) {
      if (child.lines) {
        for (const line of child.lines) {
          if (line.bottom <= drawn.top || line.top >= drawn.bottom) continue;
          const clipped = clippedContents(line, parent, bands, stop);
          const shown = clipped && moved(clipped, by);
          if (shown && shown.right - shown.left > 1 && shown.bottom - shown.top > 1)
            cover.push(shown);
        }
        continue;
      }
      const { node, box } = child;
      // A box standing still holds its own pins' room, not this one's.
      if (inWindow(node)) continue;
      const boxless = !box.width && !box.height;
      const holds = node !== target && renderedUnder(target, node);
      const at =
        child.shift && !holds
          ? { x: by.x + child.shift.x, y: by.y + child.shift.y }
          : by;
      if (!boxless && !holds && node !== target) boxes.push({ node, box, by: at });
      const control = node.matches(CONTROL);
      // A shadow tree is read whole as cover unless the pin stands on its host: the
      // walk crosses the target's own tree, as it crosses those of the hosts holding it.
      const sealed = node.shadowRoot !== null && node !== target;
      if (
        !boxless &&
        !holds &&
        (sealed || node.matches(OPAQUE) || control) &&
        node.checkVisibility()
      ) {
        const clipped = clippedRect(box, node, bands, stop);
        const shown = clipped && moved(clipped, at);
        if (shown) cover.push(shown);
        if (shown && control) controls.push(shown);
        // A widget's own buttons stand in its shadow tree, or are slotted into it, out
        // of the walk's reach.
        for (const inner of node.shadowRoot ? controlsIn(node) : []) {
          if (!inner.checkVisibility()) continue;
          const part = clippedRect(inner.getBoundingClientRect(), inner, bands, stop);
          if (part) controls.push(moved(part, at));
        }
        continue;
      }
      if (node instanceof SVGElement) continue;
      // The container can draw its own box while skipping its children, including
      // bare text which has no element to ask `skipped` of on the next step.
      if (getComputedStyle(node).contentVisibility === "hidden") continue;
      // A closed disclosure draws only its summary; reading the rest would force its
      // skipped content's layout (`skipped`).
      if (node instanceof HTMLDetailsElement && !node.open) {
        const summary = node.querySelector(":scope > summary");
        if (summary) visit(node, () => [summary], at);
        continue;
      }
      visit(node, () => drawnChildren(node), at);
    }
  };
  visit(root, () => drawnChildren(root), { x: 0, y: 0 });
  for (const box of standing)
    if (box.width && meets(box)) {
      cover.push(box);
      controls.push(box);
    }
  const beside = (seat: Box) =>
    boxes.some(({ node, box, by }) => {
      if (
        !overlaps(moved(box, by), seat) ||
        getComputedStyle(node).display === "inline"
      )
        return false;
      if (renderedUnder(node, target) || !node.checkVisibility()) return false;
      const shown = clippedRect(box, node, bands, stop);
      return shown !== null && overlaps(moved(shown, by), seat);
    });
  return { cover, controls, beside };
}

// The rows the last pass stood folded (`seatRow`). This is the one reading of it: the
// projection presents a row folded by asking `standsFolded`, and a row's `fold.changed`
// tells it to ask again.
const folded = new WeakSet<Element>();
export const standsFolded = (row: Element) => folded.has(row);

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

function standFolded(row: HTMLElement, fold: Fold | null | undefined, on: boolean) {
  if (folded.has(row) === on) return;
  if (on) folded.add(row);
  else folded.delete(row);
  fold?.changed();
}

// Prepares each pin's seats and what they must keep off (`entry.pin`), which `seatEntry`
// seats in the shared seating order, avoiding the final rows and held labels already
// placed. A row this pass keeps from its record (`seatings`) is prepared already. The
// walk crosses the target's own shadow tree and those of the hosts holding it, so their
// words and controls bound its seat just as the document's do.
//
// A pin's seats, in the order it takes them, all touch its target (`seatRow`): just
// outside the target's top-right corner; for a run of text or a quoted passage, whose
// corner is its own words' rather than the block's, just after its last word, where a
// reader finishes it (each of these two only where no other block stands level with
// it, since a pin in a neighbour's box reads as the neighbour's, `seatsBy`); just
// inside the corner, on the
// target itself, or further down its right edge; then just above that inside seat,
// which keeps the inset from the window's edge, so a target as wide as the window
// still has room above it (a run of words' hangs off its top-right corner instead,
// where the pin's pointed foot meets it); and last just below its bottom-right
// corner, at the same inset, where nothing stands level with it under the target.
// Above and below come last because a pin there can read as the neighbouring block's,
// and above stands outside what a pane shows when the pane is scrolled to its target.
// Below is the one seat clear beside a full-width figure or keypad that sits right
// under a paragraph. A quoted passage's pin then tries the same seats by the block
// holding it (`passageBlock`), so it covers words only where the block's do too. A
// pin on a block of preformatted lines, a code block for one, has one seat instead, at
// the right edge of what shows of the block (`preformattedBlock`), where `seatRow`
// keeps it: a passage's level with its line, inside the block, and the block's own
// above its top-right corner, which keeps it apart from its lines' pins and clear of
// Copy.
//
// A row that can fold (its `fold.able()`, margin-projection.js) is seated at both sizes,
// which are worked out rather than read, since only the one it stands at is drawn:
// unfolded its face is two controls, folded one, and opened `fold.controls()`, each a
// square the row's height, beside the gaps and the focus ring's room the row keeps.
function pinSeating(
  rows: PlacedRow[],
  {
    bands,
    shell,
    pinInset,
    documentScrolls,
  }: { bands: ClipCache; shell: number; pinInset: number; documentScrolls: boolean },
) {
  // What every pin reads alike, read once the first pin is prepared.
  let shared: ReturnType<typeof readShared> | undefined;
  const readShared = () => {
    const shown = shownWindow({ viewport: "layout" });
    return {
      page: pageDocument(),
      shown,
      // A scrollable document can reveal seats beyond the viewport, but none above its
      // own top. A root whose overflow prevents user scrolling cannot, so its window
      // bounds the seats, as it does for a pin standing still in it (`stillBox`).
      rootBounds: (documentScrolls
        ? { top: pageScroller.getBoundingClientRect().top }
        : shown) as { left?: number; right?: number; top: number; bottom?: number },
      children: childIndex(),
      // Where the block controls stand (`blockControlBoxes`).
      standing: blockControlBoxes(),
    };
  };
  for (const entry of rows) {
    const { read } = entry;
    if (entry.kept) continue;
    if (read.place !== "pin") {
      standFolded(read.row, read.options.fold, false);
      entry.pin = null;
      // A rail row reads the page only level with itself, for a note it would cover.
      const around = entry.rect.bottom - entry.rect.top + GAP;
      entry.band = { top: entry.rect.top - around, bottom: entry.rect.bottom + around };
      continue;
    }
    shared ??= readShared();
    const { page, shown, rootBounds, children, standing } = shared;
    const { target, point, words, row, preformatted } = read;
    const height = entry.rect.bottom - entry.rect.top;
    const width = entry.rect.right - entry.rect.left;
    // A pin on preformatted lines stands at the right edge of what shows of their block
    // (`preformattedBlock`), kept there by `seatRow`: a passage's level with what shows
    // of its first line still in view (`wordsShown`), inside the block, and the block's
    // own above its top-right corner, outside it.
    const line = words && read.shownWords[0];
    const home = !preformatted
      ? entry.rect
      : {
          left: preformatted.right - pinInset - width,
          right: preformatted.right - pinInset,
          top: line
            ? (line.top + line.bottom - height) / 2
            : preformatted.top - GAP - height,
          bottom: line ? (line.top + line.bottom + height) / 2 : preformatted.top - GAP,
        };
    const fold = !preformatted && read.options.fold.able() ? read.options.fold : null;
    if (!fold) standFolded(row, read.options.fold, false);
    entry.fold = fold;
    const dimensions = fold ? { fold, style: getComputedStyle(row) } : null;
    const across = (count: number, style: CSSStyleDeclaration) =>
      count * height +
      (count - 1) * parseFloat(style.columnGap) +
      parseFloat(style.paddingRight);
    const wide = dimensions ? across(2, dimensions.style) : width;
    // A pin level with a pointed row keeps to that row, as a pin keeps to its target;
    // the row's boxes are read wherever it is drawn, a widget's shadow tree included,
    // since the walk below reads the room around the target, which is the document's.
    const parts = words ?? partsOf(point ?? target);
    // A passage's pin falls back to its block's own seats (`passageBlock`), which cover
    // nothing more often than the words' do, before it stands over words: the passage's
    // highlight already says which words it is about.
    const blockParts = read.block ? partsOf(read.block.node) : [];
    const block = read.block &&
      blockParts.length > 0 && {
        parts: blockParts,
        home: {
          left: read.block.box.right - pinInset - width,
          right: read.block.box.right - pinInset,
          top: read.block.box.top,
          bottom: read.block.box.top + height,
        },
      };
    const spans = [home, ...parts, ...(block ? [block.home, ...block.parts] : [])];
    const around = height + GAP;
    const band = {
      top: Math.min(...spans.map((box) => box.top)) - around,
      bottom: Math.max(...spans.map((box) => box.bottom)) + around,
    };
    entry.band = band;
    // Only what scrolls with the pin is read: on the page, all of it, what stands beside
    // `main` included; in a pane, the pane's own content. The pane's
    // header, standing still above it, would enter the band as the pane scrolled the
    // target up to it, and seat the pin differently at that scroll. So a pin on the
    // page reads nothing standing still in the window, and one in such a box reads only
    // that box, where the window shows it (`stillBox`).
    const stop = read.scroller;
    const still = stillBox(target);
    const room = coverIn(
      still ?? (stop === pageScroller ? page : stop),
      band,
      target,
      bands,
      stop,
      still ? [] : standing,
      children,
    );
    const { cover, controls } = room;
    const end = parts.at(-1);
    const inline =
      Boolean(words) ||
      (!point &&
        end !== undefined &&
        target instanceof HTMLElement &&
        getComputedStyle(target).display.startsWith("inline"));
    const floor = Math.max(home.bottom, ...parts.map((part) => part.bottom));
    // Only those wholly within half the scroller's height of the words, so the pin is on
    // screen whenever its words stand mid-screen, though they are deep in a long
    // paragraph or pane.
    const reach = (stop === pageScroller ? innerHeight : stop.clientHeight) / 2;
    const near = (seat: Box) =>
      seat.top >= Math.min(...parts.map((part) => part.top)) - reach &&
      seat.bottom <= Math.max(...parts.map((part) => part.bottom)) + reach;
    const seatsAt = (size: number) => {
      const seats = seatsBy(parts, home, inline, Boolean(words), room, size, GAP);
      if (!block) return seats;
      const extra = seatsBy(block.parts, block.home, false, false, room, size, GAP);
      return {
        ...seats,
        after: [
          ...seats.after,
          ...[...extra.before, extra.home, ...extra.after].filter(
            (seat) => seat && near(seat),
          ),
        ],
      };
    };
    const within: { left?: number; right?: number; top: number; bottom?: number } =
      still
        ? shown
        : stop === pageScroller
          ? rootBounds
          : // A pin in a pane is seated inside all it scrolls through, so its seat is
            // the same at every scroll.
            scrolledBox(stop as HTMLElement);
    // A board or table can clip the target across without owning its reading region.
    // Seat only in the room it shows; otherwise the seat can leave the scroller and
    // targetShown withholds an otherwise reachable action.
    const clipped = clippedRect(EVERYWHERE, target, bands, stop);
    entry.pin = {
      held: entry.holding ?? null,
      came: entry.came,
      seats: preformatted ? { before: [], home, after: [] } : seatsAt(wide),
      level: Boolean(preformatted),
      floor,
      // A passage's own words count twice, so a pin with no clear seat covers its
      // neighbours' words before the ones it is about.
      cover: words ? [...cover, ...words] : cover,
      controls,
      folds: dimensions && {
        seats: seatsAt(across(1, dimensions.style)),
        open: across(dimensions.fold.controls(), dimensions.style),
      },
      folded: folded.has(row),
      bounds: {
        left: Math.max(within.left ?? 0, clipped?.left ?? 0) + pinInset,
        right: Math.min(within.right ?? shell, clipped?.right ?? shell) - pinInset,
        top: Math.max(within.top, clipped?.top ?? -Infinity),
        bottom: Math.min(within.bottom ?? Infinity, clipped?.bottom ?? Infinity),
      },
    };
  }
}

// Seats `entry` among the footprints `occupied` holds, those of the rows seated before
// it, and answers the footprint it takes. A rail row is pushed down past them; a pin
// takes the first seat that suits it (`entry.pin`), which becomes its rect.
function seatEntry(entry: PlacedRow, occupied: Footprints, shell: number) {
  const { pin } = entry;
  if (!pin) {
    // A widened rail steps back from the shell before collision solving, so the
    // occupied rectangle is exactly the one the stylesheet will paint.
    entry.step = Math.min(0, shell - entry.rect.right);
    const rect = shifted(entry.rect, entry.step, 0);
    entry.push = packRow({ ...entry, rect }, GAP, occupied);
    return shifted(rect, 0, entry.push);
  }
  const { rect, folded: on } = seatRow(pin, { gap: GAP, occupied });
  // An open folded row is wider than its one-control seat. Keep the toggle at that
  // seat's right edge while the options spread to its left. Whether it stands open is
  // the face the fold presents (`fold.open()`), not the one the row wears now: a row
  // this pass folds was drawn with its peers inline.
  entry.visualLeft =
    on && entry.fold?.open()
      ? rect.right - (entry.rect.right - entry.rect.left)
      : rect.left;
  entry.rect = rect;
  entry.push = 0;
  if (entry.fold) standFolded(entry.read.row, entry.fold, on);
  return rect;
}

// A pass for a change that may have moved the page.
function scheduleMarginLayout() {
  pageMoved = pass;
  scheduleRowLayout();
}
// A pass for a change to the rows alone, which reads again only the rows whose records
// that change dropped (`seatings`).
function scheduleRowLayout() {
  if (pending) return;
  pending = nextRender(layoutMarginRows);
}
// Whether a row stands where the page doesn't show its target until the target is drawn
// (`skippedUntilDrawn`) or the closed box round it opens (lib/shadow-tree.js,
// `closedOver`), which a stylesheet may lay out unseen. Opening the box changes its
// `hidden` or `open`, which the page's observer hears (`heardPage`). A row's pointed
// line or quoted words can also sit inside a closed box while its anchor target itself
// is drawn, as when the target is a closed `<details>` or a section holding one.
const unshown = (target: Element, options?: RowOptions) => {
  if (skippedUntilDrawn(target) || Boolean(closedOver(target))) return true;
  const subject = options && (options.point() ?? wordsStart(options));
  return Boolean(subject && closedOver(subject));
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
  anchors.delete(row);
  withheldRows.delete(row);
  pushes.delete(row);
  folded.delete(row);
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
  extent: Box | null,
  stands: {
    top: number | undefined;
    right?: number;
    bottom?: number;
    level?: boolean;
  } | null,
  bands: ClipCache,
) => shownWithin(targetView(target, bands), extent, stands);
// What the target's scrollers leave of the window across it, or null where no part of it
// is drawn there (`targetShown`), read once for a row and asked again of its seat.
function targetView(target: Element, bands: ClipCache) {
  const shown = (part: Element) =>
    clippedRect(part.getBoundingClientRect(), part, bands, pageScroller);
  if (!visibleTargetParts(target).some(shown)) return null;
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
      [...carriers.values()].some((byAnchor) =>
        [...byAnchor.values()].some((held) => held.y.length),
      )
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
      if (!withheld && subjectMoved(row, subject)) {
        scheduleMarginLayout();
        return;
      }
      // The row's own box is not read: a carried row's box is read a frame late
      // after a scroll, which is not where it is painted.
      const now = withheld ? null : standsNow(row);
      const stands = now && (row.dataset.lfPlace === "pin" ? now : { top: now.top });
      const extent = start
        ? union(wordsShown(words, start, bands, pageScroller))
        : shownExtent(target);
      if (targetShown(target, extent, stands, bands) === withheld) {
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
// The pass for a change the page's observers heard, which may have moved the page.
function layoutMovedPage() {
  pageMoved = pass;
  layoutMarginRows();
}

// A pass prepares fresh seats only where a row has no usable record (`seatings`).
// It still walks and packs every row, including rows carried from their records, and
// checks each seat for writes. That work grows with the page: after a page move, a
// wheel step that reaches a stale seat runs a pass over every row.
function layoutMountedRows(layer: Layer) {
  pass += 1;
  laidOutScrollX = scrollX;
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
  const keptSeating = (row: HTMLElement, options: RowOptions) => {
    const seating = holding.has(row) ? null : seatings.get(row);
    if (!seating || seating.pass > pageMoved) return seating;
    const { read, frame } = seating;
    const subject = read.point ?? read.anchor;
    if (
      !subject.isConnected ||
      !subject.checkVisibility({ contentVisibilityAuto: true })
    )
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
  };
  const keeping = new Map<HTMLElement, Seating>();
  const documentScrolls = !/^(hidden|clip)$/.test(
    getComputedStyle(pageScroller).overflowY,
  );
  const present: { row: Node; at: Node | null }[] = [];
  const main = marginColumn();
  const columnRect = proseRect(main);
  const shell = shellRight();
  const stands = railStands(main);
  const rootStyle = getComputedStyle(document.documentElement);
  const hang = parseFloat(rootStyle.getPropertyValue("--lf-rail-hang")) || 0;
  const pinInset = parseFloat(rootStyle.getPropertyValue("--lf-pin-inset")) || 0;
  const railInner = columnRect.right + hang;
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
  // Every read before any write: a write between two reads forces a layout per row.
  const bands: ClipCache = new Map();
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
  const carrierNames = new Map<Anchor, ReturnType<typeof anchorReading>>();
  const cutClips: ClipCache = new Map();
  for (const [row, options] of rows) {
    const seating = keptSeating(row, options);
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
    present.push({
      row,
      at: point ?? passageNode ?? target,
    });
    const scroller = scrollerFor(target);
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
    const view = targetView(target, bands);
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
  // Posture determines row size. Write every posture before measuring those sizes;
  // every coordinate is then written together after packing.
  for (const { row, target, shown, place } of reads) {
    if (keeping.has(row)) continue;
    withhold(row, !shown, !shown && Boolean(target));
    if (!target) continue;
    if (row.dataset.lfPlace !== place) {
      // A push in one posture says nothing of where the row stands in the other.
      pushes.delete(row);
      row.dataset.lfPlace = place;
    }
  }

  // Packing reads every row's size, then writes all coordinates together. Position
  // comes directly from the target reading, independently of the row's previous spot.
  // A kept row stands as its record read it, where the scroll since has carried it.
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
      entry.pin = pin && { ...pin, folded: folded.has(entry.key) };
      entry.fold = seating.fold;
    }
    entry.home = entry.rect;
    occupied.add(seatEntry(entry, occupied, shell));
  }
  for (const read of reads) {
    if (!read.target || keeping.has(read.row)) continue;
    const subject = read.point ?? read.target;
    read.carrier = carrierAnchor(read.passageNode ?? subject, read.scroller);
    // The headers over the target cut its row, in frames the document's own scroll
    // does not carry, so a row they cut stands in a carrier the document's scroll does.
    read.cuts = headerLevels(subject, cutClips);
    read.cutKey = read.cuts
      .map(({ anchor, band, at }) =>
        anchor
          ? `${idOf(anchor)}:${band.top - at.top}:${band.bottom - at.top}`
          : `window:${band.top}:${band.bottom}`,
      )
      .join("|");
    if (read.cuts.length)
      read.carrier ??= carriedAnchor(pageScroller) ?? anchorElement(targetBox(subject));
    read.lane = read.scroller === pageScroller ? layer.root : null;
    if (read.carrier) {
      const reading = carrierNames.get(read.carrier) ?? anchorReading(read.carrier);
      carrierNames.set(read.carrier, reading);
      read.carrierStand = {
        box: anchorBox(read.carrier),
        reading,
      };
    }
  }
  // The frames each lane's region is cut by: one per scroller around it, outermost
  // first, then the region's own, each cut to what its box shows short of the next
  // scroller out but not by the window, so a pane below the fold is cut where its own
  // edges will be when it arrives. The region's frame reaches a focus ring past its
  // sides, and across to the rail where the rail stands beside it.
  const regions = new Map<Element, (Omit<CutLevel, "band"> & { band: Box | null })[]>();
  const ring = 6;
  for (const read of reads)
    if (
      read.scroller &&
      read.scroller !== pageScroller &&
      !regions.has(read.scroller)
    ) {
      const holders = [read.scroller, ...scrollSources(read.scroller)];
      const rail = stands && railBeside(read.scroller);
      const levels = holders
        .map((holder, i) => {
          const band = clippedRect(
            shownBand(holder) ?? holder.getBoundingClientRect(),
            holder,
            bands,
            holders[i + 1] ?? pageScroller,
          );
          const anchor = anchorElement(holder);
          const axes = i
            ? clippingAxes(getComputedStyle(holder))
            : { x: true, y: true };
          return {
            anchor,
            reading: anchorReading(anchor),
            at: anchorBox(anchor),
            band: !band
              ? null
              : i
                ? band
                : {
                    ...band,
                    left: band.left - ring,
                    right: (rail ? shell : band.right) + ring,
                  },
            axes: rail && i !== 0 ? { ...axes, x: false } : axes,
          };
        })
        .reverse();
      if (rail) for (const level of levels.slice(-1)) level.axes = { x: true, y: true };
      regions.set(read.scroller, levels);
    }

  // Lanes, in the order the rows are given, moving only what is out of place; each lane
  // after the last, so the tab order runs the lanes as the rows run.
  for (const read of reads)
    if (read.target) read.lane ??= laneFor(read.scroller, layer);
  const orderedReads = [...reads].sort((a, b) => a.options.order - b.options.order);
  // Retain each lane's outer frame beside the chain it owns, including a withheld
  // lane whose existing frames this pass leaves in place.
  for (const [scroller, lane] of layer.lanes) {
    const levels = regions.get(scroller);
    const hidden = { left: 0, top: 0, right: 0, bottom: 0 };
    const [first, ...more] = (levels ?? []).map((level) => ({
      ...level,
      band: level.band ?? hidden,
    }));
    if (!first) continue;
    const frames = cutFrames(
      [first, ...more],
      laneFrames.get(lane)?.frames.map(({ frame }) => frame) ?? [lane],
      makeLaneFrame,
    );
    laneFrames.set(lane, { root: frames[0].frame, frames });
  }
  // Each lane's rows in one pass over them, the lanes in the order of their first rows: the
  // root lane, and each pane lane that has frames this pass.
  const roots = new Map<HTMLElement, HTMLElement>([[layer.root, layer.root]]);
  for (const [lane, { root }] of laneFrames) roots.set(lane, root);
  const lanes = new Map<HTMLElement, Read[]>();
  for (const read of orderedReads) {
    if (!read.lane || !roots.has(read.lane)) continue;
    let members = lanes.get(read.lane);
    if (!members) lanes.set(read.lane, (members = []));
    members.push(read);
  }
  const byLane = [...lanes].map(([lane, members]) => ({
    lane,
    root: roots.get(lane)!,
    members,
  }));
  let lastLane = layer.root;
  for (const { lane, root, members } of byLane) {
    if (lane !== layer.root) {
      if (lastLane.nextElementSibling !== root)
        move(layer.projection, root, lastLane.nextSibling);
      lastLane = root;
    }
    // Each home's next place: the lane's own, each run of header frames', which stands
    // in the lane where its run of rows comes, and each carrier's, which stands in the
    // lane or those frames where its run comes.
    const cursors = new Map<Element, Element | null | undefined>([
      [lane, lane.firstElementChild],
    ]);
    // A row can leave this lane for a cut or carrier before we reach the next
    // row in it. Advance its cursor while the departing row still has a sibling.
    const place = (
      holder: Element,
      node: Element,
      before: Element | null | undefined,
    ) => {
      const oldHome = node.parentElement;
      if (oldHome && cursors.get(oldHome) === node)
        cursors.set(oldHome, node.nextElementSibling);
      move(holder, node, before ?? null);
    };
    const runs = new Map<HTMLElement, number>();
    const cutRuns = new Map<string, number>();
    // A withheld row keeps its carrier and frames where they stand, so a shown row
    // allocating a run takes the next one they leave free, keeping document order.
    const kept = new Set<Element | null | undefined>(
      members
        .filter((read) => !read.target)
        .flatMap(({ home, container }) => [home, container])
        .filter(Boolean),
    );
    const previous: {
      cutKey: string | null | undefined;
      carrier: Anchor | null | undefined;
      axes: "xy" | "y" | undefined;
      container: Element;
      home: Element;
    } = {
      cutKey: null,
      carrier: null,
      axes: undefined,
      container: lane,
      home: lane,
    };
    for (const read of members) {
      const { row } = read;
      if (read.target) {
        const [firstCut, ...moreCuts] = read.cuts;
        if (!firstCut) read.container = lane;
        else if (previous.cutKey === read.cutKey && previous.container !== lane)
          read.container = previous.container;
        else {
          const held = cutFramesByKey.get(`${idOf(lane)}|${read.cutKey}`) ?? [];
          let run = cutRuns.get(read.cutKey) ?? 0;
          while (kept.has(held[run])) run += 1;
          cutRuns.set(read.cutKey, run + 1);
          read.container = cutRun(
            lane,
            { cutKey: read.cutKey, cuts: [firstCut, ...moreCuts] },
            run,
          );
        }
        const container = read.container;
        // A line's pin at a code block's right edge stands there through a sideways
        // scroll of the block's lines, as a rail row stands in the rail: it follows its
        // line down the block only. So a sideways scroll of a box around the block,
        // such as a table that scrolls sideways, leaves the pin where the window holds
        // it until the next pass, an accepted cost.
        const axes: "y" | "xy" =
          read.place === "rail" || (read.preformatted && read.words) ? "y" : "xy";
        if (!read.carrier) read.home = lane;
        else if (
          previous.carrier === read.carrier &&
          previous.axes === axes &&
          previous.container === read.container
        )
          read.home = previous.home;
        else {
          const key = carrierFor(container, read.carrier, axes, 0);
          let run = runs.get(key) ?? 0;
          while (kept.has(carrierFor(container, read.carrier, axes, run))) run += 1;
          runs.set(key, run + 1);
          read.home = carrierFor(container, read.carrier, axes, run);
        }
        read.axes = axes;
      }
      const container: Element = read.container ?? lane;
      const home: Element = read.home ?? lane;
      Object.assign(previous, {
        cutKey: read.cutKey,
        carrier: read.carrier,
        axes: read.axes,
        container,
        home,
      });
      if (read.target && read.carrierStand)
        read.carrierPaint = {
          node: home,
          box: read.carrierStand.box,
          reading: read.carrierStand.reading,
        };
      // Each box takes its place in the one holding it at that box's cursor.
      const seat = (holder: Element, box: Element, outer: Element = box) => {
        if (cursors.has(box)) return;
        let at = cursors.get(holder);
        if (at && at.parentElement !== holder) at = null;
        if (at === outer) cursors.set(holder, outer.nextElementSibling);
        else place(holder, outer, at);
        cursors.set(box, box.firstElementChild);
      };
      if (container !== lane) seat(lane, container, outerFrame.get(container));
      if (home !== container) seat(container, home);
      let before = cursors.get(home);
      // A row this pass moved to another home no longer marks a place in this one.
      if (before && before.parentElement !== home) before = null;
      if (before === row) {
        cursors.set(home, row.nextElementSibling);
        continue;
      }
      place(home, row, before);
      cursors.set(home, before);
    }
  }
  for (const [holder, byAnchor] of carriers) {
    for (const [anchor, held] of byAnchor) {
      for (const axes of carrierDirections)
        held[axes] = held[axes].filter((carrier) => {
          if (carrier.isConnected && carrier.childElementCount) return true;
          carrier.remove();
          return false;
        });
      if (!held.xy.length && !held.y.length) byAnchor.delete(anchor);
    }
    if (!byAnchor.size) carriers.delete(holder);
  }
  for (const [key, held] of cutFramesByKey) {
    const kept = held.filter((inner) => inner.isConnected && inner.childElementCount);
    for (const inner of held)
      if (!kept.includes(inner)) {
        outerFrame.get(inner)?.remove();
        outerFrame.delete(inner);
        chains.delete(inner);
      }
    if (kept.length) cutFramesByKey.set(key, kept);
    else cutFramesByKey.delete(key);
  }
  for (const [lane, { root }] of laneFrames)
    if (!byLane.some((group) => group.lane === lane)) {
      root.remove();
      laneFrames.delete(lane);
      for (const [scroller, owned] of layer.lanes)
        if (owned === lane) layer.lanes.delete(scroller);
    }
  if (rows.size) geometry.add(document.body).add(main);
  for (const scroller of layer.lanes.keys()) geometry.add(scroller);
  watchGeometry(geometry, layer);
  covered = crossed;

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
      // The carrier stands at the window's origin as this pass measured its anchor,
      // so the row's spot is its client coordinates.
      const { node: carrier, box: carrierBox, reading } = read.carrierPaint;
      const from = (side: "top" | "left", at: number) =>
        `calc(anchor(${side}, -9999px) - ${layoutPx(at)})`;
      if (reading.write) {
        nameAnchor(reading);
        delete reading.write;
      }
      setStyle(carrier, "position-anchor", reading.name);
      setStyle(carrier, "top", from("top", carrierBox.top));
      setStyle(
        carrier,
        "left",
        carrierAxes.get(carrier) === "xy" ? from("left", carrierBox.left) : "0px",
      );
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
