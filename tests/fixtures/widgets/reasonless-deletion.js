/* Compiled from reasonless-deletion.ts by build/typescript.mjs; edit that file. */ /* `<lf-deletion>`: a deletion that asks for its reason once Delete is pressed, and
 * throws on any reason given. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { buttonAttributes } from "/runtime/lib/controls.js";

const Message = UiSchema.TaggedEnum({ Asked: {}, Gave: { reason: Schema.String } });

const Deletion = Html.component({
  name: "Deletion",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ asking: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ asking: false }),
  update: {
    Asked: ($) => $.evolve({ asking: true }),
    Gave: (_, { reason }) => {
      throw new RangeError(`no reason may be ${JSON.stringify(reason)}`);
    },
  },
  view: (h, model) =>
    drawRoot(h, (root) =>
      root.children(
        model.asking
          ? h.input
              .attr("aria-label", "Reason")
              .on("change", ({ value }) => Message.Gave({ reason: value }))
          : h.button
              .attrs(buttonAttributes("answer"))
              .on("click", Message.Asked())
              .children("Delete"),
      ),
    ),
});

export default defineWidget("lf-deletion", Deletion);
