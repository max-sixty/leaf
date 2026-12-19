/* Compiled from late-thread-seat.ts by build/typescript.mjs; edit that file. */ /* A widget that draws its threads' outlet (`ThreadCards`) only once its host's
 * `seated` property is set true, as one that waits on its own drawing does. */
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
import { ThreadCards } from "/runtime/threads.js";

const Message = UiSchema.TaggedEnum({
  SetSeated: { seated: Schema.Boolean },
});

const SeatControl = Mount.makeStream(
  "test/SeatControl",
  { args: {} },
  (node             ) =>
    Stream.callback                     ((queue) =>
      Effect.gen(function* () {
        const host = node.closest("lf-test-seat");
        if (!host) return;
        Object.defineProperty(host, "seated", {
          configurable: true,
          set(seated         ) {
            Queue.offerUnsafe(queue, Message.SetSeated({ seated: Boolean(seated) }));
          },
        });
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => Reflect.deleteProperty(host, "seated")),
        );
      }),
    ),
);

const Seat = Html.component({
  name: "Seat",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ seated: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ seated: false }),
  update: {
    SetSeated: (_$, { seated }) => ({ seated }),
  },
  view: (h, model) =>
    drawRoot(h, (root) =>
      root.children(
        h.div
          .key("outlet")
          .class("test-outlet")
          .onMount(SeatControl({}))
          .children(model.seated ? ThreadCards(h, { key: "cards", props: {} }) : null),
      ),
    ),
});

export default defineWidget("lf-test-seat", Seat);
