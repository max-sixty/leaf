/* `<lf-drawn-data>`: a data widget that draws its source and, in an `<output>`, the
 * `value` Leaf reads from that source. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  renderSource,
  widgetProps,
} from "/runtime/effect-widget.js";

const DrawnData = Html.component({
  name: "DrawnData",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(Schema.NullOr(Schema.String)),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        h.div.children(
          renderSource(h, h.props.children ?? []),
          h.output.children(h.props.value ?? ""),
        ),
      ),
    ),
});

export default DrawnData satisfies WidgetComponent;
