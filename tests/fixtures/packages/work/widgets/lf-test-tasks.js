import { Html, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  renderHost,
  renderSource,
  widgetProps,
} from "/runtime/effect-widget.js";

const TestTasks = Html.component({
  name: "TestTasks",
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
        .attr("aria-label", h.props.attrs?.label ?? "Tasks")
        .children(renderSource(h, h.props.children ?? [])),
    ),
});

export default defineWidget("lf-test-tasks", TestTasks);
