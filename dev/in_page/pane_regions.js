/* Compiled from pane_regions.ts by build/typescript.mjs; edit that file. */ /* A served workspace's regions, as the runtime's reading-region inventory
   (readings/reading-regions.js) holds them, and the region each Tab press puts focus
   in, which dev/ts/commands/_eval/pane-readings.ts measures for a live judge. */
import {
  readingRegionFor,
  readingRegions,
  regionScrollBehavior,
  shownRegionBounds,
} from "/runtime/check-api.js";

/** The regions Leaf scrolls inside a `layout-workspace` shown now: each one's box, the
 *  region it stands inside, whether it owns its scroll container, and roughly how many
 *  of its own screens it holds. */
export function regions() {
  const workspaces = [...document.querySelectorAll(".layout-workspace")].filter((box) =>
    box.checkVisibility(),
  );
  if (!workspaces.length) return { workspace: false, regions: [] };
  const label = (host         ) =>
    host.getAttribute("label") ||
    host.getAttribute("aria-label") ||
    host.querySelector("h1, h2, h3, h4, summary")?.textContent.trim().slice(0, 60) ||
    host.id ||
    host.localName;
  const regions = readingRegions()
    .filter((region) => workspaces.some((box) => box.contains(region.host)))
    .flatMap((region) => {
      const bounds = shownRegionBounds(region);
      if (!bounds || bounds.right - bounds.left < 1 || bounds.bottom - bounds.top < 1)
        return [];
      const { body } = region;
      const bounded = regionScrollBehavior(region) === "bounded";
      return [
        {
          id: region.id,
          label: label(region.host),
          inside: readingRegionFor(region.host.parentNode)?.id ?? null,
          box: [
            bounds.left,
            bounds.top,
            bounds.right - bounds.left,
            bounds.bottom - bounds.top,
          ].map(Math.round),
          scroll: bounded ? "own" : "carried",
          screens: bounded
            ? Math.round((body.scrollHeight / body.clientHeight) * 10) / 10
            : null,
        },
      ];
    });
  return {
    workspace: true,
    window: [innerWidth, innerHeight],
    page_scrolls:
      (document.scrollingElement ?? document.documentElement).scrollHeight >
      innerHeight + 1,
    regions,
  };
}

// Each element focus has stood on, in the order Tab reached it.
const stops            = [];

/** The region focus stands in now, and whether focus is back on the first element it
 *  stood on, so a walk of Tab presses has seen every stop. */
export function focusedRegion()                                              {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  if (!el || el === document.body) return { region: null, wrapped: false };
  const wrapped = stops.length > 1 && stops[0] === el;
  stops.push(el);
  return { region: readingRegionFor(el)?.id ?? null, wrapped };
}
