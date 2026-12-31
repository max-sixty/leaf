/* `<lf-travel-sketch>`: a drawing an `<lf-motion>` study drives, which moves its
 * authored `#forward` circle right and its `#backward` circle left as the study's clock
 * runs from 0 to 1000. */
import { Component, Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  renderSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { setAttrIfChanged } from "/runtime/lib/dom-diff.js";
import { MotionClock } from "/widgets/lf-motion.js";

const SyncCircles = Mount.make(
  "test/TravelSketchSync",
  { args: { time: Schema.Number } },
  (node: HTMLElement, initial, changes) => {
    const draw = (time: number) => {
      setAttrIfChanged(node.querySelector("#forward"), "cx", 20 + (260 * time) / 1000);
      setAttrIfChanged(
        node.querySelector("#backward"),
        "cx",
        280 - (260 * time) / 1000,
      );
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

const TravelSketch = Html.component({
  name: "TravelSketch",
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

export default TravelSketch satisfies WidgetComponent;
