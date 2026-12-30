/* Compiled from capture-art.ts by build/typescript.mjs; edit that file. */ /* A widget that paints a blue rectangle, as SVG, in its declared shadow tree. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { mountShadowRoot } from "/runtime/widget-api.js";

const SVG = "http://www.w3.org/2000/svg";

const StageArt = Mount.make("test/CaptureArtStage", { args: {} }, (node             ) =>
  Effect.sync(() => {
    const host = node.closest("lf-capture-art");
    if (!host || host.shadowRoot) return Component.noop;
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("width", "160");
    svg.setAttribute("height", "100");
    const rect = document.createElementNS(SVG, "rect");
    rect.setAttribute("width", "160");
    rect.setAttribute("height", "100");
    rect.setAttribute("fill", "rgb(30,80,240)");
    svg.append(rect);
    mountShadowRoot(host, [svg]);
    return Component.noop;
  }),
);

const CaptureArt = Html.component({
  name: "CaptureArt",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => drawRoot(h, (root) => root.children(h.div.onMount(StageArt({})))),
});

export default defineWidget("lf-capture-art", CaptureArt);
