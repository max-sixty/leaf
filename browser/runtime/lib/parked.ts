/* What the user parked in a widget's list: put away until it changes. The widget gives
   each item a signature, made from whatever should bring the item back when it changes,
   and the item stays parked while its signature is the one it was parked at. The widget
   declares a `park` verb, one unit per item, whose `as` is that signature, or null once
   the item is unparked. */
/** The signature each item was parked at, or null once unparked. */
export type ParkedMap = Readonly<Record<string, string | null>>;

type ParkState = {
  readonly park?: {
    readonly units: Readonly<
      Record<string, { readonly detail: { readonly as: string | null } }>
    >;
  };
};

export const readParked = (state: ParkState | undefined): ParkedMap =>
  Object.fromEntries(
    Object.entries(state?.park?.units ?? {}).map(([key, { detail }]) => [
      key,
      detail.as,
    ]),
  );
