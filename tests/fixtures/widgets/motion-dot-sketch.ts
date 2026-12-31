/* `<lf-dot-sketch>`: a drawing an `<lf-motion>` study drives, which moves its authored
 * `#dot` circle from x 20 to 280 as the study's clock runs from 0 to 1000. */
import { Component, Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  renderSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { setAttrIfChanged } from "/runtime/lib/dom-diff.js";
import { MotionClock } from "/widgets/lf-motion.js";

const SyncDot = Mount.make(
  "test/DotSketchSync",
  { args: { time: Schema.Number } },
  (node: HTMLElement, initial, changes) => {
    const draw = (time: number) =>
      setAttrIfChanged(node.querySelector("#dot"), "cx", 20 + (260 * time) / 1000);
    return Effect.sync(() => draw(initial.time)).pipe(
      Effect.andThen(
        Stream.runForEach(Stream.drop(changes, 1), ({ time }) =>
          Effect.sync(() => draw(time)),
        ),
      ),
      Effect.as(Component.noop),
    );
  },
);

const DotSketch = Html.component({
  name: "DotSketch",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    motion: {
      provider: MotionClock,
      optional: true,
      report: () => ({ ready: true }),
    },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        h.div
          .style({ display: "contents" })
          .onMount(SyncDot({ time: h.reads.motion?.time ?? 0 }))
          .children(renderSource(h, h.props.children ?? [])),
      ),
    ),
});

export default DotSketch satisfies WidgetComponent;
