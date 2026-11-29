/* The workspace chooses layout and local selection. Leaf owns its conversations,
 * reply drafts, obligation membership, and held news. The view draws empty keyed
 * outlets; Leaf places its retained thread parts there through the primary reader.
 * That reader offers a held collection and waits for its nominations. The reader
 * Mount submits just the collection's keys to update and nominates the outlets after
 * the corresponding draw commits. A superseding reading aborts the old nomination.
 *
 * Each layout press advances the layout target, including a press on the selected mode.
 * The reader Mount releases held news when it sees a new target. The latest target wins
 * if draws coalesce. A fresh Mount takes the current target as its baseline and lets
 * registration request the initial reading. */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  HeldReading,
  answerWords,
  nameOf,
  readObligations,
  readThreads,
  registerThreadPresentation,
  whileConnected,
} from "/runtime/widget-api.js";
import {
  OpenObligation,
  OpenThread,
  ShowHeld,
  StartThread,
} from "/runtime/widget-services.js";
import { defineWidget } from "/runtime/effect-widget.js";
import { offerAttributes, pressAttributes } from "/runtime/lib/controls.js";

const sheet = new CSSStyleSheet();
sheet.replaceSync(`@layer lf-base {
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
  @container (width < 500px) {
    .body { grid-template-columns:minmax(0,1fr); grid-template-rows:minmax(14rem,1fr) minmax(0,1fr); gap:8px; }
    .index { grid-template-columns:repeat(2,minmax(0,1fr)); grid-template-rows:repeat(2,minmax(0,1fr)); }
    .group h4 { font-size:14px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .counts { min-height:1lh; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  }
}
`);

const Dress = Mount.make(
  "DressConversationWorkspace",
  {},
  (/** @type {HTMLElement} */ node) =>
    Effect.sync(() => {
      const root = node.getRootNode();
      if (root instanceof ShadowRoot && !root.adoptedStyleSheets.includes(sheet))
        root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
      return Component.noop;
    }),
);
const Host = Schema.instanceOf(HTMLElement);
const Mode = Schema.Literals(["Conversation", "Shelf", "Feed"]);
const Thread = Schema.Struct({
  key: Schema.String,
  turns: Schema.Array(Schema.String),
});
const Part = Schema.NullOr(Schema.Literals(["thread", "message", "reply"]));
const Outlet = Schema.Struct({
  part: Schema.Literals(["thread", "message", "reply"]),
  key: Schema.String,
  turn: Schema.NullOr(Schema.String),
});
const QueueName = Schema.Literals(["on-user", "on-agent", "done"]);
const Row = Schema.Struct({
  key: Schema.String,
  label: Schema.optional(Schema.String),
});
const WorkspaceMessage = UiSchema.TaggedEnum({
  ClickedLayout: { mode: Mode },
  ClickedShowLists: {},
  ClickedThread: { key: Schema.String },
  ClickedObligation: { id: Schema.String },
  TypedConversation: {},
  SubmittedConversation: { text: Schema.String },
  RefusedConversation: { text: Schema.String, edit: Schema.Number },
  RequestedThread: { key: Schema.String, part: Part },
  PreparedReading: { threads: Schema.Array(Thread), reading: Schema.Number },
});

const ConversationInput = Html.ref("ConversationInput", "input");
export const WriteConversation = Command.make(
  "WriteConversation",
  { args: { previous: Schema.String, text: Schema.String } },
  ({ previous, text }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const input = Option.getOrUndefined(yield* refs.lookup(ConversationInput));
      if (input?.value === previous) input.value = text;
      return Component.noop;
    }),
);

