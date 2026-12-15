/* Compiled from reading-continuity.ts by build/typescript.mjs; edit that file. */ /* Whether the reader has continuously seen this document's current layout.

   A hidden document breaks continuity; keyboard blur does not, since a reader can
   still see a page beside another window. Returning reveals the current reading and
   the first refreshed reading, even though both are geometrically on screen. The
   state feed closes that return after presentation (or an unchanged freshness answer).
   This is disposable browser view state, never an application fact or a logged gesture.

   One atom in the document's registry holds the return the reader is making: a token
   each absence takes, which only the close that names it clears, and only while the
   page shows, so an older request can't close a later absence. The atom keeps its
   value with no reader, and the document's `visibilitychange` gives it a fresh token. */

import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "./effect-runtime.js";

const hidden = () => document.visibilityState === "hidden";

const returnAtom = Atom.make               (hidden() ? Symbol() : null).pipe(
  Atom.keepAlive,
);
/** Whether the reading is continuous, read through `get`. */
export const continuousAtom = Atom.make((get) => get(returnAtom) === null);
const setReturn = (token               ) =>
  documentRuntime.registry.set(returnAtom, token);

document.addEventListener("visibilitychange", () => {
  if (hidden()) setReturn(Symbol());
});

/** The return the reader is making, or null where the reading is continuous. */
export const readingReturn = () => documentRuntime.registry.get(returnAtom);

export const readingIsContinuous = () => readingReturn() === null;

/** Subscribe to changes in whether the reader has continuously seen the current layout. */
export const watchReadingContinuity = (listener                               ) =>
  documentRuntime.registry.subscribe(continuousAtom, listener);

/** Close the return `returned` names, unless the page is hidden or a later absence has
 *  begun since. */
export function completeReadingReturn(returned               ) {
  if (returned !== null && returned === readingReturn() && !hidden()) setReturn(null);
}
