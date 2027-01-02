/* Mechanical scroll ancestry: the reading region scrolling a node, then each box
   scrolling that region, out to the page (reading-regions.js, `scrollerFor`). An
   edge is read and put back across that ancestry (`edgeAt`, `returnTo`), for a hold
   and a landing alike. Native input chains its scroll along the boxes CSS makes
   scroll rather than this ancestry (`scrollChainOf`), and the box an input scrolls is
   read here too (`inputScroller`). A box Leaf anchors also
   moves with every scroll that moves its anchor (`carriersOf`). */
import { wheelAxis } from "../dom/arrivals.js";
import { userInputLayer } from "../dom/user-inputs.js";
import { isWithin } from "../lib/composed-tree.js";
import { isElement, renderedParent } from "../shared/shadow-tree.js";
import { scrollerFor } from "./reading-regions.js";
import {
  overflowStyle,
  scrollLimit,
  scrollMoves,
  userScrollsAcross,
  userScrollsDown,
} from "../shared/scroll-range.js";
import { anchorHolder, anchorNamed } from "../dom/css-anchors.js";
import {
  aimedTop,
  aimScroll,
  carriedToward,
  fingerWheel,
  moveScrollerBy,
  pageScroller,
  SCROLL_SLACK,
  scrollsFor,
  trackScrollKey,
} from "../dom/scrolling.js";
import { fixedInWindow, placedBy, placeHolder } from "../dom/geometry.js";

// Every box that scrolls a node as part of its content, innermost first: its region's
// scroller, then the box scrolling that one, out to the page. A move the inner box
// cannot take whole is the next one's to finish: a scrollable block not yet full grows in
// the page rather than scrolling, and a region scrolled to its end moves no further.
// The walk ends at a box fixed in the window, which no box around it scrolls as
// content; one a transformed box holds rides with it (dom/geometry.js, `fixedInWindow`).
//
// A fixed box Leaf anchors, such as the thread card, rides the scrolls that carry its
// anchor (`carriersOf`) and still ends this walk, so a landing or hold on what the box
// holds never scrolls the page to move it. The box's placement decides where it stands,
// and a surface carried out of view comes back by a landing on what it stands by
// (off-flow.js). Rejected: following the anchor here, for every caller. A scroll moves
// an anchored box only at the browser's next rendering update, in Chromium, Firefox and
// WebKit alike, and the card's placement solves again after it, holding the card at the
// window's edge once its words come in (floating.js). A landing therefore aimed the page
// at where the card no longer stood and left its focused control above the window.
// A wheel spent in the card also passes to the window's scroller, not to the one
// carrying its anchor (`scrollChainOf`).
function* scrollersFrom(
  node: Element | null,
  own: boolean,
): Generator<Element, undefined> {
  if (!node) return;
  let box = own ? scrollerFor(node) : scrollerFor(renderedParent(node));
  for (; ; box = scrollerFor(renderedParent(box))) {
    for (let at: Element | null = node; at !== box; at = renderedParent(at))
      if (!at || fixedInWindow(at)) return;
    yield box;
    if (box === pageScroller) return;
    node = box;
  }
}
const startOf = (node: Node | Range | null): [Element | null, boolean] => {
  if (!node) return [null, false];
  if (node instanceof Range) return [placeHolder(node), true];
  if (isElement(node)) return [node, false];
  return [renderedParent(node), true];
};
export function* scrollersOf(node: Node | Range | null): Generator<Element, undefined> {
  yield* scrollersFrom(...startOf(node));
}
export const enclosingScroller = (node: Node | Range | null): Element =>
  scrollersOf(node).next().value ?? pageScroller;

// Every box whose scroll moves `node`, innermost first: `scrollersOf`'s, then, where
// that walk ends at a fixed box Leaf anchors (dom/css-anchors.js), as the thread card, the
// comment box and the margin's rows are, every box whose scroll moves that anchor. A
// scroller's own scroll carries the start of its content, but not the scroller's own
// box, which a box held at a reading region's edge is anchored to. A reading of the
// motions under way that carry the node walks these; a landing or hold on the node
// moves only `scrollersOf`'s.
export function* carriersOf(node: Node | Range | null): Generator<Element> {
  let [at, own] = startOf(node);
  while (at) {
    for (const box of scrollersFrom(at, own)) {
      yield box;
      if (box === pageScroller) return;
      at = box;
    }
    while (at && !fixedInWindow(at)) at = renderedParent(at);
    const anchor = at && anchorNamed(getComputedStyle(at).positionAnchor);
    if (!anchor) return;
    at = anchorHolder(anchor);
    own = !isElement(anchor);
  }
}

// The boxes a scroll passes to once each inner one is spent, as native input chains it
// at a box whose overscroll-behavior lets it go: the node itself when it scrolls, then
// each box around it that does, the page's own boxes included, out to the page. CSS
// answers here as it does for the browser: a box out of flow passes its scroll to what
// places it (dom/geometry.js, `placedBy`), so a fixed one passes it to the page, wherever
// its anchor stands.
export function* scrollChainOf(
  node: Element | null,
  scrolls = userScrollsDown,
): Generator<Element> {
  for (let at = node; at && at !== pageScroller;) {
    const style = getComputedStyle(at);
    if (scrolls(at, overflowStyle(at, style))) yield at;
    const placer = placedBy(at, style);
    at = placer === undefined ? renderedParent(at) : placer;
  }
  yield pageScroller;
}