// Effect UI's delegated listeners also dispatch to controls in nested roots.
// Read events within each of the workspace's own control regions so a press or
// edit in a slotted thread reaches only that thread's widget.
const ReadControls = Mount.makeStream(
  "ReadControls",
  {},
  (/** @type {HTMLElement} */ workspace) =>
    Stream.callback(
      (
        /** @type {Queue.Queue<typeof WorkspaceMessage.Type, import("effect/Cause").Done>} */ queue,
      ) =>
        Effect.gen(function* () {
          const controller = new AbortController();
          const options = { signal: controller.signal };
          yield* Effect.addFinalizer(() => Effect.sync(() => controller.abort()));
          const send = (/** @type {typeof WorkspaceMessage.Type} */ message) =>
            Queue.offerUnsafe(queue, message);
          const compose = workspace.querySelector(":scope > .compose");
          const input = compose?.querySelector("input");
          if (!input) return;

          for (const selector of [
            ":scope > .toolbar",
            ":scope > .body > .index",
            ":scope > .compose",
          ]) {
            workspace.querySelector(selector)?.addEventListener(
              "click",
              (event) => {
                const button =
                  event.target instanceof Element && event.target.closest("button");
                if (!(button instanceof HTMLButtonElement)) return;
                switch (button.name) {
                  case "layout": {
                    const mode = Mode.literals.find((mode) => mode === button.value);
                    if (mode) send(WorkspaceMessage.ClickedLayout({ mode }));
                    break;
                  }
                  case "show-lists":
                    send(WorkspaceMessage.ClickedShowLists());
                    break;
                  case "thread":
                    send(WorkspaceMessage.ClickedThread({ key: button.value }));
                    break;
                  case "obligation":
                    send(WorkspaceMessage.ClickedObligation({ id: button.value }));
                    break;
                  case "start":
                    send(WorkspaceMessage.SubmittedConversation({ text: input.value }));
                    break;
                }
              },
              options,
            );
          }
          input.addEventListener(
            "input",
            () => send(WorkspaceMessage.TypedConversation()),
            options,
          );
          input.addEventListener(
            "keydown",
            (event) => {
              // A rendered form would install another delegated submit listener.
              if (event.key !== "Enter" || event.isComposing) return;
              event.preventDefault();
              send(WorkspaceMessage.SubmittedConversation({ text: input.value }));
            },
            options,
          );
        }),
    ),
);

const RegisterReader = Mount.makeStream(
  "RegisterReader",
  {
    args: {
      host: Host,
      outlets: Schema.Array(Outlet),
      reading: Schema.Number,
      layout: Schema.Number,
    },
  },
  (/** @type {HTMLElement} */ reader, args, changes) =>
    Stream.callback(
      (
        /** @type {Queue.Queue<typeof WorkspaceMessage.Type, import("effect/Cause").Done>} */ queue,
      ) =>
        Effect.gen(function* () {
          const send = (/** @type {typeof WorkspaceMessage.Type} */ message) =>
            Queue.offerUnsafe(queue, message);
          let layout = args.layout;
          let reading = 0;
          /** @type {{ id: number, commit: (outlets: ReadonlyArray<typeof Outlet.Type>) => void } | undefined} */
          let pending;
          /** @type {Parameters<typeof registerThreadPresentation>[1]} */
          const spec = {
            reveal: (key, { part }) => {
              send(WorkspaceMessage.RequestedThread({ key, part }));
            },
            render: (collection, parts) => {
              const id = ++reading;
              const { signal } = parts;
              if (signal.aborted) return;
              const { promise, resolve, reject } = Promise.withResolvers();
              const abort = () => resolve(undefined);
              signal.addEventListener("abort", abort, { once: true });
              pending = {
                id,
                commit(outlets) {
                  try {
                    if (signal.aborted) return;
                    const nodes = reader.querySelectorAll(
                      ":scope > [data-workspace-outlet]",
                    );
                    for (const [index, { part, key, turn }] of outlets.entries()) {
                      const node = nodes[index];
                      if (!node) throw new Error("Missing workspace thread outlet");
                      if (part === "message" && turn !== null)
                        parts.message(key, turn, node);
                      else if (part === "reply") parts.reply(key, node);
                      else parts.thread(key, node);
                    }
                    resolve(undefined);
                  } catch (error) {
                    reject(error);
                  }
                },
              };
              send(
                WorkspaceMessage.PreparedReading({
                  reading: id,
                  threads: collection.threads.map(({ key, turns }) => ({
                    key,
                    turns: turns.map((turn) => turn.key),
                  })),
                }),
              );
              return promise.finally(() => {
                if (pending?.id === id) pending = undefined;
                signal.removeEventListener("abort", abort);
              });
            },
          };
          /** @type {ReturnType<typeof registerThreadPresentation> | undefined} */
          let presentation;
          // The connection batch releases a replaced primary reader before the new
          // one registers. The Mount retires the connection watch when it closes.
          yield* Effect.acquireRelease(
            Effect.sync(() =>
              whileConnected(args.host, () => {
                const registration = registerThreadPresentation(args.host, spec);
                presentation = registration;
                return () => {
                  presentation = undefined;
                  registration.unregister();
                };
              }),
            ),
            (stop) => Effect.sync(stop),
          );
          yield* Stream.runForEach(changes, (drawn) =>
            Effect.sync(() => {
              if (layout !== drawn.layout) {
                layout = drawn.layout;
                // A layout press is also an explicit request to show held thread news.
                void presentation?.update({ release: true });
              }
              if (pending?.id === drawn.reading) pending.commit(drawn.outlets);
            }),
          );
        }),
    ),
);

