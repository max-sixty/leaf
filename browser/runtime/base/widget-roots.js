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

// Where a widget's view placed each of its author's children, by its place among them.
const placements = new WeakMap                            ();
let hearPlacing                            = () => {};

/** Where `widget`'s view placed each of its author's children it places, by the child's
 *  place among them, or undefined where its view places none. */
export const placedChildren = (
  widget         ,
)                                        => placements.get(widget);

// The nodes Leaf puts among an element's or an outlet's children that no author wrote:
// a seat's box, a failure box, a quiet word. Told by identity, since an author's node
// may be marked generated too, as a playground's output is once a script writes it.
const leafBoxes = new WeakSet      ();
/** Note `node` as one Leaf put among the author's children. */
export const putBox = (node      ) => void leafBoxes.add(node);
/** Whether Leaf put `node` among the author's children (`putBox`). */
export const isLeafBox = (node      ) => leafBoxes.has(node);

/** Note where `widget`'s view now places some of its author's children: `drop`, the
 *  places it placed before and places no longer, and `nodes`, each place it places and
 *  the node standing there. */
export function placeChildren(
  widget         ,
  drop                   ,
  nodes                           ,
) {
  let placed = placements.get(widget);
  if (!placed) placements.set(widget, (placed = new Map()));
  for (const place of drop) placed.delete(place);
  for (const [place, node] of nodes) placed.set(place, node);
  if (!placed.size) placements.delete(widget);
  hearPlacing(widget);
}

/** Hear each widget whose view placed its author's children anew. */
export const hearPlacements = (hear                           ) =>
  void (hearPlacing = hear);

/** The widget whose view drew `node`, or null where no widget's view did. */
export function drawingWidget(node      )                 {
  for (let at = composedParentNode(node); at; at = composedParentNode(at)) {
    const widget = roots.get(at);
    if (widget) return widget;
  }
  return null;
}
