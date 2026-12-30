/* Compiled from region-inner-bound.ts by build/typescript.mjs; edit that file. */ /* A widget that hands its bound to an inner box with `data-lf-scroll-box` alone; that
 * box, which scrolls the bound, holds words wider than itself. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  asReadingRegion,
  defineWidget,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";

export default defineWidget(
  "lf-region-inner-bound",
  Html.component({
    name: "InnerBound",
    props: Schema.Struct(widgetProps),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      drawRoot(h, (root) =>
        root.children(
          h.section
            .pipe(asReadingRegion({ name: "", scrollable: "start" }))
            .children(
              h.p.children("Toggle"),
              h.div
                .attr("id", "inner")
                .attr("data-lf-scroll-box", "")
                .attr("style", "width:140px;white-space:nowrap")
                .children(
                  h.span
                    .attr("style", "display:inline-block;width:320px")
                    .children("Wide"),
                ),
            ),
        ),
      ),
  }),
);
