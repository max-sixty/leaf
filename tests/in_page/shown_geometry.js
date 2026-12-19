/* Compiled from shown_geometry.ts by build/typescript.mjs; edit that file. */ /* What of an element the user sees (dom/geometry.ts): the part of it on screen, clear of
   anything stuck over it, and the band its scroller shows. */
import { shownBand, shownRect, visibleBand } from "/runtime/check-api.js";

/** The top of the part of `target` the user sees, clear of a box stuck over it
 *  (`shownRect`), or null where none of it shows. */
export function shownTop(target         )                {
  return shownRect(target, new Map())?.top ?? null;
}

/** The top of the band the page's scroller shows `target` in, below anything that
 *  stands stuck over it there (`visibleBand`). */
export function visibleBandTop(target         )                {
  const scroller = document.scrollingElement ?? document.documentElement;
  return visibleBand(scroller, target)?.top ?? null;
}

/** The top of the band `box` shows of what it scrolls (`shownBand`). */
export function shownBandTop(box         )                {
  return shownBand(box)?.top ?? null;
}
