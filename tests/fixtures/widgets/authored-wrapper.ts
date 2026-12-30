/* A widget that draws its authored children and nothing of its own. A test serves it
 * under any tag, which it reads from the address Leaf serves it at
 * (`widgets/<tag>.js`). */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  renderHost,
  renderSource,
  widgetProps,
} from "/runtime/effect-widget.js";

const tag =
  new URL(import.meta.url).pathname.split("/").at(-1)?.replace(/\.js$/, "") ?? "";

const AuthoredWrapper = Html.component({
  name: "AuthoredWrapper",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    renderHost(h, (root) => root.children(renderSource(h, h.props.children ?? []))),
});

export default defineWidget(tag, AuthoredWrapper);
