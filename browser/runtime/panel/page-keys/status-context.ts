/* What the page says between notices about where the keyboard has the user: the Go-to
 * filter's word while a `g` sequence holds one (page-keys/go-to-sequence.js,
 * `goToWords`), and a walk's position ("1 of 3 threads") after a list walk
 * (records/walk-position.js, `walkPosition`). The floating panel reads this atom for its
 * empty field, where the Go-to words, or a walk's position for its step's moment, take
 * the status's place. The words of the mode the user is in ("Draw"), the innermost the
 * keyboard's reading names in the one order of its places (dom/keyboard/key-reading.ts,
 * `mode`), are `modeSays`, which the field reads to take no words while a mode stands
 * (panel/field-readings.js, `still`) and its row to name the mode beside the mode's ✕.
 * Each is a reading of the state it says, so the field moves in the task that moves
 * that state. A walk's reading also names the stop it stands on (`target`, its owner's
 * key), so a list that shows the walk's items, as On Me does, can mark the one the walk
 * is at. */
import { Atom, Equal } from "/vendor/effect-ui.js";
import type { AtomRead } from "../../base/state-atom.js";
import { walkPosition } from "../../records/walk-position.js";
import { keyReading } from "../../dom/keyboard/shown-keys.js";
import { goToWords } from "./go-to-sequence.js";

type Walk = NonNullable<ReturnType<typeof walkPosition>>;
type StatusContext = { goTo: string | null; walk: Walk | null };

const same = (a: StatusContext, b: StatusContext) =>
  a.goTo === b.goTo &&
  a.walk?.kind === b.walk?.kind &&
  a.walk?.text === b.walk?.text &&
  a.walk?.target === b.walk?.target &&
  // The marks compared by value, so news on a stop, or the agent starting or ending its
  // work there, redraws the walk's pips while the user stays at one stop.
  Equal.equals(a.walk?.marks ?? null, b.walk?.marks ?? null) &&
  a.walk?.press === b.walk?.press &&
  a.walk?.jump === b.walk?.jump &&
  a.walk?.mode === b.walk?.mode;

export const statusContextAtom = Atom.make((get): StatusContext => ({
  goTo: goToWords(get),
  walk: walkPosition(get),
})).pipe(Atom.withEquality(same));
/** The words of the mode the user is in, or null where none stands. */
export const modeSays = (get: AtomRead) => keyReading(get)?.reading.mode?.says ?? null;
