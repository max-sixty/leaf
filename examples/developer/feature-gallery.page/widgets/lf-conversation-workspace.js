/* The workspace chooses layout and local selection. Leaf owns its conversations,
 * reply drafts, work list membership, and held news. `PrimaryThreadView` registers this
 * widget as the page's primary conversation reader, emitting `Open` requests and held
 * `Threads` readings; each keyed place draws a `ThreadPart`, which Leaf draws the part
 * in (`/runtime/leaf.js`).
 *
 * Each layout press advances the layout target, including a press on the selected mode,
 * releasing held thread news once per press. `release` separately releases the widget's
 * held sidebar lists when the user clicks "Show updated lists" or submits a new
 * conversation. The conversation box keeps its draft in a child so typing leaves the index
 * and reader alone, and a refused conversation's words come back ahead of anything typed
 * in the box since. The page's theme.css styles what the view draws. */
import {
  Atom,
  Command,
  Component,
  Html,
  Mount,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  nameOf,
  readWork,
  OpenThread,
  PrimaryThreadView,
  ThreadAction,
  ThreadPart,
  readThreads,
  asReadingRegion,
  renderHost,
  HoldReading,
  Navigate,
  ReadingRegions,
  widgetProps,
} from "/runtime/leaf.js";
import { controlAttributes, buttonAttributes } from "/runtime/lib/controls.js";
import { counted } from "/runtime/lib/text-format.js";

const Mode = Schema.Literals(["Conversation", "Shelf", "Feed"]);
const Thread = Schema.Struct({
  key: Schema.String,
  turns: Schema.Array(Schema.String),
});
const Part = Schema.NullOr(Schema.Literals(["thread", "message", "reply"]));
const ListName = Schema.Literals(["questions", "tasks", "done"]);
const Row = Schema.Struct({
  key: Schema.String,
  label: Schema.String,
});
const Slots = Schema.Struct({
  threads: Schema.Array(Schema.String),
  questions: Schema.Array(Schema.String),
  tasks: Schema.Array(Schema.String),
  done: Schema.Array(Schema.String),
});
const sameSlots = Schema.toEquivalence(Slots);
const WorkspaceMessage = UiSchema.TaggedEnum({
  ClickedLayout: { mode: Mode },
  RequestedShowLists: {},
  ClickedThread: { key: Schema.String },
  ClickedItem: { id: Schema.String },
  HeldSlots: { slots: Slots, pending: Schema.Boolean },
  RequestedThread: { token: Schema.Number, key: Schema.String, part: Part },
  ShownThreads: { token: Schema.Number, threads: Schema.Array(Thread) },
});

const ConversationBoxMessage = UiSchema.TaggedEnum({
  TypedConversation: { text: Schema.String },
  SubmittedConversation: { text: Schema.String },
  RefusedConversation: { text: Schema.String },
});

const ConversationBoxEvent = UiSchema.TaggedEnum({
  Submitted: {},
});

