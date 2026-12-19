/* Compiled from primary-message-reader.ts by build/typescript.mjs; edit that file. */ /* A primary reader that draws one message of the first thread rather than the whole
 * thread: the message the reader was last asked to open, else the thread's root. Its
 * inner element says which message it was asked to open. */
import { Html, Mount, Schema, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import {                    PrimaryReader, ThreadPart } from "/runtime/threads.js";


const Threads = Schema.declare((value)                   => Array.isArray(value));

const Message = UiSchema.TaggedEnum({
  Threads: { token: Schema.Number, threads: Threads },
  Open: { token: Schema.Number, message: Schema.NullOr(Schema.String) },
});

const MessageReader = Html.component({
  name: "MessageReader",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({
    token: Schema.Number,
    threads: Threads,
    message: Schema.NullOr(Schema.String),
  }),
  message: Message,
}).make({
  init: () => ({ token: 0, threads: [], message: null }),
  update: {
    Threads: ($, { token, threads }) => ({ ...$.model, token, threads }),
    Open: ($, { token, message }) => ({ ...$.model, token, message }),
  },
  view: (h, model) => {
    const thread = model.threads[0];
    const chosen = thread?.turns.find(
      (turn) => turn.key === (model.message ?? thread.root.key),
    );
    return drawRoot(h, (root) =>
      root.children(
        h.div
          .attr("data-message", model.message ?? "")
          .onMount(
            PrimaryReader({ ready: model.token }).pipe(
              Mount.map((event) =>
                event._tag === "Open"
                  ? Message.Open({ token: event.token, message: event.message })
                  : Message.Threads({ token: event.token, threads: event.threads }),
              ),
            ),
          )
          .children(
            thread && chosen
              ? ThreadPart(h, {
                  key: "outlet",
                  props: { kind: "message", thread: thread.key, message: chosen.key },
                })
              : h.section.key("empty"),
          ),
      ),
    );
  },
});

export default defineWidget("lf-message-reader", MessageReader);
