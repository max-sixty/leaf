/* Atlas task rows keep their authored hierarchy and report identity. A row marked
 * `talk` shows the conversations about it at its foot, where its Comment control opens
 * the box that starts one.
 *
 * An Effect UI component (runtime/effect-widget.js) draws on both sides of the authored
 * children, so its view holds them in the place it gives them (`authored`): the status
 * Leaf's reading gives above them, and the row's conversations and Comment control under
 * them. The page's theme.css styles what the view draws. A Mount on the row gives the
 * host its record and its name, a group named by its leading `<strong>`, read where the
 * view has drawn it.
 *
 * Every thread the row is offered is about the row itself, so its threads stand in one
 * declarative `ThreadSeat` mount (`runtime/threads.js`), whose second send, Send & pause,
 * holds the task while its thread is open. The Comment control gives way to the box while
 * Leaf seats the comment box in this row
 * (`readThreads(get, host).composing?.seated`). */
import {
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { ComposeThread, ThreadSeat, readThreads } from "/runtime/threads.js";
import {
  authored,
  authoredProps,
  defineWidget,
  widgetProps,
} from "/runtime/effect-widget.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { afterCommit } from "/runtime/lib/effect-helpers.js";
import { keeps } from "/runtime/lib/keeps.js";

const Message = UiSchema.TaggedEnum({
  PressedComment: {},
});

// The host's record of its status, and its name as a group, which its leading
// `<strong>` gives. The view draws that `<strong>` anew where it places the author's
// children, and where a revision changes them, so the Mount follows `authored` and
// `placing` and reads the drawn `<strong>` once the draw commits.
const Record = Mount.make(
  "RecordAtlasTask",
  {
    args: {
      status: Schema.NullOr(Schema.String),
      authored: Schema.Any,
      placing: Schema.Any,
    },
  },
  (row, _args, changes) =>
    Stream.runForEach(changes, ({ status }) =>
      Effect.andThen(
        afterCommit,
        Effect.sync(() => {
          const host = /** @type {HTMLElement} */ (row.closest("lf-atlas-task"));
          const title = row.querySelector(":scope > [data-lf-authored] > strong");
          keeps(host, "role", "group");
          if (status !== null) keeps(host, "status", status);
          if ((host.ariaLabelledByElements?.[0] ?? null) !== title)
            host.ariaLabelledByElements = title ? [title] : null;
        }),
      ),
    ).pipe(Effect.as(Component.noop)),
);

export const AtlasTask = Html.component({
  name: "AtlasTask",
  props: Schema.Struct({
    ...widgetProps,
    ...authoredProps,
    talk: Schema.Boolean,
    commentable: Schema.Boolean,
    writing: Schema.Boolean,
  }),
  model: Schema.Struct({}),
  message: Message,
}).make({
  init: () => ({}),
  update: {
    PressedComment: ($) => $.run(ComposeThread.make({})),
  },
  view: (h) => {
    const { talk, commentable, writing } = h.props;
    const value = /** @type {any} */ (h.props.state)?.status?.value;
    const status = typeof value === "string" ? value : null;
    return h.div
      .class("atlas-task-row")
      .style({ display: "contents" })
      .onMount(Record({ status, authored: h.props.authored, placing: h.props.placing }))
      .children(
        h.p
          .key("state")
          .class("atlas-task-state")
          .attr("data-lf-gen", "1")
          .attr("data-lf-said", "")
          .children(status ?? ""),
        authored(h).key("authored"),
        talk
          ? h.div
              .key("threads")
              .attrs(offerAttributes("div", "atlas-task-threads"))
              .onMount(ThreadSeat({ hold: "Send & pause" }))
          : null,
        talk
          ? actionPress(h, "symbol", "atlas-task-comment", undefined, {
              action: "comment",
            })
              .key("comment")
              .attr("hidden", writing || !commentable ? "" : undefined)
              .on("click", Message.PressedComment())
          : null,
      );
  },
});

defineWidget("lf-atlas-task", AtlasTask, {
  inputs: (host, { get }) => {
    const talk = host.hasAttribute("talk");
    const threads = talk ? readThreads(get, host) : null;
    return {
      talk,
      commentable: Boolean(threads?.commentable),
      writing: Boolean(threads?.composing?.seated),
    };
  },
});
