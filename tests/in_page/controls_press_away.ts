/* What tests/journeys/controls/test_press_away.py does inside a page. */
import { onPressAway, onUserInput } from "/runtime/widget-api.js";

let completed = 0;
const inputBlurs: boolean[] = [];

/** Hear every press away from nothing in particular (`onPressAway`), counting each that
 *  completes, and each blur the page's input readers hear (`onUserInput`), with whether
 *  the document still held input then, for `pressesHeard`. */
export function hearPressesAway(): void {
  onPressAway(
    () => true,
    () => void completed++,
  );
  onUserInput((event) => {
    if (event.type === "blur") inputBlurs.push(document.hasFocus());
  });
}

/** Count what `hearPressesAway` hears from now. */
export function countFromNow(): void {
  completed = 0;
  inputBlurs.length = 0;
}

/** How many presses away have completed, and each blur heard, since `countFromNow`. */
export function pressesHeard(): { completed: number; inputBlurs: boolean[] } {
  return { completed, inputBlurs };
}
