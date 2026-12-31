/* Items drawn only in some of a slider's months, as a planting plan or a tabbed table
 * draws them, each an item a comment can name. Served as `lf-month-items-named`, its
 * module also says that the widget's data holds an item it hasn't drawn (`standIn`), and
 * names no other place for it. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  itemMarks,
  type WidgetComponent,
  type WidgetMeta,
  renderHost,
  InputReading,
  widgetProps,
} from "/runtime/effect-widget.js";

const ITEMS = [
  { key: "pear/march", month: 1, label: "Pear in March" },
  { key: "plum/march", month: 1, label: "Plum in March" },
  { key: "pear/august", month: 2, label: "Pear in August" },
  { key: "fig", month: 0, label: "Fig" },
];
const tag =
  new URL(import.meta.url).pathname.split("/").at(-1)?.replace(/\.js$/, "") ?? "";

const Msg = UiSchema.TaggedEnum({ Month: { month: Schema.Number } });
const MonthItems = Html.component({
  name: `MonthItems:${tag}`,
  props: Schema.Struct({
    ...widgetProps,
    plan: Schema.optional(InputReading<string>()),
  }),
  model: Schema.Struct({ month: Schema.Number }),
  message: Msg,
}).make({
  init: () => ({ month: 1 }),
  update: { Month: ($, { month }) => $.evolve({ month: () => month }) },
  view: (h, { month }) =>
    renderHost(h, (root) =>
      root.children(
        h.input
          .attrs({ type: "range", min: "1", max: "2", "aria-label": "Month" })
          .prop("value", String(month))
          .on("input", ({ value }) => Msg.Month({ month: Number(value) })),
        ITEMS.filter((it) => !it.month || it.month === month).map(({ key, label }) =>
          h.button
            .key(key)
            .attrs(
              itemMarks(key, h.props.plan?.origin ?? null, { label, identity: key }),
            )
            .children(label),
        ),
      ),
    ),
});

export const itemLabel: WidgetMeta["itemLabel"] = (key) =>
  ITEMS.find((item) => item.key === key)?.label ?? null;

export const standIn: WidgetMeta["standIn"] = tag.endsWith("-named")
  ? (key: string) => [key]
  : undefined;

export default MonthItems satisfies WidgetComponent;
