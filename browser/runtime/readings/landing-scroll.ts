/* Document-local scrolling through the boxes holding a destination.
 *
 * Anchor travel and widget walks share this operation: the owning reading region
 * places the destination at its landing band, then each enclosing region reveals
 * what the inner move leaves out of view. A start landing reveals a short destination
 * whole and the opening of one taller than its enclosing region.
 * These moves keep the sideways reading position across shadow boundaries.
 * CSS scroll-padding and the destination's scroll-margin state landing room. The
 * destination's inherited header slot also clears headers over only its own region,
 * such as an embedded tab strip; a declared margin and that slot are alternative
 * readings of the same clearance, never added twice. A nearest landing takes its
 * bottom margin too, which clears a pinned foot such as a long thread's reply row.
 * Sideways it takes the destination's inline margins, so a focused control brought in
 * from a sideways scroller's end keeps its ring's room there as it does at a foot.
 * Full placement first reveals inner overflow, each box moving the destination
 * nearest with the clearance a nearest landing keeps in its reading region. A box no
 * reading region moves reveals it the same way, as a fixed layer's list and a reveal
 * bounded `within` one box do, so a walked item keeps its ring's room at that box's
 * edge too. Both operations stop at this document, so a sample never scrolls its
 * containing page, and a reveal bounded `within` one box stops there. End alignment
 * reveals a tall destination's closing edge through enclosing reading regions. Every
 * script reveal comes through here, a reveal bounded to one box included: a
 * hand-rolled `scrollTop` sum is one more reading of the band that can disagree with
 * this one (`src/leaf/source/js_lint.py`, `js-scroll-write`).
 *
 * Finish drawing the destination and the content around it before asking to
 * scroll. A page walk glides through its reading regions together. The next
 * key finishes that glide before reading the page. Other reveals move at once.
 *
 * Room and being shown are this module's too, so a landing that asks whether to move
 * reads the same arithmetic the move then does. A destination's room (`landingRoom`) is
 * the least extent, on each axis, of the window and of every landing band clipping it
 * there, less the clearance each region the landing moves leaves at its top, and the
 * destination's own at its foot: what a landing can show of it at once. `fitsWhole`
 * compares it with that room, and `fitsRun` checks whether the vertical run from a
 * start element's top to a later element's foot fits its room. Where a landing would
 * leave a destination (`landedBox`) is read by the same arithmetic, so a surface that
 * would stand over it there can give way first (panel/panel-keyboard-controller.ts,
 * `clearFor`).
 *
 * Every nearest landing first asks whether the destination is already shown
 * (`alreadyShown`), so one that follows the user, a Tab's arrival, entering a reply or
 * returning to a thread, and one that takes them somewhere, travel and the walks, ask
 * one question: whether the user sees it. They see it whole (dom/geometry.js,
 * `seenRect`, which takes away the box the chrome covers where its motion leaves it, so
 * a control beside the floating panel stays put, and one a view of the panel is opening
 * over is not shown) along each axis where it fits its room, all of it but what the
 * boxes between it and the nearest box that scrolls it clip (`landable`), since no
 * landing moves those. Where the user is on or inside it, they also see its ring's room
 * (see below), cut the same way, unless a nearest landing would move nothing
 * (`landsStill`), as where the room runs past an edge no scroll carries the control
 * away from: a window's side the page can't scroll toward, either end of a strip that
 * stands at that end, or the window's edge around a box fixed in the window, such as
 * the comment box. Where it is taller than its room, a nearest landing's own moves
 * bring no more of it in, so a box taller than the window that the user sees only part
 * of still comes in as far as it fits, and a fold the user goes to opens from its
 * start. Travel and the walks land a destination at its start or centre rather than
 * nearest, and ask the question of that landing (`block`): a box taller than its room
 * is shown there only where that landing would move nothing, so travel to a section the
 * user is reading inside, or to a file of a diff they have read down, still lands its
 * opening. Its edges are compared at layout precision (lib/keeps.js,
 * `atLayoutPrecision`): a box a landing put flush at an edge reads back a float's
 * rounding past it in Firefox, and a reading that counted it unseen would land it again
 * and enter travel's history. Only a box growing under the user's keystrokes skips the
 * question, keeping its foot in the band as the browser keeps a caret (`keepInBand`).
 * `sideways: false` keeps every box's sideways place, for a landing that aligns what
 * the user is already reading, such as `g z` and a diff's file.
 *
 * The question asks what the user sees rather than whether a landing would move,
 * because a landing keeps a box further in than the user needs to see it: below the
 * room it keeps under the headers, and above the room it keeps over the floating
 * panel's cover in every column (dom/geometry.js, `footCover`). So a landing would move
 * a box the user already sees there. Where the user doesn't see a ring's room, the
 * landing is asked whether it would move at all, so a control whose room runs past such
 * an edge moves into the band when it stands in the room under the headers or over the
 * panel's cover. A landing also places room an
 * inner box hides, so a row flush with a scrolling pane's end, at the band's edge,
 * moves the page by that room. These paths are rare, and on a rare path the page may
 * move (SOUL.md, "Keep Leaf's code plain"): asking the landing axis by axis kept the
 * first still at the cost of an axis parameter through its moves, and keeping both
 * still takes a model of which edges a scroll can carry a control away from.
 *
 * A landing is the reader's choice of where each box it moves stands (dom/scrolling.js).
 * Count it as it starts, including an instant landing: navigation can change layout
 * in the same task, so its scroll end alone cannot distinguish the landing from
 * anchoring or a clamp before the keeper restores that layout change.
 *
 * A destination the user is on is measured by the box that wears its focus ring
 * (dom/focus-box.js, `ringBox`), with its own margins, the ring's room: a playground's choice
 * rings its radio and words together, and a landing that measured the radio left the
 * face's ring cut at its pane's foot. Where that box is longer than its room, or holds
 * the control in a box that scrolls, the destination is its own box again, so the user
 * still sees the control. Every other
 * destination is its own box, without its margins: a landing that takes the user
 * somewhere asks before focus arrives, and a row under a pinned file header, whose top
 * margin is that header's height, is shown where it stands just below it.
 *
 * A Tab's arrival lands here too, after the browser's own reveal. The browser reveals a
 * focus arrival only when it counts it out of view: Firefox when less than about a line
 * of it shows, on either axis, and Chromium across only when none of it shows; and
 * neither knows the box that wears its ring. So a control partly past a scroller's edge
 * stayed cut there, a link at a wide table's end in both engines, and in Firefox a
 * radio whose box showed whole while its ring was cut. An arrival lands nearest, which
 * moves nothing where its ring already shows (`alreadyShown`, out to its margins), so a
 * control in a stuck header the user sees whole stays put, and reads the margins and
 * padding the browser's reveal reads.
 */
