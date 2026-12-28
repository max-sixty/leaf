/* What tests/e2e/browser/controls/live-samples.spec.ts does inside a sample's page. */
import { tabStops } from "/runtime/check-api.js";

/** Put the user on the page's last Tab stop (dom/focus-targets.ts, `tabStops`), the
 *  one a Tab leaves the page from. */
export function standOnLastStop(): void {
  const last = tabStops(document).at(-1);
  if (!(last instanceof HTMLElement || last instanceof SVGElement))
    throw new Error("the page has no stop to stand on");
  last.focus();
}
