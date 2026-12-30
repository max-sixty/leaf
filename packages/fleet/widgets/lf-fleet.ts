/* `<lf-fleet>`: experimental live-pages rail and framed viewer.
 *
 * Reads this machine's other live pages reactively from `readLivePages` (zero extra
 * polling), saying the pages are loading until the list's first answer. Layout adapts
 * between a docked sidebar and an overlay drawer via CSS container queries alone
 * (`defaults.css`, `@container (width < 61.25rem)`, below which a framed page would clip its own wide
 * content), and fills a definite-height container via
 * `@container style(--lf-full-height: 1)`.
 *
 * The rail lists sessions (`model.ts`, `railEntries`): a session holding several pages
 * draws its own row, with its mark, its status line or the agent's reason, and its
 * `···`, over a one-line row for each page with that page's counts; a session holding
 * one page draws that page's row alone, standing for its session; a page no session
 * holds draws its own row. A press on a session's row opens the shown page where that
 * is one of its own, and its first page otherwise.
 *
 * Summary, the rail's first row, shows what waits on the user under each of their goals,
 * and a chat with Fleet's agent beside it, in the stage in place of a page
 * (`summary.ts`). It is no page and no session, so grouping, parking, the
 * agent's order and the Sweep pass it over, and it stands wherever a page's key could
 * (`SUMMARY`).
 *
 * State boundaries:
 * - Each parked entry (session or page key -> park signature) records through the
 *   quiet `park` verb so parks survive tab closes, sync across browsers
 *   reaching this machine's Fleet server, undo with ⌘Z, and never create agent
 *   attention when a session claims the page. Park parks a whole session. Parking the
 *   entry holding the page shown moves on (`parking`): to the Sweep's next stop on an
 *   unparked page, else to the next page that needs attention (`pageAfterPark`). A
 *   parked entry whose standing moves on any of its pages leaves Parked, which Leaf's
 *   notice seat says ("resurfaced"); `parkedKeys` holds the entries last drawn parked,
 *   so each move is said once.
 * - Rail fold/group/section-open toggles live in `Kept` (tab-local across reloads).
 * - The agent's order arrives as the `order` input (`fleet-order` data), so every tab
 *   of the page draws the same one.
 * - Selection, search filter, overlay drawer, popover target, Sweep, rail order, and
 *   what the reader saw on entering the sidebar (`held`, `model.ts` "Rail order") live
 *   in component `Model`. The address names the shown page (`stage.ts`), and arrival
 *   shows the page it names (`addressed`), else the rail's first. From then on
 *   `selectedKey` changes only as the user moves: a page leaves the list while its
 *   server restarts, and the user may be writing in it.
 * - Rows hold their places while the reader is in the sidebar or the summary (`inEntries`), and move
 *   once they are out of it, or once they leave the window, which glides the rows there
 *   (`GlideRows`), or hide the tab. A press on a row or an arrow moves focus into the
 *   framed page, and the rows go on holding while the pointer stays on the sidebar.
 *
 * A Sweep (`s`) steps through every open question on the user and every question waiting
 * in an agent's window across unparked pages (`sweepStops`, taken as it starts),
 * opening each page at its question, with a bar saying which stop of how many, and
 * whether that stop has left the queue since.
 *
 * New session is one box for the user's words, with no field for a repository, harness,
 * branch or model: the session it starts reads those from the words. A launch the user is writing there is Leaf's draft for the `launch` verb, so
 * Escape, a press outside the box, a reload and a revision all keep it. Sending records
 * the `launch` action as that draft's generation, which empties the box once the log
 * takes it and gives the words back if it refuses them. Images pasted into the prompt upload as the
 * page's media, as in a comment, and the launcher gives the session each file's path
 * (`scripts/launch.ts`). The verb `runs` `scripts/new-session.ts`, so the session starts
 * on the press, whatever Fleet's agent is doing, and the request's row stands for it until
 * its own page takes its place (`fleetRequests`). End session, beside Park in a session's `···`, saying how
 * many pages it takes where the session holds several, records the `end` action
 * naming one of the session's pages, which gives Fleet's agent a task
 * (`instructions/author.md`): it ends that session in its harness, or asks the user first where
 * ending it would lose work. Close page, in the `···` of each page beneath its
 * session's row, records the `close` action naming that page: Fleet's agent asks the
 * session holding it to close it. No confirmation precedes either press, since the
 * agent's check stands between it and the end, ⌘Z takes the request back, and each
 * harness keeps an ended session's conversation.
 *
 * Sessions without a page, a band folded at the foot of the sidebar, lists the
 * machine's running agent sessions that hold no page Fleet lists, from the
 * `fleet-sessions` data that `scripts/sessions.ts` keeps from each harness's own list
 * (`sessionsWithoutPage`), each as a session's row with nothing beneath. Ask for a
 * page, which stands on the row where other rows show their `···`, records the `ask`
 * action naming the session, which asks for the agent's attention as End session does:
 * Fleet's agent messages that session to open a page.
 *
 * Each of these shows in the rail (`model.ts`, "What the user asks"). A press on a
 * listed page or session shows its result there at once, "End requested", "Close
 * requested" or "Page requested" on its row, and moves neither the list nor its filter,
 * since the user may be working down it. The agent's answer shows there too, and the
 * row's `···` opens it, or a press on the row where its session has no page. One that
 * needs the user has a row of its own instead. A launch has no such place, so its row
 * draws at once, and the list clears its filter and scrolls to it (`revealed`) as Send
 * closes the dialog; a refusal opens the dialog again on the words. The agent records
 * which thread answers a request and the row's words in the `answers` input
 * (`fleet-answers` data, `scripts/answer.ts`), and the row then opens that thread. The
 * verb's state keeps each request apart, by the id it carries.
 *
 * A page the user picks opens with focus in it: a press on its row, on its session's
 * row, or on a question or thread its `···` menu lists, or Enter in the filter, which
 * opens the first match. The rail's `j`/`k` open the next or previous page and leave
 * focus on its row, so the next press steps on down the list. Fleet's keys don't reach
 * into the framed page, and Escape there returns the user to Fleet once nothing in the
 * page holds focus (`runtime/base/embed-host.ts`). On a row, a session's own included,
 * ArrowDown/ArrowUp move focus without opening its page, ArrowUp from the first row
 * returns to a filter holding words, and ArrowRight on the shown row enters the framed
 * page. In the filter, ArrowDown/ArrowUp jump to the first or last row. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Equal,
  Html,
  HtmlCommand,
  HtmlSubscription,
  ListNavigation,
  Mount,
  Option,
  Renderer,
  Schema,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import type { View } from "effect/ui";
import {
  Announce,
  asReadingRegion,
  defineWidget,
  type DrawnKeys,
  drawRoot,
  drawSource,
  InputReading,
  Kept,
  RecordAction,
  widgetProps,
  type WidgetKeys,
  withKeys,
} from "/runtime/effect-widget.js";
import { OpenThread, readThreads } from "/runtime/threads.js";
import {
  actionPress,
  type PressButton,
  buttonAttributes,
  radioGroup,
  searchFieldMarks,
  searchFieldView,
} from "/runtime/lib/controls.js";
import { listenEvents, nextDraw, noop } from "/runtime/lib/effect-helpers.js";
import { onPressOutside } from "/runtime/lib/press-outside.js";
import { type ParkedMap, readParked } from "/runtime/lib/parked.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import { TitleWhereCut, tooltip } from "/runtime/lib/tooltip.js";
import { counted, signedCount } from "/runtime/lib/words.js";
import {
  backgroundFlash,
  draft,
  focusDestination,
  readLivePages,
  scrollIntoView,
  WidgetField,
} from "/runtime/widget-api.js";
import {
  addressedPage,
  agentOrder,
  agentGoals,
  agentReason,
  buildRailSections,
  dedupedUnreadThreads,
  entryPlaceParts,
  entryRows,
  type FleetPage,
  type FleetRequest,
  fleetRequests,
  isHeld,
  isParked,
  type FleetSession,
  needsAttention,
  normalizePages,
  pageAfterPark,
  pageMetaParts,
  parkedPages,
  type PriorityCounter,
  priorityCounters,
  type RailEntry,
  railEntries,
  type Goal,
  type RailGroup,
  railRows,
  type RailSection,
  requestJoins,
  requestNeedsUser,
  type RowSubtitle,
  rowSubtitle,
  rowTooltipDetail,
  nextSweepStop,
  type WorkStatus,
  type StatusMark,
  type SweepStop,
  sweepStopLeft,
  sessionKey,
  sessionPlace,
  sessionsWithoutPage,
  steppingOrder,
  SUMMARY,
  heldGoals,
  summaryGoals,
  sweepStops,
  syncRailOrder,
  type ThreadStatuses,
  type Unread,
  unreadIn,
  visiblePagesInSections,
  waitingTitle,
} from "./model.js";
import type {
  DataFleetAnswers,
  DataFleetOrder,
  DataFleetSessions,
} from "../../../browser/types/contract.js";
import { GlideRows } from "./glide.js";
import { ChatNews, LIST, mainMarks } from "./messages.js";
import { addressedId, type FocusSurface, makeStageMount } from "./stage.js";
import { statusMark, threadsForYou, waitingMarks } from "./marks.js";
import { Summary, SummaryGoals, SummaryShows } from "./summary.js";

const LivePages = UiAtom.share(
  Atom.make((get) => {
    const pages = readLivePages(get);
    return pages === null ? null : normalizePages(pages, location);
  }),
  { name: "Fleet.livePages" },
);

const NO_PAGES: readonly FleetPage[] = [];

/** How the page's threads stand, for the ones that answer a request. */
const Threads = UiAtom.share(
  Atom.make((get): ThreadStatuses =>
    Object.fromEntries(
      readThreads(get).threads.map((thread) => [
        thread.id,
        {
          resolved: thread.resolved !== null,
          userTurn: thread.leading?.next_actor === "user",
          unread: Object.keys(thread.unread).length > 0,
        },
      ]),
    ),
  ).pipe(Atom.withEquality(Equal.equals)),
  { name: "Fleet.threads" },
);

const RailGroupSchema = Schema.Literals(["attention", "goal", "repo"]);
const RailBandSchema = Schema.Literals([
  "needs_attention",
  "unread",
  "working",
  "stranded",
  "quiet",
]);
const RailSlotSchema = Schema.Struct({
  band: RailBandSchema,
  seq: Schema.Number,
});
const WaitingSchema = Schema.Struct({
  questions: Schema.Array(Schema.String),
  unread: Schema.Array(Schema.String),
});
const AgentPlaceSchema = Schema.Struct({
  rank: Schema.Number,
  why: Schema.String,
  goal: Schema.NullOr(Schema.String),
  waiting: WaitingSchema,
});
const GoalSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  says: Schema.String,
});
const FocusSurfaceSchema = Schema.Literals(["hub", "page"]);
const HarnessSchema = Schema.Literals(["claude-code", "codex", "antigravity"]);
// A request of Fleet's agent about one page or session, made from a press.
const RequestFields = {
  verb: Schema.Literals(["end", "close", "ask"]),
  detail: Schema.Record(Schema.String, Schema.String),
  says: Schema.String,
};
const CollapsibleSectionSchema = Schema.Literals([
  "quiet",
  "stranded",
  "parked",
  "sessions",
]);
const SweepStopSchema = Schema.Struct({
  pageKey: Schema.String,
  pageTitle: Schema.String,
  item: Schema.NullOr(Schema.String),
  label: Schema.String,
  target: Schema.NullOr(Schema.String),
  thread: Schema.NullOr(Schema.String),
});
const SweepSchema = Schema.Struct({
  stops: Schema.Array(SweepStopSchema),
  index: Schema.Number,
});

