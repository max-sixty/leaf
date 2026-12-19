/* Compiled from owned-scroll.ts by build/typescript.mjs; edit that file. */ /* `<lf-owned-scroll>`: draws its authored children, marking the child that carries
 * `data-scroll-body` as the widget's scrolling reading region (`data-lf-scroll`). */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";

const OwnedScroll = Html.component({
  name: "OwnedScroll",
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
          .children(
            (h.props.children ?? []).map((child) =>
              typeof child !== "string" && "data-scroll-body" in child.attrs
                ? drawSource(h, child, { attrs: { "data-lf-scroll": "body" } })
                : drawSource(h, child),
            ),
          ),
      ),
    ),
});

export default defineWidget("lf-owned-scroll", OwnedScroll);
