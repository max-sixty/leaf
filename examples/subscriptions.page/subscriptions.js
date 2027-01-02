/* What the page's widgets share: the two answers a subscription can have, and how an
 * amount is written. */
export const CANCEL = "Cancel";
export const KEEP = "Keep";

/** Whether the user has cancelled it. One they haven't answered is still paid for. */
export const cancelled = (values, { id }) => values?.[id] === CANCEL;

export const dollars = (amount) => `$${amount.toLocaleString("en-US")}`;
