/* The Summary's messages: the user's threads with Fleet's agent, one of them open.
 *
 * Main stands first in the list. It is where the user asks anything, and it goes on for as
 * long as Fleet does. Every other row is a thread of its own, and New thread starts one.
 * The user never has to choose where a question goes before asking it: they ask in Main,
 * and the agent opens a thread for what outgrows it (`instructions/author.md`, "Main and
 * its threads").
 *
 * The threads are the Fleet page's own. Main is the latest one about `MAIN_DATUM`, so the
 * log says which thread it is. Leaf draws the open thread as it draws any thread (`ThreadPart`), so its reply
 * box, folded messages, edits and Resolve are the ones the user knows.
 *
 * Rows stand in the order their threads were opened, and one joins at the end, so none
 * moves as messages arrive: a dot says there is something new. A resolved thread stands
 * among the resolved ones, which the word at the list's foot shows, once the user has read
 * it, or at once where they never wrote in it, since the agent opened and closed it alone.
 * Its row waits until the reader has left Fleet's rows (`held`).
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
import { buttonAttributes } from "/runtime/lib/controls.js";
import { nextDraw } from "/runtime/lib/effect-helpers.js";
import { inlineText } from "/runtime/lib/inline.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import {
  draft,
  focusDestination,
  nameOf,
  scrollIntoView,
  WidgetField,
} from "/runtime/widget-api.js";
import { GlideRows } from "./glide.js";
import { statusMark } from "./marks.js";

/** What the view shows, beside a thread by its key: Main, or the box that starts a
 *  thread. */
export const MAIN = "main";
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
  Picked: { shown: Schema.String },
  WantedMain: {},
  WantedReply: {},
  WantedBox: {},
  Wrote: { text: Schema.String },
  Asked: { text: Schema.String, attempt: Schema.String },
  Arrived: {},
  StoodAtEnd: {},
  Settled: {},
  ToggledResolved: {},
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
  about: { datum: string; label: string } | null;
  answered: boolean;
  // The versions of its messages, so each one arriving is a change (`Arrived`).
  said: string;
}>;
/** The page's threads as the list shows them, in the order they were opened. */
const Talks = UiAtom.share(
  Atom.make((get) => {
    const { phase, threads } = readThreads(get);
    // Leaf holds a thread the user is taking back while they stand in its reply box. The
    // box that started it stands ready for them here, with its words.
    const standing = threads.filter(({ root }) => !root.withdrawing);
    const talks = standing.map((thread): Talk => {
      const { datum, shown } = thread.anchor ?? {};
      return {
        key: thread.key,
        name: inlineText(nameOf(get, thread)),
        open: !thread.resolved,
        unread: thread.unread.length > 0,
        turn: thread.resolved ? null : (thread.leading?.next_actor ?? null),
        about: datum ? { datum, label: shown?.label ?? datum } : null,
        answered: thread.turns.some(({ author }) => author === "user"),
        said: thread.turns.map((turn) => turn.content_version).join(" "),
      };
    });
    return {
      ready: phase === "ready",
      main: talks.findLast(({ about }) => about?.datum === MAIN_DATUM),
      talks,
    };
  }),
  { name: "FleetMessages.talks" },
);

