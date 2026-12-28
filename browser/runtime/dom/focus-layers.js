/* Compiled from focus-layers.ts by build/typescript.mjs; edit that file. */ /* The layer's record of who opened it (`openLayer`, `openerOf`), landing the user on the
   page as a whole (`releaseFocus`), and what each landing on the page and each let-go
   tells its readers (`onLanding`, `onLetGo`). readings/let-go.js decides where the user
   lands beside what they were reading. */
import { documentRuntime } from "../base/effect-runtime.js";
import { createStateAtom, readAtom,                   } from "../base/state-atom.js";
import { arriveWhereFocusIs, focusDestination, focused } from "./focus.js";

// Where a layer hands the user back when it closes: the control they had focused as it
// opened, or the one its opener names, as a menu row's door. Recorded once at the opening
// (`openLayer`) and read by the close (`openerOf`), so no layer keeps its own record.
// The body is nowhere, so a layer opened from it hands back nothing and lets go.
const openers = new WeakMap                        ();
export function openLayer(layer        , opener                 = focused(readAtom)) {
  openers.set(layer, opener && opener !== document.body ? opener : null);
}
export const openerOf = (layer        ) => openers.get(layer) ?? null;

// Where the last landing on the page took the user: the block Tab now starts from, or the
// body. And what the last let-go left them beside. Each write is a new object, so readers
// hear a landing on the same node again: within the call, or as an open batch commits, as
// where a door puts its view away (panel/panel-nav.js, `openDoor`).

const landing = createStateAtom       (null);
const lettingGo = createStateAtom       (null);
export const landedAt = (at         ) => landing.set(new WeakRef(at));
export const letGoOf = (from         ) => lettingGo.set(new WeakRef(from));
const hears =
  ({ atom }                     ) =>
  (read                          ) =>
    documentRuntime.registry.subscribe(atom, (at) => {
      try {
        read(at .deref() );
      } catch (error) {
        reportError(error);
      }
    });
/** Hears where each landing on the page takes the user, which names where they read
 *  though they stand at nothing (readings/reading-regions.js, `actedAt`). */
export const onLanding = hears(landing);
/** Hears what each let-go leaves the user beside, once its landing is done
 *  (records/walks.js, `walkOrigin`). */
export const onLetGo = hears(lettingGo);

// The top of the document, for a page nobody has read yet, or one whose view holds nothing
// to land on. Focus and then blur, as `landAtReading` does (readings/let-go.js). The body
// is lent a stop for the one focus that moves the starting point to the top. With a stop of
// its own it would be the focusable ancestor of every word, so a click on a pane's words
// would focus it, and Space, PageDown and the arrows would scroll the page rather than the
// pane.
export function releaseFocus() {
  leaveFocus();
  landedAt(document.body);
}
/** The same pair with no landing, for a hand-back still waiting for its place. */
export function leaveFocus() {
  focusDestination(document.body, "move");
  document.body.blur();
  arriveWhereFocusIs();
}
