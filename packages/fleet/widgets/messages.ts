/* The Summary's messages: the user's threads with Fleet's agent, as a list and the one
 * they open.
 *
 * Main stands first in the list. It is where the user asks anything, and it goes on for as
 * long as Fleet does. The box under the list is its reply box, so the user never has to
 * choose where a question goes before asking it: the agent opens a thread for what outgrows
 * Main
 * (`instructions/author.md`, "Main and its threads"). New thread opens a box over the rows,
 * where the words for what the user knows they will come back to start a thread of their
 * own. It is a box of the list's and no thread yet, so nothing is selected for it, and
 * the list stands as it was once they leave it.
 *
 * A thread the user opens takes the list's place at full height, and Back returns to the
 * list. Where the chat has the summary's whole width (`wide`), both stand side by side,
 * and Main is open until the user opens another. Nothing opens unless they open it, since
 * opening a thread reads it.
 *
 * After Main come the threads that wait on the user, then those with something unread,
 * then the rest, each by its latest message. A thread that waits on them stays marked
 * until they answer it. The order is taken as the list comes into view and as the reader
 * leaves Fleet's rows, and holds while they are among them (`held`), where a thread that
 * joins stands last. A resolved thread stands among the resolved ones, the latest first,
 * once the user has read it, or at once where they resolved it or never wrote in it.
 *
 * The threads are the Fleet page's own. Main is the latest one about `MAIN_DATUM`, so the
 * log says which thread it is. Leaf draws the open thread as it draws any thread
 * (`ThreadPart`), so its reply box, folded messages and edits are the ones the user knows.
 * Its Resolve stands in the head over it, where a long thread can't scroll it away.
 *
 * While the view shows it is the page's reader (`PrimaryThreadView`), so each way Leaf has
 * to reach a thread lands here: a link, `t`, a comment just sent on a goal. Showing a page
 * ends the view and closes the thread open in it, which Back opens here again. Until then
 * Leaf's own panel is the reader. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Equal,
  Html,
  Mount,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { asReadingRegion, datumMarks, withKeys } from "/runtime/effect-widget.js";
import {
  OpenThread,
  PrimaryThreadView,
  readThreads,
  ThreadAction,
  ThreadPart,
} from "/runtime/threads.js";
import {
  actionPress,
  buttonAttributes,
  searchFieldMarks,
  searchFieldView,
} from "/runtime/lib/controls.js";
import { nextDraw, registered } from "/runtime/lib/effect-helpers.js";
import { inlineText } from "/runtime/lib/inline.js";
import { scrollMoves } from "/runtime/lib/scroll-range.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import {
  draft,
  focusDestination,
  nameOf,
  onLocationChange,
  scrollIntoView,
  WidgetField,
} from "/runtime/widget-api.js";
import { GlideRows } from "./glide.js";
import { statusMark } from "./marks.js";
import type { Unread } from "./model.js";

/** What the view shows, beside a thread by its key: the list, or Main. */
export const LIST = "list";
const MAIN = "main";
// The unit of the draft that starts a thread.
const NEW = "new";
const ASK = "Ask anything…";
/** The datum Main's thread is about. No goal's id holds a colon, and a question's starts
 *  with its page's key. */
const MAIN_DATUM = "chat:main";
/** Marks an element Fleet always draws and never shows as what Main's thread is about. Its
 *  row would do, but Leaf would put a mark for the thread beside the row, and only the
 *  Summary draws it, though Leaf's panel can show the thread over any page. */
export const mainMarks = datumMarks(MAIN_DATUM, null, {
  label: "Main",
  identity: MAIN_DATUM,
});

const Message = UiSchema.TaggedEnum({
  Picked: { shown: Schema.String, writes: Schema.Boolean },
  WantedNext: { writes: Schema.Boolean },
  WantedList: {},
  WantedMain: {},
  WantedReply: {},
  WantedBox: {},
  ToggledStarting: {},
  Stepped: { delta: Schema.Number },
  Asked: { starts: Schema.Boolean, text: Schema.String, attempt: Schema.String },
  Arrived: {},
  StoodAtEnd: {},
  Settled: {},
  PressedResolve: {},
  Resolved: { thread: Schema.String, resolved: Schema.Boolean },
  EndedNotice: { of: Schema.Number },
  ToggledResolved: {},
  Sought: { query: Schema.String },
  LaidOut: { token: Schema.Number },
  Reached: { token: Schema.Number, thread: Schema.String, named: Schema.Boolean },
  WantedRow: {},
  WantedLatest: { writes: Schema.Boolean },
});
type Message = typeof Message.Type;
const Events = UiSchema.TaggedEnum({
  Showed: { shown: Schema.String },
  Reached: {},
});