const FleetModel = Schema.Struct({
  // The start of the key the address named on arrival (`addressedPage`).
  addressed: Schema.NullOr(Schema.String),
  // The page shown, listed or not; null until a listing holds one to show.
  selectedKey: Schema.NullOr(Schema.String),
  target: Schema.NullOr(Schema.String),
  thread: Schema.NullOr(Schema.String),
  focusSeq: Schema.Number,
  focusSurface: FocusSurfaceSchema,
  search: Schema.String,
  // What the user groups the sidebar by, or null until they pick (`groupOf`).
  railGroup: Schema.NullOr(RailGroupSchema),
  summaryShows: SummaryShows,
  summaryAt: Schema.Number,
  // What the summary's chat shows (`messages.ts`).
  summaryThread: Schema.String,
  railHidden: Schema.Boolean,
  railOverlayOpen: Schema.Boolean,
  quietOpen: Schema.Boolean,
  strandedOpen: Schema.Boolean,
  parkedOpen: Schema.Boolean,
  sessionsOpen: Schema.Boolean,
  // The row whose menu is open, and the section that drew it then.
  popover: Schema.NullOr(Schema.Struct({ key: Schema.String, section: Schema.String })),
  railOrder: Schema.Record(Schema.String, RailSlotSchema),
  railSeq: Schema.Number,
  pointerInRail: Schema.Boolean,
  focusInRail: Schema.Boolean,
  pointerInSummary: Schema.Boolean,
  focusInSummary: Schema.Boolean,
  // The agent's order and goals, what waited on the user in each row, and the requests and
  // which needed them, as they stood when the reader last entered the sidebar or the
  // summary (`inEntries`), with the questions the summary has shown since, or null before
  // the listing came.
  held: Schema.NullOr(
    Schema.Struct({
      order: Schema.Record(Schema.String, AgentPlaceSchema),
      waiting: Schema.Record(Schema.String, WaitingSchema),
      goals: Schema.Array(GoalSchema),
      asked: Schema.NullOr(SummaryGoals),
      requests: Schema.Record(Schema.String, Schema.Boolean),
    }),
  ),
  glide: Schema.Number,
  parkedKeys: Schema.Array(Schema.String),
  // The visible pages in order as the reader went into the shown one while it needed
  // them (`steppingOrder`), until another is shown.
  entered: Schema.NullOr(Schema.Array(Schema.String)),
  sweep: Schema.NullOr(SweepSchema),
  composerOpen: Schema.Boolean,
  // The id of the launch the user just made, until the list has scrolled to its row.
  revealed: Schema.NullOr(Schema.String),
});

type FleetModel = typeof FleetModel.Type;

const FleetProps = Schema.Struct({
  ...widgetProps,
  order: Schema.optional(InputReading<DataFleetOrder>()),
  answers: Schema.optional(InputReading<DataFleetAnswers>()),
  sessions: Schema.optional(InputReading<DataFleetSessions>()),
});

type FleetProps = typeof FleetProps.Type;

const FleetMessage = UiSchema.TaggedEnum({
  PagesChanged: {},
  SelectPage: {
    pageKey: Schema.String,
    target: Schema.NullOr(Schema.String),
    thread: Schema.NullOr(Schema.String),
  },
  StepPage: { delta: Schema.Number, enter: Schema.Boolean },
  ShowSummary: {},
  StepRowFocus: { delta: Schema.Number },
  FocusRowAt: { last: Schema.Boolean },
  OpenFirstMatch: {},
  SetGroup: { group: RailGroupSchema },
  SetSummaryShows: { shows: SummaryShows },
  SummaryStood: { at: Schema.Number },
  SummaryThread: { shown: Schema.String },
  SetSearch: { query: Schema.String },
  ClearFilter: {},
  Settle: { glide: Schema.Boolean },
  ToggleRailHidden: {},
  ToggleRailOverlay: { open: Schema.NullOr(Schema.Boolean) },
  ToggleSection: { section: CollapsibleSectionSchema },
  PopoverToggled: { key: Schema.String, open: Schema.Boolean },
  TogglePark: { key: Schema.String },
  EndSession: { key: Schema.String },
  ClosePage: { pageKey: Schema.String },
  AskForPage: { harness: HarnessSchema, session: Schema.String, name: Schema.String },
  RequestReady: { request: Schema.String, asked: Schema.String, ...RequestFields },
  ToggleSweep: {},
  StepSweep: { delta: Schema.Number },
  FocusPage: {},
  FocusHub: {},
  FocusSearch: {},
  OpenOverlayForSearch: {},
  FocusChanged: { surface: FocusSurfaceSchema },
  PointerInRail: { inside: Schema.Boolean },
  FocusInRail: { inside: Schema.Boolean },
  InSummary: { by: Schema.Literals(["pointer", "focus"]), inside: Schema.Boolean },
  ReturnedFromPage: {},
  AddressChanged: { id: Schema.String, fromPage: Schema.Boolean },
  DismissOverlayOrSearch: {},
  OpenComposer: {},
  CloseComposer: {},
  PromptEdited: { value: Schema.String },
  SendLaunch: {},
  LaunchReady: {
    attempt: Schema.String,
    asked: Schema.String,
    prompt: Schema.String,
  },
  LaunchRefused: {},
  RequestShown: {},
  OpenAnswer: { thread: Schema.String },
});

type FleetMessage = typeof FleetMessage.Type;

const HostRef = Renderer.ref<HTMLElement>("Fleet.host");
const SearchRef = Html.ref("Fleet.search", "input");
const RowRef = Html.ref("Fleet.row", "button");
const UnpagedRef = Html.ref("Fleet.unpaged", "div");
const HideRailRef = Html.ref("Fleet.hideRail", "button");
const ShowRailRef = Html.ref("Fleet.showRail", "button");

// Puts the user in the summary, as picking a page puts them in its frame.
const FocusSummary = Command.make("Fleet.focusSummary", {}, () =>
  Effect.gen(function* () {
    yield* nextDraw;
    const refs = yield* Renderer.Refs;
    const host = Option.getOrNull(yield* refs.lookup(HostRef));
    const summary = host?.querySelector(".lf-fleet-summary");
    if (summary) focusDestination(summary, "move");
    return Component.noop;
  }),
);

const FocusHostCmd = Command.make(
  "Fleet.focusHost",
  { args: { cause: Schema.Literals(["move", "return", "press"]) } },
  ({ cause }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const host = Option.getOrNull(yield* refs.lookup(HostRef));
      if (host) focusDestination(host, cause);
      return Component.noop;
    }),
);

const FocusRowCmd = Command.make(
  "Fleet.focusRow",
  { args: { key: Schema.String } },
  ({ key }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const row = Option.getOrNull(yield* refs.lookup(RowRef.at(key)));
      if (row?.checkVisibility()) {
        focusDestination(row, "move");
        scrollIntoView(row, { block: "nearest" });
      }
      return Component.noop;
    }),
);

// Leaves focus on the row whose Ask for a page the user pressed, since the press takes
// that button away, so Tab goes on from there.
const FocusAsked = Command.make(
  "Fleet.focusAsked",
  { args: { subject: Schema.String } },
  ({ subject }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const row = Option.getOrNull(yield* refs.lookup(UnpagedRef.at(subject)));
      if (row) focusDestination(row, "return");
      return Component.noop;
    }),
);

// Shows the row of a page the user picked elsewhere, as in the summary or by a Sweep.
const ShowRow = Command.make(
  "Fleet.showRow",
  { args: { key: Schema.String } },
  ({ key }) =>
    Effect.gen(function* () {
      yield* nextDraw;
      const refs = yield* Renderer.Refs;
      const row = Option.getOrNull(yield* refs.lookup(RowRef.at(key)));
      if (row?.checkVisibility()) scrollIntoView(row, { block: "nearest" });
      return Component.noop;
    }),
);

// Moves focus along the rows the rail shows (`keys`, in order) from the row the user is
// on, wrapping at either end, except that ArrowUp from the first row returns to a filter
// holding words (`toFilter`). From anywhere else in the list it starts at either end.
const StepRowFocusCmd = Command.make(
  "Fleet.stepRowFocus",
  {
    args: {
      keys: Schema.Array(Schema.String),
      delta: Schema.Number,
      toFilter: Schema.Boolean,
    },
  },
  ({ keys, delta, toFilter }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const rows: (HTMLButtonElement | null)[] = [];
      for (const key of keys)
        rows.push(Option.getOrNull(yield* refs.lookup(RowRef.at(key))));
      if (rows.length === 0) return Component.noop;
      const on = document.activeElement;
      const at = rows.findIndex((row) =>
        Boolean(row?.closest(".lf-fleet-row-shell")?.contains(on)),
      );
      if (at === 0 && delta < 0 && toFilter) {
        const input = Option.getOrNull(yield* refs.lookup(SearchRef));
        if (input?.checkVisibility()) {
          focusDestination(input, "move");
          return Component.noop;
        }
      }
      const next = rows[ListNavigation.step(at, rows.length - 1, delta > 0 ? 1 : -1)];
      if (next?.checkVisibility()) {
        focusDestination(next, "move");
        scrollIntoView(next, { block: "nearest" });
      }
      return Component.noop;
    }),
);

const FocusSearchCmd = Command.make(
  "Fleet.focusSearch",
  { args: { openIfHidden: Schema.Boolean } },
  ({ openIfHidden }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const input = Option.getOrNull(yield* refs.lookup(SearchRef));
      if (input?.checkVisibility()) {
        focusDestination(input, "move", { caret: [0, input.value.length] });
        return Component.noop;
      }
      return openIfHidden ? FleetMessage.OpenOverlayForSearch() : Component.noop;
    }),
);

// A Fleet drawn anew, as a revision draws it, already holds the list: once it stands,
// Fleet takes in the pages it mounted with.
const InitialPages = Subscription.make("Fleet.initialPages", null, () =>
  Stream.make(FleetMessage.PagesChanged()),
);

/* The New session dialog while it can hold the user's words. Resume writing reaches the
 * `launch` draft's words with the dialog shut, so it opens the dialog and lands in the
 * prompt. A press outside the box closes it (lib/press-outside.js). */
const ComposerMount = Mount.makeStream(
  "Fleet.composer",
  { args: { widget: Schema.String } },
  (dialog: HTMLDialogElement, { widget }: { readonly widget: string }) =>
    listenEvents<FleetMessage>((send, signal) => {
      const stopResume = draft(widget, "launch").watch(() => {}, {
        resume: () => ({
          where: dialog.open ? dialog : (dialog.closest("lf-fleet") ?? dialog),
          input: () =>
            dialog.querySelector<HTMLElement & { value: string }>('[name="prompt"]'),
          open: () => send(FleetMessage.OpenComposer()),
          present: () =>
            dialog.open ||
            new Promise<void>((shown) =>
              dialog.addEventListener("toggle", () => shown(), { once: true }),
            ),
        }),
      });
      onPressOutside(dialog, () => send(FleetMessage.CloseComposer()), signal);
      return stopResume;
    }),
);

const SaveLaunchPrompt = Command.make(
  "Fleet.saveLaunchPrompt",
  { args: { widget: Schema.String, text: Schema.String } },
  ({ widget, text }) =>
    Effect.sync(() => {
      const kept = draft(widget, "launch");
      if (text || kept.read()) kept.save(text);
      return Component.noop;
    }),
);

const isoNow = Effect.clockWith((clock) => clock.currentTimeMillis).pipe(
  Effect.map((ms) => new Date(ms).toISOString()),
);

/* Reads the launch the draft holds, to be sent as that generation of it. */
const ReadLaunch = Command.make(
  "Fleet.readLaunch",
  { args: { widget: Schema.String } },
  ({ widget }) =>
    Effect.gen(function* () {
      const generation = draft(widget, "launch").read();
      if (!generation) return Component.noop;
      return FleetMessage.LaunchReady({
        attempt: generation.attempt,
        asked: yield* isoNow,
        prompt: generation.text,
      });
    }),
);

/* Dates a request about one page or session, its `subject`, and makes its id of both. */
const DateRequest = Command.make(
  "Fleet.dateRequest",
  { args: { subject: Schema.String, ...RequestFields } },
  ({ subject, verb, detail, says }) =>
    Effect.gen(function* () {
      const asked = yield* isoNow;
      const request = `${subject}@${asked}`;
      return FleetMessage.RequestReady({ request, asked, verb, detail, says });
    }),
);

// Brings a launch the user just made into the list's view as its row is drawn, with its
// band's head where the band fits, and flashes it, since the box they sent it from has
// gone.
const RevealRequest = Mount.make("Fleet.revealRequest", {}, (row: HTMLElement) =>
  Effect.sync(() => {
    scrollIntoView(row, { block: "nearest", including: row.closest(".lf-fleet-band") });
    backgroundFlash(row);
    return FleetMessage.RequestShown();
  }),
);

const StageMount = makeStageMount<FleetMessage>({
  onReturn: () => FleetMessage.ReturnedFromPage(),
  onFocus: (surface: FocusSurface) => FleetMessage.FocusChanged({ surface }),
  onAddress: (id, fromPage) => FleetMessage.AddressChanged({ id, fromPage }),
});

const SEARCH_MARKS = searchFieldMarks("lf-fleet-search", {
  name: "fleet-filter",
  label: "Find a page",
});

