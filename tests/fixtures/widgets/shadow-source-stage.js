/* Compiled from shadow-source-stage.ts by build/typescript.mjs; edit that file. */ /* `<lf-source-stage>`: stages its authored children in its own shadow root as it mounts,
 * and draws them from source. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { mountShadowRoot } from "/runtime/widget-api.js";

const StageMount = Mount.make("test/SourceStage", { args: {} }, (host             ) =>
  Effect.sync(() => {
    if (!host.shadowRoot) mountShadowRoot(host, [...host.childNodes]);
    return Component.noop;
  }),
);

const SourceStage = Html.component({
  name: "SourceStage",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.onMount(StageMount({})).children(drawSource(h, h.props.children ?? [])),
    ),
});

export default defineWidget("lf-source-stage", SourceStage);
