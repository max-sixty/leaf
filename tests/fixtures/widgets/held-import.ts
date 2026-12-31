/* A widget whose module waits on a page file, `page/held.js`, so a test that holds that
 * file holds the widget's upgrade. It draws nothing. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  widgetProps,
} from "/runtime/effect-widget.js";

await fetch(new URL("../held.js", import.meta.url));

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
