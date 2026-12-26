/* Compiled from picked-part.ts by build/typescript.mjs; edit that file. */ /* A drawing with a control of its own for commenting on the part the user picked. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { ComposeThread } from "/runtime/threads.js";

const Msg = UiSchema.TaggedEnum({ Commented: {} });
const PickedPart = Html.component({
  name: "PickedPart",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Msg,
}).make({
  init: () => null,
  update: { Commented: ($) => $.run(ComposeThread.make({ datum: "thing:sofa" })) },
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(
        ["thing:sofa", "thing:table"].map((id) =>
          h.div
            .key(id)
            .attrs({ "data-lf-part": id, style: "width: 8rem; height: 4rem" })
            .children(id === "thing:sofa" ? "Sofa" : "Table"),
        ),
        h.button.on("click", Msg.Commented()).children("Comment on the sofa"),
      ),
    ),
});

export default defineWidget("lf-picked-part", PickedPart);
