/* Compiled from startup_changes_in_place.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/startup/test_changes_in_place.py reads inside the page. */
import { servedState } from "./served_state.js";

/** How many workflows the page's server reads as work gone quiet. */
export async function goneQuiet()                  {
  const { workflows } = await servedState("/api/state");
  return workflows.filter(
    ({ state, reason }) => state === "stalled" && reason === "quiet",
  ).length;
}
