/* Compiled from current_location.ts by build/typescript.mjs; edit that file. */ /* What a reader of the user's current location hears (dom/focus.ts,
   `onCurrentLocation`): each move, by the id of the element the user is on and the cause
   that moved them. */
import { onCurrentLocation } from "/runtime/check-api.js";



// What moved the user (dom/focus.ts, `CurrentLocationCause`), in the words the tests
// compare: the table names every cause the runtime's type allows, so one it renames or
// adds fails here.
const CAUSE = {
  move: "move",
  step: "step",
  return: "return",
  press: "press",
  drop: "drop",
}                                         ;

let heardMoves                                           = [];
let stop                      = null;

/** Start hearing the user's current location afresh, as a reader `onCurrentLocation`
 *  tells, for `heard`. */
export function listen()       {
  stop?.();
  const moves                    = (heardMoves = []);
  const unsubscribe = onCurrentLocation((node, cause) => {
    moves.push([node?.id ?? null, CAUSE[cause]]);
  });
  stop = () => void unsubscribe();
}

/** Each move heard since `listen`, as the element's id and the move's cause. */
export function heard()                    {
  return heardMoves;
}

/** Whether the last move heard put the user on the element `id`. */
export function lastHeardOn(id        )          {
  return heardMoves.at(-1)?.[0] === id;
}

/** Whether any move heard put the user on the element `id`. */
export function heardOn(id        )          {
  return heardMoves.some(([on]) => on === id);
}
