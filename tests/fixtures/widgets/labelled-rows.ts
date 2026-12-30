/* Rows named by their labels alone, with no `itemLabel` to name one that has gone. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  itemMarks,
  defineWidget,
  renderHost,
  InputReading,
  widgetProps,
} from "/runtime/effect-widget.js";

type RowData = readonly { readonly key: string; readonly value: string }[];

const Rows = Html.component({
  name: "Rows",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(InputReading<RowData>()),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        (h.props.value?.value ?? []).map(({ key, value }) =>
          h.p
            .key(key)
            .attrs(itemMarks(key, null, { label: `Service ${key}`, identity: key }))
            .children(value),
        ),
      ),
    ),
});

export default defineWidget("lf-feed", Rows);
