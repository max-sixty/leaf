/* An intentionally invalid renderer: complete state increments its current
 * count and appends its caption. Replaying it exposes both relative-state faults. */
import { Component, Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  renderSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { setAttrIfChanged } from "/runtime/lib/dom-diff.js";

const ApplyRelative = Mount.make(
  "test/RelativeApply",
  { args: { state: Schema.Any } },
  (host: HTMLElement, _initial, changes) =>
    Stream.runForEach(changes, ({ state }) =>
      Effect.sync(() => {
        if (!state) return;
        setAttrIfChanged(
          host,
          "count",
          Number(host.getAttribute("count")) + Number(state.step.value),
        );
        host.querySelector("pre")?.append(state.caption.value);
      }),
    ).pipe(Effect.as(Component.noop)),
);

const RelativeTally = Html.component({
  name: "RelativeTally",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    renderHost(h, (root) =>
      root
        .onMount(ApplyRelative({ state: h.props.state }))
        .children(renderSource(h, h.props.children ?? [])),
    ),
});

export default RelativeTally satisfies WidgetComponent;