const GROUP_ITEMS: readonly { readonly id: RailGroup; readonly label: string }[] = [
  { id: "attention", label: "Attention" },
  { id: "goal", label: "Goal" },
  { id: "repo", label: "Repo" },
];

const KEPT_KEYS = [
  "railHidden",
  "railGroup",
  "summaryShows",
  "quietOpen",
  "strandedOpen",
  "parkedOpen",
  "sessionsOpen",
] as const;

function keepValue(
  props: { readonly id?: string | undefined; readonly scope?: string | undefined },
  name: (typeof KEPT_KEYS)[number],
  value: unknown,
) {
  return Kept.set({ id: props.id ?? "", name, scope: props.scope }, value);
}

const recordPark = (entry: RailEntry, as: string | null) =>
  RecordAction.make({
    verb: "park",
    detail: { entry: entry.key, as },
    summary: as ? `Parked ${entry.title}` : `Unparked ${entry.title}`,
  }).pipe(Command.asNoop);

function resurfacedWords(entries: readonly RailEntry[]): string | null {
  const [only] = entries;
  if (!only) return null;
  return entries.length === 1
    ? `“${only.title}” changed — resurfaced`
    : `${entries.length} parked rows changed — resurfaced`;
}

function resolveSelectedKey(
  pages: readonly FleetPage[],
  visible: readonly FleetPage[],
  model: FleetModel,
): string | null {
  if (model.selectedKey !== null) return model.selectedKey;
  if (model.addressed === SUMMARY) return SUMMARY;
  const arrival = addressedPage(pages, model.addressed) ?? visible[0] ?? pages[0];
  return arrival?.page_key ?? null;
}

/** What the sidebar groups by: what the user picked, or else the agent's goals once it has
 *  given any. */
const groupOf = (model: FleetModel, goals: readonly Goal[]): RailGroup =>
  goals.length > 0
    ? (model.railGroup ?? "goal")
    : model.railGroup === "repo"
      ? "repo"
      : "attention";

/** The machine's running sessions, as `fleet-sessions` lists them. */
const runningSessions = (props: FleetProps) => props.sessions?.value?.sessions ?? [];

type RailReading = {
  readonly model: FleetModel;
  readonly props: FleetProps;
  readonly reads: {
    readonly pages: readonly FleetPage[] | null;
    readonly threads: ThreadStatuses;
  };
};

/** The rail as the reader sees it: its entries (`railEntries`), each unparked entry's
 *  slot (`syncRailOrder`, held while the reader is in the sidebar), the agent's order it
 *  draws (the one held as they entered the sidebar, or else the latest), and the
 *  sections, visible pages and shown page those make. The machine's running sessions
 *  fill Sessions without a page once the pages have loaded. */
function railOf(
  { model, props, reads }: RailReading,
  parked: ParkedMap = readParked(props.state),
) {
  const pages = reads.pages ?? NO_PAGES;
  const entries = railEntries(pages);
  const sessions = reads.pages ? runningSessions(props) : [];
  const agent = props.sessions?.value?.agent ?? null;
  const requests = fleetRequests(
    props.state,
    props.answers?.value,
    reads.threads,
    sessionsWithoutPage(sessions, [agent, ...entries.map(({ session }) => session)]),
  );
  const held = heldFor(model);
  const synced = syncRailOrder(
    entries,
    parked,
    model.railOrder,
    model.railSeq,
    held !== null,
  );
  const ranks = held?.order ?? agentOrder(props.order?.value);
  const goals = held?.goals ?? agentGoals(props.order?.value);
  const group = groupOf(model, goals);
  const sectionsBy = (group: RailGroup, search: string) =>
    buildRailSections(entries, {
      group,
      search,
      parked,
      railOrder: synced.order,
      agentOrder: ranks,
      goals,
      requests,
      heldRequests: held?.requests ?? null,
      quietOpen: model.quietOpen,
      strandedOpen: model.strandedOpen,
      parkedOpen: model.parkedOpen,
      sessions,
      agent,
      sessionsOpen: model.sessionsOpen,
    });
  const sections = sectionsBy(group, model.search);
  const visible = visiblePagesInSections(sections);
  return {
    ...synced,
    pages,
    parked,
    shut: parkedPages(entries, parked),
    requests,
    entries,
    ranks,
    group,
    goals,
    sections,
    visible,
    selectedKey: resolveSelectedKey(pages, visible, model),
    /** The rail's rows, Summary first where no filter narrows them to pages. */
    rows: [...(model.search.trim() ? [] : [SUMMARY]), ...railRows(sections)],
    /** What the summary shows, whatever the rail groups by or is filtered to. */
    summary: () => {
      const now = summaryGoals(sectionsBy("attention", ""), goals, ranks);
      return held?.asked ? heldGoals(held.asked, now) : now;
    },
  };
}

type RailPresence = Pick<
  FleetModel,
  | "pointerInRail"
  | "focusInRail"
  | "railOverlayOpen"
  | "pointerInSummary"
  | "focusInSummary"
>;

/** Whether the reader is among the entries: in the sidebar, or in the summary, which
 *  shows the same entries in the same order. An open drawer counts, since a finger rests
 *  nowhere between the look that finds a row and the tap on it. */
const inEntries = (at: RailPresence) =>
  at.pointerInRail ||
  at.focusInRail ||
  at.railOverlayOpen ||
  at.pointerInSummary ||
  at.focusInSummary;

/** What the rows and the summary go on showing while the reader is among them. */
const heldFor = (model: FleetModel) => (inEntries(model) ? model.held : null);

/** The Model's fields that hold the rail as it now stands: every entry's slot, the
 *  agent's order, what waits on the user in each entry, and the requests and which need
 *  them. */
function holding(reading: RailReading) {
  const { order, seq, ranks, goals, entries, requests, summary } = railOf({
    ...reading,
    model: { ...reading.model, held: null },
  });
  return {
    railOrder: () => order,
    railSeq: seq,
    held: () => ({
      order: ranks,
      waiting: Object.fromEntries(entries.map((entry) => [entry.key, entry.waiting])),
      goals,
      asked: reading.reads.pages ? summary() : null,
      requests: Object.fromEntries(
        requests.map((request) => [request.id, requestNeedsUser(request)]),
      ),
    }),
  };
}

/** The Model's fields as the reader (`now`) comes among the entries or leaves them
 *  (`inEntries`): entering holds the rail (`holding`), and leaving glides the rows that
 *  move as it lets go. */
function inRail(reading: RailReading, now: Partial<RailPresence>) {
  const { model } = reading;
  const was = inEntries(model);
  if (inEntries({ ...model, ...now }) === was) return now;
  return was ? { ...now, glide: model.glide + 1 } : { ...now, ...holding(reading) };
}

/** The Model's fields once `pageKey` is shown. Focus moves into the page where the user
 *  picked it (`focus`) or a deep link names a place on it. */
function showing(
  model: FleetModel,
  pageKey: string,
  {
    target = null,
    thread = null,
    focus = false,
  }: {
    readonly target?: string | null;
    readonly thread?: string | null;
    readonly focus?: boolean;
  } = {},
) {
  const entering = focus || target !== null || thread !== null;
  return {
    selectedKey: pageKey,
    entered: () => (pageKey === model.selectedKey ? model.entered : null),
    target,
    thread,
    focusSeq: entering ? model.focusSeq + 1 : model.focusSeq,
    railOverlayOpen: false,
    popover: null,
    // The summary goes with the reader in it, and is heard leaving neither.
    ...(pageKey === SUMMARY ? {} : { pointerInSummary: false, focusInSummary: false }),
  };
}

/** The Model's fields once the Sweep shows its stop `index`, at its question, where its
 *  page is still listed. */
function sweepStopFields(
  pages: readonly FleetPage[],
  model: FleetModel,
  stops: readonly SweepStop[],
  index: number,
) {
  const stop = stops[index];
  const listed = stop && pages.some((page) => page.page_key === stop.pageKey);
  return {
    ...(listed
      ? showing(model, stop.pageKey, {
          target: stop.target,
          thread: stop.thread,
          focus: true,
        })
      : {}),
    sweep: () => ({ stops, index }),
  };
}

/** The Model's fields and Commands once the user parks or unparks `entry`: the park
 *  recorded, the entries drawn parked, and, where the park takes away the Sweep's stop
 *  or the page shown, the Sweep's next stop on an unparked page, else the next page
 *  that needs attention, with its row focused. */
function parking(reading: RailReading, entry: RailEntry) {
  const { model } = reading;
  const { pages, entries, parked, selectedKey: shown } = railOf(reading);
  const nowParked = !isParked(entry, parked);
  const as = nowParked ? entry.parkSignature : null;
  const nextParked = { ...parked, [entry.key]: as };
  const { shut: nowHidden, order, seq } = railOf(reading, nextParked);
  const holds = (key: string | undefined) =>
    entry.pages.some((page) => page.page_key === key);
  const { sweep } = model;
  const atStop = nowParked && holds(sweep?.stops[sweep.index]?.pageKey);
  const stop =
    sweep && atStop ? nextSweepStop(sweep.stops, sweep.index, 1, nowHidden) : null;
  const next =
    nowParked && stop === null && shown !== null && holds(shown)
      ? pageAfterPark(entries, nextParked, entry.key)
      : null;
  const fields = {
    railOrder: () => order,
    railSeq: seq,
    ...(sweep && stop !== null
      ? sweepStopFields(pages, model, sweep.stops, stop)
      : next
        ? showing(model, next.page_key)
        : {}),
    ...(atStop && stop === null ? { sweep: null } : {}),
    popover: null,
    parkedKeys: () => [
      ...model.parkedKeys.filter((key) => key !== entry.key),
      ...(nowParked ? [entry.key] : []),
    ],
  };
  return {
    fields,
    record: recordPark(entry, as),
    focus: next ? FocusRowCmd.make({ key: next.page_key }) : null,
  };
}

/** The open section drawing the row `key` names (`entryRows`). */
const openSectionOf = (sections: readonly RailSection[], key: string) =>
  sections.find(({ drawn }) => drawn.some((entry) => entryRows(entry).includes(key)))
    ?.id ?? null;

/** The open menu, while its row stands in the section it opened in. */
const openPopover = (sections: readonly RailSection[], { popover }: FleetModel) =>
  popover && openSectionOf(sections, popover.key) === popover.section ? popover : null;

const liveAge = (h: Html.H<FleetMessage>, ts: string | null) =>
  ts ? h.el("lf-age").attr("datetime", ts) : null;

const lineCounts = (h: Html.H<FleetMessage>, added: number, removed: number) => [
  h.span.class("lf-fleet-added").children(signedCount("+", added)),
  " ",
  h.span.class("lf-fleet-removed").children(signedCount("−", removed)),
];

type RowLines = {
  readonly mark: StatusMark | "asked" | "failed" | null;
  readonly title: string;
  readonly unread?: Unread;
  readonly counters?: readonly PriorityCounter[];
  readonly subtitle: RowSubtitle | null;
  readonly ts: string | null;
  readonly changes?: FleetSession["changes"];
};

/** A row's lines: its mark, title, unread dot and counts, over its subtitle and what its
 *  session has changed that hasn't landed (`changes`), or its age where that is nothing.
 *  A page's row beneath its session's (`beneath`) draws no mark and is one line, whose
 *  subtitle, what the user asked of the page, stands after its title. How many lines a
 *  row has goes by its place alone, so nothing a row comes to say moves the rows under
 *  it. */
function rowLines(h: Html.H<FleetMessage>, row: RowLines, beneath = false) {
  const {
    mark,
    title,
    unread = { count: 0, userTurn: false },
    counters = [],
    subtitle,
    ts,
    changes = [],
  } = row;
  const age = liveAge(h, ts);
  const open = changes.filter(({ landed }) => !landed);
  const added = open.reduce((sum, change) => sum + change.added, 0);
  const removed = open.reduce((sum, change) => sum + change.removed, 0);
  const words =
    subtitle &&
    h.span
      .class("lf-fleet-sub-text")
      .attr(
        "data-lf-voice",
        subtitle.voice === "interface" ? undefined : subtitle.voice,
      )
      .attr("data-lf-tone", subtitle.tone === "default" ? undefined : subtitle.tone)
      .children(subtitle.text, subtitle.dated && age ? [" ", age] : null);
  return [
    h.div
      .class("lf-fleet-row-main")
      .attr("data-lf-unmarked", mark === null && !beneath ? "" : undefined)
      .children(
        mark === null ? null : statusMark(h, mark),
        h.span.class("lf-fleet-row-title").children(title),
        beneath ? words : null,
        waitingMarks(h, unread, counters),
      ),
    beneath
      ? null
      : h.div
          .class("lf-fleet-row-sub")
          .children(
            words,
            added > 0 || removed > 0
              ? h.span.class("lf-fleet-sub-end").children(lineCounts(h, added, removed))
              : subtitle?.dated
                ? null
                : age?.attr("class", "lf-fleet-sub-end"),
          ),
  ];
}

