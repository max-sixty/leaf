/* A page's own `lf-loader` whose load succeeds: it draws "loaded" and runs clean, the
 * page code a check of what a page authored passes. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  widgetProps,
} from "/runtime/effect-widget.js";

const Loader = Html.component({
  name: "lf-loader",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => renderHost(h, (root) => root.children("loaded")),
});

export default Loader satisfies WidgetComponent;
