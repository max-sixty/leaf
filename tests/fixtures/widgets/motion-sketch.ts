/* A drawing an `<lf-motion>` study drives: as the study's clock runs from 0 to 1000, it
 * moves the authored circles `#dot` and `#forward` from x 20 to 280 and `#backward` from
 * 280 to 20, whichever of them it holds. */
import { Component, Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  renderSource,
  widgetProps,
} from "/runtime/leaf.js";
import { setAttrIfChanged } from "/runtime/lib/dom-diff.js";
import { MotionClock } from "/widgets/lf-motion.js";

const SyncCircles = Mount.make(
  "test/MotionSketchSync",
  { args: { time: Schema.Number } },
  (node: HTMLElement, initial, changes) => {
    const draw = (time: number) => {
      const by = (260 * time) / 1000;
      setAttrIfChanged(node.querySelector("#dot, #forward"), "cx", 20 + by);
      setAttrIfChanged(node.querySelector("#backward"), "cx", 280 - by);
    };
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

const MotionSketch = Html.component({
  name: "MotionSketch",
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
          .onMount(SyncCircles({ time: h.reads.motion?.time ?? 0 }))
          .children(renderSource(h, h.props.children ?? [])),
      ),
    ),
});

export default MotionSketch satisfies WidgetComponent;
