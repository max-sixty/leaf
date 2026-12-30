/* Shared authored-tree feature contracts (`WidgetHostFeature`, `IconFeature`) and
   `RenderOverrides` between `authored-tree` (`readings/`), `WidgetHost` (`host/widget-host.ts`),
   and `panel/panel.ts`. */
import { Feature, Schema } from "/vendor/effect-ui.js";
import { objectRef } from "../lib/effect-helpers.js";
import type { SourceElement } from "../state/page-source.js";

/** What a view draws of an authored element in place of what its Source says
 *  (readings/authored-tree.js, `renderSource`): attributes over the authored ones, and the
 *  children in place of the authored ones or the markup the element holds. */
export type RenderOverrides = Readonly<{
  attrs?: Readonly<Record<string, string | boolean | null | undefined>>;
  children?: unknown;
}>;

export const SourceElementRef = objectRef<SourceElement>();

const ElementProps = Schema.Struct({
  node: SourceElementRef,
  overrides: Schema.UndefinedOr(objectRef<RenderOverrides>()),
});

export class WidgetHostFeature extends Feature.Service<WidgetHostFeature>()(
  "leaf/WidgetHost",
  {
    props: ElementProps,
  },
) {}

/** Built-in `<lf-icon>` feature contract, provided by `panel/panel.ts`
 *  so `authored-tree` (`readings/`) renders the icon inside the single document root
 *  without importing upward into `panel/`. */
export class IconFeature extends Feature.Service<IconFeature>()("leaf/Icon", {
  props: ElementProps,
}) {}
