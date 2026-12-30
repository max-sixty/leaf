/* Atlas task rows keep their authored hierarchy and report identity. A row marked
 * `talk` shows the conversations about it at its foot, where its Comment control opens
 * the box that starts one.
 *
 * The view draws on both sides of the authored children (`[data-lf-authored]`): the status
 * Leaf's reading gives above them, and the row's conversations and Comment control under
 * them. The task's own element is a group named from its leading authored `<strong>` (or
 * `label` attribute), keeping the accessible hierarchy in sync across reports and
 * revisions.
 *
 * Every thread the row is offered is about the row itself, so its threads stand in one
 * `ThreadCards` component (`runtime/threads.js`), whose second send, Send & pause, holds
 * the task while its thread is open. The Comment control gives way to the box while Leaf
 * seats the comment box in this row (`readThreads(get, id).composing?.seated`). */
import { Atom, Html, Schema, UiAtom, UiSchema } from "/vendor/effect-ui.js";
import { ComposeThread, ThreadCards, readThreads } from "/runtime/threads.js";
import {
  defineWidget,
  renderHost,
  renderSource,
  sourceText,
  widgetProps,
} from "/runtime/effect-widget.js";
import { actionPress } from "/runtime/lib/controls.js";

const EMPTY_THREADS = Object.freeze({ commentable: false, writing: false });
const EMPTY_THREADS_ATOM = Atom.make(EMPTY_THREADS);

const TaskThreads = UiAtom.family(
  (id) => {
    if (!id) return EMPTY_THREADS_ATOM;
    return Atom.make((get) => {
      const threads = readThreads(get, id);
      return {
        commentable: Boolean(threads.commentable),
        writing: Boolean(threads.composing?.seated),
      };
    });
  },
  { name: "AtlasTask.threads" },
);

const Message = UiSchema.TaggedEnum({
  PressedComment: {},
});

/** @param {readonly (string | import("/runtime/effect-widget.js").SourceElement)[] | undefined} children */
const taskTitle = (children) => {
  const heading = (children ?? []).find(
    (child) => typeof child !== "string" && child.tag === "strong",
  );
  return heading ? sourceText(heading).trim() : "";
};

export const AtlasTask = Html.component({
  name: "AtlasTask",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({}),
  message: Message,
  reads: {
    threads: {
      provider: TaskThreads,
      select: (_model, props) =>
        Object.hasOwn(props.attrs ?? {}, "talk") ? (props.id ?? "") : "",
    },
  },
}).make({
  init: () => ({}),
  update: {
    PressedComment: ($) => $.run(ComposeThread.make({})),
  },
  view: (h) => {
    const attrs = h.props.attrs ?? {};
    const talk = Object.hasOwn(attrs, "talk");
    const { commentable, writing } = h.reads.threads;
    const value = /** @type {any} */ (h.props.state)?.status?.value;
    const status = typeof value === "string" ? value : (attrs.status ?? null);
    const label = taskTitle(h.props.children) || attrs.label || undefined;
    return renderHost(h, (root) =>
      root
        .attr("role", "group")
        .attr("aria-label", label)
        .attr("data-status", status ?? undefined)
        .children(
          h.p
            .key("state")
            .class("atlas-task-state")
            .attr("data-lf-gen", "1")
            .attr("data-lf-said", "")
            .children(status ?? ""),
          h.span
            .key("authored")
            .attr("data-lf-authored", "")
            .style({ display: "contents" })
            .children(renderSource(h, h.props.children ?? [])),
          talk
            ? ThreadCards(h, {
                key: "threads",
                props: {
                  hold: "Send & pause",
                  class: "atlas-task-threads lf-ui lf-ui-face",
                },
              })
            : null,
          talk
            ? actionPress(
                h,
                "symbol",
                "atlas-task-comment",
                undefined,
                { action: "comment", key: "comment" },
                (press) =>
                  press
                    .attr("hidden", writing || !commentable ? "" : undefined)
                    .on("click", Message.PressedComment()),
              )
            : null,
        ),
    );
  },
});

export default defineWidget("lf-atlas-task", AtlasTask);
