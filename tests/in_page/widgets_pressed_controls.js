/* Compiled from widgets_pressed_controls.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/journeys/pressed-controls-helper.ts reads inside the page. */
import { readApplication } from "/runtime/check-api.js";

/** The tab's unresolved gestures, each by its attempt and kind. */
export function unresolvedGestures()                                 {
  return readApplication().unresolved.map(({ event }) => [event.attempt, event.kind]);
}
