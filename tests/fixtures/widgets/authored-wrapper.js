/* Compiled from authored-wrapper.ts by build/typescript.mjs; edit that file. */ /* A widget that draws its authored children and nothing of its own: the module a
 * package helper (`add_test_widget`, tests/interact_support.py) gives each tag it
 * upgrades. Leaf serves a widget's module at `widgets/<tag>.js`, so the module reads
 * its tag from its own address and serves every tag as it is. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawAuthored,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";

const tag =
  new URL(import.meta.url).pathname.split("/").at(-1)?.replace(/\.js$/, "") ?? "";

const View = Html.component({
  name: tag,
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) => root.children(drawAuthored(h, h.props.children ?? []))),
});

export default defineWidget(tag, View);
