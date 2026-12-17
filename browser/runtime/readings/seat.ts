/* Seat feature contract (`SeatFeature`) shared between `authored-tree` (`readings/`)
   and `Seat` (`host/widget-seat.ts`). */
import { Feature, Schema } from "/vendor/effect-ui.js";
import { strictRef } from "../lib/effect-helpers.js";
import type { SourceElement } from "../state/page-source.js";

/** What a view draws of an authored element in place of what its Source says
 *  (readings/authored-tree.js, `drawSource`): attributes over the authored ones, and the
 *  children in place of the authored ones or the markup the element holds. */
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

const ElementProps = Schema.Struct({ node: SourceElementRef, overrides: OverridesRef });

export class SeatFeature extends Feature.Service<SeatFeature>()("leaf/Seat", {
  props: ElementProps,
}) {}

/** Built-in `<lf-panel-trigger>` feature contract, provided by `panel/panel-host.ts`
 *  so `authored-tree` (`readings/`) renders the trigger inside the single document root
 *  without importing upward into `panel/`. */
export class PanelTriggerFeature extends Feature.Service<PanelTriggerFeature>()(
  "leaf/PanelTrigger",
  { props: ElementProps },
) {}
