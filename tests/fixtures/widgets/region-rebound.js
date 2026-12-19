/* Compiled from region-rebound.ts by build/typescript.mjs; edit that file. */ /* A widget whose box its view bounds, then unbounds, then names `bound` and bounds
 * again, one step for each press of Next. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  asReadingRegion,
  defineWidget,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({ Next: {} });

const states = [
  { name: "", bound: "start" },
  { name: "" },
  { name: "bound", bound: "end" },
]         ;

export default defineWidget(
  "lf-region-rebound",
  Html.component({
    name: "Rebound",
    props: Schema.Struct(widgetProps),
    model: Schema.Int,
    message: Message,
  }).make({
    init: () => 0,
    update: { Next: ($) => $.set($.model + 1) },
    view: (h, shown) =>
      drawRoot(h, (root) =>
        root.children(
          h.section.children(
            h.button.on("click", Message.Next()).children("Next"),
            h.div
              .attr("id", "box")
              .style({ height: "120px", overflow: "auto" })
              .pipe(asReadingRegion(states[Math.min(shown, 2)] ?? states[0]))
              .children(
                Array.from({ length: 40 }, (_, row) => h.p.children(`Row ${row}`)),
              ),
          ),
        ),
      ),
  }),
);