/** @param {typeof Mode.Type} mode
 *  @param {ReadonlyArray<typeof Thread.Type>} threads
 *  @param {string | null} selected
 *  @returns {Array<typeof Outlet.Type>} */
function readerOutlets(mode, threads, selected) {
  if (mode === "Feed") {
    /** @type {Array<typeof Outlet.Type>} */
    const turns = threads.flatMap(({ key, turns }) =>
      turns.map((turn) => ({ part: "message", key, turn })),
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
  host: Host,
  threads: Schema.Array(Row),
  queues: Schema.Record(QueueName, Schema.Array(Row)),
  counts: Schema.String,
  holding: Schema.Boolean,
});
const WorkspaceModel = Schema.Struct({
  mode: Mode,
  layout: Schema.Number,
  selected: Schema.NullOr(Schema.String),
  outlets: Schema.Array(Outlet),
  reading: Schema.Number,
  edit: Schema.Number,
});

export const ConversationWorkspace = Html.component({
  name: "ConversationWorkspace",
  props: WorkspaceProps,
  model: WorkspaceModel,
  message: WorkspaceMessage,
}).make({
  init: () => ({
    mode: "Conversation",
    layout: 0,
    selected: null,
    outlets: [],
    reading: 0,
    edit: 0,
  }),
  update: {
    ClickedLayout: ($, { mode }) => $.evolve({ mode, layout: $.model.layout + 1 }),
    ClickedShowLists: ($) => $.run(ShowHeld.make()),
    ClickedThread: ($, { key }) =>
      $.run(OpenThread.make({ thread: key, part: "thread" })),
    ClickedObligation: ($, { id }) => $.run(OpenObligation.make({ id })),
    TypedConversation: ($) => $.evolve({ edit: $.model.edit + 1 }),
    SubmittedConversation: ($, { text }) => {
      if (!text) return $.run(ShowHeld.make());
      const { edit } = $.model;
      return $.run(
        WriteConversation.make({ previous: text, text: "" }),
        ShowHeld.make(),
        StartThread.make({ text }).pipe(
          Command.map((delivery) =>
            delivery === "admitted"
              ? Component.noop
              : WorkspaceMessage.RefusedConversation({ text, edit }),
          ),
        ),
      );
    },
    RefusedConversation: ($, { text, edit }) =>
      $.model.edit === edit ? $.run(WriteConversation.make({ previous: "", text })) : $,
    RequestedThread: ($, { key, part }) => {
      // Shelf already shows every conversation. Feed shows every message and the
      // selected conversation's reply box.
      const { mode } = $.model;
      const drawn =
        mode === "Shelf" ||
        (mode === "Feed" && (part === "message" || part === "reply"));
      return $.evolve({ selected: key, mode: drawn ? mode : "Conversation" });
    },
    PreparedReading: ($, { threads, reading }) => {
      const selected = $.model.selected ?? threads[0]?.key ?? null;
      // Leaf captures the user's place before asking for this layout.
      return $.evolve({
        selected,
        reading,
        outlets: readerOutlets($.model.mode, threads, selected),
      });
    },
  },
  view: (h, model) => {
    const { host, threads, queues, counts, holding } = h.props;
    const { outlets } = model;
    const reader = h.section
      .attrs(offerAttributes("section", "reader"))
      .attr("aria-label", "Conversation reader")
      .attr("data-lf-scroll", "reader")
      .onMount(
        RegisterReader({ host, outlets, reading: model.reading, layout: model.layout }),
      )
      .children(
        outlets.map(({ part, key, turn }) =>
          h.div
            .key(JSON.stringify([part, key, turn]))
            .attrs(offerAttributes("div"))
            .attr("data-workspace-outlet", ""),
        ),
      );
    return h.div
      .key("workspace")
      .attrs(offerAttributes("div", "workspace"))
      .onMount(ReadControls())
      .children(
        h.div
          .attrs(offerAttributes("div", "toolbar"))
          .onMount(Dress())
          .attr("role", "group")
          .attr("aria-label", "Reader layout")
          .children(
            ...Mode.literals.map((mode) =>
              h.button
                .key(mode)
                .attrs(pressAttributes("word", "", mode))
                .attr("aria-pressed", String(model.mode === mode))
                .attr("name", "layout")
                .attr("value", mode)
                .children(mode),
            ),
            h.button
              .key("show")
              .attrs(pressAttributes("word", "", "Show updated lists"))
              .attr("disabled", holding ? undefined : "")
              .attr("name", "show-lists")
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
                              .attr("name", "thread")
                              .attr("value", key)
                              .children(label ?? ""),
                          ),
                      ),
                    ),
                ),
              ...QueueName.literals.map((name) =>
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
                                    .attr("name", "obligation")
                                    .attr("value", key)
                                    .children(label),
                            ),
                        ),
                      ),
                  ),
              ),
            ),
          reader,
        ),
        h.div.attrs(offerAttributes("div", "compose")).children(
          h.input
            .ref(ConversationInput)
            .attrs(offerAttributes("input"))
            .attr("name", "comment")
            .attr("autocomplete", "off")
            .attr("aria-label", "New conversation"),
          h.button
            .attrs(pressAttributes("word", "", "Start conversation"))
            .attr("name", "start")
            .children("Start conversation"),
        ),
      );
  },
});

