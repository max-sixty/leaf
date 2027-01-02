/* This module owns the shared readings of visible boxes and clipping, how much of the
 * window the page shows, where sticky boxes stand and how far a scroll carries what
 * they hold (`carried`), and the one conversion from viewport boxes to
 * document-positioned chrome. */
import { isWithin } from "../lib/composed-tree.js";
import {
  excludedByInert,
  renderedParent,
  skipped,
  closedIn,
} from "../shared/shadow-tree.js";
import { inChrome, uiInside } from "../base/ui-marks.js";
import { nativeModalAdmits, watchLayerChanges } from "./layer-stack.js";
import { isNativeLayer, nativeLayerHolding } from "../shared/shadow-tree.js";
import { hasArea, overlapsAcross, union } from "../lib/rect.js";
import {
  BOX_EDGES,
  clippingAxes,
  contains,
  holds,
  intersect,
  overlaps,
} from "../shared/rect.js";
import { cancelRender, nextRender } from "../lib/frame-pass.js";
import { watchScrolls } from "./arrivals.js";
import { unpaintedHeaders } from "./root-headers.js";
import { reachable } from "./scrolling.js";
import { upFrom } from "../lib/composed-tree.js";
import { holdingElement, isHTML, isElement, isSVG } from "../shared/shadow-tree.js";
import {
  contentsRects,
  draws,
  eachShownPart,
  elementBox,
} from "../shared/shown-box.js";
import {
  carriedBox,
  elementAxes,
  elementMatrix,
  inFrameViewport,
  innerBox,
  scrollAxes,
} from "./element-axes.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { setAttrIfChanged } from "../lib/dom-diff.js";
import {
  overflowStyle,
  scrollRange,
  userScrollsDown,
  windowHeight,
} from "../shared/scroll-range.js";
import type { Box } from "../base/box.js";

type ClipEntry = {
  matrix: DOMMatrixReadOnly;
  band: Box | null;
  axes: { x: boolean; y: boolean };
  placer: Element | null | undefined;
  scrolls: boolean;
};
export type ClipCache = Map<Element, ClipEntry>;
type ClipCut = {
  box: Element;
  axes: { x: boolean; y: boolean };
  scrolls: boolean;
  covered: boolean;
  footed: boolean;
  band: Box | null;
};
export type Holders = Record<keyof Box, Element | null>;

// The geometry owner uses the active document's visual viewport, including pinch
// zoom and the on-screen keyboard. Refuse a missing capability at this boundary.
const nativeViewport = window.visualViewport;
if (!nativeViewport) throw new Error("Leaf requires an active visual viewport");
export const visualViewport = nativeViewport;

// The height above an on-screen keyboard, infinite with none up, which Safari can give too
// large, and whether the keyboard is on its way out (dom/on-screen-keyboard.ts).
const keyboard = { above: Infinity, going: false };
export const setAboveKeyboard = (height: number, going: boolean) => {
  keyboard.above = height;
  keyboard.going = going;
};
// Of a window `height` tall, what the keyboard leaves: all of it once the keyboard is
// going, since what is placed then stands there without it.
const aboveKeyboard = (height: number, above = keyboard.above) =>
  keyboard.going ? layoutWindow().bottom : Math.min(height, above);

/* Shared readings of the boxes the page actually shows.

   `shownBox` returns an element's own box, or for one with no box of its own the
   union of the parts it shows as (`eachShownPart`, shared/shown-box.js). `shownParts`
   returns the visible elements on which an outline can be drawn, and `shownExtent` the
   box they cover together.
   `shownRect` clips an element's `shownBox` through scrolling ancestors' visible bands
   (less the sticky headers stuck over their tops) and the viewport, following native
   positioned containing blocks past intermediate overflow clips. It is what a box may
   be drawn over, which chrome can be: the floating panel is drawn above the page, not
   cut out of it. `seenRect` takes from that the boxes the chrome covers
   (`declareCover`), and it is the one reading of whether the user can see something, a
   Range's words included.
   `clippedRect` applies that same clipping walk to a box measured some other way for an
   element, and `clippedContents` to a box measured from a Range, starting at the element
   that holds the Range and counting that element's own clip. Use:

   - `shownBox` for travel, bounds, and reading-position landmarks;
   - `shownParts` for question rings and element-anchor outlines;
   - `shownExtent` for what stands beside a target's parts: a margin row, the
     response field's room;
   - `shownRect` for visible placement of floating chrome and key badges, and
     `shownRectHeld` for the box each of its edges belongs to;
   - `seenRect` for whether, and how much of, something is in front of the user;
   - `growthIsSeen` and `growthAfterIsSeen` for whether a change of size would move what
     the user sees (`motionBand`), which scroll anchoring makes a different question;
   - `whenChanges` to hear when one of those readings starts or stops holding, and
     `whenNone` when it stops holding for all of something;
   - `clippedRect` for an element's box the caller has adjusted;
   - `nearWindow` and `nearObserver` for whether a box standing against something
     belongs in layout yet;
   - `paintClips` for what cuts paint standing over an element, each cut in the plane
     of the box it belongs to;
   - `clippedContents` when the subject has no element box of its own;
   - `placeBox` and `clippedPlace` for a destination that is an element or a Range;
   - `presented` and `frameView` for whether the page puts a box before the user at all
     and what this page shows of a sample it holds, and `watchRoom` for when any of
     those readings may have changed.

   `skipped` (shared/shadow-tree.js) is asked first by a reading that can leave out a box the
   browser is not drawing, since reading one in skipped content forces that content's
   style and layout.

   Do not read `getBoundingClientRect()` directly when the target may generate no box.
   A `display: contents` element reports an origin-like zero rectangle that does not
   represent where its contents are. An area greater than zero is not enough for shown
   parts either: clipped note text and hoisted controls can have measurable boxes while
   remaining the wrong semantic target, which is why `shownParts` takes the bounded
   chrome question (`uiInside`). `unmarkableElements`, in the render probes, detects
   declared items with no visible part on which a mark can land. */
// Where the page's shell ends on the right — the far edge of the room the document has,
// which is what a margin element is placed against and what the response surface may not
// overhang. The chrome stands over the page and takes none of it.
export const shellRight = () => document.body.getBoundingClientRect().right;

// The layout viewport's box, less the scrollbars the root draws at its edges, where
// nothing the page shows stands: `innerWidth` and `innerHeight` count a classic
// scrollbar. Every reading of the whole window's box starts here, `doc`'s for a sample
// asking it of its containing page.
export const layoutWindow = (doc: Document = document) => ({
  left: 0,
  top: 0,
  right: doc.documentElement.clientWidth,
  bottom: doc.documentElement.clientHeight,
});
// What the user sees of the window, in the coordinates `getBoundingClientRect` answers in.
// Safari on a phone answers from the visible viewport's corner and other browsers from the
// layout viewport's, so that corner is read off where the two stand on the page. It never
// stands above the window: Safari before iOS 27.3 gives `pageTop` a frame late, so just
// after a scroll down it reads as if it did.
const visibleWindow = () => {
  const { pageLeft, pageTop, width, height } = visualViewport;
  // Pinched in, it shows as much less of the room over the keyboard as of the page's width.
  const above = (keyboard.above * width) / layoutWindow().right;
  return {
    offsetLeft: Math.round(pageLeft - scrollX),
    offsetTop: keyboard.going ? 0 : Math.max(0, Math.round(pageTop - scrollY)),
    width,
    height: aboveKeyboard(height, above),
  };
};
// The layout viewport, less an on-screen keyboard drawn over its foot.
const layoutRoom = () => {
  const { right: width, bottom } = layoutWindow();
  const height = aboveKeyboard(windowHeight());
  const offsetTop = height < bottom ? visibleWindow().offsetTop : 0;
  return { offsetLeft: 0, offsetTop, width, height };
};
// The chrome standing over the page: each surface fixed over it, such as the floating
// panel, declares the one box it covers (`declareCover`), read when asked: where it is
// drawn now (`box`), and where it comes to rest (`rest`), which differ while it moves. A
// surface covers what it stands over without clipping it, so no clip walk finds it.
// What the surface holds is its own to show, so a reading of a node inside it leaves its
// box out, and the top layer paints over every surface, so nothing covers a node
// standing in an open native layer, a menu or a modal.
const covers: Set<{ surface: Element; box: () => Box | null; rest: () => Box | null }> =
  new Set();
export function declareCover(
  surface: Element,
  box: () => Box | null,
  rest: () => Box | null = box,
) {
  const cover = { surface, box, rest };
  covers.add(cover);
  return () => void covers.delete(cover);
}
// The boxes the declared surfaces cover over `item`, or over any page box: where they
// are drawn now, or with `rest`, where they will stand once their motion ends.
export const coverBoxes = (
  item: Node | null = null,
  { rest = false }: { rest?: boolean } = {},
) =>
  isElement(item) && nativeLayerHolding(item)
    ? []
    : [...covers].flatMap((cover) => {
        if (item && isWithin(item, cover.surface)) return [];
        const at = rest ? cover.rest() : cover.box();
        return at && hasArea(at) ? [at] : [];
      });
// How much of the window the page shows: the visible viewport, less the boxes the chrome
// covers (`coverBoxes`), each bounding only the room it stands across, from the edge it
// stands nearer.
//
// The visible viewport is the part of the window the user sees: pinch zoom and a phone's
// software keyboard shrink it without resizing the layout viewport the page and its fixed
// chrome are laid out in. `within` narrows the room to a box the caller keeps to, such as
// a reading region's shown bounds, and `gap` holds what stands in the room that far
// inside each of its edges. `viewport: "layout"` reads the room in the layout viewport
// instead (`layoutRoom`). `across` names the columns a box asking for its room stands in, where they
// are narrower than the room: a cover beside them takes none of its height, as the
// floating panel under the page column leaves a thread card in the margin the window's
// whole height. `item` names the node the room is read for, so a surface's own box
// takes no room from what it holds (`coverBoxes`), as the floating panel's open view
// covers none of the thread it shows. A chrome owner that changes the box it covers
// says so (`announceRoom`), since no scroll or resize tells a reader. It says so once,
// as the change starts. `covers` are the boxes to count: by default as they are drawn, as
// a hit test at the reading line finds them (user-place.js, `readingAt`); a thread
// card's placement passes one reading of where they come to rest.
export function shownWindow({
  within = null,
  gap = 0,
  viewport = "visual",
  across = null,
  item = null,
  covers = coverBoxes(item),
}: {
  within?: Partial<Box> | null;
  gap?: number;
  viewport?: "visual" | "layout";
  across?: { left: number; right: number } | null;
  item?: Node | null;
  covers?: readonly Box[];
} = {}) {
  const { offsetLeft, offsetTop, width, height } =
    viewport === "visual" ? visibleWindow() : layoutRoom();
  const left = Math.max(offsetLeft, within?.left ?? -Infinity) + gap;
  const right = Math.min(offsetLeft + width, within?.right ?? Infinity) - gap;
  let top = Math.max(offsetTop, within?.top ?? -Infinity);
  let bottom = Math.min(offsetTop + height, within?.bottom ?? Infinity);
  for (const box of covers) {
    if (!overlapsAcross(box, across ?? { left, right })) continue;
    ({ top, bottom } = coverCut(box, top, bottom, { offsetTop, height }));
  }
  top += gap;
  bottom -= gap;
  return new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top));
}