type Talk = Readonly<{
  key: string;
  id: string;
  name: string;
  open: boolean;
  unread: boolean;
  turn: "user" | "agent" | null;
  // How the agent's part in it stands, and what it is doing or waits on, in its words.
  standing: "running" | "asked" | "stalled" | null;
  doing: string | null;
  drafted: boolean;
  about: { datum: string; label: string } | null;
  // Whether the user resolved it, and when it was resolved.
  finished: boolean;
  closed: string | null;
  // Its latest message, whether it is the user's own, whether it is the one the thread is
  // named by, and when it came or was last edited.
  latest: string;
  mine: boolean;
  alone: boolean;
  at: string | null;
  // How many of its messages the user wrote.
  written: number;
  // The versions of its messages, so each one arriving is a change (`Arrived`).
  said: string;
}>;
// Which threads hold unsent words, which each letter typed in one leaves as it was.
const draftedAtom = Atom.make((get) => [...readThreads(get).drafted.keys()]).pipe(
  Atom.withEquality(Equal.equals),
);
// The unsent words of one, which its row reads apart, so a letter typed in a thread beside
// the list draws them alone.
const DraftWords = UiAtom.family(
  Atom.family((thread: string) =>
    Atom.make((get) => readThreads(get).drafted.get(thread) ?? ""),
  ),
  { name: "FleetMessages.draftWords" },
);
/** The page's threads as the list shows them, in the order they were opened. */
const talksAtom = Atom.make((get): Reading => {
  const { phase, threads, open } = readThreads(get);
  const drafted = get(draftedAtom);
  // Leaf holds a thread the user is taking back while they stand in its reply box. The
  // box that started it stands ready for them here, with its words.
  const standing = threads.filter(({ root }) => !root.withdrawing);
  const talks = standing.map((thread): Talk => {
    const { datum, shown } = thread.anchor ?? {};
    const { leading, resolved } = thread;
    const last = thread.turns.at(-1);
    const doing = [leading, ...thread.tasks, ...thread.workflows].find(
      (work) => work && work.state !== "ended" && "detail" in work && work.detail,
    );
    return {
      key: thread.key,
      id: thread.id,
      name: inlineText(nameOf(get, thread)),
      open: !resolved,
      unread: thread.unread.length > 0,
      turn: resolved ? null : (leading?.next_actor ?? null),
      doing: (doing && "detail" in doing && doing.detail) || null,
      standing:
        resolved || leading?.next_actor !== "agent"
          ? null
          : leading.state === "running" || leading.state === "stalled"
            ? leading.state
            : "asked",
      drafted: drafted.includes(thread.id),
      about: datum ? { datum, label: shown?.label ?? datum } : null,
      finished: resolved?.author === "user",
      closed: resolved?.ts ?? null,
      latest: (last?.body.text ?? "").replace(/\s*\n\s*/g, "\n"),
      mine: last?.author === "user",
      alone: thread.turns.length === 1 && last?.author === "user",
      written: thread.turns.filter(({ author }) => author === "user").length,
      at: last?.edited?.ts ?? last?.ts ?? null,
      said: thread.turns.map((turn) => turn.content_version).join(" "),
    };
  });
  return {
    ready: phase === "ready",
    opened: open,
    main: talks.findLast(({ about }) => about?.datum === MAIN_DATUM),
    talks,
  };
});
const Talks = UiAtom.share(talksAtom, { name: "FleetMessages.talks" });
/** What the threads hold for the user: how many wait on them or have something they
 *  haven't read, and whether one waits. */
export const ChatNews = UiAtom.share(
  Atom.make((get): Unread => {
    const waiting = yours(get(talksAtom), LIST);
    return {
      count: waiting.length,
      userTurn: waiting.some(({ turn }) => turn === "user"),
    };
  }).pipe(Atom.withEquality(Equal.equals)),
  { name: "FleetMessages.news" },
);

// The box that starts a thread keeps its words apart from the one that writes in Main.
const box = (widget: string, starts: boolean) =>
  draft(widget, "question", starts ? NEW : undefined);
