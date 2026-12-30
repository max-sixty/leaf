/* The Summary's messages: the user's threads with Fleet's agent, as a list and the one
 * they open.
 *
 * Main stands first in the list. It is where the user asks anything, and it goes on for as
 * long as Fleet does. The box under the list writes in it, so the user never has to choose
 * where a question goes before asking it: the agent opens a thread for what outgrows Main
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
 * (`ThreadPart`), so its reply box, folded messages, edits and `r` are the ones the user
 * knows. Its Resolve stands in the head over it, where a long thread can't scroll it away.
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

/** What the view shows, beside a thread by its key: the list, or Main. */
export const LIST = "list";
const MAIN = "main";
// The unit of the draft that starts a thread.
const NEW = "new";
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
  Wrote: { starts: Schema.Boolean, text: Schema.String },
  Asked: { starts: Schema.Boolean, text: Schema.String, attempt: Schema.String },
  Arrived: {},
  StoodAtEnd: {},
  Settled: {},
  PressedResolve: {},
  Resolved: { thread: Schema.String, resolved: Schema.Boolean },
  EndedNotice: { thread: Schema.String },
  ToggledResolved: {},
  Sought: { query: Schema.String },
  LaidOut: { token: Schema.Number },
  Reached: { token: Schema.Number, thread: Schema.String },
});
type Message = typeof Message.Type;
const Events = UiSchema.TaggedEnum({
  Showed: { shown: Schema.String },
  Reached: {},
});

