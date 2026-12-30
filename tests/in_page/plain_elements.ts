/* What tests/e2e/browser/plain-elements.spec.ts runs inside the page. */
import { HOLD } from "/runtime/lib/widget-events.js";
import { mountShadowRoot } from "/runtime/widget-api.js";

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
    mountShadowRoot(widget, [origin]);
  }
  const completion = { complete: Promise.resolve() } satisfies Pick<
    DocumentEventMap[typeof HOLD],
    "complete"
  >;
  const hold: DocumentEventMap[typeof HOLD] = Object.assign(
    new Event(HOLD, options),
    completion,
  );
  origin.dispatchEvent(hold);
}
