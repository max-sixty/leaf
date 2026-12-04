/* The workspace chooses layout and local selection. Leaf owns its conversations,
 * reply drafts, obligation membership, and held news. `PrimaryReader` registers this
 * widget as the page's primary conversation reader, emitting `Open` requests and held
 * `Threads` readings; each empty keyed outlet mounts `ThreadPart` (`runtime/threads.js`).
 *
 * Each layout press advances the layout target, including a press on the selected mode,
 * releasing held thread news once per press. `ShowHeld` separately releases the widget's
 * held sidebar lists. The composer keeps its draft in a child so typing leaves the index
 * and reader alone. */
import {
  Command,
  Component,
  Html,
  Mount,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import { answerWords, nameOf, readObligations } from "/runtime/widget-api.js";
import {
  OpenThread,
  PrimaryReader,
  ThreadAction,
  ThreadPart,
  readThreads,
} from "/runtime/threads.js";
import {
  defineWidget,
  HoldReading,
  Navigate,
  ShowHeld,
} from "/runtime/effect-widget.js";
import { offerAttributes, pressAttributes } from "/runtime/lib/controls.js";

const styles = `@layer lf-base {
  :host { display:block; height:560px; container-type:inline-size; }
  .workspace { height:100%; display:grid; grid-template-rows:auto minmax(0,1fr) auto;
    gap:12px; padding:12px; border:1px solid var(--lf-rule); border-radius:8px; }
  .toolbar,.compose { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
  .body { display:grid; grid-template-columns:minmax(0,12rem) minmax(0,1fr); gap:16px; min-height:0; }
  /* The index, each queue in it, and the reader scroll on their own within the
     reader's fixed height, as a mail client's panes do. */
  .index,.reader { min-width:0; min-height:0; overflow:auto; --lf-holds-height:1; }
  /* Leaf draws a rewrite's frame around the user's words, past the part's edge;
     the reader keeps that room inside its scroll, in the gap beside it. */
  .reader { padding-inline:12px; margin-inline:-12px; }
  .index { display:grid; grid-template-columns:minmax(0,1fr); grid-template-rows:minmax(0,2fr) repeat(3,minmax(0,1fr)); gap:8px; }
  .group { min-width:0; min-height:0; display:flex; flex-direction:column; }
  .group ul { overflow:auto; min-height:0; --lf-holds-height:1; }
  .group h4 { flex:none; margin:0 0 6px; }
  .counts { flex:none; min-height:2lh; margin:0 0 6px; }
  .index button { width:100%; min-width:0; text-align:start; overflow:hidden; text-overflow:ellipsis; }

  .index ul { list-style:none; margin:0; padding:0; }
  .index li { display:flex; gap:4px; margin:4px 0; min-height:3rem; white-space:nowrap; }
  .index li > button:first-child { flex:1; }
  .index li > button:last-child:not(:first-child) { width:auto; }
  .reader > div { margin-bottom:16px; }
  .compose input { flex:1; min-width:8rem; }
  .counts { color:var(--lf-muted); font-size:12px; font-variant-numeric:tabular-nums; }
  @container (width < 31.25rem) {
    .body { grid-template-columns:minmax(0,1fr); grid-template-rows:minmax(14rem,1fr) minmax(0,1fr); gap:8px; }
    .index { grid-template-columns:repeat(2,minmax(0,1fr)); grid-template-rows:repeat(2,minmax(0,1fr)); }
    .group h4 { font-size:14px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .counts { min-height:1lh; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  }
}
`;
const Mode = Schema.Literals(["Conversation", "Shelf", "Feed"]);
const Thread = Schema.Struct({
  key: Schema.String,
  turns: Schema.Array(Schema.String),
});
const Part = Schema.NullOr(Schema.Literals(["thread", "message", "reply"]));
const QueueName = Schema.Literals(["on-user", "on-agent", "done"]);
const Row = Schema.Struct({
  key: Schema.String,
  label: Schema.String,
});
const Slots = Schema.Struct({
  threads: Schema.Array(Schema.String),
  "on-user": Schema.Array(Schema.String),
  "on-agent": Schema.Array(Schema.String),
  done: Schema.Array(Schema.String),
});
const sameSlots = Schema.toEquivalence(Slots);
const WorkspaceMessage = UiSchema.TaggedEnum({
  ClickedLayout: { mode: Mode },
  ClickedShowLists: {},
  ClickedThread: { key: Schema.String },
  ClickedObligation: { id: Schema.String },
  HeldSlots: { slots: Slots, pending: Schema.Boolean },
  RequestedThread: { token: Schema.Number, key: Schema.String, part: Part },
  ShownThreads: { token: Schema.Number, threads: Schema.Array(Thread) },
});

const ComposerMessage = UiSchema.TaggedEnum({
  TypedConversation: { text: Schema.String },
  SubmittedConversation: { text: Schema.String },
  RefusedConversation: { text: Schema.String, edit: Schema.Number },
});

export const ConversationComposer = Html.component({
  name: "ConversationComposer",
  model: Schema.Struct({ draft: Schema.String, edit: Schema.Number }),
  message: ComposerMessage,
}).make({
  init: () => ({ draft: "", edit: 0 }),
  update: {
    TypedConversation: ($, { text }) =>
      $.evolve({ draft: text, edit: $.model.edit + 1 }),
    SubmittedConversation: ($, { text }) => {
      if (!text) return $.run(ShowHeld.make());
      const { edit } = $.model;
      return $.evolve({ draft: "" }).run(
        ShowHeld.make(),
        ThreadAction.make({ action: { kind: "start", text } }).pipe(
          Command.map((delivery) =>
            delivery === "admitted"
              ? Component.noop
              : ComposerMessage.RefusedConversation({ text, edit }),
          ),
        ),
      );
    },
    RefusedConversation: ($, { text, edit }) =>
      $.model.edit === edit && !$.model.draft ? $.evolve({ draft: text }) : $,
  },
  view: (h, { draft }) =>
    h.form
      .attrs(offerAttributes("form", "compose"))
      .on("submit", ({ fields }) =>
        ComposerMessage.SubmittedConversation({ text: fields.comment ?? "" }),
      )
      .children(
        h.input
          .attrs(offerAttributes("input"))
          .attr("name", "comment")
          .attr("autocomplete", "off")
          .attr("aria-label", "New conversation")
          .value(draft)
          .on("input", ({ value }) =>
            ComposerMessage.TypedConversation({ text: value }),
          ),
        h.button
          .attrs(pressAttributes("word", "", "Start conversation"))
          .attr("type", "submit")
          .attr("data-lf-offer", "submit")
          .children("Start conversation"),
      ),
});

/** @param {typeof Mode.Type} mode
 *  @param {ReadonlyArray<typeof Thread.Type>} threads
 *  @param {string | null} selected
 *  @returns {Array<{ part: "thread" | "message" | "reply", key: string, turn: string | null }>} */
export function readerOutlets(mode, threads, selected) {
  if (mode === "Feed") {
    /** @type {Array<{ part: "thread" | "message" | "reply", key: string, turn: string | null }>} */
    const turns = threads.flatMap(({ key, turns }) =>
      turns.map((turn) => ({
        part: /** @type {const} */ ("message"),
        key,
        turn,
      })),
    );
    return selected && threads.some((thread) => thread.key === selected)
      ? [...turns, { part: "reply", key: selected, turn: null }]
      : turns;
  }
  return threads
    .filter(({ key }) => mode === "Shelf" || key === selected)
    .map(({ key }) => ({ part: "thread", key, turn: null }));
}

const WorkspaceProps = Schema.Struct({
  threads: Schema.Array(Row),
  queues: Schema.Record(QueueName, Schema.Array(Row)),
  counts: Schema.String,
});
const WorkspaceModel = Schema.Struct({
  mode: Mode,
  layout: Schema.Number,
  ready: Schema.Number,
  selected: Schema.NullOr(Schema.String),
  shown: Schema.Array(Thread),
  slotOrder: Slots,
  holding: Schema.Boolean,
});

/** @param {typeof WorkspaceProps.Type} props */
const slotsOf = (props) => ({
  threads: props.threads.map(({ key }) => key),
  "on-user": props.queues["on-user"].map(({ key }) => key),
  "on-agent": props.queues["on-agent"].map(({ key }) => key),
  done: props.queues.done.map(({ key }) => key),
});

const HoldSlots = HoldReading(
  { slots: Slots },
  {
    current: ({ slots }) => slots,
    regions: (mount) => [...mount.querySelectorAll(".index .group > ul")],
    moves: (shown, current) => !sameSlots(shown, current),
  },
);

export const ConversationWorkspace = Html.component({
  name: "ConversationWorkspace",
  props: WorkspaceProps,
  model: WorkspaceModel,
  message: WorkspaceMessage,
}).make({
  init: ({ props }) => ({
    mode: "Conversation",
    layout: 0,
    ready: 0,
    selected: null,
    shown: [],
    slotOrder: slotsOf(props),
    holding: false,
  }),
  update: {
    ClickedLayout: ($, { mode }) => $.evolve({ mode, layout: $.model.layout + 1 }),
    ClickedShowLists: ($) => $.run(ShowHeld.make()),
    ClickedThread: ($, { key }) =>
      $.run(OpenThread.make({ thread: key, part: "thread" })),
    ClickedObligation: ($, { id }) => $.run(Navigate.make({ to: { obligation: id } })),
    HeldSlots: ($, { slots, pending }) =>
      $.model.holding === pending && sameSlots($.model.slotOrder, slots)
        ? $
        : $.evolve({ slotOrder: slots, holding: pending }),
    RequestedThread: ($, { token, key, part }) => {
      // Shelf already shows every conversation. Feed shows every message and the
      // selected conversation's reply box.
      const { mode } = $.model;
      const drawn =
        mode === "Shelf" ||
        (mode === "Feed" && (part === "message" || part === "reply"));
      return $.evolve({
        selected: key,
        mode: drawn ? mode : "Conversation",
        ready: Math.max($.model.ready, token),
      });
    },
    ShownThreads: ($, { token, threads }) => {
      const selected = $.model.selected ?? threads[0]?.key ?? null;
      return $.evolve({
        selected,
        shown: threads,
        ready: Math.max($.model.ready, token),
      });
    },
  },
  view: (h, model) => {
    const { counts } = h.props;
    const { holding, slotOrder } = model;
    // Held slots keep their positions while membership and labels follow the current reading.
    /** @param {ReadonlyArray<string>} keys @param {ReadonlyArray<typeof Row.Type>} current */
    const orderedRows = (keys, current) => {
      const names = new Map(current.map((row) => [row.key, row.label]));
      return keys.map((key) => ({ key, label: names.get(key) }));
    };
    const threads = orderedRows(slotOrder.threads, h.props.threads);
    const queues = {
      "on-user": orderedRows(slotOrder["on-user"], h.props.queues["on-user"]),
      "on-agent": orderedRows(slotOrder["on-agent"], h.props.queues["on-agent"]),
      done: orderedRows(slotOrder.done, h.props.queues.done),
    };
    const outlets = readerOutlets(model.mode, model.shown, model.selected);
    const reader = h.section
      .attrs(offerAttributes("section", "reader"))
      .attr("aria-label", "Conversation reader")
      .attr("data-lf-scroll", "reader")
      .onMount(
        PrimaryReader({ release: model.layout, ready: model.ready }).pipe(
          Mount.map((event) =>
            event._tag === "Open"
              ? WorkspaceMessage.RequestedThread({
                  token: event.token,
                  key: event.thread,
                  part: event.part,
                })
              : WorkspaceMessage.ShownThreads({
                  token: event.token,
                  threads: event.threads.map(({ key, turns }) => ({
                    key,
                    turns: turns.map((turn) => turn.key),
                  })),
                }),
          ),
        ),
      )
      .children(
        outlets.map(({ part, key, turn }) =>
          h.div
            .key(JSON.stringify([part, key, turn]))
            .attrs(offerAttributes("div"))
            .onMount(
              ThreadPart({
                kind: part,
                thread: key,
                ...(turn !== null && { message: turn }),
              }),
            ),
        ),
      );
    return h.div
      .key("workspace")
      .attrs(offerAttributes("div", "workspace"))
      .onMount(
        HoldSlots({ slots: slotsOf(h.props) }).pipe(
          Mount.map(({ shown, pending }) =>
            WorkspaceMessage.HeldSlots({ slots: shown, pending }),
          ),
        ),
      )
      .children(
        h.div
          .attrs(offerAttributes("div", "toolbar"))
          .attr("role", "group")
          .attr("aria-label", "Reader layout")
          .children(
            Mode.literals.map((mode) =>
              h.button
                .key(mode)
                .attrs(pressAttributes("word", "", mode))
                .attr("aria-pressed", String(model.mode === mode))
                .on("click", WorkspaceMessage.ClickedLayout({ mode }))
                .children(mode),
            ),
            h.button
              .key("show")
              .attrs(pressAttributes("word", "", "Show updated lists"))
              .attr("disabled", holding ? undefined : "")
              .on("click", WorkspaceMessage.ClickedShowLists())
              .children("Show updated lists"),
          ),
        h.div.attrs(offerAttributes("div", "body")).children(
          h.aside
            .attrs(offerAttributes("aside", "index"))
            .attr("data-lf-scroll", "index")
            .children(
              h.div
                .key("conversations")
                .attrs(offerAttributes("div", "group"))
                .children(
                  h.h4.attrs(offerAttributes("h4")).children("Conversations"),
                  h.p.attrs(offerAttributes("p", "counts")).children(counts),
                  h.ul
                    .attrs(offerAttributes("ul"))
                    .attr("data-lf-scroll", "conversations")
                    .children(
                      threads.map(({ key, label }) =>
                        h.li
                          .key(key)
                          .attrs(offerAttributes("li"))
                          .children(
                            h.button
                              .attrs(pressAttributes("word", "", label))
                              .attr("hidden", label === undefined ? "" : undefined)
                              .attr(
                                "aria-current",
                                key === model.selected ? "true" : undefined,
                              )
                              .on("click", WorkspaceMessage.ClickedThread({ key }))
                              .children(label ?? ""),
                          ),
                      ),
                    ),
                ),
              QueueName.literals.map((name) =>
                h.div
                  .key(name)
                  .attrs(offerAttributes("div", "group"))
                  .children(
                    h.h4.attrs(offerAttributes("h4")).children(QUEUE_LABELS[name]),
                    h.ul
                      .attrs(offerAttributes("ul"))
                      .attr("data-lf-scroll", name)
                      .children(
                        queues[name].map(({ key, label }) =>
                          h.li
                            .key(key)
                            .attrs(offerAttributes("li"))
                            .children(
                              label === undefined
                                ? null
                                : h.button
                                    .attrs(pressAttributes("word", "", label))
                                    .on(
                                      "click",
                                      WorkspaceMessage.ClickedObligation({ id: key }),
                                    )
                                    .children(label),
                            ),
                        ),
                      ),
                  ),
              ),
            ),
          reader,
        ),
        ConversationComposer(h, {}),
      );
  },
});

const QUEUE_LABELS = { "on-user": "On Me", "on-agent": "On Claude", done: "Done" };

/** @param {typeof import("/runtime/widget-api.js").readAtom} get */
function indexReading(get) {
  const { threads } = readThreads(get);
  const { all, user } = readObligations(get);
  const answered = all.filter((item) => item.answered);
  const labels = answered
    .filter((item) => item.source.kind === "widget")
    .map((item) => answerWords(get, item))
    .filter(Boolean);
  const counts = [
    `${user.length} waiting on me`,
    ...(answered.length ? [`${answered.length} answered`] : []),
    ...labels,
  ].join(" · ");

  /** @param {ReadonlyArray<{ id: string }>} items */
  const queueRows = (items) =>
    items.map((item) => ({ key: item.id, label: `Open ${nameOf(get, item)}` }));
  return {
    threads: threads.map((thread) => ({ key: thread.key, label: nameOf(get, thread) })),
    queues: {
      "on-user": queueRows(all.filter((item) => item.next_actor === "user")),
      "on-agent": queueRows(all.filter((item) => item.next_actor === "agent")),
      done: queueRows(all.filter((item) => item.state === "done")),
    },
    counts,
  };
}

defineWidget("lf-conversation-workspace", ConversationWorkspace, {
  shadow: true,
  styles,
  inputs: (_host, { get }) => indexReading(get),
});