export const ConversationBox = Html.component({
  name: "ConversationBox",
  model: Schema.Struct({ draft: Schema.String }),
  message: ConversationBoxMessage,
  events: ConversationBoxEvent,
}).make({
  init: () => ({ draft: "" }),
  update: {
    TypedConversation: ($, { text }) => $.evolve({ draft: text }),
    SubmittedConversation: ($, { text }) => {
      if (!text) return $.emit(ConversationBoxEvent.Submitted());
      return $.evolve({ draft: "" })
        .emit(ConversationBoxEvent.Submitted())
        .run(
          ThreadAction.withAdmission({ action: { kind: "start", text } }).pipe(
            Command.map((delivery) =>
              delivery === "admitted"
                ? Component.noop
                : ConversationBoxMessage.RefusedConversation({ text }),
            ),
          ),
        );
    },
    // The box is single-line, so a space joins the refused words to the new ones.
    RefusedConversation: ($, { text }) =>
      $.evolve({ draft: $.model.draft ? `${text} ${$.model.draft}` : text }),
  },
  view: (h, { draft }) =>
    h.form
      .attrs(controlAttributes("form", "compose"))
      .on("submit", ({ fields }) =>
        ConversationBoxMessage.SubmittedConversation({ text: fields.comment ?? "" }),
      )
      .children(
        h.input
          .attrs(controlAttributes("input"))
          .attr("name", "comment")
          .attr("autocomplete", "off")
          .attr("aria-label", "New conversation")
          .value(draft)
          .on("input", ({ value }) =>
            ConversationBoxMessage.TypedConversation({ text: value }),
          ),
        h.button
          .attrs(buttonAttributes("word", "", "Start conversation"))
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
  lists: Schema.Record(ListName, Schema.Array(Row)),
  counts: Schema.String,
  // The widget's own element, which the workspace draws (`renderHost`).
  root: widgetProps.root,
  exported: widgetProps.exported,
});
const WorkspaceModel = Schema.Struct({
  mode: Mode,
  layout: Schema.Number,
  ready: Schema.Number,
  selected: Schema.NullOr(Schema.String),
  shown: Schema.Array(Thread),
  slotOrder: Slots,
  holding: Schema.Boolean,
  release: Schema.Number,
});

/** @param {typeof WorkspaceProps.Type} props */
const slotsOf = (props) => ({
  threads: props.threads.map(({ key }) => key),
  questions: props.lists["questions"].map(({ key }) => key),
  tasks: props.lists["tasks"].map(({ key }) => key),
  done: props.lists.done.map(({ key }) => key),
});

const HoldSlots = HoldReading(
  { slots: Slots, release: Schema.Number },
  {
    current: ({ slots }) => slots,
    release: ({ release }) => release,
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
    release: 0,
  }),
  update: {
    ClickedLayout: ($, { mode }) => $.evolve({ mode, layout: $.model.layout + 1 }),
    RequestedShowLists: ($) => $.evolve({ release: $.model.release + 1 }),
    ClickedThread: ($, { key }) =>
      $.run(OpenThread.make({ thread: key, part: "thread" })),
    ClickedItem: ($, { id }) => $.run(Navigate.make({ to: { work: id } })),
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
    const lists = {
      questions: orderedRows(slotOrder["questions"], h.props.lists["questions"]),
      tasks: orderedRows(slotOrder["tasks"], h.props.lists["tasks"]),
      done: orderedRows(slotOrder.done, h.props.lists.done),
    };
    const outlets = readerOutlets(model.mode, model.shown, model.selected);
    // The reader the gallery's threads open in, scrolling its reading region from a
    // part's layer beside the reader's own mount.
    const reader = (regions) =>
      regions
        .region(h.section, { name: "reader" })
        .attrs(controlAttributes("section", "reader"))
        .attr("aria-label", "Conversation reader")
        .onMount(
          PrimaryThreadView({ release: model.layout, ready: model.ready }).pipe(
            Mount.map((event) =>
              event._tag === "Open"
                ? WorkspaceMessage.RequestedThread({
                    token: event.token,
                    key: event.thread,
                    part: event.part,
                  })
                : WorkspaceMessage.ShownThreads({
                    token: event.token,
                    threads: event.threads.map(({ id, turns }) => ({
                      key: id,
                      turns: turns.map((turn) => turn.id),
                    })),
                  }),
            ),
          ),
        )
        .children(
          outlets.map(({ part, key, turn }) => {
            const outlet = JSON.stringify([part, key, turn]);
            return h.div
              .key(outlet)
              .attrs(controlAttributes("div"))
              .children(
                ThreadPart(h, {
                  key: outlet,
                  props: {
                    kind: part,
                    thread: key,
                    ...(turn !== null && { message: turn }),
                  },
                }),
              );
          }),
        );
    return renderHost(h, (root) =>
      root
        .onMount(
          HoldSlots({ slots: slotsOf(h.props), release: model.release }).pipe(
            Mount.map(({ shown, pending }) =>
              WorkspaceMessage.HeldSlots({ slots: shown, pending }),
            ),
          ),
        )
        .children(
          h.div
            .attrs(controlAttributes("div", "toolbar"))
            .attr("role", "group")
            .attr("aria-label", "Reader layout")
            .children(
              Mode.literals.map((mode) =>
                h.button
                  .key(mode)
                  .attrs(buttonAttributes("word", "", mode))
                  .attr("aria-pressed", String(model.mode === mode))
                  .on("click", WorkspaceMessage.ClickedLayout({ mode }))
                  .children(mode),
              ),
              h.button
                .key("show")
                .attrs(buttonAttributes("word", "", "Show updated lists"))
                .attr("disabled", holding ? undefined : "")
                .on("click", WorkspaceMessage.RequestedShowLists())
                .children("Show updated lists"),
            ),
          h.div.attrs(controlAttributes("div", "body")).children(
            h.aside
              .attrs(controlAttributes("aside", "index"))
              .pipe(asReadingRegion({ name: "index" }))
              .children(
                h.div
                  .key("conversations")
                  .attrs(controlAttributes("div", "group"))
                  .children(
                    h.h4.attrs(controlAttributes("h4")).children("Conversations"),
                    h.p.attrs(controlAttributes("p", "counts")).children(counts),
                    h.ul
                      .attrs(controlAttributes("ul"))
                      .pipe(asReadingRegion({ name: "conversations" }))
                      .children(
                        threads.map(({ key, label }) =>
                          h.li
                            .key(key)
                            .attrs(controlAttributes("li"))
                            .children(
                              h.button
                                .attrs(buttonAttributes("word", "", label))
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
                ListName.literals.map((name) =>
                  h.div
                    .key(name)
                    .attrs(controlAttributes("div", "group"))
                    .children(
                      h.h4.attrs(controlAttributes("h4")).children(LIST_LABELS[name]),
                      h.ul
                        .attrs(controlAttributes("ul"))
                        .pipe(asReadingRegion({ name }))
                        .children(
                          lists[name].map(({ key, label }) =>
                            h.li
                              .key(key)
                              .attrs(controlAttributes("li"))
                              .children(
                                label === undefined
                                  ? null
                                  : h.button
                                      .attrs(buttonAttributes("word", "", label))
                                      .on(
                                        "click",
                                        WorkspaceMessage.ClickedItem({ id: key }),
                                      )
                                      .children(label),
                              ),
                          ),
                        ),
                    ),
                ),
              ),
            ReadingRegions(h, { key: "reader", view: reader }),
          ),
          h.props.exported
            ? null
            : ConversationBox(h, {
                onEmit: { Submitted: () => WorkspaceMessage.RequestedShowLists() },
              }),
        ),
    );
  },
});

const LIST_LABELS = { questions: "Questions", tasks: "Tasks", done: "Done" };

/** @param {typeof import("/runtime/leaf.js").readAtom} get */
function indexReading(get) {
  const { threads } = readThreads(get);
  const { all, user } = readWork(get);
  const answered = all.filter((item) => item.answered);
  const labels = answered
    .filter((item) => item.source.kind === "widget")
    .map((item) => item.answer?.summary ?? "")
    .filter(Boolean);
  const counts = [
    counted(user.length, "question"),
    ...(answered.length ? [`${answered.length} answered`] : []),
    ...labels,
  ].join(" · ");

  /** @param {ReadonlyArray<{ id: string }>} items */
  const listRows = (items) =>
    items.map((item) => ({ key: item.id, label: `Open ${nameOf(get, item)}` }));
  return {
    threads: threads.map((thread) => ({ key: thread.id, label: nameOf(get, thread) })),
    lists: {
      questions: listRows(all.filter((item) => item.next_actor === "user")),
      tasks: listRows(all.filter((item) => item.next_actor === "agent")),
      done: listRows(all.filter((item) => item.state === "ended")),
    },
    counts,
  };
}

const WorkspaceIndex = UiAtom.share(
  Atom.make((get) => indexReading(get)),
  { name: "ConversationWorkspace.index" },
);

const ConversationWorkspaceWidget = Html.component({
  name: "ConversationWorkspaceWidget",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Null,
  message: Schema.Never,
  reads: { index: WorkspaceIndex },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    ConversationWorkspace(h, {
      props: { ...h.reads.index, root: h.props.root, exported: h.props.exported },
    }),
});

export default ConversationWorkspaceWidget;
