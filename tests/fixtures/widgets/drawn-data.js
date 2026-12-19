/* Compiled from drawn-data.ts by build/typescript.mjs; edit that file. */ /* `<lf-drawn-data>`: a data widget that draws its source and, in an `<output>`, the
 * `value` Leaf reads from that source. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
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
    drawRoot(h, (root) =>
      root.children(
        h.div.children(
          drawSource(h, h.props.children ?? []),
          h.output.children(h.props.value ?? ""),
        ),
      ),
    ),
});

export default defineWidget("lf-drawn-data", DrawnData);