const holdsWords = (widget: string) => Boolean(box(widget, true).read()?.text);
const KeepWords = Command.make(
  "FleetMessages.keepWords",
  {
    args: { widget: Schema.String, starts: Schema.Boolean, text: Schema.String },
  },
  ({ widget, starts, text }) =>
    Effect.sync(() => {
      box(widget, starts).save(text);
      return Component.noop;
    }),
);
const FocusBox = Command.make("FleetMessages.focusBox", {}, () =>
  Effect.gen(function* () {
    yield* nextDraw;
    // The one a thread is starting in, else the open thread's, else the list's.
    const field = [".lf-fleet-start", ".lf-fleet-log", ".lf-fleet-foot"]
      .map((at) => document.querySelector(`${at} leaf-text`))
      .find((one) => one !== null);
    if (field) focusDestination(field, "press");
    return Component.noop;
  }),
);
const FocusStart = Command.make("FleetMessages.focusStart", {}, () =>
  Effect.gen(function* () {
    yield* nextDraw;
    const button = document.querySelector(".lf-fleet-talks-head [aria-expanded]");
    if (button) focusDestination(button, "return");
    return Component.noop;
  }),
);
// The box under the list is Main's own reply box (`ThreadPart`), so what the user sends
// there goes on in Main, and this takes them to it.
const FollowSend = Command.make(
  "FleetMessages.followSend",
  { args: { main: Schema.String } },
  ({ main }) =>
    Effect.sync(() =>
      document.activeElement?.closest(".lf-fleet-foot")
        ? Message.Picked({ shown: main, writes: true })
        : Component.noop,
    ),
);
// The press that asks for it goes as the end comes into view, so the caret goes to the
// thread's reply.
const ToLatest = Command.make(
  "FleetMessages.toLatest",
  { args: { writes: Schema.Boolean } },
  ({ writes }) =>
    Effect.sync(() => {
      const log = document.querySelector(".lf-fleet-log");
      log?.scrollTo({ top: log.scrollHeight, behavior: "smooth" });
      return writes ? Message.WantedReply() : Component.noop;
    }),
);
// Leaf holds back news that would move what the user reads. At the end of a thread that is
// what they are there for, so it shows as it comes.
const AtEnd = Command.make("FleetMessages.atEnd", {}, () =>
  Effect.sync(() => {
    const log = document.querySelector(".lf-fleet-log");
    return log && log.scrollHeight - log.clientHeight - log.scrollTop < 24
      ? Message.StoodAtEnd()
      : Component.noop;
  }),
);
// Brings the row of the thread `key` into sight, Main's where it has none, and puts the
// user on it where the thread they were in has given the list its place back.
const ShowRow = Command.make(
  "FleetMessages.showRow",
  { args: { key: Schema.String, land: Schema.Boolean } },
  ({ key, land }) =>
    Effect.gen(function* () {
      yield* nextDraw;
      const rows = [...document.querySelectorAll<HTMLElement>(".lf-fleet-talk")];
      const row = rows.find(({ dataset }) => dataset.lfKey === key) ?? rows[0];
      if (row && land) focusDestination(row, "return");
      if (row) scrollIntoView(row, { block: "nearest" });
      return Component.noop;
    }),
);
const StepRow = Command.make(
  "FleetMessages.stepRow",
  { args: { delta: Schema.Number } },
  ({ delta }) =>
    Effect.sync(() => {
      const rows = [...document.querySelectorAll<HTMLElement>(".lf-fleet-talk")];
      const at = rows.findIndex((row) => row === document.activeElement);
      const next = rows[Math.min(Math.max(at + delta, 0), rows.length - 1)];
      if (next) {
        focusDestination(next, "move");
        scrollIntoView(next, { block: "nearest" });
      }
      return Component.noop;
    }),
);
// Resolves the thread whose row the user stands on.
const ResolveRow = Command.make("FleetMessages.resolveRow", {}, () =>
  Effect.sync(() => {
    const row = document.activeElement?.closest<HTMLElement>(".lf-fleet-talk");
    const thread = row?.dataset.lfKey;
    return thread && row.dataset.lfResolved === undefined
      ? Message.Resolved({ thread, resolved: true })
      : Component.noop;
  }),
);
// A send draws the thread it starts in place of the box, and taking that thread back draws
// the box again with its words, so either takes away the field the user was writing in.
// This puts them in the one that stands there now, unless they have gone elsewhere.
const StayInBox = Command.make("FleetMessages.stayInBox", {}, () =>
  Effect.gen(function* () {
    yield* nextDraw;
    return document.activeElement?.closest(".lf-fleet-rail, .lf-fleet-stage-wrap")
      ? Component.noop
      : Message.WantedBox();
  }),
);

// Where the user left each thread they had scrolled up in. Coming back to one with nothing
// new in it puts its lines back there, once the landing there has scrolled to its end. A
// link to one of its messages lands on that message.
const left = new Map<string, number>();
const KeepsPlace = Mount.make(
  "FleetMessages.keepsPlace",
  { args: { thread: Schema.String, lands: Schema.Boolean } },
  (lines: HTMLElement, { thread, lands }) =>
    registered(() => {
      const log = lines.parentElement!;
      let back = lands ? undefined : left.get(thread);
      const keep = () => {
        if (log.scrollHeight - log.clientHeight - log.scrollTop < 24)
          left.delete(thread);
        else left.set(thread, log.scrollTop);
      };
      log.addEventListener("scroll", keep, { passive: true });
      const stop = onLocationChange((node) => {
        const top = back;
        if (top === undefined || !node || !log.contains(node)) return;
        back = undefined;
        // History may have put them back already.
        queueMicrotask(() => {
          if (scrollMoves(log, { top })) log.scrollTo({ top, behavior: "instant" });
        });
      });
      return () => {
        stop();
        log.removeEventListener("scroll", keep);
      };
    }).pipe(Effect.andThen(Effect.never), Effect.as(Component.noop)),
);

// The list says what the user resolved, with its Undo, for this long.
const EndNotice = Command.make(
  "FleetMessages.endNotice",
  { args: { of: Schema.Number } },
  ({ of }) => Effect.sleep("8 seconds").pipe(Effect.as(Message.EndedNotice({ of }))),
);

