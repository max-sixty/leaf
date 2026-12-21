/* Sticky-header slots and continuation paint for scrollable page and shadow content.

   A box is a scroll surface while something holds it, and this module reads only the
   boxes held. A mark holds its box for as long as it stands: the page's `lf-scroll`
   class, and `data-lf-scroll`, which a view draws on a box of its own
   (`asReadingRegion`, readings/reading-regions.js), the authored tree draws on the
   blocks the theme scrolls sideways and on bounded blocks (readings/authored-tree.js),
   and a package writes on a box a dependency builds. A reading region holds its body
   too, marked or not, for the body's vertical cues (`reachReadingScroller`).

   Each box held has one record (`surfaces`), and one paint reads and writes what the
   boxes wear (`paint`). Whatever may change that asks for the paint: a hold or its end,
   a scroll, the runtime's or the browser's, a widget's layout signal, a change in what a
   box holds, in its size or in the styles around it. Everything one script asks for is
   painted once, as that script ends, so a box let go and held again within a script, as
   one a script moves is, keeps what it wore.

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
import {
  PAGE_PAINT_ATTRIBUTE,
  SIDEWAYS_BLOCK_TAGS,
  sidewaysBlock,
} from "../base/page-paint.js";
import { SCROLL_SLACK, atScrollEnd } from "./scrolling.js";
import { declaredRoot } from "./shadow.js";
import { LAYOUT } from "../lib/widget-events.js";
import { eventSource } from "../base/pointer.js";
import { keeps } from "../lib/keeps.js";

// The marks that hold a box as a scroll surface: the page's markup the `lf-scroll` class,
// and a box Leaf or a package draws `data-lf-scroll`, a name a page's own CSS can't reach
// by accident. Their CSS owns overflow, including changes at breakpoints; the shared rule
// contains positioned descendants. A view's reading region wears the mark with the
// region's name (readings/reading-regions.js).
const SCROLL_SURFACE = ".lf-scroll, [data-lf-scroll]";

type Surface = {
  /** Whether a mark holds the box. */
  marked: boolean;
  /** How many reading regions hold it, since two may share a body, as a bound and a
   *  named region do, or a region handing its box to another. */
  regions: number;
  /** Whether its styles let the user scroll it sideways. */
  sideways: boolean;
  /** Whether what it holds is watched (`follow`). */
  followed: boolean;
  /** Whether it waits to be drawn, and is read again once it is. */
  waiting: boolean;
};
const surfaces = new Map<Element, Surface>();
function surfaceOf(el: Element) {
  let surface = surfaces.get(el);
  if (!surface) {
    surface = {
      marked: false,
      regions: 0,
      sideways: false,
      followed: false,
      waiting: false,
    };
    surfaces.set(el, surface);
  }
  return surface;
}

/** Hold `el` as a reading region's body, which wears the vertical cues, until the
 *  returned release, which its caller calls once. */
export function reachReadingScroller(el: Element) {
  const surface = surfaceOf(el);
  surface.regions += 1;
  oweReading(el);
  return () => {
    surface.regions -= 1;
    owePaint([el]);
  };
}

// A composition change, such as a view holder switching, puts each reading region's place
// back only when the change ends (readings/reading-regions.js, `preserveReadingRegions`), so a
// cue painted while it runs reads a scroll the restore is about to move, and paints
// again after it. A body under an owner whose change is open waits for that end.
const changing = new Set<Element>();
export function holdReach(owner: Element) {
  changing.add(owner);
  return () => {
    changing.delete(owner);
    owePaint([...surfaces.keys()].filter((el) => under(el, owner)));
  };
}

// The nodes whose layout may have changed since the last paint, named by whatever heard
// the change, and the roots under which styles may have, whose boxes are read for them
// again.
const owed = new Set<Node>();
const restyled = new Set<Element>();
function owePaint(nodes: Iterable<Node>) {
  for (const node of nodes) owed.add(node);
  afterScript(paint);
}
function oweReading(root: Element) {
  restyled.add(root);
  afterScript(paint);
}

