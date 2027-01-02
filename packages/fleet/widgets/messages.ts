/* The Summary's chat: the user's threads with Fleet's agent, as a list and the one they
 * open from it.
 *
 * The chat shows the list first. A thread the user opens takes its place, under a bar with
 * Back, the thread's title and its Resolve. Back, or the browser's own, returns them to
 * the row they left by, with the list scrolled as it was, and so does resolving the thread.
 * One box stands at the foot of both. Under the list it starts a thread, which the user
 * goes into, and in a thread it is that thread's reply box. Leaving a box keeps its words.
 *
 * A row gives a thread's title and age over two lines of words: the question it asks the
 * user, what the agent is doing in it, or else its latest message. The threads that wait
 * on the user come first, then those with something unread, then the rest, each by its
 * latest message. The resolved ones come last, by their titles alone, under a head that
 * starts folded and says how many there are. A thread the agent
 * resolved stands among the unread ones until the user has read the answer to what they
 * wrote there. What waits in the others shows beside Back while the user is in one.
 *
 * The rows hold their places and heights while the user is in the summary (`held`), and
 * a thread that starts then joins under the open ones. They come into order, gliding
 * (`GlideRows`), once the user leaves or looks away. A resolved thread the user has opened
 * again stands among the open ones when they come back to the list.
 *
 * The threads are the Fleet page's own, and Leaf draws each as it draws any thread
 * (`ThreadPart`), so its reply box, folded messages and edits are the ones the user knows.
 * Its Resolve stands in the bar, where a long thread can't scroll it away.
 *
 * While the view shows it is the page's reader (`PrimaryThreadView`), so each way Leaf has
 * to reach a thread lands here: a link, `t`, a comment just sent on a goal. As a chat
 * (`keeps`), it takes `c` too, wherever the user stands on nothing else to comment on.
 * Showing a page ends the view and closes the thread open in it, which the chat shows
 * again once the user comes back. Until then Leaf's own panel is the reader. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Equal,
  Html,
  Mount,
  Option,
  Renderer,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  asReadingRegion,
  Focus,
  type WidgetKeys,
  withKeys,
  OpenThread,
  PrimaryThreadView,
  readThreads,
  ThreadAction,
  ThreadPart,
  nameOf,
  rowWalk,
  scrollIntoView,
  WidgetField,
} from "/runtime/leaf.js";
import { actionPress, buttonAttributes } from "/runtime/lib/controls.js";
import { nextDraw } from "/runtime/lib/effect-helpers.js";
import { inlineText } from "/runtime/lib/inline.js";
import { rowWalkKeys } from "/runtime/lib/keys.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import { bandToggle } from "./bands.js";
import { GlideRows } from "./glide.js";
import { otherThreads, statusMark, unreadDot } from "./marks.js";
import type { Unread } from "./model.js";

// Which threads hold a draft, which only its first and last letters change.
const draftedAtom = Atom.make((get) => [...readThreads(get).drafted.keys()]).pipe(
  Atom.withEquality(Equal.equals),
);
const chatThreadsAtom = Atom.make((get) => {
  const { phase, threads, open } = readThreads(get);
  const drafted = get(draftedAtom);
  return {
    ready: phase === "ready",
    opened: open,
    // Leaf holds a thread the user is taking back while they stand in its reply box. The
    // box that started it stands ready for them here, with its words.
    threads: threads
      .filter(({ root }) => !root.withdrawing)
      .map((thread) => {
        const { leading, resolved } = thread;
        const { item, shown } = thread.anchor ?? {};
        const last = thread.turns.at(-1);
        const unread = thread.unread.length > 0;
        const asks = !resolved && leading?.next_actor === "user" ? leading : null;
        const answers = thread.turns.some(({ author }) => author === "user");
        const settled =
          resolved && !(unread && answers && resolved.author !== "user")
            ? resolved.ts
            : null;
        // The work the agent is at, each with its newest step's words.
        // Work with a `reason` has stalled, as where a dialog in the agent's window holds it.
        const work = resolved
          ? []
          : [
              ...thread.tasks.map(({ state, reason, start }) => ({
                state,
                reason,
                text: start?.text,
              })),
              ...thread.workflows.map(({ state, reason, detail }) => ({
                state,
                reason,
                text: detail,
              })),
            ].filter(({ state, reason }) => state === "running" && reason === null);
        const doing = work.find(({ text }) => text)?.text;
        return {
          key: thread.id,
          name: inlineText(nameOf(get, thread)),
          /** Whether it is resolved, and the user has read what the agent resolved it with. */
          settled: settled !== null,
          resolved: Boolean(resolved),
          waits: asks !== null,
          unread,
          drafted: drafted.includes(thread.id),
          /** Whether the next move is the agent's, and whether it says it is at work. */
          agent: work.length
            ? ("running" as const)
            : !resolved && leading?.next_actor === "agent"
              ? ("asked" as const)
              : null,
          /** What it asks the user, what the agent is doing in it, or its latest message,
           *  but for a thread named by its one message, which has no more to say. */
          line: asks
            ? inlineText(nameOf(get, asks))
            : doing ||
              (thread.turns.length > 1 || thread.title ? last?.body.text : null) ||
              null,
          about: item ? { item, label: shown?.label ?? item } : null,
          /** When it was settled, or else its latest message came or was last edited. */
          at: settled ?? last?.edited?.ts ?? last?.ts ?? null,
        };
      }),
  };
});
type Reading = Atom.Type<typeof chatThreadsAtom>;
type Thread = Reading["threads"][number];
export const ChatThreads = UiAtom.share(chatThreadsAtom, { name: "FleetChat.threads" });

