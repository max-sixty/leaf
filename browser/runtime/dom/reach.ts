/* Sticky-header slots and continuation paint for scrollable page and shadow content.

   A box is a scroll surface while its owner holds it (`reachSurface`), and this module
   reads only the boxes held. A view holds a box it draws from the Mount on that box,
   `asReadingRegion`, whether it names a region or not (readings/reading-regions.js), and
   draws the box's `data-lf-scroll`; the authored tree does so for the blocks the theme
   scrolls sideways and bounded blocks (readings/authored-tree.js). A reading region holds
   its body without marking it (`reachReadingScroller`). The one watch here, at its end,
   holds each mark that declares a scroll surface for as long as the mark stands: the
   page's `lf-scroll` class, and `data-lf-scroll`, which a view draws on a box of its own
   and a package writes on a box a dependency builds. The marks are what CSS and a
   subtree's reading find a surface by.

   Leaf's browser floor is Chrome 132 (browser/browser-support.md): Chrome 132+ and Firefox
   make overflowing scroll areas keyboard-focusable natively, so this module lends no
   `tabindex` for overflow (Safari's gap is recorded in browser/browser-support.md). */

import {
  isElement,
  renderedParent,
  skipped,
  treesUnder,
  under,
  upFrom,
} from "../lib/shadow-tree.js";
import { stageOf, watchArrivals, watchScrolls } from "./arrivals.js";
import { elementsIn } from "../base/elements-in.js";
import { authorWrote } from "../base/ui-marks.js";
import { TEXT_BOX } from "./control-selectors.js";
import { scrollsBy } from "./geometry.js";
import { userScrollport } from "../lib/scroll-range.js";
import { afterScript } from "../base/rendering.js";
import { nextRender, sizeObserver } from "../lib/frame-pass.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { SCROLL_SLACK, atScrollEnd } from "./scrolling.js";
import { declaredRoot } from "./shadow.js";
import { LAYOUT } from "../lib/widget-events.js";
import { eventSource } from "../base/pointer.js";
import { keeps } from "../lib/keeps.js";

type Scope = Document | Element | ShadowRoot;
type ScrollStyle = Pick<
  CSSStyleDeclaration,
  "overflowX" | "overflowY" | "position" | "direction"
>;

