/* Atlas task rows keep their authored hierarchy and report identity. A row marked
 * `talk` shows the conversations about it at its foot, where its Comment control opens
 * the box that starts one.
 *
 * An Effect UI component (runtime/effect-widget.js) draws the row in a shadow root,
 * since it draws on both sides of the authored children: the status Leaf's reading
 * gives above them, and the row's conversations and Comment control under them, each a
 * part the theme can reach (`state`, `threads`, `comment`). The root adopts the row's
 * own rules for them. The registry declares the root (`shadow`), so the page's
 * readings, such as Go-to's list of controls, find the Comment control and the threads
 * standing there. A Mount on the slot gives the host its record and its name, a group
 * named by its leading `<strong>`.
 *
 * Every thread the row is offered is about the row itself, so its threads stand in one
 * outlet, which stands as long as the row takes comments. Its Mount hands Leaf that
 * outlet for every target (effect-widget.js, "Thread outlets"), and the second send of
 * the box standing there, Send & pause, holds the task while its thread is open
 * (`lfHold`). The Comment control gives way to the box while the placement Leaf last
 * committed offered the box this outlet, which the Mount hears as it commits. */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { threadSurface } from "/runtime/widget-api.js";
import { declare, defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { keeps } from "/runtime/lib/keeps.js";

const ElementNode = Schema.instanceOf(HTMLElement);

// The status stands in small muted type above the authored children, and the row's
// conversations a gap under them, the box holding no room while it is empty. A page's
// own stylesheets stay in the document, so every row's root adopts this one sheet, after
// the theme Leaf adopts there, which orders the layers.
const sheet = new CSSStyleSheet();
sheet.replaceSync(`@layer lf-base {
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
}`);
const Dress = Mount.make("DressAtlasTask", {}, (/** @type {HTMLElement} */ node) =>
  Effect.sync(() => {
    const root = /** @type {ShadowRoot} */ (node.getRootNode());
    if (!root.adoptedStyleSheets.includes(sheet))
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    return Component.noop;
  }),
);
const Message = UiSchema.TaggedEnum({
  Placed: { writing: Schema.Boolean },
  PressedComment: {},
});

// The comment box on the row, which Leaf opens in the row's outlet.
const OpenComment = Command.make(
  "OpenAtlasComment",
  { args: { host: ElementNode } },
  ({ host }) =>
    Effect.sync(() => {
      threadSurface(host).open?.(host);
      return Component.noop;
    }),
);

// The host's record of its status, and its name as a group.
const Record = Mount.make(
  "RecordAtlasTask",
  {
    args: {
      host: ElementNode,
      status: Schema.NullOr(Schema.String),
      title: Schema.NullOr(ElementNode),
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

// The outlet answers every target with itself, and says as each placement commits
// whether it offered the comment box this outlet.
const Seat = Mount.makeStream(
  "SeatAtlasThreads",
  {},
  (/** @type {HTMLElement} */ outlet) =>
    Stream.callback((queue) =>
      Effect.sync(() =>
        declare(outlet, {
          threadOutlets: (targets, { onCommit }) => {
            const writing = targets.some(({ thread }) => !thread);
            onCommit(() => Queue.offerUnsafe(queue, Message.Placed({ writing })));
            return targets.map(() => outlet);
          },
        }),
      ),
    ),
);

export const AtlasTask = Html.component({
  name: "AtlasTask",
  props: Schema.Struct({
    ...widgetProps,
    host: ElementNode,
    title: Schema.NullOr(ElementNode),
    talk: Schema.Boolean,
    commentable: Schema.Boolean,
  }),
  model: Schema.Struct({ writing: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ writing: false }),
  update: {
    Placed: ($, { writing }) =>
      writing === $.model.writing ? $.model : $.set({ writing }),
    PressedComment: ($) => $.run(OpenComment.make({ host: $.props.host })),
  },
  view: (h, model) => {
    const { host, title, talk, commentable } = h.props;
    const value = /** @type {any} */ (h.props.state)?.status?.value;
    const status = typeof value === "string" ? value : null;
    return h.div
      .style({ display: "contents" })
      .onMount(Dress())
      .children(
        h.p
          .key("state")
          .class("atlas-task-state")
          .attr("part", "state")
          .attr("data-lf-gen", "1")
          .attr("data-lf-said", "")
          .children(status ?? ""),
        h.slot.key("slot").onMount(Record({ host, status, title })),
        talk
          ? h.div
              .key("threads")
              .attrs(offerAttributes("div", "atlas-task-threads"))
              .attr("part", "threads")
              .prop("lfHold", "Send & pause")
              .onMount(Seat())
          : null,
        talk
          ? actionPress(h, "symbol", "atlas-task-comment", undefined, {
              action: "comment",
            })
              .key("comment")
              .attr("part", "comment")
              .attr("hidden", model.writing || !commentable ? "" : undefined)
              .on("click", Message.PressedComment())
          : null,
      );
  },
});

defineWidget("lf-atlas-task", AtlasTask, {
  shadow: true,
  inputs: (host) => {
    const talk = host.hasAttribute("talk");
    return {
      host,
      title: host.querySelector(":scope > strong"),
      talk,
      // Leaf offers the box only while it has registered the row's outlet.
      commentable: talk && Boolean(threadSurface(host).open),
    };
  },
});
