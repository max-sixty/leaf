/* Compiled from inner-shadow-stage.ts by build/typescript.mjs; edit that file. */ /* A widget that stages good words in a shadow tree on an inner element of its own,
 * `[data-stage]`, rather than on its host. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { mountShadowRoot } from "/runtime/widget-api.js";

const StageProbe = Mount.make("StageProbe", {}, (node             ) =>
  Effect.sync(() => {
    const p = document.createElement("p");
    p.textContent = "Good words";
    mountShadowRoot(node, [p]);
    return Component.noop;
  }),
);

const Probe = Html.component({
  name: "lf-probe",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(h.div.attr("data-stage", "").onMount(StageProbe())),
    ),
});

export default defineWidget("lf-probe", Probe);
