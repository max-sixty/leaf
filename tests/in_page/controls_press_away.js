/* Compiled from controls_press_away.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/controls/press-away.spec.ts does inside a page. */
import { focusDestination, onPressAway, onUserInput } from "/runtime/widget-api.js";

let completed = 0;
const inputBlurs            = [];
const windowBlurs            = [];

/** Hear every press away from nothing in particular (`onPressAway`), counting each that
 *  completes; each blur the page's input readers hear (`onUserInput`); and each blur
 *  of the window: each blur with whether the document still held input then, for
 *  `pressesHeard`. */
export function hearPressesAway()       {
  onPressAway(
    () => true,
    () => void completed++,
  );
  onUserInput((event) => {
    if (event.type === "blur") inputBlurs.push(document.hasFocus());
  });
  window.addEventListener("blur", () => windowBlurs.push(document.hasFocus()));
}

/** Count what `hearPressesAway` hears from now. */
export function countFromNow()       {
  completed = 0;
  inputBlurs.length = 0;
  windowBlurs.length = 0;
}

/** How many presses away have completed, and each blur heard, since `countFromNow`. */
export function pressesHeard()



  {
  return { completed, inputBlurs, windowBlurs };
}

/** Have a press on `control` return the user into the frame of the sample with id
 *  `sample` (`focusDestination`) in place of the press's own focus, as a control that
 *  hands the user back to a sample does. */
export function returnToSampleOnPress(control             , sample        )       {
  control.addEventListener("mousedown", (event) => {
    event.preventDefault();
    const frame = document.getElementById(sample)?.querySelector("iframe");
    if (!frame) throw new Error(`no sample ${sample} with a frame`);
    focusDestination(frame, "return");
  });
}
