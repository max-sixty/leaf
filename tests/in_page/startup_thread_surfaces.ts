/* What tests/browser/startup/test_thread_surfaces.py does inside the page. */
import { presentDocument } from "/runtime/check-api.js";

/** Move each thread outlet `widget` draws out to the page's main column, as a page's
 *  script might, and present the document as it stands then. */
export async function moveOutlets(widget: Element): Promise<void> {
  const main = document.querySelector("main");
  if (!main) throw new Error("the page has no main column");
  for (const outlet of widget.querySelectorAll(".test-outlet")) main.append(outlet);
  await presentDocument();
}

/** Take away each thread outlet `widget` draws, as a page's script might, and present
 *  the document as it stands then. */
export async function removeOutlets(widget: Element): Promise<void> {
  for (const outlet of widget.querySelectorAll(".test-outlet")) outlet.remove();
  await presentDocument();
}
