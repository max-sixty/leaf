/* Composed-tree climbing across open shadow roots, shared by widgets and the runtime.
   Full shadow-tree traversal and native-layer or visibility predicates stay private to
   the runtime (shared/shadow-tree.js). */
import { shadowHost } from "../shared/shadow-host.js";

/** The parent element, crossing a shadow root's boundary on the way up: the ordinary
 *  parent within a tree, and the host where a tree runs out. */
export const upFrom = (node: Node | null | undefined): Element | null =>
  node?.parentElement ?? shadowHost(node?.getRootNode());

/** What stands for `node` in the tree `root` roots (a Document or a ShadowRoot): the node
 *  itself when it is in that tree, else the host of the shadow tree holding it, climbed
 *  out until one is. Null when detached or outside `root`. */
export const hostIn = <N extends Node>(
  node: N | null | undefined,
  root: Node,
): N | Element | null => {
  let at: N | Element | null = node ?? null;
  while (at && at.getRootNode() !== root) at = shadowHost(at.getRootNode());
  return at;
};

/** Whether `node` is inside `root`, or `root` itself, climbing across shadow boundaries. */
export const isWithin = (
  node: Node | null | undefined,
  root: Node | null | undefined,
): boolean => {
  for (let at = node; at; at = at.parentNode ?? shadowHost(at))
    if (at === root) return true;
  return false;
};
