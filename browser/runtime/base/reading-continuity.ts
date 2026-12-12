/* Whether the reader has continuously seen this document's current layout.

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

type ReadingContinuity = {
  // The absence a return is closing, or null while the reader has seen every reading.
  readonly absence: number | null;
  readonly absences: number;
  readonly hidden: boolean;
};

const hidden = () => document.visibilityState === "hidden";
const continuous = ({ absence, hidden }: ReadingContinuity) =>
  !hidden && absence === null;

const continuityAtom = Atom.writable(
  (get): ReadingContinuity => {
    const onVisibility = () => {
      const now = get.self<ReadingContinuity>();
      if (now._tag === "None") return;
      const absences = now.value.absences + (hidden() ? 1 : 0);
      get.setSelf<ReadingContinuity>({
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
  (ctx, value: ReadingContinuity) => ctx.setSelf(value),
).pipe(Atom.keepAlive);
const continuousAtom = Atom.make((get) => continuous(get(continuityAtom)));

// Mounted with the module, so an absence before anything reads it still counts.
documentRuntime.registry.mount(continuityAtom);
const continuity = () => documentRuntime.registry.get(continuityAtom);

export const readingIsContinuous = () => continuous(continuity());

/** Subscribe to changes in whether the reader has continuously seen the current layout. */
export const watchReadingContinuity = (listener: (continuous: boolean) => void) =>
  documentRuntime.registry.subscribe(continuousAtom, listener);

/** The absence a return from it closes, or null where the reading is continuous. */
export const readingReturn = () => continuity().absence;

/** Close the return `returned` names, unless the page is hidden or a later absence has
 *  begun since. */
export function completeReadingReturn(returned: number | null) {
  documentRuntime.registry.update(continuityAtom, (now) =>
    returned === null || returned !== now.absence || now.hidden
      ? now
      : { ...now, absence: null },
  );
}
