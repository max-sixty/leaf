/* Compiled from region-widen.ts by build/typescript.mjs; edit that file. */ /* A widget whose region `#box` scrolls sideways, and whose Widen button draws words
 * there that grow past the box's width without resizing it. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  asReadingRegion,
  defineWidget,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({ Next: {} });

export default defineWidget(
  "lf-region-widen",
  Html.component({
    name: "Widen",
    props: Schema.Struct(widgetProps),
    model: Schema.Int,
    message: Message,
  }).make({
    init: () => 0,
    update: { Next: ($) => $.set($.model + 1) },
    view: (h, wide) =>
      drawRoot(h, (root) =>
        root.children(
          h.section.children(
            h.button.on("click", Message.Next()).children("Widen"),
            h.div
              .attr("id", "box")
              .attr("style", "width:200px;overflow-x:auto;white-space:nowrap")
              .pipe(asReadingRegion({ name: "" }))
              .children(h.span.children(wide ? "wide words ".repeat(40) : "short")),
          ),
        ),
      ),
  }),
);
