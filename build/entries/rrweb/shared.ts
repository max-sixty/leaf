/* What the recorder (`browser/runtime/host/recorder.ts`) writes into a recording for the
   player beside this, of what rrweb doesn't see. */

/** On a popover while it is open. */
export const POPOVER_OPEN = "data-lf-popover-open";
/** On an element with custom states, those that hold. */
export const STATES = "data-lf-states";
/** The custom event that ends a recording. */
export const END = "end";
/** The rows of the player's strip. A custom event tagged `keys` or `leaf` is a mark there,
 *  and its payload the words. */
export const ROWS = {
  pointer: "Pointer",
  scroll: "Scroll",
  keys: "Keys",
  leaf: "Leaf",
} as const;
