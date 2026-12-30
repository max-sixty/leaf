/* The elements at or under a root that a selector matches, the root first where it
   matches, then the rest in tree order. Every pass over arriving markup reads the root
   too, since a live revision that rewrote one element brings that element as the root. */
import { isElement } from "../shared/shadow-tree.js";

export const elementsIn = (
  root: Document | DocumentFragment | Element,
  selector: string,
): Element[] => [
  ...(isElement(root) && root.matches(selector) ? [root] : []),
  ...root.querySelectorAll(selector),
];