// What a container lets the user see of what it holds, or null where it shows all of
// it. Overflow is one of three ways to draw nothing past an edge: paint containment and
// content-visibility both clip while overflow computes `visible`, and a box under either
// would be drawn at a rect the user never sees. The band itself is the padding box less
// whatever a scrollbar takes — clientLeft and clientWidth, where a border box says
// nothing about either, and a box drawn under a border is drawn nowhere as surely as one
// past the edge — read against the container's own bounding rect through its frame
// (element-axes.js, `innerBox`, on `matrix`, the container's map, where the caller
// holds it), so a turned container's band is the box its turned padding box covers.
// A box that clips both axes with `overflow: clip` paints what it holds past its
// padding box by its `overflow-clip-margin`, in its own pixels, and its band reaches as
// far; Chromium paints no margin where either axis clips another way. A margin measured
// from the content or border box, which no sheet here writes, reads as none, and so
// does WebKit's, which has no such property. Inside an SVG drawing a box clips only
// where it sets a viewport of its own (`drawnViewport`).
//
// `page check --render` imports this to ask which container cut a box away, so the
// band a handoff is refused against and the band the page paints to are one reading.
// Written twice they disagreed twice, each copy right about one of the two things above
// and wrong about the other.
//
// The element's own document answers, so a sample can ask it of the containing page's
// boxes in that page's viewport coordinates.
export function shownBand(el: Element, matrix?: DOMMatrixReadOnly): Box | null {
  const doc = el.ownerDocument;
  // The root element's border box travels with the document, while its scrollport stays
  // pinned to the viewport. Every other scroller's visible band can be derived from its
  // own box; the root is the platform-defined exception.
  if (el === doc.scrollingElement) return layoutWindow(doc);
  const s = overflowStyle(el);
  const axes = clippingAxes(s);
  if (!axes.x && !axes.y) return null;
  if (isSVG(el) && el.ownerSVGElement) return drawnViewport(el);
  const reach =
    s.overflowX === "clip" && s.overflowY === "clip"
      ? parseFloat(s.overflowClipMargin) || 0
      : 0;
  const inner = {
    left: el.clientLeft - reach,
    top: el.clientTop - reach,
    right: el.clientLeft + el.clientWidth + reach,
    bottom: el.clientTop + el.clientHeight + reach,
  };
  return innerBox(el, inner, matrix);
}
// The box a viewport nested in an SVG drawing, a nested <svg> or a <foreignObject>, clips
// what it holds to: the one its x, y, width and height set in the user space it stands
// in, its own transform included, carried to the window by SVG's own map
// (`getScreenCTM`). A foreignObject's map is that space's; a nested <svg>'s also fits
// its viewBox into the box, which `viewBoxFit` takes back out. Any other element of a
// drawing sets no viewport and clips nothing.
function drawnViewport(el: SVGElement) {
  const viewport = isSVG(el, "svg") || isSVG(el, "foreignObject") ? el : null;
  const screen = viewport?.getScreenCTM();
  if (!viewport || !screen) return null;
  const left = viewport.x.animVal.value;
  const top = viewport.y.animVal.value;
  const { a, b, c, d, e, f } = screen;
  const map = new window.DOMMatrix([a, b, c, d, e, f]);
  return carriedBox(
    isSVG(viewport, "svg") ? map.multiply(viewBoxFit(viewport).inverse()) : map,
    {
      left,
      top,
      right: left + viewport.width.animVal.value,
      bottom: top + viewport.height.animVal.value,
    },
  );
}
// The map a nested <svg> adds inside its box, from its own user units to the space it
// stands in: its viewBox fitted to its x, y, width and height as its preserveAspectRatio
// says, or the move to x and y where it sets no viewBox (SVG, "The equivalent transform
// of an SVG viewport").
function viewBoxFit(svg: SVGSVGElement) {
  const x = svg.x.animVal.value;
  const y = svg.y.animVal.value;
  const width = svg.width.animVal.value;
  const height = svg.height.animVal.value;
  const view = svg.viewBox.animVal;
  if (!view.width || !view.height) return new window.DOMMatrix().translate(x, y);
  const { align, meetOrSlice } = svg.preserveAspectRatio.animVal;
  const fits = align !== window.SVGPreserveAspectRatio.SVG_PRESERVEASPECTRATIO_NONE;
  const slices = meetOrSlice === window.SVGPreserveAspectRatio.SVG_MEETORSLICE_SLICE;
  let sx = width / view.width;
  let sy = height / view.height;
  if (fits) sx = sy = slices ? Math.max(sx, sy) : Math.min(sx, sy);
  // The aligned values run xMinYMin, xMidYMin, xMaxYMin, xMinYMid, … from 2: across
  // fastest, each a third of the free room further than the one before.
  const step = fits
    ? align - window.SVGPreserveAspectRatio.SVG_PRESERVEASPECTRATIO_XMINYMIN
    : 0;
  return new window.DOMMatrix()
    .translate(
      x - view.x * sx + ((width - view.width * sx) * (step % 3)) / 2,
      y - view.y * sy + ((height - view.height * sy) * Math.floor(step / 3)) / 2,
    )
    .scale(sx, sy);
}
// Which of the window's axes a box's clip cuts, from the axes it clips on itself
// (`clippingAxes`) and its map into the window. A clip on both axes cuts both. A clip on
// one cuts the window's axis that one's direction lies nearest, so a quarter turn swaps
// the axes and a slant keeps them, at the slant's few pixels' error.
function windowAxes(local: { x: boolean; y: boolean }, matrix: DOMMatrixReadOnly) {
  if (local.x === local.y) return local;
  const [across, down] = local.x ? [matrix.a, matrix.b] : [matrix.c, matrix.d];
  const nearAcross = Math.abs(across) >= Math.abs(down);
  return { x: nearAcross, y: !nearAcross };
}

// Whether the point lies over the character at `at` in a text node.
export function overCharacter(node: Node, at: number, x: number, y: number) {
  if (at >= (node.textContent?.length ?? 0)) return false;
  const character = document.createRange();
  character.setStart(node, at);
  character.setEnd(node, at + 1);
  return [...character.getClientRects()].some((rect) => holds(rect, x, y));
}

// The two bands of a scrollport, one reading each, beside the clip they start from.
//
// `visibleBand` is what the user can see through a scroller now: its shown band less the
// sticky headers stuck over its top and the sticky footers over its foot. A sticky
// header, such as a page `lf-tabs` strip or an `lf-diff` file header, has a stated
// height and paints over the scroller's contents without clipping them, so a band that
// ignored it would call what is under it shown. Which headers stand over a box is a fact
// of where the box stands, so the band is read for one box (`item`), and `headerInset`
// says how far the headers reach over it, as `footerInset` says for footers, such as a
// long thread's pinned reply row. The clip walk below applies the same reading at every
// ancestor, so `shownRect` and the readings built on it (read acknowledgement, the
// summaries a thread card keeps open, arrival checks, chrome placement) all answer "on
// screen" the same way; the place a re-render holds asks it of its one scroller
// directly.
//
// `landingBand` is where a landing may put something: the shown band less the
// `scroll-padding` the scroller declares, which is also what `scrollIntoView` honors,
// and less the chrome standing across what it lands (`landingBand`'s header). The root
// states its top apart (`landingInsets`), which its padding copies but for while a
// floating editor holds focus, when the browser's own caret reveal is given none.
// It clears what stands over the whole scroller (a page tab strip); a header
// over part of it, a diff's file header, is cleared by the `scroll-margin` of the rows
// it stands over, and one nothing declares, as an author's sticky heading, by what the
// browser draws there (`pastKept`). Scroll anchoring looks for the box it keeps still in the band the
// padding leaves: the spec's optimal viewing region, which Chrome reads from
// `scroll-padding` too (`motionBand`).
//
// A box scrolls, for these readings, when its computed overflow makes it a scroll
// container: `auto` and `scroll`, and `hidden` too, which a script or a landing can
// scroll though the user cannot, and which is the scroller a sticky box inside it sticks
// in. The runtime asks it of what a motion scrolls and which boxes scroll what they
// hold (`scrollsContent`), and of the boxes that hold sticky headers
// (`scrollContainer`). `userScrollport` (shared/scroll-range.js) is the same test without
// `hidden`: what the user, rather than a script, can scroll.
const scrollport = (overflow: string) => /^(auto|scroll|hidden)$/.test(overflow);
export const scrollsBy = ({
  overflowX,
  overflowY,
}: Pick<CSSStyleDeclaration, "overflowX" | "overflowY">) =>
  scrollport(overflowX) || scrollport(overflowY);
const scrolls = (el: Element) => scrollsBy(overflowStyle(el));
// A scroll container: the document's own scroller, or a box whose overflow scrolls.
export const scrollContainer = (box: Element) =>
  box === box.ownerDocument.scrollingElement || scrolls(box);
// Whether `box` scrolls what it holds: it clips into a scrollport, `hidden` included,
// which a script or focus can scroll, and holds more than that scrollport shows on that
// axis. An inline SVG drawing clips what it draws but scrolls none of it.
export function scrollsContent(box: Node | null) {
  if (!isElement(box) || isSVG(box)) return false;
  const style = overflowStyle(box);
  return (
    (scrollport(style.overflowX) && box.scrollWidth > box.clientWidth) ||
    (scrollport(style.overflowY) && box.scrollHeight > box.clientHeight)
  );
}
// How far below the top of `scroller`'s band the view of `el` starts, past the sticky
// headers stuck over it. Each header adds its stated height to `--lf-top` for what it
// stands over (base.css), so where the `--lf-top` computed at `el` exceeds the
// scroller's own, headers stand over `el`, and their foot is that value below the
// scroller's padding edge, where a sticky box is measured from. The root's own value is
// the head room, which is left to `shownWindow`, so with no header over `el` nothing is
// taken. A header that is not stuck stands above its content, so the reading holds
// whether it is stuck or not, except at the end of what the header stands over, where
// the header is pushed up with it and the reading still counts its height as covered. A
// header sticks in a box that scrolls, so a box that only clips (`overflow: clip`, paint
// containment) has none over it. A box that scrolls starts `--lf-top` again for what it
// holds, so the value is read past every box between `el` and `scroller` that scrolls,
// at the parent of the outermost: inside a sideways scroller the value counts from that
// scroller, and the headers over `scroller`'s band are those outside it. A header's
// holder puts the stacked value on a box that does not scroll (base.css, at `--lf-top`).
const slotHolder = (el: Element, scroller: Element) => {
  let at: Element | null = el;
  let box: Element | null = el;
  for (; box && box !== scroller; box = renderedParent(box))
    if (box.nodeType === 1 && scrolls(box)) at = renderedParent(box);
  return at;
};
// A sticky box in an element scroller sticks past that scroller's padding; a sticky box
// in the root scroller sticks from the viewport edge, unaffected by `html` padding (such
// as `html[data-lf-live]`'s safe-area `--lf-head-room`, base.css).
const scrollerPad = (scroller: Element, padding: "paddingTop" | "paddingBottom") =>
  scroller === scroller.ownerDocument.scrollingElement
    ? 0
    : Number.parseFloat(getComputedStyle(scroller)[padding]) || 0;
// The inset read at `at`, the box where the slot counts from `scroller`.
const insetAt = (
  at: Element | null,
  scroller: Element,
  slot: string,
  padding: "paddingTop" | "paddingBottom",
) => {
  const read = (box: Element) =>
    Number.parseFloat(getComputedStyle(box).getPropertyValue(slot)) || 0;
  const inset = at?.nodeType === 1 ? read(at) : 0;
  if (inset <= read(scroller)) return 0;
  return scrollerPad(scroller, padding) + inset;
};
const TOP: [string, "paddingTop"] = ["--lf-top", "paddingTop"];
// Where a header sticking at the top of `scroller` stands, below its border edge: past
// its padding (for an element scroller), at the slot it starts (`--lf-top`, base.css).
export function slotTop(scroller: Element) {
  const style = getComputedStyle(scroller);
  return (
    scrollerPad(scroller, "paddingTop") +
    (Number.parseFloat(style.getPropertyValue("--lf-top")) || 0)
  );
}
const FOOT: [string, "paddingBottom"] = ["--lf-bottom", "paddingBottom"];
const edgeInset = (
  el: Element,
  scroller: Element,
  edge: [string, "paddingTop" | "paddingBottom"],
) =>
  !scrollContainer(scroller) || el === scroller
    ? 0
    : insetAt(slotHolder(el, scroller), scroller, ...edge);
export const headerInset = (el: Element, scroller: Element) =>
  edgeInset(el, scroller, TOP);
// The same reading at the foot, for a box sticking there (`--lf-bottom`, base.css):
// how far above the bottom of `scroller`'s band the view of `el` ends.
export const footerInset = (el: Element, scroller: Element) =>
  edgeInset(el, scroller, FOOT);
