/* Compiled from decision-trial.ts by build/typescript.mjs; edit that file. */ /* `<lf-trial>`: draws its authored children in a box whose `data-decision` is the
 * `decision` its `decide` verb's detail holds, or "open". */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";

const Trial = Html.component({
  name: "lf-trial",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const decided = h.props.state?.decide?.detail?.decision;
    const decision = typeof decided === "string" ? decided : "open";
    return drawRoot(h, (root) =>
      root.children(
        h.div
          .style({ display: "contents" })
          .attr("data-decision", decision)
          .children(
            h.span
              .attr("data-lf-authored", "")
              .style({ display: "contents" })
              .children(drawSource(h, h.props.children ?? [])),
          ),
      ),
    );
  },
});

export default defineWidget("lf-trial", Trial);
