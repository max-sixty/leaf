/* Compiled from widget-roots.ts by build/typescript.mjs; edit that file. */ /* The widget that drew a node and where its authored children stand, read off the tree.

   A widget's view draws in its seat's box (`data-lf-seat`, host/widget-seat.js), so the
   widget that drew a node is the element holding the nearest `[data-lf-seat]` over it.
   The climb follows the tree the node stands in, not the one it renders in, so a node an
   outer view places among a nested widget's authored children belongs to the outer widget,
   and one the nested widget's view places in its own box belongs to the nested widget.
   A widget's authored children stand inside the `[data-lf-authored]` container its own
   seat drew, or on the element itself before a seat renders. */
import { composedParentNode } from "../lib/shadow-tree.js";

/** The widget whose view drew `node`, or null where no widget's view did. */
export function drawingWidget(node      )                 {
  for (let at = composedParentNode(node); at; at = composedParentNode(at))
    if (at instanceof Element && at.hasAttribute("data-lf-seat"))
      return at.parentElement;
  return null;
}

/** Where `element`'s authored children stand: the `[data-lf-authored]` container its own
 *  seat drew, else `element` itself. */
export function authoredHolder(element         )          {
  const seat = element.querySelector(":scope > [data-lf-seat]");
  if (seat) {
    for (const candidate of seat.querySelectorAll("[data-lf-authored]")) {
      if (drawingWidget(candidate) === element) return candidate;
    }
  }
  return element.querySelector(":scope > [data-lf-authored]") ?? element;
}
