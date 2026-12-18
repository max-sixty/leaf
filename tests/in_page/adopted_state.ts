/* The state the page has adopted from its server (state/semantic-state.ts,
   `readApplication().authoritative`), which a refused gesture's answer may carry. */
import { readApplication } from "/runtime/check-api.js";

/** When the server took the state the page has adopted (`taken`), or null before the
 *  page adopts one. */
export function taken(): number | null {
  return readApplication().authoritative?.taken ?? null;
}
