/* What tests/e2e/browser/navigation/arrival-record.spec.ts reads inside the page. */
import { pendingRestoration } from "/runtime/check-api.js";

/** Whether the restoration under way still lets the routes it starts act on the user's
 *  behalf, as the opening of the thread view its entry names does
 *  (records/history.ts, `pendingRestoration`); null where none is under way. */
export function restorationAvailable(): boolean | null {
  return pendingRestoration()?.intent.available() ?? null;
}

/** Whether the restoration under way has stopped acting for the user, who moved. */
export function restorationEnded(): boolean {
  return restorationAvailable() === false;
}
