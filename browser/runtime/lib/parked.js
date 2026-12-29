/* Compiled from parked.ts by build/typescript.mjs; edit that file. */ /* What the user parked in a widget's list: put away until it changes. The widget gives
   each item a signature, made from whatever should bring the item back when it changes,
   and the item stays parked while its signature is the one it was parked at. The widget
   declares a `park` verb, one unit per item, whose `as` is that signature, or null once
   the item is unparked. */


/** The signature each item was parked at, or null once unparked. */


export function readParked(state                         )            {
  const reading = state?.park;
  return reading && "units" in reading
    ? Object.fromEntries(
        Object.entries(reading.units).map(([key, { detail }]) => [
          key,
          detail.as                 ,
        ]),
      )
    : {};
}
