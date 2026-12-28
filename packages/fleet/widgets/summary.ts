/* The Summary view of `<lf-fleet>`: what each session is on, and a place to ask about it.
 *
 * Fleet shows it in the stage in place of a page. Each session that needs the user or is
 * at work has an entry (`model.ts`, `summaryEntries`), drawn from the listing the sidebar
 * draws from, so the two agree and neither goes stale. An entry is a row of data, so the
 * user can comment on it.
 *
 * Beside the entries stand the Fleet page's own threads, as questions. While it shows,
 * the view is the page's reader (`PrimaryReader`), so each way Leaf has to reach a thread
 * lands in this list: a link, `t`, a comment just sent on an entry. Leaf draws every
 * message and the reply box, and the list chooses which of a thread's messages show. At
 * rest that is the question and the last thing the agent said to it, cut to a height
 * that stands from the moment it is asked, so an answer moves nothing as it arrives,
 * with More under it where the thread holds more than that. An answer that is cut is a
 * preview, inert until a press on it or on More opens it. The question that is open
 * shows them all, whole, and its reply box. A thread the agent opened stands under its
 * title, with what the agent said beside it, since the question is the agent's, as where
 * it asks the user about a request they made in the sidebar. Showing a page ends the
 * view, and Leaf's own panel has the threads again.
 *
 * Leaf holds an answer back where its growth could move what the user is reading. At
 * rest nothing here grows, so the list shows each at once (`release`). It leaves the
 * hold standing only while the user writes in the open question's reply box, which an
 * answer would push down, and shows what was held as they leave it. */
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
  PrimaryReader,
  readThreads,
  ThreadAction,
  ThreadPart,
} from "/runtime/threads.js";
import { pressAttributes } from "/runtime/lib/controls.js";
import { listenEvents } from "/runtime/lib/effect-helpers.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { inlineText, quotedInline } from "/runtime/lib/inline.js";
import { counted } from "/runtime/lib/words.js";
import { draft, focusDestination, WidgetField } from "/runtime/widget-api.js";
import { standingMark, waitingMarks } from "./marks.js";
import type { SummaryEntry } from "./model.js";

const Entry = Schema.Struct({
  key: Schema.String,
  pageKey: Schema.String,
  title: Schema.String,
  mark: Schema.Literals([
    "detached",
    "terminal",
    "stalled",
    "running",
    "waiting_me",
    "idle",
  ]),
  unread: Schema.Number,
  counters: Schema.Array(
    Schema.Struct({
      kind: Schema.Literals(["terminal", "questions"]),
      text: Schema.String,
      title: Schema.String,
    }),
  ),
  says: Schema.NullOr(Schema.String),
});
const Question = Schema.Struct({
  key: Schema.String,
  resolved: Schema.Boolean,
  title: Schema.NullOr(Schema.String),
  asked: Schema.NullOr(Schema.String),
  replies: Schema.Array(Schema.String),
  answer: Schema.NullOr(Schema.String),
});
type Question = typeof Question.Type;

const Message = UiSchema.TaggedEnum({
  OpenedSession: { pageKey: Schema.String },
  Wrote: { text: Schema.String },
  Asked: {},
  Refused: { text: Schema.String },
  WantedBox: {},
  WantedReply: {},
  RepliedTo: { key: Schema.String },
  LeftReply: {},
  Arrived: {},
  Released: {},
  Fitted: { key: Schema.String, cut: Schema.Boolean },
  Showed: { token: Schema.Number, questions: Schema.Array(Question) },
  Reached: { token: Schema.Number, key: Schema.String, whole: Schema.Boolean },
  Opened: { key: Schema.String },
  Settled: { key: Schema.String, resolved: Schema.Boolean },
  Unfolded: {},
});
type Message = typeof Message.Type;
const Events = UiSchema.TaggedEnum({ Opened: { pageKey: Schema.String } });

/** The page's threads as they stand, news the reader holds back included: the entry each
 *  is about, its session's name as the comment was made and the words quoted there, and
 *  the versions of its messages. */
