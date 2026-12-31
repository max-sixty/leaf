/* A widget that moves its authored children into its declared shadow tree only when
 * asked: its element's `stage()` stages them (`mountShadowRoot`). */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  renderSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { mountShadowRoot } from "/runtime/widget-api.js";

const AttachStage = Mount.make(
  "test/LateStageAttach",
  { args: {} },
  (node: HTMLElement) =>
    Effect.sync(() => {
      const host = node.closest("lf-late-stage");
      if (host) {
        Object.assign(host, {
          stage: () => {
            mountShadowRoot(host, [...node.childNodes]);
          },
        });
      }
      return Component.noop;
    }),
);

const LateStage = Html.component({
  name: "LateStage",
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
          .onMount(AttachStage({}))
          .children(renderSource(h, h.props.children ?? [])),
      ),
    ),
});

export default LateStage satisfies WidgetComponent;
