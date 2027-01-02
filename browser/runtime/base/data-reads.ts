/* Which of the page's data files this document has read, by the browser's own list of what it
   loaded. A frame keeps a list of its own, so what a preview reads isn't here. */
import { PRESENTED_MARK } from "./page-paint.js";

// What a script's `fetch`, request or JSON import is listed as, in each engine. An element
// reads a file by an address that changes with it, and needs nothing from here.
const BY_CODE = ["fetch", "xmlhttprequest", "script"];

/** Whether code read one of `files`, paths from the page's root, and only as the page
 *  loaded. Code that has read a file again since the page presented, as on a timer, reads
 *  its changes itself. */
export function readOnlyAtLoad(files: readonly string[]) {
  const presented =
    performance.getEntriesByName(PRESENTED_MARK, "mark")[0]?.startTime ?? Infinity;
  const reads = (
    performance.getEntriesByType("resource") as PerformanceResourceTiming[]
  )
    .filter(({ initiatorType }) => BY_CODE.includes(initiatorType))
    .map(({ name, startTime }) => ({ path: new URL(name).pathname, startTime }));
  return files.some((file) => {
    const ofFile = reads.filter(({ path }) => path.endsWith(encodeURI(file)));
    return (
      ofFile.length === 1 ||
      (ofFile.length > 1 && ofFile.every(({ startTime }) => startTime < presented))
    );
  });
}