import { localScrollBy } from "../dom/element-frame.js";
import { scrollAxes } from "../dom/element-axes.js";
import { deepFocus } from "../dom/focus-targets.js";
import { onCurrentLocation } from "../dom/focus.js";
import { ringBox } from "../dom/focus-box.js";
import {
  carried,
  clippedPlace,
  fixedInWindow,
  landingBand,
  placeBox,
  placeHolder,
  scrollContainer,
  seenAtRest,
  seenRect,
  shownWindow,
  visibleBand,
} from "../dom/geometry.js";
import { atLayoutPrecision } from "../lib/keeps.js";
import { scrollMoves } from "../lib/scroll-range.js";
import { scrollersOf } from "./scroll-containers.js";
import { pageScroller, placeKept, startScroll } from "../dom/scrolling.js";
import { clippingAxes, nearestScrollBy } from "../lib/rect.js";
import { motion } from "../dom/motion.js";
import { motionTime } from "../lib/motion-timing.js";
import { inputCount, onUserInput } from "../dom/user-inputs.js";
import { cancelRender, nextFrame, nextRender } from "../lib/frame-pass.js";
import {
  nativeLayerHolding,
  nativeLayerKind,
  popoverOpener,
  renderedParent,
  renderedUnder,
  under,
} from "../lib/shadow-tree.js";
import { inChrome } from "../base/ui-marks.js";
import { scrollDrawn, setScroll } from "../dom/arrivals.js";
import type { Box } from "../base/box.js";
import {
  landingNode,
  partOwner,
  type Destination,
  type LandingTarget,
} from "../dom/arrival-plan.js";
// A link to a widget part keeps the named widget’s margin at the document. Its part’s
// own margins still position it in each nested scrollport.
function namedMargin(target: LandingTarget) {
  const owner = partOwner(target);
  return owner ? scrollMargin(owner) : 0;
}
type MarginSide = "Top" | "Right" | "Bottom" | "Left";
type ScrollMove = { box: Element; local: number; moved: number };
// The browser snaps a scroll to the device's pixels, so a move asked to travel a
// fraction goes up to a pixel further than asked about half the time. A box held at the
// band's edge, as a growing reply row is (`keepInBand`), would be carried past it by a
// pixel under the user's aim, so its move travels only the whole pixels, leaving it less
// than a pixel short. Every other landing reveals, and keeps the browser's snapping: cut
// short, a target a fraction past an inner scrollport's edge would stay clipped there.
const snappedToward = (from: number, top: number) => {
  const scale = window.devicePixelRatio || 1;
  const snapped = (top > from ? Math.floor : Math.ceil)(top * scale) / scale;
  return top > from ? Math.max(from, snapped) : Math.min(from, snapped);
};

