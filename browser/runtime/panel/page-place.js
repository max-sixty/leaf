/* Compiled from page-place.ts by build/typescript.mjs; edit that file. */ /* Where the reader stood on the page before stepping into the floating panel, which a
   row's command that acts on that place gets back (records/history.js, `readPlace`). It is
   still where they are on the page while they stand in the panel
   (records/current-target.js, `holdPagePlace`). */
import { onCurrentLocation } from "../dom/focus.js";
import { pressRecords } from "../dom/press.js";
import { holdPagePlace } from "../records/current-target.js";
import { readPlace } from "../records/history.js";
import { inPanel, underPanel } from "./panel-nodes.js";

let held                                      = null;
export const placeBefore = () => held;

// A press reads it before the press moves focus, which may put away what held it, and
// the focus that press moves, a finger's included, which lands only after its release,
// keeps it (dom/press.js, `pressing`).
const fromThePage = pressRecords         ();
/** A press on the panel, or on its Leaf icon in a page's seat, before it moves focus. */
export function keepPlaceFrom(event              ) {
  if (inPanel()) return;
  held = readPlace();
  fromThePage.keep(event, true);
}

/** Follows the user stepping into the panel while its box `host` stands. */
export function followPagePlace(host             ) {
  host.addEventListener("pointerdown", keepPlaceFrom, true);
  holdPagePlace(() => (inPanel() ? held : null));
  // Stepping in from the page holds where the user was, and from nowhere holds no
  // place. A row the panel just took away, as a pressed menu row hands the user to the
  // Leaf icon, is no longer under the panel but came from it, and holds nothing.
  const stop = onCurrentLocation((node, _cause, left) => {
    if (!underPanel(node)) return;
    if (!left && !fromThePage.kept()) held = null;
    else if (left?.isConnected && !underPanel(left)) held = readPlace(left);
  });
  return () => {
    stop();
    host.removeEventListener("pointerdown", keepPlaceFrom, true);
    holdPagePlace(() => null);
  };
}
