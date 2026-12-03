// Hold a document as the `document` member, an output; the reader that names this
// element owns its views.
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, Members } from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({ Updated: {} });

export const DocumentGallery = Html.component({
  name: "DocumentGallery",
  props: Schema.Struct({}),
  model: Schema.Struct({ edition: Schema.Number }),
  message: Message,
  reads: {
    members: {
      owner: Members,
      optional: true,
      report: ({ edition }) => ({
        document: `# Release note ${edition}\n\nThe library opens on **Sunday**.\n`,
      }),
    },
  },
}).make({
  init: () => ({ edition: 1 }),
  update: {
    Updated: ($) => $.evolve({ edition: $.model.edition + 1 }),
  },
  view: (h) =>
    h.button
      .attr("type", "button")
      .on("click", Message.Updated())
      .children("Update document"),
});

defineWidget("lf-document-gallery", DocumentGallery, {
  members: { document: {} },
});