export function visibleBand(scroller: Element, item: Element | null = null) {
  const band = shownBand(scroller);
  if (!band || !item) return band;
  const top = band.top + headerInset(item, scroller);
  const bottom = band.bottom - footerInset(item, scroller);
  return bottom > top ? { ...band, top, bottom } : null;
}
// The cuts the declared sticky headers and footers over `item` make, read by the clip
// walk paint reads its bands from (`paintClips`), so a box passing under them and the
// paint over `item` agree, a fixed or absolute box escaping the scrollers around it
// included: one for each box that scrolls `item` where a header stands over its top or
// a footer over its foot, the document's included, outermost first. Each is
// `{box, band}`, with `band` cut at the header's foot and the footer's top and open
// past the box's other edges, so it holds whatever size the box grows to, or null
// where they cover all of it. A header that is not stuck stands above what it heads,
// so the cut holds at every scroll. `clips` is the walk's cache, shared by a pass that
// reads many.
const OPEN = 100000;
export function headerCuts(item: Element, clips: ClipCache = new Map()) {
  return clipWalk(item, clips, false)
    .cuts.filter(({ covered, footed }) => covered || footed)
    .reverse()
    .map(({ box, band, covered, footed }) => ({
      box,
      band: band && {
        left: band.left - OPEN,
        right: band.right + OPEN,
        top: covered ? band.top : band.top - OPEN,
        bottom: footed ? band.bottom : band.bottom + OPEN,
      },
    }));
}
// The sticky box holding `node` while it is stuck, or the box fixed in the window
// holding it, else null. A box fixed in the window, as the contents spine is
// (toc.css), stands there wherever the page is scrolled, so it is always stuck; a
// fixed box anchored to the page's words, as the inline thread card is
// (annotations/annotation-overlay/floating.js), or held by a transformed box around it, moves with
// what holds it as the page scrolls, so it is not. A
// stuck box stands at the
// edge of the scroller it sticks in, or is pushed past it by its holder's end, rather
// than at its own place in its holder, whose edge has scrolled beyond it: a page tab
// strip over its panel's sixtieth paragraph, an open thread's title over the turns read
// below it, a reply row pinned at the foot of a long thread. It rides along with every
// scroll, so being in view says nothing about where in its holder the user is. Whatever
// a stuck box holds rides with it, a control in a scroller of its own included, such as
// a reply row's attachment shelf, so every sticky box around `node` is asked, up to
// `within` where it is given: a reader asking where in one scroller the user is asks only
// of the boxes that scroller carries, and a sticky box around the scroller, such as a
// side list that sticks beside the page and scrolls what it holds, rides with none
// of that scroller's scrolls.
//
// A box standing on its foot line in its own place counts as stuck too: a reply row at
// the very end of its thread. Anything growing before it, a turn arriving or its own
// draft, pushes it past that line, where it sticks, so it holds still as a stuck box
// does, and a reader asking whether news moves it, or whether aiming a scroll at it
// moves anything, gets the same answer either side of that line. Where else a box
// stands in its own place is read from its holder's border box, which the box's own
// place lies within, so a box exactly on its top line in its own place may read stuck
// by its holder's padding: that boundary is one scroll offset wide.
//
// Which band a sticky box covers is a different question, answered from its stated
// height whether it is stuck or not (`headerInset`, `footerInset`), and for a landing
// from what the browser draws (`pastKept`).
export function stuckBox(node: Element, within: Element | null = null) {
  let el: Element | null = node;
  for (; el?.nodeType === 1 && el !== within; el = renderedParent(el)) {
    const style = getComputedStyle(el);
    if (style.position === "sticky" ? sticks(el) : inWindow(el, style)) return el;
  }
  return null;
}
// A fixed box stands in the window where nothing around it holds it instead, which
// leaves it no offset parent: a transformed, filtered or contained ancestor holds it as
// its containing block, and the box then rides every scroll that moves that ancestor,
// as an absolute one does. Such an ancestor is its offset parent in Chromium and
// Firefox alike. A null offset parent says only that much: CSSOM View's offsetParent
// (https://drafts.csswg.org/cssom-view/#dom-htmlelement-offsetparent) also returns
// null for an element that generates no box, for `body` and for the root, so a fixed
// `display: contents` ancestor, which places nothing, reads as fixed in the window and
// ends a landing's walk short of the scroller that would show what it holds, and a
// fixed `body` under a transformed root reads as fixed though the root's scroll moves
// it. Neither is handled; main stopped at every fixed box, which these share.
//
// A comment box or thread card counts as fixed where Leaf stands it in the document
// (annotation-overlay/floating.js, `data-lf-plane`). It stands there only so that the page's
// scroll carries it in step, and its placement still decides where it goes.
export const fixedInWindow = (
  el: Element,
  style: CSSStyleDeclaration = getComputedStyle(el),
) =>
  style.position === "fixed"
    ? !isHTML(el) || el.offsetParent === null
    : el.hasAttribute("data-lf-plane");
// The box that places a box positioned out of flow, past every box between them, which
// neither moves nor clips it: its containing block, its offset parent as above, or null
// for a box fixed in the window, which rides no box. Undefined for a box in flow, which
// its rendered parent places.
export const placedBy = (
  el: Element,
  style: CSSStyleDeclaration = getComputedStyle(el),
): Element | null | undefined =>
  isHTML(el) && (style.position === "fixed" || style.position === "absolute")
    ? el.offsetParent
    : undefined;
// A box stuck in the window: fixed there, and placed by no anchor.
export const inWindow = (
  el: Element,
  style: CSSStyleDeclaration = getComputedStyle(el),
) => isHTML(el) && fixedInWindow(el, style) && !style.positionAnchor?.startsWith("--");
// The block holding `node`, which a sticky box moves within and a run of words wraps in:
// the first box around it that holds blocks, past `display: contents` and inline wrappers,
// or `stop` where the climb reaches it first.
export function blockHolding(node: Element, stop: Element | null = null) {
  let parent = renderedParent(node);
  while (
    parent &&
    parent !== stop &&
    /^(contents|inline)$/.test(getComputedStyle(parent).display)
  )
    parent = renderedParent(parent);
  return parent;
}
// Where `sticky` sticks: the scroller around it, that scroller's shown band and padding,
// and the lines its top and its foot stick at, each NaN on a side it doesn't stick to.
// A sticky box that clips what it holds, as a tab strip does, still sticks in that
// scroller.
function stickLines(sticky: Element, style: CSSStyleDeclaration) {
  let scroller = renderedParent(sticky);
  while (scroller?.nodeType === 1 && !scrollContainer(scroller))
    scroller = renderedParent(scroller);
  if (scroller?.nodeType !== 1) return null;
  const band = shownBand(scroller);
  if (!band) return null;
  const padTop = scrollerPad(scroller, "paddingTop");
  const padBottom = scrollerPad(scroller, "paddingBottom");
  return {
    scroller,
    band,
    padTop,
    padBottom,
    top: band.top + padTop + Number.parseFloat(style.top),
    foot: band.bottom - padBottom - Number.parseFloat(style.bottom),
  };
}
// Every element at a point of the viewport, topmost first, those of a shadow tree ahead of
// its host.
export const elementsAt = (
  x: number,
  y: number,
  root: Document | ShadowRoot = document,
): Element[] =>
  root
    .elementsFromPoint(x, y)
    .filter((hit) => hit.getRootNode() === root)
    .flatMap((hit) =>
      hit.shadowRoot ? [...elementsAt(x, y, hit.shadowRoot), hit] : [hit],
    );
// Where the words of `where` start, for a hit test of what covers them: beside a box
// floated into it, and under a heading narrower than it is. Its middle where it holds none.
function wordsX(where: Element | Range) {
  const box = placeBox(where);
  let line = where instanceof Range ? where.getClientRects()[0] : undefined;
  if (!(where instanceof Range)) {
    const texts = document.createTreeWalker(where, NodeFilter.SHOW_TEXT);
    while (!line && texts.nextNode())
      if (texts.currentNode.nodeValue?.trim())
        line = contentsRects(texts.currentNode)[0];
  }
  const middle = (box.left + box.right) / 2;
  return line ? Math.max(line.left, box.left, 0) + Math.min(4, line.width / 2) : middle;
}
// Where the room for `where` starts (`edge` "top") or ends ("bottom") in the window: at
// `at`, or past the boxes kept in sight over it there, by a landing's room. Such a box
// sticks in `box`, or is fixed in the window where `box` is the page's scroller; with
// null, in any box. An author who keeps one there with CSS tells Leaf nothing about it, and
// its script can hide or move it, so the browser says what it draws where the words of
// `where` would stand. A reading taken before `where` is there finds the boxes that stand
// there now, so a landing that moved reads again.
//
// A sticky box counts out to where it ends once it sticks, which stays put however far
// `where` still has to go. One standing further in than its own height isn't kept at the
// edge, so asking 4px in, then 8, 16 and on as far as `size` finds every one that is. One
// that takes more of the room it is kept in than it leaves, as a list standing down the
// side does, is passed over: words past it would stand at the far edge. Leaf's own boxes
// declare what they cover (`headerInset`), so its chrome asks nothing here.
export function pastKept(
  where: Element | Range,
  box: Element | null,
  edge: "top" | "bottom",
  at: number,
  size: number = placeBox(where).height,
) {
  const holder = placeHolder(where);
  if (!holder || inChrome(holder)) return at;
  const page = holder.ownerDocument.scrollingElement;
  const inward = edge === "top" ? 1 : -1;
  const { bottom: foot } = layoutWindow();
  // How far inward from the edge a box kept there reaches, or null where `el` is none.
  const reach = (el: Element, from: number) => {
    const style = getComputedStyle(el);
    const fixed = inWindow(el, style) && (!box || box === page);
    const lines = !fixed && style.position === "sticky" ? stickLines(el, style) : null;
    if (inChrome(el) || (!fixed && (!lines || (box && lines.scroller !== box))))
      return null;
    const { top, bottom, height } = el.getBoundingClientRect();
    const room = lines ? lines.band.bottom - lines.band.top : foot;
    const near = edge === "top" ? (lines?.top ?? top) : (lines?.foot ?? bottom);
    const far = near + inward * height;
    const standsOff = (near - from) * inward > height;
    const fills = 2 * height > room;
    return standsOff || fills || Number.isNaN(near) || far <= 0 || far >= foot
      ? null
      : far;
  };
  const x = wordsX(where);
  const own = (el: Element) =>
    isWithin(holder, el) ||
    (where instanceof Range ? where.intersectsNode(el) : isWithin(el, where));
  let past = at;
  for (let depth = 4; depth === 4 || depth < Math.min(size, foot); depth *= 2)
    for (const el of elementsAt(x, past + inward * depth)) {
      if (own(el)) break;
      const far = reach(el, past);
      if (far === null || (far - past) * inward <= 0) continue;
      past = far;
      depth = 2;
      break;
    }
  if (past === at) return at;
  return past + inward * landingClearance(holder);
}
// The room a landing keeps between what it lands and whatever stands over it there
// (`--lf-landing-room`, tokens.css), the same under the window's edge, a pane's, a header
// a widget declares and one a page keeps in sight without declaring it.
export const landingClearance = (at: Element) =>
  Number.parseFloat(getComputedStyle(at).getPropertyValue("--lf-landing-room")) || 0;
