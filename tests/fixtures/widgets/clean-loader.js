/* Compiled from clean-loader.ts by build/typescript.mjs; edit that file. */ /* A page's own `lf-loader` whose load succeeds: it draws "loaded" and runs clean, the
 * page code a check of what a page authored passes. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";

const Loader = Html.component({
  name: "lf-loader",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => drawRoot(h, (root) => root.children("loaded")),
});

export default defineWidget("lf-loader", Loader);