// The marks that declare a scroll surface: the page's markup the `lf-scroll` class, and a
// box Leaf or a package draws `data-lf-scroll`, a name a page's own CSS can't reach by
// accident. Their CSS owns overflow, including changes at breakpoints; the shared rule
// contains positioned descendants. A view's reading region wears the mark with the
// region's name (readings/reading-regions.js).
const SCROLL_SURFACE = ".lf-scroll, [data-lf-scroll]";
// Each surface held, with how many hold it: a region's body is held by the view that
// draws it and by its region.
const surfaces = new Map<Element, number>();
const scrollAncestors = new WeakSet<Node>();
const styleRoots = new WeakSet<Node>();
const ancestorStyles = new MutationObserver((records) => {
  for (const { target } of records)
    if (isElement(target) && scrollAncestors.has(target)) reread(target);
});
function watchAncestorStyles(scope: Scope) {
  const tree = scope.getRootNode();
  const root = "documentElement" in tree ? tree.documentElement : tree;
  if (styleRoots.has(root) || !root.isConnected) return;
  styleRoots.add(root);
  ancestorStyles.observe(root, {
    subtree: true,
    attributes: true,
    attributeFilter: ["class", "style", "dir"],
  });
  // A slot assigned other nodes changes what the boxes around it hold, and no box of
  // theirs need resize for it, as when a widget moves from one pane's slot to another's.
  root.addEventListener("slotchange", ({ target }) => {
    if (target instanceof Node) paintReach([target]);
  });
}
// Continuation cues for overflowing sideways scrollers. Scrolling is the layer's honest
// degrade for a box whose content is wider than the room it was given — a diagram at the
// size it was drawn, a board's columns, a line of code — and on a platform that draws
// overlay scrollbars the only sign of it is a bar the platform hides until it is used.
// Measured: a twelve-node flowchart in a tab panel showed seven, cut 356px of 1026 at
// every window width from 1200 to 1920, with nothing on the page saying so. A user can
// guess that a line of code continues; nobody can guess a graph does.
//
// `paintReach` asks whether each candidate has something out of sight whenever layout
// moves it. The scroll listener adds which side still has content beyond it. The marks
// sit on the composed box, so authored, package, and theme scrollers follow the same
// rule without separate declarations.
//
// Across the box and not down it, which is the axis every reading of a cut takes: a box
// cut off below its container is usually cut on purpose — a collapsed disclosure, a
// draft's box, a shot's frame are all a height with the rest hidden — where one cut at
// the side never is. The page itself is the down direction and the window's own bar
// answers for it.
//
// The marks are paint (controls.css, [data-lf-more-before/after]). Writing them from a
// resize observation moves nothing and cannot feed itself. Among declared surfaces,
// computed `overflow-x` decides which can scroll sideways. `overflow-x: visible`
// computes to `auto` beside vertical scrolling, but the mark still requires measured
// horizontal overflow. A board reached through its controls still needs the cue when its
// columns are cut.
const sideways = new Map<Element, string>();
// A reading region is the narrower vertical case. Ordinary vertical overflow is often
// intentional and self-explanatory (a text box, disclosure, or the document itself),
// so reach must not infer this mark from overflow-y. Reading-region owners
// opt their bounded body in when they register it. The cue follows remaining content,
// because the pane's fixed lower edge would otherwise keep promising another part of
// the reading after the user reaches the end. The body carries `data-lf-more-above`
// while some of it is scrolled away above, and `data-lf-more-below` while some stands
// below, for its owner's rules to read, as the rules showing a thread's jumps to its
// ends do (annotation-chrome.css, floating-panel.css). Each body is held with how many
// regions hold it, since two may share one, as a bound and a named region do, or a
// region handing its box to another, and one letting go leaves the other its cues.
const downwards = new Map<Element, number>();
watchScrolls((box) => {
  if (!box) return;
  if (downwards.has(box)) paintReadingReach(box);
  if (sideways.has(box)) paintSidewaysReach(box, true);
});
export function reachReadingScroller(el: Element) {
  const letGo = reachSurface(el);
  downwards.set(el, (downwards.get(el) ?? 0) + 1);
  paintReach(sweep([el]));
  watchReach(el);
  paintReadingReach(el);
  // A host moved in one script lets go of its body and registers it again before the
  // script ends, so the cue leaves when the script does, and only a body nobody reached again
  // by then loses it.
  return () => {
    letGo();
    const left = (downwards.get(el) ?? 1) - 1;
    if (left) {
      downwards.set(el, left);
      return;
    }
    downwards.delete(el);
    if (!watched(el)) unwatchReach(el);
    afterScript(() => {
      if (!downwards.has(el)) {
        keeps(el, PAGE_PAINT_ATTRIBUTE.moreAbove, null);
        keeps(el, PAGE_PAINT_ATTRIBUTE.moreBelow, null);
      }
    });
  };
}

// A composition change, such as a tab set switching, puts each reading region's place
// back only when the change ends (readings/reading-regions.js, `preserveReadingRegions`), so a
// cue painted while it runs reads a scroll the restore is about to move, and paints
// again after it. A body under an owner whose change is open waits for that end.
const changing = new Set<Element>();
export function holdReach(owner: Element) {
  changing.add(owner);
  return () => {
    changing.delete(owner);
    for (const el of downwards.keys()) if (under(el, owner)) paintReadingReach(el);
  };
}