// Whether `sticky` stands where sticking holds it, in the scroller around it.
export function sticks(
  sticky: Element,
  style: CSSStyleDeclaration = getComputedStyle(sticky),
) {
  const lines = stickLines(sticky, style);
  if (!lines) return false;
  const { scroller, band, padTop, padBottom, top: topLine, foot: footLine } = lines;
  const box = sticky.getBoundingClientRect();
  // Where that holder is the scroller itself, its scrolled content rather than its frame.
  const parent = blockHolding(sticky, scroller);
  const content = band.top - scroller.scrollTop;
  const holder =
    parent === scroller
      ? { top: content + padTop, bottom: content + scroller.scrollHeight - padBottom }
      : parent && shownBox(parent);
  if (!holder) return false;
  if (box.top <= topLine + 1 && holder.top < box.top - 1) return true;
  if (Math.abs(box.bottom - footLine) <= 1) return true;
  return box.bottom > footLine && holder.bottom > box.bottom + 1;
}
// A scroller's landing band: its shown band less the room its landings keep at each
// edge (`landingInsets`). The chrome at the window's foot takes no room from the page,
// so a scroller inside the page can reach under it. Where a cover stands across the
// columns a landing's destination stands in (`across`), the band ends above it
// (`footCover`) plus however far a scroll of the page that far carries the scroller up
// before it first stops (`carried`), and the root's band brings the destination the
// rest of the way clear. `covered` is how far the chrome or an on-screen keyboard over
// the scroller's foot raised the band's.
export const landingBand = (
  scroller: Element,
  across: { left: number; right: number } | null = null,
) => {
  const { insets, covered } = coveredInsets(scroller);
  const uncovered = insetBand(scroller, insets);
  if (!uncovered) return null;
  const band = { ...uncovered, covered };
  const root = document.documentElement;
  if (!across || scroller === root) return band;
  const reach = footCover(
    getComputedStyle(root),
    coverBoxes(scroller, { rest: true }),
    across,
  );
  if (reach === null) return band;
  const foot = layoutWindow().bottom - reach;
  if (band.bottom > foot)
    band.bottom = Math.max(
      band.top,
      foot + carried(scroller, root, band.bottom - foot),
    );
  band.covered = uncovered.bottom - band.bottom;
  return band;
};
// How far up from the window's foot a landing stops: the reach of an on-screen keyboard
// over it and of the covers standing at it (`coverBoxes`), read where they come to rest,
// with the room the root keeps above them, or above the foot itself where none stands
// there (`--lf-landing-foot`, base.css), or null where nothing states that room, as on an
// export. `across` narrows them to the covers in a destination's columns.
//
// Reading the covers keeps a landing above a view the panel holds open, as when a
// thread opened in the panel lands its passage, `q` walks with Questions open, or a press
// on words the view opens over brings them clear. A fixed room above the window's foot
// needs none of this code. Sized to the panel's row, it left each of those landings
// under the open view; sized at half the window, it still left some under a tall view,
// and it moved tall boxes the user already saw whole. The maintainer chose to read the
// covers, though it may be more than landings need. Once it needs more code than this,
// replace it with a fixed room and let those landings stand under an open view.
function footCover(
  rootStyle: CSSStyleDeclaration,
  boxes: Box[],
  across: { left: number; right: number } | null = null,
) {
  const clear = Number.parseFloat(rootStyle.getPropertyValue("--lf-landing-foot"));
  if (Number.isNaN(clear)) return null;
  const { offsetTop, height } = layoutRoom();
  let top = offsetTop + height;
  for (const box of boxes)
    if (
      box.top + box.bottom > 2 * offsetTop + height &&
      (!across || overlapsAcross(box, across))
    )
      top = Math.min(top, box.top);
  return layoutWindow().bottom - top + clear;
}
// How far a scroll of `box` by `by`, in its scroll offset and down positive, carries
// `node` before `node` first stops riding it, in the same measure: the whole scroll for
// what the box scrolls as content, as far as the box can scroll that way (scrolling.js,
// `reachable`), and none where a box fixed in the window holds `node`. A sticky box
// holding `node` that sticks in `box` rides the scroll until it reaches a line it
// sticks at, and `node` rides the least any of them does. So a side list standing a
// pixel short of its top line rides a scroll of the page down for that pixel alone,
// and a box its holder's end has pushed past its line rides back to the line, and the
// other way with the holder. Lines are read in the box's own scroll units, through its
// transforms (element-axes.js, `scrollAxes`), since a sticky box's insets are.
//
// The first stop is what a move needs: scrolling a region further than it carries the
// destination scrolls the text beside it and leaves the destination where it was
// (readings/landing-scroll.js, `readingBandMoves`), and a stop is read exactly from where the
// box is drawn, in Chromium and Firefox alike. Where a scroll goes on past it, a box's
// own place coming back to its line or its holder's end reaching it carries the box on,
// which only a view timeline would let a reading compute and Firefox
// can't read one. A box on its line reads as stuck there, as `stuckBox` reads it,
// though it may stand there in its own place and leave the line when the scroll goes
// the other way.
export function carried(node: Element | Range, box: Element, by: number) {
  if (isElement(node) && node === box) return 0;
  let el: Element | null = placeHolder(node);
  if (!el) return 0;
  let ride = reachable(box, by);
  const way = Math.sign(ride);
  const scale = scrollAxes(box).y.y;
  for (; ride && scale && el && el !== box; el = renderedParent(el)) {
    const style = getComputedStyle(el);
    if (inWindow(el, style)) return 0;
    if (style.position !== "sticky") continue;
    const lines = stickLines(el, style);
    if (lines?.scroller !== box) continue;
    const { band, padTop, padBottom } = lines;
    const { top, bottom } = el.getBoundingClientRect();
    // How far the box's local top and foot stand from the band's, which a flipped
    // scroller draws at the other edge of the window.
    const [start, end] =
      scale > 0
        ? [top - band.top, band.bottom - bottom]
        : [band.bottom - bottom, top - band.top];
    // How far the box stands inside each line, and so how far the scroll carries it
    // toward that line before it reaches it: up to a unit below zero where the box is
    // on the line, further below where the scroll carries it away from the line, and
    // NaN on a side it doesn't stick to.
    const size = Math.abs(scale);
    const below = start / size - padTop - Number.parseFloat(style.top);
    const above = end / size - padBottom - Number.parseFloat(style.bottom);
    for (const short of [way * below, -way * above])
      if (short >= -1) ride = way * Math.min(way * ride, Math.max(0, short));
  }
  return ride;
}
function insetBand(scroller: Element, inset: ReturnType<typeof scrollPadding>) {
  const band = shownBand(scroller);
  if (!band) return null;
  return {
    left: band.left + inset.left,
    top: band.top + inset.top,
    right: band.right - inset.right,
    bottom: band.bottom - inset.bottom,
  };
}
// How far each edge of `landingBand` stands in from the scroller's shown band: the
// band the scroller states, else the `scroll-padding` it declares, with a landing's room
// below it (`landingClearance`) where its `scroll-padding-top` leaves less. The root
// states its band in `--lf-landing-top` (base.css), which a floating editor's override
// hides from the browser alone, so a page's own larger `scroll-padding-top` holds there
// and a smaller one still clears Leaf's head room and root headers. The root's foot takes the larger of the page's own
// `scroll-padding-bottom` and the reach of the chrome there (`footCover`), which never
// reaches the browser: as the root's padding, a band across the whole window would have
// the browser's own reveals scroll the page under a box stuck beside the panel.
export const landingInsets = (scroller: Element) => coveredInsets(scroller).insets;
function coveredInsets(scroller: Element) {
  const style = getComputedStyle(scroller);
  const padding = scrollPadding(style);
  const top = Number.parseFloat(style.getPropertyValue("--lf-landing-top"));
  const declared = Number.isNaN(top) ? padding.top : top;
  const root = scroller === document.documentElement;
  const cover = (root && footCover(style, coverBoxes(null, { rest: true }))) || 0;
  const insets = {
    ...padding,
    top:
      Math.max(padding.top, declared + landingClearance(scroller)) +
      (root ? unpaintedHeaders() : 0),
    bottom: Math.max(padding.bottom, cover),
  };
  return { insets, covered: insets.bottom - padding.bottom };
}
function scrollPadding(style: CSSStyleDeclaration) {
  const inset = (side: "Top" | "Right" | "Bottom" | "Left") =>
    Number.parseFloat(style[`scrollPadding${side}`]) || 0;
  return {
    top: inset("Top"),
    right: inset("Right"),
    bottom: inset("Bottom"),
    left: inset("Left"),
  };
}
// The box an element shows as (`elementBox`, shared/shown-box.js), and for the document's
// scroller the band of the window it shows.
export function shownBox(el: Element): DOMRect {
  if (el === document.scrollingElement) {
    const { left, top, right, bottom } = layoutWindow(el.ownerDocument);
    return new DOMRect(left, top, right - left, bottom - top);
  }
  return elementBox(el);
}
// The same reading in elements rather than pixels, for the marks the runtime paints on
// the page's own elements: an outline needs a box to hang on, so a mark aimed at a
// boxless element goes to the boxes its contents make. Read from the platform rather
// than from the registry, because generating no box is not a fact about which widget
// this is — any wrapper in any layer can do it, and CSS has no selector that says so.
//
// Area, where shownBox asks only for a box, because the two want different things of
// one: bounds are bounds whichever dimension is flat, while a ring is only worth hanging
// where it can be seen. A level or upright line is seen by its stroke, so it is a part
// though its box has no area.
//
// The runtime's own chrome leaves by name rather than on that test. Area only seems to
// do the job, by luck: a suggestion hangs its controls off
// a span with no width, so the apparatus falls out on its own. The line saying how many
// comments a block holds is clipped to a pixel and has one — so a decision that has been
// commented on would wear its ring on the runtime's word about the page rather than on the
// page, and the pixel it hangs from moves the first time a comment lands. That question is
// already asked, declared labels and all, and it is the one the anchor pass puts
// to a text node — so what a mark hangs on and what a quote may name cannot come apart.
// Bounded at the element, for the reason given where the question is stated: a widget an
// agent sent stands inside the panel, and asked about the page instead it would have no
// child of its own left to fall back to.
//
// The parts are the elements among the parts `el` shows as (`eachShownPart`,
// shared/shown-box.js), so a shut tab's panel beneath `el` adds none of the words it holds.
// Each child is asked whether it is chrome bounded at the element holding it, which for
// a node slotted into a widget is its own parent rather than the slot it draws in.
export function shownParts(el: Element): Element[] {
  const parts: Element[] = [];
  eachShownPart(
    el,
    (part) => {
      if (isElement(part)) parts.push(part);
    },
    (child) => uiInside(child, upFrom(child)),
  );
  return parts;
}
// The elements the marks Leaf draws round `el` stand on: each part `el` shows through
// (`shownParts`), or the frame that part is drawn in (`drawnFrame`). Where `el` stands
// and how much of it shows stay the shown parts' to say, words outside a frame included.
export const markedParts = (el: Element): Element[] =>
  shownParts(el).map((part) => drawnFrame(part) ?? part);
// The frame a drawing's part is drawn in, or null: the first shape among the part's
// children, where that shape shows, encloses an area, and its box holds the whole part.
// A mark on the part runs along the frame's contour alone, so the shapes inside keep
// their look, and a part drawn inside can wear a mark of its own. A part without a
// frame, such as an arrow with its label, wears the mark on every shape it draws
// (element-marks.css). A line encloses nothing, though a diagonal one's box may hold
// the whole part. Both boxes are the shapes' geometry in the part's own units, strokes
// left out: Firefox's client box of a shape takes in its stroke, a path's widened by its
// miter limit, so a divider ending on the frame's edge would read as reaching past it.
function drawnFrame(part: Element): Element | null {
  if (
    !isSVG(part) ||
    !part.ownerSVGElement ||
    !(part instanceof SVGGraphicsElement) ||
    part instanceof SVGGeometryElement
  )
    return null;
  let frame = part.firstElementChild;
  while (frame && !(frame instanceof SVGGeometryElement))
    frame = frame.nextElementSibling;
  if (
    !frame ||
    frame.matches("line, polyline") ||
    !frame.checkVisibility({ visibilityProperty: true, opacityProperty: true })
  )
    return null;
  const own = frame.getCTM();
  const at = part.getCTM();
  if (!own || !at) return null;
  // The engines answer in the legacy SVGMatrix and SVGRect, which have no
  // `transformPoint` and no edges.
  const { a, b, c, d, e, f } = at.inverse().multiply(own);
  const box = carriedBox(
    new window.DOMMatrix([a, b, c, d, e, f]),
    window.DOMRect.fromRect(frame.getBBox()),
  );
  const whole = window.DOMRect.fromRect(part.getBBox());
  return contains(box, whole) ? frame : null;
}
// The box an element's shown parts cover together: a mark hung on the element stands at
// its corner, so a comment on one shape of a drawing stands on that shape rather than at
// the drawing's edge. An element with no shown part has none. A level or upright line's
// box has no height or no width, and is a pixel there, since a clip leaves nothing of a
// box without area (`clippedRect`).
export const shownExtent = (el: Element) => extentOf(shownParts(el));
// Where an element stands though it draws nothing, as a suggestion does once a decision
// takes its words away. One that generates no box stands nowhere.
export const emptyExtent = (el: Element) =>
  extentOf(el.getClientRects().length ? [el] : []);
