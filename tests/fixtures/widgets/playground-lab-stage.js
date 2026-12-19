/* Compiled from playground-lab-stage.ts by build/typescript.mjs; edit that file. */ /* `<lf-lab-stage>`: a playground contributor that draws the playground's `tone` and
 * `layout` values, and sets the playground's instruction from them as it mounts and
 * each time they change. */
import {
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { PlaygroundMessage, PlaygroundShare } from "/widgets/lf-playground.js";

const StageMsg = UiSchema.TaggedEnum({
  SetInstruction: { text: Schema.String },
});


const SyncInstruction = Mount.makeStream(
  "test/SyncLabInstruction",
  { args: { text: Schema.String } },
  (_node, initial, changes) =>
    Stream.callback          ((queue) =>
      Effect.gen(function* () {
        let last = initial.text;
        Queue.offerUnsafe(queue, StageMsg.SetInstruction({ text: last }));
        yield* Stream.runForEach(changes, ({ text }) =>
          Effect.sync(() => {
            if (text === last) return;
            last = text;
            Queue.offerUnsafe(queue, StageMsg.SetInstruction({ text }));
          }),
        );
      }),
    ),
);

const LabStage = Html.component({
  name: "test/LabStage",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: StageMsg,
  reads: {
    playground: {
      provider: PlaygroundShare,
      optional: true,
      report: () => ({ slices: { layout: { default: "grid" } } }),
    },
  },
}).make({
  init: () => null,
  update: {
    SetInstruction: ($, { text }) =>
      $.send(PlaygroundShare, PlaygroundMessage.SetInstruction({ text })),
  },
  view: (h) => {
    const values = h.reads.playground?.values ?? {};
    const tone = values.tone ?? "calm";
    const layout = values.layout ?? "grid";
    const text = `Use ${tone} tone with ${layout} layout.`;
    return drawRoot(h, (root) =>
      root.children(
        h.p
          .attr("id", "stage")
          .onMount(SyncInstruction({ text }))
          .children(`${tone} / ${layout}`),
      ),
    );
  },
});

export default defineWidget("lf-lab-stage", LabStage);
