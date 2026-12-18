/* Compiled from render_diff_controls.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/test_render_diff_controls.py does inside the page. */
import { getService, PageNavigation } from "/runtime/check-api.js";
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
