/* What tests/e2e/browser/startup/changes-in-place.spec.ts reads inside the page. */
import { servedState } from "./served_state.js";

/** How many workflows the page's server reads as work gone quiet. */
export async function goneQuiet(): Promise<number> {
  const { workflows } = await servedState("/api/state");
  return workflows.filter(
    ({ state, reason }) => state === "stalled" && reason === "quiet",
  ).length;
}
