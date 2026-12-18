/* What tests/journeys/startup/test_hosting.py reads inside the page. */
import { readingReturn } from "/runtime/check-api.js";

/** Whether the page has finished returning the user to their reading after the tab
 *  came back (base/reading-continuity.ts, `readingReturn`): no return stands under
 *  way. */
export function readingReturned(): boolean {
  return readingReturn() === null;
}
