/* Compiled from region-own-bound.ts by build/typescript.mjs; edit that file. */ /* A widget that bounds a box with no inner box, so the box scrolls the bound itself;
 * nothing marks it a scroller. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  asReadingRegion,
  defineWidget,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";

export default defineWidget(
  "lf-region-own-bound",
  Html.component({
    name: "OwnBound",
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
            .attr("id", "own")
            .pipe(asReadingRegion({ name: "", bound: "start" }))
            .attr(
              "style",
              "max-block-size:60px;overflow:auto;width:140px;white-space:nowrap",
            )
            .children(
              h.span.attr("style", "display:inline-block;width:320px").children("Wide"),
            ),
        ),
      ),
  }),
);
