/* Compiled from bounded-authored-child.ts by build/typescript.mjs; edit that file. */ /* A widget that bounds each authored child through `drawSource`'s overrides, marking it
 * `data-lf-scrollable="end"`. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";

export default defineWidget(
  "lf-bounds-child",
  Html.component({
    name: "BoundsChild",
    props: Schema.Struct(widgetProps),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      drawRoot(h, (root) =>
        root.children(
          h.span
            .attr("data-lf-authored", "")
            .style({ display: "contents" })
            .children(
              (h.props.children ?? []).map((child) =>
                typeof child === "string"
                  ? child
                  : drawSource(h, child, { attrs: { "data-lf-scrollable": "end" } }),
              ),
            ),
        ),
      ),
  }),
);
