/* Compiled from stage-at-connect.ts by build/typescript.mjs; edit that file. */ /* A widget that moves its authored children into its declared shadow tree
 * (`shadowStage`) as soon as it connects. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { shadowStage } from "/runtime/widget-api.js";

const StageNow = Mount.make("test/StagedOnConnect", { args: {} }, (node             ) =>
  Effect.sync(() => {
    const host = node.closest("lf-late-stage");
    if (!host) return Component.noop;
    const authored = node.querySelector("[data-lf-authored]") ?? node;
    shadowStage(host, [...authored.childNodes]);
    return Component.noop;
  }),
);

const StagedOnConnect = Html.component({
  name: "StagedOnConnect",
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
          .onMount(StageNow({}))
          .children(
            h.span
              .attr("data-lf-authored", "")
              .style({ display: "contents" })
              .children(drawSource(h, h.props.children ?? [])),
          ),
      ),
    ),
});

export default defineWidget("lf-late-stage", StagedOnConnect);
