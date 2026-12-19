/* Compiled from decoration.ts by build/typescript.mjs; edit that file. */ /* A widget whose own code writes generated markup into the page: a caption and a
 * graphic with an id of its own, each marked `data-lf-gen`. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";

const FillDecoration = Mount.make(
  "test/DecorationFill",
  { args: {} },
  (node             ) =>
    Effect.sync(() => {
      node.innerHTML = `
      <p data-lf-gen>Generated caption.</p>
      <svg id="decoration-icon" data-lf-gen viewBox="0 0 20 20"
           width="40" height="40"><path d="M2 18L18 2" /></svg>`;
      return Component.noop;
    }),
);

const Decoration = Html.component({
  name: "Decoration",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(h.div.style({ display: "contents" }).onMount(FillDecoration({}))),
    ),
});

export default defineWidget("lf-decoration", Decoration);
