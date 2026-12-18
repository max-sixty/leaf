/* Compiled from write_watch.ts by build/typescript.mjs; edit that file. */ /* The in-page side of the write watch (tests/write_watch.js), which an init script
   installs and so hands the page as a window global. */

/** Run `read`, which reads the page by changing it and putting it back, unwatched: what
 *  a synchronous reading inside `lfUnwatched` writes is the reader's, not the page's. */
export function unwatched   (read         )    {
  const watch          = Reflect.get(window, "lfUnwatched");
  if (typeof watch !== "function") throw new Error("the write watch is not installed");
  return watch(read);
}