// A landing counts as the reader's choice unless it restores a place they had.
// A growing box stays just inside the edge (`snappedToward`).
const land = (
  box: Element,
  by: { top?: number; left?: number },
  { kept = false, held = false }: { kept?: boolean; held?: boolean } = {},
) => {
  const { scrollTop, scrollLeft } = box;
  const asked = scrollTop + (by.top ?? 0);
  const top = held ? snappedToward(scrollTop, asked) : asked;
  if (!setScroll(box, { top, left: scrollLeft + (by.left ?? 0) })) return;
  if (kept) placeKept(box);
  else startScroll(box);
};

// A destination's landing margin on one side. A range has none of its own and takes the
// larger of those of the elements it starts and ends with, so a side list's run of a
// group's label and a tab keeps the room the tab's ring needs (lf-tabs.js, `#showTab`).
function scrollMargin(where: Destination, side: MarginSide = "Top"): number {
  if (!(where instanceof Range))
    return (
      Number.parseFloat(
        getComputedStyle(where).getPropertyValue(`scroll-margin-${side.toLowerCase()}`),
      ) || 0
    );
  const edges = [
    where.startContainer.childNodes[where.startOffset],
    where.endContainer.childNodes[where.endOffset - 1],
  ].filter((edge) => edge instanceof Element);
  return edges.length ? Math.max(...edges.map((edge) => scrollMargin(edge, side))) : 0;
}

// The element a landing shows of `where` (see the header): the box wearing its ring
// where that fits the room a landing has and nothing between them scrolls, and
// otherwise `where` itself, since the user must still see the control they stand on. A
// ring box longer than its room never shows whole, and one around a scroller holding
// the control shows while the scroller carries the control out of view, as a margin
// card rings for a message its transcript holds and a file editor rings its frame for
// the content its scroller holds.
function shownFor(where: Destination): Destination {
  if (where instanceof Range) return where;
  const ring = ringBox(where);
  if (ring === where) return where;
  for (let at = renderedParent(where); at && at !== ring; at = renderedParent(at))
    if (scrollContainer(at)) return where;
  const box = placeBox(ring);
  const room = roomAround(ring, where);
  return box.height <= room.height && box.width <= room.width ? ring : where;
}
// The box a landing has to show of `where` (`shownFor`).
const destinationBox = (where: Destination) => placeBox(shownFor(where));
const holderOf = (where: Destination) => placeHolder(shownFor(where));

// What stands over `holder` in `box`. A sideways scroller restarts the header slot
// without becoming the vertical reading region; `visibleBand` reads the headers outside
// it.
const readingTop = (holder: Element | null, box: Element, band: Box) =>
  visibleBand(box, holder)?.top ?? band.top;

function topMargin(
  where: Destination,
  box: Element,
  band: Box,
  holder: Element | null = holderOf(where),
) {
  return Math.max(scrollMargin(where), readingTop(holder, box, band) - band.top);
}

// The room a landing has for `where`, as a width and a height (see the header). Each box
// bounds the axes it clips. Each region the landing moves also takes the clearance the
// move leaves at its top: the destination's own in the region that lands it, and in each
// region around that, what stands over the inner region's box, as
// `scrollIntoReadingBand` reads it. With `until`, the height is the room for the run
// from `where`'s top to `until`'s foot, which is what a landing at `where`'s start
// promises of a later node; only the boxes holding the whole run bound it.
const landingRoom = (where: Destination, until?: Element) =>
  roomAround(shownFor(where), where, until);

