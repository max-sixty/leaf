/* A worker with no base class, which draws the report in force on its agent-written
 * `state` verb: the value, and the report's note or "no report yet". */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  widgetProps,
} from "/runtime/effect-widget.js";

const PlainWorker = Html.component({
  name: "PlainWorker",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const state = h.props.state?.state;
    const text = `${state?.value ?? ""}: ${state?.detail?.text ?? "no report yet"}`;
    return renderHost(h, (root) => root.children(h.output.children(text)));
  },
});

export default PlainWorker satisfies WidgetComponent;
