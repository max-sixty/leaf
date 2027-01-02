/* One geometry owner for the rows that stand in the margin or over the page.

   Every margin row lives in the chrome's margin layer, in document coordinates, so
   nothing Leaf draws is inserted into the page's content and nothing it
   draws moves that content. A row stands in one of two postures (`margin-placement.js`):
   in the rail, the strip beside `main` where the room there holds one, or as a pin over the
   page by its target, on the first seat by it that covers no words, controls or
   drawings, and where none does, over the page there (`pin-placement.js`, `placePins`).
   The maintainer chose rail-only display for status-only rows (`Question`, `Queued`,
   `Delivered`, `Stale`, `Working` — `railOnlyRow` in `margin-model.js`): they draw in the
   open desktop right rail and are withheld whenever a row would fall back to a pin
   (phone, narrow panes, workspaces, wide cards), leaving off-rail pins to threads, drafts,
   suggestions, changes, and margin contributions while the floating panel, option state,
   and deck strips carry question and delivery status.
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
   refreshes it in the frame pass of the update that delivers the scroll, before it
   paints; a pass inside the scroll event's dispatch would trip Gecko's scroll-linked
   positioning warning. A browser scroll off the main thread,
   such as End, Home or a scrollbar drag, can cross the band and paint before that
   pass. So can a native focus scroll during an animation-frame callback, a scroll write
   in a resize delivery, and another script's write in a frame callback, which Leaf hears
   only by its scroll event (dom/arrivals.js).
   Scrolling moves a row with its target in the frame that scrolls it, whether the
   document scrolls or a pane does.
   Mutation checkpoints and resize deliveries run the pass before native paint;
   deferring that pass to the next frame would show a row at its stale seat after its
   target changed.

   Rows follow scrolled content through CSS-anchor carriers, lanes and cut frames
   (`margin-carriers.js`). A row that quotes a passage follows its words, which a box
   inside the target can scroll, and is withheld once they leave its view (`wordsShown`).
   Layout owners announce same-size view rearrangements with `lf-layout`; resize
   observation covers the target's layout siblings and ancestors, including a bounded
   region whose outer height stayed fixed.
   Rows whose targets scroll with the document stand in the root lane; each bounded
   reading region and plain vertical scroll box (`verticalScroller`) gets a lane of its
   own, cut to what that box shows (and across to the rail for a scrollable block in the
   column's flow), so CSS clips rows scrolled out of its view with no per-scroll layout
   pass while `standsWithheld` answers visibility on demand. Non-lane scrollers
   (horizontal scroll boxes and scrollers inside a target) and scaled boxes where engines
   misplace anchors (`scrollMisplacesAnchors`) lay out again at `scrollend`. A target or
   its rendered part leaving withholds the row before the next paint; layout withholds it
   when a closed box (`closedOver`, such as a closed disclosure, unchosen tab, or hidden
   deck card) hides it, or the top layer holds it (`unshown`).

   A control carries its label as a native descendant. This owner chooses its place
   before CSS reveals it and clears that readiness while the label is inactive, so a
   later reveal reads the room afresh. Label offsets use the control's padding box,
   the containing block for absolute descendants, rather than its border-box origin.

   Visibility reads `shownParts`, not the target's raw client rect: a project may set
   `display: contents` while its rendered descendants remain usable, and a collapsed
   target has no rendered part to offer.

   Everything the layout keeps between passes lives in the one the rail stands with its
   lanes (margin-rail.js, `StandLanes`), whose going takes down every observer and
   listener. While no rail stands, a row registers nowhere, nothing is withheld, there is
   no spot and nothing to flush. */
import { createStateAtom, invalidate } from "../../base/state-atom.js";
import { Atom, Effect, Equal } from "/vendor/effect-ui.js";
import { onLocationChange } from "../../dom/focus.js";
import { afterScript } from "../../base/rendering.js";
import {
  cancelRender,
  cancelAnimation,
  nextAnimation,
  nextRender,
  sizeObserver,
} from "../../lib/frame-pass.js";
import {
  clippedContents,
  clippedRect,
  blockHolding,
  scrollsContent,
  shellRight,
  shownBand,
  emptyExtent,
  shownExtent,
  shownParts,
  verticalScroller,
} from "../../dom/geometry.js";
import {
  builtIn,
  closedOver,
  nativeLayerHolding,
  openRoot,
  closedIn,
  skipper,
  composedParentNode,
  renderedParent,
  renderedUnder,
  closestAcross,
} from "../../shared/shadow-tree.js";
import { enclosingScroller } from "../../readings/scroll-containers.js";
import {
  readingRegionFor,
  readingRegionOfBody,
  regionScrollBehavior,
} from "../../readings/reading-regions.js";
import { marks } from "../../state/kernel-facts.js";
import { pageScroller } from "../../dom/scrolling.js";
import { pagePresented } from "../../base/page-readiness.js";
import { hearScrollsIn, watchScrollEnds, watchScrolls } from "../../dom/arrivals.js";
import { layoutBox, movesOnlyLeaf } from "../../readings/passages.js";
import {
  Footprints,
  arrivals,
  inSeatingOrder,
  rowPlacement,
  shiftedPin,
} from "./margin-placement.js";
import { clamp, shifted, union } from "../../lib/rect.js";
import { DRAWING } from "../../shared/shown-box.js";
import {
  passageBoxes,
  rangeContext,
  targetRange,
  targetSegments,
  sameSegments,
} from "../../readings/resolved-target.js";
import { proseMeasure, proseRect, railStands } from "../../readings/content-layout.js";
import { inlineStyle, layoutPx, syncAttrMap } from "../../shared/dom-diff.js";
import { overlaps } from "../../shared/rect.js";
import { windowHoldsCard } from "../../readings/content-layout.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../../base/page-paint.js";
import { setAttrIfChanged } from "../../lib/dom-diff.js";
import { offerActionElement } from "../../lib/controls.js";
import { LAYOUT } from "../../shared/widget-events.js";
import { registry } from "../../state/registry.js";
import { visibleTargetParts } from "../../readings/visible-target-parts.js";
import { scrollMisplacesAnchors } from "../../dom/css-anchors.js";
import { inChrome } from "../../base/ui-marks.js";
import { marginLaidOut, standMount } from "../../readings/target-paint-geometry.js";
import { SURFACES, passFolds, placePins, placePinEntry } from "./pin-placement.js";
import { ROOT_LANE, createCarriers, targetBox } from "./margin-carriers.js";

import type { Box } from "../../base/box.js";
import type { RowAnswers } from "./margin-placement.js";
import type { InventoryRow as Entry } from "../../features/annotation-inventory.js";
import type { ResolvedTarget } from "../../readings/resolved-target.js";
import type { ClipCache } from "../../dom/geometry.js";
import type { CompleteUnion } from "../../../types/contract.js";
import type { Pin } from "./margin-placement.js";
import type { Band, Fold, Folds } from "./pin-placement.js";
import type {
  CarriedHiddenRead,
  CarriedTargetRead,
  LaneHome,
} from "./margin-carriers.js";

/** A row the rail drew, as its Mount hands it over (margin-rail.js, `RowMount`). */
export type RailRow = {
  readonly key: string;
  readonly element: HTMLElement;
  readonly marker: HTMLElement;
  readonly more: HTMLElement;
  readonly keyScope: string;
};
/** A registered row, which keeps the entry it last registered for and that entry's target
 *  until it goes, after its entry may have left the inventory. */
