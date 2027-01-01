/* Public rectangle arithmetic for packages and the runtime. It reads no document, so
   pure placement folds take it as readily as passes that measure. Runtime-internal box
   and clipping helpers live in `shared/rect.js`. */

import type { Box } from "../base/box.js";

// Whether two boxes share any column: they would collide if they stood level.
export const overlapsAcross = (
  a: Pick<Box, "left" | "right">,
  b: Pick<Box, "left" | "right">,
) => a.left < b.right && b.left < a.right;

// `box` moved by `dx` across and `dy` down.
export const shifted = (box: Box, dx: number, dy: number) => ({
  left: box.left + dx,
  top: box.top + dy,
  right: box.right + dx,
  bottom: box.bottom + dy,
});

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
