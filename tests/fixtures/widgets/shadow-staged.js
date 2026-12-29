/* Compiled from shadow-staged.ts by build/typescript.mjs; edit that file. */ /* A widget that moves its authored words into its own shadow root as it mounts. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { shadowStage } from "/runtime/widget-api.js";

const Stage = Mount.make("test/GateStaged", { args: {} }, (host             ) =>
  Effect.sync(() => {
    shadowStage(host, [...host.childNodes]);
    return Component.noop;
  }),
);

const Staged = Html.component({
  name: "GateStaged",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.onMount(Stage({})).children(
        h.span
          .attr("data-lf-authored", "")
          .style({ display: "contents" })
          .children(drawSource(h, h.props.children ?? [])),
      ),
    ),
});

export default defineWidget("lf-staged", Staged);