const extentOf = (parts: readonly Element[]) =>
  union(
    parts.map((part) => {
      const { x, y, width, height } = part.getBoundingClientRect();
      return new DOMRect(x, y, Math.max(width, 1), Math.max(height, 1));
    }),
  );
// How far what Leaf draws round `box` reaches past its left and right edges to take in
// a list marker beside it, in CSS pixels. The browser draws an outside marker beyond
// its item's border box, in the column the list keeps for it, and gives the marker no
// box of its own, so a mark that followed the box alone would run between the marker
// and the words. So a box that draws an outside marker (`display: list-item`, with a
// marker, outside), or a block that opens one, standing at its content's first line and
// start edge as a loose list's paragraph does, reaches by the list inset
// (`--lf-list-inset`) on the item's start side. Every other box reaches 0, such as an
// item's second paragraph, which no marker stands beside, or a link that opens an item,
// which keeps to its own edge. What a target draws (`inkedBox`), where its marks stand
// (`markedBox`) and the marks a box draws round itself (element-marks.css,
// `[data-lf-beside-marker]`) all reach by this.
export function markerReach(box: Element): { left: number; right: number } {
  const none = { left: 0, right: 0 };
  const own = getComputedStyle(box);
  if (own.display.startsWith("inline")) return none;
  const at = box.getBoundingClientRect();
  let style = own;
  let item = box;
  while (!style.display.includes("list-item")) {
    const holder = item.parentElement;
    if (!holder) return none;
    style = getComputedStyle(holder);
    // A `display: contents` holder draws no box of its own to stand at the corner of.
    if (style.display !== "contents" && !opens(at, holder, style)) return none;
    item = holder;
  }
  // The marker's own `content` draws it where the list style draws none, and hides it.
  const marker = getComputedStyle(item, "::marker").content;
  if (
    style.listStylePosition !== "outside" ||
    marker === "none" ||
    (marker === "normal" &&
      style.listStyleType === "none" &&
      style.listStyleImage === "none")
  )
    return none;
  const reach = Number.parseFloat(own.getPropertyValue("--lf-list-inset"));
  return style.direction === "rtl"
    ? { left: 0, right: reach }
    : { left: reach, right: 0 };
}
// Whether a box at `at` opens `holder`: stands at its content's first line and start edge.
function opens(at: DOMRect, holder: Element, style: CSSStyleDeclaration) {
  const outer = holder.getBoundingClientRect();
  const scale = scaleOf(holder);
  const px = (value: string) => Number.parseFloat(value);
  const top = outer.top + (px(style.borderTopWidth) + px(style.paddingTop)) * scale.y;
  const start =
    style.direction === "rtl"
      ? outer.right - (px(style.borderRightWidth) + px(style.paddingRight)) * scale.x
      : outer.left + (px(style.borderLeftWidth) + px(style.paddingLeft)) * scale.x;
  const edge = style.direction === "rtl" ? at.right : at.left;
  return Math.abs(edge - start) <= 1 && Math.abs(at.top - top) <= 1;
}
// Reads what decides where the marks on each of `boxes` stand besides the box's kind,
// which only its layout says, and returns the write that says it on each, which
// element-marks.css reads to draw them: the side the box reaches over a list marker on
// (`markerReach`, `data-lf-beside-marker`), and where its marks stand when the gap its
// kind gives them has no room (`flushAt`, `data-lf-flush`). A mark's writer reads this
// with its other reads and writes it with its other writes, so marking many boxes lays
// the page out once.
export function readMarkRoom(boxes: Element[]) {
  const clips: ClipCache = new Map();
  const reads = boxes.map((box) => {
    const { left, right } = markerReach(box);
    return {
      box,
      side: left ? "left" : right ? "right" : null,
      flush: flushAt(box, clips),
    };
  });
  return () =>
    reads.forEach(({ box, side, flush }) => {
      setAttrIfChanged(box, RUNTIME_PAINT_ATTRIBUTE.besideMarker, side);
      setAttrIfChanged(box, RUNTIME_PAINT_ATTRIBUTE.flush, flush);
    });
}
// Where the marks on `box` stand when they have no room at the gap its kind gives them,
// or null where they have: `inside` its edge where its kind stands them there or a clip
// would cut them (`clipsMarks`), or on its edge where they would cover the box before or
// after it (`neighborWithin`), as between rows. Words that start at the box's edge, with
// no padding or frame between, would touch marks standing on it, so there (`words`) the
// marks keep their gap at the sides, where no neighbor stands. The start side says it
// for both, since words line up at the start and end anywhere.
function flushAt(box: Element, clips: ClipCache) {
  const room = bandRoom(box);
  if (room <= 0) return insideAt(box);
  const scale = scaleOf(box);
  const marked = markedOf(box, room, scale);
  if (clipsMarks(box, marked, scale, clips)) return insideAt(box);
  const style = getComputedStyle(box);
  const px = (name: string) => Number.parseFloat(style.getPropertyValue(name));
  // An inline box stands among its line's words, and a kind that stands marks on the
  // edge has no gap to give up.
  if (style.display.startsWith("inline") || px("--lf-kind-gap") <= 0) return null;
  const neighbor = neighborWithin(box, marked);
  if (!neighbor) return null;
  const framed = px("border-inline-start-width") + px("border-top-left-radius") > 0;
  return neighbor === "above or below" &&
    !framed &&
    px("padding-inline-start") < px("--lf-focus-region-gap") &&
    firstWords(box)
    ? "words"
    : "edge";
}
// How marks inside the edge of `box` are drawn: `open`, as brackets in a border image,
// where what it holds stands off its top and foot, so nothing covers the brackets' lips:
// its border and padding keep it off, or it lays out words in lines of its own, as a line
// of a diff does, whose leading does. CSS draws no border image on a table, or on its
// parts, where their borders collapse.
function insideAt(box: Element) {
  const style = getComputedStyle(box);
  const px = (name: string) => Number.parseFloat(style.getPropertyValue(name));
  const clear = ["top", "bottom"].every(
    (edge) =>
      px(`border-${edge}-width`) + px(`padding-${edge}`) >= px("--lf-focus-ring-w"),
  );
  if (style.display.startsWith("table")) return "inside";
  return clear || laysOutWords(box) ? "inside open" : "inside";
}
// Whether the first words in `box` stand in a line of its own, not in a block it holds.
function laysOutWords(box: Element) {
  let at = firstWords(box)?.parentElement;
  while (at && at !== box && getComputedStyle(at).display === "inline")
    at = at.parentElement;
  return at === box;
}
// The first words in `box`, reading no further.
function firstWords(box: Element) {
  return document
    .createTreeWalker(box, NodeFilter.SHOW_TEXT, (text) =>
      text.nodeValue?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP,
    )
    .nextNode();
}
// Where a sibling of `box` stands that `marked`, the box its marks would take, covers
// part of. Each way, the first such sibling answers, and the walk ends at one wholly past
// `marked`, so in a grid it reads about a row, and passes what a filter hid. One laid over
// the box, as a badge in its corner is, is no neighbor, though two that share a border
// overlap by its width.
function neighborWithin(box: Element, marked: Box) {
  const at = box.getBoundingClientRect();
  const border = 2;
  let found: "beside" | "above or below" | null = null;
  for (const way of ["previousElementSibling", "nextElementSibling"] as const)
    for (let sibling = box[way]; sibling; sibling = sibling[way]) {
      const its = sibling.getBoundingClientRect();
      if (!hasArea(its)) continue;
      if (
        way === "nextElementSibling"
          ? its.top >= marked.bottom
          : its.bottom <= marked.top
      )
        break;
      if (!overlaps(marked, its)) continue;
      if (its.right <= at.left + border || its.left >= at.right - border)
        return "beside";
      if (its.bottom <= at.top + border || its.top >= at.bottom - border) {
        found = "above or below";
        break;
      }
    }
  return found;
}
// Whether the box clipping `box` would cut the marks Leaf draws outside it: on an axis
// it clips, the box they would take (`marked`) reaches past what it shows, which for a
// box that scrolls is everything it scrolls through (`scrolledBox`), so a scroll never
// changes the answer. Only the nearest clip on each axis counts: it holds the marks it
// leaves whole inside its own box, and a clip further out cuts that box as it would the
// marks. A box sticky on an axis doesn't stand where it would in what scrolls, so on
// that axis it is read against what the clip shows, the scrollport it sticks in. Where
// the clip would cut the marks, the box stands them inside its edge (`flushAt`), as a
// table filling a scroll area does. A box's kind can't say this, since it turns on what
// holds the box, and no CSS can: no selector asks whether a box meets a clip's edge,
// and `overflow-clip-margin` lets a clip's contents paint past it only for `overflow:
// clip`, never for a box that scrolls. The window is no such clip: a box that a layout
// stands at the window's edge, as a full-height workspace's body, says where its marks
// stand (layouts.css). Read half a pixel of the box's own short, for the whole pixels
// of a scroll size.
function clipsMarks(
  box: Element,
  marked: Box,
  scale: { x: number; y: number },
  clips: ClipCache,
) {
  const { cuts } = clipWalk(box, clips, false);
  return (["x", "y"] as const).some((axis) => {
    const cut = cuts.find(({ axes }) => axes[axis]);
    const entry = cut && clips.get(cut.box);
    if (!cut || !entry || cut.box === box.ownerDocument.scrollingElement) return false;
    const shows =
      cut.scrolls && isHTML(cut.box) && !sticksIn(box, cut.box, axis)
        ? scrolledBox(cut.box, entry.matrix)
        : entry.band;
    const short = 0.5 * scale[axis];
    return Boolean(
      shows &&
      (axis === "x"
        ? marked.left < shows.left - short || marked.right > shows.right + short
        : marked.top < shows.top - short || marked.bottom > shows.bottom + short),
    );
  });
}
// Whether `box`, or a box round it inside `clip`, sticks on `axis`.
function sticksIn(box: Element, clip: Element, axis: "x" | "y") {
  const sides =
    axis === "x" ? (["left", "right"] as const) : (["top", "bottom"] as const);
  for (let at = box as Element | null; at && at !== clip; at = renderedParent(at)) {
    const style = getComputedStyle(at);
    if (style.position === "sticky" && sides.some((side) => style[side] !== "auto"))
      return true;
  }
  return false;
}
// Everything `scroller` scrolls through, wherever it is scrolled to: its padding box
// carried back to where its scroll starts (`scrollRange`) and grown to its scroll
// size, on screen, so where a box stands in it is the same at every scroll. Not the
// document's scroller, whose box travels with its scroll.
export function scrolledBox(scroller: HTMLElement, matrix?: DOMMatrixReadOnly) {
  const range = scrollRange(scroller);
  const left = scroller.clientLeft - (scroller.scrollLeft - range.left[0]);
  const top = scroller.clientTop - (scroller.scrollTop - range.top[0]);
  return innerBox(
    scroller,
    {
      left,
      top,
      right: left + Math.max(scroller.scrollWidth, scroller.clientWidth),
      bottom: top + Math.max(scroller.scrollHeight, scroller.clientHeight),
    },
    matrix,
  );
}
// How many of the window's pixels a band one CSS pixel wide round `box` takes across
// (`x`) and down (`y`), under the transforms on it and every box round it
// (element-axes.js, `elementAxes`): other than 1 under a scale, as in a slide scaled
// to fit the window, and under a rotation, which turns each side's band partly
// across and partly down.
function scaleOf(box: Element): { x: number; y: number } {
  const { x, y } = elementAxes(box);
  return { x: Math.abs(x.x) + Math.abs(y.x), y: Math.abs(x.y) + Math.abs(y.y) };
}
// What `part` draws: its border box, reaching over a list marker beside it.
function inkOf(
  part: Element,
  rect: DOMRect = part.getBoundingClientRect(),
  scale: { x: number; y: number } = scaleOf(part),
): Box {
  const reach = markerReach(part);
  return {
    left: rect.left - reach.left * scale.x,
    top: rect.top,
    right: rect.right + reach.right * scale.x,
    bottom: rect.bottom,
  };
}
// The box a target occupies on screen, as the reader sees it: what its shown parts
// (`shownParts`) draw together, each reaching over a list marker beside it
// (`markerReach`), or null where no part shows. Paint that stands beside a target,
// such as the margin's bars, stands beside this.
export const inkedBox = (target: Element): Box | null =>
  union(shownParts(target).map((part) => inkOf(part)));
