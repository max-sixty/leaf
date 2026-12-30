/* A widget that bounds each authored child through `renderSource`'s overrides, marking it
 * `data-lf-scrollable="end"`. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  renderHost,
  renderSource,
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
      renderHost(h, (root) =>
        root.children(
          h.span
            .attr("data-lf-authored", "")
            .style({ display: "contents" })
            .children(
              (h.props.children ?? []).map((child) =>
                typeof child === "string"
                  ? child
                  : renderSource(h, child, { attrs: { "data-lf-scrollable": "end" } }),
              ),
            ),
        ),
      ),
  }),
);
