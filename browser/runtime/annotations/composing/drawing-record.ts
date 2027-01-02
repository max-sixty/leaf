/* The drawing payload shared by anchored comment boxes and the drawing controller.
 *
 * `strokes` are coordinates in one local frame and may run past its edges. HTML uses
 * CSS pixels; SVG uses user units; images, canvases and video use intrinsic
 * pixels. SVG points retain their user-space origin when the viewBox pans.
 * dom/element-frame.js `elementFrame` projects all of them through composed affine transforms.
 * `frame`, when present, identifies the native visual under the stroke inside the
 * semantic comment target. Its bounded structural path counts authored element siblings,
 * including a shadow-root step, and detaches on insertion/removal rather than guessing.
 * Leaf apparatus never enters the path. An empty path names a native semantic target.
 * Without `frame`, the semantic target itself supplies the local frame.
 * `box` is that frame's size at the latest capture, and `excerpt` the page's words the
 * drawing stands over. `viewport` and `scheme` record the window for `leaf page render-drawing`.
 * Layout growth adds HTML pixels without stretching existing ink. Resizing an intrinsic
 * visual scales its content and ink together. Scroll and transforms carry either frame.
 *
 * A draft's drawing also carries `at`, the affine matrix from its local frame into
 * its anchor's section when last drawn on, so the draft's ink can stand there once a revision
 * takes the target away, and `subjects`, the target and frame each stroke would have by
 * itself, so a draft whose first stroke goes can move to the next one's. Both are the
 * draft's alone: `sentDrawing` leaves them out of the comment.
 */
import { drawingSchema } from "../../state/kernel-facts.js";
import type { DraftDrawing } from "../../../types/domain.js";
import type { EventMap } from "../../../types/contract.js";

export type Drawing = NonNullable<EventMap["comment"]["drawing"]>;
export type DrawingInk = Pick<Drawing, "strokes" | "frame">;

// Every bound is read from the schema admission holds a comment's drawing to, in the
// kernel registry, each field from its own declaration, so a bound changes there
// alone.
const FIELDS = drawingSchema.properties;
export const MAX_DRAWING_STROKES = FIELDS.strokes.maxItems;
export const MAX_DRAWING_FRAME_DEPTH = FIELDS.frame.properties.path.maxItems;
export const MAX_DRAWING_POINTS = FIELDS.strokes.items.maxItems;
export const DRAWING_COORDINATE_LIMIT = Math.min(
  ...FIELDS.strokes.items.items.prefixItems.map((axis) => axis.maximum),
);
export const MAX_DRAWING_EXCERPT_LENGTH = FIELDS.excerpt.maxLength; // code points

// The drawing as a comment carries it.
export function sentDrawing(drawing: DraftDrawing) {
  const { at, subjects, ...sent } = drawing;
  return sent;
}
