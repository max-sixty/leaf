/* What a keyboard walk says of where it stands (records/walk-position.ts): the words
   the panel shows in its field's place, and each place a widget's walk stop says. */
import {
  documentRuntime,
  readAtom,
  walkPosition,
  widgetPlace,
} from "/runtime/check-api.js";
import { Atom } from "/vendor/effect-ui.js";

/** The walk's position in words ("1 of 4 waiting on me"), or null with no walk under
 *  way. */
export function position(): string | null {
  return walkPosition(readAtom)?.text ?? null;
}

/** Whether the walk's position reads `text`, or with null whether no walk is under
 *  way. */
export function positionIs(text: string | null): boolean {
  return position() === text;
}

/** Whether the walk's stop stands on `target`. */
export function standsOn(target: Element): boolean {
  return walkPosition(readAtom)?.target === target;
}

let said: string[] | null = null;

/** Start recording each place a widget's walk stop says (`WalkStop`, `widgetPlace`),
 *  each step once, whether or not the panel shows it, for `heard`. */
export function hear(): void {
  const places: string[] = (said = []);
  documentRuntime.registry.subscribe(
    Atom.make((get) => widgetPlace(get)),
    (place) => {
      if (place) places.push(`${place.noun} ${place.position} of ${place.total}`);
    },
    { immediate: false },
  );
}

/** Each place said since `hear`, in order, as "Hunk 2 of 3". */
export function heard(): string[] {
  if (!said) throw new Error("hear before reading what the walk said");
  return said;
}

/** Whether `hear` has recorded at least `count` places, a reading to wait on. */
export function heardAtLeast(count: number): boolean {
  return heard().length >= count;
}
