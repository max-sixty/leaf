/* The Summary view of `<lf-fleet>`: where each of the user's goals stands, and a chat with
 * Fleet's agent beside it.
 *
 * Fleet shows it in the stage in place of a page. The agent that holds Fleet writes the
 * goals and what stands in each, with the order of the sessions (`scripts/order.ts`).
 * Each has its words under its title and how much waits on the user beside it
 * (`model.ts`, `summaryGoals`). The questions themselves are on their pages, which the
 * strip over them goes through (`lf-fleet.ts`). A goal is a row of data, so the user can
 * comment on one.
 *
 * The chat is the user's threads with Fleet's agent (`messages.ts`).
 *
 * Goals and the chat stand side by side, and a switch behind the head's ⋯ gives either the
 * whole width. Goals alone hides the chat, so the threads waiting there are marked beside
 * the ⋯. A narrow summary has room for one side, so the switch there has no Both. A container query can't
 * say which choice stands, so script reads the summary's width (`Room`). */
import { Html, Mount, Schema, Stream, UiSchema } from "/vendor/effect-ui.js";
import { asReadingRegion, itemMarks } from "/runtime/leaf.js";
import { optionsMenu, radioGroup } from "/runtime/lib/controls.js";
import { listenEvents, observeSize } from "/runtime/lib/effect-helpers.js";
import { counted } from "/runtime/lib/text-format.js";
import { threadsForYou } from "./marks.js";
import { ChatNews, ChatOpened, Messages } from "./messages.js";
import type { SummaryGoal } from "./model.js";

export const SummaryShows = Schema.Literals(["goals", "both", "chat"]);
type SummaryShows = typeof SummaryShows.Type;

export const SummaryGoals = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    title: Schema.String,
    says: Schema.NullOr(Schema.String),
    count: Schema.Number,
  }),
);

const Message = UiSchema.TaggedEnum({
  PickedShows: { shows: SummaryShows },
  Narrowed: { narrow: Schema.Boolean },
  Reached: {},
  ShowedThread: { shown: Schema.NullOr(Schema.String) },
  Stood: { at: Schema.Number },
});
type Message = typeof Message.Type;
const Events = UiSchema.TaggedEnum({
  Shows: { shows: SummaryShows },
  ShowedThread: { shown: Schema.NullOr(Schema.String) },
  Stood: { at: Schema.Number },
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
// Whether the summary has room for the goals beside the chat.
const Room = Mount.makeStream("FleetSummary.room", {}, (summary: HTMLElement) => {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  return observeSize(summary).pipe(
    Stream.map(() => Message.Narrowed({ narrow: summary.offsetWidth < 50 * rem })),
  );
});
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
    // Null until the page has the listing, so goals and their counts arrive at once.
    goals: Schema.NullOr(SummaryGoals),
    shows: SummaryShows,
    // The thread the chat last showed (`messages.ts`).
    thread: Schema.NullOr(Schema.String),
    // How far the goals are scrolled.
    at: Schema.Number,
    // Whether the reader is in the summary, where the chat's rows hold their places.
    held: Schema.Boolean,
    // Counts each time the chat's rows held under the reader settle (`GlideRows`).
    glide: Schema.Number,
  }),
  model: Schema.Struct({
    narrow: Schema.Boolean,
  }),
  message: Message,
  events: Events,
  reads: { news: ChatNews, opened: ChatOpened },
}).make({
  init: () => ({
    narrow: false,
  }),
  update: {
    PickedShows: ($, { shows }) => $.emit(Events.Shows({ shows })),
    // Where both no longer fit, a thread the user is in keeps its place. A link to one can
    // open it before the summary knows its width.
    Narrowed: ($, { narrow }) => {
      const step = $.evolve({ narrow });
      const inThread = $.props.shows === "both" && $.reads.opened !== null;
      return narrow && !$.model.narrow && inThread
        ? step.emit(Events.Shows({ shows: "chat" }))
        : step;
    },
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
    const goal = ({ id, title, says, count }: SummaryGoal) =>
      h.section
        .key(id)
        .class("lf-fleet-goal")
        .children(
          itemMarks(h.div, id, source === null ? null : { source }, { label: title })
            .class("lf-fleet-goal-about")
            .attr("tabindex", "-1")
            .children(
              h.h2.children(
                title,
                // It keeps its room, so the title doesn't rewrap under the reader.
                h.span
                  .class("lf-badge-count")
                  .attr("aria-label", counted(count, "question"))
                  .children(String(count))
                  .attr("data-lf-none", count === 0 ? "" : undefined),
              ),
              says ? h.p.children(says) : null,
            ),
        );

    return h.section
      .class("lf-fleet-summary")
      .attr("aria-label", "Summary")
      .attr("tabindex", "-1")
      .attr("data-lf-shows", shows)
      .onMount(Room({}))
      .children(
        h.header
          .key("head")
          .class("lf-fleet-summary-head")
          .children(
            shows === "goals" ? threadsForYou(h, h.reads.news) : null,
            optionsMenu(h, "Summary options", (box) =>
              box.class("lf-fleet-options").children(
                h.span.attr("aria-hidden", "true").children("Show"),
                radioGroup(h, {
                  label: "Show",
                  items: narrow ? SHOWS.filter(({ id }) => id !== "both") : SHOWS,
                  value: ({ id }) => id,
                  checked: ({ id }) => id === shows,
                  onPick: ({ id }) => Message.PickedShows({ shows: id }),
                  render: (button, { label }) => button.children(label),
                }),
              ),
            ).key("options"),
          ),
        h.div
          .key("goals")
          .class("lf-fleet-goals")
          .pipe(asReadingRegion({ name: "fleet-goals" }))
          .children(
            h.div.onMount(KeepsPlace({ at: h.props.at })).children(goals.map(goal)),
          ),
        Messages(h, {
          key: "chat",
          props: {
            widget,
            shown: h.props.thread,
            linked: shows === "both" ? goals.map(({ id }) => id) : [],
            hidden: shows === "goals",
            held: h.props.held && shows !== "goals",
            glide: h.props.glide,
          },
          onEmit: {
            Showed: ({ shown }) => Message.ShowedThread({ shown }),
            Reached: () => Message.Reached(),
          },
        }),
      );
  },
});
