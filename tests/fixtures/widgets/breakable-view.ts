/* A view that draws its authored children in a box, and throws as it draws while its
 * `mode` attribute is `broken`. A test serves it under any tag, which it reads from
 * the address Leaf serves it at (`widgets/<tag>.js`), and may hold its module to read
 * the view as it loads. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  renderHost,
  renderSource,
  widgetProps,
} from "/runtime/effect-widget.js";

const tag =
  new URL(import.meta.url).pathname.split("/").at(-1)?.replace(/\.js$/, "") ?? "";

const BreakableView = Html.component({
  name: "BreakableView",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    if (h.props.attrs?.mode === "broken") throw new Error("cannot draw");
    return renderHost(h, (root) =>
      root.children(h.div.children(renderSource(h, h.props.children ?? []))),
    );
  },
});

export default defineWidget(tag, BreakableView);
