/* Compiled from region-subjects.ts by build/typescript.mjs; edit that file. */ /* A widget whose region `reader` names subject `a`, then leaves `subject` out, by turns
 * at each press of Switch. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  asReadingRegion,
  defineWidget,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({ Next: {} });

export default defineWidget(
  "lf-region-subjects",
  Html.component({
    name: "Subjects",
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
            h.button.on("click", Message.Next()).children("Switch"),
            h.div
              .attr("id", "reader")
              .pipe(
                asReadingRegion(
                  shown % 2 ? { name: "reader" } : { name: "reader", subject: "a" },
                ),
              )
              .children(shown % 2 ? "No subject" : "Subject A"),
          ),
        ),
      ),
  }),
);
