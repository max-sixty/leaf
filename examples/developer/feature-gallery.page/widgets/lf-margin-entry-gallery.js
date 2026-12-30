/* lf-margin-entry-gallery: one live margin entry at the gallery's own margin, and the
 * words beside it that say what to try. Every face a margin entry wears is reviewed
 * with `dev/leaf-dev margin-entries`, which draws each as Leaf does.
 *
 * The gallery's own contribution, Inspect projection, is data the view states with
 * `Contribute` from its Model. Leaf draws it beside the gallery and as a labeled row in
 * Page outline, and either press sends `Inspected`, which shows or hides the result the
 * entry discloses. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  Contribute,
  defineWidget,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({
  Inspected: {},
});

const Gallery = Html.component({
  name: "MarginEntryGallery",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ inspecting: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ inspecting: false }),
  update: {
    Inspected: ($) => $.evolve({ inspecting: (inspecting) => !inspecting }),
  },
  view: (h, model) => {
    const id = h.props.id ?? h.props.attrs?.id ?? "";
    const result = `${id}-projection-result`;
    return drawRoot(h, (root) =>
      root
        .onMount(
          Contribute({
            margin: {
              subject: "Margin entry projection",
              entries: [
                {
                  key: "inspect-projection",
                  symbol: "inbox",
                  label: "Inspect projection",
                  context: "Compact face · full row",
                  behavior: "disclosure",
                  rank: "reading",
                  relation: {
                    kind: "element",
                    id: result,
                    expanded: model.inspecting,
                  },
                  message: Message.Inspected(),
                },
              ],
            },
          }),
        )
        .children(
          h.div.class("margin-entry-gallery-projection").children(
            h.strong
              .class("margin-entry-gallery-heading")
              .attr("data-lf-gen", "1")
              .children("Projection"),
            h.span
              .class("margin-entry-gallery-summary")
              .attr("data-lf-gen", "1")
              .children("Compact margin face · full Page outline row"),
            h.p
              .class("margin-entry-gallery-projection-guide")
              .attr("data-lf-gen", "1")
              .children(
                "Use the live Inspect projection control at this exhibit's margin. Press g then Shift+P to find the same disclosure as a labeled Page outline row.",
              ),
            h.p
              .class("margin-entry-gallery-projection-result")
              .attr("data-lf-gen", "1")
              .attr("id", result)
              .attr("hidden", model.inspecting ? undefined : "")
              .children("The same contributed action serves both projections."),
          ),
        ),
    );
  },
});

export default defineWidget("lf-margin-entry-gallery", Gallery);
