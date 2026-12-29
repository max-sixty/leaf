/* Compiled from slotted-shadow.ts by build/typescript.mjs; edit that file. */ /* A widget that draws in a shadow root of its own, its authored words shown through
 * the root's slot. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";

const AttachSlot = Mount.make("test/ShadowedSlot", { args: {} }, (host             ) =>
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
    drawRoot(h, (root) =>
      root.onMount(AttachSlot({})).children(
        h.span
          .attr("data-lf-authored", "")
          .style({ display: "contents" })
          .children(drawSource(h, h.props.children ?? [])),
      ),
    ),
});

export default defineWidget("lf-test-shadowed", Shadowed);
