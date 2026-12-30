/* Compiled from controller-stage.ts by build/typescript.mjs; edit that file. */ /* A declared shadow stage that moves the page's words it holds into its own shadow
 * root as it mounts, so a widget inside it lives under a shadow host. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { mountShadowRoot } from "/runtime/widget-api.js";

const StageMount = Mount.make(
  "test/ControllerStage",
  { args: {} },
  (host             ) =>
    Effect.sync(() => {
      if (!host.shadowRoot) mountShadowRoot(host, [...host.childNodes]);
      return Component.noop;
    }),
);

const ControllerStage = Html.component({
  name: "ControllerStage",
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

export default defineWidget("lf-controller-stage", ControllerStage);
