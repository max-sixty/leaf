/* Seat feature contract (`SeatFeature`) and tree flush hook (`SeatFlush`) shared
   between `authored-tree` / `effect-root` (`readings/`) and `Seat` (`host/widget-seat.ts`). */
import { Context, Feature, Schema } from "/vendor/effect-ui.js";
import { strictRef } from "../lib/effect-helpers.js";
import type { SourceElement } from "../state/page-source.js";

/** What a view draws of an authored element in place of what its Source says
 *  (readings/authored-tree.js, `drawSource`): attributes over the authored ones, the
 *  children in place of the authored ones or the markup the element holds, and a Mount
 *  of the view's own on the element, which one Leaf dresses itself takes none of. */
export type DrawOverrides = Readonly<{
  attrs?: Readonly<Record<string, string | boolean | null | undefined>>;
  children?: unknown;
  mount?: unknown;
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

export type SeatFlushHook = Readonly<{
  before: (revising: boolean) => void;
  after: () => void;
  dispose?: () => void;
}>;

export const SeatFlush = Context.Reference<(() => SeatFlushHook) | null>(
  "leaf/SeatFlush",
  { defaultValue: () => null },
);
