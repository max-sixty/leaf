/* Compiled from region-shared-box.ts by build/typescript.mjs; edit that file. */ /* A widget whose bounded box `#reader` a named region `reader` also holds once Switch
 * is pressed, naming subject `a` and no subject by turns. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  asReadingRegion,
  defineWidget,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({ Next: {} });

export default defineWidget(
  "lf-region-shared-box",
  Html.component({
    name: "SharedBox",
    props: Schema.Struct(widgetProps),
    model: Schema.Int,
    message: Message,
  }).make({
    init: () => 0,
    update: { Next: ($) => $.set($.model + 1) },
    view: (h, shown) => {
      const box = h.div
        .attr("id", "reader")
        .style({ height: "240px", overflow: "auto" });
      const held = box.pipe(
        asReadingRegion(
          shown === 0
            ? { name: "", scrollable: "" }
            : shown % 2
              ? { name: "reader", subject: "a", scrollable: "" }
              : { name: "reader", scrollable: "" },
        ),
      );
      return drawRoot(h, (root) =>
        root.children(
          h.section.children(
            h.button.on("click", Message.Next()).children("Switch"),
            held.children(
              Array.from({ length: 130 }, (_, row) =>
                h.p.children(`Row ${row} of ${shown % 2 ? "subject A" : "no subject"}`),
              ),
            ),
          ),
        ),
      );
    },
  }),
);