const Standing = UiAtom.share(
  Atom.make((get) =>
    Object.fromEntries(
      readThreads(get).threads.map(({ key, anchor, turns }) => [
        key,
        {
          entry: anchor?.datum ?? null,
          name: anchor?.shown?.label ?? null,
          quote: anchor?.quote ?? null,
          messages: turns.map((turn) => [turn.key, turn.content_version] as const),
        },
      ]),
    ),
  ),
  { name: "FleetSummary.standing" },
);

const box = (widget: string) => draft(widget, "question");
const KeepWords = Command.make(
  "FleetSummary.keepWords",
  { args: { widget: Schema.String, text: Schema.String } },
  ({ widget, text }) =>
    Effect.sync(() => {
      box(widget).save(text);
      return Component.noop;
    }),
);
const FocusBox = Command.make("FleetSummary.focusBox", {}, () =>
  Effect.sync(() => {
    const field = document.querySelector(".lf-fleet-ask leaf-text");
    if (field) focusDestination(field, "press");
    return Component.noop;
  }),
);
// The question the user stands on.
const ReplyHere = Command.make("FleetSummary.replyHere", {}, () =>
  Effect.sync(() => {
    const key = document.activeElement
      ?.closest("[data-lf-question]")
      ?.getAttribute("data-lf-question");
    return key ? Message.RepliedTo({ key }) : Component.noop;
  }),
);
/** Whether the words in a box are taller than the box that holds them. */
const Cut = Mount.makeStream("FleetSummary.cut", {}, (words: HTMLElement) =>
  listenEvents<boolean>((send, signal) => {
    const watch = sizeObserver(() =>
      send(words.offsetHeight > (words.parentElement?.clientHeight ?? 0)),
    );
    watch.observe(words);
    signal.addEventListener("abort", () => watch.disconnect());
  }),
);
const ReleaseUnlessReplying = Command.make("FleetSummary.release", {}, () =>
  Effect.sync(() =>
    document.activeElement?.closest(".lf-fleet-reply leaf-text")
      ? Component.noop
      : Message.Released(),
  ),
);