const readingPaints = new Set<Element>();
function paintReadingReach(el: Element) {
  // End-following owners finish their scroll after registering or resizing the
  // region. Read its final position after this script, including resize delivery,
  // so the cue paints with the content.
  readingPaints.add(el);
  afterScript(paintReadingReachNow);
}
function paintReadingReachNow() {
  const pending = [...readingPaints];
  readingPaints.clear();
  for (const el of pending) {
    if (!downwards.has(el) || unpainted(el)) continue;
    if ([...changing].some((owner) => under(el, owner))) continue;
    const style = getComputedStyle(el);
    const scrolling = userScrollport(style.overflowY);
    keeps(
      el,
      PAGE_PAINT_ATTRIBUTE.moreAbove,
      scrolling && el.scrollTop > SCROLL_SLACK ? "" : null,
    );
    keeps(
      el,
      PAGE_PAINT_ATTRIBUTE.moreBelow,
      scrolling && !atScrollEnd(el) ? "" : null,
    );
  }
}

// Hidden surfaces wait for a size delivery, and so does one not yet in the document,
// as a card's transcript registered before the card is placed: it has no style to read
// until then, and its first delivery comes once it stands drawn. Only a surface's
// ancestors can be containers whose queries change its overflow; its contents need no
// style reading.
const waiting = new Set<Element>();

// Hold `el` as a scroll surface until the returned release, which each holder calls
// once. It is read as the script that holds it ends, with every other box held in that
// script, or once it stands drawn where it doesn't yet. Holders may overlap, each for a
// declaration of its own, and the surface is let go when the last of them releases.
const arrived = new Set<Element>();
const readArrived = () => {
  const roots = outermost(arrived);
  arrived.clear();
  paintReach([...roots, ...sweep(roots)]);
};
export function reachSurface(el: Element) {
  surfaces.set(el, (surfaces.get(el) ?? 0) + 1);
  arrived.add(el);
  afterScript(readArrived);
  return () => {
    const left = (surfaces.get(el) ?? 1) - 1;
    if (left) surfaces.set(el, left);
    else {
      surfaces.delete(el);
      forgetSurface(el);
    }
  };
}

// Read every surface held at or under `root` again, and those around it, for an owner
// that changed what they hold without a size or layout signal.
export function reachScrollers(root: Scope) {
  paintReach([root, ...sweep([root])]);
}

const wait = (el: Element) => {
  waiting.add(el);
  reachSizes.observe(el);
};
// The trees at and under `roots` that reach reads, the document's and every stage
// (dom/arrivals.js, `stageOf`), and the held surfaces they hold, whatever marks them,
// found by walking what the trees hold, so a read costs what its subtrees do.
const readStage = (host: Element) => declaredRoot(host) ?? stageOf(host);
function surfacesUnder(roots: Iterable<Scope>) {
  const scopes = new Set([...roots].flatMap((root) => treesUnder(root, readStage)));
  const held = [...scopes].flatMap((scope) =>
    elementsIn(scope, "*").filter((el) => surfaces.has(el)),
  );
  return { scopes, held };
}
// The roots of `due` that no other root of it holds, so a subtree is read once.
const outermost = (due: ReadonlySet<Scope>) =>
  [...due].filter((root) => {
    for (let at = upFrom(root); at; at = upFrom(at)) if (due.has(at)) return false;
    return true;
  });
// Reads every surface held under `roots`, then classifies them, and answers them for the
// paint that follows (`paintReach`).
function sweep(roots: Iterable<Scope>) {
  const { scopes, held } = surfacesUnder(roots);
  for (const scope of scopes) watchAncestorStyles(scope);
  const read: { el: Element; style: ScrollStyle }[] = [];
  const containers = new Set<Element>();
  for (const el of held) {
    if (!el.isConnected || skipped(el)) {
      wait(el);
      continue;
    }
    const style = getComputedStyle(el);
    read.push({
      el,
      style: {
        overflowX: style.overflowX,
        overflowY: style.overflowY,
        position: style.position,
        direction: style.direction,
      },
    });
    let node: Element | null = el;
    for (; node; node = upFrom(node)) {
      scrollAncestors.add(node);
      if (containers.has(node)) break;
      containers.add(node);
    }
  }
  // Finish all style readings before slot marks invalidate descendants' styles.
  const queriesRead = [...containers].map((el) => ({
    el,
    containerType: getComputedStyle(el).containerType,
  }));
  for (const reading of queriesRead) noteQueries(reading.el, reading);
  for (const { el, style } of read) {
    const waited = waiting.delete(el);
    classify(el, style);
    if (waited) release(el);
  }
  return held;
}

