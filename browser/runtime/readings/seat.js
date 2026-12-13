/* Compiled from seat.ts by build/typescript.mjs; edit that file. */ /* Seat feature contract (`SeatFeature`) and tree flush hook (`SeatFlush`) shared
   between `authored-tree` / `effect-root` (`readings/`) and `Seat` (`host/widget-seat.ts`). */
import { Context, Feature, Schema } from "/vendor/effect-ui.js";
import { strictRef } from "../lib/effect-helpers.js";


/** What a view draws of an authored element in place of what its Source says
 *  (readings/authored-tree.js, `drawSource`): attributes over the authored ones, the
 *  children in place of the authored ones or the markup the element holds, and a Mount
 *  of the view's own on the element, which one Leaf dresses itself takes none of. */






export const SourceElementRef = strictRef               (
  (value)                         => typeof value === "object" && value !== null,
);

const OverridesRef = strictRef                           (
  (v)                                 => v === undefined || typeof v === "object",
);

export class SeatFeature extends Feature.Service             ()("leaf/Seat", {
  props: Schema.Struct({ node: SourceElementRef, overrides: OverridesRef }),
}) {}







export const SeatFlush = Context.Reference                              (
  "leaf/SeatFlush",
  { defaultValue: () => null },
);
