/* Compiled from revealing.ts by build/typescript.mjs; edit that file. */ /* Leaf bringing an element into view as a trip to a comment's anchor or a search match
   does (dom/widget-elements.ts, `reveal`), opening the tab, card or disclosure that
   holds it. */
import { reveal } from "/runtime/check-api.js";
import { retainUserIntent } from "/runtime/widget-api.js";

/** Reveal `target` while the user hasn't moved on since the call, and wait until each
 *  view that opened for it has settled. */
export async function revealHeld(target         )                {
  await reveal(target, retainUserIntent()).ready;
}