export const Summary = Html.component({
  name: "FleetSummary",
  props: Schema.Struct({
    widget: Schema.String,
    entries: Schema.Array(Entry),
  }),
  model: Schema.Struct({
    questions: Schema.Array(Question),
    open: Schema.NullOr(Schema.String),
    cut: Schema.Record(Schema.String, Schema.Boolean),
    earlier: Schema.Boolean,
    ready: Schema.Number,
    release: Schema.Number,
  }),
  message: Message,
  events: Events,
  reads: {
    standing: { provider: Standing, onChange: () => Message.Arrived() },
  },
}).make({
  init: () => ({
    questions: [],
    open: null,
    cut: {},
    earlier: false,
    ready: 0,
    release: 0,
  }),
  update: {
    OpenedSession: ($, { pageKey }) => $.emit(Events.Opened({ pageKey })),
    Wrote: ($, { text }) => $.run(KeepWords.make({ widget: $.props.widget, text })),
    Asked: ($) => {
      const { widget } = $.props;
      const text = box(widget).read()?.text.trim();
      if (!text) return $.model;
      box(widget).clear();
      return $.run(
        ThreadAction.make({ action: { kind: "start", text } }).pipe(
          Command.map((outcome) =>
            outcome === "admitted" ? Component.noop : Message.Refused({ text }),
          ),
        ),
      );
    },
    // A question that wasn't sent goes back ahead of what has been typed since.
    Refused: ($, { text }) => {
      const { widget } = $.props;
      const since = box(widget).read()?.text;
      return $.run(
        KeepWords.make({ widget, text: since ? `${text}\n\n${since}` : text }),
      );
    },
    WantedBox: ($) => $.run(FocusBox.make({})),
    WantedReply: ($) => $.run(ReplyHere.make({})),
    RepliedTo: ($, { key }) =>
      $.run(OpenThread.make({ thread: key, part: "reply" }).pipe(Command.asNoop)),
    Arrived: ($) => $.run(ReleaseUnlessReplying.make({})),
    LeftReply: ($) => $.evolve({ release: $.model.release + 1 }),
    Released: ($) => $.evolve({ release: $.model.release + 1 }),
    Fitted: ($, { key, cut }) =>
      $.evolve({ cut: () => ({ ...$.model.cut, [key]: cut }) }),
    Showed: ($, { token, questions }) =>
      $.evolve({ questions: () => questions, ready: Math.max($.model.ready, token) }),
    Reached: ($, { token, key, whole }) =>
      $.evolve({
        // A thread the agent opened begins with what it said, which may be a preview.
        open:
          whole ||
          $.model.questions.some((one) => one.key === key && one.asked === null)
            ? key
            : $.model.open,
        earlier:
          $.model.earlier ||
          $.model.questions.some((one) => one.key === key && one.resolved),
        ready: Math.max($.model.ready, token),
      }),
    Opened: ($, { key }) =>
      $.evolve({
        open: $.model.open === key ? null : key,
        release: $.model.release + 1,
      }),
    Settled: ($, { key, resolved }) =>
      $.run(
        ThreadAction.make({
          action: { kind: "resolve", thread: key, resolved },
        }).pipe(Command.asNoop),
      ),
    Unfolded: ($) => $.evolve({ earlier: !$.model.earlier }),
  },
  view: (h, model) => {
    const { widget, entries } = h.props;
    const word = (name: string, message: Message) =>
      h.button.attrs(pressAttributes("word", name)).on("click", message);

    const session = (entry: SummaryEntry) => {
      const { key, pageKey, title, mark, unread, counters, says } = entry;
      return h.article
        .key(key)
        .class("lf-fleet-entry")
        .attrs(datumMarks(key, null, { label: title, identity: key }))
        .attr("tabindex", "-1")
        .children(
          h.div
            .class("lf-fleet-entry-head")
            .children(
              standingMark(h, mark),
              h.h2.children(
                h.button
                  .attrs(pressAttributes("inline", "lf-fleet-entry-open"))
                  .attr("data-lf-hint", "")
                  .on("click", Message.OpenedSession({ pageKey }))
                  .children(title),
              ),
              waitingMarks(h, unread, counters),
            ),
          says ? h.p.children(says) : null,
        );
    };

    const question = (one: Question) => {
      const open = one.key === model.open;
      const at = h.reads.standing[one.key];
      // A session that has gone quiet or ended has no entry, and keeps its name here.
      const about = entries.find(({ key }) => key === at?.entry);
      const name = about?.title ?? at?.name;
      const part = (kind: "message" | "reply", name: string, message?: string) =>
        ThreadPart(h, {
          key: message ?? kind,
          props: { kind, thread: one.key, class: name, ...(message && { message }) },
        });
      const shown = open
        ? one.replies
        : one.replies.filter((key) => key === one.answer);
      // An answer the box cuts is a preview, which a press opens, so that no control in
      // it takes the user's focus out of sight.
      const preview = !open && Boolean(model.cut[one.key]);
      const more = one.replies.length > shown.length || preview;
      return h.li
        .key(one.key)
        .class("lf-fleet-question")
        .attr("data-lf-question", one.key)
        .attr("data-lf-open", open ? "" : undefined)
        .children(
          name
            ? h.a
                .key("about")
                .class("lf-fleet-about")
                .attr("href", about ? `#${widget}:${about.key}` : undefined)
                .children(at?.quote ? `${name}: ${quotedInline(at.quote, 40)}` : name)
            : null,
          one.asked
            ? part("message", "lf-fleet-asked", one.asked)
            : h.h3.key("title").class("lf-fleet-asked-title").children(one.title),
          h.div
            .key("answer")
            .class("lf-fleet-answer")
            .children(
              h.div
                .key("words")
                .class("lf-fleet-words")
                .on("click", () =>
                  preview ? Message.Opened({ key: one.key }) : undefined,
                )
                .children(
                  h.div
                    .attr("inert", preview ? "" : undefined)
                    .onMount(
                      Cut().pipe(
                        Mount.map((cut) => Message.Fitted({ key: one.key, cut })),
                      ),
                    )
                    .children(
                      shown.map((key) => part("message", "lf-fleet-said", key)),
                      open
                        ? h.div
                            .key("reply")
                            .on("focusout", Message.LeftReply())
                            .children(part("reply", "lf-fleet-reply"))
                        : null,
                    ),
                ),
              !open && more
                ? word("lf-fleet-word", Message.Opened({ key: one.key }))
                    .key("more")
                    .attr("aria-expanded", "false")
                    .children("More")
                : null,
            ),
          h.div
            .key("foot")
            .class("lf-fleet-question-foot")
            .children(
              word(
                "lf-fleet-word",
                Message.Settled({ key: one.key, resolved: !one.resolved }),
              )
                .key("settle")
                .children(one.resolved ? "Reopen" : "Resolve"),
              open
                ? word("lf-fleet-word", Message.Opened({ key: one.key }))
                    .key("close")
                    .children("Close")
                : word("lf-fleet-word", Message.RepliedTo({ key: one.key }))
                    .key("open")
                    .children("Reply"),
            ),
        );
    };

    const listed = model.questions.toReversed();
    const standing = listed.filter((one) => !one.resolved);
    const earlier = listed.filter((one) => one.resolved);
    const reader = PrimaryReader({ ready: model.ready, release: model.release }).pipe(
      Mount.map((event) =>
        event._tag === "Open"
          ? Message.Reached({
              token: event.token,
              key: event.thread,
              whole: event.part !== "thread",
            })
          : Message.Showed({
              token: event.token,
              questions: event.threads.map(({ key, title, resolved, turns }) => {
                // What the agent said of its progress stays only while it is the last
                // thing it said.
                const said = turns.filter(
                  (turn, at) => !turn.ephemeral || !turns[at + 1],
                );
                const heads = turns[0]?.author === "agent" && title !== null;
                const replies = heads ? said : said.slice(1);
                return {
                  key,
                  resolved: resolved !== null,
                  title: heads ? inlineText(title) : null,
                  asked: heads ? null : (turns[0]?.key ?? null),
                  replies: replies.map((turn) => turn.key),
                  answer:
                    replies.findLast((turn) => turn.author === "agent")?.key ?? null,
                };
              }),
            }),
      ),
    );

    return withKeys(
      h,
      {
        title: "In Fleet's summary",
        rows: [
          {
            id: "fleet.summary.ask",
            title: "Ask a question",
            keys: ["a"],
            message: Message.WantedBox(),
          },
        ],
      },
      (keys) =>
        keys
          .scope(h.section)
          .class("lf-fleet-summary")
          .attr("aria-label", "Summary")
          .attr("tabindex", "-1")
          .pipe(asReadingRegion({ name: "fleet-summary" }))
          .children(
            h.div
              .class("lf-fleet-board")
              .onMount(reader)
              .children(
                h.div
                  .key("entries")
                  .class("lf-fleet-entries")
                  .children(
                    entries.length
                      ? entries.map(session)
                      : h.p
                          .class("lf-fleet-entries-empty")
                          .children("No session needs you or is working."),
                  ),
                h.div
                  .key("ask")
                  .class("lf-fleet-ask")
                  .children(
                    h.div
                      .class("lf-fleet-ask-frame")
                      .attr("data-lf-focus-face", "")
                      .children(
                        WidgetField(h, {
                          key: "ask",
                          props: {
                            widget,
                            verb: "question",
                            name: "question",
                            label: "Question",
                            hint: "Ask about any of this…",
                            sends: "ask",
                          },
                          onEmit: {
                            Edited: ({ value }) => Message.Wrote({ text: value }),
                            RequestedSend: () => Message.Asked(),
                          },
                        }),
                      ),
                  ),
                withKeys(
                  h,
                  {
                    title: "On a question",
                    rows: [
                      {
                        id: "fleet.summary.reply",
                        title: "Reply to the question",
                        keys: ["c"],
                        message: Message.WantedReply(),
                      },
                    ],
                  },
                  (asked) =>
                    asked
                      .scope(h.div)
                      .key("questions")
                      .class("lf-fleet-questions")
                      .children(
                        h.ol
                          .key("standing")
                          .class("lf-fleet-asked-list")
                          .children(standing.map(question)),
                        earlier.length
                          ? h.div.key("earlier").children(
                              word("lf-fleet-word", Message.Unfolded())
                                .attr("aria-expanded", model.earlier ? "true" : "false")
                                .children(counted(earlier.length, "resolved question")),
                              model.earlier
                                ? h.ol
                                    .class("lf-fleet-asked-list")
                                    .children(earlier.map(question))
                                : null,
                            )
                          : null,
                      ),
                ),
              ),
          ),
    );
  },
});
