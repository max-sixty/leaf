/* A widget that moves its authored children into its own shadow root as it mounts, so a
 * widget among them lives under a shadow host. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  renderSource,
  widgetProps,
  mountShadowRoot,
} from "/runtime/leaf.js";

const Stage = Mount.make("test/ShadowStaged", { args: {} }, (host: HTMLElement) =>
  Effect.sync(() => {
    if (!host.shadowRoot) mountShadowRoot(host, [...host.childNodes]);
    return Component.noop;
  }),
);

const Staged = Html.component({
  name: "ShadowStaged",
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
