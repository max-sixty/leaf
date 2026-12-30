/* The Summary's messages: the user's threads with Fleet's agent, one of them open.
 *
 * Main stands first in the list. It is where the user asks anything, and it goes on for as
 * long as Fleet does. Every other row is a thread of its own, and New thread starts one.
 * The user never has to choose where a question goes before asking it: they ask in Main,
 * and the agent opens a thread for what outgrows it (`instructions/author.md`, "Main and
 * its threads").
 *
 * The threads are the Fleet page's own. Main is the latest open one about `MAIN_DATUM`, so
 * the log says which thread it is, and resolving it starts Main afresh. Leaf draws the open thread as it draws any thread (`ThreadPart`), so its reply
 * box, folded messages, edits and Resolve are the ones the user knows.
 *
 * Rows stand in the order their threads were opened, and one joins at the end, so none
 * moves as messages arrive: a dot says there is something new. A thread that is resolved
 * keeps its row until the user has read it and left Fleet's rows (`glide`), and then
 * stands among the resolved ones, which the word at the list's foot shows.
 *
 * While the view shows it is the page's reader (`PrimaryThreadView`), so each way Leaf has
 * to reach a thread lands here: a link, `t`, a comment just sent on a goal. Showing a page
 * ends the view, and Leaf's own panel has the threads again. */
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
import { statusMark } from "./marks.js";

/** What the view shows, beside a thread by its key: Main, or the box that starts a
 *  thread. */
const MAIN = "main";
const NEW = "new";
/** The datum Main's thread is about. No goal's id holds a colon, and a question's starts
 *  with its page's key. */
const MAIN_DATUM = "chat:main";

const Message = UiSchema.TaggedEnum({
  Picked: { shown: Schema.String },
  WantedMain: {},
  WantedReply: {},
  WantedBox: {},
  Wrote: { text: Schema.String },
  Asked: { text: Schema.String, attempt: Schema.String },
  Arrived: {},
  Settled: {},
  ToggledResolved: {},
  LaidOut: { token: Schema.Number },
  Reached: { token: Schema.Number, thread: Schema.String },
});
type Message = typeof Message.Type;
const Events = UiSchema.TaggedEnum({ Reached: {} });

