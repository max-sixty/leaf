/* Compiled from landing.ts by build/typescript.mjs; edit that file. */ /* Leaf's own landing: where a reading place is measured from, and the scroll that
   brings a target clear of the chrome (readings/landing-scroll.ts). */
import { landingBand } from "/runtime/check-api.js";
import { scrollIntoView } from "/runtime/widget-api.js";

/** The top of the page scroller's landing band, below the chrome covering its top
 *  edge. */
export function landingTop()         {
  const page = document.scrollingElement;
  const band = page && landingBand(page);
  if (!band) throw new Error("the page scroller shows no landing band");
  return band.top;
}

/** Bring `target` clear of the panel as a Tab's arrival does, moving nothing where the
 *  user already sees it. */
export function landOn(target         )       {
  scrollIntoView(target, { block: "nearest", behavior: "instant" });
}
