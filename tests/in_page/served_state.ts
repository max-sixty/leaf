/* The state a page's server serves, for the modules that ask something of it. */
import type { ServedState } from "../../browser/types/contract.js";

/** The state served at `path`. */
export const servedState = async (path: string): Promise<ServedState> =>
  (await (await fetch(path)).json()) as ServedState;