export type MarginRow = RailRow & {
  readonly entry: Entry;
  readonly target: Element | null;
};
type Named = {
  point: Element | null;
  passage: ResolvedTarget | null;
};
// `named` is what `options` answered as the row registered, which its next registration is
// compared with.
type Registration = { row: MarginRow; options: RowOptions; named: Named };
type RowOptions = {
  anchor: () => Element | null;
  point: () => Element | null;
  passage: () => ResolvedTarget | null;
  order: number;
  railOnly: boolean;
  fold: Fold;
  // Whether the row's own state holds it (`HOLDS_ROW`).
  held: boolean;
  answers: RowAnswers;
  // Whether the row's words can stand for it where its pin would cover words
  // (`pinOverWords`): they say all it does at rest.
  carried: boolean;
};
type TargetRead = CarriedTargetRead & {
  options: RowOptions;
  block: { node: Element; box: Box } | null;
  shownWords: Box[];
  anchor: Element;
  shown: boolean;
  box: DOMRect;
  subject: DOMRect;
  extent: Box | null;
  top: number | undefined;
};
type ShownRead = TargetRead & { shown: true; extent: Box; top: number };
type HiddenRead = CarriedHiddenRead & { options: RowOptions; shown: false };
type Read = CompleteUnion<TargetRead | HiddenRead>;
type Move = { x: number; y: number };
type Seating = {
  frame: Move;
  read: ShownRead;
  home: Box;
  seatTop: number;
  seatBottom: number;
  pin: Pin | null;
  fold: Fold | null;
  band: Band;
  pass: number;
  moved: Move | null;
  // Where the rail stood when the row was read, or null where none stood (`railAt`).
  rail: number | null;
};
type PlacedRow = {
  key: HTMLElement;
  rect: Box;
  held: boolean;
  answers: RowAnswers;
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
  // The corner of the root lane's box, which the rows in it stand from.
  lane: { left: number; top: number };
  checked: Band;
  outsideWindow: (top: number, bottom: number) => boolean;
  holding: ReadonlySet<Element>;
  documentScrolls: boolean;
  main: Element;
  shell: number;
  stands: boolean;
  pinInset: number;
  ringRoom: number;
  railInner: number;
  bands: ClipCache;
  folds: Folds;
};

const shownRead = (read: Read): read is ShownRead => read.shown;

// The rail's inner edge in a pass where it stands, or null where it doesn't. Every row's
// posture and a rail row's seat depend on it, so a record read under another rail is no
// seat to carry. It can change with no row near the window, as when WebKit runs the
// first pass before the theme's sheet applies.
const railAt = ({ stands, railInner }: PassContext) => (stands ? railInner : null);

const onSurface = (node: Node) => Boolean(closestAcross(node, SURFACES));
// A row the user holds, which packing seats before every other (`packRow`): one under
// the pointer or with focus in it, which the browser says (`HOLDS_ROW`), and one whose
// options a gesture expanded or that the thread card hangs from, which the row's own
// state says (its `held`, margin-projection.js). Opening options can move focus before
// the next layout pass; the open face itself keeps its controls reachable. The card
// stands relative to its row (margin-card.js), so a seated row whose target moves into
// it would otherwise push the row down and the card the user is reading with it.
// `optionsOpen` includes ordinary inline peers; only a requested expansion holds a seat.
const ROW = ".lf-margin-cluster";
const HOLDS_ROW = ":is(:hover, :focus-within)";

// The margin follows `main` or, on a page without one, the body.
export const marginColumn = () => layoutBox() || document.body;

// Whether a scrolling reading region is a place of its own rather than a scrolling box
// inside a flow: an authored pane (`data-lf-reading-role="pane"` without
// `data-lf-generated`), or an unbounded, non-sticky region filling a definite workspace
// height (`--lf-full-height: 1` on its rendered parent, such as a workspace body, a
// workspace playground's panes, or a side-list tab panel). Sticky bars, scrollable blocks,
// and in-flow widget scrollers unwrap into their enclosing flow.
const ownPlace = (scroller: Element) => {
  const host = readingRegionOfBody(scroller)?.host;
  if (
    host?.getAttribute(marks["reading-role"].attribute) === "pane" &&
    !host.hasAttribute("data-lf-generated")
  )
    return true;
  if (
    scroller.hasAttribute(marks.scrollable.attribute) ||
    host?.hasAttribute(marks.scrollable.attribute)
  )
    return false;
  const parent = renderedParent(scroller);
  if (
    !parent ||
    getComputedStyle(parent).getPropertyValue("--lf-full-height").trim() !== "1"
  )
    return false;
  return (
    getComputedStyle(scroller).position !== "sticky" &&
    (!host || host === scroller || getComputedStyle(host).position !== "sticky")
  );
};

// The innermost bounded `ownPlace` host around `context` (before `stop`) when `context`
// sits outside that region's scrolling `body`, such as a pane's `header` or `footer`.
// `enclosingScroller` skips that region because its `body` does not scroll `context`.
const hostBounding = (
  context: Node | null | undefined,
  stop: Element,
): Element | null => {
  let region = context ? readingRegionFor(renderedParent(context)) : undefined;
  while (region && !renderedUnder(stop, region.host)) {
    if (
      region.host !== region.body &&
      !renderedUnder(context, region.body) &&
      regionScrollBehavior(region) === "bounded" &&
      ownPlace(region.body)
    )
      return region.host;
    region = readingRegionFor(renderedParent(region.host));
  }
  return null;
};

// Where the rows `scroller` scrolls stand: the scrolling boxes around them that belong
// to their enclosing flow, innermost first (`blocks`), the flow holding them (`flow`:
// the page, or a place of its own, `ownPlace`), and the bounding `frame` (the enclosing
// bounded region's host when `context` sits in its chrome outside its body, else `flow`).
export const flowOf = (scroller: Element, context: Node | null = null) => {
  const blocks: Element[] = [];
  while (scroller !== pageScroller && !ownPlace(scroller)) {
    blocks.push(scroller);
    scroller = enclosingScroller(scroller);
  }
  return { blocks, flow: scroller, frame: hostBounding(context, scroller) ?? scroller };
};
// The rail lies beside the column, so it stands beside the rows of what flows in the
// column: the document's own, and any scrolling box inside that flow. A place of its
// own (a pane or workspace body) pins its rows wherever it stands.
const railBeside = (scroller: Element) => flowOf(scroller).flow === pageScroller;
// Whether the rail stands beside `target`, so its rows stand in the rail rather than
// as pins: the rail stands, and `target` flows in the column it lies beside.
const railStandsBeside = (target: Node) =>
  railStands(marginColumn()) && railBeside(enclosingScroller(target));
