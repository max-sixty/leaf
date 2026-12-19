/* Compiled from item-link.ts by build/typescript.mjs; edit that file. */ /* A button that travels (`Navigate`) to the part, named by its `key` attribute, of the
 * element its `for` attribute refers to. */
import { Command, Component, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  Navigate,
  widgetProps,
} from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({ Clicked: {} });
const ItemLink = Html.component({
  name: "ItemLink",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({}),
  message: Message,
}).make({
  init: () => ({}),
  update: {
    Clicked: ($) =>
      $.run(
        Navigate.make({
          to: {
            datum: $.props.attrs?.key ?? "",
            reference: "for",
            success: "",
            missing: "",
            focus: true,
          },
        }).pipe(Command.map(() => Component.noop)),
      ),
  },
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(
        h.button
          .on("click", Message.Clicked())
          .children(`Open ${h.props.attrs?.key ?? ""}`),
      ),
    ),
});

export default defineWidget("lf-item-link", ItemLink);
