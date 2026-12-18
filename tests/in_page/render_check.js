/* Compiled from render_check.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/test_render_check.py and its journeys namesake do inside the
   page. */
import { capturePlace, placeNode, readingRegions } from "/runtime/check-api.js";

const scrollers = () =>
  new Set([
    document.scrollingElement ?? document.documentElement,
    ...readingRegions().map((region) => region.body),
  ]);

/** Scroll the page and every reading region to its start. */
export function scrollToStart()       {
  for (const box of scrollers()) box.scrollTo({ left: 0, top: 0, behavior: "instant" });
}

/** Where the page (`$page`) and each reading region, by its id, stand scrolled, as
 *  `[left, top]`. */
export function scrollPositions()                                   {
  const position = (box         )                   => [box.scrollLeft, box.scrollTop];
  return Object.fromEntries([
    ["$page", position(document.scrollingElement ?? document.documentElement)],
    ...readingRegions().map((region) => [region.id, position(region.body)]),
  ]);
}

let place              = null;

/** Note the node the page's place stands at now, the words at its landing edge
 *  (readings/reading-place.ts), for `placeShown` and `placeWords`; false where the page
 *  holds no place. */
export function notePlace()          {
  const captured = capturePlace();
  place = captured && placeNode(captured);
  return place !== null;
}

/** Whether the node `notePlace` noted shows in the window. */
export function placeShown()          {
  if (!place) throw new Error("no place was noted");
  const range = document.createRange();
  range.selectNode(place);
  const { top, bottom } = range.getBoundingClientRect();
  return bottom > 0 && top < innerHeight;
}

/** The first words of the node `notePlace` noted. */
export function placeWords()         {
  if (!place) throw new Error("no place was noted");
  return (place.textContent ?? "").trim().slice(0, 60);
}
