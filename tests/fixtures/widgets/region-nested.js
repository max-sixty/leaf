/* Compiled from region-nested.ts by build/typescript.mjs; edit that file. */ /* A widget holding a region nested in another of the same name, `reader`: the outer one
 * is the host's region, whose heading is a button. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  asReadingRegion,
  defineWidget,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";

const reader = asReadingRegion({ name: "reader" });

export default defineWidget(
  "lf-region-nested",
  Html.component({
    name: "Nested",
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
            .attr("id", "host")
            .attr("data-lf-scroll-host", "reader")
            .children(
              h.header.children(h.button.children("Heading")),
              reader(
                h.div.attr("id", "outer").style({ height: "160px", overflow: "auto" }),
              ).children(
                reader(
                  h.div.attr("id", "inner").style({ height: "80px", overflow: "auto" }),
                ).children(h.p.style({ height: "1200px" }).children("Inner reading")),
                h.p.style({ height: "1000px" }).children("Outer reading"),
              ),
            ),
        ),
      ),
  }),
);
