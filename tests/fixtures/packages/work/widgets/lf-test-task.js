/* Compiled from lf-test-task.ts by build/typescript.mjs; edit that file. */ /* A local consumer exercises declaration-driven reports without shipping a task UI. */
import { Atom, Html, Schema, UiAtom, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,

  sourceText,
  widgetProps,
} from "/runtime/effect-widget.js";
import { ComposeThread, ThreadCards, readThreads } from "/runtime/threads.js";
import { actionPress } from "/runtime/lib/controls.js";

const EMPTY_THREADS = Object.freeze({ commentable: false, writing: false });
const EMPTY_THREADS_ATOM = Atom.make(EMPTY_THREADS);

const TaskThreads = UiAtom.family(
  (id        ) => {
    if (!id) return EMPTY_THREADS_ATOM;
    return Atom.make((get) => {
      const threads = readThreads(get, id);
      return {
        commentable: Boolean(threads.commentable),
        writing: Boolean(threads.composing?.seated),
      };
    });
  },
  { name: "TestTask.threads" },
);

const Message = UiSchema.TaggedEnum({
  PressedComment: {},
});

const taskTitle = (children                                   ) => {
  const heading = (children ?? []).find(
    (child) => typeof child !== "string" && child.tag === "strong",
  );
  return heading ? sourceText(heading).trim() : "";
};

const TestTask = Html.component({
  name: "TestTask",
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
    const value = h.props.state?.status?.value;
    const status = typeof value === "string" ? value : (attrs.status ?? null);
    const label = taskTitle(h.props.children) || attrs.label || undefined;
    return drawRoot(h, (root) =>
      root
        .attr("role", "group")
        .attr("aria-label", label)
        .attr("data-status", status ?? undefined)
        .children(
          h.span
            .key("status")
            .class("work-state")
            .attr("data-lf-gen", "1")
            .attr("data-lf-said", "")
            .children(status ?? ""),
          h.span
            .key("authored")
            .attr("data-lf-authored", "")
            .style({ display: "contents" })
            .children(drawSource(h, h.props.children ?? [])),
          talk
            ? ThreadCards(h, {
                key: "threads",
                props: {
                  hold: "Send & pause",
                  class: "lf-test-threads lf-ui lf-ui-face",
                },
              })
            : null,
          talk
            ? actionPress(
                h,
                "symbol",
                "lf-test-comment",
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

export default defineWidget("lf-test-task", TestTask);