// The same room for `where` shown as `shown`, the box it or its ring stands in. The
// boxes clipping a range start at the element holding it, and an element's at its parent.
// The window's room leaves out the cover `shown` stands in, as the floating panel covers
// none of the thread its view shows.
function roomAround(shown: Destination, where: Destination, until?: Element) {
  const holder = placeHolder(shown);
  const regions = new Map<Element, Element | null>();
  let previous = null;
  for (const box of scrollersOf(shown)) {
    regions.set(box, previous);
    previous = box;
  }
  const across = placeBox(shown);
  let { width, height } = shownWindow({ across, item: holder });
  for (
    let box = shown instanceof Range ? holder : renderedParent(shown);
    box instanceof Element;
    box = renderedParent(box)
  ) {
    const band =
      (!until || until === where || renderedUnder(until, box)) &&
      landingBand(box, across);
    if (band) {
      const axes =
        box === pageScroller
          ? { x: true, y: true }
          : clippingAxes(getComputedStyle(box));
      const inner = regions.get(box);
      const clearance =
        inner === null
          ? topMargin(where, box, band, holder) + scrollMargin(until ?? where, "Bottom")
          : inner
            ? Math.max(0, readingTop(inner, box, band) - band.top)
            : 0;
      if (axes.x) width = Math.min(width, band.right - band.left);
      if (axes.y) height = Math.min(height, band.bottom - band.top - clearance);
    }
    if (box === pageScroller || fixedInWindow(box)) break;
  }
  return { width, height };
}

export function fitsWhole(where: Destination) {
  const box = destinationBox(where);
  const room = landingRoom(where);
  return box.height <= room.height && box.width <= room.width;
}

// Whether landing at `start`'s top keeps the vertical run down to `end`'s foot inside
// `landingRoom(start, end)` — clear of headers over `start`, the floating panel, and
// `end`'s bottom margin. Both must draw a box (an unshown box measures (0,0) at the
// document's origin) with `start` at or above `end`.
export function fitsRun(start: Element, end: Element) {
  const from = placeBox(start);
  const to = placeBox(end);
  return (
    from.height > 0 &&
    to.height > 0 &&
    from.top <= to.top &&
    to.bottom - from.top <= landingRoom(start, end).height
  );
}

// `where`'s box (`destinationBox`) out to its margins, the ring's room. A negative
// margin, which lets a landing leave a control above the band's top, as one in a stuck
// header (element-marks.css), takes nothing from the box: the user must see all of it.
function marginBox(where: Destination, box: DOMRect) {
  const margin = (side: MarginSide) => Math.max(0, scrollMargin(where, side));
  const top = margin("Top");
  const left = margin("Left");
  return new DOMRect(
    box.left - left,
    box.top - top,
    box.width + left + margin("Right"),
    box.height + top + margin("Bottom"),
  );
}

// What of `out` a landing can show: all of it but what the boxes between `shown` and the
// nearest box that scrolls it clip, which no landing moves, as a joined option group's
// own edge cuts the ring's room around its row. A box that scrolls, as a wide table's
// does sideways, is one a landing moves.
function landable(shown: Destination, out: DOMRect): Box {
  for (
    let box = shown instanceof Range ? placeHolder(shown) : renderedParent(shown);
    box instanceof Element;
    box = renderedParent(box)
  )
    if (scrollContainer(box)) return clippedPlace(shown, new Map(), out, box) || out;
  return out;
}

// Whether `seen`, what the user sees of `want`, covers it along each axis where `box`
// fits `room`. Along an axis where it is longer, the landing's own arithmetic answers
// (see `alreadyShown`), so this asks nothing there.
function seesWhole(
  seen: Box,
  box: DOMRect,
  want: Box,
  room: { width: number; height: number },
) {
  const along = (
    start: "top" | "left",
    end: "bottom" | "right",
    length: number,
    size: number,
  ) =>
    atLayoutPrecision(length) > atLayoutPrecision(size) ||
    (atLayoutPrecision(seen[start]) <= atLayoutPrecision(want[start]) &&
      atLayoutPrecision(seen[end]) >= atLayoutPrecision(want[end]));
  return (
    along("top", "bottom", box.height, room.height) &&
    along("left", "right", box.width, room.width)
  );
}

// Whether the user is on `where` or inside it, so it wears its ring and is measured out
// to the ring's room (see the header).
const ringed = (where: Destination) =>
  where instanceof Element && where.matches(":focus-within");

// `ringed` measures it out to its ring's room before the user is on it, for a choice of
// where focus will land made before it arrives (margin-roving.js, `seenRows`).
type ShownOptions = { block?: ScrollLogicalPosition; ringed?: boolean };
export const alreadyShown = (where: Destination, options?: ShownOptions) =>
  targetShown(where, options);
