/* What tests/e2e/browser/controls/press-away.spec.ts does inside a page. */
import { Focus } from "/runtime/effect-widget.js";
import { onPressAway, onUserInput } from "/runtime/widget-api.js";

let completed = 0;
const inputBlurs: boolean[] = [];
const windowBlurs: boolean[] = [];

/** Hear every press away from nothing in particular (`onPressAway`), counting each that
 *  completes; each blur the page's input readers hear (`onUserInput`); and each blur
 *  of the window: each blur with whether the document still held input then, for
 *  `pressesHeard`. */
export function hearPressesAway(): void {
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
export function countFromNow(): void {
  completed = 0;
  inputBlurs.length = 0;
  windowBlurs.length = 0;
}

/** How many presses away have completed, and each blur heard, since `countFromNow`. */
export function pressesHeard(): {
  completed: number;
  inputBlurs: boolean[];
  windowBlurs: boolean[];
} {
  return { completed, inputBlurs, windowBlurs };
}

/** Have a press on `control` return the user into the frame of the sample with id
 *  `sample` (`focusDestination`) in place of the press's own focus, as a control that
 *  hands the user back to a sample does. */
export function returnToSampleOnPress(control: HTMLElement, sample: string): void {
  control.addEventListener("mousedown", (event) => {
    event.preventDefault();
    const frame = document.getElementById(sample)?.querySelector("iframe");
    if (!frame) throw new Error(`no sample ${sample} with a frame`);
    Focus.to(frame, "return");
  });
}
