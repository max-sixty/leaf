/* Readings of the user's gestures in progress, which tests wait on. */
import { dragHeld, readAtom } from "/runtime/check-api.js";

/** Whether a drag or a keyboard lift holds something. */
export function dragIsHeld(): boolean {
  return dragHeld(readAtom);
}

/** Whether no drag or keyboard lift holds anything. */
export function dragIsReleased(): boolean {
  return !dragHeld(readAtom);
}