// The popover over the page that `shown` stands in, or null.
const pagePopover = (shown: Element | Range) => {
  const layer = nativeLayerHolding(placeHolder(shown));
  return layer && nativeLayerKind(layer) === "popover" && !inChrome(layer)
    ? layer
    : null;
};
// The box in the page a destination in a popover over the page stands at: the box its
// popover opens beside (lib/shadow-tree.js, `popoverOpener`), and where that box stands
// in a popover too, the box that one opens beside, out to a box in no page popover. Null
// where the destination stands in no page popover, and where the openers lead back to a
// popover already passed, as a menu's item and its submenu's Back name each other with
// both open, which leaves no box in the page to stand at. A destination in a popover
// shows only while that box shows, since Firefox holds a card whose phrase is out of
// view at the window's edge, far from the phrase.
function pageStand(shown: Element | Range): Element | null {
  const passed = new Set<Element>();
  let box: Element | null = null;
  for (let popover = pagePopover(shown); popover; popover = pagePopover(box)) {
    if (passed.has(popover)) return null;
    passed.add(popover);
    box = popoverOpener(popover);
    if (!box) return null;
  }
  return box;
}
export function targetShown(target: LandingTarget, options?: ShownOptions): boolean {
  const stand = pageStand(shownFor(landingNode(target)));
  return (!stand || shownHere(stand)) && shownHere(target, options);
}
// Whether `target` shows where it stands, its popover's place in the page aside.
function shownHere(
  target: LandingTarget,
  { block = "nearest", ringed: on = ringed(landingNode(target)) }: ShownOptions = {},
): boolean {
  const where = landingNode(target);
  const shown = shownFor(where);
  const box = destinationBox(where);
  const out = on ? marginBox(where, box) : box;
  // Past the chrome's covers where their motion leaves them, against which a landing
  // places the box, so one a view is opening over counts as covered.
  const seen = seenRect(shown, new Map(), out, true);
  if (!seen) return false;
  const room = landingRoom(where);
  const margin = namedMargin(target);
  if (margin > 0 && [...scrollersOf(shown)].includes(pageScroller)) {
    const band = landingBand(pageScroller, box);
    if (band) {
      const top = band.top + margin;
      seen.top = Math.max(seen.top, top);
    }
  }
  const sees = (want: Box) => seesWhole(seen, box, want, room);
  if (!sees(landable(shown, box))) return false;
  if (box.width > room.width && seen.right - seen.left < room.width) return false;
  const tall = box.height > room.height;
  if (!tall && (out === box || sees(landable(shown, out)))) return true;
  // A box longer than its room is shown where the landing would bring no more of it in,
  // by its own moves: a nearest landing filling its boxes, or as far as they can scroll,
  // and one at its start or centre with its opening at the band's top. One whose ring's
  // room the user doesn't see is shown where a nearest landing would move nothing (see
  // the header).
  return landsStill(target, tall ? block : "nearest");
}

// How far to scroll a box down so that `box`, where `where` stands, lands at `block` in
// `band`, as though the box carried it the whole way.
function placementBy(
  where: Destination,
  box: Box & { height: number },
  block: ScrollLogicalPosition,
  band: Box,
  margin: number,
) {
  const room = band.bottom - band.top;
  const place =
    block === "start"
      ? margin
      : block === "end"
        ? room - box.height - scrollMargin(where, "Bottom")
        : Math.max((room - box.height) / 2, margin);
  return block === "nearest"
    ? nearestScrollBy(
        box.top - margin,
        box.bottom + scrollMargin(where, "Bottom"),
        band.top,
        band.bottom,
      )
    : box.top - band.top - place;
}

// Work out the moves from the innermost reading region out, for both the
// actual landing and the panel's clearance check (`landedBox`). Each region
// sees only the distance the inner ones can carry the target. A sticky
// aside stops at its line even when the surrounding page can scroll further.
function readingBandMoves(
  target: LandingTarget,
  block: ScrollLogicalPosition,
  through?: Destination,
): { moves: ScrollMove[]; moved: number } {
  const where = landingNode(target);
  const shown = shownFor(where);
  const landed = placeBox(shown);
  const tail = through ? Math.max(0, placeBox(through).bottom - landed.bottom) : 0;
  const moves: ScrollMove[] = [];
  let margin = 0;
  // How far the moves found so far carry the destination up the window.
  let carry = 0;
  let inner: Element | null = null;
  for (const box of scrollersOf(shown)) {
    const scale = scrollAxes(box).y.y;
    const rect = new DOMRect(landed.x, landed.y - carry, landed.width, landed.height);
    const band = landingBand(box, rect);
    if (!band) break;
    const exterior = box === pageScroller ? namedMargin(target) : 0;
    let by;
    if (!inner) {
      margin = Math.max(exterior, topMargin(where, box, band));
      by = placementBy(where, rect, block, band, margin);
    } else {
      // An inner scroller restarts its own header slot. Read what covers its box
      // from the enclosing region, rather than reading the destination's reset slot.
      band.top = Math.max(band.top + exterior, readingTop(inner, box, band));
      let { top, bottom } = rect;
      bottom += tail;
      if (block === "start") top -= margin;
      else if (block === "end") {
        top = bottom - 1;
        bottom += scrollMargin(where, "Bottom");
      } else if (block === "nearest") bottom += scrollMargin(where, "Bottom");
      // Preserve a short destination's full extent. A tall one promises its opening
      // and as much as this region can show, rather than demanding its whole height.
      if (block === "start") bottom = Math.min(bottom, top + band.bottom - band.top);
      by = nearestScrollBy(top, bottom, band.top, band.bottom);
    }
    const local = scale === 0 ? 0 : carried(shown, box, by / scale);
    moves.push({ box, local, moved: local * scale });
    carry += local * scale;
    inner = box;
  }
  return { moves, moved: carry };
}