// The box an input at `element` scrolls: along the chain native scrolling follows from
// where it lands, the first that can still move the wheel's way, or that its gesture has
// already carried that way (`carriedToward`), since a wheel the browser scrolled before
// the page heard it finds the box at the end it reached. So a pane at its end passes the
// wheel to the page around it, unless it contains its overscroll. A wheel that moves
// across aims at the innermost box that scrolls that way, where there is one. A wheel
// nothing can follow, and every other input, aims at the innermost box.
export const inputScroller = (element: Element | null | undefined, event: Event) => {
  if (!element) return pageScroller;
  if (event instanceof WheelEvent && wheelAxis(event) === "left") {
    const box = scrollChainOf(element, userScrollsAcross).next().value;
    if (box !== pageScroller) return box;
  }
  const wheel = event instanceof WheelEvent ? event.deltaY : 0;
  let innermost: Element | null = null;
  for (const box of scrollChainOf(element)) {
    innermost ??= box;
    if (!wheel) break;
    const room =
      wheel > 0
        ? box.scrollTop < scrollLimit(box) - SCROLL_SLACK
        : box.scrollTop > SCROLL_SLACK;
    if (room || carriedToward(box, wheel > 0)) return box;
    // The browser's own chaining rule: a box that contains its overscroll passes
    // nothing on.
    if (getComputedStyle(box).overscrollBehaviorY !== "auto") break;
  }
  return innermost ?? pageScroller;
};
/** Whether a box inside `surface` can still move the way `event`'s wheel turns. With Shift
 *  held, a browser can scroll across by a turn the event still carries in `deltaY`. */
export function wheelTakenWithin(surface: Element, event: WheelEvent) {
  const [at] = event.composedPath();
  if (!(at instanceof Element)) return false;
  const { deltaX, deltaY, shiftKey } = event;
  const taken = (axis: "top" | "left", turn: number) => {
    const scrolls = axis === "top" ? userScrollsDown : userScrollsAcross;
    for (const box of scrollChainOf(at, scrolls)) {
      if (!isWithin(box, surface)) return false;
      const now = axis === "top" ? box.scrollTop : box.scrollLeft;
      if (scrollMoves(box, { [axis]: now + 2 * Math.sign(turn) })) return true;
    }
    return false;
  };
  return wheelAxis(event) === "left"
    ? taken("left", deltaX)
    : taken("top", deltaY) || (shiftKey && taken("left", deltaY));
}
// Whether `touch-action` lets a finger on `at` scroll `box` along `axis`, as a drag
// handle's, Draw mode's or a sideways slider's doesn't. The browser asks each box out to
// the one that would scroll. A range input takes a sideways drag whatever its
// `touch-action` says.
const PANS = {
  top: /auto|manipulation|pan-(y|up|down)/,
  left: /auto|manipulation|pan-(x|left|right)/,
};
const fingerScrolls = (
  at: Element | null,
  box: Element,
  axis: "top" | "left",
): boolean =>
  at === null ||
  (!(axis === "left" && at.matches('input[type="range"]')) &&
    PANS[axis].test(getComputedStyle(at).touchAction) &&
    (at === box || fingerScrolls(renderedParent(at), box, axis)));
/** An input the browser scrolls for starts the scroll of the box it moves
 *  (dom/scrolling.js, `scrollsFor`, `aimScroll`), a frame or more before that box's first
 *  scroll event, which says whether a key set it going (`trackScrollKey`). The input
 *  lands on an element: the one under the pointer, the one the finger landed on, or the
 *  one holding focus, the body where nothing does. Heard for as long as the root stands. */
export const scrollAimLayer = userInputLayer(
  (event) => {
    trackScrollKey(event);
    const finger = "touches" in event ? fingerWheel(event as TouchEvent) : null;
    const input = "touches" in event ? finger : event;
    if (!input || !scrollsFor(input)) return;
    const [at] = event.composedPath();
    if (!(at instanceof Element)) return;
    const box = inputScroller(at, input);
    if (!finger || fingerScrolls(at, box, wheelAxis(finger))) aimScroll(box, input);
  },
  ["pointerdown", "keydown", "wheel", "touchstart", "touchmove"],
);

// Where `node`'s `edge` stands on screen, read as though each box scrolling it stood
// where Leaf last aimed it (dom/scrolling.js, `aimedTop`): a hold read after a hold then
// carries no rounding of the first.
export const edgeAt = (node: Element | Range, edge: "top" | "bottom") => {
  let at = node.getBoundingClientRect()[edge];
  for (const box of scrollersOf(node)) at += box.scrollTop - aimedTop(box);
  return at;
};

// Put `node`'s `edge` at `at` (`edgeAt`). The box scrolling it takes the move first and
// the boxes around it whatever it cannot: a scrollable block not yet full grows in the
// page instead.
export function returnTo(node: Element | Range, edge: "top" | "bottom", at: number) {
  for (const box of scrollersOf(node)) {
    const moved = edgeAt(node, edge) - at;
    if (Math.abs(moved) < 0.5) return;
    moveScrollerBy(box, moved);
  }
}
