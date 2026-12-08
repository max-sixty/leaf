/* Compiled from widget-roots.ts by build/typescript.mjs; edit that file. */ /* The widget that drew a node and where its authored children stand, read off the tree.

   Each mounted widget host (`Seat` in host/widget-seat.js or portable custom element in
   effect-widget.js) registers its `<tag>` element here, so the widget that drew a node
   is the nearest registered widget host over it without a wrapper element in the DOM.
   The climb follows the tree the node stands in, not the one it renders in, so a node an
   outer view places among a nested widget's authored children belongs to the outer widget,
   and one the nested widget's view places inside its own host belongs to the nested widget.
   A widget's authored children stand inside the `[data-lf-authored]` container its own
   view drew, or directly in `<tag>` where the view places them without one. */
import { composedParentNode } from "../lib/shadow-tree.js";
import { isWidgetHost } from "./ui-marks.js";

/** The widget whose view drew `node`, or null where no widget's view did. */
export function drawingWidget(node      )                 {
  for (let at = composedParentNode(node); at; at = composedParentNode(at))
    if (at instanceof Element && isWidgetHost(at)) return at;
  return null;
}

const findAuthoredContainer = (parent         , root         )                 => {
  for (const child of parent.children) {
    if (child.classList.contains("lf-ui")) continue;
    if (
      child.hasAttribute("data-lf-authored") &&
      child.getAttribute("data-lf-authored") !== "text"
    )
      return child;
    if (isWidgetHost(child)) continue;
    // Skip authored subtrees directly under `root` (e.g. `<lf-part>` inside `<lf-parts>`):
    // only descend into generated wrappers or unmarked containers without `lfSourceNode`.
    if (
      parent !== root ||
      child.hasAttribute("data-lf-gen") ||
      !("lfSourceNode" in child)
    ) {
      const found = findAuthoredContainer(child, root);
      if (found) return found;
    }
  }
  return null;
};

/** Where `element`'s authored children stand: the `[data-lf-authored]` container its own
 *  view drew, else `element` itself. */
export function authoredHolder(element         )          {
  return findAuthoredContainer(element, element) ?? element;
}
