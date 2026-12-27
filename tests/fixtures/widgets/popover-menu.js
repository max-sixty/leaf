/* Compiled from popover-menu.ts by build/typescript.mjs; edit that file. */ /* A widget whose menu, a native popover, a plain button opens. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";

const More = Html.component({
  name: "More",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(
        h.button.attrs({ type: "button", popovertarget: "more-menu" }).children("More"),
        h.div
          .attrs({
            id: "more-menu",
            popover: "auto",
            style: "inset: auto auto 10px 10px; margin: 0",
          })
          .children("A widget's words"),
      ),
    ),
});

export default defineWidget("lf-more", More);