type Talk = Readonly<{
  key: string;
  id: string;
  name: string;
  open: boolean;
  unread: boolean;
  turn: "user" | "agent" | null;
  about: { datum: string; label: string } | null;
  answered: boolean;
}>;
/** The page's threads as the list shows them, in the order they were opened. */
const Talks = UiAtom.share(
  Atom.make((get) => {
    const { phase, threads } = readThreads(get);
    const talks = threads.map((thread): Talk => {
      const { datum, shown } = thread.anchor ?? {};
      return {
        key: thread.key,
        id: thread.id,
        name: inlineText(nameOf(get, thread)),
        open: !thread.resolved,
        unread: thread.unread.length > 0,
        turn: thread.resolved ? null : (thread.leading?.next_actor ?? null),
        about: datum ? { datum, label: shown?.label ?? datum } : null,
        answered: thread.turns.some(({ author }) => author === "user"),
      };
    });
    return {
      ready: phase === "ready",
      main: talks.findLast(({ about, open }) => open && about?.datum === MAIN_DATUM),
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
    // Counts each time the user asks to write in Main.
    asks: Schema.Number,
    // Counts each time the rows held under the reader settle (`GlideRows`).
    glide: Schema.Number,
    // The threads that hold the answers to requests made in the sidebar.
    receipts: Schema.Array(Schema.String),
    // The goals and questions drawn beside the chat, which a thread about one links to.
    linked: Schema.Array(Schema.String),
  }),
  model: Schema.Struct({
    shown: Schema.String,
    // Whether the box has sent the thread Leaf is about to show.
    asked: Schema.Boolean,
    // The threads opened since the rows last settled, which keep their rows till then.
    opened: Schema.Array(Schema.String),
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
  init: () => ({
    shown: MAIN,
    asked: false,
    opened: [],
    resolved: false,
    ready: 0,
    release: 0,
  }),
  update: {
    Picked: ($, { shown }) => {
      const open = shownTalk($.reads.talks, shown);
      return open
        ? $.run(OpenThread.make({ thread: open.key }).pipe(Command.asNoop))
        : $.evolve({ shown }).run(FocusBox.make({}));
    },
    WantedMain: ($) => {
      const { main } = $.reads.talks;
      return main
        ? $.run(
            OpenThread.make({ thread: main.key, part: "reply" }).pipe(Command.asNoop),
          )
        : $.evolve({ shown: MAIN }).emit(Events.Reached()).run(FocusBox.make({}));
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
    // A message joins its thread at the end, which moves nothing above it, so none is
    // held back.
    Arrived: ($) => {
      const { shown } = $.model;
      const { ready, main, talks } = $.reads.talks;
      const gone =
        ready &&
        shown !== MAIN &&
        shown !== NEW &&
        !talks.some(({ key }) => key === shown);
      const step = $.evolve({
        shown: !gone ? shown : main ? NEW : MAIN,
        release: $.model.release + 1,
      });
      return gone ? step.run(StayInBox.make({})) : step;
    },
    Settled: ($) => $.evolve({ opened: [] }),
    ToggledResolved: ($) => $.evolve({ resolved: !$.model.resolved }),
    // The view opens on Main, and then holds its thread, so resolving that leaves the user
    // in it.
    LaidOut: ($, { token }) =>
      $.evolve({
        shown: shownTalk($.reads.talks, $.model.shown)?.key ?? $.model.shown,
        ready: Math.max($.model.ready, token),
      }),
    Reached: ($, { token, thread }) => {
      const { asked } = $.model;
      const step = $.evolve({
        asked: false,
        shown: thread,
        opened: (was) => [...was, thread],
        ready: Math.max($.model.ready, token),
      })
        .run(ShowRow.make({}))
        .emit(Events.Reached());
      return asked ? step.run(StayInBox.make({})) : step;
    },
  },
  view: (h, model) => {
    const { widget, receipts, linked } = h.props;
    const { shown } = model;
    const { ready, main, talks } = h.reads.talks;
    const open = shownTalk(h.reads.talks, shown);
    // The answer to a request made in the sidebar shows on its row there, and has nothing
    // more to say once it is resolved, unless the user took it up.
    const listed = talks.filter(
      (talk) =>
        talk !== main && (talk.open || talk.answered || !receipts.includes(talk.id)),
    );
    const stands = (talk: Talk) =>
      talk.open || talk.unread || model.opened.includes(talk.key) || talk === open;
    const rows = listed.filter(stands);
    const settled = listed.filter((talk) => !stands(talk)).reverse();

    const row = (
      key: string,
      name: string,
      talk: Talk | undefined,
      current = talk === open,
    ) =>
      h.li.key(key).children(
        h.button
          .attrs(buttonAttributes("row", "lf-fleet-talk"))
          .attr("aria-current", current ? "true" : undefined)
          .attr("data-lf-unread", talk?.unread ? "" : undefined)
          .attr("data-lf-resolved", talk && !talk.open ? "" : undefined)
          .on("click", Message.Picked({ shown: key }))
          .children(
            h.span.class("lf-row-lead").children(
              h.span
                .class("lf-unread-dot")
                .attr("data-lf-turn", talk?.turn === "user" ? "user" : undefined)
                .children(
                  talk?.unread ? h.span.class("lf-quiet").children("New ") : null,
                ),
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
              .children(
                // Hidden, since a mark for Main's thread beside its row would only repeat
                // the row.
                h.span.attr("hidden", "").attrs(
                  datumMarks(MAIN_DATUM, null, {
                    label: "Main",
                    identity: MAIN_DATUM,
                  }),
                ),
                h.ul.class("lf-rows").children(
                  row(MAIN, "Main", main, open ? open === main : shown === MAIN),
                  rows.map((talk) => row(talk.key, talk.name, talk)),
                  model.resolved
                    ? settled.map((talk) => row(talk.key, talk.name, talk))
                    : null,
                ),
                h.div.class("lf-fleet-talks-foot").children(
                  h.button
                    .key("new")
                    .attrs(buttonAttributes("row", "lf-fleet-talk"))
                    .attr("aria-current", shown === NEW ? "true" : undefined)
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

/** The thread `shown` names, or none where the view shows the box that starts one. */
function shownTalk(
  { main, talks }: { readonly main: Talk | undefined; readonly talks: readonly Talk[] },
  shown: string,
) {
  return shown === MAIN ? main : talks.find(({ key }) => key === shown);
}
