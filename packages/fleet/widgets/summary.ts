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
 * (`AnswerQuestion`). Its name opens its page, whose title stands over the page's
 * questions and opens it too, and a question with no offer is answered there. The answered question holds its place with the pick
 * marked, as every row here holds while the user is among Fleet's rows (`inEntries`,
 * lf-fleet.ts), so a press moves nothing and a second one on the pick takes the answer
 * back, as on a list on a page.
 *
 * The chat is the user's threads with Fleet's agent (`messages.ts`).
 *
 * Goals and the chat stand side by side, and a switch gives either the whole width. A
 * narrow summary has room for one, so the switch there has no Both. A container query can't
 * say which choice stands, so script reads the summary's width (`Room`). */
import {
  Command,
  Component,
  Html,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  Announce,
  AnswerQuestion,
  asReadingRegion,
  itemMarks,
  withKeys,
} from "/runtime/effect-widget.js";
import { buttonAttributes, radioGroup } from "/runtime/lib/controls.js";
import { listenEvents, observeSize } from "/runtime/lib/effect-helpers.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import { counted } from "/runtime/lib/text-format.js";
import { GlideRows } from "./glide.js";
import { threadsForYou } from "./marks.js";
import { ChatNews, Messages } from "./messages.js";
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
        pageTitle: Schema.String,
        item: Schema.NullOr(Schema.String),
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
  WantedMain: {},
  Reached: {},
  ShowedThread: { shown: Schema.String },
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
  ShowedThread: { shown: Schema.String },
  Stood: { at: Schema.Number },
  Outdated: {},
});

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
const Room = Mount.makeStream("FleetSummary.room", {}, (head: HTMLElement) => {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  return observeSize(head).pipe(
    Stream.map(() => Message.Narrowed({ narrow: head.offsetWidth < 50 * rem })),
  );
});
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
    // What the chat shows (`messages.ts`).
    thread: Schema.String,
    // How far the goals are scrolled.
    at: Schema.Number,
    // Whether the reader is among Fleet's rows, which hold their places meanwhile.
    held: Schema.Boolean,
    // Counts each time the rows held under the reader settle (`GlideRows`).
    glide: Schema.Number,
  }),
  model: Schema.Struct({
    given: Schema.Record(
      Schema.String,
      Schema.Struct({ choice: Schema.NullOr(Schema.String), heard: Schema.Boolean }),
    ),
    narrow: Schema.Boolean,
    // Counts each press of the key that writes to Fleet's agent.
    asks: Schema.Number,
  }),
  message: Message,
  events: Events,
  reads: { news: ChatNews },
}).make({
  onPropsChange: (props, previous) =>
    props.goals === previous.goals ? undefined : Message.Listed(),
  init: () => ({
    given: {},
    narrow: false,
    asks: 0,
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
    WantedMain: ($) => $.evolve({ asks: $.model.asks + 1 }),
    Reached: ($) =>
      drawnOf($.props.shows, $.model.narrow) === "goals"
        ? $.emit(Events.Shows({ shows: "chat" }))
        : $.model,
    ShowedThread: ($, { shown }) => $.emit(Events.ShowedThread({ shown })),
    Stood: ($, { at }) => $.emit(Events.Stood({ at })),
  },
  view: (h, model) => {
    const { widget, source } = h.props;
    const goals = h.props.goals ?? [];
    const { narrow } = model;
    const shows = drawnOf(h.props.shows, narrow);
    const asked = questionsOf(goals);
    // A press here stands over the list until the list has it.
    const has = ({ key, left }: SummaryQuestion) => {
      const given = model.given[key];
      return given ? given.choice === null : !left;
    };
    const waiting = (questions: readonly SummaryQuestion[]) =>
      questions.filter(has).length;
    // A page's questions stand together, so its title stands once, over the first.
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
        .attrs(itemMarks(one.key, null, { label: one.label, identity: one.key }))
        .attr("data-lf-glide", one.key)
        .attr("tabindex", "-1")
        .children(
          one.pageKey === all[at - 1]?.pageKey
            ? null
            : h.button
                .attrs(buttonAttributes("inline", "lf-fleet-asks-page"))
                .on("click", open)
                .children(one.pageTitle),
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
          one.offer
            ? h.div
                .class("lf-fleet-choices")
                .attr("role", "group")
                .attr("aria-label", one.label)
                .children(
                  one.offer.choices.map(({ id, name, recommended }) =>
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
                  ),
                )
            : null,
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
              itemMarks(id, source === null ? null : { source }, {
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

    return withKeys(
      h,
      {
        title: "In Fleet’s summary",
        rows: [
          {
            id: "fleet.summary.ask",
            title: "Write to Fleet’s agent",
            keys: ["a"],
            message: Message.WantedMain(),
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
          .attr("data-lf-wide", narrow ? undefined : "")
          .children(
            h.header
              .key("head")
              .class("lf-fleet-summary-head")
              .onMount(Room({}))
              .children(
                // The goals' own line, which the chat alone would read as its threads'.
                h.p.children(
                  h.props.goals === null || shows === "chat"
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
                  // Goals alone hides the chat, so its choice says what waits there.
                  render: (button, { id, label }) =>
                    button.children(
                      label,
                      id === "chat" && shows === "goals"
                        ? threadsForYou(h, h.reads.news)
                        : null,
                    ),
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
            Messages(h, {
              key: "chat",
              props: {
                widget,
                shown: h.props.thread,
                asks: model.asks,
                held: h.props.held,
                glide: h.props.glide,
                linked:
                  shows === "both"
                    ? [...goals.map(({ id }) => id), ...asked.map(({ key }) => key)]
                    : [],
                hidden: shows === "goals",
                wide: shows === "chat" && !narrow,
              },
              onEmit: {
                Showed: ({ shown }) => Message.ShowedThread({ shown }),
                Reached: () => Message.Reached(),
              },
            }),
          ),
    );
  },
});
