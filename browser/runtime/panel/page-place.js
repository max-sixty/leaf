/* Compiled from page-place.ts by build/typescript.mjs; edit that file. */ /* Where the user stood on the page before stepping into the floating panel
   (records/walks.ts, `pagePlace`). It is still where they are on the page while they
   stand in the panel, and a row's command that acts on that place gets it back. */
import { onCurrentLocation } from "../dom/focus.js";
import { pressRecords } from "../dom/press.js";
import { readPlace } from "../records/history.js";
import { pagePlace } from "../records/walks.js";
import { inPanel, underPanel } from "./panel-nodes.js";

export const placeBefore = () => pagePlace.peek()?.held ?? null;
const keep = (at                 ) =>
  pagePlace.set({ held: readPlace(at ?? undefined), stands: inPanel });

// A press is read before it moves focus, which may put away what held the place, and
// the focus it moves keeps what was read.
const fromThePage = pressRecords         ();
/** A press on the panel, or on its Leaf icon in a page's seat, before it moves focus. */
export function keepPlaceFrom(event              ) {
  if (inPanel()) return;
  keep();
  fromThePage.keep(event, true);
}

/** Follows the user stepping into the panel while its box `host` stands. */
export function followPagePlace(host             ) {
  host.addEventListener("pointerdown", keepPlaceFrom, true);
  // Stepping in from nowhere holds no place. A row the panel just took away came from
  // the panel, though it is no longer under it, and changes nothing.
  const stop = onCurrentLocation((node, _cause, left) => {
    if (!underPanel(node)) return;
    if (!left && !fromThePage.kept()) pagePlace.set(null);
    else if (left?.isConnected && !underPanel(left)) keep(left);
  });
  return () => {
    stop();
    host.removeEventListener("pointerdown", keepPlaceFrom, true);
    pagePlace.set(null);
  };
}
