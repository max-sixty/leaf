/* A data widget, `<lf-source-view>`, that draws a fixed phrase in place of its source,
 * so a test can tell its drawing from the fallback face its source shows while its
 * module loads. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  widgetProps,
} from "/runtime/effect-widget.js";

const SourceView = Html.component({
  name: "SourceView",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    renderHost(h, (root) => root.children(h.span.children("Rendered evidence"))),
});

export default SourceView satisfies WidgetComponent;
