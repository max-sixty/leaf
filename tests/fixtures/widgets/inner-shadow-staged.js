/* Compiled from inner-shadow-staged.ts by build/typescript.mjs; edit that file. */ /* A widget that moves the words inside its authored wrapper into its own shadow root,
 * from a Mount on an element inside its view rather than on its root. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { shadowStage } from "/runtime/widget-api.js";

const Stage = Mount.make("test/ReactionStaged", { args: {} }, (node             ) =>
  Effect.sync(() => {
    const host = node.closest("lf-staged");
    if (!(host instanceof HTMLElement)) return Component.noop;
    const authored = node.querySelector("[data-lf-authored]") ?? node;
    shadowStage(host, [...authored.childNodes]);
    return Component.noop;
  }),
);

const Staged = Html.component({
  name: "ReactionStaged",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(
        h.div
          .style({ display: "contents" })
          .onMount(Stage({}))
          .children(
            h.span
              .attr("data-lf-authored", "")
              .style({ display: "contents" })
              .children(drawSource(h, h.props.children ?? [])),
          ),
      ),
    ),
});

export default defineWidget("lf-staged", Staged);
