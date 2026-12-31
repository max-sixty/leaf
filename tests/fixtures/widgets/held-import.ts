/* A widget whose module imports a page file, `page/held.js`, so a test that holds that
 * file holds the widget's upgrade. It draws nothing. */
// @ts-expect-error -- `page/held.js` is an empty file the test serves beside the widget.
import "../held.js";
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  widgetProps,
} from "/runtime/effect-widget.js";

const HeldImport = Html.component({
  name: "HeldImport",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => renderHost(h, (root) => root),
});

export default HeldImport satisfies WidgetComponent;
