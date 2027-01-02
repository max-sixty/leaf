/* DOM obstacle-avoidance walker and pin seating for margin rows.

   Each pin stands over the page by its target, on the first seat touching it that covers
   no words, controls or drawings. Where none does, the pin of a run of words stands in
   the margin beside their block, and any other over the target itself (`placePins`).
   This module owns the rendered-tree walk (`coverIn`, `childIndex`) that gathers what a
   pin must keep off, the folds a pass works on (`passFolds`), and the per-entry seating
   step (`placePinEntry`) that applies the pure folds of `margin-placement.js` against the
   footprints already placed in the pass's shared seating order.

   The maintainer approved the user-visible off-rail pin placement behavior that avoids
   covering text, controls, and media (`coverIn`, `placePinEntry`). That approval covers the
   user-visible outcome, not the implementation; a simpler design that preserves the same
   behavior can replace this code. Trying a few fixed spots by the target's block, and
   covering words where none is clear, is not that design: the maintainer compared the two
   and kept this search. */

import { DIRECT_PRESSES, PRESSES, TAB_STOP } from "../../dom/control-selectors.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../../base/page-paint.js";
import { focusBox } from "../../dom/focus-box.js";
import { blockControlBoxes } from "../../records/block-controls.js";
import { DRAWING, contentsRects, eachShownPart } from "../../shared/shown-box.js";
import {
  clippedContents,
  clippedRect,
  drawsText,
  footerInset,
  headerInset,
  inWindow,
  markerReach,
  scrolledBox,
  shownParts,
  shownWindow,
  sticks,
  blockHolding,
} from "../../dom/geometry.js";
import {
  eachRenderedChild,
  isText,
  renderedParent,
  renderedUnder,
  skipped,
} from "../../shared/shadow-tree.js";
import { pageScroller } from "../../dom/scrolling.js";
import { pageDocument } from "../../readings/passages.js";
import {
  Footprints,
  packRow,
  placeRow,
  candidatesBy,
  sidesOf,
  slid,
} from "./margin-placement.js";
import { clamp, hasArea, shifted, union } from "../../lib/rect.js";
import { overlaps } from "../../shared/rect.js";
import { barLane } from "../../features/margin-bars.js";

import type { Box } from "../../base/box.js";
import type { ClipCache } from "../../dom/geometry.js";
import type { Pin, RowAnswers } from "./margin-placement.js";

export type Fold = {
  able: () => boolean;
  controls: () => number;
  open: () => boolean;
};
export type Band = { top: number; bottom: number };
type PinSeatingRead = {
  row: HTMLElement;
  place: "pin" | "rail";
  target: Element;
  anchor: Element;
  extent: Box;
  point: Element | null;
  words: DOMRect[] | null;
  shownWords: Box[];
  preformatted: Box | null;
  block: { node: Element; box: Box } | null;
  scroller: Element;
  options: { fold: Fold };
};
type PinSeatingEntry = {
  rect: Box;
  held: boolean;
  answers: RowAnswers;
  came: number | undefined;
  pushed: { x: number; y: number } | undefined;
  read: PinSeatingRead;
  kept?: unknown;
  /** How far the page has moved since `read` was taken, for a row kept from its record. */
  dx?: number;
  dy?: number;
  holding?: Box;
  step?: number;
  visualLeft?: number;
  fold?: Fold | null;
  pin?: Pin | null;
  push?: number;
  band?: Band;
};

const GAP = 4;
// Leaf's own surfaces in and over the page, which no seat reads and no row stands by: the
// chrome, and the key badges a widget or a box draws (`.lf-binding-slot`), which
// take no part in its flow (surfaces.css).
export const SURFACES = ".lf-chrome, .lf-binding-slot";
const EVERYWHERE = {
  left: -Infinity,
  top: -Infinity,
  right: Infinity,
  bottom: Infinity,
};

// The boxes a pin's target is drawn in: one per line for a run of text, so the room at the
// end of the line it ends on is seen as room rather than as part of its extent.
function partsOf(target: Element) {
  return shownParts(target).flatMap((part) =>
    // A level or upright line has a box without area.
    [...part.getClientRects()].filter(
      (box) => part instanceof SVGElement || hasArea(box),
    ),
  );
}

