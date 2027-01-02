/* Drawing coordinates belong to the target's local frame, independent of layout
 * size. Every visual consumer projects through the same current element frame, so
 * ink and its contextual picture follow a scale or rotation without treating text
 * reflow as a transform. */
import { elementFrame } from "../../dom/element-frame.js";
import { leafSurface } from "../../readings/passages.js";
import { under, upFrom } from "../../lib/composed-tree.js";
import { shadowHost } from "../../shared/shadow-host.js";
import { builtIn } from "../../shared/shadow-tree.js";
import { DRAWING } from "../../shared/shown-box.js";
import { MAX_DRAWING_FRAME_DEPTH } from "./drawing-record.js";
import type { Drawing, DrawingInk } from "./drawing-record.js";

// Ink drawn over a drawing (shared/shown-box.js, `DRAWING`) is recorded in that drawing's
// own frame (dom/element-frame.js): its intrinsic pixels or SVG units where it has them,
// else its box, so the ink follows the drawing as it moves or scales. A semantic figure,
// paragraph or widget can hold several drawings; its comment identity does not choose
// one of their frames.
const contentChildren = (root: ParentNode) =>
  [...builtIn(root, "children")].filter((child) => !leafSurface(child));

export function captureDrawingFrame(target: Element, hit: Element | null) {
  let source = hit;
  while (source && !source.matches(DRAWING)) source = upFrom(source);
  if (!source || !under(source, target)) return undefined;
  const path = [];
  for (let node = source; node !== target;) {
    const parent = node.parentNode;
    const host = shadowHost(parent);
    const up = host ?? node.parentElement;
    if (!parent || !up) return undefined;
    const children = contentChildren(parent);
    path.unshift({
      tag: node.localName,
      index: children.indexOf(node),
      siblings: children.length,
      ...(host && { shadow: true }),
    });
    if (path.length > MAX_DRAWING_FRAME_DEPTH) return undefined;
    node = up;
  }
  return { root: target.localName, path };
}

// Structural identity is conservative: insertion or removal changes the recorded
// sibling count, so another same-tag visual cannot take over the vanished frame.
// Replacing a node in the same structural seat retains that seat, as a semantic
// target replacement does. There is no search or positional fallback.
export function resolveDrawingFrame(target: Element, reference: Drawing["frame"]) {
  if (!reference) return target;
  if (target.localName !== reference.root) return null;
  let node = target;
  for (const step of reference.path) {
    const root = step.shadow ? node.shadowRoot : node;
    if (!root) return null;
    const children = contentChildren(root);
    if (children.length !== step.siblings) return null;
    const child = children[step.index];
    if (!child || child.localName !== step.tag) return null;
    node = child;
  }
  return node.matches(DRAWING) ? node : null;
}

/** The client box round the ink `drawing` holds on `target`, as the page stands now, or
 *  null where its frame stands nowhere. */
export function drawingBox(drawing: DrawingInk, target: Element): DOMRect | null {
  const geometry = drawingGeometry(drawing, target);
  const points = geometry?.strokes.flat();
  if (!geometry || !points?.length) return null;
  const xs = points.map(([x]) => geometry.box.left + x);
  const ys = points.map(([, y]) => geometry.box.top + y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  return new DOMRect(left, top, Math.max(...xs) - left, Math.max(...ys) - top);
}

export function drawingGeometry(drawing: DrawingInk, target: Element) {
  const source = resolveDrawingFrame(target, drawing.frame);
  const frame = source && elementFrame(source);
  if (!frame) return null;
  const { box, matrix } = frame;
  const strokes = drawing.strokes.map((stroke) =>
    stroke.map(([x, y]): [number, number] => {
      const point = matrix.transformPoint({ x, y });
      return [point.x - box.left, point.y - box.top];
    }),
  );
  return { box, strokes };
}
