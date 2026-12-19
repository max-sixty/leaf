/* Compiled from package-thread-actions.ts by build/typescript.mjs; edit that file. */ /* A package's own Thread action controls: Reply sends the typed words, Resolve and
 * Reopen settle the first thread, and React toggles a 👍 on its agent's first message,
 * each through Leaf's `ThreadAction` service. The element says whether the thread is
 * resolved and reacted to, and what the last action's delivery was. */
import { Atom, Command, Html, Schema, UiAtom, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { ThreadAction, readThreads } from "/runtime/threads.js";

const Message = UiSchema.TaggedEnum({
  Typed: { text: Schema.String },
  Clicked: { action: Schema.Literals(["Reply", "Resolve", "Reopen", "React"]) },
  Delivered: { delivery: Schema.String },
});

const ActionsReading = UiAtom.share(
  Atom.make((get) => {
    const thread = readThreads(get).threads[0];
    const agent = thread?.msgs.find((msg) => msg.author === "agent");
    const reacted = Boolean(
      agent?.reactions?.choices.find((choice) => choice.emoji === "👍")?.inForce,
    );
    return {
      thread,
      threadKey: thread?.key ?? "",
      agentKey: agent?.key ?? "",
      resolved: Boolean(thread?.resolved),
      reacted,
    };
  }),
  { name: "ThreadActions.reading" },
);

const ThreadActions = Html.component({
  name: "ThreadActions",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ text: Schema.String, delivery: Schema.NullOr(Schema.String) }),
  message: Message,
  reads: { reading: ActionsReading },
}).make({
  init: () => ({ text: "", delivery: null }),
  update: {
    Typed: ($, { text }) => $.evolve({ text }),
    Clicked: ($, { action }) => {
      const reading = $.reads.reading;
      const command =
        action === "Reply"
          ? ThreadAction.make({
              action: { kind: "reply", thread: reading.threadKey, text: $.model.text },
            })
          : action === "React"
            ? ThreadAction.make({
                action: {
                  kind: "react",
                  thread: reading.threadKey,
                  message: reading.agentKey,
                  emoji: "👍",
                  on: !reading.reacted,
                },
              })
            : ThreadAction.make({
                action: {
                  kind: "resolve",
                  thread: reading.threadKey,
                  resolved: action === "Resolve",
                },
              });
      return $.evolve({ delivery: null }).run(
        command.pipe(Command.map((delivery) => Message.Delivered({ delivery }))),
      );
    },
    Delivered: ($, { delivery }) => $.evolve({ delivery }),
  },
  view: (h, model) =>
    drawRoot(h, (root) =>
      root
        .prop("thread", h.reads.reading.thread)
        .attr("data-lf-resolved", String(h.reads.reading.resolved))
        .attr("data-reacted", String(h.reads.reading.reacted))
        .attr("data-delivery", model.delivery ?? undefined)
        .children(
          h.input
            .attr("aria-label", "Package reply")
            .value(model.text)
            .on("input", ({ value }) => Message.Typed({ text: value })),
          h.button.on("click", Message.Clicked({ action: "Reply" })).children("Reply"),
          h.button
            .on("click", Message.Clicked({ action: "Resolve" }))
            .children("Resolve"),
          h.button
            .on("click", Message.Clicked({ action: "Reopen" }))
            .children("Reopen"),
          h.button.on("click", Message.Clicked({ action: "React" })).children("React"),
        ),
    ),
});

export default defineWidget("lf-thread-actions", ThreadActions);
