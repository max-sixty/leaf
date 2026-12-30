// Hold a document as the `document` output; the reader that names this element owns
// its views.
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, renderHost, Leaf, widgetProps } from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({ Updated: {} });

export const DocumentGallery = Html.component({
  name: "DocumentGallery",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ edition: Schema.Number }),
  message: Message,
  reads: {
    leaf: {
      provider: Leaf,
      optional: true,
      report: ({ edition }) => ({
        outputs: {
          document: `# Release note ${edition}\n\nThe library opens on **Sunday**.\n`,
        },
      }),
    },
  },
}).make({
  init: () => ({ edition: 1 }),
  update: {
    Updated: ($) => $.evolve({ edition: $.model.edition + 1 }),
  },
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        h.button
          .attr("type", "button")
          .on("click", Message.Updated())
          .children("Update document"),
      ),
    ),
});

export default defineWidget("lf-document-gallery", DocumentGallery);
