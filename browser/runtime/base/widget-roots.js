/* Compiled from widget-roots.ts by build/typescript.mjs; edit that file. */ /* The nodes a widget's view draws into, its light or shadow box, each beside
   the widget whose view it is (effect-widget.js), so the widget that drew a node can be
   read off the tree. The climb follows the tree the node stands in, not the one it
   renders in, so a node an outer view places among a nested widget's authored children
   is the outer widget's, though it shows through the nested one's slot. A node the
   nested widget's view moves into its own box, as an `Outlet` places authored nodes,
   counts as the nested widget's from then on. It loads in any document, as the adapter
   does.

   A widget whose view places every child the author wrote in one outlet (`authored`,
   effect-widget.js) holds them there for as long as its root stands, so a revision
   that edits inside those children finds them in the outlet (`authoredHolder`,
   features/version-patch.js). */
import { composedParentNode } from "../lib/shadow-tree.js";

const roots = new WeakMap               ();
const holders = new WeakMap                  ();

/** Note that `widget`'s view draws into `root`. */
export const drawsInto = (root      , widget         ) => void roots.set(root, widget);

/** Note that `widget`'s view holds the children its author wrote in `outlet`, or, given
 *  null, that it holds them no longer. */
export const holdsAuthored = (widget         , outlet                ) =>
  void (outlet ? holders.set(widget, outlet) : holders.delete(widget));

/** Where `element`'s authored children stand: the outlet its widget's view holds them
 *  in, else the element itself. */
export const authoredHolder = (element         )          =>
  holders.get(element) ?? element;

/** The widget whose view drew `node`, or null where no widget's view did. */
export function drawingWidget(node      )                 {
  for (let at = composedParentNode(node); at; at = composedParentNode(at)) {
    const widget = roots.get(at);
    if (widget) return widget;
  }
  return null;
}
