/* lf-quick-questions: the page's threads as a list of questions, each beside its answer.
 *
 * It is the page's reader (`PrimaryReader`), so each way Leaf has to reach a thread
 * lands in this list: a link, `t`, a comment just sent on a passage. Leaf draws every
 * message and the reply box, and the list chooses which of a thread's messages show. At
 * rest that is the question and the last thing the agent said to it, cut to a height
 * that stands from the moment it is asked, so an answer moves nothing as it arrives,
 * with More under it where the thread holds more than that. The question that is open
 * shows them all, whole, and its reply box. A thread the agent opened stands under its
 * title, with what the agent said beside it, since the question is the agent's.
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
import {
  defineWidget,
  drawRoot,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";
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
import { drawInline, inlineText, quotedInline } from "/runtime/lib/inline.js";
import { counted } from "/runtime/lib/words.js";
import { draft, focusDestination, nameOf, WidgetField } from "/runtime/widget-api.js";

const Question = Schema.Struct({
  key: Schema.String,
  resolved: Schema.Boolean,
  title: Schema.NullOr(Schema.String),
  asked: Schema.NullOr(Schema.String),
  replies: Schema.Array(Schema.String),
  answer: Schema.NullOr(Schema.String),
});

const Message = UiSchema.TaggedEnum({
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

/** A thread's messages, with what the agent said of its progress only while that is the
 *  last thing it said. */
const said = (turns) => turns.filter((turn, at) => !turn.ephemeral || !turns[at + 1]);
/** The element a thread stands on, named by the words quoted there or else as Leaf names
 *  it. */
const placeOf = (get, anchor) =>
  anchor?.element
    ? {
        id: anchor.element,
        name: anchor.quote
          ? quotedInline(anchor.quote, 40)
          : nameOf(get, anchor.element),
      }
    : null;
/** The page's threads as they stand, news the reader holds back included: each one's
 *  place on the page, in Leaf's words, and the versions of its messages. */
const Standing = UiAtom.share(
  Atom.make((get) =>
    Object.fromEntries(
      readThreads(get).threads.map((thread) => [
        thread.key,
        {
          place: placeOf(get, thread.anchor),
          messages: thread.turns.map((turn) => [turn.key, turn.content_version]),
        },
      ]),
    ),
  ),
  { name: "QuickQuestions.standing" },
);

const box = (id) => draft(id, "question");
const KeepWords = Command.make(
  "QuickQuestions.keepWords",
  { args: { id: Schema.String, text: Schema.String } },
  ({ id, text }) =>
    Effect.sync(() => {
      box(id).save(text);
      return Component.noop;
    }),
);
const FocusBox = Command.make(
  "QuickQuestions.focusBox",
  { args: { id: Schema.String } },
  ({ id }) =>
    Effect.sync(() => {
      const field = document.getElementById(id)?.querySelector("leaf-text");
      if (field) focusDestination(field, "press");
      return Component.noop;
    }),
);

// The question the user stands on, or the box to ask in from anywhere else in the list.
const WhereToWrite = Command.make("QuickQuestions.whereToWrite", {}, () =>
  Effect.sync(() => {
    const entry = document.activeElement?.closest("[data-question]");
    return entry
      ? Message.RepliedTo({ key: entry.dataset.question })
      : Message.WantedBox();
  }),
);
/** Whether the words in a box are taller than the box that holds them. */
const Cut = Mount.makeStream("QuickQuestions.cut", {}, (words) =>
  listenEvents((send, signal) => {
    const watch = sizeObserver(() =>
      send(words.offsetHeight > words.parentElement.clientHeight),
    );
    watch.observe(words);
    signal.addEventListener("abort", () => watch.disconnect());
  }),
);

const ReleaseUnlessReplying = Command.make("QuickQuestions.release", {}, () =>
  Effect.sync(() =>
    document.activeElement?.closest("lf-quick-questions .reply leaf-text")
      ? Component.noop
      : Message.Released(),
  ),
);

