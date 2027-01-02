/* A drawing with a control of its own for commenting on the part the user picked. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  widgetProps,
  ComposeThread,
} from "/runtime/leaf.js";

const Msg = UiSchema.TaggedEnum({ Commented: {} });
const PickedPart = Html.component({
  name: "PickedPart",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Msg,
}).make({
  init: () => null,
  update: { Commented: ($) => $.run(ComposeThread.make({ item: "thing:sofa" })) },
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        ["thing:sofa", "thing:table"].map((id) =>
          h.div
            .key(id)
            .attrs({
              "data-lf-part": id,
              tabindex: "0",
              style: "width: 8rem; height: 4rem",
            })
            .children(id === "thing:sofa" ? "Sofa" : "Table"),
        ),
        h.button.on("click", Msg.Commented()).children("Comment on the sofa"),
      ),
    ),
});

export default PickedPart satisfies WidgetComponent;