// Where travel's landing (`scrollIntoReadingBand`, centred, as anchor travel lands)
// would leave `where`: in the band where its regions can scroll that far, and short
// of it at a region's end.
export function landedBox(target: LandingTarget) {
  const rect = destinationBox(landingNode(target));
  const { moved } = readingBandMoves(target, "center");
  return new DOMRect(rect.x, rect.y - moved, rect.width, rect.height);
}

// A walk moves the actual scrollports on one timeline. Native smooth scrolling
// sets its own pace, which can leave a long walk in flight for most of a second.
// Scroll offsets cannot be animated by CSS, so sample the theme's curve each frame.
// A key finishes the move before it reads focus or geometry. A hand takes the
// page where it stands, and Back supersedes the move without a key (inputCount).
let glide: {
  focus: Element | null;
  stop: (finish: boolean) => void;
  land: () => void;
} | null = null;

// A walk brings its focused stop into view, as a sliding card brings a control
// with it. An anchored card can stay offscreen until the browser draws the last
// scroll (scrollDrawn). A fade, a paused or endless effect and motion on a
// pseudo-element bring the user nowhere.
export const movingIntoView = (node: Element) =>
  glide?.focus === node ||
  document.getAnimations().some((animation) => {
    const effect = animation.effect as KeyframeEffect | null;
    return (
      animation.playState === "running" &&
      effect?.target != null &&
      !effect.pseudoElement &&
      effect.getComputedTiming().endTime !== Infinity &&
      effect.getKeyframes().some((key) => "transform" in key || "translate" in key) &&
      under(node, effect.target)
    );
  });

function glideWalk(moves: ScrollMove[], remaining: () => ScrollMove[]) {
  const clock = motion(pageScroller, [], motionTime("--lf-motion-mark"));
  if (!clock) return false;
  const started = inputCount();
  for (const { box } of moves) startScroll(box);
  // The destination can move while the page draws. Each frame takes the
  // eased share of the distance still to go, from where the browser stands.
  let last = 0;
  const draw = (progress: number) => {
    const fraction = progress === 1 ? 1 : (progress - last) / (1 - last);
    last = progress;
    for (const { box, local } of remaining())
      setScroll(box, { top: box.scrollTop + local * fraction });
  };
  const stop = (finish: boolean) => {
    if (glide?.stop !== stop) return;
    if (frame === null) {
      if (!finish) glide = null;
      return;
    }
    release();
    cancelRender(frame);
    frame = null;
    clock.cancel();
    if (finish) draw(1);
    const drawn = finish && scrollDrawn();
    if (drawn)
      void drawn.then(() => {
        if (glide?.stop === stop) glide = null;
      });
    else glide = null;
  };
  const tick = () => {
    if (inputCount() !== started) return stop(false);
    const progress = clock.effect!.getComputedTiming().progress ?? 1;
    if (progress >= 1) return stop(true);
    draw(progress);
    frame = nextFrame(tick);
  };
  // The window lands a pending arrival before reading a key (landArrival).
  // Any other input takes the page at the position the reader sees.
  const release = onUserInput(() => stop(false));
  let frame: number | null = nextFrame(tick);
  glide = { focus: deepFocus(), stop, land: () => draw(1) };
  clock.finished.then(
    () => stop(inputCount() === started),
    () => {
      if (frame !== null) stop(false);
    },
  );
  return true;
}

