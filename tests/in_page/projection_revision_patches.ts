/* What tests/e2e/browser/projection/revision-patches.spec.ts reads inside the page. */
import { readApplication } from "/runtime/check-api.js";

/** The id of each widget the page's document reading describes. */
export function describedWidgets(): string[] {
  return [...readApplication().document.descriptors.keys()];
}