type Talk = Readonly<{
  key: string;
  name: string;
  open: boolean;
  unread: boolean;
  turn: "user" | "agent" | null;
  // How the agent's part in it stands, and what it is doing or waits on, in its words.
  standing: "running" | "asked" | "stalled" | null;
  doing: string | null;
  drafted: boolean;
  about: { datum: string; label: string } | null;
  answered: boolean;
  // Whether the user resolved it, and when it was resolved.
  finished: boolean;
  closed: string | null;
  // Its latest message, and when it came or was last edited.
  latest: string;
  at: string | null;
  // The versions of its messages, so each one arriving is a change (`Arrived`).
  said: string;
}>;
// Which threads hold unsent words, which each letter typed in one leaves as it was.
const draftedAtom = Atom.make((get) => [...readThreads(get).drafted]).pipe(
  Atom.withEquality(Equal.equals),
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
      answered: thread.turns.some(({ author }) => author === "user"),
      finished: resolved?.author === "user",
      closed: resolved?.ts ?? null,
      latest: last?.body.text ?? "",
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
/** How many threads wait on the user or hold something they haven't read. */
export const ChatNews = UiAtom.share(
  Atom.make((get) => yours(get(talksAtom), LIST).length),
  { name: "FleetMessages.news" },
);

// The box that starts a thread keeps its words apart from the one that writes in Main.
const box = (widget: string, starts: boolean) =>
  draft(widget, "question", starts ? NEW : undefined);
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
    // The one a thread is starting in, else the one at the foot.
    const field = [".lf-fleet-start", ".lf-fleet-foot", ".lf-fleet-log"]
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
// The list says what the user resolved, with its Undo, for this long.
const EndNotice = Command.make(
  "FleetMessages.endNotice",
  { args: { thread: Schema.String } },
  ({ thread }) =>
    Effect.sleep("8 seconds").pipe(Effect.as(Message.EndedNotice({ thread }))),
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
// new in it puts its lines back there, once the landing there has scrolled to its end.
const left = new Map<string, number>();
const KeepsPlace = Mount.make(
  "FleetMessages.keepsPlace",
  { args: { thread: Schema.String, unread: Schema.Boolean } },
  (lines: HTMLElement, { thread, unread }) =>
    registered(() => {
      const log = lines.parentElement!;
      let back = unread ? undefined : left.get(thread);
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
        queueMicrotask(() => log.scrollTo({ top, behavior: "instant" }));
      });
      return () => {
        stop();
        log.removeEventListener("scroll", keep);
      };
    }).pipe(Effect.andThen(Effect.never), Effect.as(Component.noop)),
);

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
    // Whether the view drew a thread as the threads last changed, and whether it was open.
    drew: Schema.Boolean,
    drewOpen: Schema.Boolean,
    // The thread Leaf had open then, by its key.
    opened: Schema.NullOr(Schema.String),
    // The threads the list stands, in its order, by their keys.
    standing: Schema.Array(Schema.String),
    // Counts each time they settle, which glides the ones that move.
    settled: Schema.Number,
    // The thread the user just resolved, which the list offers to take back.
    undo: Schema.NullOr(Schema.Struct({ thread: Schema.String, name: Schema.String })),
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
    drewOpen: false,
    opened: null,
    standing: [],
    settled: 0,
    undo: null,
    starting: false,
    drafts: Boolean(box(props.widget, true).read()?.text),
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
        ? $.evolve({ starting: false }).run(FocusStart.make({}))
        : $.evolve({ starting: true }).run(FocusBox.make({})),
    Wrote: ($, { starts, text }) =>
      $.evolve({ drafts: starts ? Boolean(text) : $.model.drafts }).run(
        KeepWords.make({ widget: $.props.widget, starts, text }),
      ),
    WantedBox: ($) => $.run(FocusBox.make({})),
    // What the box under the list sends goes on in Main, and the user with it.
    Asked: ($, { starts, text, attempt }) => {
      const { main } = $.reads.talks;
      if (!starts && main)
        return $.evolve({ asked: true })
          .run(
            ThreadAction.make({
              action: { kind: "reply", thread: main.key, text, attempt },
            }).pipe(Command.asNoop),
          )
          .run(
            OpenThread.make({ thread: main.key, part: "reply" }).pipe(Command.asNoop),
          );
      return $.evolve({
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
      );
    },
    Arrived: ($) => {
      const reading = $.reads.talks;
      const { model } = $;
      const { opened } = reading;
      const stood = shownTalk(reading, model.shown);
      // A thread the user resolved gives the list its place back.
      if (stood && model.drewOpen && !stood.open && stood.finished)
        return $.evolve({
          ...listed($),
          opened,
          undo: { thread: stood.key, name: stood.name },
        })
          .emit(Events.Showed({ shown: LIST }))
          .run(ShowRow.make({ key: after(model.standing, stood.key), land: true }))
          .run(EndNotice.make({ thread: stood.key }));
      // So does one that Back closed.
      if (stood && model.opened === stood.key && opened === null && !$.props.hidden)
        return $.evolve({ ...listed($), opened }).emit(Events.Showed({ shown: LIST }));
      // A thread the user took back, or the server refused, leaves its words in the box
      // it started in.
      const gone = leftBox(reading, model.shown);
      const shown = gone ? LIST : model.shown;
      const step = $.evolve({
        shown,
        ...(gone && { starting: true, drafts: true }),
        opened,
        drew: Boolean(shownTalk(reading, shown)),
        drewOpen: Boolean(shownTalk(reading, shown)?.open),
        standing: standing($),
      }).run(AtEnd.make({}));
      return model.drew && !shownTalk(reading, shown)
        ? step.emit(Events.Showed({ shown })).run(StayInBox.make({}))
        : step;
    },
    StoodAtEnd: ($) => $.evolve({ release: $.model.release + 1 }),
    Settled: ($) =>
      $.evolve({
        standing: inOrder($.reads.talks),
        settled: $.model.settled + 1,
      }),
    PressedResolve: ($) => $.run(ResolveRow.make({})),
    // The list says so and settles as the page draws it (`Arrived`) where its thread
    // stands open, and here where it stands in the list.
    Resolved: ($, { thread, resolved }) => {
      const talk = $.reads.talks.talks.find(({ key }) => key === thread);
      if (!talk) return $.model;
      const act = ThreadAction.make({
        action: { kind: "resolve", thread, resolved },
      }).pipe(Command.asNoop);
      if (!resolved)
        return $.evolve({ undo: null })
          .run(act)
          .run(ShowRow.make({ key: thread, land: $.model.undo !== null }));
      if (thread === $.model.shown) return $.run(act);
      return $.evolve({
        undo: { thread, name: talk.name },
        standing: $.model.standing.filter((key) => key !== thread),
        settled: $.model.settled + 1,
      })
        .run(act)
        .run(ShowRow.make({ key: after($.model.standing, thread), land: true }))
        .run(EndNotice.make({ thread }));
    },
    EndedNotice: ($, { thread }) =>
      $.model.undo?.thread === thread ? $.evolve({ undo: null }) : $.model,
    ToggledResolved: ($) => $.evolve({ resolved: !$.model.resolved, query: "" }),
    Sought: ($, { query }) => $.evolve({ query }),
    LaidOut: ($, { token }) =>
      $.evolve({
        ready: Math.max($.model.ready, token),
        standing: standing($),
      }),
    Reached: ($, { token, thread }) => {
      const { main } = $.reads.talks;
      const { asked } = $.model;
      const shown = thread === main?.key ? MAIN : thread;
      const step = $.evolve({
        shown,
        asked: false,
        drew: true,
        drewOpen: Boolean(shownTalk($.reads.talks, shown)?.open),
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
                ? says(h, talk)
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
                    .on("click", Message.Resolved({ thread: key, resolved: true }))
                    .children(symbolSvg(h, "check", "lf-action-symbol"), "Resolve"),
              )
            : null,
        );
    };

    const field = (starts: boolean) =>
      WidgetField(h, {
        key: "ask",
        props: {
          widget,
          verb: "question",
          ...(starts && { unit: NEW }),
          name: starts ? "new-thread" : "question",
          label: starts ? "New thread" : "Message",
          hint: starts ? "What’s it about?" : "Ask anything…",
          sends: starts ? "start thread" : "send",
        },
        onEmit: {
          Edited: ({ value }) => Message.Wrote({ starts, text: value }),
          RequestedSend: ({ text }) => {
            const attempt = box(widget, starts).read()?.attempt;
            return attempt ? Message.Asked({ starts, text, attempt }) : undefined;
          },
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
              .on("click", Message.ToggledStarting())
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
                  .children(field(true)),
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
          ? h.button
              .key("resolve")
              .attrs(buttonAttributes("word"))
              .on("click", Message.Resolved({ thread: open.key, resolved: open.open }))
              .children(
                symbolSvg(h, open.open ? "check" : "undo", "lf-action-symbol"),
                open.open ? "Resolve" : "Reopen",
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
                unread: Boolean(open?.unread),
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
                    props: { kind: "thread", thread: open.key },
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
          ? Message.Reached({ token: event.token, thread: event.thread })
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
            at === null ? null : log(at),
            ready && !open
              ? h.div.key("foot").class("lf-fleet-foot").children(field(false))
              : null,
            model.undo && at === null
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
          ),
    );
  },
});