function scrollIntoReadingBand(
  target: LandingTarget,
  block: ScrollLogicalPosition,
  {
    kept = false,
    held = false,
    walk = false,
    through,
  }: {
    kept?: boolean;
    held?: boolean;
    walk?: boolean;
    through?: Destination | undefined;
  } = {},
) {
  const remaining = () =>
    readingBandMoves(target, block, through).moves.filter(
      ({ moved }) => Math.abs(moved) >= 1,
    );
  const moving = remaining();
  if (!moving.length) return;
  glide?.stop(false);
  if (
    walk &&
    glideWalk(moving, () =>
      placeHolder(landingNode(target))?.isConnected ? remaining() : [],
    )
  )
    return;
  for (const { box, local } of moving) land(box, { top: local }, { kept, held });
}

// Reveal inner overflow before aligning its owning reading region. The ancestry
// walk ends at this document's scrollport or a fixed box; native scrollIntoView
// would continue through same-origin frames and move their containing pages.
// Horizontal inspection is nearest; vertical alignment is start, center, end,
// or nearest. Each box the walk moves reveals the destination nearest as the reading
// region does (`placementBy`), with its margins. An explicit alignment lets a passage
// prepare its inner overflow before its enclosing context lands in the reading band. A destination in a
// fixed layer, such as a modal's list, has no reading region: its boxes reveal it
// nearest, out to that layer. `within` ends the walk at that box, so only it and the
// boxes inside it move, each revealing the destination nearest: an item comes into
// its own strip or list while the page around it stays where the user reads. Native
// `scrollIntoView({container: "nearest"})` is no substitute: Firefox still scrolls the
// boxes around it (browser/browser-support.md, "Native reveal bounded to its scroller").
// A reveal that returns the reader to a place they had, as a restore brings back the
// control they were on, is `kept`: it is no choice of theirs, so a hold on their place
// open meanwhile still keeps it (user-place.js, `holdUserPlace`). Counted as their
// choice, a resize while a diff's new source drew took the hold's correction away and
// left the control they were on 262px down. `including` is a larger destination holding
// the target, such as a run from a group's label to the item, which the landing takes
// in its place where it fits whole (`fitsWhole`), so the label comes in with the item
// where there is room and the item comes in alone where there is not. A destination in
// a popover over the page lands as the user opens one: its boxes reveal it inside the
// popover, and the box in the page it stands at (`pageStand`) lands where it isn't
// shown, carrying the popover, which stands at that box, into view with it.
export const scrollIntoView = (
  target: Destination | null | undefined,
  options?: Parameters<typeof landTarget>[1],
) => landTarget(target, options);
export function landTarget(
  target: LandingTarget | null | undefined,
  {
    alignment,
    block = "start",
    within = null,
    sideways = true,
    kept = false,
    walk = false,
    including = null,
  }: {
    alignment?: Destination;
    block?: ScrollLogicalPosition;
    within?: Element | null;
    sideways?: boolean;
    kept?: boolean;
    walk?: boolean;
    including?: Destination | null;
  } = {},
) {
  if (!target) return;
  const intended = including && fitsWhole(including) ? including : target;
  const where = landingNode(intended);
  const aligned = alignment ?? intended;
  const shown = shownFor(landingNode(aligned));
  if (!placeHolder(shown)) return;
  const targetScroller = within ? null : scrollersOf(shown).next().value;
  if (block === "nearest" && landingNode(aligned) === where && targetShown(aligned))
    return;
  const popover = within ? null : pagePopover(shown);
  // Only a box that will move is asked to, as a first tab's ring room at its strip's
  // start moves nothing: a call that moves nothing still reads as a scroll the gesture
  // made (tests/shift_watch.js, "Scrolls a gesture makes").
  for (const { box, by } of innerMoves(intended, targetScroller, within, sideways))
    if (by.left || by.top) land(box, by, { kept });
  if (popover) {
    // The box it stands at stands in no page popover, so its own landing goes no
    // further than the page.
    const stand = pageStand(shown);
    if (stand && !shownHere(stand)) landTarget(stand, { block, kept, walk });
    return;
  }
  if (!targetScroller) return;
  const through = aligned === intended ? undefined : where;
  scrollIntoReadingBand(aligned, block, { kept, through, walk });
}

