/* A widget that moves its authored words into its own shadow root as it mounts. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  renderSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { mountShadowRoot } from "/runtime/widget-api.js";

const Stage = Mount.make("test/GateStaged", { args: {} }, (host: HTMLElement) =>
  Effect.sync(() => {
    mountShadowRoot(host, [...host.childNodes]);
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
    renderHost(h, (root) =>
      root.onMount(Stage({})).children(renderSource(h, h.props.children ?? [])),
    ),
});

export default Staged satisfies WidgetComponent;
