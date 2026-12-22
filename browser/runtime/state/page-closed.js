/* Compiled from page-closed.ts by build/typescript.mjs; edit that file. */ /* Whether a session holds the page, and whether the page is closed, by the server's
   last reading and by whether the server answers now. */




/** Whether no session holds the local page `state` reads. A hosted copy (`publication`)
 * stays on call while idle. */
export const isUnheld = (state                    ) =>
  state !== null && !state.publication && state.activity.presence === "gone";
/** Whether the page is closed: no session held it when its server last answered, and
 * nothing answers now. */
export const isClosed = (root


 ) => root.reach.reach === "unreachable" && isUnheld(root.authoritative);
