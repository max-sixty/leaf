/* A worker fixture draws its authored state, independent of the Atlas example's composition. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { renderHost, renderSource, widgetProps } from "/runtime/leaf.js";

const TestWorker = Html.component({
  name: "TestWorker",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const stateWord = h.props.attrs?.state ?? "";
    return renderHost(h, (root) =>
      root
        .attr("data-state", stateWord || undefined)
        .children(
          renderSource(h, h.props.children ?? []),
          h.div
            .key("line")
            .attr("data-lf-gen", "1")
            .children(h.span.class("lf-state").children(stateWord)),
        ),
    );
  },
});

export default TestWorker;
