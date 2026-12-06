/* Reads one obligation's current record on demand for the feature gallery. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { readAtom, readObligations } from "/runtime/widget-api.js";

const Message = UiSchema.TaggedEnum({ Read: {} });

export const ObligationReader = Html.component({
  name: "ObligationReader",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({
    shown: Schema.Boolean,
    text: Schema.String,
  }),
  message: Message,
}).make({
  init: () => ({ shown: false, text: "" }),
  update: {
    Read: ($) => {
      const target = $.props.attrs?.target ?? "";
      const item = readObligations(readAtom).all.find((entry) => entry.id === target);
      return $.evolve({
        shown: true,
        text: JSON.stringify(item, null, 2) ?? "undefined",
      });
    },
  },
  view: (h, model) =>
    h.div.style({ display: "contents" }).children(
      h.button
        .attr("id", "bg-read-question")
        .attr("type", "button")
        .on("click", Message.Read())
        .children("Read current obligation"),
      h.pre
        .attr("id", "bg-question-reading")
        .attr("hidden", model.shown ? undefined : "")
        .children(model.text),
    ),
});

export default defineWidget("lf-obligation-reader", ObligationReader);
