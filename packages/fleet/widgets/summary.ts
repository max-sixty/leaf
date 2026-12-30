/* The Summary view of `<lf-fleet>`: what waits on the user under each of their goals, and
 * a chat with Fleet's agent beside it.
 *
 * Fleet shows it in the stage in place of a page. The agent that holds Fleet writes the
 * goals and what stands in each, with the order of the sessions (`scripts/order.ts`), and
 * the questions come from the listing the sidebar draws from (`model.ts`, `summaryGoals`),
 * so the two agree. A goal and a question are each a row of data, so the user can comment
 * on one.
 *
 * Under a question stand the choices its page offers, and a press on one answers it there
 * (`AnswerQuestion`). Its name opens its page, as does the word under a question with no
 * offer, which is answered there. The answered question holds its place with the pick
 * marked, as every row here holds while the user is among Fleet's rows (`inEntries`,
 * lf-fleet.ts), so a press moves nothing and a second one on the pick takes the answer
 * back, as on a list on a page.
 *
 * The chat is the Fleet page's own threads, every message in the order it was said, as
 * the maintainer picked over a list of threads (29 Dec 2026). A message that goes on with a
 * thread further up names it, and one written on a goal or a question names it. What the user
 * writes starts a thread, or, once they press Reply, answers that one: the box at the foot
 * is one or the other, so writing moves nothing they read. While the view shows it is the
 * page's reader (`PrimaryThreadView`), so each way Leaf has to reach a thread lands here: a
 * link, `t`, a comment just sent on a goal. Showing a page ends the view and closes the
 * thread open in it, which Back opens here again. Until then Leaf's own panel is the
 * reader.
 *
 * Goals and the chat stand side by side, and a switch gives either the whole width. A
 * narrow summary has room for one, so the switch there has no Both. A container query can't
 * say which choice stands, so script reads the summary's width (`Room`). */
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
  Announce,
  AnswerQuestion,
  asReadingRegion,
  datumMarks,
  withKeys,
} from "/runtime/effect-widget.js";
import {
  OpenThread,
  PrimaryThreadView,
  readThreads,
  ThreadAction,
  ThreadPart,
} from "/runtime/threads.js";
import { buttonAttributes, radioGroup } from "/runtime/lib/controls.js";
import { listenEvents, nextDraw } from "/runtime/lib/effect-helpers.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { inlineText, quotedInline } from "/runtime/lib/inline.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import { counted } from "/runtime/lib/words.js";
import {
  draft,
  focusDestination,
  nameOf,
  scrollIntoView,
  WidgetField,
} from "/runtime/widget-api.js";
import { GlideRows } from "./glide.js";
import { stillGiven, type SummaryGoal, type SummaryQuestion } from "./model.js";

export const SummaryShows = Schema.Literals(["goals", "both", "chat"]);
type SummaryShows = typeof SummaryShows.Type;

export const SummaryGoals = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    title: Schema.String,
    says: Schema.NullOr(Schema.String),
    questions: Schema.Array(
      Schema.Struct({
        key: Schema.String,
        pageKey: Schema.String,
        item: Schema.NullOr(Schema.String),
        session: Schema.String,
        label: Schema.String,
        target: Schema.NullOr(Schema.String),
        thread: Schema.NullOr(Schema.String),
        offer: Schema.NullOr(
          Schema.Struct({
            choices: Schema.Array(
              Schema.Struct({
                id: Schema.String,
                name: Schema.String,
                recommended: Schema.Boolean,
              }),
            ),
            reading: Schema.String,
          }),
        ),
        left: Schema.Boolean,
      }),
    ),
  }),
);

/** One message of the chat, and whether it is its thread's first. */
const Said = Schema.Struct({
  key: Schema.String,
  thread: Schema.String,
  by: Schema.String,
  ts: Schema.String,
  first: Schema.Boolean,
});
type Said = typeof Said.Type;

