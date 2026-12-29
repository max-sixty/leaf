/* Compiled from motion-breaking-sketch.ts by build/typescript.mjs; edit that file. */ /* `<lf-breaking-sketch>`: a drawing an `<lf-motion>` study drives, which tells the study
 * it drew frame 0 and that every later frame broke, so a test reads how the study
 * shows a frame that fails. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { MotionClock, MotionClockMessage } from "/widgets/lf-motion.js";

const Msg = UiSchema.TaggedEnum({
  Frame: {},
});

const BreakingSketch = Html.component({
  name: "BreakingSketch",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ lastTime: Schema.Number, wasPlaying: Schema.Boolean }),
  message: Msg,
  reads: {
    motion: {
      provider: MotionClock,
      optional: true,
      onChange: () => Msg.Frame(),
      report: () => ({ ready: true }),
    },
  },
}).make({
  init: () => ({ lastTime: 0, wasPlaying: false }),
  update: {
    Frame: ($) => {
      const motion = $.reads.motion;
      if (!motion) return $.model;
      const { time, playing } = motion;
      const next = $.evolve({ lastTime: time, wasPlaying: playing });
      if (time === 0) {
        return $.model.lastTime !== 0
          ? next.send(MotionClock, MotionClockMessage.Drew())
          : next;
      }
      if (time !== $.model.lastTime)
        return next.send(
          MotionClock,
          MotionClockMessage.FailedDraw({ message: "the frame broke" }),
        );
      return next;
    },
  },
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(
        h.span
          .attr("data-lf-authored", "")
          .style({ display: "contents" })
          .children(drawSource(h, h.props.children ?? [])),
      ),
    ),
});

export default defineWidget("lf-breaking-sketch", BreakingSketch);