/** The key of the thread Leaf has open. */
export const ChatOpened = UiAtom.share(
  Atom.map(chatThreadsAtom, ({ opened }) => opened),
  { name: "FleetChat.opened" },
);

/** Whether a thread waits on the user or holds something they haven't read. */
const forUser = ({ settled, waits, unread }: Thread) => !settled && (waits || unread);
/** What the threads hold for the user: how many wait on them or have something they
 *  haven't read, and whether one waits. */
export const ChatNews = UiAtom.share(
  Atom.make((get): Unread => {
    const waiting = get(chatThreadsAtom).threads.filter(forUser);
    return { count: waiting.length, userTurn: waiting.some(({ waits }) => waits) };
  }).pipe(Atom.withEquality(Equal.equals)),
  { name: "FleetChat.news" },
);

// The list's rows, each by its thread's key and by whether it stands under Resolved.
const Rows = Schema.Array(
  Schema.Struct({ key: Schema.String, settled: Schema.Boolean }),
);
type Rows = typeof Rows.Type;
/** The rows in the list's order (the header). */
const inOrder = ({ threads }: Reading): Rows => {
  const rank = ({ settled, waits, unread }: Thread) =>
    settled ? 3 : waits ? 0 : unread ? 1 : 2;
  return [...threads]
    .sort(
      (a, b) => rank(a) - rank(b) || Date.parse(b.at ?? "") - Date.parse(a.at ?? ""),
    )
    .map(({ key, settled }) => ({ key, settled }));
};
/** The rows held where they stood, with a thread that starts after the other open ones, and
 *  one open again joining those while the list is out of `sight`. */
const standing = (rows: Rows, reading: Reading, sight: boolean): Rows => {
  const held = new Map(rows.map((row) => [row.key, row]));
  for (const row of inOrder(reading))
    if (!held.has(row.key) || !(sight || row.settled)) held.set(row.key, row);
  return [...held.values()].sort((a, b) => Number(a.settled) - Number(b.settled));
};

const Message = UiSchema.TaggedEnum({
  LaidOut: { token: Schema.Number },
  Reached: { token: Schema.Number, thread: Schema.String },
  Arrived: { released: Schema.Boolean },
  Sent: { text: Schema.String, attempt: Schema.String },
  Resolved: { thread: Schema.String, resolved: Schema.Boolean },
  Folded: {},
  Walked: { binding: Schema.String },
  Picked: { thread: Schema.String, writes: Schema.Boolean },
  WentBack: {},
  Closed: {},
  WantedLatest: { writes: Schema.Boolean },
});
type Message = typeof Message.Type;
const Events = UiSchema.TaggedEnum({
  Showed: { shown: Schema.NullOr(Schema.String) },
  Reached: {},
});

const ChatRef = Html.ref("FleetChat.chat", "div");
const LogRef = Html.ref("FleetChat.log", "div");
const ListRef = Html.ref("FleetChat.list", "nav");
const RowRef = Html.ref("FleetChat.row", "button");

