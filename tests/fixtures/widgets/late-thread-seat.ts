/* A widget that draws its threads' outlet (`ThreadCards`) only once its host's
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
import {
  type WidgetComponent,
  renderHost,
  widgetProps,
} from "/runtime/effect-widget.js";
import { ThreadCards } from "/runtime/threads.js";

const Message = UiSchema.TaggedEnum({
  SetSeated: { seated: Schema.Boolean },
});

const SeatControl = Mount.makeStream(
  "test/SeatControl",
  { args: {} },
  (node: HTMLElement) =>
    Stream.callback<typeof Message.Type>((queue) =>
      Effect.gen(function* () {
        const host = node.closest("lf-test-seat");
        if (!host) return;
        Object.defineProperty(host, "seated", {
          configurable: true,
          set(seated: unknown) {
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
    renderHost(h, (root) =>
      root.children(
        h.div
          .key("outlet")
          .class("test-outlet")
          .onMount(SeatControl({}))
          .children(model.seated ? ThreadCards(h, { key: "cards", props: {} }) : null),
      ),
    ),
});

export default Seat satisfies WidgetComponent;
