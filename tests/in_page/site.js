/* Compiled from site.ts by build/typescript.mjs; edit that file. */ /* What tests/journeys/test_site.py reads inside the page. */
import { effectiveScroller, unconcealedReadingRegions } from "/runtime/check-api.js";

/** Whether a workspace example's reading regions each scroll on their own: the page
 *  itself has nothing to scroll, and every region in the workspace scrolls in a box of
 *  the workspace's that scrolls. */
export function workspaceRegionsScrollAlone()          {
  const page = document.documentElement;
  const main = document.querySelector("body > main.layout-workspace");
  if (!main) return false;
  const regions = unconcealedReadingRegions().filter((region) =>
    main.contains(region.host),
  );
  return (
    page.scrollHeight === page.clientHeight &&
    regions.length > 0 &&
    regions.every((region) => {
      const scroller = effectiveScroller(region);
      return main.contains(scroller) && getComputedStyle(scroller).overflowY === "auto";
    })
  );
}
