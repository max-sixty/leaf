/* Compiled from status-context.ts by build/typescript.mjs; edit that file. */ /* What the page says between notices about where the keyboard has the user: the Go-to
 * filter's word while a `g` sequence holds one, a walk's position ("1 of 3 threads")
 * after a list walk, and what the stance the user is in says, its `says` or else its
 * title ("Draw"; dom/keyboard/dispatch.js, `innermostStance`).
 * The floating panel reads this state atom for its empty field, where the Go-to words, or
 * a walk's position for its step's moment, take the status's place, and which takes
 * no words while a stance stands (panel/field-readings.js, `still`); its row names the
 * stance beside the stance's ✕ by `stanceWords`, read when it paints. Painted in the repaint
 * frame (dom/repaint.js), since these readings follow focus, the sequence's state and the
 * register. A walk's reading
 * also names the stop it stands on (`target`, its owner's key), so a list that shows
 * the walk's items, as On Me does, can mark the one the walk is at. */
import { createStateAtom, readAtom,               } from "../../base/state-atom.js";
import { Notifications } from "../../transport/notifications.js";
import { getService } from "../../base/document-context.js";
import { walkPosition } from "../../records/walk-position.js";
import { word,            } from "../../dom/keyboard/bindings.js";
import { innermostStance } from "../../dom/keyboard/dispatch.js";




const EMPTY                = Object.freeze({ goTo: null, walk: null, stance: null });

const same = (a               , b               ) =>
  a.goTo === b.goTo &&
  a.stance === b.stance &&
  a.walk?.kind === b.walk?.kind &&
  a.walk?.text === b.walk?.text &&
  a.walk?.target === b.walk?.target &&
  a.walk?.press === b.walk?.press &&
  a.walk?.stance === b.walk?.stance;

const context = createStateAtom               (EMPTY, { equals: same });
export const statusContextAtom = context.atom;
/** What a stance says of itself: its `says`, or else its title. */
export const stanceWords = (get          , scope                          ) =>
  (scope ? word(get, scope.says ?? scope.title) : null) ?? null;

/** Read the context again, `goToStatus` the Go-to sequence's word or null. */
export function paintStatusContext(goToStatus                     ) {
  const position = walkPosition();
  const goTo = goToStatus();
  const next                = Object.freeze({
    goTo,
    walk: position ? Object.freeze(position) : null,
    stance: stanceWords(readAtom, innermostStance(readAtom)?.scope),
  });
  getService(Notifications).setNoticeContext(Boolean(goTo));
  context.set(next);
}
