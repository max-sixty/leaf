/* Compiled from render_diff_controls.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/render-diff-controls.spec.ts does inside the page. */
import { getService, PageNavigation } from "/runtime/check-api.js";
import { LAYOUT } from "/runtime/lib/widget-events.js";
import { beforeLandingFrame } from "./landing.js";

let arrival                              = null;

/** Before the next trip's first frame, take the user in a microtask to the datum
 *  `datum` the file tree `#files` draws, as a press on its row does
 *  (`navigateToDatum`); `datumArrival` says whether it arrived. */
export function goToDatumBeforeLanding(datum        )       {
  arrival = null;
  beforeLandingFrame(() =>
    queueMicrotask(async () => {
      const arrived = await getService(PageNavigation).navigateToDatum(
        { id: "files", tag: "lf-file-tree", scope: { kind: "page" } },
        "for",
        datum,
      );
      arrival = arrived ? "arrived" : "missed";
    }),
  );
}

/** Whether the trip `goToDatumBeforeLanding` armed reached its datum, or null while it
 *  hasn't ended. */
export function datumArrival()                              {
  return arrival;
}

let layouts = 0;

/** Count each time `diff`, or anything in it, says its layout changed (`LAYOUT`) from
 *  here on, for `layoutsSaid`. */
export function countLayouts(diff         )       {
  layouts = 0;
  diff.addEventListener(LAYOUT, () => layouts++);
}

/** How many times the diff `countLayouts` counts for has said its layout changed. */
export function layoutsSaid()         {
  return layouts;
}
