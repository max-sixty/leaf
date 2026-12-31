/* The Summary's chat: the user's threads with Fleet's agent, one at a time.
 *
 * The chat is always in one thread, or on a new one the user has yet to send. The bar over
 * it holds the thread's title, which opens a menu of all of them, its Resolve, and + for a
 * new thread. One box stands at the foot in every state, and what the user sends from it
 * goes to the thread it was written in. Leaving a box keeps its words.
 *
 * The chat opens on the thread it last showed, or on a new one where that thread is
 * resolved or there was none. What waits in the others never moves the user: a mark beside
 * the title says that it does, and the menu puts it first. The menu lists the threads that
 * wait on the user, each with its question, then those with something unread, then the
 * rest, each by its latest message, and the resolved ones last. A thread the agent resolved
 * stands among the unread ones until the user has read the answer to what they wrote there.
 * The order is taken as the menu opens, and a thread that joins meanwhile stands last.
 *
 * The threads are the Fleet page's own, and Leaf draws each as it draws any thread
 * (`ThreadPart`), so its reply box, folded messages and edits are the ones the user knows.
 * Its Resolve stands in the bar, where a long thread can't scroll it away.
 *
 * While the view shows it is the page's reader (`PrimaryThreadView`), so each way Leaf has
 * to reach a thread lands here: a link, `t`, a comment just sent on a goal. As a chat
 * (`keeps`), it takes `c` too, wherever the user stands on nothing else to comment on.
 * Back returns through the threads the user opened, and past the first to what the chat
 * showed before it (`rest`). Showing a page ends the view and closes the thread open in
 * it. Until then Leaf's own panel is the reader. */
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
  ScrollIntoView,
  type WidgetKeys,
  withKeys,
} from "/runtime/effect-widget.js";
import {
  OpenThread,
  PrimaryThreadView,
  readThreads,
  ThreadAction,
  ThreadPart,
} from "/runtime/threads.js";
import { actionPress, buttonAttributes } from "/runtime/lib/controls.js";
import { nextDraw } from "/runtime/lib/effect-helpers.js";
import { inlineText } from "/runtime/lib/inline.js";
import { rowWalkKeys } from "/runtime/lib/keys.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import { nameOf, readWork, rowWalk, WidgetField } from "/runtime/widget-api.js";
import { otherThreads } from "./marks.js";
import type { Unread } from "./model.js";

/** What the chat shows, beside a thread by its key, while the user starts one. */
export const NEW = "new";

type Thread = Readonly<{
  key: string;
  name: string;
  /** When it was resolved, or null while it is open or the user has yet to read what the
   *  agent resolved it with. */
  settled: string | null;
  resolved: boolean;
  /** Whether the next move is the user's, and whether it holds something unread. */
  waits: boolean;
  unread: boolean;
  /** What it asks the user, or what the agent is doing in it. */
  line: string | null;
  about: Readonly<{ item: string; label: string }> | null;
  /** When its latest message came or was last edited, and the user's latest message. */
  at: string | null;
  mine: string | null;
}>;
type Reading = Readonly<{
  ready: boolean;
  /** The key of the thread Leaf has open. */
  opened: string | null;
  threads: readonly Thread[];
}>;

const chatThreadsAtom = Atom.make((get): Reading => {
  const { phase, threads, open } = readThreads(get);
  const questions = readWork(get).user;
  return {
    ready: phase === "ready",
    opened: open,
    // Leaf holds a thread the user is taking back while they stand in its reply box. The
    // box that started it stands ready for them here, with its words.
    threads: threads
      .filter(({ root }) => !root.withdrawing)
      .map((thread): Thread => {
        const { leading, resolved } = thread;
        const { item, shown } = thread.anchor ?? {};
        const last = thread.turns.at(-1);
        const mine = thread.turns.findLast(({ author }) => author === "user");
        const unread = thread.unread.length > 0;
        const waits = !resolved && leading?.next_actor === "user";
        const question = waits && questions.find((asked) => asked.thread === thread.id);
        const running = resolved
          ? []
          : [
              ...thread.tasks.map(
                ({ state, start }) => state === "running" && start?.text,
              ),
              ...thread.workflows.map(
                ({ state, detail }) => state === "running" && detail,
              ),
            ];
        return {
          key: thread.key,
          name: inlineText(nameOf(get, thread)),
          settled:
            resolved && !(unread && mine && resolved.author !== "user")
              ? resolved.ts
              : null,
          resolved: Boolean(resolved),
          waits,
          unread,
          line: question
            ? inlineText(nameOf(get, question))
            : running.find(Boolean) || null,
          about: item ? { item, label: shown?.label ?? item } : null,
          at: last?.edited?.ts ?? last?.ts ?? null,
          mine: mine?.key ?? null,
        };
      }),
  };
});
export const ChatThreads = UiAtom.share(chatThreadsAtom, { name: "FleetChat.threads" });