// Puts the user in the box, which is the chat's last field, after any message being
// rewritten. A send draws the thread it starts in place of the box, and taking that
// thread back draws the box again, so either takes away the field the user wrote in:
// `lost` puts them in the one that stands there now, unless they have gone elsewhere.
const FocusBox = Command.make(
  "FleetChat.focusBox",
  { args: { lost: Schema.Boolean } },
  ({ lost }) =>
    Effect.gen(function* () {
      yield* nextDraw;
      const refs = yield* Renderer.Refs;
      const chat = Option.getOrNull(yield* refs.lookup(ChatRef));
      const box = [...(chat?.querySelectorAll("leaf-text") ?? [])].at(-1);
      const gone = document.activeElement?.closest(
        ".lf-fleet-rail, .lf-fleet-stage-wrap",
      );
      if (box && !(lost && gone)) Focus.to(box, "press");
      return Component.noop;
    }),
);
// Steps back to the list where it stands just behind, which closes the thread as the
// browser's own Back does, and leaves Forward to it. Otherwise the thread closes where it is.
const GoBack = Command.make("FleetChat.goBack", {}, () =>
  Effect.sync(() => {
    const list = new URL(location.href);
    list.searchParams.delete("thread");
    list.hash = "";
    // Safari before 26.2 has no `navigation`.
    const at = window.navigation?.currentEntry?.index ?? 0;
    const behind = window.navigation?.entries()[at - 1];
    if (
      !behind?.sameDocument ||
      behind.url !== list.href ||
      behind.url === location.href
    )
      return Message.Closed();
    history.back();
    return Component.noop;
  }),
);
// Puts the user on the row of the thread they have left for the list, once any step of the
// browser's that closed it has put them where they were.
const FocusRow = Command.make(
  "FleetChat.focusRow",
  { args: { thread: Schema.String } },
  ({ thread }) =>
    Effect.gen(function* () {
      yield* nextDraw;
      yield* Effect.tryPromise(
        async () => window.navigation?.transition?.finished,
      ).pipe(Effect.ignore);
      const refs = yield* Renderer.Refs;
      const row =
        Option.getOrNull(yield* refs.lookup(RowRef.at(thread))) ??
        // A resolved thread's row may be folded away.
        Option.getOrNull(yield* refs.lookup(ListRef))?.querySelector<HTMLElement>(
          "[data-lf-band]",
        );
      if (!row) return Component.noop;
      Focus.to(row, "return");
      // A row that shows in part leaves the list scrolled as it was.
      const pane = row.closest("nav")!.getBoundingClientRect();
      const { top, bottom } = row.getBoundingClientRect();
      if (bottom <= pane.top || top >= pane.bottom)
        scrollIntoView(row, { block: "nearest" });
      return Component.noop;
    }),
);
// Leaf opens a thread the user starts in the entry they stand on. This one takes the
// list's place, so it gets an entry of its own, and the browser's Back leaves it for the
// list.
const AddEntry = Command.make("FleetChat.addEntry", {}, () =>
  Effect.sync(() => {
    history.pushState(null, "", location.href);
    return Component.noop;
  }),
);
const ToLatest = Command.make("FleetChat.toLatest", {}, () =>
  Effect.gen(function* () {
    yield* nextDraw;
    const refs = yield* Renderer.Refs;
    const log = Option.getOrNull(yield* refs.lookup(LogRef));
    log?.scrollTo({ top: log.scrollHeight, behavior: "smooth" });
    return Component.noop;
  }),
);
const WalkRows = Command.make(
  "FleetChat.walkRows",
  { args: { binding: Schema.String } },
  ({ binding }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const list = Option.getOrNull(yield* refs.lookup(ListRef));
      rowWalk({
        id: "fleet.threads",
        noun: "Thread",
        rows: () => [...(list?.querySelectorAll("button") ?? [])],
      })(binding);
      return Component.noop;
    }),
);