// The messages the chat opens on, the newest, with a press for those before them.
const SHOWN = 40;

const Message = UiSchema.TaggedEnum({
  OpenedQuestion: {
    pageKey: Schema.String,
    target: Schema.NullOr(Schema.String),
    thread: Schema.NullOr(Schema.String),
  },
  Answered: { key: Schema.String, choice: Schema.String },
  NotAnswered: { key: Schema.String, why: Schema.String },
  Listed: {},
  PickedShows: { shows: SummaryShows },
  Narrowed: { narrow: Schema.Boolean },
  Wrote: { text: Schema.String },
  Asked: { text: Schema.String, attempt: Schema.optional(Schema.String) },
  WantedBox: {},
  WantedReply: {},
  RepliedTo: { key: Schema.String },
  Arrived: {},
  Showed: { token: Schema.Number, chat: Schema.Array(Said) },
  Reached: { token: Schema.Number, key: Schema.String, reply: Schema.Boolean },
  Unfolded: {},
  Stood: { at: Schema.Number },
});
type Message = typeof Message.Type;
const Events = UiSchema.TaggedEnum({
  Opened: {
    pageKey: Schema.String,
    target: Schema.NullOr(Schema.String),
    thread: Schema.NullOr(Schema.String),
  },
  Shows: { shows: SummaryShows },
  Stood: { at: Schema.Number },
  Outdated: {},
});

/** The page's threads as they stand, news the reader holds back included: each one's name,
 *  the goal or question it is about, by its label as the comment was made and the words
 *  quoted there, and the versions of its messages. */
const WorkStatus = UiAtom.share(
  Atom.make((get) =>
    Object.fromEntries(
      readThreads(get).threads.map((thread) => [
        thread.key,
        {
          name: inlineText(nameOf(get, thread)),
          about: thread.anchor?.datum ?? null,
          label: thread.anchor?.shown?.label ?? null,
          quote: thread.anchor?.quote ?? null,
          messages: thread.turns.map(
            (turn) => [turn.key, turn.content_version] as const,
          ),
        },
      ]),
    ),
  ),
  { name: "FleetSummary.threadStatus" },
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
  Effect.gen(function* () {
    yield* nextDraw;
    const field = document.querySelector(".lf-fleet-foot leaf-text");
    if (field) focusDestination(field, "press");
    return Component.noop;
  }),
);
const ShowNewest = Command.make("FleetSummary.showNewest", {}, () =>
  Effect.gen(function* () {
    yield* nextDraw;
    const newest = document.querySelector(".lf-fleet-said:last-child");
    if (newest) scrollIntoView(newest, { block: "nearest" });
    return Component.noop;
  }),
);
// Where the user left the goals, which they come back to once a page has had the
// summary's place.
const KeepsPlace = Mount.makeStream(
  "FleetSummary.keepsPlace",
  { args: { at: Schema.Number } },
  (goals: HTMLElement, { at }) =>
    listenEvents<Message>((send, signal) => {
      const pane = goals.parentElement!;
      if (at) pane.scrollTo({ top: at, behavior: "instant" });
      pane.addEventListener(
        "scrollend",
        () => send(Message.Stood({ at: pane.scrollTop })),
        { signal },
      );
    }),
);
// Whether the summary has room for the goals beside the chat, by the width of its head.
const Room = Mount.makeStream("FleetSummary.room", {}, (head: HTMLElement) =>
  listenEvents<Message>((send) => {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const size = sizeObserver(() =>
      send(Message.Narrowed({ narrow: head.offsetWidth < 50 * rem })),
    );
    size.observe(head);
    return () => size.disconnect();
  }),
);
// The message the user stands on, or else the newest.
const ReplyHere = Command.make(
  "FleetSummary.replyHere",
  { args: { newest: Schema.NullOr(Schema.String) } },
  ({ newest }) =>
    Effect.sync(() => {
      const here = document.activeElement?.closest("[data-lf-said]");
      const key = here?.getAttribute("data-lf-said") ?? newest;
      return key ? Message.RepliedTo({ key }) : Component.noop;
    }),
);