// The trees reach reads under a root: the document's and every stage (dom/arrivals.js,
// `stageOf`). The boxes in them are found by walking what they hold, so a reading costs
// what its subtree does.
const readStage = (host: Element) => declaredRoot(host) ?? stageOf(host);
function paint() {
  // A root another root holds is read with it.
  const roots = [...restyled].filter((root) => {
    for (let at = upFrom(root); at; at = upFrom(at)) if (restyled.has(at)) return false;
    return true;
  });
  const due = [...owed, ...roots];
  owed.clear();
  restyled.clear();
  const unread = new Set<Element>();
  for (const root of roots)
    for (const tree of treesUnder(root, readStage))
      for (const el of elementsIn(tree, "*")) if (surfaces.has(el)) unread.add(el);
  // A box's overflow can change with what it holds, so each box around a changed node is
  // read too, slots included; a box elsewhere holds nothing that changed.
  const boxes = new Set(unread);
  const climbed = new Set<Node>();
  for (const node of due)
    for (let at: Node | null = node; at && !climbed.has(at); at = renderedParent(at)) {
      climbed.add(at);
      if (isElement(at) && surfaces.has(at)) boxes.add(at);
    }

  const slots: [Element, string | null][] = [];
  const containers = new Set<Element>();
  for (const el of boxes) {
    const surface = surfaces.get(el)!;
    if (!surface.marked && !surface.regions) {
      surfaces.delete(el);
      unfollow(el, surface);
      continue;
    }
    // A box that isn't drawn keeps what it last wore: measuring one in skipped content
    // would force that content's style, and a box on no screen shows no edge. It is read
    // once a size delivery says it is drawn, for which it is observed afresh: a box shown
    // again at the size an observation last gave brings that observation nothing. A body
    // registered before its card is placed waits so too, and one its holder keeps while
    // it stands outside the page.
    if (!el.isConnected || skipped(el)) {
      if (!surface.waiting) {
        sizes.unobserve(el);
        sizes.observe(el);
      }
      surface.waiting = true;
      boxes.delete(el);
      continue;
    }
    if (surface.waiting || unread.has(el)) {
      surface.waiting = false;
      slots.push([el, readStyles(el, surface, containers)]);
    }
    if (surface.sideways || surface.regions) follow(el, surface);
    else unfollow(el, surface);
  }
  // Every style is read before the first slot mark is written, since a mark dirties the
  // styles of what its box holds. Every mark is written before the first box is measured,
  // since it contains the box's positioned descendants. And every box is measured before
  // the first cue is written, so the measurements share one layout.
  for (const [el, slot] of slots) keeps(el, PAGE_PAINT_ATTRIBUTE.scrolls, slot);
  const worn = [...boxes].map((el) => [el, cuesOf(el, surfaces.get(el))] as const);
  for (const [el, cues] of worn)
    for (const [name, value] of cues) keeps(el, name, value);
}

// Read whether the user can scroll `el` sideways, and answer the value of its
// sticky-header slot mark, or null for none: responsive overflow determines whether the
// surface restarts the slot, and a sideways surface keeps the covering headers for
// landings inside it. Sticky owners set their focus inset beside their position
// declaration in CSS. Only what stands around a box can be a container whose queries
// change its overflow, so what it holds needs no reading.
function readStyles(el: Element, surface: Surface, containers: Set<Element>) {
  const style = getComputedStyle(el);
  const textBox = el.matches(TEXT_BOX);
  const across = userScrollport(style.overflowX);
  // `hidden="until-found"` keeps a measurable box in Firefox whose apparent overflow is
  // not shown, and a text box scrolls a value the user is writing and already knows
  // continues; neither wears sideways cues.
  surface.sideways = across && !textBox && !el.hasAttribute("hidden");
  for (let at: Element | null = el; at && !containers.has(at); at = upFrom(at)) {
    containers.add(at);
    watchStyles(at);
    noteQueries(at);
  }
  if (!scrollsBy(style) || style.position === "sticky" || textBox) return null;
  return across && !userScrollport(style.overflowY) ? "across" : "";
}

