/** What a document starts Leaf with, by address in the browser runtime. */

/** What shows a page's words while the modules below load. */
export const FIRST_PAINT = "runtime/first-paint.js";

/** What draws a page's annotations. */
export const OVERLAY = "runtime/annotations/annotation-overlay/index.js";

/** The modules a document's entry imports (`entryModule` in `server/serving/delivery.ts`):
 *  Leaf, and the overlay unless the page presents its own annotations. */
export const documentEntries = (annotations: string): ReadonlyArray<string> =>
  annotations === "overlay" ? ["leaf.js", OVERLAY] : ["leaf.js"];
