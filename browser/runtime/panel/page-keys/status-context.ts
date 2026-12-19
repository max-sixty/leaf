/* What the page says between notices about where the keyboard has the user: a walk's
 * position ("1 of 3 threads") after a list walk (`statusContextAtom`), the Go-to
 * filter's word while a `g` sequence holds one (page-keys/go-to-sequence.js,
 * `goToWords`), and the words of the mode the user is in ("Draw"), the innermost the
 * keyboard's reading names in the one order of its places
 * (dom/keyboard/key-reading.ts, `mode`; `modeSays`).
 * The floating panel's empty field reads them: the Go-to words, or a walk's position
 * for its step's moment, take the status's place, and the field takes no words while a
 * mode stands (panel/field-readings.js, `still`), as its row names the mode beside the
 * mode's ✕. The Go-to words and the mode's are readings of the state they say. The
 * walk's position is painted in the repaint frame (dom/repaint.js), since its readers
 * read where the user is, which a gesture moves in several steps the frame takes as
 * one. A walk's reading also names the stop it stands on (`target`, its owner's key),
 * so a list that shows the walk's items, as On Me does, can mark the one the walk is
 * at. */
import { createStateAtom, type AtomRead } from "../../base/state-atom.js";
import { walkPosition } from "../../records/walk-position.js";
import { Equal } from "/vendor/effect-ui.js";
import { keyReading } from "../../dom/keyboard/shown-keys.js";

type Walk = NonNullable<ReturnType<typeof walkPosition>>;
type StatusContext = { walk: Walk | null };

const EMPTY: StatusContext = Object.freeze({ walk: null });

const same = (a: StatusContext, b: StatusContext) =>
  a.walk?.kind === b.walk?.kind &&
  a.walk?.text === b.walk?.text &&
  a.walk?.target === b.walk?.target &&
  // The marks compared by value, so news on a stop, or the agent starting or ending its
  // work there, redraws the walk's pips while the user stays at one stop.
  Equal.equals(a.walk?.marks ?? null, b.walk?.marks ?? null) &&
  a.walk?.press === b.walk?.press &&
  a.walk?.jump === b.walk?.jump &&
  a.walk?.mode === b.walk?.mode;

const context = createStateAtom<StatusContext>(EMPTY, { equals: same });
export const statusContextAtom = context.atom;
/** The words of the mode the user is in, or null where none stands. */
export const modeSays = (get: AtomRead) => keyReading(get)?.reading.mode?.says ?? null;

/** Read the walk's position again. */
export function paintStatusContext() {
  const position = walkPosition();
  context.set(Object.freeze({ walk: position ? Object.freeze(position) : null }));
}