// What a box wears to say it shows less than it holds. Scrolling is the layer's honest
// degrade for a box whose content is wider than the room it was given — a diagram at the
// size it was drawn, a board's columns, a line of code — and on a platform that draws
// overlay scrollbars the only sign of it is a bar the platform hides until it is used.
// Measured: a twelve-node flowchart in a tab panel showed seven, cut 356px of 1026 at
// every window width from 1200 to 1920, with nothing on the page saying so. A user can
// guess that a line of code continues; nobody can guess a graph does. The marks sit on
// the composed box, so authored, package, and theme scrollers follow the same rule
// without separate declarations.
//
// Across the box and not down it, which is the axis every reading of a cut takes: a box
// cut off below its container is usually cut on purpose — a collapsed disclosure, a
// draft's box, a shot's frame are all a height with the rest hidden — where one cut at
// the side never is. The page itself is the down direction and the window's own bar
// answers for it. Computed `overflow-x` decides which boxes can scroll sideways. It
// computes to `auto` from `visible` beside vertical scrolling, so a cue still requires
// measured horizontal overflow. A board reached through its controls still needs the cue
// when its columns are cut.
//
// A reading region is the narrower vertical case. Ordinary vertical overflow is often
// intentional and self-explanatory (a text box, disclosure, or the document itself),
// so reach must not infer this cue from overflow-y. Reading-region owners opt their
// bounded body in when they register it. The cue follows remaining content, because the
// pane's fixed lower edge would otherwise keep promising another part of the reading
// after the user reaches the end. The body carries `data-lf-more-above` while some of it
// is scrolled away above, and `data-lf-more-below` while some stands below, for its
// owner's rules to read, as the rules showing a thread's jumps to its ends do
// (annotation-chrome.css, floating-panel.css).
//
// The cues are paint (controls.css, [data-lf-more-before/after]) and move no box, so
// writing them from a size delivery cannot feed itself. A box nothing holds any longer
// wears none, and no slot mark. `scrollLeft` follows the inline direction: it starts at
// zero and becomes negative in a right-to-left scroller. A pixel of tolerance keeps a
// fade drawn for sub-pixel rounding from promising more with nothing behind it.
type Cue = readonly [name: string, value: string | null];
function cuesOf(el: Element, surface: Surface | undefined): Cue[] {
  const cue = (name: string, worn: boolean): Cue => [name, worn ? "" : null];
  const maximum = surface?.sideways ? el.scrollWidth - el.clientWidth : 0;
  const cut = maximum > 1;
  const position = cut ? Math.min(maximum, Math.abs(el.scrollLeft)) : 0;
  const cues: Cue[] = [
    [PAGE_PAINT_ATTRIBUTE.scrollDirection, cut ? getComputedStyle(el).direction : null],
    cue(PAGE_PAINT_ATTRIBUTE.moreBefore, cut && position > SCROLL_SLACK),
    cue(PAGE_PAINT_ATTRIBUTE.moreAfter, cut && position < maximum - SCROLL_SLACK),
  ];
  if (!surface) cues.push([PAGE_PAINT_ATTRIBUTE.scrolls, null]);
  else if ([...changing].some((owner) => under(el, owner))) return cues;
  const down = surface?.regions && userScrollport(getComputedStyle(el).overflowY);
  cues.push(
    cue(PAGE_PAINT_ATTRIBUTE.moreAbove, Boolean(down) && el.scrollTop > SCROLL_SLACK),
    cue(PAGE_PAINT_ATTRIBUTE.moreBelow, Boolean(down) && !atScrollEnd(el)),
  );
  return cues;
}

// What a box holds moves its overflow as much as its own size does, and can move
// without it: text rewrapping at a new width inside a pane of fixed height, frames a
// widget sizes a pass after its host, words a view, a revision or a script draws anew
// that widen a line no box around them resizes for, a picture or canvas given a new
// `width`. So a box that wears cues has its children watched beside it for their size,
// whichever children it holds: one a widget swaps in is watched from its arrival, and one
// it takes out is let go. And whatever changes in what the box holds, however deep, owes
// the boxes around the change a paint. What a shadow tree inside the box holds, and a size
// a deeper box takes from its `style`, go unheard until something the box holds resizes.
const contents = new MutationObserver((records) => {
  for (const { target, addedNodes, removedNodes } of records) {
    if (!isElement(target) || !surfaces.get(target)?.followed) continue;
    for (const node of removedNodes) if (isElement(node)) release(node);
    for (const node of addedNodes) if (isElement(node)) sizes.observe(node);
  }
  owePaint(records.map(({ target }) => target));
});
function follow(el: Element, surface: Surface) {
  if (surface.followed) return;
  surface.followed = true;
  for (const node of [el, ...el.children]) sizes.observe(node);
  contents.observe(el, {
    childList: true,
    characterData: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["width", "height"],
  });
}
// A MutationObserver lets go of no single target, so a box no longer followed is only
// left out of what its deliveries do.
function unfollow(el: Element, surface: Surface) {
  const nodes = surface.followed ? [el, ...el.children] : [el];
  surface.followed = false;
  for (const node of nodes) release(node);
}
// One observation serves every reason to watch a box: it is followed or waits, or it is
// the child of a box followed. It ends only when none holds, so a nested scroller moved
// out of its parent keeps the watch it has of its own.
function release(node: Element) {
  const own = surfaces.get(node);
  const holder = node.parentElement && surfaces.get(node.parentElement);
  if (!own?.followed && !own?.waiting && !holder?.followed) sizes.unobserve(node);
}
// A delivery names the boxes that resized, so only the boxes around them are read again,
// and a keystroke that resizes one widget's box reads no other widget's.
const sizes = sizeObserver((entries) => owePaint(entries.map(({ target }) => target)));