// The room the band of a mark on `part` takes outside it (`--lf-band-room`, its gap
// and its width), or none where it stands inside it, as a table cell's does.
const bandRoom = (part: Element) =>
  Math.max(
    0,
    Number.parseFloat(getComputedStyle(part).getPropertyValue("--lf-band-room")),
  );
// Where the marks Leaf draws round `part` stand: `room` (`bandRoom`) outside what it
// draws (`inkOf`).
function markedOf(
  part: Element,
  room: number = bandRoom(part),
  scale: { x: number; y: number } = scaleOf(part),
): Box {
  const rect = part.getBoundingClientRect();
  const ink = inkOf(part, rect, scale);
  return {
    left: ink.left - room * scale.x,
    top: ink.top - room * scale.y,
    right: ink.right + room * scale.x,
    bottom: ink.bottom + room * scale.y,
  };
}
// Where the marks Leaf draws round `target` stand (element-marks.css): round each shown
// part, the room its band takes outside what the part draws (`inkedBox`), together;
// or null where no part shows. Every box states its room whether or not a mark shows,
// so a surface that stands clear of the marks, such as a thread's card,
// clears them before they show.
export const markedBox = (target: Element): Box | null =>
  union(shownParts(target).map((part) => markedOf(part)));
// Where the band of a mark on `target` ends, round each shown part, for a surface that
// names the mark and stands on it, as the design label does. A band narrower than the
// focus ring's ends inside the room `markedBox` keeps, and the engine snaps an
// outline's width and offset to device pixels (a 1.5px band draws 1px wide at one
// device pixel per CSS pixel), so the edge is read from what the part draws: its
// outline, or what it draws in place of one (`--lf-band-edge`), and round a drawing's
// part, whose band follows its shapes, the room.
export const drawnMarkBox = (target: Element): Box | null =>
  union(
    shownParts(target).map((part) => {
      const style = getComputedStyle(part);
      const px = (value: string) => Number.parseFloat(value) || 0;
      if (style.outlineStyle !== "none")
        return markedOf(
          part,
          Math.max(0, px(style.outlineOffset) + px(style.outlineWidth)),
        );
      if (isSVG(part)) return markedOf(part);
      return markedOf(part, Math.max(0, px(style.getPropertyValue("--lf-band-edge"))));
    }),
  );
// An item's bounds, held to what the page shows of them: the rect a box in the chrome's
// layer is drawn from, for the aim's box and the legend's alike. The layer is one no
// ancestor's clip can reach — that is the point of it — so the box owes the clips an
// answer of its own: an option's table box runs on under its group's overflow: hidden,
// and a card half-scrolled out of a board is half gone. A box drawn from the raw rect
// claims pixels the page has already refused, over the neighbor standing in them.
// The root scrollport's viewport band is one of these too: what is scrolled off screen
// has no rect, and a legend draws boxes for what is on it and nothing for the rest.
//
// Positioned descendants escape intermediate overflow clips up to their native
// containing block. The viewport holds a fixed box with no offsetParent; a transformed,
// filtered or layout-contained ancestor instead holds it and still clips its contents.
// Absolute boxes follow the same containing-block boundary. A DOM ancestor's overflow
// does not clip a box whose containing block lies outside that ancestor.
//
// Which leaves the viewport itself, applied to everything: for a box in the page it is
// the root's band, and for one in a fixed layer it is the whole of what clips it.
//
// `clips` caches each ancestor's answer for one pass: the legend asks for every item
// on the page in one breath, and the items share their scrollers, so what a pass spends
// on the walk is two style reads per ancestor rather than two per item per ancestor.
export function shownRect(item: Element, clips: ClipCache) {
  return clippedRect(shownBox(item), item, clips);
}
// `shownRect` with the box that supplies each of its edges (`holders`): the item's own,
// a box whose band clips it there, or null where the window does. A floating surface
// held in at one of those edges stands in that box's plane (floating.js).
export function shownRectHeld(
  item: Element,
  clips: ClipCache,
): (Box & { holders: Holders }) | null {
  const root = item.ownerDocument.scrollingElement;
  const own = item === root ? null : item;
  const holders: Holders = { left: own, top: own, right: own, bottom: own };
  const cuts = clipWalk(item, clips, false).cuts;
  const shown = cutBy(shownBox(item), cuts, root, true, holders);
  return shown && { ...shown, holders };
}
// What of an item the user sees: what every box over it lets through, within the visible
// viewport's height, less the boxes the chrome covers (`coverBoxes`), or null when none
// of it shows. A cover reaching into the item's columns takes the item from the cover to
// the window's edge it stands nearer (`coverCut`), so what is left is one box the user
// sees whole; a cover beside the item takes nothing. The viewport cuts
// only the item's top and foot; its sides stay the clip walk's, the layout viewport's,
// since a pinch zoom's visual viewport is a pan across the page and not a clip, and read
// with its sides a message wider than the zoomed view was never seen whole across, and
// never counted read. `item` is an element or a Range, and `box` the extent asked about,
// the item's own by default, or wider, as a focus ring's room is. `rest` reads the
// covers where they come to rest (`coverBoxes`), for a key that acts on the page as
// its motion will leave it.
export function seenRect(
  item: Element | Range,
  clips: ClipCache,
  box: Box = placeBox(item),
  rest: boolean = false,
) {
  const holder = placeHolder(item);
  // What clips a box only cuts it, so a box the visible viewport's height doesn't reach
  // shows nothing in front of the user, and its walk goes unread.
  if (!holder || outOfWindow(box)) return null;
  const shown = clippedPlace(item, clips, box);
  return shown ? inFront(shown, holder, rest) : null;
}
// For keyboard targeting, count chrome where it comes to rest.
export const seenAtRest = (node: Element | Range) =>
  Boolean(seenRect(node, new Map(), placeBox(node), true));

// Whether `box` stands wholly above or below the visible viewport, where none of it is
// in front of the user. It answers for a box with no height too, such as an empty
// outlet a comment box would stand in (annotations/composing/box.js, `admits`).
export function outOfWindow({ top, bottom }: Box) {
  const { offsetTop, height } = visibleWindow();
  return bottom <= offsetTop || top >= offsetTop + height;
}
// What of `box`, already cut by every box clipping `item`, is in front of the user: its
// part within the visible viewport's height, less the boxes the chrome covers
// (`uncovered`), or null where none of it is. `seenRect` reads every item through it,
// and a box with no element of its own, a search match's line, asks it directly
// (annotations/composing/page-search.js, `matchShows`).
export function inFront(box: Box, item: Node, rest: boolean = false) {
  const held = inViewportHeight(box);
  return held && uncovered(held, item, rest);
}
// What of `box` the visible viewport's height holds, or null where it holds none of it.
function inViewportHeight({ left, top, right, bottom }: Box) {
  const { offsetTop, height } = visibleWindow();
  top = Math.max(top, offsetTop);
  bottom = Math.min(bottom, offsetTop + height);
  return bottom > top ? { left, top, right, bottom } : null;
}
// Whether the boxes the chrome covers, where they come to rest, are all that keeps the
// user from seeing `item` at `box`: some of it shows through every box clipping it and
// within the visible viewport's height, and the covers leave none of that, cut by the
// rule `seenRect` cuts with.
export function hiddenByCovers(item: Element | Range, box: Box) {
  const holder = placeHolder(item);
  if (!holder || outOfWindow(box)) return false;
  const shown = clippedPlace(item, new Map(), box);
  const held = shown && inViewportHeight(shown);
  return held ? !uncovered(held, holder, true) : false;
}
// The span `top` to `bottom` less what a cover in its columns takes: everything from the
// cover to the edge of `viewport` it stands nearer, the visible viewport unless the
// caller reads another, as the floating panel at the window's foot leaves no room under
// it. The page the gap between it and that edge shows is no room to read in, and
// counting a box seen there would leave a landing short of a message the panel hides.
// A span wholly past that edge keeps all of itself, as a seat scrolled below the window
// is under no cover there. `shownWindow` cuts by it in the viewport it reads, `uncovered`
// in the visible one.
function coverCut(
  over: Box,
  top: number,
  bottom: number,
  { offsetTop, height }: { offsetTop: number; height: number } = visibleWindow(),
) {
  if (over.top + over.bottom < 2 * offsetTop + height)
    return bottom <= offsetTop
      ? { top, bottom }
      : { top: Math.max(top, over.bottom), bottom };
  return top >= offsetTop + height
    ? { top, bottom }
    : { top, bottom: Math.min(bottom, over.top) };
}
// What of `box` the boxes the chrome covers leave (`coverBoxes`), but for one holding
// `item`, or null where they leave none of it: a cover reaching into the box's columns
// takes it from the cover to the window's edge it stands nearer (`coverCut`). `seenRect`
// and paint stacked above the chrome (`paintClips`) cut by it.
function uncovered(
  { left, top, right, bottom }: Box,
  item: Node,
  rest: boolean = false,
) {
  for (const over of coverBoxes(item, { rest })) {
    if (!overlapsAcross(over, { left, right })) continue;
    ({ top, bottom } = coverCut(over, top, bottom));
  }
  return bottom > top ? { left, top, right, bottom } : null;
}
// Whether the boxes the chrome covers will stand over any of `box` for `item`, by the
// rule `seenRect` cuts with, read where each comes to rest: a surface asks it before
// giving way to a place a landing is about to show (panel/keys.ts, `clearFor`), and
// a view still opening will cover what its drawn box doesn't reach yet. A cover's cut
// answers, not whether anything is left, so an empty box, such as a seat with nothing
// in it yet, is covered only where a cover stands over it.
export const covered = (box: Box, item: Node) =>
  coverBoxes(item, { rest: true }).some((over) => {
    if (!overlapsAcross(over, box)) return false;
    const left = coverCut(over, box.top, box.bottom);
    return left.top > box.top || left.bottom < box.bottom;
  });
// Whether the page draws `node` with what it holds: rendered (`checkVisibility`, with its
// `options`) and not hidden until found. An element `hidden="until-found"` keeps a box
// of its own while the browser skips its contents, until find-in-page or `reveal`
// (widget-elements.js) opens it, and `checkVisibility` answers only for that box, so
// it alone would count a folded thread message as shown.
export const showsContents = (node: Element, options?: CheckVisibilityOptions) =>
  node.getAttribute("hidden") !== "until-found" && node.checkVisibility(options);
