/* Compiled from own-controls-stage.ts by build/typescript.mjs; edit that file. */ /* A widget that stages three buttons in its declared shadow tree, which adopts a sheet
 * of its own inside `lf-base`: `bare` has no rule of the widget's, `own` the widget's
 * rule and `library` a rule of a library it layers there. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { mountShadowRoot } from "/runtime/widget-api.js";

const sheet = new CSSStyleSheet();
sheet.replaceSync(`@layer lf-base {
  @layer library { .library { font: 18px Georgia; } }
  .own { font: 20px Georgia; }
}`);

const StageControls = Mount.make(
  "test/OwnControlsStage",
  { args: {} },
  (node             ) =>
    Effect.sync(() => {
      const host = node.closest("lf-own-controls");
      if (!host) return Component.noop;
      const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
      root.adoptedStyleSheets = [sheet];
      mountShadowRoot(
        host,
        ["bare", "own", "library"].map((name) => {
          const button = document.createElement("button");
          button.type = "button";
          button.className = name;
          button.textContent = name;
          return button;
        }),
      );
      return Component.noop;
    }),
);

const OwnControls = Html.component({
  name: "OwnControls",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => drawRoot(h, (root) => root.children(h.div.onMount(StageControls({})))),
});

export default defineWidget("lf-own-controls", OwnControls);