const QUEUE_LABELS = { "on-user": "On Me", "on-agent": "On Claude", done: "Done" };

// Inputs are reread across connections. HeldReading follows its owner's
// connections and releases its observers when the owner leaves.
/** @type {WeakMap<HTMLElement, HeldReading<string>>} */
const heldLists = new WeakMap();

/** @param {HTMLElement} host @param {() => void} reread */
function indexReading(host, reread) {
  const { threads } = readThreads();
  const { all, user } = readObligations();
  const answered = all.filter((item) => item.answered);
  const labels = answered
    .filter((item) => item.source.kind === "widget")
    .map(answerWords)
    .filter(Boolean);
  const counts = [
    `${user.length} waiting on me`,
    ...(answered.length ? [`${answered.length} answered`] : []),
    ...labels,
  ].join(" · ");

  const queues = {
    "on-user": all.filter((item) => item.next_actor === "user"),
    "on-agent": all.filter((item) => item.next_actor === "agent"),
    done: all.filter((item) => item.state === "done"),
  };
  let held = heldLists.get(host);
  if (!held) {
    held = new HeldReading(
      host,
      () => [...(host.shadowRoot?.querySelectorAll(".index .group > ul") ?? [])],
      reread,
    );
    heldLists.set(host, held);
  }
  const slots = {
    threads: threads.map(({ key }) => key),
    "on-user": queues["on-user"].map(({ id }) => id),
    "on-agent": queues["on-agent"].map(({ id }) => id),
    done: queues.done.map(({ id }) => id),
  };
  const current = JSON.stringify(slots);
  const shown = held.hold(current);
  /** @type {typeof slots} */
  const order = JSON.parse(shown);
  const threadNames = new Map(threads.map((thread) => [thread.key, nameOf(thread)]));
  /** @param {ReadonlyArray<string>} keys @param {ReadonlyMap<string, string>} names */
  const rows = (keys, names) =>
    keys.map((key) => {
      const label = names.get(key);
      return label === undefined ? { key } : { key, label };
    });
  // Held slots keep their positions while membership follows the current reading.
  /** @param {typeof QueueName.Type} name */
  const queueRows = (name) =>
    rows(
      order[name],
      new Map(queues[name].map((item) => [item.id, `Open ${nameOf(item)}`])),
    );
  return {
    threads: rows(order.threads, threadNames),
    queues: {
      "on-user": queueRows("on-user"),
      "on-agent": queueRows("on-agent"),
      done: queueRows("done"),
    },
    counts,
    holding: shown !== current,
  };
}

defineWidget("lf-conversation-workspace", ConversationWorkspace, {
  shadow: true,
  inputs: (host, reread) => ({ host, ...indexReading(host, reread) }),
});
