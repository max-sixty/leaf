/* Compiled from overlapping-reader.ts by build/typescript.mjs; edit that file. */ /* A page's own conversation reader (`PrimaryThreadView`) whose view offers its first
 * thread's parts more than once, in places `.slot-a` and `.slot-b`, in the layout its
 * buttons pick: the whole thread before its first message (`whole-first`), that message
 * before the whole thread (`message-first`), or the message twice (`twice`). */
import { Html, Mount, Schema, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { PrimaryThreadView,                    ThreadPart } from "/runtime/threads.js";


const ThreadsSchema = Schema.declare((value)                   => Array.isArray(value));
const LAYOUTS = ["whole-first", "message-first", "twice"]         ;
const Layout = Schema.Literals(LAYOUTS);

const Message = UiSchema.TaggedEnum({
  Open: { token: Schema.Number },
  Threads: { token: Schema.Number, threads: ThreadsSchema },
  Lay: { layout: Layout },
});

const OverlappingReader = Html.component({
  name: "OverlappingReader",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({
    token: Schema.Number,
    threads: ThreadsSchema,
    layout: Layout,
  }),
  message: Message,
}).make({
  init: () => ({ token: 0, threads: [], layout: "whole-first"          }),
  update: {
    Open: ($, { token }) => ({ ...$.model, token }),
    Threads: ($, { token, threads }) => ({ ...$.model, token, threads }),
    Lay: ($, { layout }) => ({ ...$.model, layout }),
  },
  view: (h, model) => {
    const [thread] = model.threads;
    const parts = !thread
      ? []
      : (() => {
          const whole = (at        ) =>
            ThreadPart(h, {
              key: `whole-${at}`,
              props: { kind: "thread", thread: thread.key, class: `slot-${at}` },
            });
          const message = (at        ) =>
            ThreadPart(h, {
              key: `message-${at}`,
              props: {
                kind: "message",
                thread: thread.key,
                message: thread.root.key,
                class: `slot-${at}`,
              },
            });
          return model.layout === "whole-first"
            ? [whole("a"), message("b")]
            : model.layout === "message-first"
              ? [message("a"), whole("b")]
              : [message("a"), message("b")];
        })();
    return drawRoot(h, (root) =>
      root.children(
        h.div
          .onMount(
            PrimaryThreadView({ ready: model.token }).pipe(
              Mount.map((event) =>
                event._tag === "Open"
                  ? Message.Open({ token: event.token })
                  : Message.Threads({ token: event.token, threads: event.threads }),
              ),
            ),
          )
          .children(
            LAYOUTS.map((layout) =>
              h.button
                .key(layout)
                .attr("data-layout", layout)
                .on("click", Message.Lay({ layout }))
                .children(layout),
            ),
            parts,
          ),
      ),
    );
  },
});

export default defineWidget("lf-overlapping-reader", OverlappingReader);