watchScrolls((box) => {
  if (box && surfaces.has(box)) owePaint([box]);
});

// The elements whose styles decide a box's overflow, each box and what stands around it,
// and the trees they stand in, each heard by one observation.
const styled = new WeakSet<Node>();
const heard = new WeakSet<Node>();
const styles = new MutationObserver((records) => {
  for (const { target } of records)
    if (isElement(target) && styled.has(target)) oweReading(target);
});
function watchStyles(el: Element) {
  styled.add(el);
  const root = el.getRootNode();
  if (heard.has(root)) return;
  heard.add(root);
  styles.observe(root, {
    subtree: true,
    attributes: true,
    attributeFilter: ["class", "style", "dir"],
  });
  // A slot assigned other nodes changes what the boxes around it hold, and no box of
  // theirs need resize for it, as when a widget moves from one pane's slot to another's.
  root.addEventListener("slotchange", ({ target }) => {
    if (target instanceof Node) owePaint([target]);
  });
}

// Overflow may change at a breakpoint without changing a surface's own dimensions, so a
// container whose size changes, like the window, has the boxes in it read again. Each
// container is held with the size its queries last read, an inline size or both, taken
// from its first observation. It is observed from the next frame, not as a paint finds
// it, since a paint can follow a size delivery.
const queried: Map<Element, { both: boolean; size: string | null }> = new Map();
const unobserved = new Set<Element>();
function noteQueries(el: Element) {
  const kinds = getComputedStyle(el).containerType.split(" ");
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
      if (!query) continue;
      if (!target.isConnected) {
        queried.delete(target);
        queries.unobserve(target);
        continue;
      }
      const sizeReading = contentBoxSize[0];
      if (!sizeReading) continue;
      const { inlineSize, blockSize } = sizeReading;
      const size = query.both ? `${inlineSize} ${blockSize}` : `${inlineSize}`;
      if (query.size !== null && query.size !== size) oweReading(target);
      query.size = size;
    }
  },
  { counted: false },
);
addEventListener("resize", () => oweReading(document.documentElement));

// A widget can rearrange descendants without changing its outer box. ResizeObserver
// cannot hear that case; the layer's shared geometry signal can. What was rearranged is
// read again, since a box in it may scroll now.
document.addEventListener(LAYOUT, (event) => {
  const rearranged = eventSource(event);
  if (isElement(rearranged)) oweReading(rearranged);
});

// Each mark holds its box for exactly as long as it stands, whatever else holds the box.
// A block the theme scrolls sideways (`sidewaysBlock`) that the page's author wrote and
// no view draws, as a page script or a Markdown body writes it, takes the mark as it
// arrives, so it holds as a block whatever its class says.
// Installed last, since it holds what stands at once.
watchArrivals(
  [SCROLL_SURFACE, ...SIDEWAYS_BLOCK_TAGS].join(", "),
  ["class", PAGE_PAINT_ATTRIBUTE.scrollSurface],
  {
    arrive(el) {
      if (surfaces.get(el)?.marked) return;
      const block =
        sidewaysBlock(el.localName, (name) => el.getAttribute(name)) && authorWrote(el);
      if (!block && !el.matches(SCROLL_SURFACE)) return;
      if (block) el.toggleAttribute(PAGE_PAINT_ATTRIBUTE.scrollSurface, true);
      surfaceOf(el).marked = true;
      oweReading(el);
    },
    leave(el) {
      const surface = surfaces.get(el);
      if (!surface?.marked) return;
      surface.marked = false;
      owePaint([el]);
    },
  },
);
