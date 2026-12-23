/* Whether a session holds the page, by the server's last reading. */
/** Whether no session holds the local page `state` reads. A hosted copy (`publication`)
 * stays on call while idle. */
export const isUnheld = (
  state: {
    readonly activity: { readonly presence: string };
    readonly publication?: unknown;
  } | null,
) => state !== null && !state.publication && state.activity.presence === "gone";
