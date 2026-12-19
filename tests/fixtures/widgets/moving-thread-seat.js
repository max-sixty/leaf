/* Compiled from moving-thread-seat.ts by build/typescript.mjs; edit that file. */ /* A widget with one datum, `row`, and two outlets, `[data-seat=a]` and `[data-seat=b]`:
 * its threads' outlet (`ThreadCards`) stands in the one its host's `side` property
 * names, and its Comment button opens a comment box on the datum. */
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
import { ComposeThread, ThreadCards } from "/runtime/threads.js";

const Side = Schema.NullOr(Schema.Literals(["a", "b"]));

const Message = UiSchema.TaggedEnum({
  SetSide: { side: Side },
  Compose: {},
});

const MoveSeatControl = Mount.makeStream(
  "MoveSeatControl",
  { args: {} },
  (node             ) =>
    Stream.callback                     ((queue) =>
      Effect.gen(function* () {
        const host = node.closest("lf-test-seat");
        if (!host) return;
        Object.defineProperty(host, "side", {
          configurable: true,
          set(side                  ) {
            Queue.offerUnsafe(queue, Message.SetSide({ side }));
          },
        });
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => Reflect.deleteProperty(host, "side")),
        );
      }),
    ),
);

const MoveSeat = Html.component({
  name: "MoveSeat",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ side: Side }),
  message: Message,
}).make({
  init: () => ({ side: "a" }),
  update: {
    SetSide: (_$, { side }) => ({ side }),
    Compose: ($) => $.run(ComposeThread.make({ datum: "row" })),
  },
  view: (h, model) =>
    drawRoot(h, (root) =>
      root.children(
        h.section
          .attrs(datumMarks("row", null))
          .style({ display: "block", height: "360px", overflow: "auto" })
          .onMount(MoveSeatControl({}))
          .children(
            h.p.key("label").children("Source row"),
            h.button
              .key("open")
              .class("open-compose")
              .on("click", Message.Compose())
              .children("Comment"),
            (["a", "b"]         ).map((name) =>
              h.div
                .key(`seat-${name}`)
                .attr("data-seat", name)
                .children(
                  model.side === name
                    ? ThreadCards(h, { key: `cards-${name}`, props: { datum: "row" } })
                    : null,
                ),
            ),
          ),
      ),
    ),
});

export default defineWidget("lf-test-seat", MoveSeat);
