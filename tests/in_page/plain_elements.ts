/* What tests/browser/test_plain_elements.py runs inside the page. */
import { HOLD } from "/runtime/lib/widget-events.js";
import { shadowStage } from "/runtime/widget-api.js";

/** Dispatch an `lf-hold` with `options` from `widget`, or with `staged` from a part its
 *  shadow stage holds, as a widget's own control asks Leaf to hold the page. */
export function dispatchHold(
  widget: Element,
  options: EventInit,
  staged: boolean,
): void {
  let origin = widget;
  if (staged) {
    origin = document.createElement("lf-part");
    shadowStage(widget, [origin]);
  }
  const hold: DocumentEventMap[typeof HOLD] = Object.assign(new Event(HOLD, options), {
    complete: Promise.resolve(),
  });
  origin.dispatchEvent(hold);
}
