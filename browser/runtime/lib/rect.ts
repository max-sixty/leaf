/* The rectangle arithmetic placements share. It reads no document, so the pure placement
   folds (`margin-placement.js`, `comment-placement.js`, the hint seating in
   `readings/key-badges/hints.js`) take it as readily as the passes that measure. */

import type { Box } from "../base/box.js";

// Whether two boxes share any pixel.
export const overlaps = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

// Whether a box holds a point, its edges included.
export const holds = (box: Box, x: number, y: number) =>
  x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;

// Whether two boxes share any column: they would collide if they stood level.
export const overlapsAcross = (
  a: Pick<Box, "left" | "right">,
  b: Pick<Box, "left" | "right">,
) => a.left < b.right && b.left < a.right;

// The part of `a` inside `b`, cut only on the axes given. Where the edges cross the result
// has no area (`hasArea`); callers that need an empty box as nothing ask that.
const BOTH = { x: true, y: true };
export const intersect = (
  a: Box,
  b: Box,
  axes: { x?: boolean; y?: boolean } = BOTH,
) => ({
  left: axes.x ? Math.max(a.left, b.left) : a.left,
  top: axes.y ? Math.max(a.top, b.top) : a.top,
  right: axes.x ? Math.min(a.right, b.right) : a.right,
  bottom: axes.y ? Math.min(a.bottom, b.bottom) : a.bottom,
});
// `box` moved by `dx` across and `dy` down.
export const shifted = (box: Box, dx: number, dy: number) => ({
  left: box.left + dx,
  top: box.top + dy,
  right: box.right + dx,
  bottom: box.bottom + dy,
});

// How far `to` was carried past `from` along `axis`, or 0 when the box held still or
// only grew or shrank in place (one edge still, or edges moving apart). Both edges must
// move in the same direction by at least 1 px; when the box also resized while carried,
// returns the smaller edge move, which is the translation component.
export function carriedBy(from: Box, to: Box, axis: "x" | "y") {
  const [start, end] =
    axis === "x" ? (["left", "right"] as const) : (["top", "bottom"] as const);
  const near = to[start] - from[start];
  const far = to[end] - from[end];
  if (Math.abs(near) < 1 || Math.abs(far) < 1 || Math.sign(near) !== Math.sign(far))
    return 0;
  return Math.abs(near) <= Math.abs(far) ? near : far;
}
export const hasArea = (box: Box) => box.right > box.left && box.bottom > box.top;

// The box that covers every one of some boxes, or null for none.
export function union(
  boxes: readonly [Box, ...Box[]],
): Box & { width: number; height: number };
export function union(
  boxes: readonly Box[],
): (Box & { width: number; height: number }) | null;
export function union(boxes: readonly Box[]) {
  if (!boxes.length) return null;
  const left = Math.min(...boxes.map((box) => box.left));
  const top = Math.min(...boxes.map((box) => box.top));
  const right = Math.max(...boxes.map((box) => box.right));
  const bottom = Math.max(...boxes.map((box) => box.bottom));
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

// A value held between two bounds, the lower winning where they cross.
export const clamp = (value: number, low: number, high: number) =>
  Math.max(low, Math.min(high, value));

// Native nearest scroll alignment on either axis. A destination spanning both edges
// stays; an oversized one partly in view lands its far edge, retaining the visible end.
export function nearestScrollBy(start: number, end: number, low: number, high: number) {
  if (start < low && end > high) return 0;
  const oversized = end - start > high - low;
  if (start < low) return oversized ? end - high : start - low;
  if (end > high) return oversized ? start - low : end - high;
  return 0;
}

// The style that says how `el` clips and scrolls what it holds: its own, but the root's
// for a `body` whose overflow the browser hands to the window, which it does where the
// root states none. That body still computes the overflow its author wrote.
export const overflowStyle = (el: Element) => {
  const { body, documentElement } = el.ownerDocument;
  const root = el === body ? getComputedStyle(documentElement) : null;
  return root?.overflow === "visible" ? root : getComputedStyle(el);
};

// Which padding-box edges clip descendants. A `display: contents` element generates no
// box and clips nothing regardless of its overflow or containment. Otherwise overflow is
// per axis; paint containment and content visibility clip both even when overflow computes
// visible. Each names the values that clip rather than the one that does not, so an engine
// that computes no value for a property, as WebKit before 18 does for `content-visibility`,
// reads as not clipping rather than clipping every box. Leaf's suite bundles this into an
// init script (tests/in_page/watch_runtime.ts).
export const clippingAxes = (
  style: Pick<
    CSSStyleDeclaration,
    "contain" | "contentVisibility" | "display" | "overflowX" | "overflowY"
  >,
) => {
  if (style.display === "contents") return { x: false, y: false };
  const clips = /^(hidden|clip|scroll|auto)$/;
  const both =
    /paint|strict|content/.test(style.contain) ||
    /^(auto|hidden)$/.test(style.contentVisibility);
  return {
    x: both || clips.test(style.overflowX),
    y: both || clips.test(style.overflowY),
  };
};
