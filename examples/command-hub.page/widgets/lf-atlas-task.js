/* Atlas task rows keep their authored hierarchy and report identity. A row marked
 * `talk` shows the conversations about it at its foot, where its Comment control opens
 * the box that starts one.
 *
 * An Effect UI component (runtime/effect-widget.js) draws the row in a shadow root,
 * since it draws on both sides of the authored children: the status Leaf's reading
 * gives above them, and the row's conversations and Comment control under them. The
 * root adopts the row's own rules for them. The registry declares the root (`shadow`),
 * so the page's readings, such as Go-to's list of controls, find the Comment control
 * and the threads standing there. A Mount on the slot gives the host its record and
 * its name, a group named by its leading `<strong>`.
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
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { SameNode } from "/runtime/lib/effect-helpers.js";
import { keeps } from "/runtime/lib/keeps.js";

// The status stands in small muted type above the authored children, and the row's
// conversations a gap under them, the box holding no room while it is empty. A page's
// own stylesheets stay in the document, so `defineWidget` adopts these rules into every
// row's shadow root, cascading after Leaf's shadow theme.
const styles = `@layer lf-base {
  .atlas-task-state {
    margin: 0 0 0.3rem;
    min-block-size: 1.4em;
    color: var(--lf-muted);
    font: 500 0.8rem/1.4 var(--lf-sans);
  }
  .atlas-task-threads:not(:empty) {
    margin-block-start: var(--lf-sp-2);
    overflow-wrap: anywhere;
  }
}`;

const Message = UiSchema.TaggedEnum({
  PressedComment: {},
});

// The host's record of its status, and its name as a group.
const Record = Mount.make(
  "RecordAtlasTask",
  {
    args: {
      host: SameNode,
      status: Schema.NullOr(Schema.String),
      title: Schema.NullOr(SameNode),
    },
  },
  (_slot, _args, changes) =>
    Stream.runForEach(changes, ({ host, status, title }) =>
      Effect.sync(() => {
        keeps(host, "role", "group");
        if (status !== null) keeps(host, "status", status);
        if ((host.ariaLabelledByElements?.[0] ?? null) !== title)
          host.ariaLabelledByElements = title ? [title] : null;
      }),
    ).pipe(Effect.as(Component.noop)),
);

export const AtlasTask = Html.component({
  name: "AtlasTask",
  props: Schema.Struct({
    ...widgetProps,
    host: SameNode,
    title: Schema.NullOr(SameNode),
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
    const { host, title, talk, commentable, writing } = h.props;
    const value = /** @type {any} */ (h.props.state)?.status?.value;
    const status = typeof value === "string" ? value : null;
    return h.div.style({ display: "contents" }).children(
      h.p
        .key("state")
        .class("atlas-task-state")
        .attr("data-lf-gen", "1")
        .attr("data-lf-said", "")
        .children(status ?? ""),
      h.slot.key("slot").onMount(Record({ host, status, title })),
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
  shadow: true,
  styles,
  inputs: (host, { get }) => {
    const talk = host.hasAttribute("talk");
    const threads = talk ? readThreads(get, host) : null;
    return {
      host,
      title: host.querySelector(":scope > strong"),
      talk,
      commentable: Boolean(threads?.commentable),
      writing: Boolean(threads?.composing?.seated),
    };
  },
});