const box = (widget: string) => draft(widget, "question");
const KeepWords = Command.make(
  "FleetMessages.keepWords",
  { args: { widget: Schema.String, text: Schema.String } },
  ({ widget, text }) =>
    Effect.sync(() => {
      box(widget).save(text);
      return Component.noop;
    }),
);
const FocusBox = Command.make("FleetMessages.focusBox", {}, () =>
  Effect.gen(function* () {
    yield* nextDraw;
    const field = document.querySelector(".lf-fleet-chat leaf-text");
    if (field) focusDestination(field, "press");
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
// Brings the shown thread's row into sight in a list longer than its room.
const ShowRow = Command.make("FleetMessages.showRow", {}, () =>
  Effect.gen(function* () {
    yield* nextDraw;
    const row = document.querySelector(".lf-fleet-talks [aria-current]");
    if (row) scrollIntoView(row, { block: "nearest" });
    return Component.noop;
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
  }),
  model: Schema.Struct({
    shown: Schema.String,
    // Whether the box has sent the thread Leaf is about to show.
    asked: Schema.Boolean,
    // Whether the view drew a thread as the threads last changed.
    drew: Schema.Boolean,
    // The threads with news, now or since the rows last settled, by their keys.
    standing: Schema.Array(Schema.String),
    // Counts each time they settle, which glides the ones that move.
    settled: Schema.Number,
    resolved: Schema.Boolean,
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
    standing: [],
    settled: 0,
    resolved: false,
    ready: 0,
    release: 0,
  }),
  update: {
    Picked: ($, { shown }) => {
      const open = shownTalk($.reads.talks, shown);
      return open
        ? $.run(OpenThread.make({ thread: open.key }).pipe(Command.asNoop))
        : $.evolve({ shown }).emit(Events.Showed({ shown })).run(FocusBox.make({}));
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
      const open = shownTalk($.reads.talks, $.model.shown);
      return open
        ? $.run(
            OpenThread.make({ thread: open.key, part: "reply" }).pipe(Command.asNoop),
          )
        : $.run(FocusBox.make({}));
    },
    Wrote: ($, { text }) => $.run(KeepWords.make({ widget: $.props.widget, text })),
    WantedBox: ($) => $.run(FocusBox.make({})),
    Asked: ($, { text, attempt }) =>
      $.evolve({ asked: true }).run(
        ThreadAction.make({
          action: {
            kind: "start",
            text,
            attempt,
            ...($.model.shown === MAIN && { datum: MAIN_DATUM }),
          },
        }).pipe(Command.asNoop),
      ),
    // A thread the user took back, or the server refused, leaves its words in the box.
    Arrived: ($) => {
      const reading = $.reads.talks;
      const shown = leftBox(reading, $.model.shown) ? NEW : $.model.shown;
      const drew = Boolean(shownTalk(reading, shown));
      const step = $.evolve({ shown, drew, standing: standing($) }).run(AtEnd.make({}));
      return $.model.drew && !drew
        ? step.emit(Events.Showed({ shown })).run(StayInBox.make({}))
        : step;
    },
    StoodAtEnd: ($) => $.evolve({ release: $.model.release + 1 }),
    Settled: ($) =>
      $.evolve({
        standing: withNews($.reads.talks),
        settled: $.model.settled + 1,
      }),
    ToggledResolved: ($) => $.evolve({ resolved: !$.model.resolved }),
    LaidOut: ($, { token }) =>
      $.evolve({ ready: Math.max($.model.ready, token), standing: standing($) }),
    Reached: ($, { token, thread }) => {
      const { main } = $.reads.talks;
      const { asked } = $.model;
      const shown = thread === main?.key ? MAIN : thread;
      const step = $.evolve({
        shown,
        asked: false,
        drew: true,
        ready: Math.max($.model.ready, token),
      })
        .run(ShowRow.make({}))
        .emit(Events.Showed({ shown }))
        .emit(Events.Reached());
      return asked ? step.run(StayInBox.make({})) : step;
    },
  },
  view: (h, model) => {
    const { widget, linked } = h.props;
    const { shown } = model;
    const { ready, main, talks } = h.reads.talks;
    const open = shownTalk(h.reads.talks, shown);
    const listed = talks.filter((talk) => talk !== main);
    // One picked among the resolved threads stays there.
    const stands = (talk: Talk) =>
      news(talk) ||
      model.standing.includes(talk.key) ||
      (talk === open && !model.resolved);
    const rows = listed.filter(stands);
    const settled = listed.filter((talk) => !stands(talk)).reverse();

    const at = leftBox(h.reads.talks, shown) ? NEW : shown;
    const row = (key: string, name: string, talk: Talk | undefined) =>
      h.li
        .key(key)
        .attr("data-lf-glide", key)
        .children(
          h.button
            .attrs(buttonAttributes("row", "lf-fleet-talk"))
            .attr("aria-current", key === at ? "true" : undefined)
            .attr("data-lf-unread", talk?.unread ? "" : undefined)
            .attr("data-lf-resolved", talk && !talk.open ? "" : undefined)
            .on("click", Message.Picked({ shown: key }))
            .children(
              h.span.class("lf-row-lead").children(
                h.span
                  .class("lf-fleet-unread")
                  .attr("data-lf-turn", talk?.turn === "user" ? "user" : undefined)
                  .attr("role", talk?.unread ? "img" : undefined)
                  .attr("aria-label", talk?.unread ? "Unread" : undefined),
              ),
              h.span.class("lf-row-main").children(name),
              h.span
                .class("lf-row-end")
                .children(talk?.turn === "agent" ? statusMark(h, "running") : null),
            ),
        );

    const reader = PrimaryThreadView({
      ready: model.ready,
      release: model.release,
      keeps: true,
      hidden: h.props.hidden,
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
        ],
      },
      (keys) =>
        keys
          .scope(h.div)
          .class("lf-fleet-chat")
          .onMount(reader)
          .children(
            h.nav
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
                h.ul.class("lf-rows").children(
                  row(MAIN, "Main", main),
                  rows.map((talk) => row(talk.key, talk.name, talk)),
                  model.resolved
                    ? settled.map((talk) => row(talk.key, talk.name, talk))
                    : null,
                ),
                h.div
                  .class("lf-fleet-talks-foot")
                  .attr("data-lf-glide", "foot")
                  .children(
                    h.button
                      .key("new")
                      .attrs(buttonAttributes("row", "lf-fleet-talk"))
                      .attr("aria-current", at === NEW ? "true" : undefined)
                      .on("click", Message.Picked({ shown: NEW }))
                      .children(
                        h.span
                          .class("lf-row-lead")
                          .children(symbolSvg(h, "add", "lf-fleet-plus")),
                        h.span.class("lf-row-main").children("New thread"),
                      ),
                    settled.length
                      ? h.button
                          .key("resolved")
                          .attrs(buttonAttributes("row", "lf-fleet-talk"))
                          .attr("aria-expanded", model.resolved ? "true" : "false")
                          .on("click", Message.ToggledResolved())
                          .children(`${settled.length} resolved`)
                      : null,
                  ),
              ),
            h.div
              .key("log")
              .class("lf-fleet-log")
              .pipe(asReadingRegion({ name: "fleet-chat", scrollable: "end" }))
              .children(
                h.div.children(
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
              ),
            ready && !open
              ? h.div
                  .key("foot")
                  .class("lf-fleet-foot")
                  .children(
                    WidgetField(h, {
                      key: "ask",
                      props: {
                        widget,
                        verb: "question",
                        name: "question",
                        label: "Message",
                        hint: shown === MAIN ? "Ask about any of this…" : "New thread…",
                        sends: "send",
                      },
                      onEmit: {
                        Edited: ({ value }) => Message.Wrote({ text: value }),
                        RequestedSend: ({ text }) => {
                          const attempt = box(widget).read()?.attempt;
                          return attempt ? Message.Asked({ text, attempt }) : undefined;
                        },
                      },
                    }),
                  )
              : null,
          ),
    );
  },
});

type Reading = Readonly<{
  ready: boolean;
  main: Talk | undefined;
  talks: readonly Talk[];
}>;
/** The thread `shown` names, or none where the view shows the box that starts one. */
function shownTalk({ main, talks }: Reading, shown: string) {
  return shown === MAIN ? main : talks.find(({ key }) => key === shown);
}
/** Whether `shown` names a thread the page no longer holds, which left the user its box. */
function leftBox(reading: Reading, shown: string) {
  return reading.ready && shown !== MAIN && shown !== NEW && !shownTalk(reading, shown);
}
/** Whether a thread has something for the user yet. */
function news({ open, unread, answered }: Talk) {
  return open || (unread && answered);
}
function withNews({ talks }: Reading) {
  return talks.filter(news).map(({ key }) => key);
}
/** The threads whose rows stand, which only gain any while the reader is among them. */
function standing({
  props,
  model,
  reads,
}: Readonly<{
  props: { readonly held: boolean };
  model: { readonly standing: readonly string[] };
  reads: { readonly talks: Reading };
}>) {
  const now = withNews(reads.talks);
  return props.held ? [...new Set([...model.standing, ...now])] : now;
}
