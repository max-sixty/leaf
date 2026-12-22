/* Compiled from render_read_state.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/test_render_read_state.py and its journeys namesake read inside
   the page. */
import { readApplication } from "/runtime/check-api.js";

/** Whether the page reads its server as unreachable. */
export function unreachable()          {
  return ["unreachable", "closed"].includes(readApplication().reach.reach);
}

/** Whether the page reads its server as reached. */
export function reached()          {
  return readApplication().reach.reach === "reached";
}

/** How many of the gestures the page has sent still wait on their answer. */
export function unresolved()         {
  return readApplication().unresolved.length;
}
