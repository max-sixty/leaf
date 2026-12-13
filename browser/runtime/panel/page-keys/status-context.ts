/* What the page says between notices about where the keyboard has the user: the Go-to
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
import { createStateAtom, readAtom, type AtomRead } from "../../base/state-atom.js";
import { Notifications } from "../../transport/notifications.js";
import { getService } from "../../base/document-context.js";
import type { StopMark } from "../../base/voice.js";
import { walkPosition } from "../../records/walk-position.js";
import { keyReading } from "../../dom/keyboard/shown-keys.js";

type Walk = NonNullable<ReturnType<typeof walkPosition>>;
type StatusContext = { goTo: string | null; walk: Walk | null; stance: string | null };

const EMPTY: StatusContext = Object.freeze({ goTo: null, walk: null, stance: null });

// The same marks, so news on a stop, or the agent starting or ending its work there,
// redraws the walk's pips while the user stays at one stop.
const sameMarks = (a: readonly StopMark[] | null, b: readonly StopMark[] | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.length === b.length &&
    a.every(
      (mark, index) =>
        mark.mark === b[index]?.mark &&
        mark.unread === b[index]?.unread &&
        mark.working === b[index]?.working,
    ));

const same = (a: StatusContext, b: StatusContext) =>
  a.goTo === b.goTo &&
  a.stance === b.stance &&
  a.walk?.kind === b.walk?.kind &&
  a.walk?.text === b.walk?.text &&
  a.walk?.target === b.walk?.target &&
  sameMarks(a.walk?.marks ?? null, b.walk?.marks ?? null) &&
  a.walk?.press === b.walk?.press &&
  a.walk?.stance === b.walk?.stance;

const context = createStateAtom<StatusContext>(EMPTY, { equals: same });
export const statusContextAtom = context.atom;
/** The words of the stance the user is in, or null where none stands. */
export const stanceSays = (get: AtomRead) =>
  keyReading(get)?.reading.stance?.says ?? null;

/** Read the context again, `goToStatus` the Go-to sequence's word or null. */
export function paintStatusContext(goToStatus: () => string | null) {
  const position = walkPosition();
  const goTo = goToStatus();
  const next: StatusContext = Object.freeze({
    goTo,
    walk: position ? Object.freeze(position) : null,
    stance: stanceSays(readAtom),
  });
  getService(Notifications).setNoticeContext(Boolean(goTo));
  context.set(next);
}
