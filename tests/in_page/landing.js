/* Compiled from landing.ts by build/typescript.mjs; edit that file. */ /* Leaf's own landing: the scroll that brings a target clear of the chrome
   (readings/landing-scroll.ts). */
import { scrollIntoView } from "/runtime/widget-api.js";

/** Bring `target` clear of the panel as a Tab's arrival does, moving nothing where the
 *  user already sees it. */
export function landOn(target         )       {
  scrollIntoView(target, { block: "nearest", behavior: "instant" });
}
