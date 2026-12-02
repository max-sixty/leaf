// Hold a document as the `document` output; the reader that names this element owns
// its views.
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { Outputs, defineWidget } from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({ Updated: {} });

export const DocumentGallery = Html.component({
  name: "DocumentGallery",
  props: Schema.Struct({}),
  model: Schema.Struct({ edition: Schema.Number }),
  message: Message,
}).make({
  init: () => ({ edition: 1 }),
  update: {
    Updated: ($) => $.evolve({ edition: $.model.edition + 1 }),
  },
  subscriptions: ({ model: { edition } }) => [
    Outputs({
      document: `# Release note ${edition}\n\nThe library opens on **Sunday**.\n`,
    }),
  ],
  view: (h) =>
    h.button
      .attr("type", "button")
      .on("click", Message.Updated())
      .children("Update document"),
});

defineWidget("lf-document-gallery", DocumentGallery);