// Whether the page puts `node` before the user at all, before any question of where:
// drawn with its contents and visible, not inert, inside the topmost modal, and not
// hidden with `aria-hidden`. Exposure asks it of a message body and of a sample's frame.
export function presented(node: Element) {
  if (
    !showsContents(node, { visibilityProperty: true }) ||
    excludedByInert(node) ||
    !nativeModalAdmits(node)
  )
    return false;
  let at: Element | null = node;
  for (; at; at = renderedParent(at))
    if (at.getAttribute("aria-hidden") === "true") return false;
  return true;
}
// What this page shows of a sample's frame it holds, in the frame's own viewport
// coordinates: the frame's `seenRect`, within `within`, the window or what this page's
// own holder shows of it, carried into the frame's viewport by the inverse of its frame
// (element-axes.js, `elementBorderFrame`), or null where the user sees none of it. A
// turned frame's own viewport shows the box that covers what the user sees. The sample
// cannot read this itself: only this page knows the boxes its chrome covers over the
// frame, which cut it as they cut any of this page's boxes. A page in an ordinary
// iframe reads only its own window.
export function frameView(frame: HTMLIFrameElement, within: Box) {
  const seen = seenRect(frame, new Map());
  const shown = seen && intersect(seen, within);
  return shown && hasArea(shown) ? inFrameViewport(frame, shown) : null;
}
// Everything besides a reader's own boxes that changes what `seenRect` reads, so a
// reader of what the user sees watches it here rather than keeping its own list: a
// scroll, a shadow stage's included (`watchScrolls`); a resize; the visual viewport,
// which a soft keyboard or a pinch-pan moves without either; a native layer opening or
// closing, which changes what a modal admits (`watchLayerChanges`); and chrome the room
// is measured against changing the box it covers (`watchCovers`). Returns the call that
// stops watching.
const coverListeners = new Set<() => void>();
export const announceRoom = () => {
  for (const listener of coverListeners) listener();
};
// Chrome the room is measured against changing the box it covers, which its owner
// announces (`announceRoom`): what a box placed in that room hears beside the scrolls
// and resizes around itself, which it follows on its own (floating.js).
export function watchCovers(callback: () => void) {
  coverListeners.add(callback);
  return () => {
    coverListeners.delete(callback);
  };
}
export function watchRoom(callback: () => void) {
  const viewport = visualViewport;
  const listening: [EventTarget, string][] = [
    [window, "resize"],
    [viewport, "scroll"],
    [viewport, "resize"],
  ];
  for (const [target, type] of listening) target.addEventListener(type, callback);
  const stops = [
    watchScrolls(callback),
    watchLayerChanges(callback),
    watchCovers(callback),
    () => {
      for (const [target, type] of listening)
        target.removeEventListener(type, callback);
    },
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
// Where, in the window's coordinates, a change of size at `item` would move what the
// user sees, as `{top, bottom}`, or null where it would move nothing seen. A change
// moves everything after it in the boxes that scroll it, in every column, so the band
// spans what the clips over `item` and the chrome leave of the window's height, read as
// `seenRect` reads it but across the whole width. Scroll anchoring keeps still the first
// box in the band the scroller's `scroll-padding` leaves (the spec's optimal viewing
// region, which Chrome and WebKit take from it, and the root's landing band but while a
// floating editor holds focus: `landingBand`), so a change above that band moves
// only what stands above the change. Chrome forfeits that for a layout in which a
// `details` both opens or shuts and changes what it holds, so a writer doing both lays
// out the disclosure first (thread-card.js, an outlet thread settling). The band
// therefore starts at the landing band's top, wherever the seen top stands. Above it, a
// change moves only what is scrolled past, or in the gap between the window's head and
// the band, which it carries up past the head; below it, a change pushes
// down everything after it, even where the seen top stands lower, as a diff's file
// header reaches below the root's band and hides the change. Past the seen foot a change
// moves only what is under the floating panel or below the window. Only heights count: a
// change hidden sideways, by a clip or a pinch zoom's pan, still moves what follows it.
// The scroller that anchors is the innermost with more to scroll than it shows, since
// one that grows with what it holds, such as a code block that scrolls only sideways,
// hands the change out to the box around it; one scrolled to its top anchors nothing, so
// there the band starts at that scroller's own top, wherever the window cuts it.
function motionBand(item: Element, clips: ClipCache) {
  const walk = clipWalk(item, clips, false);
  const all = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity };
  const heights = walk.cuts.map((each) => ({
    ...each,
    axes: { ...each.axes, x: false },
  }));
  const cut = cutBy(all, heights, item.ownerDocument.scrollingElement, true);
  if (!cut) return null;
  const room = shownWindow({ within: cut, item });
  if (room.height <= 0) return null;
  const scroller = walk.cuts.find(
    ({ box, scrolls }) => scrolls && box.scrollHeight > box.clientHeight,
  )?.box;
  const anchorBand = !scroller
    ? cut
    : scroller.scrollTop > 0
      ? insetBand(scroller, scrollPadding(getComputedStyle(scroller)))
      : shownBand(scroller);
  return anchorBand && anchorBand.top < room.bottom
    ? { top: anchorBand.top, bottom: room.bottom }
    : null;
}
// Whether a change of size anywhere in `node` would move what the user sees: some of it
// stands in its `motionBand`. A node not drawn changes nothing.
export function growthIsSeen(node: Element, clips: ClipCache = new Map()) {
  const { top, bottom, height } = node.getBoundingClientRect();
  if (!height) return false;
  const band = motionBand(node, clips);
  return band !== null && bottom > band.top && top < band.bottom;
}
// Whether growth after `node`, at its foot, would move what the user sees: the foot
// stands inside its `motionBand`.
export function growthAfterIsSeen(node: Element, clips: ClipCache = new Map()) {
  const { bottom, height } = node.getBoundingClientRect();
  if (!height) return false;
  const band = motionBand(node, clips);
  return band !== null && bottom > band.top && bottom < band.bottom;
}
// Calls `changed(now)` each time whether `holds(clips)` holds changes, its first reading
// included; returns the step that stops watching. `holds` is a reading of geometry such
// as `seenRect` or `growthIsSeen`. Every watch is read in one rendering pass with one
// clip cache, after anything that changes what the page shows of its window
// (`watchRoom`), a scroll's every frame included, or one of `nodes` entering or leaving
// the window, which a change of layout moving it does. A pass calls back only once
// every watch is read, so one that redraws cannot stale another's reading.
const watches: Set<{ read: (clips: ClipCache) => boolean; report: () => void }> =
  new Set();
let watchPass: ReturnType<typeof nextRender> | null = null;
let unlisten: (() => void) | null = null;
const readWatches = () => {
  watchPass = null;
  const clips = new Map();
  const moved = [...watches].filter((watch) => watch.read(clips));
  for (const watch of moved) if (watches.has(watch)) watch.report();
};
const rereadWatches = () => {
  watchPass ??= nextRender(readWatches);
};
export function whenChanges(
  holds: (clips: ClipCache) => unknown,
  changed: (now: boolean) => void,
  nodes: readonly Element[] = [],
) {
  let held: boolean | null = null;
  const watch = {
    report: () => changed(Boolean(held)),
    read(clips: ClipCache) {
      const now = Boolean(holds(clips));
      const moved = now !== held;
      held = now;
      return moved;
    },
  };
  watches.add(watch);
  unlisten ??= watchRoom(rereadWatches);
  const observer = new IntersectionObserver(rereadWatches);
  for (const node of nodes) observer.observe(node);
  return () => {
    observer.disconnect();
    watches.delete(watch);
    if (watches.size) return;
    unlisten?.();
    unlisten = null;
    if (watchPass !== null) cancelRender(watchPass);
    watchPass = null;
  };
}
// Calls `leave` once `holds(node, clips)` stops holding for every one of `nodes`, and
// again each time it stops after holding once more (`whenChanges`).
export const whenNone = (
  nodes: readonly Element[],
  holds: (node: Element, clips: ClipCache) => unknown,
  leave: () => void,
) =>
  whenChanges(
    (clips) => nodes.some((node) => node.isConnected && Boolean(holds(node, clips))),
    (now) => {
      if (!now) leave();
    },
    nodes,
  );

// Where a member begins, as the user sees it: the first of the boxes it paints that
// survives the clips, rather than the bounds of all of them. They are the same box for
// anything in flow and different for an inline that wraps, whose bounds run from the
// column's left margin to its right — so a digit placed on that corner sat four hundred
// pixels from the link it addressed, a line above it, on top of somebody else's sentence.
// `shownBox`'s union answers "how much room does this take", which is what a legend box and
// an aim outline want; this answers "where does it start", which is what anything hung on a
// corner wants. The first that survives rather than the first outright, since a link whose
// opening line has scrolled away still has a corner on the line below it.
export const startsAt = (item: Element, clips: ClipCache) => {
  const fragments = item.getClientRects();
  return (fragments.length ? [...fragments] : [shownBox(item)])
    .map((box) => clippedRect(box, item, clips))
    .find(Boolean);
};
// What `item` draws inside `within`, one of its own boxes: the box round its words
// (`drawsText`) and the drawings among its contents (`draws`), or null where it draws
// neither there, as a control its stylesheet alone draws. A control's box can begin in
// padding the user can't see, as a tab's or an icon button's does, so a chip hung on
// that corner stands as near a neighbor's label as its own; hung on what the control
// draws, it stands on its label or glyph.
export function drawnBox(item: Element, within: Box) {
  const drawn: Box[] = [];
  const visit = (node: Node) => {
    for (const child of node.childNodes)
      if (child.nodeType === Node.TEXT_NODE) {
        if (drawsText(child.parentElement)) drawn.push(...contentsRects(child));
      } else if (child instanceof Element) {
        if (!draws(child)) visit(child);
        else if (
          child.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        )
          drawn.push(child.getBoundingClientRect());
      }
  };
  visit(item);
  return union(drawn.map((box) => intersect(box, within)).filter(hasArea));
}
// The clips standing over a box, applied to it. Taken apart from shownRect because the two
// readings above and a painted Range want the same walk over different boxes.
// `stop` reads only native ancestor bands before that boundary. The viewport and sticky
// headers belong to the outer plane; margin seats keep their place while their CSS
// frames apply those cuts.
export const clippedRect = (
  box: Box,
  item: Element,
  clips: ClipCache,
  stop?: Element,
) => clipped(box, item, clips, false, true, stop);
// The axes along which the box a cut belongs to can take what it holds at `box` out of
// sight: those it holds more than it shows on, and those `box` stands past its band on, as
// a picture panned toward the start does, which no scroll size counts. An SVG drawing
// hides nothing: it clips at its own edge, as a shape overrunning it is, and never scrolls.
function hidingAxes(
  { box: holder, band, axes }: ClipCut & { band: Box },
  box: Box,
  { matrix }: ClipEntry,
) {
  if (isSVG(holder)) return { x: false, y: false };
  const more = windowAxes(
    {
      x: holder.scrollWidth > holder.clientWidth,
      y: holder.scrollHeight > holder.clientHeight,
    },
    matrix,
  );
  // Scroll sizes are whole pixels, so less than one past the band is their rounding.
  const past = Math.max(band.left - box.left, box.right - band.right) >= 1;
  const over = Math.max(band.top - box.top, box.bottom - band.bottom) >= 1;
  return { x: axes.x && (more.x || past), y: axes.y && (more.y || over) };
}
// What cuts paint standing over an item's `box`, by the plane each cut stands in.
// `plane` is the one the paint stands in: the window's where a fixed box escapes every
// clip around it, and the page's otherwise, which the root scroll carries. `bands` are
// the boxes between it and the item whose bands cut it, outermost first, each band less
// the headers stuck over the item's view of it (`headerInset`); each stands in the
// plane of the box that holds it, kept where they cut the box whole, and says along
// which axes its box can take the item out of sight (`hides`). `window` is what the
// window leaves the paint, in the window's plane: the room below a header stuck over
// the root's top, cut, for paint stacked `aboveSurfaces`, at the edge of each box the
// chrome covers over what the bands leave of the box (`uncovered`), or null where
// neither cuts it, and empty where a cut hides the box whole. Paint stacked under the
// chrome is hidden by it where it stands. The window's own edges cut nothing in the
// page's plane, since paint past them is not drawn anyway, and cutting it there would
// move the cut with every scroll. Paint over what `item` holds (`held`), as words
// inside it, is cut by its own band too.
export function paintClips(
  item: Element,
  box: Box,
  clips: ClipCache,
  aboveSurfaces: boolean,
  held: boolean = false,
) {
  const walk = clipWalk(item, clips, held);
  const plane = walk.fixed ? "window" : "page";
  const root = item.ownerDocument.scrollingElement;
  const hidden = { plane, window: { left: 0, top: 0, right: 0, bottom: 0 }, bands: [] };
  // The root's band is the window's, which cuts only below a header stuck over it.
  let window = walk.cuts.find(({ box: cut, covered }) => cut === root && covered)?.band;
  const bands: (ClipCut & { band: Box; hides: ClipCut["axes"] })[] = [];
  for (const cut of walk.cuts) {
    const band = cut.band;
    if (!band) return hidden;
    if (cut.box === root) continue;
    const hides = hidingAxes({ ...cut, band }, box, clips.get(cut.box)!);
    bands.unshift({ ...cut, band, hides });
  }
  // Cut away by the bands, the box keeps them, which a scroll may bring it into; under
  // headers that cover a band whole, it has none to keep.
  const shown = aboveSurfaces ? cutBy(box, walk.cuts, root, false) : null;
  if (shown) {
    const left = uncovered(shown, item);
    if (!left) return hidden;
    if (left.top > shown.top || left.bottom < shown.bottom) {
      window ??= layoutWindow(item.ownerDocument);
      window = {
        ...window,
        top: Math.max(window.top, left.top),
        bottom: Math.min(window.bottom, left.bottom),
      };
    }
  }
  return { plane, window: window ?? null, bands };
}
// The same walk for a box drawn in the document plane, which a root scroll carries with
// the page: the page's own boxes cut it, and the window does not, so a box scrolled off
// screen keeps its place for a reader asking how far away it stands.
const pagePlaneRect = (box: Box, item: Element, clips: ClipCache) =>
  clipped(box, item, clips, false, false);
// Whether a box Leaf stands against `target` belongs in layout: the target stands within
// a screen of the window, and within 600px of being scrolled into each scroller around
// it, so ordinary scrolling brings the box into layout before it carries the target on
// screen. A box out of layout costs no layout pass, where boxes hidden beside the shown
// ones made every pass revisit them all. `nearObserver` maintains the reading for paint
// sets (readings/target-paint-geometry.js, `paintHomes`), and starts work a widget holds until the reader nears it
// (readings/presentation.js, `whenNear`); `nearWindow` reads it at once for a first
// presentation, which cannot wait for the observer's first task. It clips at each
// scroller exactly, so it calls near only what the observer will, and the observer's
// first record adds the rest. A percentage scroll margin misreads in Chromium
// (browser/browser-support.md, "Percentage scroll margins in Chromium").
export const nearObserver = (callback: IntersectionObserverCallback) =>
  new IntersectionObserver(callback, { rootMargin: "100%", scrollMargin: "600px" });
export function nearWindow(target: Element, clips: ClipCache = new Map()) {
  if (!target.checkVisibility()) return false;
  const box = pagePlaneRect(shownBox(target), target, clips);
  const { right: width, bottom: height } = layoutWindow();
  return (
    box !== null &&
    box.bottom >= -height &&
    box.top <= 2 * height &&
    box.right >= -width &&
    box.left <= 2 * width
  );
}
// Whether the browser draws the text `parent` holds. Ask the text's own parent rather than
// a block around it: display: contents still draws text, and a child can restore
// visibility inside a concealed block. Skipped subtrees are left alone before asking for
// any boxes. Text in display: contents has no parent box to ask, so its first boxed
// ancestor supplies the browser's opacity and display reading; visibility belongs to the
// text's parent, since its children may override that ancestor.
export const drawsText = (parent: Element | null) =>
  parent !== null && !skipped(parent) && showsText(parent);
// Whether the browser draws it now or will once the window reaches it, as it does what a
// `content-visibility: auto` box skips only for standing out of view. A reader about to
// scroll to the text asks this.
export const drawsTextInView = (parent: Element | null) =>
  parent !== null && !closedIn(parent) && showsText(parent);
const showsText = (parent: Element) => {
  if (getComputedStyle(parent).visibility !== "visible") return false;
  let box: Element | null = parent;
  while (box && getComputedStyle(box).display === "contents") box = renderedParent(box);
  return Boolean(box?.checkVisibility({ opacityProperty: true }));
};
// The same walk for a box measured from what an element holds: a Range inside it. The
// holder's own band stands over its contents, where it says nothing about the holder's
// own box, so text scrolled out of the `pre` it sits in directly is text nobody sees.
export const clippedContents = (
  box: Box,
  holder: Element,
  clips: ClipCache,
  stop?: Element,
) => clipped(box, holder, clips, true, true, stop);
// The innermost ancestor short of `stop` whose vertical user scrollport overflows and
// carries `item`, skipping ancestors an out-of-flow box escapes (`clipWalk`).
export function verticalScroller(item: Element, clips: ClipCache, stop?: Element) {
  return (
    clipWalk(item, clips, false, stop).cuts.find(
      ({ box, scrolls }) => scrolls && !isSVG(box) && userScrollsDown(box),
    )?.box ?? null
  );
}
function clipped(
  box: Box,
  item: Element,
  clips: ClipCache,
  held: boolean,
  inWindow: boolean = true,
  stop?: Element,
) {
  const root = item.ownerDocument.scrollingElement;
  return cutBy(box, clipWalk(item, clips, held, stop).cuts, root, inWindow && !stop);
}
// `box` less the bands of `cuts`, each on the axes it clips, or null where they leave
// none of it. In the window's plane the window cuts it; in the page's plane the root's
// band is the window, which cuts nothing there, and only a header stuck over its top
// does. `holders`, where given, starts with the box each edge of `box` belongs to and
// ends with the box each edge of the answer does: the clip whose band cut that edge
// furthest in, the first on a tie, or null where the window or the root's band did.
function cutBy(
  box: Box,
  cuts: ClipCut[],
  root: Element | null,
  inWindow: boolean,
  holders?: Holders,
) {
  const cut = (
    shown: Box,
    edges: Box,
    holder: Element | null,
    axes?: { x: boolean; y: boolean },
  ) => {
    const next = intersect(shown, edges, axes);
    if (holders)
      for (const edge of BOX_EDGES)
        if (next[edge] !== shown[edge]) holders[edge] = holder;
    return next;
  };
  let shown = inWindow ? cut(box, layoutWindow(), null) : box;
  for (const { box: clip, band, axes, covered } of cuts) {
    if (!band) return null;
    const edges =
      !inWindow && clip === root
        ? {
            left: -Infinity,
            top: covered ? band.top : -Infinity,
            right: Infinity,
            bottom: Infinity,
          }
        : band;
    shown = cut(shown, edges, clip === root ? null : clip, axes);
  }
  const { left, top, right, bottom } = shown;
  return hasArea(shown) ? { left, top, right, bottom } : null;
}
// The clips standing over an item, innermost first: each ancestor whose band cuts it,
// with that band less the headers stuck over its top and the footers over its foot, and
// whether a fixed box among the item's ancestors escapes every clip further out, the
// root's included.
function clipWalk(item: Element, clips: ClipCache, held: boolean, stop?: Element) {
  // From the box itself, not from its parent: an element is not clipped by its own
  // overflow — that clips what it holds — so its band is skipped and only its position is
  // read. Its position matters when the item is itself fixed: a fixed box escapes its
  // ancestors' clips, so in design mode the floating panel the aim resolves is not
  // clipped away by body's band.
  // Cross an open shadow boundary through its host. A package surface rendered in a
  // declared shadow stage is still clipped by that host and by the page containers
  // outside it; stopping at the ShadowRoot would let chrome paint where the package
  // itself cannot.
  // Where the sticky headers over each scroller's top and footers over its foot are read
  // (`headerInset`, `footerInset`): the item, until a box that scrolls starts the slots
  // again for what it holds, and that box's parent from there out. The walk passes every
  // such box on its way, so it carries the place rather than climbing to it at each cut.
  let holder: Element | null = item;
  let escaped = false;
  let containing: Element | null | undefined = null;
  const cuts: ClipCut[] = [];
  clipEntries(item, clips, stop);
  let a: Element | null = item;
  for (; a && a !== stop; a = renderedParent(a)) {
    const c = clips.get(a) as ClipEntry;
    if (escaped && a === containing) escaped = false;
    if (!escaped && (held || a !== item) && c.band) {
      const covered =
        c.band.top + (!stop && c.scrolls ? insetAt(holder, a, ...TOP) : 0);
      const footed =
        c.band.bottom - (!stop && c.scrolls ? insetAt(holder, a, ...FOOT) : 0);
      cuts.push({
        box: a,
        axes: c.axes,
        scrolls: c.scrolls,
        covered: c.axes.y && covered > c.band.top,
        footed: c.axes.y && footed < c.band.bottom,
        band:
          c.axes.y && covered >= footed
            ? null
            : c.axes.y
              ? { ...c.band, top: covered, bottom: footed }
              : c.band,
      });
    }
    if (c.scrolls) holder = renderedParent(a);
    if (!escaped && c.placer !== undefined) {
      escaped = true;
      containing = c.placer;
    }
  }
  return { cuts, fixed: escaped && !containing };
}
const restClips = new WeakMap<Element, () => Box | null>();

// Register a container's resting clip band while a height transition unveils it, so
// read-tracking (`seenRect`) judges visibility against the resting box rather than
// frame 0 of an opening animation.
export function declareRestClip(el: Element, read: () => Box | null) {
  restClips.set(el, read);
  return () => {
    if (restClips.get(el) === read) restClips.delete(el);
  };
}

// Each box's entry from `item` out to `stop`, made from the outside in, so a box's map
// into the window (element-axes.js, `elementMatrix`) turns the map of the box it stands
// in, and a pass reads each box's transform once however many walks pass the box.
function clipEntries(item: Element, clips: ClipCache, stop?: Element) {
  const walked: Element[] = [];
  for (let a = item as Element | null; a && a !== stop; a = renderedParent(a))
    walked.push(a);
  let above = stop ? clips.get(stop)?.matrix : undefined;
  for (const box of walked.reverse()) {
    let entry = clips.get(box);
    if (!entry) {
      const matrix = elementMatrix(box, above);
      entry = {
        matrix,
        band: restClips.get(box)?.() ?? shownBand(box, matrix),
        axes:
          box === box.ownerDocument.scrollingElement
            ? { x: true, y: true }
            : windowAxes(clippingAxes(getComputedStyle(box)), matrix),
        // Read here rather than out of shownBand, whose answer is a band and is the
        // render check's too: what clips a box and what a box is positioned against are
        // two facts.
        placer: placedBy(box),
        scrolls: scrollContainer(box),
      };
      clips.set(box, entry);
    }
    above = entry.matrix;
  }
}

// The element a destination is measured through and scrolls with: itself, or the
// element holding a Range's start (`holdingElement`).
export const placeHolder = (where: Element | Range) =>
  where instanceof Range ? holdingElement(where.startContainer) : where;
// A destination's box: a Range's own, or an element's shown box (`shownBox`).
export const placeBox = (where: Element | Range) =>
  where instanceof Range ? where.getBoundingClientRect() : shownBox(where);
// What the page's clips leave of a destination's `box`: a Range's walked from the
// element holding it (`clippedContents`), an element's from itself (`clippedRect`),
// out to `stop` where one is given.
export const clippedPlace = (
  where: Element | Range,
  clips: ClipCache,
  box: Box = placeBox(where),
  stop: Element | undefined = undefined,
) => {
  if (!(where instanceof Range)) return clippedRect(box, where, clips, stop);
  const holder = placeHolder(where);
  return holder && clippedContents(box, holder, clips, stop);
};
// Where a box stacks among the page's root-level layers: the z-index of its outermost
// positioned ancestor that sets one, and above all of them in the top layer. Both are
// read up the tree as rendered, where a slotted box stacks inside its slot's ancestors.
// The chrome's root stands last in `body` at the largest z-index and wins every tie by tree
// order (chrome.css, `body > div:scope`), so a chrome box reads its own rung above every
// level a page box can read, whatever z-index the page sets.
export const CHROME_LEVEL = 2 ** 31;
export function stackLevel(node: Element) {
  let level = 0;
  let a: Element | null = node;
  for (; a; a = renderedParent(a)) {
    if (isNativeLayer(a)) return Infinity;
    if (a.matches("body > div.lf-chrome")) return CHROME_LEVEL + level;
    const { position, zIndex } = getComputedStyle(a);
    if (position !== "static" && zIndex !== "auto") level = Number(zIndex);
  }
  return level;
}
