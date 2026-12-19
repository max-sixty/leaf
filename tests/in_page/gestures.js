/* Compiled from gestures.ts by build/typescript.mjs; edit that file. */ /* Readings of the user's gestures in progress, which tests wait on. */
import { dragHeld, readAtom } from "/runtime/check-api.js";

/** Whether a drag or a keyboard lift holds something. */
export function dragIsHeld()          {
  return dragHeld(readAtom);
}

/** Whether no drag or keyboard lift holds anything. */
export function dragIsReleased()          {
  return !dragHeld(readAtom);
}
