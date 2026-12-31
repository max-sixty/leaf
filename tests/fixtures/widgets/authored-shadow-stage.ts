/* A widget that moves its authored children into its declared shadow tree as it
 * mounts. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  renderSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { mountShadowRoot } from "/runtime/widget-api.js";

const StageNow = Mount.make("test/ShadowStage", { args: {} }, (node: HTMLElement) =>
  Effect.sync(() => {
    const host = node.closest("lf-shadow-stage");
    if (!host) return Component.noop;
    mountShadowRoot(host, [...node.childNodes]);
    return Component.noop;
  }),
);

const ShadowStage = Html.component({
  name: "ShadowStage",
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
          .onMount(StageNow({}))
          .children(renderSource(h, h.props.children ?? [])),
      ),
    ),
});

export default ShadowStage satisfies WidgetComponent;
