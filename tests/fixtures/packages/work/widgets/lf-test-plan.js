import { Html, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  renderHost,
  renderSource,
  widgetProps,
} from "/runtime/effect-widget.js";

const TestPlan = Html.component({
  name: "TestPlan",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    renderHost(h, (root) =>
      root
        .attr("role", "group")
        .attr("aria-label", h.props.attrs?.label ?? "")
        .children(renderSource(h, h.props.children ?? [])),
    ),
});

export default defineWidget("lf-test-plan", TestPlan);
