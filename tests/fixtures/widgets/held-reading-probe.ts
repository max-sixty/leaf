/* A widget whose held reading (`HoldReading`) shows the value its host's `value`
 * property was last set to, once its growth goes unseen. */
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
  HoldReading,
  widgetProps,
} from "/runtime/effect-widget.js";

const Msg = UiSchema.TaggedEnum({
  SetValue: { value: Schema.String },
  Held: { value: Schema.String, pending: Schema.Boolean },
});

const HoldValue = HoldReading(
  { value: Schema.String },
  { current: ({ value }) => value },
);

const ProbeControl = Mount.makeStream(
  "test/HeldProbeControl",
  { args: {} },
  (node: HTMLElement) =>
    Stream.callback<typeof Msg.Type>((queue) =>
      Effect.gen(function* () {
        const host = node.closest("lf-held-probe");
        if (!host) return;
        Object.defineProperty(host, "value", {
          configurable: true,
          set(value: unknown) {
            Queue.offerUnsafe(queue, Msg.SetValue({ value: String(value) }));
          },
        });
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => Reflect.deleteProperty(host, "value")),
        );
      }),
    ),
);

const Probe = Html.component({
  name: "HeldProbe",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({
    value: Schema.String,
    shown: Schema.String,
    pending: Schema.Boolean,
  }),
  message: Msg,
}).make({
  init: () => ({ value: "first", shown: "first", pending: false }),
  update: {
    SetValue: ($, { value }) => $.evolve({ value }),
    Held: ($, { value, pending }) => $.evolve({ shown: value, pending }),
  },
  view: (h, model) =>
    renderHost(h, (root) =>
      root.children(
        h.div
          .style({ display: "contents" })
          .onMount(ProbeControl({}))
          .children(
            h.p
              .class("probe-region")
              .onMount(
                HoldValue({ value: model.value }).pipe(
                  Mount.map(({ shown, pending }) =>
                    Msg.Held({ value: shown, pending }),
                  ),
                ),
              )
              .children(model.shown),
          ),
      ),
    ),
});

export default Probe satisfies WidgetComponent;
