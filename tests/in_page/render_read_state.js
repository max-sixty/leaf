/* Compiled from render_read_state.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/test_render_read_state.py and its journeys namesake read inside
   the page. */
import { readApplication } from "/runtime/check-api.js";

/** Whether the page reads its server as `reach`: `reached`, `unreachable` or another
 *  of the reach the page names. */
export function reachIs(reach        )          {
  return readApplication().reach.reach === reach;
}

/** How many of the gestures the page has sent still wait on their answer. */
export function unresolved()         {
  return readApplication().unresolved.length;
}
