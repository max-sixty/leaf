/* Compiled from status-context.ts by build/typescript.mjs; edit that file. */ /* What the page says between notices about where the keyboard has the user: the Go-to
 * filter's word while a `g` sequence holds one, a walk's position ("1 of 3 threads")
 * after a list walk, and the words of the stance the user is in ("Draw"), the innermost
 * the keyboard's reading names in the one order of its places
 * (dom/keyboard/key-reading.ts, `stance`).
 * The floating panel reads this state atom for its empty field, where the Go-to words, or
 * a walk's position for its step's moment, take the status's place, and which takes
 * no words while a stance stands (panel/field-readings.js, `still`); its row names the
 * stance beside the stance's ✕ by `stanceSays`, read when it paints. Painted in the repaint
 * frame (dom/repaint.js), since these readings follow focus, the sequence's state and the
 * register. A walk's reading
 * also names the stop it stands on (`target`, its owner's key), so a list that shows
 * the walk's items, as On Me does, can mark the one the walk is at. */
import { Atom } from "/vendor/effect-ui.js";
import { createStateAtom, readAtom,               } from "../../base/state-atom.js";
import { Notifications } from "../../transport/notifications.js";
import { getService } from "../../base/document-context.js";
import {
  refreshWalk,
  sameWalk,
  walkPositionAtom,

} from "../../records/walk-position.js";
import { keyReading } from "../../dom/keyboard/shown-keys.js";








const EMPTY_FRAME               = Object.freeze({ goTo: null, stance: null });

const sameFrame = (a              , b              ) =>
  a.goTo === b.goTo && a.stance === b.stance;

const same = (a               , b               ) =>
  a.goTo === b.goTo && a.stance === b.stance && sameWalk(a.walk, b.walk);

const frame = createStateAtom              (EMPTY_FRAME, { equals: sameFrame });
export const statusContextAtom                           = Atom.make(
  (get)                => {
    const { goTo, stance } = get(frame.atom);
    const walk = get(walkPositionAtom);
    return Object.freeze({ goTo, walk, stance });
  },
).pipe(Atom.withEquality(same));

/** The words of the stance the user is in, or null where none stands. */
export const stanceSays = (get          ) =>
  keyReading(get)?.reading.stance?.says ?? null;

/** Read the context again, `goToStatus` the Go-to sequence's word or null. */
export function paintStatusContext(goToStatus                     ) {
  refreshWalk();
  const goTo = goToStatus();
  getService(Notifications).setNoticeContext(Boolean(goTo));
  frame.set(Object.freeze({ goTo, stance: stanceSays(readAtom) }));
}