/** What a row says of a request: Leaf's `words` until the agent answers, and then the
 *  agent's. */
const requestLine = ({ line, failed }: FleetRequest, words: string): RowSubtitle => ({
  text: line ?? words,
  voice: line === null ? "leaf" : "agent",
  tone: failed ? "danger" : "default",
  dated: false,
});

/** The head of a row's menu: its title over `meta` and its age, then its mark with the
 *  words for it, since a finger opens no tooltip. */
function menuHead(
  h: Html.H<FleetMessage>,
  title: string,
  meta: readonly string[],
  standing: WorkStatus | null,
) {
  const age = liveAge(h, standing?.ts ?? null);
  return h.div
    .class("lf-fleet-pop-head")
    .children(
      h.div.class("lf-fleet-pop-title").children(title),
      meta.length > 0 || age
        ? h.div
            .class("lf-fleet-pop-meta")
            .children(meta.join(" · "), meta.length > 0 && age ? " · " : null, age)
        : null,
      standing
        ? h.div
            .class("lf-fleet-pop-status")
            .children(
              statusMark(h, standing.mark),
              h.span
                .attr("data-lf-voice", standing.voice)
                .children(
                  standing.text,
                  standing.dated ? [" ", liveAge(h, standing.ts)] : null,
                ),
            )
        : null,
    );
}

/** What a session has changed, in its row's menu or tooltip: a line for each worktree or
 *  branch that adds or removes lines or has landed, named by its branch, or by its
 *  directory where HEAD is detached. */
function changeList(h: Html.H<FleetMessage>, changes: FleetSession["changes"]) {
  const listed = changes.filter(
    ({ added, removed, landed }) => landed || added > 0 || removed > 0,
  );
  if (listed.length === 0) return null;
  const several = new Set(listed.map(({ repository }) => repository)).size > 1;
  return h.div
    .key("changes")
    .class("lf-fleet-pop-changes")
    .attr("role", "list")
    .attr("aria-label", "Changes")
    .children(
      listed.map(({ path, repository, branch, added, removed, landed }) => {
        const own = branch ?? path?.split("/").at(-1) ?? "";
        const name = several ? `${repository} · ${own}` : own;
        return h.div
          .class("lf-fleet-pop-change")
          .attr("role", "listitem")
          .children(
            h.span
              .class("lf-fleet-pop-change-name")
              .onMount(TitleWhereCut({}))
              .children(name),
            landed
              ? h.span.class("lf-fleet-landed").children("landed")
              : lineCounts(h, added, removed),
          );
      }),
    );
}

/** A word press in a row's menu, which closes the menu. While the request it makes
 *  stands unanswered (`pending`), the press asks nothing again, and is not `disabled`,
 *  which would stop the press from closing the menu. */
const menuAct = (
  h: Html.H<FleetMessage>,
  popId: string,
  words: string,
  message: FleetMessage,
  {
    readonly,
    pending = false,
  }: { readonly readonly: boolean; readonly pending?: boolean },
) =>
  h.button
    .attrs(buttonAttributes("word", "lf-fleet-pop-act"))
    .attrs({ popovertarget: popId, popovertargetaction: "hide" })
    .attr("disabled", readonly ? "" : undefined)
    .attr("aria-disabled", pending ? "true" : undefined)
    .on("click", () => (pending ? undefined : message))
    .children(words);

/** The press of a menu that makes a request of Fleet's agent, and before it one that opens
 *  the agent's answer to the `request` the row speaks for. The press waits only on a
 *  request of its own `verb`: the row of a page left alone in its session can speak for
 *  the page's close, while its menu ends the session. */
const requestActs = (
  h: Html.H<FleetMessage>,
  popId: string,
  words: string,
  message: FleetMessage,
  {
    readonly,
    verb,
    request,
  }: {
    readonly readonly: boolean;
    readonly verb: string;
    readonly request: FleetRequest | undefined;
  },
) => [
  request?.thread
    ? menuAct(
        h,
        popId,
        "Open answer",
        FleetMessage.OpenAnswer({ thread: request.thread }),
        { readonly },
      )
    : null,
  menuAct(h, popId, words, message, {
    readonly,
    pending: request?.verb === verb && request.line === null,
  }),
];

/** The presses of a menu that park an entry and end its session. */
const entryActs = (
  h: Html.H<FleetMessage>,
  popId: string,
  { key, session, pages }: RailEntry,
  { parked, readonly }: { readonly parked: boolean; readonly readonly: boolean },
  request: FleetRequest | undefined,
) => [
  menuAct(h, popId, parked ? "Unpark" : "Park", FleetMessage.TogglePark({ key }), {
    readonly,
  }),
  ...(session === null
    ? []
    : requestActs(
        h,
        popId,
        pages.length > 1 ? `End session · ${pages.length} pages` : "End session",
        FleetMessage.EndSession({ key }),
        { readonly, verb: "end", request },
      )),
];

const openTab = (h: Html.H<FleetMessage>, page: FleetPage) =>
  page.url
    ? h.a
        .class("lf-fleet-pop-link")
        .attr("href", page.url)
        .attr("target", "_blank")
        .attr("rel", "noopener")
        .children("Open tab")
    : null;

type RowOptions = {
  // The key of the page the stage shows, listed or not.
  readonly selectedKey: string | null;
  readonly focusSurface: FocusSurface;
  readonly group: RailGroup;
  readonly popoverKey: string | null;
  readonly readonly: boolean;
  // The keys of the shown page's row, which stand on its button alone.
  readonly shownRow: WidgetKeys;
  // The user's requests with no row of their own (`requestJoins`), each of which the row
  // it is about speaks for.
  readonly requests: readonly FleetRequest[];
  readonly running: readonly FleetSession[];
};

/** What an entry's own row draws beside its pages: whether it is held above its band,
 *  parked or in Parked, and the agent's reason for its place. */
type EntryOptions = RowOptions & {
  readonly held: boolean;
  readonly parked: boolean;
  readonly showInlineUnpark: boolean;
  readonly reason: string | null;
};

/** The press of a row, over its `lines`, which opens what the row stands for. */
const rowPress = (
  h: Html.H<FleetMessage>,
  key: string,
  attention: boolean,
  message: FleetMessage,
  lines: ReturnType<typeof rowLines>,
  readonly: boolean,
) =>
  h.button
    .ref(RowRef.at(key))
    .attrs(buttonAttributes("row", "lf-fleet-row"))
    .attr("data-lf-pill", "")
    .attr("data-lf-attention", attention ? "1" : undefined)
    .attr("disabled", readonly ? "" : undefined)
    .on("click", message)
    .children(lines);

/** A row the rail glides by `key`: its press, an Unpark beside that in Parked, and the
 *  `···` with the menu it opens, which is anchored to the row. A session of several pages
 *  (`session`) and each page beneath it (`beneath`) stand in their band beside every
 *  other row, so a page's row keeps its node, with the focus and menu the user has on it,
 *  as its session gains or loses pages. */
function drawRow(
  h: Html.H<FleetMessage>,
  key: string,
  row: {
    readonly lines: RowLines;
    readonly place?: "session" | "beneath" | undefined;
    readonly unparks?: RailEntry | null | undefined;
    readonly press: {
      readonly page: FleetPage;
      readonly attention: boolean;
      readonly held: boolean | undefined;
      /** Whether the row stands for a page rather than a session of several. */
      readonly own: boolean;
      /** What the tooltip says under the row's title, before its age. */
      readonly says: string;
    };
    /** What the menu holds: its head, what waits on the user, what changed and its acts. */
    readonly meta: readonly string[];
    readonly standing?: WorkStatus | null;
    readonly items?: (popId: string) => View.Input<FleetMessage>;
    readonly acts: (popId: string) => View.Children<FleetMessage, never>;
  },
  { selectedKey, focusSurface, popoverKey, readonly, shownRow }: RowOptions,
) {
  const { lines, place, unparks, press, meta, standing = null } = row;
  const { items, acts } = row;
  const { title, changes = [] } = lines;
  const { page, attention, held, own, says } = press;
  const active = own && selectedKey === key;
  const popoverOpen = popoverKey === key;
  const popId = h.id("pop", key);
  const label = `Details and actions for ${title}`;
  const age = liveAge(h, standing?.ts ?? null);
  const button = rowPress(
    h,
    key,
    attention,
    FleetMessage.SelectPage({ pageKey: page.page_key, target: null, thread: null }),
    rowLines(h, lines, place === "beneath"),
    readonly,
  )
    .attr("data-lf-soft", active && focusSurface === "page" ? "" : undefined)
    .attr("aria-current", active ? "page" : undefined)
    .attr(
      "data-lf-detached",
      own && page.activity.presence === "gone" ? "1" : undefined,
    )
    .attr("data-lf-held", held ? "1" : undefined);
  const face = tooltip(h, active ? shownRow.scope(button) : button, {
    key: `row:${key}`,
    side: "inline-end",
    name: title,
    detail: [says && age ? h.span.children(says, " · ", age) : says || age],
    disabled: readonly || popoverOpen,
  });
  return h.div
    .key(key)
    .class("lf-fleet-row-shell")
    .attr("data-lf-glide", key)
    .attr("data-lf-row", place)
    .attr("data-lf-active", active ? "1" : "0")
    .attr("data-lf-has-unpark", unparks ? "1" : "0")
    .attr("data-lf-popover-open", popoverOpen ? "1" : "0")
    .children(
      unparks
        ? h.div.class("lf-fleet-parked-bar").children(
            face,
            h.button
              .attrs(buttonAttributes("word", "lf-fleet-unpark-btn"))
              .attr("disabled", readonly ? "" : undefined)
              .on("click", FleetMessage.TogglePark({ key: unparks.key }))
              .children("Unpark"),
          )
        : face,
      h.span.class("lf-fleet-more-slot").children(
        actionPress(
          h,
          "symbol",
          "lf-fleet-more-btn",
          label,
          { action: "more", key: `more:${key}`, disabled: readonly || popoverOpen },
          (press) =>
            press
              .attr("popovertarget", popId)
              .attr("aria-haspopup", "dialog")
              // `dom/layer-stack.js` updates `aria-expanded` on `popovertarget` triggers.
              .attr("aria-expanded", "false")
              .attr("disabled", readonly ? "" : undefined),
        ),
      ),
      h.div
        .key(popId)
        .attr("id", popId)
        .class("lf-popover lf-fleet-popover")
        .attr("popover", "auto")
        .attr("role", "dialog")
        .attr("aria-label", label)
        .on("toggle", ({ open }) => FleetMessage.PopoverToggled({ key, open }))
        .children(
          menuHead(h, title, meta, standing),
          items?.(popId) ?? null,
          changeList(h, changes),
          h.div.class("lf-fleet-pop-foot").children(acts(popId)),
        ),
    );
}

/** The user's request to end the entry's session, while its row speaks for it. */
const endingOf = (entry: RailEntry, requests: readonly FleetRequest[]) =>
  requests.find(
    ({ verb, about }) =>
      verb === "end" && entry.pages.some((page) => page.page_key === about),
  );

/** What the session holding the entry has changed, as the machine's list says of the id
 *  its pages' listings name, since they name no harness. */
const changesOf = (entry: RailEntry, running: readonly FleetSession[]) =>
  running.find(({ session }) => session === entry.session)?.changes ?? [];

/** A page's row: two lines where it stands for its entry, a session holding it alone or
 *  a page no session holds (`entry`), and one line beneath its session's row, which says
 *  nothing of the session. Its menu lists what waits on the user in the page, over what
 *  its session has changed, Park and End session for its entry, or Close page beneath a
 *  session's row. */
