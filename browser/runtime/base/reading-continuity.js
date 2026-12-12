/* Compiled from reading-continuity.ts by build/typescript.mjs; edit that file. */ /* Whether the reader has continuously seen this document's current layout.

   A hidden document breaks continuity; keyboard blur does not, since a reader can
   still see a page beside another window. Returning reveals the current reading and
   the first refreshed reading, even though both are geometrically on screen. The
   state feed closes that return after presentation (or an unchanged freshness answer).
   Each absence has a number, so an older request can't close a later absence. This is
   disposable browser view state, never an application fact or a logged gesture.

   One atom in the document's registry holds it, fed by `visibilitychange` as Effect's
   own `windowFocusSignal` is; the functions below read and write it for code outside
   Effect UI's tree. */

import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "./effect-runtime.js";








const hidden = () => document.visibilityState === "hidden";
const continuous = ({ absence, hidden }                   ) =>
  !hidden && absence === null;

const continuityAtom = Atom.writable(
  (get)                    => {
    const onVisibility = () => {
      const now = get.self                   ();
      if (now._tag === "None") return;
      const absences = now.value.absences + (hidden() ? 1 : 0);
      get.setSelf                   ({
        absence: hidden() ? absences : now.value.absence,
        absences,
        hidden: hidden(),
      });
    };
    document.addEventListener("visibilitychange", onVisibility);
    get.addFinalizer(() =>
      document.removeEventListener("visibilitychange", onVisibility),
    );
    return { absence: hidden() ? 0 : null, absences: 0, hidden: hidden() };
  },
  (ctx, value                   ) => ctx.setSelf(value),
).pipe(Atom.keepAlive);
const continuousAtom = Atom.make((get) => continuous(get(continuityAtom)));

// Mounted with the module, so an absence before anything reads it still counts.
documentRuntime.registry.mount(continuityAtom);
const continuity = () => documentRuntime.registry.get(continuityAtom);

export const readingIsContinuous = () => continuous(continuity());

/** Subscribe to changes in whether the reader has continuously seen the current layout. */
export const watchReadingContinuity = (listener                               ) =>
  documentRuntime.registry.subscribe(continuousAtom, listener);

/** The absence a return from it closes, or null where the reading is continuous. */
export const readingReturn = () => continuity().absence;

/** Close the return `returned` names, unless the page is hidden or a later absence has
 *  begun since. */
export function completeReadingReturn(returned               ) {
  documentRuntime.registry.update(continuityAtom, (now) =>
    returned === null || returned !== now.absence || now.hidden
      ? now
      : { ...now, absence: null },
  );
}
