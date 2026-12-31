/* A widget with a recorded value whose drawing throws once its state is set again as an
 * equal copy, as the render check's replay sets it (render-probes/replay.ts). */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  widgetProps,
  type WidgetState,
} from "/runtime/effect-widget.js";

let first: WidgetState | undefined;
function replayProjection(state: WidgetState | undefined): string {
  if (first === undefined) first = state;
  else if (state !== first) throw new TypeError("replay rejected");
  return String(state?.state?.value ?? "none");
}

const ReplayThrows = Html.component({
  name: "ReplayThrows",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    renderHost(h, (root) =>
      root.children(h.output.children(replayProjection(h.props.state))),
    ),
});

export default ReplayThrows satisfies WidgetComponent;