// The moves the walk before a destination's reading region makes (`scrollIntoView`),
// each read when the caller asks for it, after it made the last: every box clipping the
// destination reveals it across at the nearest edge, and each inside `targetScroller`
// down too. A widget part longer than the scrollport reveals its beginning: nearest
// would leave a reader deep inside it even after they explicitly chose that part.
function* innerMoves(
  target: LandingTarget,
  targetScroller: Element | null | undefined,
  within: Element | null,
  sideways: boolean,
) {
  const where = landingNode(target);
  // Horizontal inspection can belong to any ancestor, the owning region included.
  // Only inner scrollports prepare Y. The reading regions move next.
  let inside = true;
  const shown = shownFor(where);
  const start = placeHolder(shown);
  // A fixed element stands still while every box around it scrolls.
  if (!(shown instanceof Range) && fixedInWindow(shown)) return;
  for (
    let box = shown instanceof Range ? start : renderedParent(shown);
    box instanceof Element;
    box = renderedParent(box)
  ) {
    if (box === targetScroller) inside = false;
    // A box that clips without scrolling, as `overflow: clip` does, moves for nothing.
    const destination = destinationBox(where);
    const band = scrollContainer(box) && landingBand(box, destination);
    if (band) {
      const { left, right } = band;
      const byX = !sideways
        ? 0
        : nearestScrollBy(
            destination.left - scrollMargin(where, "Left"),
            destination.right + scrollMargin(where, "Right"),
            left,
            right,
          );
      const byY = inside
        ? placementBy(
            where,
            destination,
            partOwner(target) && destination.height > band.bottom - band.top
              ? "start"
              : "nearest",
            band,
            topMargin(where, box, band, start),
          )
        : 0;
      yield { box, by: localScrollBy(box, { x: byX, y: byY }) };
    }
    if (box === within || box === pageScroller || fixedInWindow(box)) return;
  }
}

// Whether a landing on `where` at `block` would move no box a pixel or more: neither the
// walk before its reading region, which lands it nearest whatever the block, nor the
// region and those around it (`readingBandMoves`). A pixel, as a scroll write asks
// (lib/scroll-range.js, `scrollMoves`): Firefox stands a strip scrolled to its end a
// fraction past the whole-pixel end its range reads, and a move back by that fraction
// counted the strip's last control unshown however often it landed.
// Each move is read where the destination stands now, which holds while every move
// before it is none, and every one is asked rather than their sum: a pane bringing in
// more of a box while the page carries the pane back leaves the box where it stood,
// and still shows more of it.
function landsStill(target: LandingTarget, block: ScrollLogicalPosition) {
  const where = landingNode(target);
  const targetScroller = scrollersOf(shownFor(where)).next().value;
  for (const { box, by } of innerMoves(target, targetScroller, null, true))
    if (
      scrollMoves(box, {
        top: box.scrollTop + by.top,
        left: box.scrollLeft + by.left,
      })
    )
      return false;
  return (
    !targetScroller ||
    readingBandMoves(target, block).moves.every(({ moved }) => Math.abs(moved) < 1)
  );
}

// A box growing under the user's keystrokes keeps its foot in the band, as the browser's
// caret reveal keeps a caret in its scrollport less the padding, whether or not the user
// already sees it: a row seen whole but growing into the band's clearance moves with each
// keystroke, where one that waited until it passed under the chrome would jump by a line
// and the clearance at once (records/thread/reply-landing.js, `revealWritingArea`).
export const keepInBand = (where: Destination) =>
  scrollIntoReadingBand(where, "nearest", { held: true });

// A Tab's arrival (see the header) lands once the browser's own reveal has moved: at
// the next render, or at the user's next key if that comes first. The let-go
// (panel/page-keys/controller.js) lands a waiting arrival before it reads where the
// user is, so a key pressed before the frame finds the page as it stands after the
// frame. A control Tab reached under the floating panel is brought
// above it and is where the user is (user-place.js, `focusPlace`), so a Tab or Enter
// pressed before the frame acts from the control rather than letting go of it. A
// pointer press aims where things are drawn, so only a key lands an arrival early.
let arrival: { node: Element; render: number } | null = null;
/** Finish a walk or a Tab reveal before the next key reads the page. */
export function landArrival() {
  glide?.stop(true);
  if (!arrival) return;
  const { node, render } = arrival;
  arrival = null;
  cancelRender(render);
  if (deepFocus() === node) scrollIntoView(node, { block: "nearest" });
}
onCurrentLocation((node: Element | null, cause: string | null) => {
  // A new destination may already be visible and need no scroll of its own.
  // Leaving the stop still cancels the trip to it.
  if (cause !== "step" || !node) {
    if (glide && node !== glide.focus) glide.stop(false);
    return;
  }
  // Entering the stop with Tab can make the browser scroll for where its
  // anchored card stood before the key landed the walk. Keep the stop in
  // place while the browser catches up, then reveal the control within it.
  if (glide?.focus && renderedUnder(node, glide.focus) && !seenAtRest(node))
    glide.land();
  if (arrival) cancelRender(arrival.render);
  arrival = { node, render: nextRender(landArrival) };
});
