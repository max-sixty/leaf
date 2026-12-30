/* What tests/e2e/journeys/pressed-controls-helper.ts reads inside the page. */
import { readApplication } from "/runtime/check-api.js";

/** The tab's unresolved gestures, each by its attempt and kind. */
export function unresolvedGestures(): [string | undefined, string][] {
  return readApplication().unresolved.map(({ event }) => [event.attempt, event.kind]);
}
