/* Compiled from unclaimed.ts by build/typescript.mjs; edit that file. */ /* Whether a session holds the page, and whether it is away, by the server's last reading. */





/** Whether no session holds the local page `state` reads. A hosted copy (`publication`)
 * stays on call while idle. */
export const isUnclaimed = (state               ) =>
  state !== null && !state.publication && state.activity.presence === "gone";

/** Whether the session holding the local page `state` reads is away and cannot be woken
 * by new input. A hosted copy (`publication`) stays on call while idle. */
export const isAway = (state               ) =>
  state !== null && !state.publication && state.activity.presence === "away";
