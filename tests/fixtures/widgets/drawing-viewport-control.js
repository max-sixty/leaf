/* Compiled from drawing-viewport-control.ts by build/typescript.mjs; edit that file. */ /* A native offered control inside a drawing viewport: one full-width button, marked
 * as Leaf marks the controls it builds, whose id is the widget's own with `-control`
 * after it. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { offerAttributes } from "/runtime/lib/controls.js";

const DrawingControl = Html.component({
  name: "DrawingControl",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(
        h.button
          .attrs(offerAttributes("button", "drawing-control"))
          .attr("id", `${h.props.id ?? ""}-control`)
          .style({ width: "100%" })
          .children("Inspect"),
      ),
    ),
});

export default defineWidget("lf-test-drawing-control", DrawingControl);