const Model = Schema.Struct({
  // The thread in the list's place, by its key, or null where the list shows.
  shown: Schema.NullOr(Schema.String),
  // The list's rows, or null until the page has its threads.
  rows: Schema.NullOr(Rows),
  // Whether the resolved ones show.
  unfolded: Schema.Boolean,
  // The thread Leaf had open as the threads last changed.
  opened: Schema.NullOr(Schema.String),
  // Whether the box has sent the thread Leaf is about to open.
  sent: Schema.Boolean,
  ready: Schema.Number,
  release: Schema.Number,
  // Counts each time the rows settle as the user leaves them (`GlideRows`).
  glide: Schema.Number,
});
/** Gives the list its place back, with the user on the row of the thread they were in, or
 *  in the box where there is none. */
const toList = <R>(
  step: Component.Step<typeof Model.Type, Message, typeof Events.Type, R>,
  from: string | null,
) =>
  step
    .evolve({ shown: null })
    .emit(Events.Showed({ shown: null }))
    .run(
      from === null ? FocusBox.make({ lost: true }) : FocusRow.make({ thread: from }),
    );

export const Messages = Html.component({
  name: "FleetChat",
  props: Schema.Struct({
    widget: Schema.String,
    // The thread the chat last showed, by its key, or null for the list. It opens there.
    shown: Schema.NullOr(Schema.String),
    // The goals drawn beside the chat, which a thread about one links to.
    linked: Schema.Array(Schema.String),
    // Whether the goals have the chat's place too.
    hidden: Schema.Boolean,
    // Whether the rows hold their places.
    held: Schema.Boolean,
  }),
  model: Model,
  message: Message,
  events: Events,
  reads: {
    threads: {
      provider: ChatThreads,
      onChange: () => Message.Arrived({ released: false }),
    },
  },
}).make({
  onPropsChange: (props, previous) =>
    props.held === previous.held
      ? undefined
      : Message.Arrived({ released: !props.held }),
  init: () => ({
    shown: null,
    rows: null,
    unfolded: false,
    opened: null,
    sent: false,
    ready: 0,
    release: 0,
    glide: 0,
  }),
  update: {
    LaidOut: ($, { token }) => {
      const reading = $.reads.threads;
      const ready = Math.max($.model.ready, token);
      if ($.model.rows || !reading.ready) return $.evolve({ ready });
      const last = threadAt(reading, $.props.shown);
      return $.evolve({
        ready,
        shown: $.model.shown ?? (last && !last.settled ? last.key : null),
        rows: () => inOrder(reading),
      });
    },
    Reached: ($, { token, thread }) => {
      const step = $.evolve({
        ready: Math.max($.model.ready, token),
        shown: thread,
        sent: false,
      })
        .emit(Events.Showed({ shown: thread }))
        .emit(Events.Reached());
      return $.model.sent ? step.run(FocusBox.make({ lost: true })) : step;
    },
    Arrived: ($, { released }) => {
      const reading = $.reads.threads;
      const { opened } = reading;
      const { model, props } = $;
      const { shown } = model;
      const step = $.evolve({
        opened,
        glide: model.glide + (released ? 1 : 0),
        rows: (rows) =>
          rows &&
          (props.held ? standing(rows, reading, shown === null) : inOrder(reading)),
        // New messages join at the end, where they move nothing the user is reading, so the
        // chat shows each as it comes.
        release: model.release + 1,
      });
      if (shown === null || !model.rows) return step;
      // One the user took back, or the server refused, leaves its words in the box.
      const gone = !threadAt(reading, shown);
      const closed = model.opened === shown && opened === null && !props.hidden;
      return gone || closed ? toList(step, gone ? null : shown) : step;
    },
    Sent: ($, { text, attempt }) =>
      $.evolve({ sent: true }).run(
        AddEntry.make({}),
        ThreadAction.make({ action: { kind: "start", text, attempt } }),
      ),
    Resolved: ($, { thread, resolved }) => {
      const step = $.run(
        ThreadAction.make({ action: { kind: "resolve", thread, resolved } }),
      );
      return resolved ? step.run(GoBack.make({})) : step;
    },
    Folded: ($) => $.evolve({ unfolded: (unfolded) => !unfolded }),
    Walked: ($, { binding }) => $.run(WalkRows.make({ binding })),
    Picked: ($, { thread, writes }) =>
      $.run(OpenThread.make({ thread, part: writes ? "reply" : "thread" })),
    WentBack: ($) => $.run(GoBack.make({})),
    Closed: ($) => toList($, $.model.shown),
    WantedLatest: ($, { writes }) => {
      const step = $.run(ToLatest.make({}));
      return writes ? step.run(FocusBox.make({ lost: false })) : step;
    },
  },
  view: (h, model) => {
    const { widget, linked, hidden } = h.props;
    const reading = h.reads.threads;
    const { shown, rows, unfolded } = model;
    const open = threadAt(reading, shown);
    const byKey = new Map(reading.threads.map((thread) => [thread.key, thread]));
    const drawn = (rows ?? []).flatMap(({ key, settled }) => {
      const thread = byKey.get(key);
      return thread ? [{ thread, settled }] : [];
    });

    const row = ({ thread, settled }: (typeof drawn)[number], at: number) => {
      const { key, name, waits, agent, drafted, line } = thread;
      const news = forUser(thread);
      const dot = news ? unreadDot(h, waits, waits ? "Your turn" : "Unread") : null;
      return h.div
        .key(key)
        .class(!settled && "lf-fleet-open")
        .attr("data-lf-glide", key)
        .children(
          h.button
            .ref(RowRef.at(key))
            .attrs(buttonAttributes("row", "lf-fleet-thread"))
            // Tab enters the list at its first open row, or at Resolved where none is, and the
            // arrows go on from there.
            .attr("tabindex", at || settled ? "-1" : "0")
            .attr("data-lf-settled", thread.settled ? "" : undefined)
            .attr("data-lf-fleet-unread", news ? "" : undefined)
            // A press puts the caret in the thread's reply, but not a finger's, which would
            // raise the keyboard over what they opened to read.
            .on("click", ({ pointerType }) =>
              Message.Picked({ thread: key, writes: pointerType !== "touch" }),
            )
            .children(
              h.span.class("lf-row-lead").children(
                agent === "running"
                  ? statusMark(h, agent, dot)
                  : dot
                    ? dot
                    : thread.settled && !settled
                      ? h.span
                          .attr("role", "img")
                          .attr("aria-label", "Resolved")
                          .children(symbolSvg(h, "check", "lf-action-symbol"))
                      : agent && statusMark(h, agent),
              ),
              h.span.class("lf-row-main").children(name),
              drafted
                ? h.span.class("lf-row-end lf-fleet-thread-draft").children("Draft")
                : thread.at &&
                    h.span
                      .class("lf-row-end")
                      .children(h.el("lf-age").attr("datetime", thread.at)),
              settled ? null : h.span.class("lf-fleet-thread-line").children(line),
            ),
        );
    };
    const resolved = drawn.filter(({ settled }) => settled);
    const list = withKeys(
      h,
      {
        title: "In the list of threads",
        rows: rowWalkKeys("fleet.threads", "thread", (binding) =>
          Message.Walked({ binding }),
        ),
      },
      (keys) =>
        keys
          .scope(h.nav)
          .key("threads")
          .ref(ListRef)
          .class("lf-fleet-threads")
          .attr("aria-label", "Threads")
          // It keeps its place while a thread has its room, for the way back.
          .attr("hidden", open ? "" : undefined)
          .pipe(asReadingRegion({ name: "fleet-threads" }))
          .children(
            rows && (drawn[0]?.settled ?? true)
              ? h.p.key("none").class("lf-rows-empty").children("No open threads.")
              : null,
            h.div
              .key("rows")
              .class("lf-rows lf-rows-group")
              .onMount(
                GlideRows({
                  order: [shown, ...drawn.map(({ thread }) => thread.key)].join(" "),
                  glide: model.glide,
                }),
              )
              .children(
                drawn.filter(({ settled }) => !settled).map(row),
                resolved.length
                  ? bandToggle(
                      h,
                      {
                        id: "resolved",
                        label: "Resolved",
                        count: resolved.length,
                        open: unfolded,
                        walked: resolved.length < drawn.length,
                      },
                      Message.Folded(),
                    ).key("resolved")
                  : null,
                unfolded ? resolved.map(row) : null,
              ),
          ),
    );

    const reader = PrimaryThreadView({
      ready: model.ready,
      release: model.release,
      keeps: true,
      hidden: hidden || shown === null,
    }).pipe(
      Mount.map((event) =>
        event._tag === "Open"
          ? Message.Reached({ token: event.token, thread: event.thread })
          : Message.LaidOut({ token: event.token }),
      ),
    );

    const resolve =
      open && Message.Resolved({ thread: open.key, resolved: !open.resolved });
    const others = reading.threads.filter(
      (thread) => thread !== open && forUser(thread),
    );
    const bar = (keys: WidgetKeys) =>
      open && resolve
        ? keys
            .scope(h.header)
            .key("bar")
            .class("lf-fleet-chat-bar")
            .children(
              actionPress(
                h,
                "word",
                "lf-fleet-back",
                undefined,
                { key: "back", name: "Back to your threads" },
                (press) =>
                  keys
                    .control(press, "fleet.chat.back")
                    .attr("aria-label", "Back to your threads")
                    .attr("aria-describedby", h.id("others"))
                    .on("click", Message.WentBack())
                    .children(
                      symbolSvg(h, "previous", "lf-action-symbol"),
                      h.span
                        .attr("id", h.id("others"))
                        .children(otherThreads(h, others)),
                    ),
              ),
              h.h2.children(open.name),
              actionPress(
                h,
                "symbol",
                undefined,
                undefined,
                { action: open.resolved ? "reopen" : "resolve", key: "resolve" },
                (press) =>
                  keys
                    .control(
                      press,
                      open.resolved ? "fleet.chat.reopen" : "fleet.chat.resolve",
                    )
                    .attr("data-lf-disc", "")
                    .attr("data-lf-tone", open.resolved ? "positive" : "ink")
                    // The second press of a double one would take it back.
                    .on("click", ({ clickCount }) =>
                      clickCount > 1 ? undefined : resolve,
                    ),
              ),
            )
        : null;

    return withKeys(
      h,
      {
        title: "In the chat",
        rows: resolve
          ? [
              // Leaf's own keys for a thread, so one `r` too many doesn't reopen it.
              {
                id: "fleet.chat.resolve",
                title: "Resolve this thread",
                keys: ["r"],
                when: !open.resolved,
                message: resolve,
              },
              {
                id: "fleet.chat.reopen",
                title: "Reopen this thread",
                keys: ["Shift+r"],
                when: open.resolved,
                message: resolve,
              },
              {
                id: "fleet.chat.back",
                title: "Back to your threads",
                keys: ["Escape"],
                message: Message.WentBack(),
              },
            ]
          : [],
      },
      (keys) =>
        h.div
          .ref(ChatRef)
          .class("lf-fleet-chat")
          .onMount(reader)
          .children(
            list,
            bar(keys),
            open
              ? keys
                  .scope(h.div)
                  .key(`log ${open.key}`)
                  .ref(LogRef)
                  .class("lf-fleet-log")
                  .pipe(asReadingRegion({ name: "fleet-chat", scrollable: "end" }))
                  .children(
                    h.div.children(
                      open.about
                        ? h.a
                            .key("about")
                            .class("lf-fleet-about")
                            .attr(
                              "href",
                              linked.includes(open.about.item)
                                ? `#${widget}:${open.about.item}`
                                : undefined,
                            )
                            .children(open.about.label)
                        : null,
                      ThreadPart(h, {
                        key: open.key,
                        props: { kind: "thread", thread: open.key, resolves: false },
                      }),
                    ),
                  )
              : null,
            open
              ? actionPress(
                  h,
                  "mark",
                  "lf-fleet-latest",
                  undefined,
                  { action: "latest-message", key: "latest" },
                  (press) =>
                    press
                      .attr("data-lf-bar", "")
                      .on("click", ({ pointerType }) =>
                        Message.WantedLatest({ writes: pointerType !== "touch" }),
                      ),
                )
              : null,
            open || !rows
              ? null
              : h.div
                  .key("foot")
                  .class("lf-fleet-foot")
                  .children(
                    WidgetField(h, {
                      key: "box",
                      props: {
                        widget,
                        verb: "question",
                        name: "new-thread",
                        label: "New thread",
                        hint: "Ask something new…",
                        sends: "send",
                      },
                      onEmit: {
                        RequestedSend: ({ text, attempt }) =>
                          attempt ? Message.Sent({ text, attempt }) : undefined,
                      },
                    }),
                  ),
          ),
    );
  },
});

const threadAt = ({ threads }: Reading, shown: string | null) =>
  threads.find(({ key }) => key === shown);
