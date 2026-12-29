/* Compiled from helper-label-callout.ts by build/typescript.mjs; edit that file. */ /* A project's callout that labels itself with a value from a helper module of the same
 * project, which it imports by relative path (`helper-label.ts`). */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { label } from "./helper-label.js";

const View = Html.component({
  name: "lf-callout",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.attr("data-helper", label).children(
        h.span
          .attr("data-lf-authored", "")
          .style({ display: "contents" })
          .children(drawSource(h, h.props.children ?? [])),
      ),
    ),
});

export default defineWidget("lf-callout", View);
