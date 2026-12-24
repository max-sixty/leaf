/* Compiled from startup_thread_surfaces.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/startup/thread-surfaces.spec.ts does inside the page. */
import { whenApplicationPresented } from "/runtime/check-api.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";

/** Move each thread outlet `widget` draws out to the page's main column, as a page's
 *  script might, say the layout changed, as such a script does, and wait for the page
 *  to present what it then shows. */
export async function moveOutlets(widget         )                {
  const main = document.querySelector("main");
  if (!main) throw new Error("the page has no main column");
  for (const outlet of widget.querySelectorAll(".test-outlet")) main.append(outlet);
  layoutChanged(main);
  await whenApplicationPresented();
}

/** Take away each thread outlet `widget` draws, as a page's script might, say the
 *  layout changed, and wait for the page to present what it then shows. */
export async function removeOutlets(widget         )                {
  for (const outlet of widget.querySelectorAll(".test-outlet")) outlet.remove();
  layoutChanged(widget);
  await whenApplicationPresented();
}
