/* Compiled from target-paint.ts by build/typescript.mjs; edit that file. */ /* The marks a gesture or the user's place puts on a box of the page: the Alt aim, the
 * margin trace, the proxy ring, and the stamp on the decision the user stands in, which
 * draws nothing of its own (`paintLocation`).
 *
 * Each is an attribute on the box it marks (base/page-paint.js, `RUNTIME_PAINT_ATTRIBUTE`),
 * and the box draws the mark itself, as its own outline, or as its border image where
 * the mark reaches over a list marker (element-marks.css). So the mark moves with the box
 * through every scroll, transform and layout change in every engine, passes under what
 * the page stacks over the box, and needs no placement here. Only the design label, which
 * names what the aim marks, stands in Leaf's chrome beside the box, from the aim's
 * placement (`paintAim`; annotations/design.js, `AimLabel`). Persistent annotations mark
 * their boxes through their own optional painter. */

import { nextRender } from "../lib/frame-pass.js";
import { keepsOnEach } from "../lib/keeps.js";
import { markedParts, readMarkRoom, shownParts } from "../dom/geometry.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { placement } from "./target-paint-geometry.js";
import { inChrome } from "../base/ui-marks.js";



// One mark: an attribute on what it marks at a time (base/page-paint.js), which is each box
// the element's marks stand on (`markedParts`), or the boxes `boxesOf` names, so an
// element with no box of its own, such as a section styled `display: contents`, is
// marked on the boxes it shows. Its value says whose the mark is where that colours it.
// A layout change can replace those boxes, so `refresh` reads them again.
function markOne(
  attribute        ,
  boxesOf                                  = markedParts,
) {
  let target                 = null;
  let whose = "";
  const paint = keepsOnEach(attribute);
  function draw() {
    const boxes = target?.isConnected ? boxesOf(target) : [];
    const room = readMarkRoom(boxes);
    paint(new Map(boxes.map((box) => [box, whose])));
    room();
  }
  return {
    mark(element                , value = "") {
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

/** Where the aim stands: its placement over the box it marks, a part of which shows. */


/** Where the aim over `element` stands: over `surface`, or the element itself where
 *  nothing draws it for it, as a comment's mark does (annotations/comment-marks.js). Null
 *  where none of it shows. */
export function aimPlacement(
  element         ,
  surface                 ,
)                      {
  const placed = placement(surface ?? element, inChrome(element));
  return placed.shown ? { ...placed, shown: placed.shown } : null;
}
/** Marks where the aim stands, or nothing. */
export const paintAim = (placed                     ) =>
  aimMark.mark(placed?.surface ?? null);

// The margin's trace, a comment's where its entry stands for a thread or a draft, which
// wears the comment's violet (element-marks.css).
export function paintTrace(
  element                ,
  surface                 = element,
  comment = false,
) {
  traceMark.mark(
    element && surface?.isConnected ? surface : null,
    comment ? "comment" : "",
  );
}

const proxyOwners = new Map                 ();
export function paintProxyRing(
  owner        ,
  element                ,
  surface                 = element,
) {
  proxyOwners.delete(owner);
  if (element && surface?.isConnected) proxyOwners.set(owner, surface);
  let active                 = null;
  for (const [key, box] of proxyOwners) {
    if (box.isConnected) active = box;
    else proxyOwners.delete(key);
  }
  proxyMark.mark(active);
}

// The decision the user stands in, and each box it shows through.
const decisionBoxes = (element         ) => [element, ...shownParts(element)];
// `data-lf-in-question` stamps the decision without drawing a ring of its own, so what
// reads it, such as a landing's scroll clearance (element-marks.css), finds the decision.
const paintDecision = keepsOnEach(RUNTIME_PAINT_ATTRIBUTE.inQuestion);

// Stamps `element`, the decision the user stands in (features/question-view.js,
// `stampQuestionHere`), or none. Keyboard focus, explicit travel arrivals, and the
// widget's live key badges carry the visual cue without a separate enclosing location
// ring.
export function paintLocation(element                ) {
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
