/* Compiled from seat.ts by build/typescript.mjs; edit that file. */ /* Seat feature contract (`SeatFeature`) shared between `authored-tree` (`readings/`)
   and `Seat` (`host/widget-seat.ts`). */
import { Feature, Schema } from "/vendor/effect-ui.js";
import { strictRef } from "../lib/effect-helpers.js";







export const SourceElementRef = strictRef               (
  (value)                         => typeof value === "object" && value !== null,
);

const OverridesRef = strictRef                           (
  (v)                                 => v === undefined || typeof v === "object",
);

export class SeatFeature extends Feature.Service             ()("leaf/Seat", {
  props: Schema.Struct({ node: SourceElementRef, overrides: OverridesRef }),
}) {}
