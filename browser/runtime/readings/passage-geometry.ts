/* Passage geometry: DOM Ranges, client line boxes, first-line spans, and bounding rects.

   Converts ordered passage `Segment[]` lists from `readings/passages.js` into DOM `Range`
   objects and rendered line geometry, accounting for opaque shadow hosts (such as typeset
   formulas) and vertical/horizontal writing modes. */

import { union } from "../lib/rect.js";
import { declaredRoot } from "../dom/shadow.js";
import { isSVG } from "../shared/shadow-tree.js";
import { segmentBlock } from "./passages.js";
import type { Segment } from "./passages.js";

// A passage as one Range: what selects it, and what tells two passages' bounds apart.
// Both ends of a Range stand in one tree, so a passage that runs into a shadow tree, as
// the words of a declared stage stand at their host's place in the page's string, makes
// a range that collapses onto its end (DOM, "set the start or end"). What a passage's
// words are drawn in is its segments' own lines (`segmentLines`).
export function rangeOf(segments: readonly Segment[]) {
  const first = segments[0];
  const last = segments.at(-1);
  if (!first || !last)
    throw new RangeError("A passage range needs at least one segment");
  const range = document.createRange();
  const [startNode, startOffset] = segmentBounds(first);
  const [, , endNode, endOffset] = segmentBounds(last);
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  return range;
}

/** The host whose shadow tree draws a segment's words as something else, as a typeset
 *  formula draws its LaTeX as MathML (formulas.js), or null where the page draws the words
 *  themselves. A host whose shadow root no entry declares is read by its light children
 *  (`walk`), and its tree may slot them nowhere. */
export const drawnByHost = ({ node }: Segment): Element | null => {
  const host = node.parentElement;
  return host?.shadowRoot &&
    host.parentNode &&
    !node.assignedSlot &&
    !declaredRoot(host)
    ? host
    : null;
};

// Where a segment's range starts and ends: around its characters in their text node,
// unless its host draws them (`drawnByHost`). Words drawn so have no box of their own, so
// their range stands at the host's edges, and holds the drawing that shows them.
export function segmentBounds(segment: Segment): [Node, number, Node, number] {
  const host = drawnByHost(segment);
  if (!host) return [segment.node, segment.start, segment.node, segment.end];
  const parent = host.parentNode!;
  const at = Array.prototype.indexOf.call(parent.childNodes, host);
  return [parent, at, parent, at + 1];
}

// The words measured for a segment's: in a drawing's label, all of it, since WebKit measures
// part of one from the drawing's top rather than where the label stands
// (browser/browser-support.md, "The box of part of a drawing's label").
const measured = (segment: Segment): Segment =>
  isSVG(segment.node.parentElement)
    ? { ...segment, start: 0, end: segment.node.data.length }
    : segment;

// A passage's pieces in order: each segment, the block holding its words
// (`segmentBlock`) and the lines it is drawn in, wherever it stands, in the page's tree
// or a shadow tree. What clips a passage's lines, stands a mark over them or tells
// whether a point is on them reads each piece against its own block, since a passage
// runs across blocks and into shadow trees.
export const segmentPieces = (segments: readonly Segment[]) =>
  segments.map((segment) => ({
    segment,
    block: segmentBlock(segment),
    lines: [...rangeOf([measured(segment)]).getClientRects()],
  }));

// Whether a character's box stands on a line after `line`, as lines follow one another
// along the block axis of the writing mode they are set in: down the page, or across
// it from the right or from the left.
const lineBelow = (box: DOMRect, line: DOMRect) => box.top >= line.bottom;
const lineLeft = (box: DOMRect, line: DOMRect) => box.right <= line.left;
const lineRight = (box: DOMRect, line: DOMRect) => box.left >= line.right;
const LINE_AFTER: Record<string, typeof lineBelow> = {
  "vertical-rl": lineLeft,
  "sideways-rl": lineLeft,
  "vertical-lr": lineRight,
  "sideways-lr": lineRight,
};

// Where a passage starts: the first line the browser draws it on. Search and the comment
// box go there, and so does travel to a thread whose passage a landing can't show whole, as
// one taller than the window or running into a shadow stage far below its start. A landing
// there asks whether the whole of that line shows, a panel covering part of it included.
// Words the page draws no box for, as hidden ones, start no line. The line runs on through
// the segments after the first drawn one, as one set in an inline element of its own, until
// a character stands on a line after it, found in each segment by halving it a character's
// box at a time; it stops at a shadow root's edge, since a range is one tree's. A drawing's
// label is one line, taken whole (`measured`).
export function passageStart(segments: readonly Segment[]): Segment[] {
  const drawn = segments.findIndex((segment) =>
    [...rangeOf([segment]).getClientRects()].some((box) => box.width || box.height),
  );
  const at = Math.max(0, drawn);
  const first = segments[at];
  if (!first) return [];
  if (isSVG(first.node.parentElement)) return [measured(first)];
  const character = (segment: Segment, offset: number) =>
    rangeOf([{ ...segment, start: offset, end: offset + 1 }]).getBoundingClientRect();
  const mode = first.node.parentElement
    ? getComputedStyle(first.node.parentElement).writingMode
    : "horizontal-tb";
  const below = LINE_AFTER[mode] ?? lineBelow;
  const line = character(first, first.start);
  // A character the page draws no box for, as a hidden one, stands on no later line.
  const after = (box: DOMRect) => Boolean(box.width || box.height) && below(box, line);
  const root = first.node.getRootNode();
  const start: Segment[] = [];
  for (const segment of segments.slice(at)) {
    const opening = segment === first;
    if (!opening && segment.node.getRootNode() !== root) break;
    if (!opening && segment.end > segment.start)
      if (after(character(segment, segment.start))) break;
    let low = opening ? segment.start + 1 : segment.start;
    for (let high = segment.end; low < high;) {
      const mid = (low + high) >> 1;
      if (after(character(segment, mid))) high = mid;
      else low = mid + 1;
    }
    start.push({ ...segment, end: low });
    if (low < segment.end) break;
  }
  return start;
}

// The lines a passage's words are drawn in, all its pieces' in order.
export const segmentLines = (segments: readonly Segment[]) =>
  segmentPieces(segments).flatMap((piece) => piece.lines);

// The box around them, as `Range.getBoundingClientRect` gives one tree's range: around
// the lines with an area, else the first.
export function segmentsBox(segments: readonly Segment[]) {
  const lines = segmentLines(segments);
  const drawn = lines.filter((line) => line.width || line.height);
  const box = union(drawn.length ? drawn : lines.slice(0, 1));
  return box ? new DOMRect(box.left, box.top, box.width, box.height) : new DOMRect();
}