// What a pin keeps off across a band of the page (`cover`): every run of words, as far
// as the boxes holding it show it (a word clipped to nothing for a screen reader alone,
// as `.lf-quiet` is, covers nothing), each box that paints what no text node says, and
// every control, which `controls` also lists, since a pin with no clear seat may stand
// over words but not over a control a press would then miss. A box paints what no text
// node says where it is a drawing (shared/shown-box.js `DRAWING`), a widget's shadow tree,
// read whole while the words in it still count as words (`words`), as a formula's do,
// or a box that draws (`paints`) round no words the browser draws and no controls the
// walk reads in it, as a meter's track does; the walk reaches the drawings and words a
// light widget draws. A box drawn round words or controls is not cover, since a pin
// over the empty part of a card hides nothing. The target, and a box that holds it, are
// not ones to avoid, since the pin stands on them: a target that is a tab stop but no
// press, as a table's row is, still has the controls in it read. The walk leaves any
// subtree whose box misses the band, and finds the children that meet it in an index the
// pass shares (`childIndex`), so a long page costs each pin what lies near its target.
//
// Every tab stop and every direct press is a control (dom/control-selectors.js, `TAB_STOP`
// and `DIRECT_PRESSES`), as an audio player or a tab a roving stop has left are, so a
// package need declare nothing, but for the stop dom/focus.js lets a code block or
// zoomable image claim (`lentReachStop`): a pin on a code block's line stands by that
// line.
// A control the runtime stands over a block from chrome, out of the walk's reach, is one
// too, at rest as when it shows (records/block-controls.js, `blockControlBoxes`), so no
// pin stands on Copy. The seat a page gives the icon (`lf-icon`) is one as well,
// since the icon in it is chrome.
// Every covered box counts as the part its own scrollers show, short of the one that
// scrolls the pin (`stop`): a pin can take no press from a control nobody can see, as a
// pane body's options scrolled behind the pane's footer, but a control scrolled with the
// pin counts whole, so the pane's scroll never moves the pin's seat.
//
// It also answers whether another block stands at a seat (`beside`): a shown box that
// is not the target's, does not hold it, and is not a run of words, since an inline
// box spans the empty ends of its lines and its words are cover already. A pin in a
// neighbor's box reads as the neighbor's even over its empty padding, as a card's pin
// in the gap between board columns reads as the next column's card (`candidatesBy`). Only
// the boxes a seat meets are read further, so the walk costs one rect per element.
const CONTROL = `:is(${TAB_STOP}, ${DIRECT_PRESSES}, lf-icon):not([${RUNTIME_PAINT_ATTRIBUTE.lentReachStop}])`;

// Whether a box draws something of its own: a fill, a border, a shadow or a native
// widget's look, or a `::before` or `::after` that draws one.
const unseen = (color: string) =>
  color === "transparent" || /^rgba\(.*,\s*0\)$|\/\s*0\)$/.test(color);
const draws = (style: CSSStyleDeclaration) =>
  style.appearance !== "none" ||
  style.backgroundImage !== "none" ||
  style.boxShadow !== "none" ||
  !unseen(style.backgroundColor) ||
  (["Top", "Right", "Bottom", "Left"] as const).some(
    (side) =>
      parseFloat(style[`border${side}Width`]) > 0 &&
      !unseen(style[`border${side}Color`]),
  );
const paints = (node: Element, style: CSSStyleDeclaration) =>
  draws(style) ||
  ["::before", "::after"].some((pseudo) => {
    const drawn = getComputedStyle(node, pseudo);
    return !["none", "normal"].includes(drawn.content) && draws(drawn);
  });

// Symmetric vertical corner inset for a framed, padded box (such as an `lf-group` card or
// bordered inline note) so its pin clears the top border just as `pinInset` clears the
// right border. Unframed boxes and boxes too short to absorb the inset stay flush at top.
function framedTopInset(
  node: Element,
  extentHeight: number,
  pinHeight: number,
  pinInset: number,
  markerMarginTop: number,
) {
  const style = getComputedStyle(node);
  const padTop = parseFloat(style.paddingTop) || 0;
  const borderTop = parseFloat(style.borderTopWidth) || 0;
  if (!padTop || !paints(node, style)) return 0;
  const inset = Math.min(pinInset, borderTop + padTop);
  const shift = Math.max(0, inset - markerMarginTop);
  return extentHeight >= pinHeight + 2 * shift ? shift : 0;
}

