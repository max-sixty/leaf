/* Compiled from generated-paint.ts by build/typescript.mjs; edit that file. */ /* A widget whose generated SVG paints one box with a custom property the page never
 * defines, which falls back to black, and one with a property whose fallback resolves
 * to a shipped color. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";

const Paint = Html.component({
  name: "lf-paint",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(
        h.svg
          .attr("width", "160")
          .attr("height", "80")
          .attr("viewBox", "0 0 160 80")
          .children(
            h.rect
              .attr("data-id", "missing")
              .attr("width", "70")
              .attr("height", "70")
              .attr("fill", "var(--accent-glow)"),
            h.rect
              .attr("x", "80")
              .attr("width", "70")
              .attr("height", "70")
              .attr("fill", "var(--diagram-safe)"),
          ),
      ),
    ),
});

export default defineWidget("lf-paint", Paint);
