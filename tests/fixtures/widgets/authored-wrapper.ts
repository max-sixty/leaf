/* A widget that draws its authored children and nothing of its own, servable under any
 * tag. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  renderSource,
  widgetProps,
} from "/runtime/effect-widget.js";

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

export default AuthoredWrapper satisfies WidgetComponent;
