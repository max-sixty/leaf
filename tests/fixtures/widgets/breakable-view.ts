/* A view that draws its authored children in a box, and throws as it draws while its
 * `mode` attribute is `broken`, servable under any tag. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  renderSource,
  widgetProps,
} from "/runtime/effect-widget.js";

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

export default BreakableView satisfies WidgetComponent;