function forgetSurface(el: Element) {
  sideways.delete(el);
  waiting.delete(el);
  keeps(el, PAGE_PAINT_ATTRIBUTE.scrolls, null);
  keeps(el, PAGE_PAINT_ATTRIBUTE.scrollDirection, null);
  keeps(el, PAGE_PAINT_ATTRIBUTE.moreBefore, null);
  keeps(el, PAGE_PAINT_ATTRIBUTE.moreAfter, null);
  if (!watched(el)) unwatchReach(el);
}

// Responsive overflow determines whether the surface restarts the sticky slot.
// Sideways surfaces preserve covering headers for landings inside them. Sticky
// owners set their focus inset beside their position declaration in CSS.
function paintSlot(el: Element, style: ScrollStyle) {
  const sticks = style.position === "sticky";
  const scrolls = scrollsBy(style) && !sticks && !el.matches(TEXT_BOX);
  const across = userScrollport(style.overflowX) && !userScrollport(style.overflowY);
  keeps(el, PAGE_PAINT_ATTRIBUTE.scrolls, scrolls ? (across ? "across" : "") : null);
}

function classify(el: Element, style: ScrollStyle) {
  paintSlot(el, style);
  // `hidden="until-found"` keeps a measurable box in Firefox whose apparent overflow is
  // not shown, and a text box scrolls a value the user is writing and already knows
  // continues; neither wears sideways continuation marks.
  const scrollsSideways =
    !el.hasAttribute("hidden") &&
    userScrollport(style.overflowX) &&
    !el.matches(TEXT_BOX);
  if (!scrollsSideways) {
    if (sideways.delete(el)) {
      keeps(el, PAGE_PAINT_ATTRIBUTE.scrollDirection, null);
      keeps(el, PAGE_PAINT_ATTRIBUTE.moreBefore, null);
      keeps(el, PAGE_PAINT_ATTRIBUTE.moreAfter, null);
    }
    if (!watched(el)) unwatchReach(el);
    return;
  }
  if (!sideways.has(el)) watchReach(el);
  sideways.set(el, style.direction);
}
// What a box holds moves its overflow as much as its own size does, and can move
// without it: text rewrapping at a new width inside a pane of fixed height, frames a
// widget sizes a pass after its host, words a view, a revision or a script draws anew
// that widen a line no box around them resizes for, a picture or canvas given a new
// `width`. So a candidate's children are watched beside it for their size, whichever
// children it holds: one a widget swaps in is watched from its arrival, and one it takes
// out is let go. And whatever changes in what the box holds, however deep, reads the box
// again (`paintReach` climbs from the change to the boxes around it). What a shadow tree
// inside the box holds, and a size a deeper box takes from its `style`, go unheard until
// something the box holds resizes.
const childrenWatched = new WeakSet<Node>();
const contents = new MutationObserver((records) => {
  for (const { target, addedNodes, removedNodes } of records) {
    if (!childrenWatched.has(target) || !isElement(target)) continue;
    for (const node of removedNodes) if (isElement(node)) release(node);
    for (const node of addedNodes) if (isElement(node)) reachSizes.observe(node);
  }
  paintReach(records.map(({ target }) => target));
});
function watchReach(el: Element) {
  reachSizes.observe(el);
  if (childrenWatched.has(el)) return;
  childrenWatched.add(el);
  for (const child of el.children) reachSizes.observe(child);
  contents.observe(el, {
    childList: true,
    characterData: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["width", "height"],
  });
}
// A MutationObserver lets go of no single target, so a box no longer watched is only
// left out of what its deliveries do.
function unwatchReach(el: Element) {
  const heldChildren = childrenWatched.delete(el);
  release(el);
  if (heldChildren) for (const child of el.children) release(child);
}
// One observation serves every reason to watch a box: a candidate in its own right,
// and the child of one. It ends only when neither holds, so a nested scroller moved
// out of its parent keeps the watch it has as a candidate.
function release(node: Element) {
  if (
    !watched(node) &&
    !(node.parentElement && childrenWatched.has(node.parentElement))
  )
    reachSizes.unobserve(node);
}
const watched = (el: Element) =>
  sideways.has(el) || downwards.has(el) || waiting.has(el);
