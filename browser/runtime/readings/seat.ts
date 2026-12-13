/* Seat feature contract (`SeatFeature`) shared between `authored-tree` (`readings/`)
   and `Seat` (`host/widget-seat.ts`). */
import { Feature, Schema } from "/vendor/effect-ui.js";
import { strictRef } from "../lib/effect-helpers.js";
import type { SourceElement } from "../state/page-source.js";

export type DrawOverrides = Readonly<{
  attrs?: Readonly<Record<string, string | boolean | null | undefined>>;
  children?: unknown;
}>;

export const SourceElementRef = strictRef<SourceElement>(
  (value): value is SourceElement => typeof value === "object" && value !== null,
);

const OverridesRef = strictRef<DrawOverrides | undefined>(
  (v): v is DrawOverrides | undefined => v === undefined || typeof v === "object",
);

export class SeatFeature extends Feature.Service<SeatFeature>()("leaf/Seat", {
  props: Schema.Struct({ node: SourceElementRef, overrides: OverridesRef }),
}) {}