// The column's edge the rail hangs off: the right of `main`'s prose. What stands right
// of a box ending short of it stands over the column, not in the rail's margin.
const railEdge = () => proseRect(marginColumn()).right;
// Prospective placement measures the same primitive a first contribution will draw.
// The native cascade resolves the entry's target minimum and the row's focus clearance,
// including package or author overrides. No existing entry, cached size, or parsed
// token expression can supply that allocation on a page's first comment.
function restingRail(
  root: HTMLElement,
  nav: HTMLElement,
  railRows: Iterable<HTMLElement>,
) {
  // A live single-entry row is already the native primitive we need. Multi-entry
  // clusters allocate a different width, so they cannot stand in for a new row.
  for (const row of railRows) {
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
  const measureRow = document.createElement("div");
  measureRow.className = "lf-margin-cluster";
  measureRow.dataset.lfPlace = "rail";
  measureRow.inert = true;
  measureRow.setAttribute("aria-hidden", "true");
  measureRow.style.visibility = "hidden";
  const measureEntry = offerActionElement(
    document.createElement("button"),
    "entry",
    "lf-margin-entry",
  );
  measureEntry.dataset.lfBehavior = "disclosure";
  measureRow.append(measureEntry);
  const projection = nav.cloneNode(false) as HTMLElement;
  projection.hidden = false;
  projection.inert = true;
  projection.setAttribute("aria-hidden", "true");
  const lane = root.cloneNode(false);
  lane.append(measureRow);
  projection.append(lane);
  nav.after(projection);
  const entry = measureEntry.offsetWidth;
  const row = measureRow.getBoundingClientRect().width;
  projection.remove();
  return { entry, row };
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
// the first (`pin-placement.js`, `placePins`).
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
// (`pin-placement.js`, `placePins`): the outermost box from the words out to the target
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
// The same for a target that is itself a run of words, as a small change inside a
// paragraph is: the paragraph, the first box out from it that is no run of words. Null
// for a target that draws a box of its own, which the pin stands by, as a picture does
// though CSS computes it inline, for a part of a picture, whose words are the picture's,
// and for one holding only pictures.
function runBlock(target: Element) {
  const parts = shownParts(target);
  if (
    !parts.every(
      (part) =>
        /^(contents|inline)$/.test(getComputedStyle(part).display) &&
        !part.closest(DRAWING),
    ) ||
    !parts.some((part) => part.textContent.trim())
  )
    return null;
  const holder = blockHolding(target);
  return holder && passageBlock(target, holder);
}
// What shows of a block of preformatted lines, a code block for one, whose pins stand
// at its right edge (`pin-placement.js`, `placePins`): a passage's level with its line,
// the block's own above its top-right corner. `at` is the box holding a passage's words,
// or the target of a row about the block itself: preformatted where it keeps its spaces
// and either doesn't wrap its lines or stands in a <pre>, whose lines the reading face
// wraps only where they run past the block (code-face.css, `pre`). Other text that keeps
// its spaces and wraps, as a quoted message might, reaches that edge on every line.
// The answer is the nearest block from `at` out, cut by every box around it, its own
// clip included; null for text that isn't preformatted, which takes prose seats.
function preformattedBlock(at: Element | null, bands: ClipCache, stop: Element) {
  // A drawing's label is no line of a block, though a chart library keeps its spaces.
  if (!at || at instanceof SVGElement) return null;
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

// Whether a row stands where the page doesn't show its target until the target is drawn
// (`skippedUntilDrawn`) or the closed box round it opens (shared/shadow-tree.js,
// `closedOver`), which a stylesheet may lay out unseen. Opening the box changes its
// `hidden` or `open`, which the page's observer hears (`heardPage`). A row's pointed
// line or quoted words can also sit inside a closed box while its anchor target itself
// is drawn, as when the target is a closed `<details>` or a section holding one, or a
// side list whose shut drawer holds the quoted name. A row stands beside
// the page alone: one whose target or words an open popover or modal holds, over the
// page in the top layer, is withheld too, since no lane or carrier the margin stands in
// reaches an anchor there (dom/css-anchors.js, `anchorReaches`). A popover hidden while
// closed withholds its rows open or shut, so its toggling moves none; one the page draws
// in flow while closed, as a rail, is read again at the next pass after it opens.
const aside = (node: Node) => Boolean(closedOver(node) || nativeLayerHolding(node));

// A style property written, or removed for null. The platform makes no write of a
// value the property already holds (lib/dom-diff.js).
function setStyle(row: Element, property: string, value: string | null) {
  if (value === null) inlineStyle(row).removeProperty(property);
  else inlineStyle(row).setProperty(property, value);
}

// Where each row stands, as the last pass placed it (margin-carriers.js, `LaneHome`),
// which the rail draws (margin-rail.js). A pass whose homes stand as the last one's were
// is laid out once it ends; one that moves a row is laid out once the rail reports,
// from its lanes' own Mount as the draw that moved them commits, the homes it drew
// (margin-rail.js, `StandLanes`; `homesDrawn`), so what reads a row's box after a pass,
// a card's placement or a key's badge, finds it in its home. The rail draws the homes in
// the root's next flush, which Effect UI schedules rather than runs inside the write
// (`Kernel.wake`), so only the rail can say it has. Homes compare by value
// (`Equal.equals`), their rows by key.
const noHomes: readonly LaneHome[] = [];
export const marginHomesAtom = Atom.make((get) => {
  const layout = get(marginLayout);
  return layout ? get(layout.homes) : noHomes;
});
const noFolds: ReadonlySet<Element> = new Set();
/** The rows the last pass stood folded. */
export const foldedRowsAtom = Atom.make((get) => {
  const layout = get(marginLayout);
  return layout ? get(layout.folded) : noFolds;
});

export type MarginLayout = ReturnType<typeof standLayout>;
const supplied = createStateAtom<MarginLayout | null>(null);
/** The margin's layout while the rail stands it. */
export const marginLayout = supplied.atom;
export const marginLayoutNow = () => supplied.peek();

/** Stands the margin's layout in the rail's toolbar (`root`) and nav (`projection`) until
 *  the scope closes. `rowsChanged` runs at most once a frame, whenever the rail's rows
 *  change, move or come near the window, and in the frame after the last of those. */
export const supplyMarginLayout = (
  root: HTMLElement,
  projection: HTMLElement,
  rowsChanged: (layout: MarginLayout) => void,
) =>
  Effect.gen(function* () {
    const signal = yield* Effect.abortSignal;
    return yield* Effect.acquireRelease(
      Effect.sync(() => {
        const layout = standLayout(root, projection, signal, rowsChanged);
        supplied.set(layout);
        return layout;
      }),
      (layout) =>
        Effect.sync(() => {
          if (marginLayoutNow() === layout) supplied.set(null);
          layout.close();
        }),
    );
  });
/** Where across the page the margin row for a comment on `target` stands, at `point`
 *  inside it if a pointing gesture named one (readings/anchor-line.js), or by the
 *  `passage` it quotes (a range), each of which stands a row of its own: the row standing
 *  there now where one is shown, else where a rail row would stand at rest,
 *  `--lf-rail-hang` off `main`'s edge and one entry wide, and nothing where the rail does
 *  not stand beside `target`, whose rows are pins placed as they come.
 *  comment-placement.js keeps this row clear when the full preferred message width fits
 *  beyond it; otherwise the message takes priority over marker clearance. */
export const marginSpot = (
  target: Element,
  point: Element | null = null,
  passage: Range | null = null,
) => marginLayoutNow()?.spot(target, point, passage) ?? null;
/** A frame or carrier box the rail draws, standing as its key's: the style the layout's
 *  last pass measured for that key (margin-carriers.js, `createCarriers`). */
export const MountMarginHome = standMount("MarginRail.home", (key, node) =>
  marginLayoutNow()?.standHome(key, node),
);

function standLayout(
  root: HTMLElement,
  projection: HTMLElement,
  signal: AbortSignal,
  onRowsChanged: (layout: MarginLayout) => void,
) {
  const carriers = createCarriers();
  const sizes = sizeObserver(layoutMovedPage, { counted: false });

  // The rows standing, by key; and each element's last registration, by which a node in a
  // row the rail has let go still finds its row (`rowOf`), so that the thread a released
  // marker stood for carries the user standing on it (margin-projection.js,
  // `entryThread`).
  const rows = new Map<string, Registration>();
  const drawn = new WeakMap<Element, Registration>();
  // The markers within a window's height of the window, which an IntersectionObserver
  // adds and removes as a scroll or a layout carries them across that band's edge, so a
  // reading of the rows in view measures these, and a scroll costs what the window
  // shows rather than every row the margin holds (margin-roving.js, `visibleRows`). The
  // observer reports after the frame that moved a row, so a band no wider than the
  // window left a row a scroll brought into view out of that frame's reading, and the
  // rail's stop stood below it for a frame or two; with a window's height either side,
  // the frame that draws a scroll of up to a window already holds every row it shows.
  // The observer's root is this document's window, which `seenRect` cuts by, rather than
  // the top window a framed page stands in.
  const near = new Set<HTMLElement>();
  const watchNear = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        const marker = target as HTMLElement;
        if (isIntersecting) near.add(marker);
        else near.delete(marker);
      }
      rowsChanged();
    },
    { root: document, rootMargin: "100% 0px" },
  );
  let wayIn = 0;
  function rowsChanged() {
    const read = () => {
      if (!signal.aborted) onRowsChanged(self);
    };
    cancelAnimation(wayIn);
    wayIn = nextAnimation(() => {
      // A scroll moves a carrier as its frame is drawn, so in that frame a row it holds
      // can still measure where it stood before.
      wayIn = nextAnimation(() => {
        wayIn = 0;
        read();
      });
      read();
    });
  }
  // An element's registration while its row stands.
  const live = (element: Node | null) => {
    const registration =
      element instanceof HTMLElement ? drawn.get(element) : undefined;
    return registration && rows.get(registration.row.key) === registration
      ? registration
      : undefined;
  };
  const homesState = createStateAtom<readonly LaneHome[]>(noHomes, {
    equals: Equal.equals,
  });
  const foldsState = createStateAtom<ReadonlySet<Element>>(noFolds);
  const foldsNow = () => passFolds(foldsState.peek());
  // As the last pass left them.
  const postures = new Map<HTMLElement, "pin" | "rail">();
  const withheld = new Set<HTMLElement>();
  function withhold(row: HTMLElement, on: boolean) {
    if (on) withheld.add(row);
    else withheld.delete(row);
    row.classList.toggle("lf-withheld", on);
  }
  function* railRows() {
    for (const [row, place] of postures) if (place === "rail") yield row;
  }
  // A contents target's first shown part can leave while its declaration remains.
  // Withhold its row at the mutation checkpoint, before another frame can paint it.
  const anchors = new WeakMap<HTMLElement, Element>();
  // The boxes whose size can move a row, which one observer (`sizes`) watches: each
  // target's ancestors and their siblings, each lane's scroller, and, while the margin
  // holds a row, the body and the column. A resize several of them see arrives in one
  // callback and runs one pass; with an observer of their own, the body and the column
  // ran a second pass over the same layout. Only `subscribe` observes and unobserves,
  // from the one set each pass states, so a box that leaves one use while another still
  // needs it stays watched.
  let observedGeometry = new Set<Element>();
  let geometryObservation = 0;
  let wantedGeometry = new Set<Element>();

  function subscribe() {
    for (const node of observedGeometry)
      if (!wantedGeometry.has(node)) sizes.unobserve(node);
    for (const node of wantedGeometry)
      if (!observedGeometry.has(node)) sizes.observe(node);
    observedGeometry = wantedGeometry;
  }

  function watchGeometry(geometry: Set<Element>) {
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
      subscribe();
    });
  }

  let pending = 0;
  // The rows the last pass held (`layoutMountedRows`), which `letGo` asks after.
  let heldAtPass: ReadonlySet<Element> = new Set();
  // The rows the user holds (`HOLDS_ROW`): one query over the layer for what the
  // browser says, without asking `:has()` of every row, and each row's own state.
  function heldRows() {
    const held = new Set<Element>(projection.querySelectorAll(`${ROW}${HOLDS_ROW}`));
    for (const { row, options } of rows.values())
      if (options.held) held.add(row.element);
    return held;
  }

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

  // The page's sideways scroll as the last pass placed rows.
  let laidOutScrollX = 0;

  function spot(target: Element, point: Element | null, passage: Range | null) {
    for (const {
      row: { element: row },
      options,
    } of rows.values())
      if (
        options.anchor() === target &&
        options.point() === point &&
        samePassage(options.passage(), passage) &&
        row.checkVisibility()
      ) {
        const { left, right } = row.getBoundingClientRect();
        return { left, right };
      }
    if (!railStandsBeside(point ?? (passage ? rangeContext(passage) : target)))
      return null;
    const hang =
      parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue("--lf-rail-hang"),
      ) || 0;
    const left = railEdge() + hang;
    return { left, right: left + restingRail(root, projection, railRows()).row };
  }

  // A row's face as the rail drew it anew. A seat reads a face only through its size and
  // the controls it holds, so other controls bring a pass, and any other draw brings one
  // only where the face no longer measures the size the last pass seated it at
  // (`seatedFaces`). Either is a change to that row alone, which drops its record
  // (`seatings`).
  const seatedFaces = new WeakMap<Element, { width: number; height: number }>();
  const restyled = new Set<HTMLElement>();
  let faceCheck = 0;
  function redrawn(row: HTMLElement, controls: boolean) {
    if (!controls) return checkFace(row);
    seatings.delete(row);
    scheduleRowLayout();
  }
  function checkFace(row: HTMLElement) {
    restyled.add(row);
    if (faceCheck) return;
    faceCheck = nextRender(() => {
      faceCheck = 0;
      if (!signal.aborted && resizedFaces()) layoutMarginRows();
    });
  }
  // Whether a restyled face measures another size than its row was seated at, or
  // belongs to a row the last pass held that is held no longer, dropping the record of
  // each.
  function resizedFaces() {
    let resized = false;
    for (const row of restyled) {
      if (!live(row)) continue;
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
  // Whether a row the last pass held, as the pointer or focus holds one, is held no
  // longer. A held row keeps no record and stands where it stood, as a row since gone
  // pushed it, so a pass seats it afresh beside its target. Where what lets it go changes
  // the row's own face but no size, or is the row's own state (`register`),
  // `resizedFaces` asks it of that row, in the rendering of the gesture that let it go,
  // rather than leaving the row at its old seat until some later change takes it there
  // with no input. Another row's change asks it of no held row, so it moves no row the
  // user isn't acting on.
  const letGo = (row: HTMLElement) =>
    heldAtPass.has(row) && !row.matches(HOLDS_ROW) && !live(row)?.options.held;

  // What changed in the page, on the document or a shadow tree holding a target. A
  // change on Leaf's own surfaces moves no seat. The marks the runtime draws on page
  // boxes stand in attributes this does not hear (base/page-paint.js); an anchor name it
  // writes inline into a box's style is heard as any other restyle. The head is watched
  // as the body's sibling, so a stylesheet put in or taken out there is heard. After
  // load the runtime changes only what draws no box there, such as the tab's title as
  // Questions fills and empties (document-root.js), a text change no element's geometry
  // follows, so a change in the head that moves only Leaf's own nodes (`LEAF_SURFACE`) or
  // a title's words is not heard. Nor is one in `body` that moves only Leaf's own nodes,
  // the chrome and the probes that measure there (dom/element-frame.js,
  // dom/css-anchors.js), which take no room in the page. As with a change on Leaf's
  // surfaces, a page's CSS that matches such a node could move a target unheard.
  function heardPage(records: MutationRecord[]) {
    if (!records.length) return false;
    const onlyLeafBesidePage = (record: MutationRecord) =>
      (record.target === document.head || record.target === document.body) &&
      movesOnlyLeaf(record);
    const page = records.filter(
      (record) => !onSurface(record.target) && !onlyLeafBesidePage(record),
    );
    // A drawing keeps its box whatever is drawn in it, and a pin keeps off the whole of
    // it (pin-placement.js), so a change inside one moves only a row whose own subject
    // stands there. A page's CSS can reach out of a drawing too, unheard.
    const standsIn = (drawing: Element, options: RowOptions) => {
      const anchor = options.anchor();
      if (
        !anchor ||
        !(renderedUnder(anchor, drawing) || renderedUnder(drawing, anchor))
      )
        return false;
      const subject = options.point() ?? wordsStart(options) ?? anchor;
      return subject !== drawing && renderedUnder(subject, drawing);
    };
    // A frame of a drawing changes many of its marks, so the rows are read once for each
    // drawing rather than for each change.
    const holdsRow = new Map<Element, boolean>();
    const insideDrawing = ({ type, target }: MutationRecord) => {
      const drawing = closestAcross(
        type === "childList" ? target : target.parentNode,
        DRAWING,
      );
      if (!drawing) return false;
      const holds =
        holdsRow.get(drawing) ??
        [...rows.values()].some(({ options }) => standsIn(drawing, options));
      holdsRow.set(drawing, holds);
      return !holds;
    };
    // An attribute written inside a closed box, which draws nothing it holds (a closed
    // tab's panel, `display: none`, a fold under `content-visibility: hidden`, or a
    // closed disclosure), moves no target: the box keeps its size whatever it holds, and
    // a row whose target stands there is withheld until the box draws. Opening the box is
    // a write on the box itself, which is heard. A document a closed tab holds, drawn
    // once the page has presented, writes only such attributes. A page's CSS can still
    // reach out of the box for such a write, as `:has()` can, and move a target unheard
    // where no watched box resizes. An `auto` box skips only while off screen, and a
    // child it draws no box for may be one just hidden, so a write in one is heard.
    const movedPage = page.some((record) => {
      const watched =
        (record.target instanceof Element && wantedGeometry.has(record.target)) ||
        covered.has(record.target.getRootNode());
      if (!watched && record.type !== "attributes") return false;
      return !insideDrawing(record) && (watched || !closedIn(record.target as Element));
    });
    // Each row climbs once from its target and its anchor, rather than asking of every
    // moved node whether it holds them: a first paint moves a node per widget.
    const moved = new Set<Node>(
      page
        .flatMap((record) => [...record.removedNodes, ...record.addedNodes])
        .filter((node) => node instanceof Element),
    );
    if (!moved.size) return movedPage;
    const movedWith = (node: Node | null | undefined) => {
      for (let at = node; at; at = composedParentNode(at))
        if (moved.has(at)) return true;
      return false;
    };
    for (const {
      row: { element: row },
      options,
    } of rows.values()) {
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
    afterScript(flush);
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
    root.addEventListener(LAYOUT, scheduleMarginLayout, { signal });
    root.addEventListener("slotchange", scheduleMarginLayout, { signal });
    // Resize delivery follows layout. A target or its anchored part removed by a widget
    // would therefore paint the row's fallback before the next layout pass withheld it.
    // Child-list changes in the measured layout can move a target without resizing it,
    // including when native scroll anchoring preserves its viewport position.
    // Hear those changes and target moves at their mutation checkpoint, before paint;
    // a remove-and-reinsert in one batch is a move, not a departure (`heardPage`). A
    // widget that draws its `part` again takes away the part that names a row's anchor
    // in its tree (dom/css-anchors.js, `namePart`), and the pass that hears it names it
    // again.
    pageChanges.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style", "class", "hidden", "open", "part"],
    });
    if (root instanceof ShadowRoot) hearScrollsIn(root);
    // A transition or animation can show a target to the reader, or take it away, with
    // no resize and no mutation after the one that started it, which was read at the
    // old value: a reveal.js fragment, whose `visibility` turns visible only after the
    // transition's first frame, or a slide moved out of the box that clips it. So the
    // rows under a box whose transition or animation ends are laid out again, and, as
    // the motion may have carried words or controls past a pin beside it whose record
    // read them where they started, earlier readings are stale (`seatings`).
    const settled = ({ target }: Event) => {
      if (!(target instanceof Element) || inChrome(target)) return;
      pageMoved = pass;
      if (hasRowIn(target)) scheduleMarginLayout();
    };
    root.addEventListener("transitionend", settled, { signal });
    root.addEventListener("animationend", settled, { signal });
  }

  // Whether the row holding `node` is withheld because its target is hidden or clipped
  // outside its scroller's lane. The row is not gone, so what hangs from it, its card or
  // its keyboard stop, waits for it to come back.
  function standsWithheld(node: Element, clips: ClipCache = new Map()) {
    const row = node.closest<HTMLElement>(ROW);
    if (!row) return false;
    if (withheld.has(row)) return true;
    const lane = carriers.stoodAt(row)?.lane ?? ROOT_LANE;
    if (lane === ROOT_LANE) return false;
    for (const [scroller, owned] of carriers.lanes) {
      if (owned !== lane) continue;
      const band = shownBand(scroller);
      const clip = band && clippedRect(band, scroller, clips, pageScroller);
      if (!clip) return true;
      const box = row.getBoundingClientRect();
      return (
        box.top < clip.top - 1 ||
        box.top >= clip.bottom ||
        (postures.get(row) === "pin" &&
          (box.right <= clip.left || box.right > clip.right + 1))
      );
    }
    return false;
  }

  // Whether any registered row's subject sits inside `box`.
  function hasRowIn(box: Element) {
    for (const { options } of rows.values()) {
      const from = (options.point() ? null : wordsStart(options)) ?? options.anchor();
      if (from?.isConnected && renderedUnder(from, box)) return true;
    }
    return false;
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
  // Whether a row stands where the page doesn't show its target (`aside`), or where it
  // won't until the target is drawn (`skippedUntilDrawn`).
  const unshown = (target: Element, options?: RowOptions) => {
    if (skippedUntilDrawn(target) || aside(target)) return true;
    const subject = options && (options.point() ?? wordsStart(options));
    return Boolean(subject && aside(subject));
  };

  // Whether `target` stands in content the browser skips (`skipped`), whose row is
  // withheld until a pass after it is drawn. Revealing a panel or opening a disclosure
  // resizes what holds it, which brings that pass. A box that skips what it holds while
  // it is out of view (`content-visibility: auto`), as a run of a long text document's
  // lines, keeps its size as it draws them (browser/browser-support.md, "A skipped
  // `content-visibility: auto` box keeps its drawn height"), and a scroll that brings it
  // into view is read before it draws, so the box is heard saying it drew. A withheld
  // row keeps no record (`seatings`), so a pass for the rows reads it again.
  function skippedUntilDrawn(target: Element) {
    const skipping = skipper(target);
    skipping?.addEventListener("contentvisibilityautostatechange", drawnAgain, {
      signal,
    });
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

  // Each row states its target (`anchor`), the row inside it it stands level with, if
  // any (`point`, readings/anchor-line.js), and its place among the others in the layer
  // (`order`), which orders its lane's children and settles which of two rows asking for
  // one seat takes it. The rail registers a row again each time what it registers may
  // have changed (margin-projection.js, `registration`), so a pass is asked for only
  // where a row is new, names another target, point, passage or place in the order, or
  // is let go (`letGo`), and it reads again only a row that is new, names another target,
  // point or passage, or was held.
  function register(record: MarginRow, options: RowOptions) {
    const row = record.element;
    const named = {
      point: options.point(),
      passage: options.passage(),
    };
    const before = live(row);
    watchNear.observe(record.marker);
    rowsChanged();
    const registration = { row: record, options, named };
    rows.set(record.key, registration);
    drawn.set(row, registration);
    // The first row starts the body's and the column's watch, so their first deliveries
    // come with the page's first paint: started by a later pass, they land while the
    // page settles, and the pass they run resizes boxes the loop has already delivered
    // (a ResizeObserver loop error). The pass keeps the column watched as it changes, so
    // the rows after the first read no column: a column read restyles the page, and a
    // first paint registers every row.
    watchFirstGeometry();
    // An undone decision's pair stands by its words again, rather than holding the place
    // its Undo gave way to.
    if (before?.options.answers === "settled" && options.answers === "waiting")
      pushes.delete(row);
    if (
      before &&
      before.row.target === record.target &&
      before.named.point === named.point &&
      before.options.railOnly === options.railOnly &&
      sameSegments(targetSegments(before.named.passage), targetSegments(named.passage))
    ) {
      // A new place in the order moves the row among its lane's children, not its seat.
      if (before.options.order !== options.order) scheduleRowLayout();
      // Closing a card or options can hand focus back to the row, which then still holds
      // its seat, so whether it was let go is asked once the gesture is over.
      if (before.options.held && !options.held) checkFace(row);
      return;
    }
    seatings.delete(row);
    scheduleRowLayout();
  }
  function watchFirstGeometry() {
    if (observedGeometry.size || geometryObservation) return;
    wantedGeometry = new Set([document.body, marginColumn()]);
    subscribe();
  }

  function unregister(row: HTMLElement) {
    // The projection discards this host. Clear retained references without
    // repainting a face that will leave the document in the same turn.
    const registration = drawn.get(row);
    if (registration) {
      if (rows.get(registration.row.key) === registration)
        rows.delete(registration.row.key);
      watchNear.unobserve(registration.row.marker);
      near.delete(registration.row.marker);
    }
    rowsChanged();
    restyled.delete(row);
    seatings.delete(row);
    anchors.delete(row);
    pushes.delete(row);
    postures.delete(row);
    withheld.delete(row);
    const folds = foldsNow();
    folds.stand(row, false);
    foldsState.set(folds.publish());
    scheduleRowLayout();
  }

  const pushes = new Map<HTMLElement, number>();
  // The layout pass each row came at (`arrivals`). One shared order seats held rows
  // first, then a question's answers, then earlier arrivals, across both postures. Each
  // row takes the room left by final rectangles already seated, so news moves nothing
  // already seated but what gives way to an answer.
  let pass = 0;
  let came = new Map<Node, number>();

  function layoutMarginRows() {
    if (signal.aborted) return;
    resizedFaces();
    cancelRender(pending);
    pending = 0;
    layoutMountedRows();
  }

  function flush() {
    if (heardPage(pageChanges.takeRecords())) pageMoved = pass;
    if (pending || (rows.size && pageMoved === pass)) layoutMarginRows();
  }
  // The pass for a change the page's observers heard, which may have moved the page.
  function layoutMovedPage() {
    pageMoved = pass;
    layoutMarginRows();
  }

  // Reads the page-wide geometry and held-row set shared across one layout pass.
  function createPassContext(): PassContext {
    const { scrollX: windowX, scrollY: windowY } = window;
    const lane = root.getBoundingClientRect();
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
    const holding = heldRows();
    heldAtPass = holding;
    const main = marginColumn();
    // A full-height workspace (`--lf-full-height: 1` on `main`) fills the viewport
    // without scrolling the document, so its pins stay inside the viewport rather than
    // causing document overflow below a workspace footer.
    const documentScrolls =
      !/^(hidden|clip)$/.test(getComputedStyle(pageScroller).overflowY) &&
      !/^(hidden|clip)$/.test(getComputedStyle(document.body).overflowY) &&
      getComputedStyle(main).getPropertyValue("--lf-full-height").trim() !== "1";
    const columnRect = proseRect(main);
    const shell = shellRight();
    const stands = railStands(main);
    const rootStyle = getComputedStyle(document.documentElement);
    const hang = parseFloat(rootStyle.getPropertyValue("--lf-rail-hang")) || 0;
    const pinInset = parseFloat(rootStyle.getPropertyValue("--lf-pin-inset")) || 0;
    const ringRoom =
      parseFloat(rootStyle.getPropertyValue("--lf-focus-ring-room")) || 0;
    const railInner = columnRect.right + hang;
    return {
      windowX,
      windowY,
      lane,
      checked,
      outsideWindow,
      holding,
      documentScrolls,
      main,
      shell,
      stands,
      pinInset,
      ringRoom,
      railInner,
      bands: new Map(),
      folds: foldsNow(),
    };
  }

  // Returns a row's retained seating record if it is still valid for this pass or can
  // be carried outside the viewport, or null when the row must be read afresh.
  function keptSeating(row: HTMLElement, options: RowOptions, context: PassContext) {
    const { holding, windowX, windowY, outsideWindow } = context;
    const seating = holding.has(row) ? null : seatings.get(row);
    if (seating && seating.rail !== railAt(context)) return null;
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
    if (
      !outsideWindow(
        Math.min(now.top, seating.band.top + bandShift, seating.seatTop + bandShift),
        Math.max(
          now.bottom,
          seating.band.bottom + bandShift,
          seating.seatBottom + bandShift,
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
  function readRows(context: PassContext) {
    const { main, stands, railInner, bands } = context;
    const keeping = new Map<HTMLElement, Seating>();
    const present: { row: Node; at: Node | null }[] = [];
    // The half that decides rail or pin is a rail marker's: a pin's entries are smaller.
    // Read once a row could stand in the rail, since every other row pins whatever the
    // size, and with no rail entry live the reading inserts and removes a measuring
    // clone, which restyles the whole document (`restingRail`).
    let railEntry: number | undefined;
    const railEntrySize = () => {
      if (railEntry !== undefined) return railEntry;
      let nativeEntry: HTMLElement | null = null;
      for (const {
        row: { element: row },
      } of rows.values()) {
        if (postures.get(row) === "pin" || withheld.has(row)) continue;
        nativeEntry = row.querySelector<HTMLElement>(".lf-margin-entry:not([hidden])");
        if (nativeEntry) break;
      }
      return (railEntry =
        nativeEntry?.offsetWidth || restingRail(root, projection, railRows()).entry);
    };
    const reaches = new Map<Element, { right: number; clip: number | null }>();
    const reads: Read[] = [];
    // A row kept from its record stays watched as the pass that read it watched it, and
    // a row gone stays watched until a pass reads every row, at the cost of a pass should
    // one of its boxes resize meanwhile.
    const geometry = new Set(
      seatings.size ? [...wantedGeometry].filter((node) => node.isConnected) : [],
    );
    const crossed = new Set(
      seatings.size ? [...covered].filter((node) => node.isConnected) : [],
    );
    const parents = new Set<ParentNode>();
    // What a picture draws (a tag declaring `visual`) is the picture's to report as it
    // moves (shared/widget-events.js, `LAYOUT`), and the picture may draw it afresh inside a
    // size delivery (lf-chart.js), where a box the layer watched leaving the page is a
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
      // The walk that keeps a pin off what it covers crosses the target's own shadow
      // tree (`coverIn`), so any change there places the pins again (`heardPage`).
      const own = openRoot(target);
      if (own) {
        crossed.add(own);
        hearTargetChanges(own);
      }
      for (const box of boxes) geometry.add(box);
      for (const parent of around) {
        if (parents.has(parent)) continue;
        parents.add(parent);
        for (const sibling of builtIn(parent, "children"))
          if (!inChrome(sibling)) geometry.add(sibling);
      }
    }
    // The rows in their place in the order, which decides between rows that ask for one
    // seat, whatever order they registered in.
    const ordered = [...rows.values()].sort(
      (a, b) => a.options.order - b.options.order,
    );
    for (const {
      row: { element: row, key },
      options,
    } of ordered) {
      const seating = keptSeating(row, options, context);
      if (seating) {
        const { read } = seating;
        read.options = options;
        keeping.set(row, seating);
        present.push({ row, at: read.point ?? read.passageNode ?? read.target });
        reads.push(read);
        continue;
      }
      const hide = (at: ReturnType<typeof carriers.stoodAt>) =>
        reads.push({
          row,
          key,
          options,
          lane: at?.lane ?? ROOT_LANE,
          container: at?.container,
          home: at?.home,
          shown: false,
        });
      const target = options.anchor();
      if (!target?.isConnected) {
        present.push({ row, at: null });
        hide(null);
        continue;
      }
      // A target inside skipped content or a closed box (a closed disclosure, an
      // unchosen tab, or a hidden deck card) has nowhere to stand, and every reading
      // below would force skipped content's style and layout to say so. Withheld like a
      // target that has scrolled away, it is anchored by the pass that runs once it is
      // drawn or opened (`unshown`), and keeps the lane it stands in meanwhile.
      if (unshown(target, options)) {
        present.push({ row, at: null });
        hide(carriers.stoodAt(row));
        continue;
      }
      const anchor = targetBox(target);
      anchors.set(row, anchor);
      // Level with the row a gesture pointed into, where the row's comment has one
      // (readings/anchor-line.js), or with the first line of the passage its comments
      // quote; otherwise level with the target's top.
      const point = options.point();
      const words = quotedBoxes(options);
      const passageNode = words.length ? wordsStart(options) : null;
      observeGeometry(point ?? target);
      const at = point ?? passageNode ?? target;
      present.push({
        row,
        at,
      });
      const region = enclosingScroller(at);
      const scroller =
        (renderedUnder(target, region) && verticalScroller(target, bands, region)) ||
        region;
      const rootLane = scroller === pageScroller;
      const box = anchor.getBoundingClientRect();
      // Undo stays where a change's words stood, though accepting a cut leaves none.
      const whole =
        shownExtent(target) ?? (options.answers ? emptyExtent(target) : null);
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
      const blockNode = preformatted
        ? null
        : passageNode
          ? passageBlock(passageNode, target)
          : point
            ? null
            : runBlock(target);
      const blockWhole = blockNode && shownExtent(blockNode);
      const blockBox =
        blockWhole && clippedRect(blockWhole, blockNode, bands, scroller);
      const block = blockNode && blockBox ? { node: blockNode, box: blockBox } : null;
      const line = point?.getBoundingClientRect() ?? words[0];
      const top =
        extent && line ? clamp(line.top, extent.top, extent.bottom) : extent?.top;
      const besideRail = railBeside(region);
      const size = stands && besideRail ? railEntrySize() : 0;
      const place = rowPlacement({
        railStands: stands,
        besideRail,
        blockRight: reach(anchor, box, main, reaches),
        railInner,
        half: size / 2,
      });
      if (place === "pin" && options.railOnly) {
        hide(carriers.stoodAt(row));
        continue;
      }
      const shown = Boolean(extent && visibleTargetParts(target).length);
      reads.push({
        row,
        key,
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
        lane: rootLane ? ROOT_LANE : null,
        shown,
        place,
        box,
        subject: line ?? box,
        extent,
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

  // Phase 2: Posture determines row size. Write every posture before measuring those
  // sizes; every coordinate is then written together after packing.
  function writePostures(
    reads: readonly Read[],
    keeping: ReadonlyMap<HTMLElement, Seating>,
  ) {
    for (const { row, target, shown, place } of reads) {
      if (keeping.has(row)) continue;
      withhold(row, !shown);
      if (!target) continue;
      if (postures.get(row) !== place) {
        // A push in one posture says nothing of where the row stands in the other.
        pushes.delete(row);
        postures.set(row, place);
        row.dataset.lfPlace = place;
      }
    }
  }

  // Phase 3: Packing reads every row's size, prepares pin obstacles and solves every
  // row's final seat in one shared held-and-arrival order.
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
      ringRoom,
      railInner,
      documentScrolls,
      folds,
    } = context;
    // Position comes directly from the target reading, independently of the row's
    // previous spot. A kept row stands as its record read it, where the scroll since has
    // carried it.
    const placed: PlacedRow[] = reads.filter(shownRead).map((read) => {
      const seating = keeping.get(read.row);
      if (seating) {
        const dx = seating.frame.x - windowX + (seating.moved?.x ?? 0);
        const dy = seating.frame.y - windowY + (seating.moved?.y ?? 0);
        return {
          key: read.row,
          rect: shifted(seating.home, dx, dy),
          held: false,
          answers: read.options.answers,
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
      const { width, height } = box;
      // Keep a seat the user is holding. Focus moving into a carried row could hold
      // its stale seat before the pass has checked it.
      const held =
        pushes.has(read.row) && holding.has(read.row) && !seatings.get(read.row)?.moved;
      return {
        key: read.row,
        rect: {
          left: read.place === "pin" ? read.extent.right - pinInset - width : railInner,
          right:
            read.place === "pin" ? read.extent.right - pinInset : railInner + width,
          top: read.top,
          bottom: read.top + height,
        },
        held,
        // At its distance from its words, as a rail row is held, since they may have moved.
        ...(read.place === "pin" && held
          ? { holding: shifted(box, 0, read.top + pushes.get(read.row)! - box.top) }
          : {}),
        answers: read.options.answers,
        came: came.get(read.row),
        pushed: pushes.get(read.row),
        read,
      };
    });
    const deciding = placePins(placed, {
      bands,
      shell,
      pinInset,
      ringRoom,
      documentScrolls,
      folds,
    });
    // A record no row of this pass seats is dropped with its row's seat.
    const taken = new Set(placed.map(({ key }) => key));
    for (const row of seatings.keys()) if (!taken.has(row)) seatings.delete(row);
    const occupied = new Footprints();
    // One order (`inSeatingOrder`) owns both postures. A posture solver produces its final
    // rectangle once; later rows avoid it rather than translating an earlier clear seat.
    for (const entry of inSeatingOrder(placed)) {
      const { kept: seating, dx = 0, dy = 0 } = entry;
      if (seating) {
        // Seated from its record, the scroll and its subject's move since carrying what
        // it read.
        const scroll = { x: seating.frame.x - windowX, y: seating.frame.y - windowY };
        const pin =
          seating.pin &&
          (dx || dy
            ? shiftedPin(seating.pin, scroll, seating.moved ?? undefined)
            : seating.pin);
        entry.pin = pin && { ...pin, folded: folds.stands(entry.key) };
        entry.fold = seating.fold;
      }
      entry.home = entry.rect;
      occupied.add(placePinEntry(entry, occupied, shell, folds, deciding));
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
    const { windowX, windowY, lane, checked, outsideWindow, holding, documentScrolls } =
      context;
    // A push says where a seated row stands, so a row that no longer stands has none.
    for (const row of pushes.keys()) if (!taken.has(row)) pushes.delete(row);
    // What the next pass may seat this row from without reading it (`seatings`), where
    // the row is one that keeps a record: a record read afresh this pass, or the one it
    // kept.
    const recordSeating = (entry: PlacedRow, seatTop: number, seatBottom: number) => {
      const { key: row, read } = entry;
      const keeps =
        documentScrolls &&
        !holding.has(row) &&
        read.scroller === pageScroller &&
        !read.carrier &&
        !read.cuts.length;
      if (!keeps) seatings.delete(row);
      else if (!entry.kept)
        seatings.set(row, {
          frame: { x: windowX, y: windowY },
          read,
          home: entry.home ?? entry.rect,
          seatTop,
          seatBottom,
          pin: entry.pin ?? null,
          fold: entry.fold ?? null,
          band: entry.band!,
          pass,
          moved: null,
          rail: railAt(context),
        });
    };
    const seated = placed.map((entry) => {
      const { key: row, rect, read, visualLeft, step = 0, push = 0 } = entry;
      const top = rect.top + push;
      return {
        entry,
        row,
        rect,
        read,
        push,
        left: (visualLeft ?? rect.left) + step,
        top,
      };
    });
    for (const { entry, row, rect, read, push, left, top } of seated) {
      const { kept, dy = 0 } = entry;
      if (kept?.moved) {
        // The pass this asks for reads the row afresh, since it finds the row's record
        // standing by the window (`keptSeating`). So each pass it asks for carries fewer
        // rows, and the asking ends.
        kept.seatTop = top - dy;
        kept.seatBottom = rect.bottom + push - dy;
        if (!outsideWindow(top, rect.bottom + push)) afterScript(layoutMarginRows);
      }
      pushes.set(row, top - read.top - dy);
      recordSeating(entry, top, rect.bottom + push);
      if (read.carrierPaint) {
        carriers.paintCarrier(read.carrierPaint);
        setStyle(row, "margin-left", layoutPx(left));
        setStyle(row, "margin-top", layoutPx(top));
        continue;
      }
      setStyle(row, "margin-left", layoutPx(left - lane.left));
      setStyle(row, "margin-top", layoutPx(top - lane.top));
    }

    readWindow = checked;
    foldsState.set(context.folds.publish());
  }

  // On a phone a pin with no clear seat would hide letters of the text, so the words it is
  // about stand for it: the row isn't painted and takes no press until the user taps them
  // or reaches it by the keyboard (annotation-theme.css, `data-lf-carried`;
  // margin-projection.ts, `openCarried`). A change is marked while it does (elements.css),
  // since a decided one wears nothing of its own.
  function pinOverWords({ rect, pin, read }: PlacedRow) {
    const { options, block, place, words } = read;
    if (!pin || place !== "pin" || windowHoldsCard() || !options.carried) return false;
    // Only a comment's marked words and a change's answer a tap.
    if (!words && !options.answers) return false;
    // A change that left no words still stands where they were.
    if (!block && options.answers !== "settled") return false;
    const reach = pin.inset ?? 0;
    const face = {
      left: rect.left + reach,
      right: rect.right - reach,
      top: rect.top + reach,
      bottom: rect.bottom - reach,
    };
    return pin.words.some((word) => overlaps(word, face));
  }
  const markCarriers = syncAttrMap(RUNTIME_PAINT_ATTRIBUTE.carries);
  function writeCarried(placed: readonly PlacedRow[]) {
    const marked = new Map<Element, string>();
    for (const entry of placed) {
      const carried = pinOverWords(entry);
      setAttrIfChanged(entry.key, "data-lf-carried", carried ? "" : null);
      const { target, options } = entry.read;
      if (carried && options.answers) marked.set(target, options.answers);
    }
    markCarriers(marked);
  }

  // A pass prepares fresh seats only where a row has no usable record (`seatings`).
  // It still walks and packs every row, including rows carried from their records, and
  // checks each seat for writes. That work grows with the page: after a page move, a
  // wheel step that reaches a stale seat runs a pass over every row.
  function layoutMountedRows() {
    pass += 1;
    laidOutScrollX = scrollX;
    const context = createPassContext();
    const { reads, keeping, geometry, crossed } = readRows(context);
    writePostures(reads, keeping);
    const { placed, taken } = solveSeating(reads, keeping, context);
    const regions = carriers.readCarriersAndRegions(reads, keeping, {
      bands: context.bands,
      shell: context.shell,
      stands: context.stands,
    });
    const homes = carriers.arrangeLanesAndCarriers(reads, regions);
    if (rows.size) geometry.add(document.body).add(context.main);
    for (const scroller of carriers.lanes.keys()) geometry.add(scroller);
    watchGeometry(geometry);
    covered = crossed;
    writeLayout(placed, taken, context);
    writeCarried(placed);
    // The rows of a page still loading came together, however many passes they took.
    if (!pagePresented()) came.clear();
    publishHomes(homes);
  }

  // The homes the rail last reported it drew. It draws again only for homes that differ
  // from those by value, so a pass whose homes it already shows ends here, and any other
  // ends with its report.
  let inRail: readonly LaneHome[] = noHomes;
  function publishHomes(homes: readonly LaneHome[]) {
    homesState.set(homes);
    if (Equal.equals(homes, inRail)) ended();
  }
  function homesDrawn(homes: readonly LaneHome[]) {
    if (homes === inRail) return;
    inRail = homes;
    ended();
  }
  function ended() {
    invalidate(marginLaidOut);
    rowsChanged();
  }

  // A window resize can change the posture, target positions and bounds of every row.
  window.addEventListener(
    "resize",
    () => {
      seatings.clear();
      pushes.clear();
      scheduleMarginLayout();
    },
    { signal },
  );
  const stopFollowing = onLocationChange((node) => {
    const row = node && closestAcross(node, ROW);
    if (row instanceof HTMLElement && seatings.get(row)?.moved) layoutMarginRows();
  });
  hearTargetChanges(document);
  const stopScrolls = watchScrolls((source) => {
    if (!source) return;
    if (source === pageScroller) {
      if (scrollY < readWindow.top || scrollY > readWindow.bottom) scheduleRowLayout();
    } else if (!inChrome(source)) pageMoved = pass;
  });
  const stopScrollEnds = watchScrollEnds((box) => {
    if (inChrome(box)) return;
    if (box === pageScroller) {
      if (scrollX !== laidOutScrollX && carriers.hasVerticalCarriers())
        scheduleMarginLayout();
      return;
    }
    // A vertical scroller with a lane of its own carries and clips its rows in CSS.
    // Re-lay out only when anchors misplace on scroll (scaled slides in Firefox) or
    // when a non-lane scroller (horizontal scroll box, or scroller inside a target)
    // scrolled a row's subject.
    if (carriers.lanes.has(box) ? scrollMisplacesAnchors(box) : hasRowIn(box))
      scheduleMarginLayout();
  });

  const self = {
    register,
    unregister,
    redrawn,
    near: near as ReadonlySet<HTMLElement>,
    rowsChanged,
    row: (key: string) => rows.get(key)?.row,
    rowOf: (node: Node | null) => drawn.get(closestAcross(node, ROW)!)?.row ?? null,
    // The rail's nav, where the walk tells the rail's own focus from the page's.
    nav: projection,
    homes: homesState.atom,
    folded: foldsState.atom,
    // A reading hold needs the folded page's scroll range in the fold's own task, so
    // this reads any changes the observer has yet to deliver and replaces the old row
    // seats before they can extend the range the hold scrolls in.
    flush,
    homesDrawn,
    standsWithheld,
    // The posture the last pass stood a row in, or none while it has yet to stand.
    posture: (row: Element | null) =>
      row instanceof HTMLElement ? postures.get(row) : undefined,
    spot,
    standHome: carriers.standHome,
    // Its listeners go with the scope's `signal`, which its passes and the frames left
    // pending check too.
    close() {
      pageChanges.disconnect();
      sizes.disconnect();
      watchNear.disconnect();
      stopFollowing();
      stopScrolls();
      stopScrollEnds();
      cancelRender(geometryObservation);
      homesState.dispose();
      foldsState.dispose();
    },
  };
  return self;
}
