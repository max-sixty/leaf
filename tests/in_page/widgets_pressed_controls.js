/* Compiled from widgets_pressed_controls.ts by build/typescript.mjs; edit that file. */ /* What tests/journeys/widgets/test_pressed_controls.py reads inside the page. */
import { declarationFor, readApplication } from "/runtime/check-api.js";

/** The tab's unresolved gestures, each by its attempt and kind and whether it records
 *  only what the user hasn't sent (`$verbs.unsent`), as a playground's settings: a
 *  press that set them, pressed again while they stand, has nothing new to record. */
export function unresolvedGestures()                                          {
  return readApplication().unresolved.map(({ event }) => [
    event.attempt,
    event.kind,
    event.kind === "action" &&
      declarationFor(document.getElementById(event.widget))?.verbs?.[event.verb]
        ?.unsent === true,
  ]);
}
