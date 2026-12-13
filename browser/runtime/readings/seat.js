/* Compiled from seat.ts by build/typescript.mjs; edit that file. */ /* Seat feature contract (`SeatFeature`) shared between `authored-tree` (`readings/`)
   and `Seat` (`host/widget-seat.ts`). */
import { Feature, Schema } from "/vendor/effect-ui.js";
import { strictRef } from "../lib/effect-helpers.js";


/** What a view draws of an authored element in place of what its Source says
 *  (readings/authored-tree.js, `drawSource`): attributes over the authored ones, and the
 *  children in place of the authored ones or the markup the element holds. */





export const SourceElementRef = strictRef               (
  (value)                         => typeof value === "object" && value !== null,
);

const OverridesRef = strictRef                           (
  (v)                                 => v === undefined || typeof v === "object",
);

export class SeatFeature extends Feature.Service             ()("leaf/Seat", {
  props: Schema.Struct({ node: SourceElementRef, overrides: OverridesRef }),
}) {}