const questionsOf = (goals: readonly SummaryGoal[] | null) =>
  (goals ?? []).flatMap(({ questions }) => questions);

const SHOWS: readonly { readonly id: SummaryShows; readonly label: string }[] = [
  { id: "goals", label: "Goals" },
  { id: "both", label: "Both" },
  { id: "chat", label: "Chat" },
];
/** What the summary draws of what the user picked: a narrow one has room for one side. */
const drawnOf = (picked: SummaryShows, narrow: boolean): SummaryShows =>
  narrow && picked === "both" ? "goals" : picked;

export const Summary = Html.component({
  name: "FleetSummary",
  props: Schema.Struct({
    widget: Schema.String,
    // The page source the goals come from.
    source: Schema.NullOr(Schema.String),
    // Null until the page has the listing, so goals and their questions arrive at once.
    goals: Schema.NullOr(SummaryGoals),
    shows: SummaryShows,
    // How far the goals are scrolled.
    at: Schema.Number,
    // Counts each time the rows held under the reader settle (`GlideRows`).
    glide: Schema.Number,
  }),
  model: Schema.Struct({
    given: Schema.Record(
      Schema.String,
      Schema.Struct({ choice: Schema.NullOr(Schema.String), heard: Schema.Boolean }),
    ),
    chat: Schema.Array(Said),
    narrow: Schema.Boolean,
    replying: Schema.NullOr(Schema.String),
    earlier: Schema.Boolean,
    ready: Schema.Number,
    release: Schema.Number,
  }),
  message: Message,
  events: Events,
  reads: {
    standing: { provider: WorkStatus, onChange: () => Message.Arrived() },
  },
}).make({
  onPropsChange: (props, previous) =>
    props.goals === previous.goals ? undefined : Message.Listed(),
  init: () => ({
    given: {},
    chat: [],
    narrow: false,
    replying: null,
    earlier: false,
    ready: 0,
    release: 0,
  }),
  update: {
    OpenedQuestion: ($, question) => $.emit(Events.Opened(question)),
    Answered: ($, { key, choice }) => {
      const asked = questionsOf($.props.goals).find((one) => one.key === key);
      if (!asked?.item || !asked.offer) return $.model;
      const taken = $.model.given[key]?.choice === choice ? null : choice;
      return $.evolve({
        given: (given) => ({ ...given, [key]: { choice: taken, heard: false } }),
      }).run(
        Command.match(
          AnswerQuestion.make({
            page: asked.pageKey,
            question: asked.item,
            choice: taken,
            reading: asked.offer.reading,
          }),
          {
            onSuccess: () => Component.noop,
            onFailure: ({ message }) => Message.NotAnswered({ key, why: message }),
          },
        ),
      );
    },
    // The rows held under the user may read as they no longer do, so they catch up.
    NotAnswered: ($, { key, why }) =>
      $.evolve({ given: ({ [key]: _, ...given }) => given })
        .run(Announce.make({ words: `Not answered: ${why}`, shown: true }))
        .emit(Events.Outdated()),
    Listed: ($) => {
      const { goals } = $.props;
      return goals ? $.evolve({ given: (given) => stillGiven(given, goals) }) : $.model;
    },
    PickedShows: ($, { shows }) => $.emit(Events.Shows({ shows })),
    Narrowed: ($, { narrow }) => $.evolve({ narrow }),
    Wrote: ($, { text }) => $.run(KeepWords.make({ widget: $.props.widget, text })),
    Asked: ($, { text, attempt }) =>
      $.run(
        ThreadAction.make({ action: { kind: "start", text, attempt } }).pipe(
          Command.asNoop,
        ),
      ),
    WantedBox: ($) => {
      const step = $.evolve({ replying: null }).run(FocusBox.make({}));
      return drawnOf($.props.shows, $.model.narrow) === "goals"
        ? step.emit(Events.Shows({ shows: "chat" }))
        : step;
    },
    WantedReply: ($) =>
      $.run(ReplyHere.make({ newest: $.model.chat.at(-1)?.thread ?? null })),
    RepliedTo: ($, { key }) =>
      $.run(OpenThread.make({ thread: key, part: "reply" }).pipe(Command.asNoop)),
    // A message joins at the foot, which moves nothing above it, so none is held back.
    Arrived: ($) => $.evolve({ release: $.model.release + 1 }),
    Showed: ($, { token, chat }) => {
      const had = $.model.chat;
      const newest = chat.at(-1);
      const step = $.evolve({
        chat: () => chat,
        ready: Math.max($.model.ready, token),
      });
      // What the user sends from further up the chat joins at its end, and shows there.
      return had.length &&
        newest?.by === "user" &&
        !had.some(({ key }) => key === newest.key)
        ? step.run(ShowNewest.make({}))
        : step;
    },
    Reached: ($, { token, key, reply }) => {
      const step = $.evolve({
        replying: reply ? key : $.model.replying,
        earlier:
          $.model.earlier ||
          $.model.chat.slice(0, -SHOWN).some(({ thread }) => thread === key),
        ready: Math.max($.model.ready, token),
      });
      return drawnOf($.props.shows, $.model.narrow) === "goals"
        ? step.emit(Events.Shows({ shows: "chat" }))
        : step;
    },
    Unfolded: ($) => $.evolve({ earlier: true }),
    Stood: ($, { at }) => $.emit(Events.Stood({ at })),
  },
  view: (h, model) => {
    const { widget, source } = h.props;
    const goals = h.props.goals ?? [];
    const { narrow } = model;
    const shows = drawnOf(h.props.shows, narrow);
    const word = (name: string, message: Message) =>
      h.button.attrs(buttonAttributes("word", name)).on("click", message);
    const asked = questionsOf(goals);
    // A press here stands over the list until the list has it.
    const has = ({ key, left }: SummaryQuestion) => {
      const given = model.given[key];
      return given ? given.choice === null : !left;
    };
    const waiting = (questions: readonly SummaryQuestion[]) =>
      questions.filter(has).length;
    const names = new Map<string, string>([
      ...goals.map(({ id, title }) => [id, title] as const),
      ...asked.map(({ key, label }) => [key, label] as const),
    ]);

    // A session's questions stand together, so its name stands once, by the first.
    const question = (
      one: SummaryQuestion,
      at: number,
      all: readonly SummaryQuestion[],
    ) => {
      const picked = model.given[one.key]?.choice ?? null;
      const gone = !has(one) && picked === null;
      const open = Message.OpenedQuestion({
        pageKey: one.pageKey,
        target: one.target,
        thread: one.thread,
      });
      return h.li
        .key(one.key)
        .class("lf-fleet-asks")
        .attrs(datumMarks(one.key, null, { label: one.label, identity: one.key }))
        .attr("data-lf-glide", one.key)
        .attr("tabindex", "-1")
        .children(
          h.button
            .attrs(buttonAttributes("inline", "lf-fleet-asks-open"))
            .attr("aria-description", gone ? "Off your list" : undefined)
            .attr("data-lf-hint", "")
            .on("click", open)
            .children(
              gone
                ? h.s.children(one.label)
                : picked === null
                  ? one.label
                  : h.span.class("lf-fleet-asks-answered").children(one.label),
            ),
          one.session === all[at - 1]?.session ? null : h.small.children(one.session),
          h.div
            .class("lf-fleet-choices")
            .attr("role", "group")
            .attr("aria-label", one.label)
            .children(
              one.offer
                ? one.offer.choices.map(({ id, name, recommended }) =>
                    h.button
                      .key(id)
                      .attrs(buttonAttributes("answer"))
                      .attr("aria-pressed", id === picked ? "true" : "false")
                      .attr("disabled", gone ? "" : undefined)
                      // The second click of a double one would take the answer back.
                      .on("click", ({ clickCount }) =>
                        clickCount > 1
                          ? undefined
                          : Message.Answered({ key: one.key, choice: id }),
                      )
                      .children(
                        id === picked ? symbolSvg(h, "check", "lf-picked") : null,
                        recommended
                          ? h.span.class("lf-recommended").children(name)
                          : name,
                      ),
                  )
                : h.button
                    .attrs(buttonAttributes("inline"))
                    .on("click", open)
                    .children("Open its page"),
            ),
        );
    };

    const goal = ({ id, title, says, questions }: SummaryGoal) => {
      const count = waiting(questions);
      return h.section
        .key(id)
        .class("lf-fleet-goal")
        .children(
          h.div
            .class("lf-fleet-goal-about")
            .attrs(
              datumMarks(id, source === null ? null : { source }, {
                label: title,
                identity: id,
              }),
            )
            .attr("data-lf-glide", id)
            .attr("tabindex", "-1")
            .children(
              h.h2.children(
                title,
                questions.length > 0
                  ? h.span
                      .class("lf-badge-count")
                      .attr("data-lf-turn", "user")
                      .attr("data-lf-none", count === 0 ? "" : undefined)
                      .attr("aria-label", counted(count, "question"))
                      .children(String(count))
                  : null,
              ),
              says ? h.p.children(says) : null,
            ),
          questions.length
            ? h.ul.children(questions.map(question))
            : h.p.class("lf-fleet-goal-clear").children("Nothing to decide."),
        );
    };

    const said = (one: Said, before: Said | undefined) => {
      const at = h.reads.standing[one.thread];
      // A question that has gone keeps the name it had as the comment was made.
      const about = at?.about ? (names.get(at.about) ?? at.label) : null;
      const quote = at?.quote ? `: ${quotedInline(at.quote, 40)}` : "";
      return h.li
        .key(one.key)
        .class("lf-fleet-said")
        .attr("data-lf-said", one.thread)
        .attr("data-lf-by", one.by)
        .children(
          one.first && about
            ? h.a
                .key("about")
                .class("lf-fleet-about")
                .attr(
                  "href",
                  shows === "both" && names.has(at!.about!)
                    ? `#${widget}:${at!.about}`
                    : undefined,
                )
                .children(`${about}${quote}`)
            : null,
          // Where other messages came between, one names the thread it goes on with.
          at && !one.first && before?.thread !== one.thread
            ? h.p
                .key("answers")
                .class("lf-fleet-answers")
                .children(quotedInline(at.name, 60))
            : null,
          ThreadPart(h, {
            key: "message",
            props: { kind: "message", thread: one.thread, message: one.key },
          }),
          one.by !== "user"
            ? word("lf-fleet-word", Message.RepliedTo({ key: one.thread }))
                .key("reply")
                .children("Reply")
            : null,
        );
    };

    const chat = model.earlier ? model.chat : model.chat.slice(-SHOWN);
    const replying = model.replying === null ? null : h.reads.standing[model.replying];
    const reader = PrimaryThreadView({
      ready: model.ready,
      release: model.release,
      keeps: true,
      hidden: shows === "goals",
    }).pipe(
      Mount.map((event) =>
        event._tag === "Open"
          ? Message.Reached({
              token: event.token,
              key: event.thread,
              reply: event.part === "reply",
            })
          : Message.Showed({
              token: event.token,
              chat: event.threads
                // An answer to a request made in the sidebar has nothing more to say
                // once it is settled, unless the user took it up.
                .filter(
                  ({ turns, resolved }) =>
                    resolved === null || turns.some(({ author }) => author === "user"),
                )
                .flatMap(({ key: thread, turns }): Said[] => {
                  // What the agent said of its progress stays only while it is the last
                  // thing it said.
                  const kept = turns.filter(
                    (turn, at) => !turn.ephemeral || !turns[at + 1],
                  );
                  return kept.map((turn, at) => ({
                    key: turn.key,
                    thread,
                    by: turn.author,
                    ts: turn.ts,
                    first: at === 0,
                  }));
                })
                .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts)),
            }),
      ),
    );

    return withKeys(
      h,
      {
        title: "In Fleet’s summary",
        rows: [
          {
            id: "fleet.summary.ask",
            title: "Write to Fleet’s agent",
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
          .attr("data-lf-shows", shows)
          .onMount(reader)
          .children(
            h.header
              .key("head")
              .class("lf-fleet-summary-head")
              .onMount(Room({}))
              .children(
                h.p.children(
                  h.props.goals === null
                    ? ""
                    : waiting(asked)
                      ? `${counted(waiting(asked), "thing")} to decide`
                      : "Nothing to decide",
                ),
                radioGroup(h, {
                  className: "lf-fleet-shows",
                  label: "Show",
                  items: narrow ? SHOWS.filter(({ id }) => id !== "both") : SHOWS,
                  optionClass: "lf-fleet-group-btn",
                  value: ({ id }) => id,
                  checked: ({ id }) => id === shows,
                  onPick: ({ id }) => Message.PickedShows({ shows: id }),
                  render: (button, { label }) => button.children(label),
                }),
              ),
            h.div
              .key("goals")
              .class("lf-fleet-goals")
              .pipe(asReadingRegion({ name: "fleet-goals" }))
              .children(
                h.div.onMount(KeepsPlace({ at: h.props.at })).children(
                  h.div
                    .onMount(
                      GlideRows({
                        order: goals
                          .flatMap(({ id, questions }) => [
                            id,
                            ...questions.map(({ key }) => key),
                          ])
                          .join(" "),
                        glide: h.props.glide,
                      }),
                    )
                    .children(goals.map(goal)),
                ),
              ),
            withKeys(
              h,
              {
                title: "In the chat",
                rows: [
                  {
                    id: "fleet.summary.reply",
                    title: "Reply to the message",
                    keys: ["c"],
                    message: Message.WantedReply(),
                  },
                ],
              },
              (talking) =>
                talking
                  .scope(h.div)
                  .key("chat")
                  .class("lf-fleet-chat")
                  .children(
                    h.div
                      .class("lf-fleet-log")
                      .pipe(asReadingRegion({ name: "fleet-chat", scrollable: "end" }))
                      .children(
                        h.div.children(
                          chat.length < model.chat.length
                            ? word("lf-fleet-word", Message.Unfolded())
                                .key("earlier")
                                .children(
                                  `${counted(model.chat.length - chat.length, "earlier message")}`,
                                )
                            : null,
                          h.ol
                            .key("said")
                            .children(chat.map((one, at) => said(one, chat[at - 1]))),
                        ),
                      ),
                    h.div.class("lf-fleet-foot").children(
                      replying
                        ? [
                            h.div
                              .key("to")
                              .class("lf-fleet-replying")
                              .children(
                                h.p
                                  .class("lf-fleet-answers")
                                  .children(quotedInline(replying.name, 60)),
                                word("lf-fleet-word", Message.WantedBox()).children(
                                  "New message",
                                ),
                              ),
                            ThreadPart(h, {
                              key: "reply",
                              props: { kind: "reply", thread: model.replying! },
                            }),
                          ]
                        : WidgetField(h, {
                            key: "ask",
                            props: {
                              widget,
                              verb: "question",
                              name: "question",
                              label: "Message",
                              hint: "Ask about any of this…",
                              sends: "send",
                            },
                            onEmit: {
                              Edited: ({ value }) => Message.Wrote({ text: value }),
                              RequestedSend: ({ text }) =>
                                Message.Asked({
                                  text,
                                  attempt: box(widget).read()?.attempt,
                                }),
                            },
                          }),
                    ),
                  ),
            ),
          ),
    );
  },
});
