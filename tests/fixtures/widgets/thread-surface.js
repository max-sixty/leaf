/* Compiled from thread-surface.ts by build/typescript.mjs; edit that file. */ /* A widget that seats the threads about its two datums, `first` and `second`, each in
 * an outlet of class `test-outlet` beside its words. Setting its host's `seated`
 * property to false takes both outlets away, and true restores them. */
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
  datumMarks,
  defineWidget,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";
import { ThreadCards } from "/runtime/threads.js";

const Message = UiSchema.TaggedEnum({
  SetSeated: { seated: Schema.Boolean },
});

const SurfaceControl = Mount.makeStream(
  "TestSurfaceControl",
  { args: {} },
  (node             ) =>
    Stream.callback                     ((queue) =>
      Effect.gen(function* () {
        const host = node.closest("lf-test-surface");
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

const TestSurface = Html.component({
  name: "TestSurface",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ seated: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ seated: true }),
  update: {
    SetSeated: (_$, { seated }) => ({ seated }),
  },
  view: (h, model) =>
    drawRoot(h, (root) =>
      root.children(
        h.div
          .style({ display: "contents" })
          .onMount(SurfaceControl({}))
          .children(
            ["first", "second"].map((key) =>
              h.section
                .key(key)
                .attrs(datumMarks(key, null))
                .children(
                  h.p.key("words").children(`${h.props.id ?? ""} ${key} datum`),
                  model.seated
                    ? ThreadCards(h, {
                        key: `cards-${key}`,
                        props: { datum: key, class: "test-outlet" },
                      })
                    : null,
                ),
            ),
          ),
      ),
    ),
});

export default defineWidget("lf-test-surface", TestSurface);
