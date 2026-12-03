/* A local consumer exercises declaration-driven reports without shipping a task UI. */
import {
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { ComposeThread, ThreadSeat, readThreads } from "/runtime/threads.js";
import { readWork } from "/runtime/widget-api.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { keeps } from "/runtime/lib/keeps.js";

const ElementNode = Schema.instanceOf(HTMLElement);

const Message = UiSchema.TaggedEnum({
  PressedComment: {},
});

const RecordTask = Mount.make(
  "RecordTestTask",
  {
    args: {
      host: ElementNode,
      status: Schema.NullOr(Schema.String),
      title: Schema.NullOr(ElementNode),
    },
  },
  (_node, _args, changes) =>
    Stream.runForEach(changes, ({ host, status, title }) =>
      Effect.sync(() => {
        keeps(host, "role", "group");
        if (status !== null) keeps(host, "status", status);
        if ((host.ariaLabelledByElements?.[0] ?? null) !== title)
          host.ariaLabelledByElements = title ? [title] : null;
      }),
    ).pipe(Effect.as(Component.noop)),
);

const TestTask = Html.component({
  name: "TestTask",
  props: Schema.Struct({
    ...widgetProps,
    host: ElementNode,
    title: Schema.NullOr(ElementNode),
    talk: Schema.Boolean,
    progress: Schema.String,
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
    const { host, title, talk, progress, commentable, writing } = h.props;
    const value = /** @type {any} */ (h.props.state)?.status?.value;
    const status = typeof value === "string" ? value : null;
    return h.div
      .style({ display: "contents" })
      .onMount(RecordTask({ host, status, title }))
      .children(
        h.span
          .key("status")
          .class("work-state")
          .attr("data-lf-gen", "1")
          .attr("data-lf-said", "")
          .children(status ?? ""),
        h.output
          .key("progress")
          .class("work-progress")
          .attr("data-lf-gen", "1")
          .children(progress),
        talk
          ? h.div
              .key("threads")
              .attrs(offerAttributes("div", "lf-test-threads"))
              .onMount(ThreadSeat({ hold: "Send & pause" }))
          : null,
        talk
          ? actionPress(h, "symbol", "lf-test-comment", undefined, {
              action: "comment",
            })
              .key("comment")
              .attr("hidden", writing || !commentable ? "" : undefined)
              .on("click", Message.PressedComment())
          : null,
      );
  },
});

defineWidget("lf-test-task", TestTask, {
  inputs(host, { get }) {
    const talk = host.hasAttribute("talk");
    const row = readWork(host).goals.find((item) => item.element === host);
    const progress = row ? `${row.finished}/${row.leaves.length} done` : "";
    const threads = talk ? readThreads(get, host) : null;
    const title = /** @type {HTMLElement | null} */ (
      host.querySelector(":scope > strong")
    );
    return {
      host,
      title,
      talk,
      progress,
      commentable: Boolean(threads?.commentable),
      writing: Boolean(threads?.composing?.seated),
    };
  },
});