/** The threads that wait on the user or hold something they haven't read. */
const forUser = ({ threads }: Reading) =>
  threads.filter(({ settled, waits, unread }) => !settled && (waits || unread));
/** What the threads hold for the user: how many wait on them or have something they
 *  haven't read, and whether one waits. */
export const ChatNews = UiAtom.share(
  Atom.make((get): Unread => {
    const waiting = forUser(get(chatThreadsAtom));
    return { count: waiting.length, userTurn: waiting.some(({ waits }) => waits) };
  }).pipe(Atom.withEquality(Equal.equals)),
  { name: "FleetChat.news" },
);

const later = (a: string | null, b: string | null) =>
  Date.parse(b ?? "") - Date.parse(a ?? "") || 0;
// The menu's rows by their threads' keys, those over the heading of the resolved ones and
// those under it.
const Menu = Schema.Struct({
  open: Schema.Array(Schema.String),
  settled: Schema.Array(Schema.String),
});
type Menu = typeof Menu.Type;
const keysOf = (threads: readonly Thread[]) => threads.map(({ key }) => key);
/** The menu's rows in its order (the header). */
const inOrder = ({ threads }: Reading): Menu => {
  const rank = ({ waits, unread }: Thread) => (waits ? 0 : unread ? 1 : 2);
  return {
    open: keysOf(
      threads
        .filter(({ settled }) => !settled)
        .sort((a, b) => rank(a) - rank(b) || later(a.at, b.at)),
    ),
    settled: keysOf(
      threads
        .filter(({ settled }) => settled)
        .sort((a, b) => later(a.settled, b.settled)),
    ),
  };
};

// Where picking a thread puts the user in it.
const Part = Schema.Literals(["thread", "reply"]);
const Message = UiSchema.TaggedEnum({
  LaidOut: { token: Schema.Number },
  Reached: { token: Schema.Number, thread: Schema.String },
  Arrived: {},
  PressedNew: {},
  Started: {},
  Sent: { text: Schema.String, attempt: Schema.String },
  Resolved: { thread: Schema.String, resolved: Schema.Boolean },
  Toggled: { open: Schema.Boolean },
  Walked: { binding: Schema.String },
  Picked: { thread: Schema.String, part: Part },
  Left: { thread: Schema.String, part: Part },
  WantedLatest: { writes: Schema.Boolean },
});
type Message = typeof Message.Type;
const Events = UiSchema.TaggedEnum({
  Showed: { shown: Schema.String },
  Reached: {},
});

// A new thread is an entry of its own, so Back returns to the thread the user left for it.
// The entry comes first, since the thread closing takes its name out of the one shown.
const AddEntry = Command.make("FleetChat.addEntry", {}, () =>
  Effect.sync(() => {
    history.pushState(null, "", location.href);
    return Message.Started();
  }),
);

