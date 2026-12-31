/* A module making the mistake the scaffold's own header warns about: words injected
 * into the widget wearing the chrome face (`lf-ui`), with nothing said about whose
 * they are. It has to be a module, because a page may not author `.lf-ui` —
 * `reserved_marker_errors` refuses it at the door — and no shipped widget makes the
 * mistake, the gate being green. It draws a chrome row after the authored words. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  renderSource,
  widgetProps,
} from "/runtime/effect-widget.js";

const Badge = Html.component({
  name: "lf-badge",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        renderSource(h, h.props.children ?? []),
        h.div.class("lf-ui").children("Sent by the reviewer"),
      ),
    ),
});

export default Badge satisfies WidgetComponent;
