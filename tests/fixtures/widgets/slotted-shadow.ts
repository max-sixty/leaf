/* A widget that draws in a shadow root of its own, its authored words shown through
 * the root's slot. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  renderSource,
  widgetProps,
} from "/runtime/effect-widget.js";

const AttachSlot = Mount.make("test/ShadowedSlot", { args: {} }, (host: HTMLElement) =>
  Effect.sync(() => {
    if (!host.shadowRoot)
      host.attachShadow({ mode: "open" }).append(document.createElement("slot"));
    return Component.noop;
  }),
);

const Shadowed = Html.component({
  name: "TestShadowed",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    renderHost(h, (root) =>
      root.onMount(AttachSlot({})).children(renderSource(h, h.props.children ?? [])),
    ),
});

export default Shadowed satisfies WidgetComponent;