const BoxMessage = UiSchema.TaggedEnum({
  Wrote: { text: Schema.String },
  Sent: { text: Schema.String, attempt: Schema.String },
});
const BoxEvents = UiSchema.TaggedEnum({
  Asked: { text: Schema.String, attempt: Schema.String },
});
// A box that starts a thread, Main's first message or another's. It stands apart from the
// list, so a letter typed in it draws no row.
const StartBox = Html.component({
  name: "FleetMessages.box",
  props: Schema.Struct({ widget: Schema.String, starts: Schema.Boolean }),
  model: Schema.Null,
  message: BoxMessage,
  events: BoxEvents,
}).make({
  init: () => null,
  update: {
    Wrote: ($, { text }) => {
      const { widget, starts } = $.props;
      return $.run(KeepWords.make({ widget, starts, text }));
    },
    Sent: ($, { text, attempt }) => $.emit(BoxEvents.Asked({ text, attempt })),
  },
  view: (h) => {
    const { widget, starts } = h.props;
    return WidgetField(h, {
      key: "ask",
      props: {
        widget,
        verb: "question",
        ...(starts && { unit: NEW }),
        name: starts ? "new-thread" : "question",
        label: starts ? "New thread" : "Message",
        hint: starts ? "What’s it about?" : ASK,
        sends: starts ? "start thread" : "send",
      },
      onEmit: {
        Edited: ({ value }) => BoxMessage.Wrote({ text: value }),
        RequestedSend: ({ text }) => {
          const attempt = box(widget, starts).read()?.attempt;
          return attempt ? BoxMessage.Sent({ text, attempt }) : undefined;
        },
      },
    });
  },
});
const Unsent = Html.component({
  name: "FleetMessages.unsent",
  props: Schema.Struct({ thread: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    words: { provider: DraftWords, select: (_model, { thread }) => thread },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) => h.span.children(h.reads.words),
});

const SEARCH_MARKS = searchFieldMarks("lf-fleet-find", {
  name: "fleet-resolved",
  label: "Find a resolved thread",
});

export const Messages = Html.component({
  name: "FleetMessages",
  props: Schema.Struct({
    widget: Schema.String,
    // What the view last showed, which it opens on again after a page has had its place.
    shown: Schema.String,
    // Counts each time the user asks to write in Main.
    asks: Schema.Number,
    // Whether the reader is among Fleet's rows, which hold their places meanwhile.
    held: Schema.Boolean,
    // Counts each time the rows held under the reader settle (`GlideRows`).
    glide: Schema.Number,
    // The goals and questions drawn beside the chat, which a thread about one links to.
    linked: Schema.Array(Schema.String),
    // Whether the goals have the chat's place too.
    hidden: Schema.Boolean,
    // Whether the chat has the width for a thread beside the list.
    wide: Schema.Boolean,
  }),
  model: Schema.Struct({
    shown: Schema.String,
    // Whether the box has sent what Leaf is about to show.
    asked: Schema.Boolean,
    // Whether the view drew a thread as the threads last changed, and how many of Main's
    // messages the user had written, null until the page has its threads.
    drew: Schema.Boolean,
    written: Schema.NullOr(Schema.Number),
    // Whether what the view shows was opened at one of its messages.
    named: Schema.Boolean,
    // The thread Leaf had open then, by its key.
    opened: Schema.NullOr(Schema.String),
    // The threads the list stands, in its order, by their keys.
    standing: Schema.Array(Schema.String),
    // Counts each time they settle, which glides the ones that move.
    settled: Schema.Number,
    // The thread the user just resolved, which the list offers to take back, and the settle
    // that resolved it.
    undo: Schema.NullOr(
      Schema.Struct({ thread: Schema.String, name: Schema.String, of: Schema.Number }),
    ),
    // Whether the box that starts a thread stands open, and whether it holds words.
    starting: Schema.Boolean,
    drafts: Schema.Boolean,
    resolved: Schema.Boolean,
    query: Schema.String,
    ready: Schema.Number,
    release: Schema.Number,
  }),
  message: Message,
  events: Events,
  reads: {
    talks: { provider: Talks, onChange: () => Message.Arrived() },
  },
}).make({
  onPropsChange: (props, previous) =>
    props.asks !== previous.asks
      ? Message.WantedMain()
      : props.glide !== previous.glide
        ? Message.Settled()
        : undefined,
  init: ({ props }) => ({
    shown: props.shown,
    asked: false,
    drew: false,
    written: null,
    named: false,
    opened: null,
    standing: [],
    settled: 0,
    undo: null,
    starting: false,
    drafts: holdsWords(props.widget),
    resolved: false,
    query: "",
    ready: 0,
    release: 0,
  }),
  update: {
    Picked: ($, { shown, writes }) => {
      const open = shownTalk($.reads.talks, shown);
      return open
        ? $.run(
            OpenThread.make({
              thread: open.key,
              part: writes ? "reply" : "thread",
            }).pipe(Command.asNoop),
          )
        : $.evolve({ shown }).emit(Events.Showed({ shown })).run(FocusBox.make({}));
    },
    WantedNext: ($, { writes }) => {
      const next = nextFor($.reads.talks, $.model);
      return next
        ? $.run(
            OpenThread.make({
              thread: next,
              part: writes ? "reply" : "thread",
            }).pipe(Command.asNoop),
          )
        : $.model;
    },
    WantedList: ($) => {
      const from = shownTalk($.reads.talks, $.model.shown)?.key ?? MAIN;
      return $.evolve(listed($))
        .emit(Events.Showed({ shown: LIST }))
        .run(ShowRow.make({ key: from, land: true }));
    },
    WantedMain: ($) => {
      const { main } = $.reads.talks;
      return main
        ? $.run(
            OpenThread.make({ thread: main.key, part: "reply" }).pipe(Command.asNoop),
          )
        : $.evolve({ shown: MAIN })
            .emit(Events.Showed({ shown: MAIN }))
            .emit(Events.Reached())
            .run(FocusBox.make({}));
    },
    WantedReply: ($) => {
      const open = drawnTalk($.reads.talks, $.model.shown, $.props.wide);
      return open
        ? $.run(
            OpenThread.make({ thread: open.key, part: "reply" }).pipe(Command.asNoop),
          )
        : $.run(FocusBox.make({}));
    },
    Stepped: ($, { delta }) => $.run(StepRow.make({ delta })),
    // Closing the box keeps its words, which the button then says.
    ToggledStarting: ($) =>
      $.model.starting
        ? $.evolve({ starting: false, drafts: holdsWords($.props.widget) }).run(
            FocusStart.make({}),
          )
        : $.evolve({ starting: true }).run(FocusBox.make({})),
    WantedRow: ($) => {
      const open = drawnTalk($.reads.talks, $.model.shown, $.props.wide);
      return $.run(ShowRow.make({ key: open?.key ?? MAIN, land: true }));
    },
    WantedLatest: ($, { writes }) => $.run(ToLatest.make({ writes })),
    WantedBox: ($) => $.run(FocusBox.make({})),
    Asked: ($, { starts, text, attempt }) =>
      $.evolve({
        asked: true,
        ...(starts && { starting: false, drafts: false }),
      }).run(
        ThreadAction.make({
          action: {
            kind: "start",
            text,
            attempt,
            ...(!starts && { datum: MAIN_DATUM }),
          },
        }).pipe(Command.asNoop),
      ),
    Arrived: ($) => {
      const reading = $.reads.talks;
      const { model } = $;
      const { main, opened } = reading;
      const stood = shownTalk(reading, model.shown);
      // A thread Back closed gives the list its place back.
      if (stood && model.opened === stood.key && opened === null && !$.props.hidden)
        return $.evolve({ ...listed($), opened }).emit(Events.Showed({ shown: LIST }));
      // One the user took back, or the server refused, leaves its words in the box it
      // started in.
      const gone = leftBox(reading, model.shown);
      const shown = gone ? LIST : model.shown;
      const drafts = holdsWords($.props.widget);
      const written = main?.written ?? 0;
      const step = $.evolve({
        shown,
        drafts,
        ...(gone && drafts && { starting: true }),
        opened,
        written,
        drew: Boolean(shownTalk(reading, shown)),
        standing: standing($),
      }).run(AtEnd.make({}));
      if (model.drew && !shownTalk(reading, shown))
        return step.emit(Events.Showed({ shown })).run(StayInBox.make({}));
      const wrote = model.written !== null && written > model.written;
      return main && wrote && main !== drawnTalk(reading, shown, $.props.wide)
        ? step.run(FollowSend.make({ main: main.key }))
        : step;
    },
    StoodAtEnd: ($) => $.evolve({ release: $.model.release + 1 }),
    Settled: ($) =>
      $.evolve({
        standing: inOrder($.reads.talks),
        settled: $.model.settled + 1,
      }),
    PressedResolve: ($) => $.run(ResolveRow.make({})),
    // A thread resolved in its own view gives the list its place back. One resolved in
    // another tab stays, since the user may be reading it or writing in it.
    Resolved: ($, { thread, resolved }) => {
      const { main, talks } = $.reads.talks;
      const talk = talks.find(({ key }) => key === thread);
      if (!talk || talk === main) return $.model;
      const act = ThreadAction.make({
        action: { kind: "resolve", thread, resolved },
      }).pipe(Command.asNoop);
      if (!resolved)
        return $.evolve({ undo: null })
          .run(act)
          .run(ShowRow.make({ key: thread, land: $.model.undo !== null }));
      const from = $.model.shown === thread ? listed($) : null;
      const rows = from?.standing ?? $.model.standing;
      const settled = $.model.settled + 1;
      const step = $.evolve({
        ...from,
        undo: { thread, name: talk.name, of: settled },
        standing: rows.filter((key) => key !== thread),
        settled,
      })
        .run(act)
        .run(EndNotice.make({ of: settled }))
        .run(ShowRow.make({ key: after(rows, thread), land: true }));
      return from ? step.emit(Events.Showed({ shown: LIST })) : step;
    },
    EndedNotice: ($, { of }) =>
      $.model.undo?.of === of ? $.evolve({ undo: null }) : $.model,
    ToggledResolved: ($) => $.evolve({ resolved: !$.model.resolved, query: "" }),
    Sought: ($, { query }) => $.evolve({ query }),
    LaidOut: ($, { token }) =>
      $.evolve({
        ready: Math.max($.model.ready, token),
        standing: standing($),
      }),
    Reached: ($, { token, thread, named }) => {
      const { main } = $.reads.talks;
      const { asked } = $.model;
      const shown = thread === main?.key ? MAIN : thread;
      const step = $.evolve({
        shown,
        asked: false,
        drew: true,
        named,
        undo: null,
        ready: Math.max($.model.ready, token),
      })
        .run(ShowRow.make({ key: shown, land: false }))
        .emit(Events.Showed({ shown }))
        .emit(Events.Reached());
      return asked ? step.run(StayInBox.make({})) : step;
    },
  },
  view: (h, model) => {
    const { widget, linked, wide } = h.props;
    const reading = h.reads.talks;
    const { ready, main, talks } = reading;
    const shown = leftBox(reading, model.shown) ? LIST : model.shown;
    const listing = shown === LIST;
    const open = drawnTalk(reading, shown, wide);
    // What stands where a thread does: beside the list, or in its place.
    const at = listing ? (wide ? MAIN : null) : shown;

    // A press puts the caret in the thread's reply, but a finger's, which would raise the
    // keyboard over what they opened to read.
    const pick = (key: string) => (press: { readonly pointerType: string }) =>
      Message.Picked({ shown: key, writes: press.pointerType !== "touch" });
    // What a press takes away leaves another control under the pointer, which the second
    // press of a double-click would work.
    const once = (message: Message) => (press: { readonly clickCount: number }) =>
      press.clickCount > 1 ? undefined : message;
    const row = (key: string, name: string, talk: Talk | undefined) => {
      const yours = talk?.turn === "user";
      return h.li
        .key(key)
        .class("lf-fleet-talk-shell")
        .attr("data-lf-glide", key)
        .children(
          h.button
            .attrs(buttonAttributes("row", "lf-fleet-talk"))
            .attr("data-lf-key", talk?.key ?? key)
            .attr("aria-current", wide && key === at ? "true" : undefined)
            .attr("data-lf-unread", talk?.unread || yours ? "" : undefined)
            .attr("data-lf-new", talk?.unread ? "" : undefined)
            .attr("data-lf-resolved", talk && !talk.open ? "" : undefined)
            .on("click", pick(key))
            .children(
              h.span.class("lf-row-lead").children(
                h.span
                  .class("lf-fleet-unread")
                  .attr("data-lf-turn", yours ? "user" : undefined)
                  .attr("role", talk?.unread ? "img" : undefined)
                  .attr("aria-label", talk?.unread ? "Unread" : undefined),
              ),
              h.span.class("lf-row-main").children(name),
              h.span
                .class("lf-row-end")
                .children(talk?.at ? h.el("lf-age").attr("datetime", talk.at) : null),
              talk
                ? says(h, key === MAIN ? { ...talk, drafted: false } : talk)
                : h.span.class("lf-fleet-talk-says").children("Ask anything here."),
            ),
          talk?.open && key !== MAIN
            ? actionPress(
                h,
                "word",
                "lf-fleet-talk-resolve",
                undefined,
                { key: `resolve-${key}` },
                (button) =>
                  button
                    .attr("tabindex", "-1")
                    .on(
                      "click",
                      once(Message.Resolved({ thread: key, resolved: true })),
                    )
                    .children(symbolSvg(h, "check", "lf-action-symbol"), "Resolve"),
              )
            : null,
        );
    };

    const startBox = (starts: boolean) =>
      StartBox(h, {
        key: "box",
        props: { widget, starts },
        onEmit: {
          Asked: ({ text, attempt }) => Message.Asked({ starts, text, attempt }),
        },
      });

    const byKey = new Map(talks.map((talk) => [talk.key, talk]));
    const rows = model.standing
      .map((key) => byKey.get(key))
      .filter((talk) => talk !== undefined);
    const settled = talks
      .filter((talk) => talk !== main && !model.standing.includes(talk.key))
      .sort((a, b) => later(a.closed, b.closed));
    const sought = model.query.trim().toLowerCase();
    const found = settled.filter(({ name, latest }) =>
      `${name} ${latest}`.toLowerCase().includes(sought),
    );

    const waiting = yours(reading, shown).length;
    const next =
      waiting > 0
        ? h.button
            .key("next")
            .attrs(buttonAttributes("word", "lf-fleet-next"))
            .on("click", ({ pointerType }) =>
              Message.WantedNext({ writes: pointerType !== "touch" }),
            )
            .children(`${waiting} for you`, symbolSvg(h, "next", "lf-action-symbol"))
        : null;

    const list = h.nav
      .key("talks")
      .class("lf-fleet-talks")
      .attr("aria-label", "Threads")
      .onMount(
        GlideRows({
          order: rows.map(({ key }) => key).join(" "),
          glide: model.settled,
        }),
      )
      .children(
        h.header
          .key("head")
          .class("lf-fleet-talks-head")
          .children(
            h.h2.children("Threads"),
            next,
            h.button
              .key("new")
              .attrs(buttonAttributes("word"))
              .attr("aria-expanded", model.starting ? "true" : "false")
              .on("click", once(Message.ToggledStarting()))
              .children(
                symbolSvg(h, model.starting ? "cross" : "add", "lf-action-symbol"),
                model.starting ? "Close" : "New thread",
                model.drafts && !model.starting
                  ? h.span.class("lf-fleet-talk-draft").children(" Draft")
                  : null,
              ),
          ),
        model.starting
          ? withKeys(
              h,
              {
                title: "In New thread",
                rows: [
                  {
                    id: "fleet.talks.close",
                    title: "Close",
                    keys: ["Escape"],
                    message: Message.ToggledStarting(),
                  },
                ],
              },
              (starting) =>
                starting
                  .scope(h.div)
                  .key("start")
                  .class("lf-fleet-start")
                  .children(startBox(true)),
            )
          : null,
        h.div
          .key("rows")
          .class("lf-fleet-talks-rows")
          .pipe(asReadingRegion({ name: "fleet-threads" }))
          .children(
            h.ul.class("lf-rows").children(
              row(MAIN, "Main", main),
              rows
                .filter((talk) => talk !== main)
                .map((talk) => row(talk.key, talk.name, talk)),
            ),
            settled.length
              ? h.button
                  .key("resolved")
                  .attrs(buttonAttributes("row", "lf-fleet-resolved"))
                  .attr("aria-expanded", model.resolved ? "true" : "false")
                  .on("click", Message.ToggledResolved())
                  .children(
                    h.span
                      .class("lf-row-lead")
                      .children(
                        symbolSvg(
                          h,
                          model.resolved ? "down" : "next",
                          "lf-action-symbol",
                        ),
                      ),
                    h.span.class("lf-row-main").children(`${settled.length} resolved`),
                  )
              : null,
            model.resolved
              ? searchFieldView(h, SEARCH_MARKS, {
                  value: model.query,
                  input: (input) =>
                    input
                      .value(model.query)
                      .on("input", ({ value }) => Message.Sought({ query: value })),
                  onClear: Message.Sought({ query: "" }),
                })
              : null,
            model.resolved
              ? h.ul
                  .key("found")
                  .class("lf-rows")
                  .children(found.map((talk) => row(talk.key, talk.name, talk)))
              : null,
            model.resolved && !found.length
              ? h.p.key("none").class("lf-rows-empty").children("Nothing matches.")
              : null,
          ),
        h.div
          .key("foot")
          .class("lf-fleet-foot")
          .children(
            model.undo
              ? h.p
                  .key("undo")
                  .class("lf-fleet-undo")
                  .attr("role", "status")
                  .children(
                    h.span.children(`Resolved “${model.undo.name}”`),
                    h.button
                      .attrs(buttonAttributes("inline"))
                      .on(
                        "click",
                        Message.Resolved({
                          thread: model.undo.thread,
                          resolved: false,
                        }),
                      )
                      .children("Undo"),
                  )
              : null,
            // Main's reply box, which stands in Main while that is drawn beside the list.
            !ready || at === MAIN
              ? null
              : main
                ? ThreadPart(h, {
                    key: main.key,
                    props: {
                      kind: "reply",
                      thread: main.key,
                      hint: ASK,
                      class: "lf-fleet-ask",
                    },
                  })
                : startBox(false),
          ),
      );

    const head = h.header
      .key("over")
      .class("lf-fleet-talk-head")
      .children(
        wide
          ? null
          : actionPress(
              h,
              "symbol",
              undefined,
              "Back to the threads",
              { action: "back", key: "back" },
              (button) => button.on("click", Message.WantedList()),
            ),
        h.h2.children(at === MAIN ? "Main" : (open?.name ?? "")),
        wide ? null : next,
        open && open !== main
          ? actionPress(
              h,
              "symbol",
              undefined,
              undefined,
              { action: open.open ? "resolve" : "reopen", key: "resolve" },
              (button) =>
                button.on(
                  "click",
                  once(Message.Resolved({ thread: open.key, resolved: open.open })),
                ),
            )
          : null,
      );

    const log = (at: string) =>
      h.div
        .key(`log ${open?.key ?? at}`)
        .class("lf-fleet-log")
        .pipe(asReadingRegion({ name: "fleet-chat", scrollable: "end" }))
        .children(
          h.div
            .onMount(
              KeepsPlace({
                thread: open?.key ?? at,
                lands: Boolean(open?.unread) || model.named,
              }),
            )
            .children(
              open?.about && open !== main
                ? h.a
                    .key("about")
                    .class("lf-fleet-about")
                    .attr(
                      "href",
                      linked.includes(open.about.datum)
                        ? `#${widget}:${open.about.datum}`
                        : undefined,
                    )
                    .children(open.about.label)
                : null,
              open
                ? ThreadPart(h, {
                    key: open.key,
                    props: { kind: "thread", thread: open.key, resolves: false },
                  })
                : null,
            ),
        );

    const reader = PrimaryThreadView({
      ready: model.ready,
      release: model.release,
      keeps: true,
      hidden: h.props.hidden || listing,
    }).pipe(
      Mount.map((event) =>
        event._tag === "Open"
          ? Message.Reached({
              token: event.token,
              thread: event.thread,
              named: event.message !== null,
            })
          : Message.LaidOut({ token: event.token }),
      ),
    );

    return withKeys(
      h,
      {
        title: "In the chat",
        rows: [
          {
            id: "fleet.summary.reply",
            title: "Reply in this thread",
            keys: ["c"],
            message: Message.WantedReply(),
          },
          {
            id: "fleet.summary.list",
            title: "Back to the threads",
            keys: ["Escape"],
            when: !wide && !listing,
            message: Message.WantedList(),
          },
          {
            id: "fleet.summary.resolve",
            title: open?.open === false ? "Reopen this thread" : "Resolve this thread",
            keys: ["r"],
            when: at !== null && open !== undefined && open !== main,
            message: Message.Resolved({
              thread: open?.key ?? "",
              resolved: open?.open ?? true,
            }),
          },
        ],
      },
      (keys) =>
        keys
          .scope(h.div)
          .class("lf-fleet-chat")
          .attr("data-lf-listing", at === null ? "" : undefined)
          .onMount(reader)
          .children(
            wide || at === null
              ? withKeys(
                  h,
                  {
                    title: "In the threads",
                    rows: [
                      {
                        id: "fleet.talks.next",
                        title: "Next thread",
                        keys: ["ArrowDown"],
                        repeat: true,
                        message: Message.Stepped({ delta: 1 }),
                      },
                      {
                        id: "fleet.talks.previous",
                        title: "Previous thread",
                        keys: ["ArrowUp"],
                        repeat: true,
                        message: Message.Stepped({ delta: -1 }),
                      },
                      {
                        id: "fleet.talks.resolve",
                        title: "Resolve this thread",
                        keys: ["r"],
                        message: Message.PressedResolve(),
                      },
                    ],
                  },
                  (rowKeys) => rowKeys.scope(list),
                )
              : null,
            at === null ? null : head,
            at === null
              ? null
              : withKeys(
                  h,
                  {
                    title: "In a thread",
                    rows: [
                      {
                        id: "fleet.talk.row",
                        title: "Back to the threads",
                        keys: ["Escape"],
                        when: wide,
                        message: Message.WantedRow(),
                      },
                    ],
                  },
                  (logKeys) => logKeys.scope(log(at)),
                ),
            at === null
              ? null
              : actionPress(
                  h,
                  "mark",
                  "lf-fleet-latest",
                  undefined,
                  { action: "latest-message", key: "latest" },
                  (button) =>
                    button.on("click", ({ pointerType }) =>
                      Message.WantedLatest({ writes: pointerType !== "touch" }),
                    ),
                ),
            ready && at === MAIN && !main
              ? h.div.key("first").class("lf-fleet-foot").children(startBox(false))
              : null,
          ),
    );
  },
});

// What a mark says where the row has no words of the agent's to give.
const STANDING = { running: "On it", asked: "Asked", stalled: "Gone quiet" };
/** A row's second line: the words the user hasn't sent, what the agent is doing or waits on
 *  once the user has read its latest words, or else those. A thread named by its only
 *  message has none to add. */
const says = (h: Html.H<Message>, talk: Talk) => {
  const { turn, unread, standing, doing, drafted, latest, mine, alone } = talk;
  const line = h.span.class("lf-fleet-talk-says");
  if (drafted)
    return line.children(
      h.span.class("lf-fleet-talk-draft").children("Draft"),
      " ",
      Unsent(h, { key: "unsent", props: { thread: talk.id } }),
    );
  const words =
    !unread && standing && doing
      ? standing === "running"
        ? doing
        : `Waiting on ${doing}`
      : !alone
        ? [mine ? "Me: " : null, latest]
        : standing && STANDING[standing];
  if (!words) return null;
  return line
    .attr("data-lf-full", unread || turn === "user" ? "" : undefined)
    .children(
      turn === "user" && [
        h.span.class("lf-fleet-talk-turn").children("Your turn"),
        " ",
      ],
      standing && [statusMark(h, standing), " "],
      words,
    );
};

type Reading = Readonly<{
  ready: boolean;
  // The key of the thread Leaf has open.
  opened: string | null;
  main: Talk | undefined;
  talks: readonly Talk[];
}>;
/** The thread `shown` names, or none where the view shows the list. */
function shownTalk({ main, talks }: Reading, shown: string) {
  return shown === MAIN ? main : talks.find(({ key }) => key === shown);
}
/** The thread the view draws: beside the list, Main stands until the user opens one. */
function drawnTalk(reading: Reading, shown: string, wide: boolean) {
  return shownTalk(reading, wide && shown === LIST ? MAIN : shown);
}
/** Whether `shown` names a thread the page no longer holds, which left the user its box. */
function leftBox(reading: Reading, shown: string) {
  return reading.ready && ![LIST, MAIN].includes(shown) && !shownTalk(reading, shown);
}
/** Whether a thread has something for the user yet. */
function news({ open, unread, written, finished }: Talk) {
  return open || (unread && written > 0 && !finished);
}
/** What waits on the user, or that they haven't read, but the thread they are in. */
function yours(reading: Reading, shown: string) {
  const on = shownTalk(reading, shown);
  return reading.talks.filter(
    (talk) => talk !== on && news(talk) && (talk.turn === "user" || talk.unread),
  );
}
/** Puts the later of two moments first. */
const later = (a: string | null, b: string | null) =>
  Date.parse(b ?? "") - Date.parse(a ?? "") || 0;
/** The threads the list stands, in its order (the header). */
function inOrder({ main, talks }: Reading) {
  const rank = ({ turn, unread }: Talk) => (turn === "user" ? 0 : unread ? 1 : 2);
  return talks
    .filter((talk) => talk !== main && news(talk))
    .sort((a, b) => rank(a) - rank(b) || later(a.at, b.at))
    .map(({ key }) => key);
}
/** The thread a press of “for you” opens: one that asks something they haven't read, then
 *  the rest they haven't read, then those they have yet to answer, each kind from the
 *  thread they are in on down the list. */
function nextFor(
  reading: Reading,
  { shown, standing }: Readonly<{ shown: string; standing: readonly string[] }>,
) {
  const main = reading.main?.key;
  const all = [...(main ? [main] : []), ...standing];
  const at = all.indexOf(shownTalk(reading, shown)?.key ?? "");
  const from = [...all.slice(at + 1), ...all.slice(0, at + 1)];
  const kind = ({ unread, turn }: Talk) => (!unread ? 2 : turn === "user" ? 0 : 1);
  return yours(reading, shown).sort(
    (a, b) => kind(a) - kind(b) || from.indexOf(a.key) - from.indexOf(b.key),
  )[0]?.key;
}
/** The row to stand on once the one of `key` has gone. */
function after(standing: readonly string[], key: string) {
  const at = standing.indexOf(key);
  return standing[at + 1] ?? standing[at - 1] ?? MAIN;
}
type State = Readonly<{
  props: { readonly held: boolean };
  model: { readonly standing: readonly string[]; readonly shown: string };
  reads: { readonly talks: Reading };
}>;
/** The rows as news arrives: they hold their places while the reader is among them, and a
 *  thread that joins stands last. */
function standing({ props, model, reads }: State) {
  const now = inOrder(reads.talks);
  return props.held
    ? [...model.standing, ...now.filter((key) => !model.standing.includes(key))]
    : now;
}
/** What the list shows as it takes a thread's place. */
const listed = ({ reads }: State) => ({
  shown: LIST,
  drew: false,
  standing: inOrder(reads.talks),
});
