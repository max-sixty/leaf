/* Compiled from reviewer-badge.ts by build/typescript.mjs; edit that file. */ /* A module making the mistake the scaffold's own header warns about: words injected
 * into the widget wearing the chrome face (`lf-ui`), with nothing said about whose
 * they are. It has to be a module, because a page may not author `.lf-ui` —
 * `reserved_marker_errors` refuses it at the door — and no shipped widget makes the
 * mistake, the gate being green. It draws a chrome row after the authored words. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";

const Badge = Html.component({
  name: "lf-badge",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(
        h.span
          .attr("data-lf-authored", "")
          .style({ display: "contents" })
          .children(drawSource(h, h.props.children ?? [])),
        h.div.class("lf-ui").children("Sent by the reviewer"),
      ),
    ),
});

export default defineWidget("lf-badge", Badge);