// Re-read each candidate after layout moves it. A delivery names the boxes that resized,
// so only those candidates, and the candidates holding a resized child, are read again
// (`paintReach`), and a keystroke that resizes one widget's box reads no other widget's.
// The paint attributes move no box, which keeps the pass safe inside ResizeObserver
// delivery.
const reachSizes = sizeObserver((entries) =>
  paintReach(
    entries.flatMap(({ target }) => {
      const holder = target.parentElement;
      return holder && childrenWatched.has(holder) ? [target, holder] : [target];
    }),
  ),
);
// A pixel of tolerance so a fade drawn for sub-pixel rounding never promises more with
// nothing behind it. scrollLeft follows the inline direction: it starts at zero and
// becomes negative in a right-to-left scroller.
function paintSidewaysReach(el: Element, readStyle: boolean = false) {
  // An allocating owner can resize a pane before its image or table owner fits the
  // contents. Like vertical reading cues, read the completed layout for this script.
  afterScript(() => {
    const prior = sideways.get(el);
    if (prior === undefined || unpainted(el)) return;
    const direction = readStyle ? getComputedStyle(el).direction : prior;
    if (readStyle) sideways.set(el, direction);
    const maximum = Math.max(0, el.scrollWidth - el.clientWidth);
    const scrolling = maximum > 1;
    const raw = Math.abs(el.scrollLeft);
    const position = Math.min(maximum, Math.max(0, raw));
    keeps(el, PAGE_PAINT_ATTRIBUTE.scrollDirection, scrolling ? direction : null);
    el.toggleAttribute(
      PAGE_PAINT_ATTRIBUTE.moreBefore,
      scrolling && position > SCROLL_SLACK,
    );
    el.toggleAttribute(
      PAGE_PAINT_ATTRIBUTE.moreAfter,
      scrolling && position < maximum - SCROLL_SLACK,
    );
  });
}
// A surface its holder keeps while it stands outside the page, as a composer it puts
// away keeps its shelf, waits there with the observation it has, and is read again
// once it returns drawn.
function gone(el: Element) {
  if (el.isConnected) return false;
  if (surfaces.has(el)) waiting.add(el);
  else waiting.delete(el);
  sideways.delete(el);
  downwards.delete(el);
  if (queried.delete(el)) queries.unobserve(el);
  unwatchReach(el);
  return true;
}
// A box that stands in skipped content keeps what it last wore until it is drawn: measuring
// it would force that content's style, and a box on no screen shows no edge. The reading
// and sideways edge paints ask it themselves, since a reading region is painted as it
// registers, and a block can register in a hidden panel (readings/bounds.js).
const unpainted = (el: Element) => gone(el) || skipped(el);
// The nodes whose layout may have changed since the last paint, named by whatever heard
// the change: a size delivery, a sweep and the root it swept, or a widget's layout
// signal. The paint reads them and the candidates around them as rendered, slots
// included, and no other.
const owed = new Set<Node>();
function paintReach(changed: Iterable<Node>) {
  for (const node of changed) owed.add(node);
  // A retained widget can resize its scroller through several intermediate boxes in
  // one script. Read continuation marks from the final box only.
  afterScript(paintReachNow);
}
function paintReachNow() {
  const due = [...owed];
  owed.clear();
  for (const node of due)
    if (isElement(node) && waiting.has(node) && !unpainted(node))
      due.push(...sweep([node]));
  // A box's overflow can change with what it holds, so each candidate around a changed
  // node is read again too; a candidate elsewhere holds nothing that changed.
  const boxes = new Set<Element>();
  const climbed = new Set<Node>();
  for (const node of due)
    for (let at: Node | null = node; at && !climbed.has(at); at = renderedParent(at)) {
      climbed.add(at);
      if (isElement(at) && watched(at)) boxes.add(at);
    }
  for (const el of boxes) {
    if (unpainted(el)) continue;
    if (sideways.has(el)) paintSidewaysReach(el);
    if (downwards.has(el)) paintReadingReach(el);
  }
}

