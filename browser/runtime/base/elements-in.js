/* Compiled from elements-in.ts by build/typescript.mjs; edit that file. */ /* The elements at or under a root that a selector matches, the root first where it
   matches, then the rest in tree order. Every pass over arriving markup reads the root
   too, since a live revision that rewrote one element brings that element as the root. */
import { isElement } from "../lib/shadow-tree.js";

export const elementsIn = (
  root                                       ,
  selector        ,
)            => [
  ...(isElement(root) && root.matches(selector) ? [root] : []),
  ...root.querySelectorAll(selector),
];
