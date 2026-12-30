/* Whether a session holds the page, and whether it is away, by the server's last reading. */
type PresenceState = {
  readonly activity: { readonly presence: string };
  readonly publication?: unknown;
} | null;

/** Whether no session holds the local page `state` reads. A hosted copy (`publication`)
 * stays on call while idle. */
export const isUnclaimed = (state: PresenceState) =>
  state !== null && !state.publication && state.activity.presence === "gone";

/** Whether the session holding the local page `state` reads is away and cannot be woken
 * by new input. A hosted copy (`publication`) stays on call while idle. */
export const isAway = (state: PresenceState) =>
  state !== null && !state.publication && state.activity.presence === "away";
