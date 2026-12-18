/* The marks a gesture or the user's place puts on a box of the page: the Alt aim, the
 * margin trace, the proxy ring, and the stamp on the decision the user stands in, which
 * draws nothing of its own (`paintLocation`).
 *
 * Each is an attribute on the box it marks (base/page-paint.js, `RUNTIME_PAINT_ATTRIBUTE`),
 * and the box draws the mark itself, as its own outline, or as its border image where
 * the mark reaches over a list marker (element-marks.css). So the mark moves with the box
 * through every scroll, transform and layout change in every engine, passes under what
 * the page stacks over the box, and needs no placement here. Only the design label, which names what the
 * aim marks, stands in Leaf's chrome beside the box (`labelAim`). Persistent
 * annotations mark their boxes through their own optional painter. */

import { nextRender } from "../lib/frame-pass.js";
import { move } from "../dom/dom-move.js";
import { keeps, keepsOnEach } from "../lib/keeps.js";
import {
  drawnMarkBox,
  inkedBox,
  markedParts,
  readMarkRoom,
  shownParts,
} from "../dom/geometry.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { placement, standAt, standBox } from "./target-paint-geometry.js";
import { inChrome } from "../base/ui-marks.js";
import type { PaintStand, Placement } from "./target-paint-geometry.js";
import type { Box } from "../base/box.js";

// One mark: an attribute on what it marks at a time (base/page-paint.js), which is each box
// the element's marks stand on (`markedParts`), or the boxes `boxesOf` names, so an
// element with no box of its own, such as a section styled `display: contents`, is
// marked on the boxes it shows. Its value says whose the mark is where that colours it.
// A layout change can replace those boxes, so `refresh` reads them again.
function markOne(
  attribute: string,
  boxesOf: (element: Element) => Element[] = markedParts,
) {
  let target: Element | null = null;
  let whose = "";
  const paint = keepsOnEach(attribute);
  function draw() {
    const boxes = target?.isConnected ? boxesOf(target) : [];
    const room = readMarkRoom(boxes);
    paint(new Map(boxes.map((box) => [box, whose])));
    room();
  }
  return {
    mark(element: Element | null, value = "") {
      target = element;
      whose = value;
      draw();
    },
    refresh: () => target && draw(),
    marks: () => target,
  };
}

const aimMark = markOne(RUNTIME_PAINT_ATTRIBUTE.aimed);
const traceMark = markOne(RUNTIME_PAINT_ATTRIBUTE.traced);
const proxyMark = markOne(RUNTIME_PAINT_ATTRIBUTE.proxied);

// The aim's last placement, which the label at its corner is written from (`labelAim`).
let aimed: { placed: Placement & { shown: Box }; surface: Element } | null = null;

export function clearAim() {
  aimed = null;
  aimMark.mark(null);
}

// The aim marks `surface`, the element itself where nothing draws it for it, as a
// comment's mark does (annotations/comment-marks.js). Answers the box it shows, or null where none of
// it shows.
export function paintAim(element: Element | null, surface?: Element | null) {
  surface ??= element;
  const placed = element && surface && placement(surface, inChrome(element));
  if (!surface || !placed?.shown) {
    clearAim();
    return null;
  }
  aimMark.mark(surface);
  aimed = { placed: { ...placed, shown: placed.shown }, surface };
  return placed.shown;
}

// Stands `node`, a label naming what the aim marks, at the box's top-left corner: above
// it, clear of the mark, where the window and the frames cutting the box leave room,
// inside it otherwise, and inside the corner of what shows where a cut hides the box's
// own. It stands in the plane the scrolls carry that corner in, so a scroll carries it
// with what it names.
export function labelAim(labelStand: PaintStand, node: HTMLElement) {
  if (!aimed) return;
  const {
    placed,
    placed: { rect, shown, levels },
    surface,
  } = aimed;
  // The label stands on the ring the aim draws at the box's top (dom/geometry.js,
  // `drawnMarkBox`), and at the start of what the box draws (`inkedBox`), over a list
  // marker beside it.
  const room = Math.max(0, rect.top - (drawnMarkBox(surface) ?? rect).top);
  const reach = Math.max(0, rect.left - (inkedBox(surface) ?? rect).left);
  // The label stacks with what it names: over the chrome's surfaces where the aimed
  // item stands in one, as a widget in a reply does.
  keeps(labelStand.root, "data-lf-paint-plane", inChrome(surface) ? "chrome" : "page");
  const stood = standAt(labelStand, placed);
  const above = shown.top - node.offsetHeight - room;
  // The frames cut the label too, so the room above is what every band leaves.
  const clear = Math.max(
    0,
    ...levels.filter(({ axes }) => axes.y).map(({ band }) => band.top),
  );
  const cutTop = shown.top > rect.top;
  const at = {
    left: Math.max(2, shown.left > rect.left ? shown.left : shown.left - reach),
    top: !cutTop && above >= clear ? above : shown.top + 2,
  };
  // The level whose band is the edge that cut the corner, the top's before the left's.
  const cut = cutTop
    ? labelStand.frames.findLast(
        ({ level: { axes, band } }) => axes.y && band.top === shown.top,
      )
    : shown.left > rect.left
      ? labelStand.frames.findLast(
          ({ level: { axes, band } }) => axes.x && band.left === shown.left,
        )
      : undefined;
  if (cut) {
    const {
      frame,
      level: { band },
    } = cut;
    if (node.parentElement !== frame) move(frame, node, null);
    standBox(node, at, { anchored: false, origin: { x: band.left, y: band.top } });
    return;
  }
  if (node.parentElement !== labelStand.carrier) move(labelStand.carrier, node, null);
  standBox(node, at, stood, stood.anchor, stood.at);
}

// The margin's trace, a comment's where its entry stands for a thread or a draft, which
// wears the comment's violet (element-marks.css).
export function paintTrace(
  element: Element | null,
  surface: Element | null = element,
  comment = false,
) {
  traceMark.mark(
    element && surface?.isConnected ? surface : null,
    comment ? "comment" : "",
  );
}

const proxyOwners = new Map<string, Element>();
export function paintProxyRing(
  owner: string,
  element: Element | null,
  surface: Element | null = element,
) {
  proxyOwners.delete(owner);
  if (element && surface?.isConnected) proxyOwners.set(owner, surface);
  let active: Element | null = null;
  for (const [key, box] of proxyOwners) {
    if (box.isConnected) active = box;
    else proxyOwners.delete(key);
  }
  proxyMark.mark(active);
}

// The decision the user stands in, and each box it shows through.
const decisionBoxes = (element: Element) => [element, ...shownParts(element)];
// `data-lf-question` stamps the decision without drawing a ring of its own, so what
// reads it, such as a landing's scroll clearance (element-marks.css), finds the decision.
const paintDecision = keepsOnEach(RUNTIME_PAINT_ATTRIBUTE.question);

// Stamps `element`, the decision the user stands in (records/questions/view.js, `markHere`),
// or none. Keyboard focus, explicit travel arrivals, and the widget's live key badges carry
// the visual cue without a separate enclosing location ring.
export function paintLocation(element: Element | null) {
  paintDecision(
    new Map(element ? decisionBoxes(element).map((box) => [box, "1"]) : []),
  );
}

// Layout can change which boxes a marked element shows through.
let refreshFrame = 0;
export function geometryChanged() {
  if (refreshFrame) return;
  refreshFrame = nextRender(() => {
    refreshFrame = 0;
    for (const mark of [aimMark, traceMark, proxyMark]) mark.refresh();
  });
}