const ChatRef = Html.ref("FleetChat.chat", "div");
const LogRef = Html.ref("FleetChat.log", "div");
const MenuRef = Html.ref("FleetChat.menu", "nav");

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
const ToLatest = Command.make("FleetChat.toLatest", {}, () =>
  Effect.gen(function* () {
    yield* nextDraw;
    const refs = yield* Renderer.Refs;
    const log = Option.getOrNull(yield* refs.lookup(LogRef));
    log?.scrollTo({ top: log.scrollHeight, behavior: "smooth" });
    return Component.noop;
  }),
);
// The menu's closing puts the user back on the title, so it goes before the thread they
// picked takes them.
const LeaveMenu = Command.make(
  "FleetChat.leaveMenu",
  { args: { thread: Schema.String, part: Part } },
  ({ thread, part }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      Option.getOrNull(yield* refs.lookup(MenuRef))?.hidePopover();
      return Message.Left({ thread, part });
    }),
);
const WalkRows = Command.make(
  "FleetChat.walkRows",
  { args: { binding: Schema.String } },
  ({ binding }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const menu = Option.getOrNull(yield* refs.lookup(MenuRef));
      rowWalk({
        id: "fleet.threads",
        noun: "Thread",
        rows: () => [...(menu?.querySelectorAll("button") ?? [])],
      })(binding);
      return Component.noop;
    }),
);

