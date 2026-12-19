/* Compiled from registered-view-toggle.ts by build/typescript.mjs; edit that file. */ /* A registered widget whose own view draws a pressed toggle. Shift advice reads
 * authored control bars, not a widget's view, so it leaves this toggle alone; a click
 * on it sets `window.__widgetToggleClicked`, which says whether the advice pressed it. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";

const ToggleWidget = Html.component({
  name: "ToggleWidget",
  props: Schema.Struct(widgetProps),
  model: Schema.Boolean,
  message: Schema.TaggedStruct("Flip", {}),
}).make({
  init: () => false,
  update: {
    Flip: ($) => {
      Object.assign(window, { __widgetToggleClicked: true });
      return $.set(!$.model);
    },
  },
  view: (h, model) =>
    drawRoot(h, (root) =>
      root.children(
        h.div.children(
          h.button
            .attr("type", "button")
            .attr("id", "widget-view-toggle")
            .attr("aria-pressed", model ? "true" : "false")
            .on("click", { _tag: "Flip" })
            .children(model ? "On" : "Widget view toggle"),
        ),
      ),
    ),
});

export default defineWidget("lf-widget-toggle", ToggleWidget);