function renderPageRow(
  h: Html.H<FleetMessage>,
  page: FleetPage,
  entry: { readonly entry: RailEntry; readonly options: EntryOptions } | null,
  options: RowOptions,
) {
  const { group, readonly, requests } = options;
  const ending = entry ? endingOf(entry.entry, requests) : undefined;
  const closing = requests.find(
    ({ verb, about }) => verb === "close" && about === page.page_key,
  );
  const request = ending ?? closing;
  const asked =
    request && requestLine(request, ending ? "End requested" : "Close requested");
  const { standing } = entry?.entry ?? page;
  return drawRow(
    h,
    page.page_key,
    {
      lines: {
        mark: entry?.entry.standing.mark ?? null,
        title: page.title,
        unread: unreadIn(page),
        counters: priorityCounters([page], entry?.entry ?? null),
        subtitle:
          asked ??
          (entry ? rowSubtitle(entry.entry, group, entry.options.reason) : null),
        ts: request?.asked ?? entry?.entry.standing.ts ?? null,
        changes: entry ? changesOf(entry.entry, options.running) : [],
      },
      place: entry ? undefined : "beneath",
      unparks: entry?.options.showInlineUnpark ? entry.entry : null,
      press: {
        page,
        attention:
          needsAttention(page) || entry?.entry.standing.mark === "awaiting_user",
        held: entry?.options.held,
        own: true,
        // One line has little room for the agent's words.
        says: [entry ? null : asked?.text, rowTooltipDetail(page, entry?.entry ?? null)]
          .filter(Boolean)
          .join(" · "),
      },
      meta: entry ? pageMetaParts(page) : [],
      standing,
      items: (popId) => pageMenuItems(h, page, entry?.entry ?? null, popId, readonly),
      acts: (popId) => [
        ...(entry
          ? entryActs(h, popId, entry.entry, entry.options, request)
          : requestActs(
              h,
              popId,
              "Close page",
              FleetMessage.ClosePage({ pageKey: page.page_key }),
              { readonly, verb: "close", request },
            )),
        openTab(h, page),
      ],
    },
    options,
  );
}

/** A session holding several pages: its own row, with its mark and status line
 *  (`sessionWorkStatus`) or the agent's reason, over a one-line row for each page. A
 *  press on its row opens the shown page where that is one of its own, and its first
 *  page otherwise. Its menu holds what the session has changed, and Park and End session
 *  for all of it. */
function renderSession(
  h: Html.H<FleetMessage>,
  entry: RailEntry,
  options: EntryOptions,
) {
  const { standing, pages } = entry;
  const ending = endingOf(entry, options.requests);
  return [
    drawRow(
      h,
      entry.key,
      {
        lines: {
          mark: standing.mark,
          title: entry.title,
          counters: priorityCounters([], entry),
          subtitle: ending
            ? requestLine(ending, "End requested")
            : rowSubtitle(entry, options.group, options.reason),
          ts: ending?.asked ?? standing.ts,
          changes: changesOf(entry, options.running),
        },
        place: "session",
        unparks: options.showInlineUnpark ? entry : null,
        press: {
          page: pages.find((page) => page.page_key === options.selectedKey) ?? pages[0],
          attention: pages.some(needsAttention) || standing.mark === "awaiting_user",
          held: options.held,
          own: false,
          says: entryPlaceParts(entry).join(" · "),
        },
        meta: pageMetaParts(pages[0]),
        standing,
        acts: (popId) => entryActs(h, popId, entry, options, ending),
      },
      options,
    ),
    ...pages.map((page) => renderPageRow(h, page, null, options)),
  ];
}

const sessionName = (session: FleetSession) => session.name || "Untitled session";

/** A running session holding no page Fleet lists: a session's row with nothing beneath,
 *  by its name over its harness and where it works, and Ask for a page until the user has
 *  asked. A press on the row then opens the agent's answer. The row's tooltip gives its
 *  words whole and each branch the session has changed. A session `launch` started goes
 *  on in that request's row, by its words, whose press says how to open the session. */
function renderUnpaged(
  h: Html.H<FleetMessage>,
  session: FleetSession,
  options: RowOptions,
  launch: FleetRequest | null = null,
) {
  const { readonly, requests } = options;
  const about = sessionKey(session);
  const key = launch?.id ?? about;
  const name = sessionName(session);
  const title = launch?.title ?? name;
  const asking = requests.find((one) => one.verb === "ask" && one.about === about);
  const thread = asking?.thread ?? launch?.thread;
  const place = sessionPlace(session);
  const subtitle: RowSubtitle = asking
    ? requestLine(asking, "Page requested")
    : launch
      ? requestLine(launch, "Started")
      : { text: place, voice: "interface", tone: "default", dated: false };
  const says = {
    side: "inline-end",
    name: title,
    detail: [
      subtitle.text === place ? null : subtitle.text,
      place,
      changeList(h, session.changes),
    ],
    disabled: readonly,
  } as const;
  const lines = rowLines(h, {
    mark: launch ? "idle" : null,
    title,
    unread: { count: launch?.unread ? 1 : 0, userTurn: false },
    subtitle,
    ts: asking?.asked ?? launch?.asked ?? null,
    changes: session.changes,
  });
  return h.div
    .key(key)
    .ref(UnpagedRef.at(about))
    .class("lf-fleet-row-shell lf-fleet-unpaged")
    .attr("data-lf-glide", key)
    .children(
      thread
        ? tooltip(
            h,
            rowPress(
              h,
              key,
              false,
              FleetMessage.OpenAnswer({ thread }),
              lines,
              readonly,
            ),
            { key: `row:${key}`, ...says },
          )
        : h.div
            .class("lf-fleet-row")
            .attr("title", asking ? `${title}\n${place}` : undefined)
            .children(lines),
      asking
        ? null
        : actionPress(
            h,
            "inline",
            "lf-fleet-more-slot",
            undefined,
            { key: `ask:${key}`, ...(thread ? {} : { ...says, forParent: true }) },
            (press) =>
              press
                .attr("data-lf-control", "")
                .attr("disabled", readonly ? "" : undefined)
                .on(
                  "click",
                  FleetMessage.AskForPage({
                    harness: session.harness,
                    session: session.session,
                    name,
                  }),
                )
                .children("Ask for a page"),
          ),
    );
}

/** A request's row: what the user asked over how it stands, "Requested" until the agent
 *  answers and then the agent's words, which opens the thread holding the answer. */
function renderRequest(
  h: Html.H<FleetMessage>,
  request: FleetRequest,
  options: { readonly revealed: boolean; readonly readonly: boolean },
) {
  const { revealed, readonly } = options;
  const { id, title, asked, line, failed, thread, userTurn, unread } = request;
  const shell = h.div
    .key(id)
    .class("lf-fleet-row-shell lf-fleet-request")
    .attr("data-lf-glide", id)
    .pipe((box) => (revealed ? box.onMount(RevealRequest()) : box));
  const lines = rowLines(h, {
    mark: failed
      ? "failed"
      : userTurn
        ? "waiting_me"
        : line === null
          ? "asked"
          : "idle",
    title,
    unread: { count: unread ? 1 : 0, userTurn },
    counters: userTurn ? [{ kind: "questions", text: "1", title: "1 question" }] : [],
    subtitle: requestLine(request, "Requested"),
    ts: asked,
  });
  if (thread === null) {
    return shell.children(
      h.div.class("lf-fleet-row").attr("title", title).children(lines),
    );
  }
  return shell.children(
    tooltip(
      h,
      rowPress(
        h,
        id,
        requestNeedsUser(request) || unread,
        FleetMessage.OpenAnswer({ thread }),
        lines,
        readonly,
      ),
      {
        key: `row:${id}`,
        side: "inline-end",
        name: title,
        detail: line ? [line] : [],
        disabled: readonly,
      },
    ),
  );
}

/** What waits on the user in a page, and in the window of its session's agent where its
 *  row stands for the session (`entry`), each of which opens the page at it. */
function pageMenuItems(
  h: Html.H<FleetMessage>,
  page: FleetPage,
  entry: RailEntry | null,
  popId: string,
  readonly: boolean,
) {
  const waits = entry?.standing.mark === "awaiting_user" ? entry.standing.text : null;
  const unread = dedupedUnreadThreads(page);
  const item = (
    key: string,
    glyph: string,
    text: string,
    kind: string | null,
    place: { readonly target: string | null; readonly thread: string | null },
  ) =>
    h.button
      .key(key)
      .attrs(buttonAttributes("row", "lf-fleet-pop-item"))
      .attrs({ popovertarget: popId, popovertargetaction: "hide" })
      .attr("disabled", readonly ? "" : undefined)
      .on("click", FleetMessage.SelectPage({ pageKey: page.page_key, ...place }))
      .children(
        h.span.class("lf-fleet-pop-glyph").attr("aria-hidden", "true").children(glyph),
        h.span
          .class("lf-fleet-pop-text")
          .attr("data-lf-voice", key === "awaiting_user" ? "leaf" : undefined)
          .children(text),
        kind && h.span.class("lf-fleet-pop-kind").children(kind),
      );
  if (waits === null && page.questions.length === 0 && unread.length === 0) return null;

  return h.div.class("lf-fleet-pop-body").children(
    waits !== null || page.questions.length > 0
      ? h.div.class("lf-fleet-pop-section").children(
          h.div
            .class("lf-fleet-pop-label")
            .attr("data-lf-tone", "ok")
            .children("Questions"),
          waits !== null
            ? item("awaiting_user", ">_", waits, null, {
                target: null,
                thread: null,
              })
            : null,
          page.questions.map(({ id, title, kind, target, thread }) =>
            item(
              `questions:${id}`,
              "↳",
              title || "Untitled question",
              kind === "message"
                ? "Reply"
                : kind === "update"
                  ? "Send it again"
                  : "Answer",
              { target, thread },
            ),
          ),
        )
      : null,
    unread.length > 0
      ? h.div.class("lf-fleet-pop-section").children(
          h.div
            .class("lf-fleet-pop-label")
            .attr("data-lf-tone", "accent")
            .children("Unread threads"),
          unread.map(({ id, title }) =>
            item(`thread:${id}`, "•", title || id, null, {
              target: null,
              thread: id,
            }),
          ),
        )
      : null,
  );
}

// The head of a band the user folds: its name and its count, inside Leaf's shared
// `.lf-rows-head` band so folding and open bands share one heading surface.
function bandToggle(
  h: Html.H<FleetMessage>,
  band: {
    readonly id: string;
    readonly label: string;
    readonly count: number;
    readonly open: boolean;
    readonly toggle: typeof CollapsibleSectionSchema.Type;
  },
  readonly: boolean,
) {
  return h.div
    .class("lf-rows-head")
    .attr("data-lf-glide", `band:${band.id}`)
    .children(
      h.button
        .attrs(buttonAttributes("row", "lf-fleet-band-toggle lf-disclosure-marker"))
        .attr("data-lf-band", "")
        .attr("aria-expanded", band.open ? "true" : "false")
        .attr("disabled", readonly ? "" : undefined)
        .on("click", FleetMessage.ToggleSection({ section: band.toggle }))
        .children(
          h.span.class("lf-row-main lf-fleet-band-label").children(band.label),
          h.span.class("lf-row-end lf-fleet-band-count").children(String(band.count)),
        ),
    );
}

/** A press showing `action`'s symbol, which `draw` may give a key or a ref. */
const symbolPress = (
  h: Html.H<FleetMessage>,
  className: string,
  label: string,
  { action, key, readonly }: { action: string; key: string; readonly: boolean },
  message: FleetMessage,
  draw: (press: PressButton<FleetMessage>) => PressButton<FleetMessage> = (press) =>
    press,
) =>
  actionPress(
    h,
    "symbol",
    className,
    label,
    { action, key, disabled: readonly },
    (press) =>
      draw(press.attr("disabled", readonly ? "" : undefined).on("click", message)),
  );

