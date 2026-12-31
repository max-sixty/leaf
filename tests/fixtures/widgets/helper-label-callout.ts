/* A project's callout that labels itself with a value from a helper module of the same
 * project, which it imports by relative path (`helper-label.ts`). */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  renderSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { label } from "./helper-label.js";

const View = Html.component({
  name: "lf-callout",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    renderHost(h, (root) =>
      root.attr("data-helper", label).children(renderSource(h, h.props.children ?? [])),
    ),
});

export default View satisfies WidgetComponent;