const QuickQuestions = Html.component({
  name: "QuickQuestions",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({
    questions: Schema.Array(Question),
    open: Schema.NullOr(Schema.String),
    cut: Schema.Record(Schema.String, Schema.Boolean),
    earlier: Schema.Boolean,
    ready: Schema.Number,
    release: Schema.Number,
  }),
  message: Message,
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
    Wrote: ($, { text }) => $.run(KeepWords.make({ id: $.props.id, text })),
    Asked: ($) => {
      const { id } = $.props;
      const text = box(id).read()?.text.trim();
      if (!text) return $;
      box(id).clear();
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
      const { id } = $.props;
      const since = box(id).read()?.text;
      return $.run(KeepWords.make({ id, text: since ? `${text}\n\n${since}` : text }));
    },
    WantedBox: ($) => $.run(FocusBox.make({ id: $.props.id })),
    WantedReply: ($) => $.run(WhereToWrite.make({})),
    RepliedTo: ($, { key }) =>
      $.run(OpenThread.make({ thread: key, part: "reply" }).pipe(Command.asNoop)),
    Arrived: ($) => $.run(ReleaseUnlessReplying.make({})),
    LeftReply: ($) => $.evolve({ release: $.model.release + 1 }),
    Released: ($) => $.evolve({ release: $.model.release + 1 }),
    Fitted: ($, { key, cut }) => $.evolve({ cut: { ...$.model.cut, [key]: cut } }),
    Showed: ($, { token, questions }) =>
      $.evolve({ questions, ready: Math.max($.model.ready, token) }),
    Reached: ($, { token, key, whole }) =>
      $.evolve({
        open: whole ? key : $.model.open,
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
    const { id } = h.props;
    const word = (name, message) =>
      h.button.attrs(pressAttributes("word", name)).on("click", message);
    const entry = (one) => {
      const open = one.key === model.open;
      const place = h.reads.standing[one.key]?.place;
      const part = (kind, name, message) =>
        ThreadPart(h, {
          key: message ?? kind,
          props: {
            kind,
            thread: one.key,
            class: name,
            ...(message && { message }),
          },
        });
      const shown = open
        ? one.replies
        : one.replies.filter((key) => key === one.answer);
      const more = one.replies.length > shown.length || model.cut[one.key];
      return h.li
        .key(one.key)
        .attr("class", open ? "entry open" : "entry")
        .attr("data-question", one.key)
        .children(
          place
            ? h.a
                .key("place")
                .class("place")
                .attr("href", `#${place.id}`)
                .children(drawInline(h, place.name))
            : null,
          one.asked
            ? part("message", "asked", one.asked)
            : h.h3.key("title").class("title").children(one.title),
          h.div
            .key("answer")
            .class("answer")
            .children(
              h.div
                .key("words")
                .class("words")
                .children(
                  h.div
                    .onMount(
                      Cut().pipe(
                        Mount.map((cut) => Message.Fitted({ key: one.key, cut })),
                      ),
                    )
                    .children(
                      shown.map((key) => part("message", "said", key)),
                      open
                        ? h.div
                            .key("reply")
                            .on("focusout", Message.LeftReply())
                            .children(part("reply", "reply"))
                        : null,
                    ),
                ),
              !open && more
                ? word("more", Message.Opened({ key: one.key }))
                    .key("more")
                    .attr("aria-expanded", "false")
                    .children("More")
                : null,
            ),
          h.div
            .key("foot")
            .class("foot")
            .children(
              word(
                "settle",
                Message.Settled({ key: one.key, resolved: !one.resolved }),
              ).children(one.resolved ? "Reopen" : "Resolve"),
              open
                ? word("close", Message.Opened({ key: one.key })).children("Close")
                : word("open", Message.RepliedTo({ key: one.key })).children("Reply"),
            ),
        );
    };
    const [earlier, standing] = [true, false].map((resolved) =>
      model.questions.filter((one) => one.resolved === resolved).toReversed(),
    );
    const reader = PrimaryReader({
      ready: model.ready,
      release: model.release,
    }).pipe(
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
                const heads = turns[0].author === "agent" && title;
                const replies = said(turns).slice(heads ? 0 : 1);
                return {
                  key,
                  resolved: resolved !== null,
                  title: heads ? inlineText(title) : null,
                  asked: heads ? null : turns[0].key,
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
        title: "Quick questions",
        at: "host",
        rows: [
          {
            id: "quick-questions.ask",
            title: "Ask a question",
            keys: ["a"],
            message: Message.WantedBox(),
          },
          {
            id: "quick-questions.reply",
            title: "Reply to the question",
            keys: ["c"],
            message: Message.WantedReply(),
          },
        ],
      },
      (keys) =>
        drawRoot(h, (root) =>
          root.onMount(reader).children(
            h.div
              .key("ask")
              .class("ask")
              .children(
                h.div
                  .class("frame")
                  .attr("data-lf-focus-face", "")
                  .children(
                    WidgetField(h, {
                      key: "ask",
                      props: {
                        widget: id,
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
            h.ol.key("standing").class("entries").children(standing.map(entry)),
            earlier.length
              ? h.div
                  .key("earlier")
                  .class("earlier")
                  .children(
                    word("fold", Message.Unfolded())
                      .attr("aria-expanded", String(model.earlier))
                      .children(counted(earlier.length, "resolved question")),
                    model.earlier
                      ? h.ol.class("entries").children(earlier.map(entry))
                      : null,
                  )
              : null,
          ),
        ),
    );
  },
});

export default defineWidget("lf-quick-questions", QuickQuestions);
