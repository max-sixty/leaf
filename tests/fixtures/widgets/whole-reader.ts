/* A page's own conversation reader (`PrimaryThreadView`) that draws each thread whole, in a
 * `ThreadPart` of `kind: "thread"`, and keeps each reveal Leaf asks of it in
 * `window.revealed`, in the order asked, for a test to read. */
import { Html, Mount, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  widgetProps,
} from "/runtime/effect-widget.js";
import { PrimaryThreadView, type PrimaryEvent, ThreadPart } from "/runtime/threads.js";

type Threads = Extract<PrimaryEvent, { _tag: "Threads" }>["threads"];
const ThreadsSchema = Schema.declare((value): value is Threads => Array.isArray(value));

const revealed: Array<{ thread: string; part: string | null; message: string | null }> =
  [];
Object.assign(window, { revealed });

const Message = UiSchema.TaggedEnum({
  Open: {
    token: Schema.Number,
    thread: Schema.String,
    part: Schema.NullOr(Schema.String),
    message: Schema.NullOr(Schema.String),
  },
  Threads: { token: Schema.Number, threads: ThreadsSchema },
});

const WholeReader = Html.component({
  name: "WholeReader",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ token: Schema.Number, threads: ThreadsSchema }),
  message: Message,
}).make({
  init: () => ({ token: 0, threads: [] }),
  update: {
    Open: ($, { token, thread, part, message }) => {
      revealed.push({ thread, part, message });
      return { ...$.model, token };
    },
    Threads: ($, { token, threads }) => ({ ...$.model, token, threads }),
  },
  view: (h, model) =>
    renderHost(h, (root) =>
      root.children(
        h.div
          .onMount(
            PrimaryThreadView({ ready: model.token }).pipe(
              Mount.map((event) =>
                event._tag === "Open"
                  ? Message.Open({
                      token: event.token,
                      thread: event.thread,
                      part: event.part,
                      message: event.message,
                    })
                  : Message.Threads({ token: event.token, threads: event.threads }),
              ),
            ),
          )
          .children(
            model.threads.map((thread) =>
              ThreadPart(h, {
                key: thread.key,
                props: { kind: "thread", thread: thread.key },
              }),
            ),
          ),
      ),
    ),
});

export default WholeReader satisfies WidgetComponent;
