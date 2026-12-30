/* Compiled from shadow-visual.ts by build/typescript.mjs; edit that file. */ /* A clipped shadow-root visual whose drawn surface extends past its host.
 * The fixture preserves separate SVG and host bounds for visual-aim checks. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  declare,
  defineWidget,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";
import { mountShadowRoot } from "/runtime/widget-api.js";

const ShadowVisualMount = Mount.make(
  "test/ShadowVisual",
  { args: {} },
  (host             ) =>
    Effect.suspend(() => {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 220 60");
      svg.setAttribute("width", "220");
      svg.setAttribute("height", "60");
      svg.style.cssText = "display: block; max-width: none";
      svg.innerHTML = `<rect id="wide-surface" x="10" y="10" width="200" height="40"
      rx="8" fill="#dcfce7" stroke="#16a34a" stroke-width="2"></rect>`;
      const release = declare(host, {
        lfParts: {
          read: () => {
            const surface = host.shadowRoot?.querySelector("#wide-surface");
            return surface
              ? [{ id: "wide", element: surface, label: "Clipped wide surface" }]
              : [];
          },
        },
      });
      mountShadowRoot(host, [svg]);
      return Effect.acquireRelease(Effect.succeed(Component.noop), () =>
        Effect.sync(release),
      );
    }),
);

const ShadowVisual = Html.component({
  name: "ShadowVisual",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root
        .style({ display: "block", width: "100px", height: "60px", overflow: "hidden" })
        .onMount(ShadowVisualMount({})),
    ),
});

export default defineWidget("lf-test-shadow-visual", ShadowVisual);
