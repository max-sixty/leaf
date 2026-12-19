/* Compiled from min-size-filter.ts by build/typescript.mjs; edit that file. */ /* `<lf-min-size>`: a filter of its own over the `<lf-options>` it holds, built on
 * `FilterShare` as `<lf-filter>` is. Its button shows only the options whose
 * `data-size` is at least 100 KB, and its status counts the options shown and
 * picked. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import { FilterShare } from "/widgets/lf-filter.js";

const Report = Schema.Array(
  Schema.Struct({
    key: Schema.String,
    selected: Schema.optional(Schema.Boolean),
    attrs: Schema.Record(Schema.String, Schema.String),
    text: Schema.String,
  }),
);
const ScopeMsg = UiSchema.TaggedEnum({ Collected: { reports: Schema.Array(Report) } });
const Scope = Html.component({
  name: "Filter",
  props: Schema.Struct({ visible: Schema.NullOr(Schema.Array(Schema.String)) }),
  model: Schema.Null,
  message: ScopeMsg,
  events: ScopeMsg,
  shares: {
    key: FilterShare,
    schema: Schema.NullOr(Schema.Array(Schema.String)),
    value: ({ props }) => props.visible,
    collects: {
      schema: Report,
      onChange: (reports) => ScopeMsg.Collected({ reports }),
    },
  },
}).make({
  init: () => null,
  update: { Collected: ($, { reports }) => $.emit(ScopeMsg.Collected({ reports })) },
  parts: () => ({}),
});

const Msg = UiSchema.TaggedEnum({
  Toggle: {},
  Reported: { reports: Schema.Array(Report) },
});
const MinSize = Html.component({
  name: "MinSize",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ minKb: Schema.Number, reports: Schema.Array(Report) }),
  message: Msg,
}).make({
  init: () => ({ minKb: 0, reports: [] }),
  update: {
    Toggle: ($) => $.evolve({ minKb: $.model.minKb === 0 ? 100 : 0 }),
    Reported: ($, { reports }) => $.evolve({ reports }),
  },
  view: (h, { minKb, reports }) => {
    const items = reports.flat();
    const matched = items
      .filter((i) => Number(i.attrs["data-size"] || 0) >= minKb)
      .map((i) => i.key);
    const visible = minKb > 0 && items.length > 0 ? matched : null;
    const selected = items.filter((i) => i.selected).length;
    return drawRoot(h, (root) =>
      root.children(
        h.div.attr("data-lf-gen", "1").children([
          h.button
            .attr("type", "button")
            .on("click", Msg.Toggle())
            .children(minKb === 0 ? "Only >= 100 KB" : "Show all sizes"),
          " ",
          h.span
            .attr("role", "status")
            .children(
              `${visible ? visible.length : items.length} shown · ${selected} picked`,
            ),
        ]),
        Scope(h, {
          key: "scope",
          props: { visible },
          onEmit: { Collected: ({ reports: next }) => Msg.Reported({ reports: next }) },
          view: () => contents(h, drawSource(h, h.props.children ?? [])),
        }),
      ),
    );
  },
});

export default defineWidget("lf-min-size", MinSize);