/** A row's second line: the latest words, or what the agent is doing once the user has
 *  read them, or waits on. */
const says = (h: Html.H<Message>, talk: Talk) => {
  const { turn, unread, standing, doing, drafted, latest } = talk;
  const mark = drafted ? "Draft" : turn === "user" ? "Your turn" : null;
  return h.span
    .class("lf-fleet-talk-says")
    .attr("data-lf-full", unread || turn === "user" ? "" : undefined)
    .children(
      mark && [
        h.span
          .class(drafted ? "lf-fleet-talk-draft" : "lf-fleet-talk-turn")
          .children(mark),
        " ",
      ],
      standing && [statusMark(h, standing), " "],
      unread || !standing || !doing
        ? latest
        : standing === "running"
          ? doing
          : `Waiting on ${doing}`,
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
function news({ open, unread, answered, finished }: Talk) {
  return open || (unread && answered && !finished);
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
/** The thread a press of “for you” opens: the next below the one the user is in. */
function nextFor(
  reading: Reading,
  { shown, standing }: Readonly<{ shown: string; standing: readonly string[] }>,
) {
  const main = reading.main?.key;
  const all = [...(main ? [main] : []), ...standing];
  const at = all.indexOf(shownTalk(reading, shown)?.key ?? "");
  const waiting = new Set(yours(reading, shown).map(({ key }) => key));
  return [...all.slice(at + 1), ...all.slice(0, at + 1), ...waiting].find((key) =>
    waiting.has(key),
  );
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
  drewOpen: false,
  standing: inOrder(reads.talks),
});
