/* Compiled from motion-dot-sketch.ts by build/typescript.mjs; edit that file. */ /* `<lf-dot-sketch>`: a drawing an `<lf-motion>` study drives, which moves its authored
 * `#dot` circle from x 20 to 280 as the study's clock runs from 0 to 1000. */
import { Component, Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { keeps } from "/runtime/lib/keeps.js";
import { MotionClock } from "/widgets/lf-motion.js";

const SyncDot = Mount.make(
  "test/DotSketchSync",
  { args: { time: Schema.Number } },
  (node             , initial, changes) => {
    const draw = (time        ) =>
      keeps(node.querySelector("#dot"), "cx", 20 + (260 * time) / 1000);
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
    drawRoot(h, (root) =>
      root.children(
        h.div
          .style({ display: "contents" })
          .onMount(SyncDot({ time: h.reads.motion?.time ?? 0 }))
          .children(
            h.span
              .attr("data-lf-authored", "")
              .style({ display: "contents" })
              .children(drawSource(h, h.props.children ?? [])),
          ),
      ),
    ),
});

export default defineWidget("lf-dot-sketch", DotSketch);
