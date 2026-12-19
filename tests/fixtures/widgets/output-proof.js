/* Compiled from output-proof.ts by build/typescript.mjs; edit that file. */ /* A widget with a declared output, `count`, that it reports one frame at a time: a
 * valid count, then the output its `output` attribute holds as JSON, then none. While
 * outputs are still to come it shows itself busy. */
import {
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  Busy,
  defineWidget,
  drawRoot,
  WidgetOutput,
  widgetProps,
} from "/runtime/effect-widget.js";

const steps = (
  attrs                                              ,
)                     => [{ count: 2 }, JSON.parse(attrs?.output ?? "null"), null];
const STEPS = 3;

const Msg = UiSchema.TaggedEnum({ Step: {} });

const StepThrough = Mount.makeStream("test/OutputProofStep", { args: {} }, () =>
  Stream.callback                 ((out) =>
    Effect.gen(function* () {
      let frame = 0;
      let left = STEPS - 1;
      const advance = () => {
        frame = 0;
        Queue.offerUnsafe(out, Msg.Step());
        left -= 1;
        if (left > 0) frame = requestAnimationFrame(advance);
      };
      frame = requestAnimationFrame(advance);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          if (frame) cancelAnimationFrame(frame);
        }),
      );
    }),
  ),
);

const OutputProof = Html.component({
  name: "OutputProof",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ step: Schema.Number }),
  message: Msg,
  reads: {
    output: {
      provider: WidgetOutput,
      optional: true,
      report: (model, props) => ({ count: steps(props.attrs)[model.step] ?? null }),
    },
  },
}).make({
  init: () => ({ step: 0 }),
  update: {
    Step: ($) => ($.model.step + 1 < STEPS ? $.evolve({ step: $.model.step + 1 }) : $),
  },
  view: (h, model) =>
    drawRoot(h, (root) =>
      root.children(
        h.span
          .onMount(StepThrough({}))
          .children(model.step + 1 < STEPS && Busy(h, {}), "Output example."),
      ),
    ),
});

export default defineWidget("lf-output-proof", OutputProof);
