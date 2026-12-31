/* `<lf-gripped>`: draws its authored words, and as it mounts gives itself a shadow root
 * holding a Move grip (`data-lf-carry="grip"`) beside the slot that shows them. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  renderSource,
  widgetProps,
} from "/runtime/effect-widget.js";

const AttachGrip = Mount.make("test/GrippedShadow", { args: {} }, (node: HTMLElement) =>
  Effect.sync(() => {
    const host = node.closest("lf-gripped");
    if (!host || host.shadowRoot) return Component.noop;
    const root = host.attachShadow({ mode: "open" });
    const button = document.createElement("button");
    button.dataset.lfCarry = "grip";
    button.textContent = "Move";
    root.append(button, document.createElement("slot"));
    return Component.noop;
  }),
);

const Gripped = Html.component({
  name: "Gripped",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        h.div
          .style({ display: "contents" })
          .onMount(AttachGrip({}))
          .children(renderSource(h, h.props.children ?? [])),
      ),
    ),
});

export default Gripped satisfies WidgetComponent;
