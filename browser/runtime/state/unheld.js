/* Compiled from unheld.ts by build/typescript.mjs; edit that file. */ /* Whether a session holds the page, by the server's last reading. */
/** Whether no session holds the local page `state` reads. A hosted copy (`publication`)
 * stays on call while idle. */
export const isUnheld = (
  state


          ,
) => state !== null && !state.publication && state.activity.presence === "gone";