// The Sweep's bar over the stage: which stop of how many, the page and its question,
// whether it has left the queue since the Sweep began, and the steps out of it.
function renderSweep(
  h: Html.H<FleetMessage>,
  sweep: { readonly stops: readonly SweepStop[]; readonly index: number },
  entries: readonly RailEntry[],
  parked: ParkedMap,
  readonly: boolean,
) {
  const stop = sweep.stops[sweep.index];
  if (!stop) return null;
  const entry = entries.find(({ pages: held }) =>
    held.some((page) => page.page_key === stop.pageKey),
  );
  const words = `${stop.pageTitle} · ${stop.label}`;
  const step = (
    action: "previous" | "next" | "close",
    label: string,
    message: FleetMessage,
  ) =>
    symbolPress(
      h,
      "lf-fleet-sweep-step",
      label,
      { action, key: `sweep-${action}`, readonly },
      message,
    );
  return h.div
    .class("lf-fleet-sweep")
    .attr("role", "region")
    .attr("aria-label", "Sweep")
    .children(
      h.span
        .class("lf-fleet-sweep-count")
        .children(`${sweep.index + 1} of ${sweep.stops.length}`),
      h.span.class("lf-fleet-sweep-text").attr("title", words).children(words),
      sweepStopLeft(stop, entry)
        ? h.span
            .class("lf-fleet-sweep-left")
            .attr("data-lf-voice", "leaf")
            .children("Left queue")
        : null,
      h.div.class("lf-fleet-sweep-actions").children(
        step("previous", "Previous question", FleetMessage.StepSweep({ delta: -1 })),
        // Parking the stop's session moves on to the next stop on an unparked page
        // (`parking`).
        entry && !isParked(entry, parked)
          ? h.button
              .attrs(buttonAttributes("word", "lf-fleet-sweep-park"))
              .attr("disabled", readonly ? "" : undefined)
              .on("click", FleetMessage.TogglePark({ key: entry.key }))
              .children("Park")
          : null,
        step("next", "Next question", FleetMessage.StepSweep({ delta: 1 })),
        step("close", "End Sweep", FleetMessage.ToggleSweep()),
      ),
    );
}

/* The New session dialog: Leaf's comment field on the `launch` draft, whose Send records
 * the launch. */
function renderComposer(h: Html.H<FleetMessage>, model: FleetModel, widget: string) {
  return withKeys(
    h,
    {
      title: "In New session",
      rows: [
        {
          id: "fleet.composer.close",
          title: "Close",
          keys: ["Escape"],
          when: model.composerOpen,
          message: FleetMessage.CloseComposer(),
        },
      ],
    },
    (keys) =>
      keys
        .scope(h.dialog)
        .onMount(ComposerMount({ widget }))
        .class("lf-ui lf-fleet-composer")
        .attr("aria-label", "New session")
        .modal(model.composerOpen)
        .on("cancel", FleetMessage.CloseComposer(), { preventDefault: "always" })
        .on("close", FleetMessage.CloseComposer())
        // Closing the dialog puts the prompt's box away, and with it a Send still
        // waiting for a picture.
        .children(
          model.composerOpen &&
            WidgetField(h, {
              key: "prompt",
              props: {
                widget,
                verb: "launch",
                name: "prompt",
                label: "Prompt",
                hint: "New session…",
                sends: "start session",
              },
              onEmit: {
                Edited: ({ value }) => FleetMessage.PromptEdited({ value }),
                RequestedSend: () => FleetMessage.SendLaunch(),
              },
            }),
        ),
  );
}

