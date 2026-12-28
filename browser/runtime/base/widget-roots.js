/* Compiled from widget-roots.ts by build/typescript.mjs; edit that file. */ /* The widget that drew a node and where its authored children stand, read off the tree.

   Each widget's `<tag>`, which the widget, its loading view or its failure view draws
   (readings/widget-primitives.js, `drawRoot`), carries its Source as a widget's
   (base/ui-marks.js, `isWidgetHost`), so the widget that drew a node is the nearest
   widget host over it without a wrapper element in the DOM.
   The climb follows the tree the node stands in, not the one it renders in, so a node an
   outer view places among a nested widget's authored children belongs to the outer widget,
   and one the nested widget's view places inside its own host belongs to the nested widget.
   A widget's authored children stand inside the `[data-lf-authored]` container its own
   view drew, or directly in `<tag>` where the view places them without one. */
import { composedParentNode } from "../lib/shadow-tree.js";
import { AUTHORED, drawnFrom, isWidgetHost } from "./ui-marks.js";

/** The widget whose view drew `node`, or null where no widget's view did. */
export function drawingWidget(node      )                 {
  for (let at = composedParentNode(node); at; at = composedParentNode(at))
    if (at instanceof Element && isWidgetHost(at)) return at;
  return null;
}

/** The widget whose view drew `node`, a widget's own `<tag>` included. */
export const widgetAt = (node      )                 =>
  node instanceof Element && isWidgetHost(node) ? node : drawingWidget(node);

// A container stands in `root`'s own drawing where no `.lf-ui` chrome or nested widget
// host stands between them, nor an authored child of `root` itself (e.g. `<lf-tab>`
// inside `<lf-tabs>`), which isn't a generated wrapper.
const drawnBy = (container         , root         )          => {
  if (container.classList.contains("lf-ui")) return false;
  for (let at = container.parentElement; at && at !== root; at = at.parentElement) {
    if (at.classList.contains("lf-ui") || isWidgetHost(at)) return false;
    if (at.parentElement === root && !at.hasAttribute("data-lf-gen") && drawnFrom(at))
      return false;
  }
  return true;
};

/** Where `element`'s authored children stand: the `[data-lf-authored]` container its own
 *  view drew, else `element` itself. The browser's query finds the candidates, so a
 *  drawing as large as the page, such as a long document's lines, costs no script per
 *  element it holds. */
export function authoredHolder(element         )          {
  for (const container of element.querySelectorAll(
    `[${AUTHORED}]:not([${AUTHORED}="text"])`,
  ))
    if (drawnBy(container, element)) return container;
  return element;
}
