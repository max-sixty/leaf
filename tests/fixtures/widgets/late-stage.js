/* Compiled from late-stage.ts by build/typescript.mjs; edit that file. */ /* A widget that moves its authored children into its declared shadow tree only when
 * asked: its element's `stage()` stages them (`shadowStage`). */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { shadowStage } from "/runtime/widget-api.js";

const AttachStage = Mount.make(
  "test/LateStageAttach",
  { args: {} },
  (node             ) =>
    Effect.sync(() => {
      const host = node.closest("lf-late-stage");
      if (host) {
        Object.assign(host, {
          stage: () => {
            const authored = node.querySelector("[data-lf-authored]") ?? node;
            shadowStage(host, [...authored.childNodes]);
          },
        });
      }
      return Component.noop;
    }),
);

const LateStage = Html.component({
  name: "LateStage",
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
          .onMount(AttachStage({}))
          .children(
            h.span
              .attr("data-lf-authored", "")
              .style({ display: "contents" })
              .children(drawSource(h, h.props.children ?? [])),
          ),
      ),
    ),
});

export default defineWidget("lf-late-stage", LateStage);
