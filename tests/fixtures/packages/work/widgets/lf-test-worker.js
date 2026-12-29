/* Compiled from lf-test-worker.ts by build/typescript.mjs; edit that file. */ /* A worker fixture draws its reported state and the report's note from its own
 * `state`, independent of the Atlas example's composition. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";

const TestWorker = Html.component({
  name: "TestWorker",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const verb = /** @type {any} */ (h.props.state)?.state;
    const stateWord =
      typeof verb?.value === "string" ? verb.value : (h.props.attrs?.state ?? "");
    const note = typeof verb?.detail?.text === "string" ? verb.detail.text : "";
    return drawRoot(h, (root) =>
      root.attr("data-state", stateWord || undefined).children(
        h.span
          .key("authored")
          .attr("data-lf-authored", "")
          .style({ display: "contents" })
          .children(drawSource(h, h.props.children ?? [])),
        h.div
          .key("line")
          .attr("data-lf-gen", "1")
          .children(
            h.span.class("lf-state").children(stateWord),
            note ? [" ", h.span.class("lf-doing").children(note)] : null,
          ),
      ),
    );
  },
});

export default defineWidget("lf-test-worker", TestWorker);
