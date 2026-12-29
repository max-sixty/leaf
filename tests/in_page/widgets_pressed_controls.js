/* Compiled from widgets_pressed_controls.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/journeys/pressed-controls-helper.ts reads inside the page. */
import { declarationFor, readApplication } from "/runtime/check-api.js";
import { isQuiet } from "/runtime/lib/question.js";

/** The tab's unresolved gestures, each by its attempt and kind and whether it records
 *  only what the user hasn't sent (`isQuiet`), as a playground's settings: a
 *  press that set them, pressed again while they stand, has nothing new to record. */
export function unresolvedGestures()                                          {
  return readApplication().unresolved.map(({ event }) => [
    event.attempt,
    event.kind,
    event.kind === "action" &&
      isQuiet(declarationFor(document.getElementById(event.widget)) ?? {}, event.verb),
  ]);
}
