/* What a reader of the user's current location hears (dom/focus.ts,
   `onCurrentLocation`): each move, by the id of the element the user is on and the cause
   that moved them. */
import { onCurrentLocation } from "/runtime/check-api.js";

let heardMoves: [string | null, string][] = [];
let stop: (() => void) | null = null;

/** Start hearing the user's current location afresh, as a reader `onCurrentLocation`
 *  tells, for `heard`. */
export function listen(): void {
  stop?.();
  const moves: [string | null, string][] = (heardMoves = []);
  const unsubscribe = onCurrentLocation((node, cause) => {
    moves.push([node?.id ?? null, cause]);
  });
  stop = () => void unsubscribe();
}

/** Each move heard since `listen`, as the element's id and the move's cause. */
export function heard(): [string | null, string][] {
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