const Fleet = Html.component({
  name: "lf-fleet",
  props: FleetProps,
  model: FleetModel,
  message: FleetMessage,
  reads: {
    pages: {
      provider: LivePages,
      onChange: () => FleetMessage.PagesChanged(),
    },
    threads: Threads,
    chatNews: ChatNews,
  },
}).make({
  init: ({ props }): FleetModel => ({
    addressed: addressedId(),
    selectedKey: null,
    target: null,
    thread: null,
    focusSeq: 0,
    focusSurface: "hub",
    search: "",
    railGroup: Option.getOrNull(
      Schema.decodeUnknownOption(RailGroupSchema)(props.kept?.railGroup),
    ),
    summaryShows: Option.getOrElse(
      Schema.decodeUnknownOption(SummaryShows)(props.kept?.summaryShows),
      () => "both" as const,
    ),
    summaryAt: 0,
    summaryThread: LIST,
    railHidden: props.kept?.railHidden === true,
    railOverlayOpen: false,
    quietOpen: props.kept?.quietOpen === true,
    strandedOpen: props.kept?.strandedOpen === true,
    parkedOpen: props.kept?.parkedOpen === true,
    sessionsOpen: props.kept?.sessionsOpen === true,
    popover: null,
    railOrder: {},
    railSeq: 0,
    pointerInRail: false,
    focusInRail: false,
    pointerInSummary: false,
    focusInSummary: false,
    held: null,
    glide: 0,
    parkedKeys: [],
    entered: null,
    sweep: null,
    composerOpen: false,
    revealed: null,
  }),
  update: {
    PagesChanged: ($) => {
      const { order, seq, sections, selectedKey, entries, parked, summary } = railOf($);
      const held = heldFor($.model);
      // Clear popover tracking if the row moved sections or left the tree, since
      // detached popover elements do not fire `toggle(open: false)`.
      // An entry drawn parked whose park the user kept, but whose standing moved since.
      const drawnParked = new Set($.model.parkedKeys);
      const resurfaced = entries.filter(
        (entry) =>
          drawnParked.has(entry.key) && parked[entry.key] && !isParked(entry, parked),
      );
      const step = $.evolve({
        railOrder: () => order,
        railSeq: seq,
        held: () => held && { ...held, asked: $.reads.pages ? summary() : null },
        popover: () => openPopover(sections, $.model),
        selectedKey,
        parkedKeys: () =>
          entries.filter((entry) => isParked(entry, parked)).map((entry) => entry.key),
      });
      const words = resurfacedWords(resurfaced);
      return words ? step.run(Announce.make({ words, shown: true })) : step;
    },
    SelectPage: ($, { pageKey, target, thread }) => {
      const pages = $.reads.pages ?? NO_PAGES;
      if (!pages.some((entry) => entry.page_key === pageKey)) return $.model;
      return $.evolve(showing($.model, pageKey, { target, thread, focus: true })).run(
        ShowRow.make({ key: pageKey }),
      );
    },
    ShowSummary: ($) => $.evolve(showing($.model, SUMMARY)).run(FocusSummary.make({})),
    StepPage: ($, { delta, enter }) => {
      const { visible, selectedKey, rows } = railOf($);
      const order = [
        ...rows.filter((key) => key === SUMMARY),
        ...steppingOrder(visible, selectedKey, $.model.entered),
      ];
      const at = selectedKey === null ? -1 : order.indexOf(selectedKey);
      const next = order[ListNavigation.step(at, order.length - 1, delta > 0 ? 1 : -1)];
      if (!next) return $.model;
      const step = $.evolve(showing($.model, next, { focus: enter }));
      if (!enter) return step.run(FocusRowCmd.make({ key: next }));
      return next === SUMMARY ? step.run(FocusSummary.make({})) : step;
    },
    StepRowFocus: ($, { delta }) =>
      $.evolve({}).run(
        StepRowFocusCmd.make({
          keys: railOf($).rows,
          delta,
          toFilter: $.model.search.length > 0,
        }),
      ),
    FocusRowAt: ($, { last }) => {
      const { rows } = railOf($);
      const key = last ? rows.at(-1) : rows[0];
      return key ? $.evolve({}).run(FocusRowCmd.make({ key })) : $.model;
    },
    OpenFirstMatch: ($) => {
      const { sections, entries, requests } = railOf($);
      const [first] = railRows(sections);
      if (!first) return $.model;
      const thread = requests.find(({ id }) => id === first)?.thread;
      if (thread) return $.run(OpenThread.make({ thread }));
      // A session's own row shows its first page.
      const session = entries.find(({ key }) => key === first);
      return $.evolve(
        showing($.model, session?.pages[0].page_key ?? first, { focus: true }),
      );
    },
    SetGroup: ($, { group }) =>
      $.evolve({ railGroup: group, popover: null }).run(
        keepValue($.props, "railGroup", group),
      ),
    SetSummaryShows: ($, { shows }) =>
      $.evolve({ summaryShows: shows }).run(keepValue($.props, "summaryShows", shows)),
    SummaryStood: ($, { at }) => $.evolve({ summaryAt: at }),
    SummaryThread: ($, { shown }) => $.evolve({ summaryThread: shown }),
    SetSearch: ($, { query }) => $.evolve({ search: query, popover: null }),
    // The reader looked away with the pointer still on the rail: the moves held so far
    // apply, and the rows hold again from where they now stand.
    Settle: ($, { glide }) =>
      heldFor($.model) === null
        ? $.model
        : $.evolve({
            ...holding($),
            glide: glide ? $.model.glide + 1 : $.model.glide,
          }),
    ToggleRailHidden: ($) => {
      const railHidden = !$.model.railHidden;
      // Focus goes to the control that undoes the toggle, so Fleet's keys go on
      // working where the rail took away the control or row the user was on.
      return $.evolve({
        railHidden,
        railOverlayOpen: false,
        popover: null,
      }).run(
        HtmlCommand.focus(railHidden ? ShowRailRef : HideRailRef, noop),
        keepValue($.props, "railHidden", railHidden),
      );
    },
    // The empty list's Clear search goes away as the rows come back, so the user lands
    // in the filter they cleared.
    ClearFilter: ($) =>
      $.evolve({ search: "", popover: null }).run(
        FocusSearchCmd.make({ openIfHidden: false }),
      ),
    ToggleRailOverlay: ($, { open }) =>
      $.evolve({
        ...inRail($, { railOverlayOpen: open ?? !$.model.railOverlayOpen }),
        popover: null,
      }),
    ToggleSection: ($, { section }) => {
      const name = `${section}Open` as const;
      const open = !$.model[name];
      return $.evolve({ [name]: open, popover: null }).run(
        keepValue($.props, name, open),
      );
    },
    PopoverToggled: ($, { key, open }) => {
      if (!open)
        return $.model.popover?.key === key ? $.evolve({ popover: null }) : $.model;
      const section = openSectionOf(railOf($).sections, key);
      return $.evolve({ popover: () => (section ? { key, section } : null) });
    },
    TogglePark: ($, { key }) => {
      const entry = railOf($).entries.find((each) => each.key === key);
      if (!entry) return $.model;
      const { fields, record, focus } = parking($, entry);
      const step = $.evolve(fields).run(record);
      return focus ? step.run(focus) : step;
    },
    // End session names one of the session's pages, by which Fleet's agent finds the
    // session (`scripts/end.ts`).
    EndSession: ($, { key }) => {
      const entry = railOf($).entries.find((each) => each.key === key);
      if (!entry) return $.model;
      const { title, pages } = entry;
      return $.run(
        DateRequest.make({
          subject: key,
          verb: "end",
          detail: { page_key: pages[0].page_key, title },
          says:
            pages.length > 1
              ? `Asked to end ${title} and its ${pages.length} pages`
              : `Asked to end ${title}`,
        }),
      );
    },
    ClosePage: ($, { pageKey }) => {
      const page = ($.reads.pages ?? NO_PAGES).find(
        (each) => each.page_key === pageKey,
      );
      if (!page) return $.model;
      const { title } = page;
      return $.run(
        DateRequest.make({
          subject: pageKey,
          verb: "close",
          detail: { page_key: pageKey, title },
          says: `Asked to close ${title}`,
        }),
      );
    },
    AskForPage: ($, { harness, session, name }) => {
      const subject = sessionKey({ harness, session });
      return $.run(
        DateRequest.make({
          subject,
          verb: "ask",
          detail: { harness, session, name },
          says: `Asked ${name} for a page`,
        }),
        FocusAsked.make({ subject }),
      );
    },
    RequestReady: ($, { request, asked, verb, detail, says }) =>
      $.run(
        RecordAction.make({
          verb,
          detail: { request, asked, ...detail },
          summary: says,
        }).pipe(Command.asNoop),
      ),
    ToggleSweep: ($) => {
      if ($.model.sweep) return $.evolve({ sweep: null });
      const { pages, entries, parked } = railOf($);
      const stops = sweepStops(entries, parked);
      if (stops.length === 0) return $.model;
      return $.evolve(sweepStopFields(pages, $.model, stops, 0)).run(
        ShowRow.make({ key: stops[0]!.pageKey }),
      );
    },
    StepSweep: ($, { delta }) => {
      const { sweep } = $.model;
      if (!sweep) return $.model;
      const { pages, shut } = railOf($);
      const index = nextSweepStop(sweep.stops, sweep.index, delta > 0 ? 1 : -1, shut);
      if (index === null) return $.evolve({ sweep: null });
      return $.evolve(sweepStopFields(pages, $.model, sweep.stops, index)).run(
        ShowRow.make({ key: sweep.stops[index]!.pageKey }),
      );
    },
    FocusPage: ($) => {
      const { selectedKey } = railOf($);
      if (selectedKey === null) return $.model;
      if (selectedKey === SUMMARY) return $.run(FocusSummary.make({}));
      return $.evolve(showing($.model, selectedKey, { focus: true }));
    },
    FocusHub: ($) =>
      $.evolve({ focusSurface: "hub", target: null, thread: null }).run(
        FocusHostCmd.make({ cause: "press" }),
      ),
    FocusSearch: ($) => $.evolve({}).run(FocusSearchCmd.make({ openIfHidden: true })),
    OpenOverlayForSearch: ($) =>
      $.evolve(inRail($, { railOverlayOpen: true })).run(
        FocusSearchCmd.make({ openIfHidden: false }),
      ),
    FocusChanged: ($, { surface }) => {
      if (surface === $.model.focusSurface) return $.model;
      if (surface === "hub") return $.evolve({ focusSurface: surface });
      const { visible, selectedKey } = railOf($);
      const shown = visible.find((page) => page.page_key === selectedKey);
      return $.evolve({
        focusSurface: surface,
        entered: () =>
          shown && needsAttention(shown)
            ? visible.map((page) => page.page_key)
            : $.model.entered,
        // Focus on the framed page is outside the sidebar, which also lets go of a hold
        // whose focused row was removed without a `focusout`.
        ...($.model.focusInRail ? inRail($, { focusInRail: false }) : {}),
      });
    },
    PointerInRail: ($, { inside }) => $.evolve(inRail($, { pointerInRail: inside })),
    FocusInRail: ($, { inside }) => $.evolve(inRail($, { focusInRail: inside })),
    InSummary: ($, { by, inside }) =>
      $.evolve(
        inRail(
          $,
          by === "pointer" ? { pointerInSummary: inside } : { focusInSummary: inside },
        ),
      ),
    AddressChanged: ($, { id, fromPage }) => {
      if (id === SUMMARY) return $.evolve(showing($.model, SUMMARY));
      const named = addressedPage($.reads.pages ?? NO_PAGES, id);
      return named
        ? $.evolve(showing($.model, named.page_key, { focus: fromPage }))
        : $.model;
    },
    ReturnedFromPage: ($) =>
      $.evolve({ focusSurface: "hub", target: null, thread: null }).run(
        FocusHostCmd.make({ cause: "return" }),
      ),
    // The drawer stays open behind the dialog, so closing it returns the user to New.
    OpenComposer: ($) => $.evolve({ composerOpen: true, popover: null }),
    // Closing keeps what the dialog holds, which is the draft's.
    CloseComposer: ($) => $.evolve({ composerOpen: false }),
    PromptEdited: ($, { value }) =>
      $.props.id
        ? $.run(SaveLaunchPrompt.make({ widget: $.props.id, text: value }))
        : $.model,
    SendLaunch: ($) =>
      $.props.id && $.props.state?.launch?.available
        ? $.run(ReadLaunch.make({ widget: $.props.id }))
        : $.model,
    LaunchReady: ($, { attempt, asked, prompt }) =>
      $.evolve({ composerOpen: false, revealed: attempt, search: "" }).run(
        RecordAction.make({
          verb: "launch",
          detail: { request: attempt, asked, prompt },
          summary: "Asked for a new session",
          attempt,
        }).pipe(
          Command.map((outcome) =>
            outcome === "refused" ? FleetMessage.LaunchRefused() : Component.noop,
          ),
        ),
      ),
    // A refusal gives the draft its words back, so the dialog opens again on them.
    LaunchRefused: ($) => $.evolve({ composerOpen: true, revealed: null }),
    RequestShown: ($) => $.evolve({ revealed: null }),
    OpenAnswer: ($, { thread }) => $.run(OpenThread.make({ thread })),
    DismissOverlayOrSearch: ($) => {
      if ($.model.search) return $.evolve({ search: "" });
      if ($.model.railOverlayOpen) {
        return $.evolve({ railOverlayOpen: false }).run(
          FocusHostCmd.make({ cause: "press" }),
        );
      }
      if ($.model.sweep) return $.evolve({ sweep: null });
      return $.model;
    },
  },
  // Leaving the window or hiding the tab is the reader looking away from the rail even
  // with the pointer on it, so the rows held there move; a hidden tab draws no glide.
  // Focus moving into the framed page, as a press on a row moves it with the pointer
  // still on the rail, blurs the window too but leaves the document focused (`within`).
  subscriptions: () => [
    InitialPages,
    HtmlSubscription.onWindow("blur", ({ within }) =>
      within ? undefined : FleetMessage.Settle({ glide: true }),
    ),
    HtmlSubscription.onVisibility((visible) =>
      visible ? undefined : FleetMessage.Settle({ glide: false }),
    ),
  ],
  view: (h, model) => {
    const readonly = Boolean(h.props.readonly);
    const loading = h.reads.pages === null;
    const {
      pages,
      parked,
      requests,
      order,
      ranks,
      group,
      goals,
      sections,
      visible,
      selectedKey,
      entries,
      rows,
      summary,
    } = railOf({ model, props: h.props, reads: h.reads });
    const onSummary = selectedKey === SUMMARY;
    const selected = pages.find((page) => page.page_key === selectedKey);
    const searching = model.search.trim().length > 0;
    const popoverKey = openPopover(sections, model)?.key ?? null;
    const popoverOpen = popoverKey !== null;
    const questions = sweepStops(entries, parked).length;

    // Fleet's stepping keys don't reach into a framed page, nor into the summary, where
    // the arrows scroll.
    const inSummary = onSummary && model.focusSurface === "page";
    const fleetKeys: DrawnKeys<FleetMessage> = {
      title: "In Fleet",
      at: "host",
      rows: [
        {
          id: "fleet.next",
          title: "Next page",
          keys: ["j", "ArrowDown"],
          repeat: true,
          travels: true,
          when: visible.length > 0 && !popoverOpen && !inSummary,
          message: FleetMessage.StepPage({ delta: 1, enter: false }),
        },
        {
          id: "fleet.previous",
          title: "Previous page",
          keys: ["k", "ArrowUp"],
          repeat: true,
          travels: true,
          when: visible.length > 0 && !popoverOpen && !inSummary,
          message: FleetMessage.StepPage({ delta: -1, enter: false }),
        },
        {
          id: "fleet.sidebar",
          title: model.railHidden ? "Show sidebar" : "Hide sidebar",
          keys: ["f"],
          when: true,
          message: FleetMessage.ToggleRailHidden(),
        },
        {
          id: "fleet.filter",
          title: "Find a page",
          keys: ["/"],
          when: true,
          message: FleetMessage.FocusSearch(),
        },
        {
          id: "fleet.sweep",
          title: model.sweep ? "End Sweep" : "Sweep questions",
          keys: ["s"],
          travels: true,
          // A Sweep stops at each question the Questions total counts.
          when: model.sweep !== null || questions > 0,
          message: FleetMessage.ToggleSweep(),
        },
        {
          id: "fleet.focus-page",
          title: "Focus framed page",
          keys: ["Enter"],
          itself: true,
          when: selectedKey !== null && model.focusSurface === "hub" && !popoverOpen,
          message: FleetMessage.FocusPage(),
        },
        {
          id: "fleet.dismiss",
          title: model.search
            ? "Clear search"
            : model.railOverlayOpen
              ? "Close sidebar overlay"
              : model.sweep
                ? "End Sweep"
                : "Clear search or close sidebar overlay",
          keys: ["Escape"],
          when:
            !popoverOpen &&
            (model.railOverlayOpen || model.search.length > 0 || model.sweep !== null),
          message: FleetMessage.DismissOverlayOrSearch(),
        },
      ],
    };

    // On a row, ArrowDown and ArrowUp move focus along the rail as `j` and `k` do, but
    // open no page, and ArrowRight on the shown page's row steps into the page.
    const listKeys: DrawnKeys<FleetMessage> = {
      title: "In Fleet’s list",
      rows: [
        {
          id: "fleet.row.next",
          title: "Next row",
          keys: ["ArrowDown"],
          repeat: true,
          when: rows.length > 0 && !popoverOpen,
          message: FleetMessage.StepRowFocus({ delta: 1 }),
        },
        {
          id: "fleet.row.previous",
          title: "Previous row",
          keys: ["ArrowUp"],
          repeat: true,
          when: rows.length > 0 && !popoverOpen,
          message: FleetMessage.StepRowFocus({ delta: -1 }),
        },
      ],
    };
    // The shown page's row carries a scope of its own, drawn around the whole list so
    // the row keeps its node as the shown page changes.
    const shownRowKeys: DrawnKeys<FleetMessage> = {
      title: "On the shown page’s row",
      rows: [
        {
          id: "fleet.row.enter-page",
          title: "Focus framed page",
          keys: ["ArrowRight"],
          itself: true,
          when: model.focusSurface === "hub" && !popoverOpen,
          message: FleetMessage.FocusPage(),
        },
      ],
    };

    // The filter's keys stand on its field, where Enter and the arrows come before the
    // keys its text claims, and on its box, so Escape there leaves the filter too.
    const filterKeys: DrawnKeys<FleetMessage> = {
      title: "In Fleet’s search",
      rows: [
        {
          id: "fleet.filter.open",
          title: "Open first match",
          keys: ["Enter"],
          travels: true,
          when: rows.length > 0,
          message: FleetMessage.OpenFirstMatch(),
        },
        {
          id: "fleet.filter.first",
          title: "To the first row",
          keys: ["ArrowDown"],
          travels: true,
          when: rows.length > 0,
          message: FleetMessage.FocusRowAt({ last: false }),
        },
        {
          id: "fleet.filter.last",
          title: "To the last row",
          keys: ["ArrowUp"],
          travels: true,
          when: rows.length > 0,
          message: FleetMessage.FocusRowAt({ last: true }),
        },
        {
          id: "fleet.filter.escape",
          title: model.search
            ? "Clear search"
            : model.railOverlayOpen
              ? "Close sidebar overlay"
              : "Leave search",
          keys: ["Escape"],
          when: true,
          message: model.search
            ? FleetMessage.SetSearch({ query: "" })
            : model.railOverlayOpen
              ? FleetMessage.DismissOverlayOrSearch()
              : FleetMessage.FocusHub(),
        },
      ],
    };

    const iconNodes = readonly
      ? []
      : (h.props.children ?? []).filter(
          (child) => typeof child !== "string" && child.tag === "lf-icon",
        );
    const hasSeat = iconNodes.length > 0;
    const listEmpty = loading
      ? "Loading pages…"
      : searching
        ? "Nothing matches."
        : "No other live pages.";

    const drawSummaryRow = (shownRow: WidgetKeys) => {
      const row = h.button
        .ref(RowRef.at(SUMMARY))
        .attrs(buttonAttributes("row", "lf-fleet-row"))
        .attr("data-lf-pill", "")
        .attr("disabled", readonly ? "" : undefined)
        .attr(
          "data-lf-soft",
          onSummary && model.focusSurface === "page" ? "" : undefined,
        )
        .attr("aria-current", onSummary ? "page" : undefined)
        .on("click", FleetMessage.ShowSummary())
        .children(
          h.span
            .class("lf-fleet-row-main")
            .children(
              symbolSvg(h, "summary", "lf-fleet-summary-icon"),
              h.span.class("lf-fleet-row-title").children("Summary"),
              threadsForYou(h, h.reads.chatNews),
              questions > 0
                ? h.span
                    .class("lf-fleet-summary-count")
                    .attr("role", "img")
                    .attr("aria-label", counted(questions, "question"))
                    .children(String(questions))
                : null,
            ),
        );
      return h.div
        .key(SUMMARY)
        .class("lf-fleet-row-shell lf-fleet-summary-row")
        .attr("data-lf-active", onSummary ? "1" : "0")
        .children(onSummary ? shownRow.scope(row) : row);
    };

    const drawBand = (section: RailSection, shownRow: WidgetKeys) => {
      const rowOptions = {
        selectedKey,
        focusSurface: model.focusSurface,
        group,
        popoverKey,
        readonly,
        shownRow,
        requests: requests.filter(
          (request) => !requestJoins(request, heldFor(model)?.requests ?? null),
        ),
        running: runningSessions(h.props),
      };
      const drawEntry = (entry: RailEntry) => {
        const entryParked = isParked(entry, parked);
        const band = order[entry.key]?.band ?? entry.band;
        const options = {
          ...rowOptions,
          held:
            group !== "repo" &&
            !entryParked &&
            !entry.pages.some((page) => page.page_key === selectedKey) &&
            isHeld(entry, order),
          parked: entryParked,
          showInlineUnpark: section.showInlineUnpark,
          reason:
            group !== "repo" &&
            !entryParked &&
            (band === "needs_attention" || band === "unread")
              ? (agentReason(
                  entry.key,
                  ranks,
                  heldFor(model)?.waiting[entry.key] ?? entry.waiting,
                ) ?? waitingTitle(entry.pages))
              : null,
        };
        return entry.pages.length > 1
          ? renderSession(h, entry, options)
          : [renderPageRow(h, entry.pages[0], { entry, options }, rowOptions)];
      };
      return h.div
        .key(section.id)
        .class("lf-fleet-band lf-rows-group")
        .children(
          section.fold
            ? bandToggle(h, { ...section, ...section.fold }, readonly)
            : h.div
                .class("lf-rows-head lf-fleet-band-head")
                .attr("data-lf-glide", `band:${section.id}`)
                .children(
                  h.span
                    .class("lf-row-main lf-fleet-band-label")
                    .children(section.label),
                  h.span
                    .class("lf-row-end lf-fleet-band-count")
                    .children(String(section.requests.length + section.entries.length)),
                ),
          section.open || section.drawn.length > 0
            ? h.div.class("lf-fleet-band-rows").children(
                section.requests.map((request) => {
                  const started = rowOptions.running.find(
                    ({ session }) => session === request.session,
                  );
                  return started
                    ? renderUnpaged(h, started, rowOptions, request)
                    : renderRequest(h, request, {
                        revealed: model.revealed === request.id,
                        readonly,
                      });
                }),
                section.drawn.flatMap(drawEntry),
                section.open
                  ? section.sessions.map((session) =>
                      renderUnpaged(h, session, rowOptions),
                    )
                  : null,
              )
            : null,
        );
    };

    const drawRail = (keys: WidgetKeys) =>
      h.aside
        .class("lf-fleet-rail")
        .attr("aria-label", "Fleet pages")
        .on("pointerenter", ({ pointerType }) =>
          pointerType === "touch"
            ? undefined
            : FleetMessage.PointerInRail({ inside: true }),
        )
        .on("pointerleave", ({ pointerType }) =>
          pointerType === "touch"
            ? undefined
            : FleetMessage.PointerInRail({ inside: false }),
        )
        .on("focusin", ({ within }) =>
          within ? undefined : FleetMessage.FocusInRail({ inside: true }),
        )
        .on("focusout", ({ within }) =>
          within ? undefined : FleetMessage.FocusInRail({ inside: false }),
        )
        .children(
          h.div.class("lf-fleet-rail-head").children(
            symbolPress(
              h,
              "lf-fleet-rail-close",
              "Close sidebar",
              { action: "close", key: "rail-close", readonly },
              FleetMessage.ToggleRailOverlay({ open: false }),
            ),
            symbolPress(
              h,
              "lf-fleet-rail-toggle",
              "Hide sidebar",
              { action: "sidebar", key: "rail-hide", readonly },
              FleetMessage.ToggleRailHidden(),
              (press) => keys.control(press, "fleet.sidebar").ref(HideRailRef),
            ),
            h.div
              .class("lf-fleet-name")
              .children(
                hasSeat ? null : h.span.class("lf-fleet-brand").children("Fleet"),
                h.span
                  .class("lf-fleet-total")
                  .children(loading ? "" : String(pages.length)),
              ),
            radioGroup(h, {
              className: "lf-fleet-group",
              label: "Group pages",
              items: goals.length
                ? GROUP_ITEMS
                : GROUP_ITEMS.filter(({ id }) => id !== "goal"),
              optionClass: "lf-fleet-group-btn",
              value: (item) => item.id,
              checked: (item) => item.id === group,
              disabled: readonly,
              onPick: (item) => FleetMessage.SetGroup({ group: item.id }),
              render: (button, item) => button.children(item.label),
            }),
          ),
          // The filter and the New session button share the row under the head,
          // which the seat and the grouping fill.
          h.div.class("lf-fleet-tools").children(
            withKeys(h, filterKeys, (filtering) =>
              filtering
                .scope(h.div)
                .class("lf-fleet-search-wrap")
                .children(
                  searchFieldView(h, SEARCH_MARKS, {
                    value: model.search,
                    input: (input) =>
                      keys
                        .control(filtering.scope(input), "fleet.filter")
                        .ref(SearchRef)
                        .value(model.search)
                        .attr("disabled", readonly ? "" : undefined)
                        .on("input", ({ value }) =>
                          FleetMessage.SetSearch({ query: value }),
                        ),
                    onClear: FleetMessage.SetSearch({ query: "" }),
                  }),
                ),
            ),
            h.button
              .attrs(buttonAttributes("word", "lf-fleet-new"))
              .attr("aria-haspopup", "dialog")
              .attr("aria-label", "New session")
              .attr("disabled", readonly ? "" : undefined)
              .on("click", FleetMessage.OpenComposer())
              .children(symbolSvg(h, "add", "lf-action-symbol"), "New"),
          ),
          withKeys(h, shownRowKeys, (shownRow) =>
            withKeys(h, listKeys, (listing) =>
              listing
                .scope(h.div)
                .class("lf-fleet-list")
                .pipe(asReadingRegion({ name: "fleet-pages" }))
                .children(
                  rows.includes(SUMMARY) ? drawSummaryRow(shownRow) : null,
                  // Where no page or request stands, the notice says so above the
                  // sessions holding no page, the one band left.
                  sections.every(
                    (section) =>
                      section.entries.length === 0 && section.requests.length === 0,
                  )
                    ? h.div
                        .class("lf-fleet-list-empty")
                        .attr("data-lf-voice", "leaf")
                        .children(
                          h.p.class("lf-rows-empty").children(listEmpty),
                          searching
                            ? h.button
                                .attrs(
                                  buttonAttributes("inline", "lf-fleet-clear-filter"),
                                )
                                .attr("disabled", readonly ? "" : undefined)
                                .on("click", FleetMessage.ClearFilter())
                                .children("Clear search")
                            : null,
                        )
                    : null,
                  sections.map((section) => drawBand(section, shownRow)),
                ),
            ),
          ),
        )
        .pipe((box) =>
          readonly
            ? box
            : box.onMount(
                GlideRows({
                  order: [
                    ...rows.filter((key) => key === SUMMARY),
                    ...sections.flatMap(({ id, requests: asked, drawn }) => [
                      ...asked.map((request) => `${id}/${request.id}`),
                      ...drawn.flatMap(entryRows),
                    ]),
                  ].join(" "),
                  glide: model.glide,
                }),
              ),
        );

    return withKeys(h, fleetKeys, (keys) =>
      drawRoot(h, (root) =>
        root
          .ref(HostRef)
          .attr("tabindex", "-1")
          // Fleet's keys answer from the page's arrival, as the user works the page
          // through them; a Fleet shown inside another page takes no focus.
          .attr("autofocus", readonly ? undefined : "")
          .attr("data-lf-focus-surface", model.focusSurface)
          .attr("data-lf-has-seat", hasSeat ? "1" : undefined)
          .attr("data-lf-rail-hidden", model.railHidden ? "1" : "0")
          .attr("data-lf-rail-overlay", model.railOverlayOpen ? "1" : "0")
          .children(
            h.div
              .class("lf-fleet-shell")
              .attr("data-lf-gen", "1")
              .children(
                hasSeat
                  ? h.div
                      .class("lf-fleet-seat")
                      .attr("data-lf-authored", "")
                      .children(drawSource(h, iconNodes))
                  : null,
                h.div
                  .class("lf-fleet-backdrop")
                  .attr("aria-hidden", "true")
                  .on("click", FleetMessage.ToggleRailOverlay({ open: false })),
                drawRail(keys),
                readonly || !h.props.id ? null : renderComposer(h, model, h.props.id),
                h.div.class("lf-fleet-stage-col").children(
                  h.div.class("lf-fleet-ribbon").children(
                    symbolPress(
                      h,
                      "lf-fleet-show-rail",
                      "Show sidebar",
                      { action: "sidebar", key: "rail-show", readonly },
                      FleetMessage.ToggleRailHidden(),
                      (press) => keys.control(press, "fleet.sidebar").ref(ShowRailRef),
                    ),
                    h.button
                      .attrs(buttonAttributes("word", "lf-fleet-ribbon-trigger"))
                      .attr("aria-expanded", model.railOverlayOpen ? "true" : "false")
                      .attr("disabled", readonly ? "" : undefined)
                      .on("click", FleetMessage.ToggleRailOverlay({ open: null }))
                      .children(
                        h.span
                          .class("lf-fleet-ribbon-name")
                          .children(
                            onSummary
                              ? "Summary"
                              : selected
                                ? selected.title
                                : loading
                                  ? "Fleet"
                                  : `Fleet (${pages.length})`,
                          ),
                        h.span.attr("aria-hidden", "true").children(" ▾"),
                      ),
                    // What waits on the user across the rail the bar stands for.
                    questions > 0
                      ? h.span
                          .class("lf-badge-count")
                          .attr("data-lf-turn", "user")
                          .attr("title", counted(questions, "question"))
                          .children(String(questions))
                      : null,
                    visible.length > 1
                      ? h.div
                          .class("lf-fleet-nav-pair")
                          .children(
                            symbolPress(
                              h,
                              "lf-fleet-step-btn",
                              "Previous page",
                              { action: "previous", key: "step-prev", readonly },
                              FleetMessage.StepPage({ delta: -1, enter: true }),
                            ),
                            symbolPress(
                              h,
                              "lf-fleet-step-btn",
                              "Next page",
                              { action: "next", key: "step-next", readonly },
                              FleetMessage.StepPage({ delta: 1, enter: true }),
                            ),
                          )
                      : null,
                  ),
                  model.sweep
                    ? renderSweep(h, model.sweep, entries, parked, readonly)
                    : null,
                  // Keyed, so the Sweep's strip coming and going above it keeps the
                  // loaded pages.
                  h.div
                    .key("stage")
                    .class("lf-fleet-stage-wrap")
                    .children(
                      h.span.key("main").attr("hidden", "").attrs(mainMarks),
                      readonly
                        ? null
                        : h.div.class("lf-fleet-stage").onMount(
                            StageMount({
                              pageKey: selectedKey,
                              title: selected?.title ?? "",
                              url: selected?.url ?? "",
                              target: model.target,
                              thread: model.thread,
                              isGone: selected?.activity.presence === "gone",
                              focusSeq: model.focusSeq,
                            }),
                          ),
                      onSummary && !readonly && h.props.id
                        ? h.div
                            .key("summary")
                            .class("lf-fleet-stage")
                            .on("pointerenter", ({ pointerType }) =>
                              pointerType === "touch"
                                ? undefined
                                : FleetMessage.InSummary({
                                    by: "pointer",
                                    inside: true,
                                  }),
                            )
                            .on("pointerleave", ({ pointerType }) =>
                              pointerType === "touch"
                                ? undefined
                                : FleetMessage.InSummary({
                                    by: "pointer",
                                    inside: false,
                                  }),
                            )
                            .on("focusin", ({ within }) =>
                              within
                                ? undefined
                                : FleetMessage.InSummary({ by: "focus", inside: true }),
                            )
                            .on("focusout", ({ within }) =>
                              within
                                ? undefined
                                : FleetMessage.InSummary({
                                    by: "focus",
                                    inside: false,
                                  }),
                            )
                            .children(
                              Summary(h, {
                                key: "summary",
                                props: {
                                  widget: h.props.id,
                                  source: h.props.order?.origin?.source ?? null,
                                  goals: loading ? null : summary(),
                                  shows: model.summaryShows,
                                  at: model.summaryAt,
                                  thread: model.summaryThread,
                                  held: inEntries(model),
                                  glide: model.glide,
                                },
                                onEmit: {
                                  Opened: (question) =>
                                    FleetMessage.SelectPage(question),
                                  Shows: ({ shows }) =>
                                    FleetMessage.SetSummaryShows({ shows }),
                                  Stood: ({ at }) => FleetMessage.SummaryStood({ at }),
                                  ShowedThread: ({ shown }) =>
                                    FleetMessage.SummaryThread({ shown }),
                                  Outdated: () => FleetMessage.Settle({ glide: true }),
                                },
                              }),
                            )
                        : null,
                      selectedKey === null && !loading
                        ? h.div
                            .class("lf-fleet-stage-empty")
                            .children(
                              h.p
                                .class("lf-fleet-stage-empty-title")
                                .children("No other live pages"),
                            )
                        : null,
                    ),
                ),
              ),
          ),
      ),
    );
  },
});

export default defineWidget("lf-fleet", Fleet, { kept: [...KEPT_KEYS] });
