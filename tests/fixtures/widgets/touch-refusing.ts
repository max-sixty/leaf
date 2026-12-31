/* A widget whose module throws on import on a device with touch input, so it draws at a
 * desktop window and fails in its seat on a phone. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  widgetProps,
} from "/runtime/effect-widget.js";

if (matchMedia("(pointer: coarse)").matches)
  throw new Error("This module refuses touch");

const TouchOnly = Html.component({
  name: "TouchOnly",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    renderHost(h, (root) => root.children(h.span.children("Drawn without touch."))),
});

export default TouchOnly satisfies WidgetComponent;
