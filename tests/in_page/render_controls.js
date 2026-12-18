/* Compiled from render_controls.ts by build/typescript.mjs; edit that file. */ /* What tests/journeys/test_render_controls.py does inside the page: read a Tab's
   landing in its walk of the page's stops. */
import { newStop, seenStop } from "../../dev/leaf_dev/in_page/focus_rings.js";

/** Both readings of a Tab's landing in one round trip: whether the stop is new, and for
 *  a new one, what it shows of where the keyboard is. */
export function walkedStop()


  {
  const stop = newStop();
  return [stop, stop === "new" ? seenStop() : null];
}
