/* What a reader of the user's current location hears (dom/focus.ts,
   `onCurrentLocation`): each move, by the id of the element the user is on and the cause
   that moved them. */
import { onCurrentLocation } from "/runtime/check-api.js";

type Cause = Parameters<Parameters<typeof onCurrentLocation>[0]>[1];

// What moved the user (dom/focus.ts, `CurrentLocationCause`), in the words the tests
// compare: the table names every cause the runtime's type allows, so one it renames or
// adds fails here.
const CAUSE = {
  move: "move",
  step: "step",
  return: "return",
  press: "press",
  drop: "drop",
} as const satisfies Record<Cause, string>;

let heardMoves: [string | null, (typeof CAUSE)[Cause]][] = [];
let stop: (() => void) | null = null;

/** Start hearing the user's current location afresh, as a reader `onCurrentLocation`
 *  tells, for `heard`. */
export function listen(): void {
  stop?.();
  const moves: typeof heardMoves = (heardMoves = []);
  const unsubscribe = onCurrentLocation((node, cause) => {
    moves.push([node?.id ?? null, CAUSE[cause]]);
  });
  stop = () => void unsubscribe();
}

/** Each move heard since `listen`, as the element's id and the move's cause. */
export function heard(): typeof heardMoves {
  return heardMoves;
}

/** Whether the last move heard put the user on the element `id`. */
export function lastHeardOn(id: string): boolean {
  return heardMoves.at(-1)?.[0] === id;
}

/** Whether any move heard put the user on the element `id`. */
export function heardOn(id: string): boolean {
  return heardMoves.some(([on]) => on === id);
}