// What a shadow host draws: the rendered tree beneath it, through its shadow trees and
// whatever their slots are assigned, forwarded slots included. Each control, and each
// run of words outside a drawing, whose words are the picture's.
function drawnIn(host: Element) {
  const controls: Element[] = [];
  const texts: Text[] = [];
  const visit = (node: Node, picture: boolean) =>
    eachRenderedChild(node, (child) => {
      if (isText(child)) {
        if (!picture && child.data.trim()) texts.push(child);
        return;
      }
      if (!(child instanceof Element)) return;
      if (child.matches(CONTROL)) controls.push(child);
      visit(child, picture || child.matches(DRAWING));
    });
  visit(host, false);
  return { controls, texts };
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
// lays them out: a tall early sibling, such as a sticky aside beside the rest, costs one more
// child per band rather than every child before the band. A child with no box, such as
// a `display: contents` wrapper, spans what it draws (`drawnSpan`), so it meets only
// the bands that reach that.
type Child =
  | { node: Text; order: number; box: Box; lines: DOMRect[]; span: Box }
  | {
      node: Element;
      order: number;
      box: DOMRect;
      lines: null;
      span: Box;
    };

// What an element without a box of its own draws, as one span, or null where it draws
// nothing: the parts it shows as (`eachShownPart`) less the runtime's surfaces, its
// words by their line boxes, and each element's box, as `childIndex` reads them.
function drawnSpan(node: Element): Box | null {
  const parts: Box[] = [];
  eachShownPart(
    node,
    (part) => {
      if (isText(part)) {
        const box = union(contentsRects(part));
        if (box) parts.push(box);
        return;
      }
      parts.push(part.getBoundingClientRect());
    },
    (child) => child.matches(SURFACES),
  );
  return union(parts);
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
      if (box.width || box.height) {
        sized.push({ node, order, box, lines: null, span: box });
        continue;
      }
      // A child that draws no box, such as a `display: contents` wrapper, stands where
      // what it draws stands, so it meets only the bands that reach that; one that draws
      // nothing meets none.
      const drawn = drawnSpan(node);
      if (drawn) sized.push({ node, order, box, lines: null, span: drawn });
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

// The sticky box around `target`, and where the shown top would stand against it once
// that box sticks, which is the same at every scroll.
function stickyAround(target: Element) {
  for (let at: Element | null = target; at; at = renderedParent(at)) {
    const style = getComputedStyle(at);
    const inset = Number.parseFloat(style.top);
    if (style.position === "sticky" && !Number.isNaN(inset)) {
      const box = at.getBoundingClientRect();
      return { node: at, box, shownTop: box.top - inset };
    }
  }
  return null;
}

// What of `box` stands clear of `over`, as the bands past each of its sides.
function clearOf(box: Box, over: Box) {
  if (!overlaps(box, over)) return [box];
  const level = {
    ...box,
    top: Math.max(box.top, over.top),
    bottom: Math.min(box.bottom, over.bottom),
  };
  return [
    { ...box, bottom: over.top },
    { ...box, top: over.bottom },
    { ...level, right: over.left },
    { ...level, left: over.right },
  ].filter(hasArea);
}

// `standing` is where the block controls stand (`blockControlBoxes`); `children` is the
// pass's index of what each parent holds. What else scrolls beneath `sticky`, the sticky box
// the target stands in, counts as far as it shows past that box.
function coverIn(
  root: Element,
  band: Pick<Box, "top" | "bottom">,
  target: Element,
  bands: ClipCache,
  stop: Element,
  standing: readonly DOMRect[],
  children: ReturnType<typeof childIndex>,
  sticky: ReturnType<typeof stickyAround>,
) {
  const inSight = (shown: Box | null, node: Element): Box[] =>
    !shown
      ? []
      : !sticky || renderedUnder(node, sticky.node)
        ? [shown]
        : clearOf(shown, sticky.box);
  const shownOf = (box: Box, node: Element) =>
    inSight(clippedRect(box, node, bands, stop), node);
  const cover: Box[] = [];
  const controls: Box[] = [];
  const boxes: { node: Element; box: Box }[] = [];
  // The lines of words among `cover`, and how many of them the browser draws
  // (dom/geometry.js `drawsText`). A line it hides, as a label shown on hover is, is
  // still cover, since the pin would stand on it once shown.
  const words: Box[] = [];
  let drawnWords = 0;
  const meets = (box: Box) => box.bottom > band.top && box.top < band.bottom;
  // Record an outside list-item `::marker` bullet (•, ◦, 1.) as cover/words so pins
  // seated beside or left of a list item keep off its bullet.
  const readListMarker = (node: Element, box: Box, style: CSSStyleDeclaration) => {
    if (!style.display.includes("list-item") || !node.checkVisibility()) return;
    const { left, right } = markerReach(node);
    if (!left && !right) return;
    const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2;
    const top = box.top;
    const bottom = Math.min(box.bottom, top + lineHeight);
    if (bottom <= band.top || top >= band.bottom) return;
    const rect = left
      ? { left: box.left - left, right: box.left, top, bottom }
      : { left: box.right, right: box.right + right, top, bottom };
    const shown = shownOf(rect, node);
    cover.push(...shown);
    words.push(...shown);
    drawnWords += shown.length;
  };
  // What `node` draws inside it: nothing where it skips its children, bare text
  // included, which has no element to ask `skipped` of; and of a closed disclosure only
  // its summary, since reading the rest would force its skipped content's layout.
  const visitInside = (node: Element, style: CSSStyleDeclaration) => {
    if (style.contentVisibility === "hidden") return;
    if (node instanceof HTMLDetailsElement && !node.open) {
      const summary = node.querySelector(":scope > summary");
      if (summary) visit(node, () => [summary]);
      return;
    }
    visit(node, () => drawnChildren(node));
  };
  // Reads into `words`, and into `cover` where it is given, the parts of `lines`, the
  // line boxes of a run of words `holder` holds, that the band holds and their clips
  // show.
  const readWords = (lines: readonly DOMRect[], holder: Element, into?: Box[]) => {
    let drawn: boolean | undefined;
    for (const line of lines) {
      if (line.bottom <= band.top || line.top >= band.bottom) continue;
      const shown = inSight(clippedContents(line, holder, bands, stop), holder).filter(
        (part) => part.right - part.left > 1 && part.bottom - part.top > 1,
      );
      if (!shown.length) continue;
      into?.push(...shown);
      words.push(...shown);
      if ((drawn ??= drawsText(holder))) drawnWords += 1;
    }
  };
  // Whether `node` has no visible in-flow element sibling before it inside `holder`.
  const opensHolder = (node: Element, holder: Element) => {
    for (
      let prev = node.previousElementSibling;
      prev;
      prev = prev.previousElementSibling
    ) {
      const ps = getComputedStyle(prev);
      if (/^(fixed|absolute)$/.test(ps.position) || ps.display === "none") continue;
      if (prev.checkVisibility() && renderedUnder(prev, holder)) return false;
    }
    return true;
  };
  const visit = (parent: Element, held: () => Iterable<Node>) => {
    for (const child of children(parent, held, band)) {
      if (child.lines) {
        readWords(child.lines, parent, cover);
        continue;
      }
      const { node, box } = child;
      // A box standing still holds its own pins' room, not this one's.
      if (inWindow(node)) continue;
      const boxless = !box.width && !box.height;
      const holds = node !== target && renderedUnder(target, node);
      if (!boxless && !holds && node !== target) boxes.push({ node, box });
      const control =
        node.matches(CONTROL) && (node !== target || node.matches(PRESSES));
      // The drawing a pin's subject is in or draws, as a chart is of one of its figures:
      // its labels are words the pin would hide there.
      if (node.matches("svg") && (holds || renderedUnder(node, target)))
        for (const label of node.querySelectorAll("text"))
          readWords(contentsRects(label), label, cover);
      // A shadow tree is read whole as cover unless the pin stands on its host: the
      // walk crosses the target's own tree, as it crosses those of the hosts holding it.
      const sealed = node.shadowRoot !== null && node !== target;
      if (
        !boxless &&
        !holds &&
        (sealed || node.matches(DRAWING) || control) &&
        node.checkVisibility()
      ) {
        const shown = shownOf(box, node);
        cover.push(...shown);
        if (shown.length && control) {
          controls.push(...shown);
          // A direct press whose focus a box around it shows (`data-lf-focus-face`,
          // dom/focus-box.js), as an `lf-option` tile shows its checkbox mark's, keeps pins off
          // that whole box, its face: the ring tells the user that box is the control.
          // An overlay focus face (surfaces.css) is the face of any press it rings. Narrowing to
          // `DIRECT_PRESSES` (control-selectors.js) leaves disclosures (`summary` ->
          // `<details>`) and focusable regions out. Reading `getClientRects()` keeps
          // inline faces such as wrapped `lf-gloss` tight to their lines.
          const face = node.matches(DIRECT_PRESSES) ? focusBox(node) : null;
          if (
            face &&
            face !== target &&
            !renderedUnder(target, face) &&
            face.checkVisibility()
          ) {
            for (const rect of face.getClientRects()) {
              if (!rect.width || !rect.height) continue;
              const faceBox = shownOf(rect, face);
              cover.push(...faceBox);
              controls.push(...faceBox);
            }
          }
        }
        // A widget's own buttons and words stand in its shadow tree, or are slotted into
        // it, out of the walk's reach. Its words are words, as a formula's are, though
        // the host's box already covers them.
        if (node.shadowRoot) {
          const inside = drawnIn(node);
          for (const inner of inside.controls) {
            if (!inner.checkVisibility()) continue;
            controls.push(...shownOf(inner.getBoundingClientRect(), inner));
          }
          // Words in skipped content have no boxes to read without laying it out.
          for (const text of inside.texts) {
            const holder = text.parentElement ?? node;
            if (!skipped(holder)) readWords(contentsRects(text), holder);
          }
        }
        continue;
      }
      if (node instanceof SVGElement) continue;
      const style = getComputedStyle(node);
      if (
        !holds &&
        node !== target &&
        style.position === "sticky" &&
        (style.top !== "auto" || style.bottom !== "auto")
      ) {
        // A vertically sticky neighbor moves independently of `target` as their scroller
        // scrolls, so never read its viewport-dependent box (stuck or unstuck). A
        // top-sticky bar or heading opening a shared holder above `target` (such as
        // `lf-deck`'s bar or a sticky section heading) contributes its scroll-invariant
        // natural flow slot at the holder's top.
        if (!renderedUnder(node, target)) {
          if (node.checkVisibility() && style.top !== "auto") {
            const holder = blockHolding(node, stop);
            if (
              holder &&
              renderedUnder(target, holder) &&
              Boolean(
                node.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING,
              ) &&
              opensHolder(node, holder)
            ) {
              const hBox = holder.getBoundingClientRect();
              const hStyle = getComputedStyle(holder);
              const flowTop =
                hBox.top +
                (parseFloat(hStyle.borderTopWidth) || 0) +
                (parseFloat(hStyle.paddingTop) || 0);
              const flowRect = {
                left: box.left,
                right: box.right,
                top: flowTop,
                bottom: flowTop + box.height,
              };
              if (meets(flowRect)) {
                const shown = clippedRect(flowRect, holder, bands, stop);
                if (shown) cover.push(shown);
              }
            }
          }
          continue;
        }
        // A sticky descendant currently stuck in its scroller has detached from its flow
        // slot inside `target`: skip it while stuck so scrolling doesn't re-seat the pin.
        if (sticks(node, style)) continue;
      }
      if (!boxless) readListMarker(node, box, style);
      const read = drawnWords + controls.length;
      visitInside(node, style);
      // A box that draws round no words or controls is what it draws, as a meter's
      // track is. A painted box outside the target that does not hold it is a neighbor's
      // surface (a sibling card, toolbar or header bar) and is kept clear whole so the
      // target's pin neither reads as the neighbor's nor stands under it.
      if (
        !boxless &&
        !holds &&
        node !== target &&
        (drawnWords + controls.length === read || !renderedUnder(node, target)) &&
        paints(node, style) &&
        node.checkVisibility()
      )
        for (const part of partsOf(node)) cover.push(...shownOf(part, node));
    }
  };
  visit(root, () => drawnChildren(root));
  for (const box of standing)
    if (box.width && meets(box)) {
      cover.push(box);
      controls.push(box);
    }
  const beside = (seat: Box) =>
    boxes.some(({ node, box }) => {
      if (!overlaps(box, seat) || getComputedStyle(node).display === "inline")
        return false;
      if (renderedUnder(node, target) || !node.checkVisibility()) return false;
      return shownOf(box, node).some((shown) => overlaps(shown, seat));
    });
  return { cover, words, controls, beside };
}

/** The folds one pass works on, from the rows its layout last stood folded
 *  (`published`, margin-layout.js, `foldedRowsAtom`): whether a row stands folded, as
 *  the pass has stood it so far (`stands`), standing it folded or not (`stand`), and the
 *  pass's folds as it ends (`publish`), which the layout publishes once, so the readings
 *  that follow a pass read its folds once rather than once a row. */
export function passFolds(published: ReadonlySet<Element>) {
  let folding: Set<Element> | null = null;
  const stands = (row: Element) => (folding ?? published).has(row);
  return {
    stands,
    stand(row: Element, on: boolean) {
      if (stands(row) === on) return;
      folding ??= new Set(published);
      if (on) folding.add(row);
      else folding.delete(row);
    },
    publish(): ReadonlySet<Element> {
      return folding ?? published;
    },
  };
}
export type Folds = ReturnType<typeof passFolds>;

// Prepares each pin's seats and what they must keep off (`entry.pin`), which `placePinEntry`
// seats in the shared seating order, avoiding the final rows and held labels already
// placed. A row this pass keeps from its record (`seatings`) is prepared already. The
// walk crosses the target's own shadow tree and those of the hosts holding it, so their
// words and controls bound its seat just as the document's do.
//
// A pin's seats, in the order it takes them, all touch its target or the lane its bars
// stand in (`placeRow`): just
// outside the target's top-right corner; for a run of text or a quoted passage, whose
// corner is its own words' rather than the block's, just after its last word, where a
// reader finishes it (each of these two only where no other block stands level with
// it, since a pin in a neighbor's box reads as the neighbor's, `candidatesBy`); just
// inside the corner, on the
// target itself, or further down its right edge; then just above that inside seat,
// which keeps the inset from the window's edge, so a target as wide as the window
// still has room above it (a run of words' hangs off its top-right corner instead,
// where the pin's pointed foot meets it); and last just below its bottom-right
// corner. A passage uses the end of its last line; a block takes this seat only
// where the band below is empty, so the pin still reads as the block’s.
// Above and below come last because a pin there can read as the neighboring block's,
// and above stands outside what a pane shows when the pane is scrolled to its target.
// Below is the one seat clear beside a full-width figure or keypad that sits right
// under a paragraph. A quoted passage's pin then tries the same seats by the block
// holding it (`passageBlock`), so it covers words only where the block's do too. Where
// those are taken as well, as by words that fill every line, a passage's pin and that of
// a small change inside a paragraph (`runBlock`) stand in the margin beside the block,
// level with the words or as near below as is free (`aside`): the line says which words
// the pin is for, and it hides none. Only a margin narrower than a pin, as on a phone,
// leaves the pin over words, and those are never the ones a pin in the block is for while
// another place is free (`deciding`): a small change's pin also has the place below it,
// over the next line. A pin on a block of preformatted lines, a code block for one, has one seat instead, at
// the right edge of what shows of the block (`preformattedBlock`), where `placeRow`
// keeps it: a passage's level with its line, inside the block, and the block's own
// above its top-right corner, which keeps it apart from its lines' pins and clear of
// Copy.
//
// A row that can fold (its `fold.able()`, margin-projection.js) is seated at both sizes,
// which are worked out rather than read, since only the one it stands at is drawn:
// unfolded its face is two controls, folded one, and opened `fold.controls()`, each a
// square the row's height, beside the gaps and the focus ring's room the row keeps.
//
// Answers what reads the words a row's block holds that pins are for (`deciding`).
export function placePins(
  rows: PinSeatingEntry[],
  {
    bands,
    shell,
    pinInset,
    ringRoom,
    documentScrolls,
    folds,
  }: {
    bands: ClipCache;
    shell: number;
    pinInset: number;
    ringRoom: number;
    documentScrolls: boolean;
    folds: Folds;
  },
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
  // The words the rows in each block are for (`passageBlock`, `runBlock`), read once a pass,
  // for the first pin there that finds no clear seat: the user is deciding on each of them.
  let rowsIn: Map<Element | undefined, PinSeatingEntry[]> | undefined;
  const inBlock = new Map<Element, readonly Box[]>();
  const deciding = ({ read: { block, words } }: PinSeatingEntry): readonly Box[] => {
    if (!block) return words ?? [];
    let held = inBlock.get(block.node);
    if (!held) {
      rowsIn ??= Map.groupBy(rows, ({ read }) => read.block?.node);
      held = (rowsIn.get(block.node) ?? []).flatMap(({ read, dx = 0, dy = 0 }) =>
        read.words
          ? read.words.map((box) => shifted(box, dx, dy))
          : partsOf(read.target),
      );
      inBlock.set(block.node, held);
    }
    return held;
  };
  // What stands beside each block that holds runs of words pins are for, read once a pass
  // for all of them, since each of their pins may stand anywhere in the block's margin.
  const margins = new Map<
    Element,
    Pick<ReturnType<typeof coverIn>, "cover" | "beside">
  >();
  const besideBlock = (
    { node, box }: NonNullable<PinSeatingRead["block"]>,
    roomBy: (node: Element, box: Box) => ReturnType<typeof coverIn>,
  ) => {
    let held = margins.get(node);
    if (!held) {
      const { cover, beside } = roomBy(node, box);
      held = {
        cover: cover.filter(
          (other) => other.left < box.left || other.right > box.right,
        ),
        beside,
      };
      margins.set(node, held);
    }
    return held;
  };
  for (const entry of rows) {
    const { read } = entry;
    if (entry.kept) continue;
    if (read.place !== "pin") {
      folds.stand(read.row, false);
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
    // The face's transparent reach already separates the ink from its target.
    // Seat the entire reach, and point the face toward the words.
    const firstEntry = row.querySelector(".lf-margin-entry:not([hidden])");
    const entryStyle = firstEntry ? getComputedStyle(firstEntry) : null;
    const inset = entryStyle ? parseFloat(entryStyle.marginLeft) || 0 : 0;
    const marginTop = entryStyle ? parseFloat(entryStyle.marginTop) || 0 : 0;
    const topInset = (node: Element, box: Box) =>
      framedTopInset(node, box.bottom - box.top, height, pinInset, marginTop);
    const frameShift =
      !preformatted && !point && !words ? topInset(read.anchor, read.extent) : 0;
    if (frameShift) entry.rect = shifted(entry.rect, 0, frameShift);
    // A pin on preformatted lines stands at the right edge of what shows of their block
    // (`preformattedBlock`), kept there by `placeRow`: a passage's level with what shows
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
    if (!fold) folds.stand(row, false);
    entry.fold = fold;
    const dimensions = fold ? { fold, style: getComputedStyle(row) } : null;
    const across = (count: number, style: CSSStyleDeclaration) =>
      count * height +
      (count - 1) * parseFloat(style.columnGap) +
      Math.max(0, parseFloat(style.paddingRight) - inset);
    const wide = dimensions ? across(2, dimensions.style) : width;
    // A pin level with a pointed row keeps to that row, as a pin keeps to its target;
    // the row's boxes are read wherever it is drawn, a widget's shadow tree included,
    // since the walk below reads the room around the target, which is the document's.
    const parts = words ?? partsOf(point ?? target);
    // A passage's pin falls back to its block's own seats (`passageBlock`), which cover
    // nothing more often than the words' do, before it stands over words: the passage's
    // highlight already says which words it is about.
    const blockParts = words && read.block ? partsOf(read.block.node) : [];
    const blockTopInset =
      words && read.block ? topInset(read.block.node, read.block.box) : 0;
    const block = read.block &&
      blockParts.length > 0 && {
        parts: blockParts,
        home: {
          left: read.block.box.right - pinInset - width,
          right: read.block.box.right - pinInset,
          top: read.block.box.top + blockTopInset,
          bottom: read.block.box.top + blockTopInset + height,
        },
      };
    const stop = read.scroller;
    // Search within half the scroller's height of the target's top (or a passage's words),
    // so a pin stands on screen with its subject and a tall target never walks its whole
    // height on every pass.
    const reach = (stop === pageScroller ? innerHeight : stop.clientHeight) / 2;
    const partsTop = Math.min(home.top, ...parts.map((part) => part.top));
    const partsBottom = Math.max(home.bottom, ...parts.map((part) => part.bottom));
    const focusBottom = words ? partsBottom : home.bottom;
    const floor = Math.min(partsBottom, focusBottom + reach);
    const spans = [home, ...parts, ...(block ? [block.home, ...block.parts] : [])];
    const around = height + GAP;
    const band = {
      top: Math.max(
        Math.min(...spans.map((box) => box.top)) - around,
        partsTop - reach - around,
      ),
      bottom: Math.min(
        Math.max(...spans.map((box) => box.bottom)) + around,
        focusBottom + reach + around,
      ),
    };
    // The margin beside the block, from the words' line down, is read too (`besideBlock`).
    entry.band = read.block
      ? {
          top: band.top,
          bottom: Math.min(
            Math.max(band.bottom, read.block.box.bottom + around),
            partsBottom + reach + around,
          ),
        }
      : band;
    // Only what scrolls with the pin is read: on the page, all of it, what stands beside
    // `main` included; in a pane, the pane's own content. The pane's
    // header, standing still above it, would enter the band as the pane scrolled the
    // target up to it, and seat the pin differently at that scroll. So a pin on the
    // page reads nothing standing still in the window, and one in such a box reads only
    // that box, where the window shows it (`stillBox`).
    const still = stillBox(target);
    const sticky = still ? null : stickyAround(target);
    const roomBy = (subject: Element, across: Pick<Box, "top" | "bottom">) =>
      coverIn(
        still ?? (stop === pageScroller ? page : stop),
        across,
        subject,
        bands,
        stop,
        still ? [] : standing,
        children,
        sticky,
      );
    const room = roomBy(target, band);
    const { cover, controls } = room;
    const end = parts.at(-1);
    const inline =
      Boolean(words) ||
      (!point &&
        end !== undefined &&
        target instanceof HTMLElement &&
        getComputedStyle(target).display.startsWith("inline"));
    const near = (seat: Box) =>
      seat.top >= partsTop - reach && seat.bottom <= partsBottom + reach;
    // A pin stands a focus ring's room (`--lf-focus-ring-room`) off its target, so the
    // ring of a control flush with the target's edge shows whole beside it.
    const gap = Math.max(0, ringRoom - inset);
    const within: { left?: number; right?: number; top: number; bottom?: number } =
      still
        ? shown
        : stop === pageScroller
          ? rootBounds
          : // A pin in a pane is seated inside all it scrolls through, so its seat is
            // the same at every scroll.
            scrolledBox(stop as HTMLElement);
    // Declared sticky headers and footers over `target` (`--lf-top` / `--lf-bottom`)
    // reserve the top and foot of `within` (a pane's scrolled box, or the window when the
    // document does not scroll) so a pin seated above the first item or below the last
    // stays clear of them. What one covers keeps its pin under it, where paint cuts the
    // pin away (`headerCuts`), rather than having it pushed out over something else.
    const head = within.top + (still ? 0 : headerInset(target, stop));
    const foot = (within.bottom ?? Infinity) - (still ? 0 : footerInset(target, stop));
    // A board or table can clip the target across without owning its reading region.
    // Seat only in the room it shows; otherwise the seat can leave the scroller and
    // targetShown withholds an otherwise reachable action.
    const clipped = clippedRect(EVERYWHERE, target, bands, stop);
    const shownTop = still ? shown.top : (sticky?.shownTop ?? null);
    const edgeGap = Math.max(0, pinInset - inset);
    const bounds = {
      left: Math.max(within.left ?? 0, clipped?.left ?? 0) + edgeGap,
      right: Math.min(within.right ?? shell, clipped?.right ?? shell) - edgeGap,
      top: Math.max(
        shownTop !== null
          ? shownTop + gap
          : read.extent.bottom > head
            ? head
            : within.top,
        clipped?.top ?? -Infinity,
      ),
      bottom: Math.min(
        read.extent.top < foot ? foot : (within.bottom ?? Infinity),
        clipped?.bottom ?? Infinity,
      ),
    };
    const lane = barLane(target, read.extent);
    const seatsAt = (size: number) => {
      const space = { size, gap, inset, bounds, lane };
      const seats = candidatesBy(parts, home, inline, Boolean(words), room, {
        ...space,
        floor,
      });
      if (!read.block) return seats;
      const aside: Box[] = [];
      const margin = besideBlock(read.block, (node, box) =>
        roomBy(node, { top: box.top - around, bottom: box.bottom + around }),
      );
      const sides = sidesOf({ size, height, gap, bounds, lane, beside: margin.beside });
      const start = parts[0]!.top;
      const { left, right } = read.block.box;
      const bottom = Math.min(read.block.box.bottom, partsBottom + reach);
      for (let top = start; top === start || top + height <= bottom; top += around) {
        const level = { left, right, top, bottom: top + height };
        for (const seat of [sides.right(level), sides.left(level)])
          if (seat && near(seat) && !margin.cover.some((box) => overlaps(box, seat)))
            aside.push(seat);
      }
      if (!block) {
        // Below the change, over the next line: words nobody is deciding on. A change that
        // wraps and ends short of this corner leaves the corner to what follows it on its
        // last line, which the pin would read as deciding.
        const top = Math.max(...parts.map((part) => part.bottom)) + gap;
        const under = { ...seats.home, top, bottom: top + height };
        const ends = end !== undefined && end.right > under.left;
        return { ...seats, after: [...seats.after, ends ? under : null], aside };
      }
      const extra = candidatesBy(block.parts, block.home, false, false, room, space);
      // Past either end of the words' own line in the block, as near as the next words on
      // that line, such as the next cell's, leave room for.
      const endsOf = (part: Box) => {
        const level = room.words.filter(
          (box) =>
            Math.min(box.bottom, part.bottom) - Math.max(box.top, part.top) >
            (part.bottom - part.top) / 2,
        );
        const inBlock = (box: Box) => box.left >= left && box.right <= right;
        const line = union([part, ...level.filter(inBlock)])!;
        const after = Math.min(
          ...level.map((box) => box.left).filter((x) => x >= line.right),
        );
        const before = Math.max(
          ...level.map((box) => box.right).filter((x) => x <= line.left),
        );
        const off = (space: number) => clamp(space - size, 0, gap);
        const start = line.right + off(after - line.right);
        const end = line.left - off(line.left - before);
        const seat = { top: part.top, bottom: part.top + height };
        return [
          { ...seat, left: start, right: start + size },
          { ...seat, left: end - size, right: end },
        ];
      };
      return {
        ...seats,
        aside,
        ends: endsOf(parts.at(-1)!),
        after: [
          ...seats.after,
          ...[...extra.before, extra.home, ...extra.after].filter(
            (seat) => seat && near(seat),
          ),
        ],
      };
    };
    entry.pin = {
      held: entry.holding ?? null,
      came: entry.came,
      seats: preformatted ? { before: [], home, after: [], along: [] } : seatsAt(wide),
      level: Boolean(preformatted),
      floor,
      cover,
      words: room.words,
      controls,
      folds: dimensions && {
        seats: seatsAt(across(1, dimensions.style)),
        open: across(dimensions.fold.controls(), dimensions.style),
      },
      folded: folds.stands(row),
      bounds,
      ...(marginTop ? { inset: marginTop } : {}),
    };
  }
  return deciding;
}

// Seats `entry` among the footprints `occupied` holds, those of the rows seated before
// it, and answers the footprint it takes. A rail row is pushed down past them. One that
// gives way to a question's answers, as a comment's marker or a decided change's Undo does
// (`inSeatingOrder`), first stands beside them (`answers`), level with its own place, where
// the rail has the width: down one column with them, the markers of a page full of
// changes would all stand below the last one. A pin takes the first seat that suits it
// (`entry.pin`), which becomes its rect.
export function placePinEntry(
  entry: PinSeatingEntry,
  {
    occupied,
    answers,
    shell,
    folds,
    deciding,
  }: {
    occupied: Footprints;
    answers: Footprints;
    shell: number;
    folds: Folds;
    deciding: (entry: PinSeatingEntry) => readonly Box[];
  },
) {
  const { pin } = entry;
  if (!pin) {
    // A widened rail steps back from the shell before collision solving, so the
    // occupied rectangle is exactly the one the stylesheet will paint.
    entry.step = Math.min(0, shell - entry.rect.right);
    const rect = shifted(entry.rect, entry.step, 0);
    const clear = ({ top, bottom, ...across }: Box) => ({
      ...across,
      top: top - GAP,
      bottom: bottom + GAP,
    });
    const settled = entry.answers === "settled";
    const pushed = (entry.held && entry.pushed) || { x: 0, y: 0 };
    // A marker the user holds is seated before the pair it stands beside, so it stays
    // there; Undo is seated after it, and finds its place again.
    const across = settled ? 0 : Math.max(0, pushed.x);
    const pair = entry.answers === "waiting" ? undefined : answers.hit(clear(rect));
    const givesWay = settled || across > 0 || pair;
    const beside =
      givesWay &&
      slid(
        shifted(rect, across, pushed.y),
        (seat) => occupied.hit(clear(seat)),
        GAP,
        "right",
        shell,
      );
    if (beside && beside.right <= shell) {
      entry.step = beside.left - entry.rect.left;
      entry.push = beside.top - entry.rect.top;
      return beside;
    }
    // With no room level with it, it goes down whichever column takes it least far: its
    // own, or the one beside the pair.
    const down = (seat: Box) =>
      shifted(
        seat,
        0,
        packRow({ ...entry, rect: seat, pushed: pushed.y }, GAP, occupied),
      );
    const own = down(rect);
    const next = pair && shifted(rect, pair.right + GAP - rect.left, 0);
    const other = next && next.right <= shell ? down(next) : own;
    const seat = other.top < own.top ? other : own;
    entry.step = seat.left - entry.rect.left;
    entry.push = seat.top - entry.rect.top;
    return seat;
  }
  const { rect, folded: on } = placeRow(pin, {
    gap: GAP,
    occupied,
    deciding: () => deciding(entry),
  });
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
  if (entry.fold) folds.stand(entry.read.row, on);
  return rect;
}