// Overflow may change at a breakpoint without changing a surface's own dimensions.
// Re-read declared surfaces after a window/container resize or an owner's layout
// signal. This work scales with scroll surfaces, so it needs no quiet-time scheduler.
const rereads = new Set<Scope>();
let rereadQueued = false;
function reread(root: Scope) {
  rereads.add(root);
  if (rereadQueued) return;
  rereadQueued = true;
  nextRender(() => {
    rereadQueued = false;
    const roots = outermost(rereads).filter((root) => root.isConnected);
    rereads.clear();
    paintReach([...roots, ...sweep(roots)]);
  });
}

// Each container is held with the size its queries last read, an inline size or both,
// taken from its first observation. It is observed from the next frame, not as the
// sweep finds it, since a sweep of a waiting box runs inside a size delivery (above).
const queried: Map<Element, { both: boolean; size: string | null }> = new Map();
const unobserved = new Set<Element>();
function noteQueries(
  el: Element,
  { containerType }: Pick<CSSStyleDeclaration, "containerType">,
) {
  const kinds = containerType.split(" ");
  const both = kinds.includes("size");
  if (!both && !kinds.includes("inline-size")) {
    if (queried.delete(el)) queries.unobserve(el);
    return;
  }
  if (queried.get(el)?.both === both) return;
  queried.set(el, { both, size: null });
  if (!unobserved.size) nextRender(observeQueried);
  unobserved.add(el);
}
function observeQueried() {
  for (const el of unobserved) if (queried.has(el)) queries.observe(el);
  unobserved.clear();
}
const queries = sizeObserver(
  (entries) => {
    for (const { target, contentBoxSize } of entries) {
      const query = queried.get(target);
      if (!query || gone(target)) continue;
      const sizeReading = contentBoxSize[0];
      if (!sizeReading) continue;
      const { inlineSize, blockSize } = sizeReading;
      const size = query.both ? `${inlineSize} ${blockSize}` : `${inlineSize}`;
      if (query.size !== null && query.size !== size) reread(target);
      query.size = size;
    }
  },
  { counted: false },
);
addEventListener("resize", () => reread(document.documentElement));
// A widget can rearrange descendants without changing its outer box. ResizeObserver
// cannot hear that case; the layer's shared geometry signal can. One repaint updates
// the candidates and registered reading regions in and around what was rearranged after
// the new layout is stated, and what was rearranged is read again, since a box in it may
// scroll now.
document.addEventListener(LAYOUT, (event) => {
  const changed = eventSource(event);
  if (!isElement(changed)) return;
  reread(changed);
  paintReach([changed, ...surfacesUnder([changed]).held]);
});

// The marks that declare a box a scroll surface, each held for exactly as long as it
// stands, whatever else holds the box: the page's `lf-scroll` class and the
// `data-lf-scroll` a view or a dependency draws. A block the theme scrolls sideways that
// the page's author wrote and no view draws, as a page script or a Markdown body writes
// it, takes the mark as it arrives, so it holds as a block whatever its class says.
// Installed last, since it holds what stands at once.
const BLOCKS = "pre, table:not([role='presentation'])";
const declared = new WeakMap<Element, () => void>();
watchArrivals(
  `${SCROLL_SURFACE}, ${BLOCKS}`,
  ["class", PAGE_PAINT_ATTRIBUTE.scrollSurface],
  {
    arrive(el) {
      if (declared.has(el)) return;
      const block = el.matches(BLOCKS) && authorWrote(el);
      if (!block && !el.matches(SCROLL_SURFACE)) return;
      if (block) el.toggleAttribute(PAGE_PAINT_ATTRIBUTE.scrollSurface, true);
      declared.set(el, reachSurface(el));
    },
    leave(el) {
      declared.get(el)?.();
      declared.delete(el);
    },
  },
);
