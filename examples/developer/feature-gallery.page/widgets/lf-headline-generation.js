/* The gallery's generation: Generate asks the host's model once for a five-word
   headline, and the status line shows it with the model's name, or why none came. */
import { Command, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  renderHost,
  Generate,
  widgetProps,
} from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({
  Pressed: {},
  Answered: { status: Schema.String },
});

const HeadlineGeneration = Html.component({
  name: "HeadlineGeneration",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ status: Schema.String, busy: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ status: "No generation requested.", busy: false }),
  update: {
    Pressed: ($) =>
      $.evolve({ status: "Generating…", busy: true }).run(
        Generate.make({
          input: "Write a five-word headline: A library now opens on Sundays.",
          schema: {
            type: "object",
            properties: { headline: { type: "string" } },
            required: ["headline"],
            additionalProperties: false,
          },
        }).pipe(
          Command.match({
            onSuccess: ({ value, model }) =>
              Message.Answered({ status: `${value.headline} (${model})` }),
            onFailure: (error) => Message.Answered({ status: error.message }),
          }),
        ),
      ),
    Answered: ($, { status }) => $.evolve({ status, busy: false }),
  },
  view: (h, model) =>
    renderHost(h, (root) =>
      root.children(
        h.button
          .attr("type", "button")
          .attr("disabled", model.busy || h.props.readonly ? "" : undefined)
          .on("click", Message.Pressed())
          .children("Generate"),
        h.p.attr("role", "status").children(model.status),
      ),
    ),
});

export default defineWidget("lf-headline-generation", HeadlineGeneration);
