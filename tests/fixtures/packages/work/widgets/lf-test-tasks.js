/* Compiled from lf-test-tasks.ts by build/typescript.mjs; edit that file. */ import { Html, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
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
    drawRoot(h, (root) =>
      root
        .attr("role", "group")
        .attr("aria-label", h.props.attrs?.label ?? "Tasks")
        .children(
          h.span
            .attr("data-lf-authored", "")
            .style({ display: "contents" })
            .children(drawSource(h, h.props.children ?? [])),
        ),
    ),
});

export default defineWidget("lf-test-tasks", TestTasks);
