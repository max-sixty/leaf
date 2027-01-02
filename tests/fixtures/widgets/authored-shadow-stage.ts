/* A widget that moves its authored children into its declared shadow tree from a Mount on
 * an element inside its view, rather than on its root. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  renderSource,
  widgetProps,
  mountShadowRoot,
} from "/runtime/leaf.js";

const StageNow = Mount.make("test/ShadowStage", { args: {} }, (node: HTMLElement) =>
  Effect.sync(() => {
    mountShadowRoot(node.parentElement!, [...node.childNodes]);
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
