/* Compiled from switching-reader.ts by build/typescript.mjs; edit that file. */ /* A page's own conversation reader (`PrimaryThreadView`) that draws each thread whole
 * (`kind: "thread"`) until its Split button switches it to a part for each message
 * (`kind: "message"`) and one for the reply (`kind: "reply"`), each in a place of its
 * own: `.whole-slot`, `.msg-slot` and `.reply-slot`; its Reply button switches it to the
 * reply part alone. */
import { Html, Mount, Schema, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { PrimaryThreadView,                    ThreadPart } from "/runtime/threads.js";


const ThreadsSchema = Schema.declare((value)                   => Array.isArray(value));
const Mode = Schema.Literals(["whole", "split", "reply"]);

const Message = UiSchema.TaggedEnum({
  Open: { token: Schema.Number },
  Threads: { token: Schema.Number, threads: ThreadsSchema },
  SetMode: { mode: Mode },
});

const SwitchingReader = Html.component({
  name: "SwitchingReader",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ token: Schema.Number, threads: ThreadsSchema, mode: Mode }),
  message: Message,
}).make({
  init: () => ({ token: 0, threads: [], mode: "whole"          }),
  update: {
    Open: ($, { token }) => ({ ...$.model, token }),
    Threads: ($, { token, threads }) => ({ ...$.model, token, threads }),
    SetMode: ($, { mode }) => ({ ...$.model, mode }),
  },
  view: (h, model) =>
    drawRoot(h, (root) =>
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
            h.button
              .key("toggle")
              .class("switch-split")
              .on("click", Message.SetMode({ mode: "split" }))
              .children("Split"),
            h.button
              .key("reply")
              .class("switch-reply")
              .on("click", Message.SetMode({ mode: "reply" }))
              .children("Reply"),
            model.threads.map((thread) =>
              model.mode === "whole"
                ? ThreadPart(h, {
                    key: `whole-${thread.key}`,
                    props: { kind: "thread", thread: thread.key, class: "whole-slot" },
                  })
                : h.div.key(`split-${thread.key}`).children(
                    (model.mode === "split" ? thread.turns : []).map((turn) =>
                      ThreadPart(h, {
                        key: `msg-${turn.key}`,
                        props: {
                          kind: "message",
                          thread: thread.key,
                          message: turn.key,
                          class: "msg-slot",
                        },
                      }),
                    ),
                    ThreadPart(h, {
                      key: `reply-${thread.key}`,
                      props: { kind: "reply", thread: thread.key, class: "reply-slot" },
                    }),
                  ),
            ),
          ),
      ),
    ),
});

export default defineWidget("lf-switching-reader", SwitchingReader);
