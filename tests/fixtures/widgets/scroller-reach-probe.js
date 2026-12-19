/* Compiled from scroller-reach-probe.ts by build/typescript.mjs; edit that file. */ /* A widget that, given a `mode`, draws a box scrolling sideways as a reading region,
 * named `reader` in the `named` mode and unnamed in `unnamed`, and with no mode draws no
 * box. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  asReadingRegion,
  defineWidget,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";

export default defineWidget(
  "lf-reach-probe",
  Html.component({
    name: "ReachProbe",
    props: Schema.Struct(widgetProps),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      drawRoot(h, (root) =>
        root.children(
          h.props.attrs?.mode
            ? h.div
                .attr("id", "box")
                .attr("style", "width:200px;overflow-x:auto;white-space:nowrap")
                .pipe(
                  asReadingRegion({
                    name: h.props.attrs.mode === "named" ? "reader" : "",
                  }),
                )
                .children(
                  h.span
                    .attr("style", "display:inline-block;width:900px")
                    .children("Wide"),
                )
            : h.p.children("No box"),
        ),
      ),
  }),
);