export const Messages = Html.component({
  name: "FleetChat",
  props: Schema.Struct({
    widget: Schema.String,
    // What the chat last showed, which it opens on.
    shown: Schema.String,
    // The goals and questions drawn beside the chat, which a thread about one links to.
    linked: Schema.Array(Schema.String),
    // Whether the goals have the chat's place too.
    hidden: Schema.Boolean,
  }),
  model: Schema.Struct({
    // The thread shown, by its key, or `NEW`; null until the page has its threads.
    shown: Schema.NullOr(Schema.String),
    // What it shows while Leaf has no thread open.
    rest: Schema.String,
    // The thread Leaf had open, and the user's latest message in the one shown, as the
    // threads last changed.
    opened: Schema.NullOr(Schema.String),
    mine: Schema.NullOr(Schema.String),
    // Whether that thread is resolved, and whether it was as the user was in it, which
    // closes it in Leaf though the chat still shows it: the address names it no more, so
    // the page opens on a new thread.
    resolved: Schema.Boolean,
    done: Schema.Boolean,
    // Whether the box has sent the thread Leaf is about to open.
    sent: Schema.Boolean,
    // The menu's rows, in the order they had as it opened, or null while it is shut.
    menu: Schema.NullOr(Menu),
    ready: Schema.Number,
    release: Schema.Number,
  }),
  message: Message,
  events: Events,
  reads: {
    threads: { provider: ChatThreads, onChange: () => Message.Arrived() },
  },
}).make({
  init: () => ({
    shown: null,
    rest: NEW,
    opened: null,
    mine: null,
    resolved: false,
    done: false,
    sent: false,
    menu: null,
    ready: 0,
    release: 0,
  }),
  update: {
    LaidOut: ($, { token }) => {
      const reading = $.reads.threads;
      const ready = Math.max($.model.ready, token);
      if ($.model.shown !== null || !reading.ready) return $.evolve({ ready });
      const last = threadAt(reading, $.props.shown);
      const shown = last && !last.resolved ? last.key : NEW;
      return $.evolve({ ready, shown, rest: shown, ...stateOf(last) });
    },
    Reached: ($, { token, thread }) => {
      const step = $.evolve({
        ready: Math.max($.model.ready, token),
        shown: thread,
        ...stateOf(threadAt($.reads.threads, thread)),
        done: false,
        sent: false,
      })
        .emit(Events.Showed({ shown: thread }))
        .emit(Events.Reached());
      return $.model.sent ? step.run(FocusBox.make({ lost: true })) : step;
    },
    Arrived: ($) => {
      const reading = $.reads.threads;
      const { opened } = reading;
      const { model } = $;
      // New messages join at the end, where they move nothing the user is reading, so the
      // chat shows each as it comes.
      const release = model.release + 1;
      if (model.shown === null) return $.evolve({ opened, release });
      // One the user took back, or the server refused, leaves its words in the box.
      const stands = threadAt(reading, model.shown);
      const back =
        stands &&
        model.shown === model.opened &&
        opened === null &&
        !$.props.hidden &&
        !model.done;
      const thread = back ? threadAt(reading, model.rest) : stands;
      const shown = thread?.key ?? NEW;
      const now = stateOf(thread);
      const step = $.evolve({
        shown,
        rest: opened === null ? shown : model.rest,
        opened,
        ...now,
        done: now.resolved && (model.done || !model.resolved),
        release,
      });
      if (shown !== model.shown) {
        const moved = step.emit(Events.Showed({ shown }));
        return back ? moved : moved.run(FocusBox.make({ lost: true }));
      }
      return now.mine !== model.mine ? step.run(ToLatest.make({})) : step;
    },
    PressedNew: ($) => $.run(AddEntry.make({})),
    Started: ($) =>
      $.evolve({ shown: NEW, rest: NEW, ...stateOf(undefined), done: false })
        .emit(Events.Showed({ shown: NEW }))
        .run(FocusBox.make({ lost: false })),
    Sent: ($, { text, attempt }) =>
      $.evolve({ sent: true }).run(
        ThreadAction.make({ action: { kind: "start", text, attempt } }),
      ),
    Resolved: ($, { thread, resolved }) =>
      $.run(ThreadAction.make({ action: { kind: "resolve", thread, resolved } })),
    Toggled: ($, { open }) => {
      if (!open) return $.evolve({ menu: null });
      const on = {
        ref: MenuRef,
        selector: $.model.shown === NEW ? "button" : "[aria-current]",
      };
      return $.evolve({ menu: inOrder($.reads.threads) })
        .run(Focus.make({ ...on, cause: "move" }))
        .run(ScrollIntoView.make({ ...on, block: "nearest" }));
    },
    Walked: ($, { binding }) => $.run(WalkRows.make({ binding })),
    Picked: ($, { thread, part }) => $.run(LeaveMenu.make({ thread, part })),
    Left: ($, { thread, part }) => $.run(OpenThread.make({ thread, part })),
    WantedLatest: ($, { writes }) => {
      const step = $.run(ToLatest.make({}));
      return writes ? step.run(FocusBox.make({ lost: false })) : step;
    },
  },
  view: (h, model) => {
    const { widget, linked, hidden } = h.props;
    const reading = h.reads.threads;
    const { shown } = model;
    const open = threadAt(reading, shown);
    const others = forUser(reading).filter((thread) => thread !== open);
    const menu = h.id("menu");
    const name = open?.name ?? (shown === null ? "" : "New thread");

    const title = reading.threads.length
      ? h.button
          .attrs(buttonAttributes("word", "lf-fleet-title"))
          .attr("popovertarget", menu)
          // `dom/layer-stack.js` updates `aria-expanded` on `popovertarget` triggers.
          .attr("aria-expanded", "false")
          .children(
            h.span.children(name),
            symbolSvg(h, "down", "lf-action-symbol"),
            h.span.class("lf-fleet-title-mark").children(otherThreads(h, others)),
          )
      : name;

    const row = ({ key, name, settled, waits, unread, line, at }: Thread) =>
      h.li.key(key).children(
        h.button
          .attrs(buttonAttributes("row", "lf-fleet-thread"))
          .attr("aria-current", key === shown ? "true" : undefined)
          .attr("data-lf-settled", settled ? "" : undefined)
          .attr("data-lf-unread", !settled && (waits || unread) ? "" : undefined)
          .attr("data-lf-lined", line ? "" : undefined)
          // A press puts the caret in the thread's reply, but not a finger's, which would
          // raise the keyboard over what they opened to read.
          .on("click", ({ pointerType }) =>
            Message.Picked({
              thread: key,
              part: pointerType === "touch" ? "thread" : "reply",
            }),
          )
          .children(
            h.span.class("lf-row-lead").children(
              !settled && (waits || unread)
                ? h.span
                    .class("lf-fleet-unread")
                    .attr("data-lf-turn", waits ? "user" : undefined)
                    .attr("role", "img")
                    .attr("aria-label", waits ? "Your turn" : "Unread")
                : null,
            ),
            h.span.class("lf-row-main").children(name),
            line || !at
              ? null
              : h.span
                  .class("lf-row-end")
                  .children(h.el("lf-age").attr("datetime", at)),
            line ? h.span.class("lf-fleet-thread-line").children(line) : null,
          ),
      );
    const drawn = (keys: readonly string[]) =>
      keys.flatMap((key) => threadAt(reading, key) ?? []).map(row);
    const listed = model.menu && {
      ...model.menu,
      joined: keysOf(reading.threads).filter(
        (key) => !model.menu?.open.includes(key) && !model.menu?.settled.includes(key),
      ),
    };
    const threads = withKeys(
      h,
      {
        title: "In the menu of threads",
        rows: rowWalkKeys("fleet.threads", "thread", (binding) =>
          Message.Walked({ binding }),
        ),
      },
      (keys) =>
        keys
          .scope(h.nav)
          .key("menu")
          .ref(MenuRef)
          .attr("id", menu)
          .class("lf-popover lf-fleet-threads")
          .attr("popover", "auto")
          .attr("aria-label", "Threads")
          .on("toggle", ({ open }) => Message.Toggled({ open }))
          .children(
            listed
              ? h.ul
                  .key("open")
                  .class("lf-rows")
                  .children(drawn([...listed.open, ...listed.joined]))
              : null,
            listed?.settled.length
              ? [
                  h.h3.key("resolved").class("lf-rows-head").children("Resolved"),
                  h.ul.key("settled").class("lf-rows").children(drawn(listed.settled)),
                ]
              : null,
          ),
    );

    const reader = PrimaryThreadView({
      ready: model.ready,
      release: model.release,
      keeps: true,
      hidden: hidden || shown === NEW || model.done,
    }).pipe(
      Mount.map((event) =>
        event._tag === "Open"
          ? Message.Reached({ token: event.token, thread: event.thread })
          : Message.LaidOut({ token: event.token }),
      ),
    );

    // The second press of a double one would work what has taken the button's place.
    const once = (message: Message) => (press: { readonly clickCount: number }) =>
      press.clickCount > 1 ? undefined : message;
    const resolve =
      open && Message.Resolved({ thread: open.key, resolved: !open.resolved });
    const bar = (keys: WidgetKeys) =>
      h.header
        .key("bar")
        .class("lf-fleet-chat-bar")
        .children(
          h.h2.children(title),
          open && resolve
            ? actionPress(
                h,
                "symbol",
                undefined,
                undefined,
                { action: open.resolved ? "reopen" : "resolve", key: "resolve" },
                (press) =>
                  keys
                    .control(press, "fleet.chat.resolve")
                    .attr("data-lf-disc", "")
                    .attr("data-lf-tone", open.resolved ? "positive" : "ink")
                    .on("click", once(resolve)),
              )
            : null,
          open
            ? actionPress(
                h,
                "symbol",
                undefined,
                "New thread",
                { action: "add", key: "new" },
                (press) => press.on("click", Message.PressedNew()),
              )
            : null,
        );

    return withKeys(
      h,
      {
        title: "In the chat",
        rows: resolve
          ? [
              {
                id: "fleet.chat.resolve",
                title: open.resolved ? "Reopen this thread" : "Resolve this thread",
                keys: ["r"],
                message: resolve,
              },
            ]
          : [],
      },
      (keys) =>
        keys
          .scope(h.div)
          .ref(ChatRef)
          .class("lf-fleet-chat")
          .onMount(reader)
          .children(
            bar(keys),
            threads,
            open
              ? h.div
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
            shown === NEW
              ? h.div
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
                        hint: "Ask anything…",
                        sends: "send",
                      },
                      onEmit: {
                        RequestedSend: ({ text, attempt }) =>
                          attempt ? Message.Sent({ text, attempt }) : undefined,
                      },
                    }),
                  )
              : null,
          ),
    );
  },
});

const stateOf = (thread: Thread | undefined) => ({
  mine: thread?.mine ?? null,
  resolved: thread?.resolved ?? false,
});
const threadAt = ({ threads }: Reading, shown: string | null) =>
  threads.find(({ key }) => key === shown);
