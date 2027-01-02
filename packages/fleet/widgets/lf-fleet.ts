/* `<lf-fleet>`: experimental live-pages rail and framed viewer.
 *
 * Reads this machine's other live pages reactively from `LivePages` (zero extra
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
 * Summary, the rail's first row, shows where each of the user's goals stands and a chat
 * with Fleet's agent beside it, in the stage in place of a page (`summary.ts`). It asks
 * nothing, since the strip takes the user to whatever waits. It is no page and no
 * session, so the agent's order passes it over, and it stands wherever a page's key could
 * (`SUMMARY`).
 *
 * State boundaries:
 * - What the user puts off (`defer`, by what waits) records quietly, so it survives tab
 *   closes, syncs across browsers reaching this machine's Fleet server, undoes with ⌘Z,
 *   and never creates agent attention when a session claims the page.
 * - Rail fold/section-open toggles live in `Kept` (tab-local across reloads).
 * - The agent's order arrives as the `order` input (`fleet-order` data), so every tab
 *   of the page draws the same one.
 * - Selection, search filter, overlay drawer, popover target, rail order, and
 *   what the reader saw on entering the sidebar (`held`, `model.ts` "Rail order") live
 *   in component `Model`. The address names the shown page (`stage.ts`), and arrival
 *   shows the page it names (`addressed`), else the rail's first. From then on
 *   `selectedKey` changes only as the user moves: a page leaves the list while its
 *   server restarts, and the user may be writing in it.
 * - Rows hold their places while the reader may be about to press one (`inEntries`):
 *   while the pointer is in the sidebar or its drawer is open, and for a moment after
 *   focus moves there (`KeysRest`), until they leave the window or hide the tab. Focus alone holds
 *   nothing, since it goes with its row and can rest there for hours. The rows that move
 *   as they leave glide (`GlideRows`). A press on
 *   a row or an arrow moves focus into the framed page, and the rows go on holding
 *   while the pointer stays on the sidebar.
 *
 * A page that waits on the user has a strip over it (`renderLine`), which takes them from
 * one thing that waits to the next (`model.ts`, `waitingLine`) without a trip to the
 * list. Next (`s`) stands first in it once the user has answered what the strip names, or
 * put it off with Not now, at the other end. So nothing that puts a question off stands
 * where the last press did, and a press made twice leaves the next question alone. The
 * strip stands while something waits on the page or did as the user came to it (`at`),
 * and on no other page.
 * Summary always has it, since its counts go nowhere.
 * It is no mode: nothing starts or ends it, and the list, `j`/`k` and Back work
 * as they do without it.
 *
 * New session is one box for the user's words (`launch-box.ts`): the session it starts
 * reads a repository and a branch from them, and a harness or a model where the user
 * picked none from the box's ⋯. A launch the user is
 * writing there is Leaf's draft for the `launch` verb, so Escape, a press outside the box,
 * a reload and a revision all keep it. Sending records the `launch` action as that
 * draft's generation, which empties the box once the log takes it and gives the words back
 * if it refuses them. Images pasted into the prompt upload as the page's media, as in a
 * comment, and the launcher gives the session each file's path (`scripts/launch.ts`). The
 * verb `runs` `scripts/new-session.ts`, so the session starts on the press, whatever
 * Fleet's agent is doing, with a page holding the user's words, and the request's row
 * stands until that page's row takes its place (`fleetRequests`). End session, in a
 * session's `···`, saying how many pages it takes where the session holds several,
 * and the × on a finished session's row record the `end` action naming the session. That
 * verb `runs` `scripts/end.ts`, which ends the session in its harness at once, and the row
 * left in its place offers Reopen, which records `end` again with `reopen`. No confirmation precedes the press, since the row says first what work isn't
 * committed, pushed or merged, ending deletes none of it, and each harness keeps an ended
 * session's conversation. Close page, in the `···` of each page beneath its session's row,
 * records the `close` action naming that page: Fleet's agent asks the session holding it
 * to close it.
 *
 * The machine's running agent sessions that hold no page Fleet lists come from the
 * `fleet-sessions` data that `scripts/sessions.ts` keeps from each harness's own list,
 * each as a session's row with nothing beneath (`unpagedEntries`). Where the list says
 * what a session is doing, its row has the mark and the place a page's row would have for
 * that. The rest stand in Sessions without a page, a band folded at the foot of the
 * sidebar, after those Fleet ended, each with its Reopen, which its head then names too.
 * Ask for a
 * page, which stands on the row where other rows show their `···`, records the `ask`
 * action naming the session, which asks for the agent's attention as Close page does:
 * Fleet's agent messages that session to open a page.
 *
 * Each of these shows in the rail (`model.ts`, "What the user asks"). A press on a
 * listed page or session shows its result there at once, "Ending", "Close
 * requested" or "Page requested" on its row, and moves neither the list nor its filter,
 * since the user may be working down it. The agent's answer shows there too, and the
 * row's `···` opens it, or a press on the row where its session has no page. One that
 * needs the user has a row of its own instead. A launch has no such place, so its row
 * draws at once, and the list clears its filter and scrolls to it (`revealed`) as Send
 * closes the dialog; a refusal opens the dialog again on the words. The `answers` input
 * (`fleet-answers` data) says how each request was answered, a launch or an end by the
 * script that carries it out and any other by Fleet's agent (`scripts/answer.ts`), and a
 * row whose answer names a thread opens that thread. The verb's state keeps each request
 * apart, by the id it carries.
 *
 * A page the user picks opens with focus in it: a press on its row, on its session's
 * row, or on a question or thread its `···` menu lists, or Enter in the filter, which
 * opens the first match. The rail's `j`/`k` open the next or previous page and leave
 * focus on its row, so the next press steps on down the list. Fleet's keys don't reach
 * into the framed page, and Escape there returns the user to Fleet once nothing in the
 * page holds focus (`runtime/base/embed-host.ts`). On a row, a session's own included,
 * ArrowDown/ArrowUp move focus without opening its page, ArrowUp from the first row
 * returns to a filter holding words, and ArrowRight on the shown row enters the framed
 * page. In the filter, ArrowDown/ArrowUp jump to the first or last row.
 *
 * While the filter holds words, the last row asks Fleet's chat with them (`AskChat`), since
 * what the user remembers of the work is often in no title Fleet holds. Enter reaches it
 * where nothing matches. The filter also finds pages that have ended, by every title
 * they had (the `pages` of `fleet-sessions`), and opening one starts its server again
 * (`scripts/serve.ts`). */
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
  Queue,
  Renderer,
  Schema,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
  type View,
} from "/vendor/effect-ui.js";
import {
  asReadingRegion,
  type WidgetComponent,
  Draft,
  type RenderedKeys,
  renderHost,
  renderSource,
  Focus,
  InputReading,
  Kept,
  LivePages as SharedLivePages,
  scrollIntoView,
  widgetContract,
  type WidgetKeys,
  withKeys,
  OpenThread,
  readThreads,
  ThreadAction,
  backgroundFlash,
} from "/runtime/leaf.js";
import type {
  DataFleetAnswers,
  DataFleetOrder,
  DataFleetSessions,
  LfFleet,
} from "../registry.js";
import {
  buttonView,
  type PressButton,
  buttonAttributes,
  searchFieldMarks,
  searchFieldView,
} from "/runtime/lib/controls.js";
import { noop } from "/runtime/lib/effect-helpers.js";
import { onPressOutside } from "/runtime/lib/press-outside.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import { TitleWhereCut, tooltip } from "/runtime/lib/tooltip.js";
import { counted, signedCount } from "/runtime/lib/text-format.js";
import {
  addressedPage,
  type AgentOrder,
  agentOrder,
  agentGoals,
  agentReason,
  asSeen,
  buildRailSections,
  dedupedUnreadThreads,
  entryPlaceParts,
  entryRows,
  type FleetPage,
  type FleetRequest,
  fleetRequests,
  leftAs,
  atStake,
  isGone,
  launchedSessions,
  isHeld,
  isPutOff,
  type FleetSession,
  matching,
  type KnownPage,
  repoLocation,
  needsAttention,
  newsIn,
  nextInLine,
  normalizePages,
  pageMetaParts,
  type PriorityCounter,
  priorityCounters,
  type RailEntry,
  railEntries,
  readPutOff,
  railRows,
  type RailSection,
  requestJoins,
  type RowSubtitle,
  rowSubtitle,
  sessionName,
  unpagedEntries,
  rowTooltipDetail,
  type WorkStatus,
  type StatusMark,
  sectionRows,
  sessionKey,
  sessionPlace,
  steppingOrder,
  stillOff,
  SUMMARY,
  summaryGoals,
  syncRailOrder,
  type ThreadStatuses,
  type Unread,
  unreadIn,
  visiblePagesInSections,
  type PutOff,
  type Waits,
  waitingLine,
  waitingTitle,
  waitsOn,
} from "./model.js";
import { bandToggle } from "./bands.js";
import { GlideRows } from "./glide.js";
import { Harness, LaunchBox, LaunchChoice } from "./launch-box.js";
import { usualHarness } from "./listing.js";
import { ChatNews } from "./messages.js";
import { addressedId, type FocusSurface, makeStageMount } from "./stage.js";
import { statusMark, threadsForYou, waitingMarks } from "./marks.js";
import { Summary, SummaryShows } from "./summary.js";

export const LivePages = UiAtom.share(
  Atom.make((get) => {
    const pages = get(SharedLivePages.atom);
    return pages === null ? null : normalizePages(pages, location);
  }),
  { name: "Fleet.livePages" },
);

const NO_PAGES: readonly FleetPage[] = [];

// The row that asks Fleet's chat with the words in the filter, by its `RowRef` key.
const ASK = "ask";

/** How the page's threads stand, for the ones that answer a request. */
export const Threads = UiAtom.share(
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

const RailBandSchema = Schema.Literals([
  "new",
  "needs_attention",
  "unread",
  "working",
  "finished",
  "stranded",
  "quiet",
  "sessions",
  "since",
]);
const RailSlotSchema = Schema.Struct({
  band: RailBandSchema,
  seq: Schema.Number,
});
/** The rail as the reader found it on coming among the entries (`inEntries`), which keeps
 *  every place while they stay, with the `entries` come since. */
type Held = Readonly<{
  entries: readonly RailEntry[];
  /** The keys of the entries that stood in Not now. */
  putOff: readonly string[];
  requests: readonly FleetRequest[];
  ranks: AgentOrder;
}>;
const ReadingSchema = Schema.declare(
  (value): value is Pick<RailReading, "props" | "reads"> => value instanceof Object,
);
const HeldSchema = Schema.declare((value): value is Held => value instanceof Object);
const FocusSurfaceSchema = Schema.Literals(["hub", "page"]);
// A request of Fleet's agent about one page or session, made from a press.
const RequestSpec = Schema.Union([
  Schema.Struct({
    verb: Schema.Literal("close"),
    detail: Schema.Struct({ page_key: Schema.String, title: Schema.String }),
  }),
  Schema.Struct({
    verb: Schema.Literal("end"),
    detail: Schema.Struct({
      session: Schema.String,
      title: Schema.String,
      reopen: Schema.optionalKey(Schema.Literal(true)),
    }),
  }),
  Schema.Struct({
    verb: Schema.Literal("ask"),
    detail: Schema.Struct({
      harness: Harness,
      session: Schema.String,
      name: Schema.String,
    }),
  }),
]);
const RequestFields = {
  spec: RequestSpec,
  says: Schema.String,
};
const CollapsibleSectionSchema = Schema.Literals([
  "finished",
  "quiet",
  "stranded",
  "putOff",
  "sessions",
]);
const FleetKeptSchema = Schema.Struct({
  railHidden: Schema.Boolean,
  summaryShows: SummaryShows,
  // The thread the summary's chat last showed, or null for its list (`messages.ts`).
  summaryThread: Schema.NullOr(Schema.String),
  finishedOpen: Schema.Boolean,
  quietOpen: Schema.Boolean,
  strandedOpen: Schema.Boolean,
  putOffOpen: Schema.Boolean,
  sessionsOpen: Schema.Boolean,
});
type FleetKeptState = typeof FleetKeptSchema.Type;
export const FleetKept = Kept.atom({
  key: "fleet",
  schema: FleetKeptSchema,
  defaultValue: (): FleetKeptState => ({
    railHidden: false,
    summaryShows: "both",
    summaryThread: null,
    finishedOpen: true,
    quietOpen: false,
    strandedOpen: false,
    putOffOpen: false,
    sessionsOpen: false,
  }),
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
  // The words Find filters by, null while it is shut.
  search: Schema.NullOr(Schema.String),
  summaryAt: Schema.Number,
  railOverlayOpen: Schema.Boolean,
  // The row whose menu is open, the section that drew it then, and what Fleet read then,
  // which the rail draws from while the menu is open, so nothing in it moves.
  popover: Schema.NullOr(
    Schema.Struct({ key: Schema.String, section: Schema.String, at: ReadingSchema }),
  ),
  railOrder: Schema.Record(Schema.String, RailSlotSchema),
  railSeq: Schema.Number,
  pointerInRail: Schema.Boolean,
  // Whether focus has just moved in the sidebar, and how many times it has.
  keysInRail: Schema.Boolean,
  keysSeq: Schema.Number,
  // Whether the reader has left the window or hidden the tab.
  away: Schema.Boolean,
  held: Schema.NullOr(HeldSchema),
  glide: Schema.Number,
  // The visible pages in order as the reader went into the shown one while it needed
  // them (`steppingOrder`), until another is shown.
  entered: Schema.NullOr(Schema.Array(Schema.String)),
  // What the strip stands on (`Waits.key`), once the user has come to it, until another
  // page or question is shown.
  at: Schema.NullOr(Schema.String),
  composerOpen: Schema.Boolean,
  // The id of the launch the user just made, until the list has scrolled to its row.
  revealed: Schema.NullOr(Schema.String),
});

type FleetModel = typeof FleetModel.Type;

const { props: fleetProps, RecordAction } = widgetContract<LfFleet>();
const FleetProps = Schema.Struct({
  ...fleetProps,
  order: Schema.optional(InputReading<DataFleetOrder>()),
  answers: Schema.optional(InputReading<DataFleetAnswers>()),
  sessions: Schema.optional(InputReading<DataFleetSessions>()),
});

type FleetProps = typeof FleetProps.Type;
export type FleetState = NonNullable<FleetProps["state"]>;

const FleetMessage = UiSchema.TaggedEnum({
  PagesChanged: {},
  SelectPage: {
    pageKey: Schema.String,
    target: Schema.NullOr(Schema.String),
    thread: Schema.NullOr(Schema.String),
  },
  StepPage: { delta: Schema.Number, enter: Schema.Boolean },
  ShowSummary: {},
  ServeEnded: { key: Schema.String, page: Schema.String },
  AskChat: {},
  StepRowFocus: { delta: Schema.Number },
  FocusRowAt: { last: Schema.Boolean },
  OpenFirstMatch: {},
  SetSummaryShows: { shows: SummaryShows },
  SummaryStood: { at: Schema.Number },
  SummaryThread: { shown: Schema.NullOr(Schema.String) },
  SetSearch: { query: Schema.String },
  ClearedSearch: {},
  LookedAway: { away: Schema.Boolean },
  ToggleRailHidden: {},
  ToggleRailOverlay: { open: Schema.NullOr(Schema.Boolean) },
  ToggleSection: { section: CollapsibleSectionSchema },
  PopoverToggled: { key: Schema.String, open: Schema.Boolean },
  EndSession: { key: Schema.String },
  Reopen: { session: Schema.String, title: Schema.String },
  ClosePage: { pageKey: Schema.String },
  AskForPage: { harness: Harness, session: Schema.String, name: Schema.String },
  RequestReady: { request: Schema.String, asked: Schema.String, ...RequestFields },
  GoOn: {},
  PutOff: {},
  CatchUp: {},
  FocusPage: {},
  FocusSearch: {},
  ToggledFind: {},
  OpenOverlayForSearch: {},
  FocusChanged: { surface: FocusSurfaceSchema },
  PointerInRail: { inside: Schema.Boolean },
  KeysInRail: { inside: Schema.Boolean },
  KeysRested: { seq: Schema.Number, row: Schema.NullOr(Schema.String) },
  ReturnedFromPage: {},
  AddressChanged: { id: Schema.String, fromPage: Schema.Boolean },
  DismissOverlayOrSearch: {},
  OpenComposer: {},
  CloseComposer: {},
  SendLaunch: {
    prompt: Schema.String,
    attempt: Schema.String,
    choice: LaunchChoice,
  },
  LaunchReady: {
    attempt: Schema.String,
    asked: Schema.String,
    prompt: Schema.String,
    choice: LaunchChoice,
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
const focusSummary = () =>
  Focus.make({
    ref: HostRef,
    selector: ".lf-fleet-summary",
    cause: "move",
  });

const focusHost = (cause: "move" | "return" | "press") =>
  Focus.make({ ref: HostRef, cause });

const focusRow = (key: string) => [
  HtmlCommand.focus(RowRef.at(key), noop),
  HtmlCommand.scrollIntoView(RowRef.at(key), noop, { block: "nearest" }),
];

// Shows the row of a page the user picked elsewhere, as by the strip.
const showRow = (key: string) =>
  HtmlCommand.scrollIntoView(RowRef.at(key), noop, { block: "nearest" });

// Ends the hold that a move of focus put on the rows, unless another has come since. Focus
// goes with its row (`row`), which is drawn anew where it moves to another band.
const KeysRest = Command.make(
  "Fleet.keysRest",
  { args: { seq: Schema.Number } },
  ({ seq }) =>
    Effect.sleep("3 seconds").pipe(
      Effect.map(() => {
        const on = document.activeElement?.closest(".lf-fleet-row")?.parentElement;
        return FleetMessage.KeysRested({ seq, row: on?.dataset["lfGlide"] ?? null });
      }),
    ),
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
          Focus.to(input, "move");
          return Component.noop;
        }
      }
      const next = rows[ListNavigation.step(at, rows.length - 1, delta > 0 ? 1 : -1)];
      if (next?.checkVisibility()) {
        Focus.to(next, "move");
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
        Focus.to(input, "move", { caret: [0, input.value.length] });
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
    Stream.callback<FleetMessage>((queue) =>
      Effect.gen(function* () {
        const signal = yield* Effect.abortSignal;
        const send = (message: FleetMessage) => Queue.offerUnsafe(queue, message);
        yield* Draft.register(
          { id: widget, verb: "launch" },
          {
            resume: () => ({
              where: dialog.open ? dialog : (dialog.closest("lf-fleet") ?? dialog),
              input: () =>
                dialog.querySelector<HTMLElement & { value: string }>(
                  '[name="prompt"]',
                ),
              open: () => send(FleetMessage.OpenComposer()),
              present: () =>
                dialog.open ||
                new Promise<void>((shown) =>
                  dialog.addEventListener("toggle", () => shown(), { once: true }),
                ),
            }),
          },
        );
        onPressOutside(dialog, () => send(FleetMessage.CloseComposer()), signal);
      }),
    ),
);

const isoNow = Effect.clockWith((clock) => clock.currentTimeMillis).pipe(
  Effect.map((ms) => new Date(ms).toISOString()),
);

const DateLaunch = Command.make(
  "Fleet.dateLaunch",
  { args: { attempt: Schema.String, prompt: Schema.String, choice: LaunchChoice } },
  ({ attempt, prompt, choice }) =>
    isoNow.pipe(
      Effect.map((asked) =>
        FleetMessage.LaunchReady({ attempt, asked, prompt, choice }),
      ),
    ),
);

/* Dates a request about one page or session, its `subject`, and makes its id of both. */
const DateRequest = Command.make(
  "Fleet.dateRequest",
  { args: { subject: Schema.String, ...RequestFields } },
  ({ subject, spec, says }) =>
    Effect.gen(function* () {
      const asked = yield* isoNow;
      const request = `${subject}@${asked}`;
      return FleetMessage.RequestReady({ request, asked, spec, says });
    }),
);

// Brings a launch the user just made into the list's view as its row is drawn, with its
// band's head where the band fits, and flashes it, since the box they sent it from has
// gone.
const RevealRequest = Mount.make("Fleet.revealRequest", {}, (row: HTMLElement) =>
  Effect.sync(() => {
    scrollIntoView(row, {
      block: "nearest",
      including: row.closest(".lf-fleet-band"),
    });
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

const recordPutOff = ({ key, label, says, unread }: Waits, turn: number) =>
  RecordAction.make({
    verb: "defer",
    detail: { question: key, says, unread, turn },
    summary: `Put off ${label}`,
  });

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

/** The machine's running sessions, as `fleet-sessions` lists them. */
const runningSessions = (props: FleetProps) => props.sessions?.value?.sessions ?? [];

type RailReading = {
  readonly model: FleetModel;
  readonly props: FleetProps;
  readonly reads: {
    readonly pages: readonly FleetPage[] | null;
    readonly threads: ThreadStatuses;
    readonly kept: FleetKeptState;
  };
};

/** The rail as the reader sees it: its entries (`railEntries`), the slot of each
 *  entry but those put off (`syncRailOrder`, held while the reader is in the sidebar), the agent's order it
 *  draws (the one held as they entered the sidebar, or else the latest), and the
 *  sections, visible pages and shown page those make. The machine's running sessions
 *  that hold no page join them once the pages have loaded. */
function railOf(
  { model, props, reads }: RailReading,
  off: PutOff = readPutOff(props.state),
) {
  const pages = reads.pages ?? NO_PAGES;
  const answers = props.answers?.value;
  const held = heldFor(model);
  const latest = agentOrder(props.order?.value);
  const paged = railEntries(pages, launchedSessions(props.state, answers), latest);
  const holding = paged.map(({ session }) => session);
  const requests = fleetRequests(
    props.state,
    answers,
    reads.threads,
    holding,
    held?.requests,
  );
  const unpaged = unpagedEntries(reads.pages ? runningSessions(props) : [], [
    props.sessions?.value?.agent ?? null,
    ...holding,
  ]);
  // One just started has its request's row, and one just ended its Reopen, while the
  // machine's list is behind. The foot lists one just started too, for the user to ask one
  // that never takes its page.
  const listed = [
    ...paged,
    ...unpaged.filter(
      ({ band, key }) =>
        !requests.some(
          ({ session, about, failed }) =>
            (session === key && band !== "sessions") || (about === key && !failed),
        ),
    ),
  ];
  // One reopened stands in the row its Reopen had.
  const entries = held
    ? asSeen(
        held.entries,
        listed.filter(
          ({ key }) =>
            !held.requests.some((one) => one.ended && one.about === key) ||
            held.entries.some((one) => one.key === key),
        ),
      )
    : listed;
  // One put off comes back once the user is out of the sidebar, and folds as they ask.
  const putOff = new Set([
    ...(held?.putOff ?? []),
    ...entries.filter((entry) => isPutOff(entry, off)).map(({ key }) => key),
  ]);
  const synced = syncRailOrder(
    entries,
    putOff,
    model.railOrder,
    model.railSeq,
    held !== null,
  );
  const ranks = held?.ranks ?? latest;
  const { kept } = reads;
  const sections = buildRailSections(entries, {
    search: model.search ?? "",
    putOff,
    railOrder: synced.order,
    agentOrder: ranks,
    requests,
    finishedOpen: kept.finishedOpen,
    quietOpen: kept.quietOpen,
    strandedOpen: kept.strandedOpen,
    putOffOpen: kept.putOffOpen,
    sessionsOpen: kept.sessionsOpen,
    known: props.sessions?.value?.pages ?? [],
  });
  const listing = new Set(pages.map((page) => page.page_key));
  const visible = visiblePagesInSections(sections).filter((page) =>
    listing.has(page.page_key),
  );
  const selectedKey = resolveSelectedKey(pages, visible, model);
  const line = waitingLine(listed, off, ranks);
  return {
    ...synced,
    pages,
    off,
    putOff,
    line,
    /** What the user stands at on the shown page, while it waits. */
    here:
      (model.selectedKey === null
        ? waitsOn(line, selectedKey)
        : [...line.now, ...line.later].find(({ key }) => key === model.at)) ?? null,
    requests,
    entries,
    /** The entries as they stand, whatever the reader goes on seeing. */
    listed,
    ranks,
    /** The agent's order as it stands, by which an entry's band is its own while `ranks`
     *  hold the rows. */
    latest,
    sections,
    visible,
    selectedKey,
    /** The rail's rows: Summary first, or with words in the filter, Ask Fleet last. */
    rows: model.search?.trim()
      ? [...railRows(sections), ...(reads.pages ? [ASK] : [])]
      : [SUMMARY, ...railRows(sections)],
    /** What the summary shows, whatever the rail is filtered to. */
    summary: () => summaryGoals(listed, off, agentGoals(props.order?.value), latest),
  };
}

type RailPresence = Pick<
  FleetModel,
  "pointerInRail" | "keysInRail" | "railOverlayOpen" | "away"
>;

/** Whether the reader is in the sidebar. An open drawer counts, since a finger rests
 *  nowhere between the look that finds a row and the tap on it. One who has left the
 *  window aims at no row, wherever the pointer rests. */
const inEntries = (at: RailPresence) =>
  !at.away && (at.pointerInRail || at.keysInRail || at.railOverlayOpen);

/** What the rows go on showing while the reader is among them, from the
 *  first listing they see there. */
const heldFor = (model: FleetModel) => (inEntries(model) ? model.held : null);

/** The Model's fields that hold the rail as it now stands (`Held`). */
function holding(reading: RailReading) {
  const { order, seq, entries, requests, putOff, ranks } = railOf({
    ...reading,
    model: { ...reading.model, held: null },
  });
  return {
    railOrder: () => order,
    railSeq: seq,
    // Null before the listing came.
    held: () =>
      reading.reads.pages && { entries, requests, putOff: [...putOff], ranks },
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
  reading: RailReading,
  pageKey: string,
  {
    target = null,
    thread = null,
    focus = false,
    at = null,
  }: {
    readonly target?: string | null;
    readonly thread?: string | null;
    readonly focus?: boolean;
    readonly at?: string | null;
  } = {},
) {
  const { model } = reading;
  const entering = focus || target !== null || thread !== null;
  return {
    ...inRail(reading, { railOverlayOpen: false }),
    selectedKey: pageKey,
    entered: () => (pageKey === model.selectedKey ? model.entered : null),
    at:
      at ??
      (pageKey === model.selectedKey ? model.at : null) ??
      waitsOn(railOf(reading).line, pageKey)?.key ??
      null,
    target,
    thread,
    focusSeq: entering ? model.focusSeq + 1 : model.focusSeq,
    popover: null,
    // The summary comes with the reader's focus yet to enter it.
    ...(pageKey === SUMMARY &&
      pageKey !== model.selectedKey && { focusSurface: "hub" as const }),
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
  readonly changes?: FleetSession["changes"] | undefined;
};

/** A row's parts: its mark, title, and unread dot and counts, over its subtitle and what its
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
  const open = changes.filter(({ state }) => state !== "landed");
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
      .children(
        subtitle.stake
          ? h.span.attr("data-lf-tone", "warn").children(subtitle.stake, " · ")
          : null,
        subtitle.text,
        subtitle.dated && age ? [" ", age] : null,
      );
  return [
    // A session without a page has no standing to mark, and keeps the mark's room.
    beneath
      ? null
      : h.span
          .class("lf-row-lead")
          .children(mark === null ? null : statusMark(h, mark)),
    h.span
      .class("lf-row-main lf-fleet-row-main")
      .children(
        h.span.class("lf-fleet-row-title").children(title),
        beneath ? words : null,
      ),
    waitingMarks(h, unread, counters),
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

/** What a row says of a request: Leaf's `words` until it is answered, and then the
 *  answer's. */
const requestLine = ({ line, failed, words, ended }: FleetRequest): RowSubtitle => ({
  text: ended ? "Ended" : (line ?? words),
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
    ({ added, removed, state }) => state === "landed" || added > 0 || removed > 0,
  );
  if (listed.length === 0) return null;
  const several = new Set(listed.map(({ repository }) => repository)).size > 1;
  return h.div
    .key("changes")
    .class("lf-fleet-pop-changes")
    .attr("role", "list")
    .attr("aria-label", "Changes")
    .children(
      listed.map(({ path, repository, branch, added, removed, state }) => {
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
            state === "landed"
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

/** The press of a menu that ends an entry's session. */
const entryActs = (
  h: Html.H<FleetMessage>,
  popId: string,
  { key, session, pages }: RailEntry,
  { readonly }: { readonly readonly: boolean },
  request: FleetRequest | undefined,
) =>
  session === null
    ? []
    : requestActs(
        h,
        popId,
        pages.length > 1 ? `End session · ${pages.length} pages` : "End session",
        FleetMessage.EndSession({ key }),
        { readonly, verb: "end", request },
      );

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
  readonly popoverKey: string | null;
  readonly readonly: boolean;
  // The keys of the shown page's row, which stand on its button alone.
  readonly shownRow: WidgetKeys;
  // The user's requests with no row of their own (`requestJoins`), each of which the row
  // it is about speaks for.
  readonly requests: readonly FleetRequest[];
  readonly running: readonly FleetSession[];
  // The pages as they stand, by which an open menu dims what has gone.
  readonly listing: readonly FleetPage[];
};

/** What an entry's own row draws beside its pages: whether it is held above its band or
 *  finished, and the agent's reason for its place. */
type EntryOptions = RowOptions & {
  readonly held: boolean;
  readonly finished: boolean;
  readonly reason: string | null;
};

/** The fill a `current` row takes, which is the accent's while the sidebar holds the keys.
 *  The maintainer chose to show that by this as well as by the line above the sidebar. */
const pillFill = (current: boolean, focusSurface: FocusSurface) =>
  current && focusSurface === "hub" ? "accent" : "";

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

/** The press that brings back `session`. */
const reopenPress = (
  h: Html.H<FleetMessage>,
  session: string,
  title: string,
  disabled: boolean,
) =>
  h.button
    .attrs(buttonAttributes("word", "lf-fleet-reopen-btn"))
    .attr("aria-label", `Reopen ${title}`)
    .attr("disabled", disabled ? "" : undefined)
    .on("click", FleetMessage.Reopen({ session, title }))
    .children("Reopen");

/** The × that ends a finished session from its row, or the Reopen of one that has gone,
 *  which waits while the last press of either, `ending`, does. */
function endPress(
  h: Html.H<FleetMessage>,
  entry: RailEntry,
  { finished, readonly }: EntryOptions,
  ending: FleetRequest | undefined,
) {
  const { key, title } = entry;
  const pending = ending?.line === null && !ending.ended;
  if (isGone(entry)) return reopenPress(h, key, title, readonly || pending);
  if (!finished) return null;
  return buttonView(
    h,
    "symbol",
    "lf-fleet-end-btn",
    `End ${title}`,
    { action: "close", key: `end:${key}`, disabled: readonly || pending },
    (press) =>
      press
        .attr("disabled", readonly ? "" : undefined)
        .attr("aria-disabled", pending ? "true" : undefined)
        .on("click", () => (pending ? undefined : FleetMessage.EndSession({ key }))),
  );
}

/** A row the rail glides by `key`: its press, and the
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
    readonly ends?: ReturnType<typeof endPress>;
    /** The page a press opens. */
    readonly page: FleetPage;
    readonly attention: boolean;
    readonly held: boolean | undefined;
    /** What the tooltip says under the row's title, before its age. */
    readonly says: string;
    /** What the menu holds: its head, what waits on the user, what changed and its acts. */
    readonly meta: readonly string[];
    readonly standing: WorkStatus | null;
    readonly items?: (popId: string) => View.Input<FleetMessage>;
    readonly acts: (popId: string) => View.Children<FleetMessage, never>;
  },
  { selectedKey, focusSurface, popoverKey, readonly, shownRow }: RowOptions,
) {
  const { lines, place, ends, page, attention, held, says } = row;
  const { meta, standing, items, acts } = row;
  const { title, changes = [] } = lines;
  // Whether the row stands for a page rather than a session of several.
  const own = place !== "session";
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
    .attr("aria-current", active ? "page" : undefined)
    .attr("data-lf-pill", pillFill(active, focusSurface))
    .attr(
      "data-lf-fleet-detached",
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
    .attr("data-lf-fleet-row", place)
    .attr("data-lf-popover-open", popoverOpen ? "1" : "0")
    .children(
      face,
      ends ?? null,
      h.span.class("lf-fleet-more-slot").children(
        buttonView(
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

/** The user's request to end the entry's session, while its row speaks for it. One that
 *  ended it says nothing of a session that has since come back. */
const endingOf = (entry: RailEntry, requests: readonly FleetRequest[]) =>
  requests.find(
    ({ verb, about, ended }) =>
      verb === "end" && about === entry.key && !(ended && entry.session !== null),
  );

/** What the session holding the entry has changed, as the machine's list says of the id
 *  its pages' listings name, since they name no harness. */
const changesOf = (entry: RailEntry, running: readonly FleetSession[]) =>
  running.find(({ session }) => session === entry.session)?.changes;

/** A page's row: two lines where it stands for its entry, a session holding it alone or
 *  a page no session holds (`entry`), and one line beneath its session's row, which says
 *  nothing of the session. Its menu lists what waits on the user in the page, over what
 *  its session has changed, End session for its entry, or Close page beneath a
 *  session's row. */
function renderPageRow(
  h: Html.H<FleetMessage>,
  page: FleetPage,
  entry: { readonly entry: RailEntry; readonly options: EntryOptions } | null,
  options: RowOptions,
) {
  const { readonly, requests } = options;
  const ending = entry ? endingOf(entry.entry, requests) : undefined;
  const closing = requests.find(
    ({ verb, about }) => verb === "close" && about === page.page_key,
  );
  const request = ending ?? closing;
  const asked = request && requestLine(request);
  const { standing } = entry?.entry ?? page;
  const changes = entry ? changesOf(entry.entry, options.running) : undefined;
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
          (entry
            ? rowSubtitle(
                entry.entry,
                entry.options.reason,
                atStake(entry.entry, changes),
              )
            : null),
        // One that has gone has its Reopen there.
        ts:
          entry && isGone(entry.entry)
            ? null
            : (request?.asked ?? entry?.entry.standing.ts ?? null),
        changes,
      },
      place: entry ? undefined : "beneath",
      ends: entry && endPress(h, entry.entry, entry.options, ending),
      page,
      attention: needsAttention(page) || entry?.entry.standing.mark === "awaiting_user",
      held: entry?.options.held,
      // One line has little room for the agent's words.
      says: [entry ? null : asked?.text, rowTooltipDetail(page, entry?.entry ?? null)]
        .filter(Boolean)
        .join(" · "),
      meta: entry ? pageMetaParts(page) : [],
      standing,
      items: (popId) => pageMenuItems(h, page, entry?.entry ?? null, popId, options),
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
 *  page otherwise. Its menu holds what the session has changed, and End session
 *  for all of it. */
function renderSession(
  h: Html.H<FleetMessage>,
  entry: RailEntry,
  options: EntryOptions,
) {
  const { standing, pages } = entry;
  const ending = endingOf(entry, options.requests);
  const changes = changesOf(entry, options.running);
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
            ? requestLine(ending)
            : rowSubtitle(entry, options.reason, atStake(entry, changes)),
          ts: isGone(entry) ? null : (ending?.asked ?? standing.ts),
          changes,
        },
        place: "session",
        ends: endPress(h, entry, options, ending),
        page: pages.find((page) => page.page_key === options.selectedKey) ?? pages[0]!,
        attention: pages.some(needsAttention) || standing.mark === "awaiting_user",
        held: options.held,
        says: entryPlaceParts(entry).join(" · "),
        meta: pageMetaParts(pages[0]!),
        standing,
        acts: (popId) => entryActs(h, popId, entry, options, ending),
      },
      options,
    ),
    ...pages.map((page) => renderPageRow(h, page, null, options)),
  ];
}

/** A running session holding no page Fleet lists: a session's row with nothing beneath,
 *  by its name over what it is doing, or else its harness and where it works,
 *  and Ask for a page until the user has asked. A press on the row then opens the agent's
 *  answer. The row's tooltip gives its words whole and each branch the session has
 *  changed. */
function renderUnpaged(
  h: Html.H<FleetMessage>,
  session: FleetSession,
  entry: RailEntry,
  options: RowOptions,
) {
  const { readonly, requests } = options;
  const about = sessionKey(session);
  const name = sessionName(session);
  const asking = requests.find((one) => one.verb === "ask" && one.about === about);
  const thread = asking?.thread;
  const place = sessionPlace(session);
  const { standing } = entry;
  const waits = entry.band === "needs_attention";
  const subtitle: RowSubtitle = asking
    ? requestLine(asking)
    : standing.mark !== "idle"
      ? rowSubtitle(entry)
      : {
          stake: atStake(entry, session.changes),
          text: place,
          voice: "interface",
          tone: "default",
          dated: false,
        };
  const tip = {
    side: "inline-end",
    name,
    detail: [
      subtitle.text === place ? null : subtitle.text,
      place,
      changeList(h, session.changes),
    ],
    disabled: readonly,
  } as const;
  const lines = rowLines(h, {
    mark: session.state ? standing.mark : null,
    title: name,
    unread: { count: 0, userTurn: false },
    counters: priorityCounters([], entry),
    subtitle,
    ts: asking?.asked ?? standing.ts,
    changes: session.changes,
  });
  return h.div
    .key(about)
    .ref(UnpagedRef.at(about))
    .attr("tabindex", "-1")
    .class("lf-fleet-row-shell lf-fleet-unpaged")
    .attr("data-lf-glide", about)
    .children(
      thread
        ? tooltip(
            h,
            rowPress(
              h,
              about,
              waits,
              FleetMessage.OpenAnswer({ thread }),
              lines,
              readonly,
            ),
            { key: `row:${about}`, ...tip },
          )
        : h.div
            .class("lf-fleet-row lf-row-plain")
            .attr("data-lf-attention", waits ? "1" : undefined)
            .attr("title", asking ? `${name}\n${place}` : undefined)
            .children(lines),
      asking || standing.mark === "detached"
        ? null
        : buttonView(
            h,
            "inline",
            "lf-fleet-more-slot",
            undefined,
            { key: `ask:${about}`, ...(thread ? {} : { ...tip, forParent: true }) },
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

/** A page that has ended, over the title it had that the search found it by. A press
 *  serves it again. */
function renderEnded(
  h: Html.H<FleetMessage>,
  { page_key: key, page, titles, cwd }: KnownPage,
  search: string,
  readonly: boolean,
) {
  const [title, ...past] = titles;
  const found = matching(search, titles);
  const text = (found(title!) ? null : past.find(found)) ?? repoLocation(cwd);
  const lines = rowLines(h, {
    mark: null,
    title: title!,
    subtitle: { text: text ?? "", voice: "interface", tone: "default", dated: false },
    ts: null,
  });
  return h.div
    .key(key)
    .class("lf-fleet-row-shell lf-fleet-unpaged")
    .attr("data-lf-glide", key)
    .children(
      rowPress(h, key, false, FleetMessage.ServeEnded({ key, page }), lines, readonly),
    );
}

/** A request's row: what the user asked over how it stands, which opens the thread holding
 *  the answer where it has one. A launch reads "Starting" until its session has started. */
function renderRequest(
  h: Html.H<FleetMessage>,
  request: FleetRequest,
  options: { readonly revealed: boolean; readonly readonly: boolean },
) {
  const { revealed, readonly } = options;
  const { id, title, asked, line, failed, thread, session, userTurn, unread } = request;
  const { about, ended } = request;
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
        : (line === null && !ended) || session !== null
          ? "asked"
          : "idle",
    title,
    unread: { count: unread ? 1 : 0, userTurn },
    counters: userTurn ? [{ kind: "questions", text: "1", title: "1 question" }] : [],
    subtitle: requestLine(request),
    ts: about && thread === null ? null : asked,
  });
  if (thread === null) {
    return shell.children(
      h.div.class("lf-fleet-row lf-row-plain").attr("title", title).children(lines),
      // One about a session whose row has gone.
      about && reopenPress(h, about, title, readonly || (line === null && !ended)),
    );
  }
  return shell.children(
    tooltip(
      h,
      rowPress(
        h,
        id,
        failed || userTurn || unread,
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
  { readonly, listing }: RowOptions,
) {
  const now = listing.find(({ page_key }) => page_key === page.page_key);
  const waits = entry?.standing.mark === "awaiting_user" ? entry.standing.text : null;
  const unread = dedupedUnreadThreads(page);
  const item = (
    key: string,
    glyph: string,
    text: string,
    kind: string | null,
    place: { readonly target: string | null; readonly thread: string | null },
    stands = true,
  ) =>
    h.button
      .key(key)
      .attrs(buttonAttributes("row"))
      .attrs({ popovertarget: popId, popovertargetaction: "hide" })
      .attr("disabled", readonly || !stands ? "" : undefined)
      .on("click", FleetMessage.SelectPage({ pageKey: page.page_key, ...place }))
      .children(
        h.span.class("lf-row-lead").attr("aria-hidden", "true").children(glyph),
        h.span
          .class("lf-row-main")
          .attr("data-lf-voice", key === "awaiting_user" ? "leaf" : undefined)
          .children(text),
        kind && h.span.class("lf-row-end").children(kind),
      );
  if (waits === null && page.questions.length === 0 && unread.length === 0) return null;

  return h.div.class("lf-fleet-pop-body").children(
    waits !== null || page.questions.length > 0
      ? h.div.class("lf-rows").children(
          h.div
            .class("lf-rows-head lf-fleet-pop-label")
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
              now?.questions.some((one) => one.id === id) ?? false,
            ),
          ),
        )
      : null,
    unread.length > 0
      ? h.div.class("lf-rows").children(
          h.div
            .class("lf-rows-head lf-fleet-pop-label")
            .attr("data-lf-tone", "accent")
            .children("Unread threads"),
          unread.map(({ id, title }) =>
            item(
              `thread:${id}`,
              "•",
              title || id,
              null,
              { target: null, thread: id },
              now?.unread_threads.some((one) => one.id === id) ?? false,
            ),
          ),
        )
      : null,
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
  buttonView(
    h,
    "symbol",
    className,
    label,
    { action, key, disabled: readonly },
    (press) =>
      draw(press.attr("disabled", readonly ? "" : undefined).on("click", message)),
  );

/** The strip over a page that waits on the user, or did as they went into it: the one
 *  press that goes on, what it stands on (`here`), a press on which goes to it on the
 *  page, and how much is left. */
function renderLine(
  h: Html.H<FleetMessage>,
  {
    here,
    off,
    line,
    shown,
    loading,
  }: {
    readonly here: Waits | null;
    readonly off: PutOff;
    readonly line: ReturnType<typeof waitingLine>;
    readonly shown: string | null;
    readonly loading: boolean;
  },
  keys: WidgetKeys,
  readonly: boolean,
) {
  const says = (words: string) =>
    h.span
      .key(words)
      .class("lf-fleet-line-says")
      .attr("data-lf-voice", "leaf")
      .children(words);
  const { now, later, elsewhere } = line;
  const again = here !== null && stillOff(here, off);
  const left = now.length + later.length;
  const more = elsewhere > 0 && `${elsewhere} more in the list`;
  return h.div
    .class("lf-fleet-line")
    .attr("role", "region")
    .attr("aria-label", "Waiting on you")
    .on("pointerenter", FleetMessage.PointerInRail({ inside: false }))
    .children(
      (!here || again) && nextInLine(line, shown, here)
        ? keys
            .control(h.button, "fleet.line")
            .key("on")
            .attrs(buttonAttributes("commit", "lf-fleet-line-on"))
            .attr("disabled", readonly ? "" : undefined)
            .on("click", FleetMessage.GoOn())
            .children(now.length > 0 ? "Next" : "What you put off")
        : null,
      here
        ? h.button
            .key("text")
            .attrs(buttonAttributes("word", "lf-fleet-line-text"))
            .attr("title", here.label)
            .attr("disabled", readonly ? "" : undefined)
            .on(
              "click",
              FleetMessage.SelectPage({
                pageKey: here.pageKey,
                target: here.target,
                thread: here.thread,
              }),
            )
            .children(here.label)
        : says(
            left === 0
              ? [loading ? "" : "No questions left", more].filter(Boolean).join(" · ")
              : now.length === 0
                ? more || "Nothing else waits on you"
                : shown === SUMMARY
                  ? now[0]!.label
                  : now.some(({ pageKey }) => pageKey === shown)
                    ? "More on this page"
                    : "Done here",
          ),
      again
        ? says("Put off")
        : here && off[here.key]
          ? says(`${here.news ? "New message" : "Changed"} since you put it off`)
          : null,
      left > 0
        ? h.span
            .key("left")
            .class("lf-fleet-line-count")
            .children(
              [
                now.length > 0 && `${now.length} left`,
                later.length > 0 && `${later.length} put off`,
              ]
                .filter(Boolean)
                .join(" · "),
            )
        : null,
      here && !again
        ? h.button
            .key("off")
            .attrs(buttonAttributes("word", "lf-fleet-line-off"))
            .attr("disabled", readonly ? "" : undefined)
            .on("click", FleetMessage.PutOff())
            .children("Not now")
        : null,
    );
}

/* The New session dialog, which holds the launch's box (launch-box.ts). */
function renderComposer(
  h: Html.H<FleetMessage>,
  model: FleetModel,
  widget: string,
  props: FleetProps,
) {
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
            LaunchBox(h, {
              key: "launch",
              props: {
                widget,
                usual: usualHarness(props.sessions?.value),
                models: props.sessions?.value?.models ?? {},
              },
              onEmit: {
                Sent: ({ prompt, attempt, choice }) =>
                  FleetMessage.SendLaunch({ prompt, attempt, choice }),
              },
            }),
        ),
  );
}

export const Fleet = Html.component({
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
    kept: {
      provider: FleetKept,
      select: (_model, props) => props,
    },
  },
}).make({
  init: (): FleetModel => ({
    addressed: addressedId(),
    selectedKey: null,
    target: null,
    thread: null,
    focusSeq: 0,
    focusSurface: "hub",
    search: null,
    summaryAt: 0,
    railOverlayOpen: false,
    popover: null,
    railOrder: {},
    railSeq: 0,
    pointerInRail: false,
    keysInRail: false,
    keysSeq: 0,
    away: false,
    held: null,
    glide: 0,
    entered: null,
    at: null,
    composerOpen: false,
    revealed: null,
  }),
  update: {
    PagesChanged: ($) => {
      const { order, seq, sections, selectedKey, entries, here } = railOf($);
      const held = heldFor($.model);
      // The user arrives at what the strip names, and Fleet keeps the keys.
      const arrived = $.model.selectedKey === null ? here : null;
      return $.evolve({
        railOrder: () => order,
        railSeq: seq,
        held: () =>
          held
            ? {
                ...held,
                entries: [...held.entries, ...entries.slice(held.entries.length)],
              }
            : inEntries($.model)
              ? holding($).held()
              : null,
        // Clear popover tracking if the row moved sections or left the tree, since
        // detached popover elements do not fire `toggle(open: false)`.
        popover: () => openPopover(sections, $.model),
        selectedKey,
        // What a page comes to ask as the user reads it brings no strip over it, which
        // would move the page under them.
        at: arrived?.key ?? $.model.at,
        ...(arrived && {
          target: arrived.target,
          thread: arrived.thread,
        }),
      });
    },
    SelectPage: ($, { pageKey, target, thread }) => {
      const pages = $.reads.pages ?? NO_PAGES;
      if (!pages.some((entry) => entry.page_key === pageKey)) return $.model;
      const { now, later } = railOf($).line;
      // The question they picked, which needn't be the page's first.
      const picked = [...now, ...later].find(
        (one) =>
          one.item !== null &&
          one.pageKey === pageKey &&
          one.target === target &&
          one.thread === thread,
      );
      return $.evolve(
        showing($, pageKey, {
          target,
          thread,
          focus: true,
          ...(picked && { at: picked.key }),
        }),
      ).run(showRow(pageKey));
    },
    ShowSummary: ($) => $.evolve(showing($, SUMMARY)).run(focusSummary()),
    // The page shows once its server is up and it stands in the list.
    ServeEnded: ($, { key, page }) =>
      $.evolve(showing($, key, { focus: true })).run(
        RecordAction.make({
          verb: "serve",
          detail: { page_key: key, page },
          summary: "Opened an ended page",
        }),
      ),
    // The summary shows first, so its chat is the one that opens the thread.
    AskChat: ($) =>
      $.evolve({ ...showing($, SUMMARY), search: null }).run(
        focusSummary(),
        ThreadAction.make({
          action: { kind: "start", text: ($.model.search ?? "").trim() },
        }),
      ),
    StepPage: ($, { delta, enter }) => {
      const { visible, selectedKey, rows } = railOf($);
      const order = [
        ...rows.filter((key) => key === SUMMARY),
        ...steppingOrder(visible, selectedKey, $.model.entered),
      ];
      const at = selectedKey === null ? -1 : order.indexOf(selectedKey);
      const next = order[ListNavigation.step(at, order.length - 1, delta > 0 ? 1 : -1)];
      if (!next) return $.model;
      const step = $.evolve(showing($, next, { focus: enter }));
      if (!enter) return step.run(...focusRow(next));
      return next === SUMMARY ? step.run(focusSummary()) : step;
    },
    StepRowFocus: ($, { delta }) =>
      $.evolve({}).run(
        StepRowFocusCmd.make({
          keys: railOf($).rows,
          delta,
          toFilter: Boolean($.model.search),
        }),
      ),
    FocusRowAt: ($, { last }) => {
      const { rows } = railOf($);
      const key = last ? rows.at(-1) : rows[0];
      return key ? $.evolve({}).run(...focusRow(key)) : $.model;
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
        showing($, session?.pages[0]?.page_key ?? first, { focus: true }),
      );
    },
    SetSummaryShows: ($, { shows }) =>
      $.run(FleetKept.set($.props, { ...$.reads.kept, summaryShows: shows })),
    SummaryStood: ($, { at }) => $.evolve({ summaryAt: at }),
    SummaryThread: ($, { shown }) =>
      $.run(FleetKept.set($.props, { ...$.reads.kept, summaryThread: shown })),
    SetSearch: ($, { query }) => $.evolve({ search: query, popover: null }),
    ClearedSearch: ($) =>
      $.evolve({ search: "", popover: null }).run(HtmlCommand.focus(SearchRef, noop)),
    LookedAway: ($, { away }) => $.evolve(inRail($, { away })),
    ToggleRailHidden: ($) => {
      const railHidden = !$.reads.kept.railHidden;
      // Focus goes to the control that undoes the toggle, so Fleet's keys go on
      // working where the rail took away the control or row the user was on.
      return $.evolve({
        railOverlayOpen: false,
        popover: null,
      }).run(
        HtmlCommand.focus(railHidden ? ShowRailRef : HideRailRef, noop),
        FleetKept.set($.props, { ...$.reads.kept, railHidden }),
      );
    },
    // Each look at the list starts on all of it.
    ToggleRailOverlay: ($, { open }) => {
      const railOverlayOpen = open ?? !$.model.railOverlayOpen;
      const search = railOverlayOpen ? null : $.model.search;
      return $.evolve({ ...inRail($, { railOverlayOpen }), popover: null, search });
    },
    ToggleSection: ($, { section }) => {
      const name = `${section}Open` as const;
      const open = !$.reads.kept[name];
      return $.evolve({ popover: null }).run(
        FleetKept.set($.props, { ...$.reads.kept, [name]: open }),
      );
    },
    PopoverToggled: ($, { key, open }) => {
      if (!open)
        return $.model.popover?.key === key ? $.evolve({ popover: null }) : $.model;
      const section = openSectionOf(railOf($).sections, key);
      return $.evolve({
        popover: () =>
          section ? { key, section, at: { props: $.props, reads: $.reads } } : null,
      });
    },
    EndSession: ($, { key }) => {
      const entry = railOf($).listed.find((each) => each.key === key);
      if (!entry) return $.model;
      const { title, pages } = entry;
      return $.run(
        DateRequest.make({
          subject: key,
          spec: { verb: "end", detail: { session: key, title } },
          says:
            pages.length > 1
              ? `Ended ${title} and its ${pages.length} pages`
              : `Ended ${title}`,
        }),
      );
    },
    Reopen: ($, { session, title }) =>
      $.run(
        DateRequest.make({
          subject: session,
          spec: { verb: "end", detail: { session, title, reopen: true } },
          says: `Reopened ${title}`,
        }),
      ),
    ClosePage: ($, { pageKey }) => {
      const page = ($.reads.pages ?? NO_PAGES).find(
        (each) => each.page_key === pageKey,
      );
      if (!page) return $.model;
      const { title } = page;
      return $.run(
        DateRequest.make({
          subject: pageKey,
          spec: { verb: "close", detail: { page_key: pageKey, title } },
          says: `Asked to close ${title}`,
        }),
      );
    },
    // Focus stays on the row as the press takes its button away, so Tab goes on from there.
    AskForPage: ($, { harness, session, name }) => {
      const subject = sessionKey({ harness, session });
      return $.run(
        DateRequest.make({
          subject,
          spec: { verb: "ask", detail: { harness, session, name } },
          says: `Asked ${name} for a page`,
        }),
        Focus.make({ ref: UnpagedRef.at(subject), cause: "return" }),
      );
    },
    RequestReady: ($, { request, asked, spec, says }) =>
      $.run(
        spec.verb === "ask"
          ? RecordAction.make({
              verb: spec.verb,
              detail: { request, asked, ...spec.detail },
              summary: says,
            })
          : spec.verb === "end"
            ? RecordAction.make({
                verb: spec.verb,
                detail: { request, asked, ...spec.detail },
                summary: says,
              })
            : RecordAction.make({
                verb: spec.verb,
                detail: { request, asked, ...spec.detail },
                summary: says,
              }),
      ),
    GoOn: ($) => {
      const { line, here, selectedKey } = railOf($);
      const next = nextInLine(line, selectedKey, here);
      if (!next) return $.model;
      const { pageKey, target, thread, key: at } = next;
      return $.evolve(showing($, pageKey, { target, thread, focus: true, at })).run(
        showRow(pageKey),
      );
    },
    // The reader is still there, so the rows hold again where they now stand.
    CatchUp: ($) =>
      $.evolve({ ...holding($), popover: null, glide: $.model.glide + 1 }).run(
        showRow(SUMMARY),
      ),
    // Fleet keeps the keys as the press takes its button away.
    PutOff: ($) => {
      const { here, off } = railOf($);
      if (!here) return $.model;
      const turn = 1 + Math.max(0, ...Object.values(off).map((one) => one.turn));
      return $.run(recordPutOff(here, turn), focusHost("return"));
    },
    FocusPage: ($) => {
      const { selectedKey } = railOf($);
      if (selectedKey === null) return $.model;
      if (selectedKey === SUMMARY) return $.run(focusSummary());
      return $.evolve(showing($, selectedKey, { focus: true }));
    },
    FocusSearch: ($) =>
      $.evolve({ search: $.model.search ?? "", popover: null }).run(
        FocusSearchCmd.make({ openIfHidden: true }),
      ),
    ToggledFind: ($) =>
      $.model.search === null
        ? $.evolve({ search: "", popover: null }).run(
            FocusSearchCmd.make({ openIfHidden: false }),
          )
        : $.evolve({ search: null, popover: null }),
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
        // Focus on the framed page is outside the sidebar, which also lets go of a hold
        // whose focused row was removed without a `focusout`.
        ...inRail($, { keysInRail: false }),
        focusSurface: surface,
        entered: () =>
          shown && needsAttention(shown)
            ? visible.map((page) => page.page_key)
            : $.model.entered,
      });
    },
    PointerInRail: ($, { inside }) => $.evolve(inRail($, { pointerInRail: inside })),
    KeysInRail: ($, { inside }) => {
      if (!inside) return $.evolve(inRail($, { keysInRail: false }));
      const seq = $.model.keysSeq + 1;
      return $.evolve({ ...inRail($, { keysInRail: true }), keysSeq: seq }).run(
        KeysRest.make({ seq }),
      );
    },
    KeysRested: ($, { seq, row }) => {
      if (seq !== $.model.keysSeq) return $.model;
      // An open menu stands on its row, and focus on one that would go.
      const { rows } = railOf({ ...$, model: { ...$.model, held: null } });
      if ($.model.popover || (row && !rows.includes(row)))
        return $.run(KeysRest.make({ seq }));
      const rested = $.evolve(inRail($, { keysInRail: false }));
      return row ? rested.run(HtmlCommand.focus(RowRef.at(row), noop)) : rested;
    },
    AddressChanged: ($, { id, fromPage }) => {
      if (id === SUMMARY) return $.evolve(showing($, SUMMARY));
      const named = addressedPage($.reads.pages ?? NO_PAGES, id);
      return named
        ? $.evolve(showing($, named.page_key, { focus: fromPage }))
        : $.model;
    },
    ReturnedFromPage: ($) =>
      $.evolve({
        focusSurface: "hub",
        target: null,
        thread: null,
      }).run(focusHost("return")),
    // The drawer stays open behind the dialog, so closing it returns the user to New.
    OpenComposer: ($) => $.evolve({ composerOpen: true, popover: null }),
    // Closing keeps what the dialog holds, which is the draft's.
    CloseComposer: ($) => $.evolve({ composerOpen: false }),
    SendLaunch: ($, { prompt, attempt, choice }) =>
      $.props.id && $.props.state?.launch?.available
        ? $.run(DateLaunch.make({ attempt, prompt, choice }))
        : $.model,
    LaunchReady: ($, { attempt, asked, prompt, choice }) =>
      $.evolve({ composerOpen: false, revealed: attempt, search: null }).run(
        RecordAction.withAdmission({
          verb: "launch",
          detail: { request: attempt, asked, prompt, ...choice },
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
      if ($.model.search !== null)
        return $.evolve({ search: null }).run(focusHost("return"));
      if ($.model.railOverlayOpen) {
        return $.evolve({ railOverlayOpen: false }).run(focusHost("press"));
      }
      return $.model;
    },
  },
  // Focus moving into the framed page, as a press on a row moves it, blurs the window too
  // but leaves the document focused (`within`). The window hears its focus before the press
  // that brings the reader back to it.
  subscriptions: () => [
    InitialPages,
    HtmlSubscription.onWindow("blur", ({ within }) =>
      within ? undefined : FleetMessage.LookedAway({ away: true }),
    ),
    HtmlSubscription.onWindow("focus", () => FleetMessage.LookedAway({ away: false })),
    HtmlSubscription.onVisibility((visible) =>
      FleetMessage.LookedAway({ away: !visible }),
    ),
  ],
  view: (h, model) => {
    const readonly = Boolean(h.props.readonly);
    const loading = h.reads.pages === null;
    const at = model.popover?.at ?? { props: h.props, reads: h.reads };
    const {
      pages,
      off,
      putOff: folded,
      line,
      here,
      requests,
      order,
      ranks,
      latest,
      sections,
      visible,
      selectedKey,
      rows,
      summary,
    } = railOf({ model, ...at });
    const news =
      heldFor(model) &&
      newsIn(sections, railOf({ model: { ...model, held: null }, ...at }).sections);
    const onSummary = selectedKey === SUMMARY;
    const selected = pages.find((page) => page.page_key === selectedKey);
    const finding = model.search !== null;
    const searching = Boolean(model.search?.trim());
    const popoverKey = openPopover(sections, model)?.key ?? null;
    const popoverOpen = popoverKey !== null;
    const questions = line.now.length;

    // Fleet's stepping keys don't reach into a framed page, nor into the summary, where
    // the arrows scroll.
    const inSummary = onSummary && model.focusSurface === "page";
    const fleetKeys: RenderedKeys<FleetMessage> = {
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
          title: h.reads.kept.railHidden ? "Show sidebar" : "Hide sidebar",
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
          id: "fleet.line",
          title: "Next that waits on you",
          keys: ["s"],
          travels: true,
          when:
            (!here || stillOff(here, off)) &&
            nextInLine(line, selectedKey, here) !== null,
          message: FleetMessage.GoOn(),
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
            : finding
              ? "Close search"
              : model.railOverlayOpen
                ? "Close sidebar overlay"
                : "Clear search or close sidebar overlay",
          keys: ["Escape"],
          when: !popoverOpen && (model.railOverlayOpen || finding),
          message: FleetMessage.DismissOverlayOrSearch(),
        },
      ],
    };

    // On a row, ArrowDown and ArrowUp move focus along the rail as `j` and `k` do, but
    // open no page, and ArrowRight on the shown page's row steps into the page.
    const listKeys: RenderedKeys<FleetMessage> = {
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
    const shownRowKeys: RenderedKeys<FleetMessage> = {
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
    const ended = sections.flatMap((section) => section.ended);
    const firstEnded = ended.find(({ page_key }) => page_key === rows[0]);
    const filterKeys: RenderedKeys<FleetMessage> = {
      title: "In Fleet’s search",
      rows: [
        {
          id: "fleet.filter.open",
          title: "Open first match",
          keys: ["Enter"],
          travels: true,
          when: rows.length > 0,
          message:
            rows[0] === ASK
              ? FleetMessage.AskChat()
              : firstEnded
                ? FleetMessage.ServeEnded({
                    key: firstEnded.page_key,
                    page: firstEnded.page,
                  })
                : FleetMessage.OpenFirstMatch(),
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
          title: model.search ? "Clear search" : "Close search",
          keys: ["Escape"],
          when: true,
          message: FleetMessage.DismissOverlayOrSearch(),
        },
      ],
    };

    const iconNodes = readonly
      ? []
      : (h.props.children ?? []).filter(
          (child) => typeof child !== "string" && child.tag === "lf-icon",
        );
    const hasSeat = iconNodes.length > 0;
    const opening = ended.find(({ page_key }) => page_key === selectedKey);
    const listEmpty = loading ? "Loading pages…" : "No other live pages.";

    const drawSummaryRow = (shownRow: WidgetKeys) => {
      const row = h.button
        .ref(RowRef.at(SUMMARY))
        .attrs(buttonAttributes("row", "lf-fleet-row"))
        .attr("data-lf-pill", pillFill(onSummary, model.focusSurface))
        .attr("disabled", readonly ? "" : undefined)
        .attr("aria-current", onSummary ? "page" : undefined)
        .on("click", FleetMessage.ShowSummary())
        .children(
          h.span
            .class("lf-row-lead")
            .children(symbolSvg(h, "summary", "lf-fleet-summary-icon")),
          h.span
            .class("lf-row-main lf-fleet-row-main")
            .children(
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
        .children(onSummary ? shownRow.scope(row) : row);
    };

    const drawAskRow = () =>
      h.div
        .key(ASK)
        .class("lf-fleet-row-shell lf-fleet-summary-row lf-fleet-ask-row")
        .children(
          rowPress(
            h,
            ASK,
            false,
            FleetMessage.AskChat(),
            [
              h.span
                .class("lf-row-lead")
                .children(symbolSvg(h, "comment", "lf-fleet-summary-icon")),
              h.span
                .class("lf-row-main lf-fleet-row-main")
                .children(
                  h.span
                    .class("lf-fleet-row-title")
                    .children(`Ask Fleet “${(model.search ?? "").trim()}”`),
                ),
            ],
            readonly,
          ),
        );

    const drawBand = (section: RailSection, shownRow: WidgetKeys) => {
      const rowOptions = {
        selectedKey,
        focusSurface: model.focusSurface,
        popoverKey,
        readonly,
        shownRow,
        requests: requests.filter((request) => !requestJoins(request)),
        listing: h.reads.pages ?? NO_PAGES,
        running: runningSessions(at.props),
      };
      const drawEntry = (entry: RailEntry) => {
        const putOff = folded.has(entry.key);
        const band = order[entry.key]?.band ?? entry.band;
        const options = {
          ...rowOptions,
          held:
            !putOff &&
            !entry.pages.some((page) => page.page_key === selectedKey) &&
            isHeld(entry, order),
          finished:
            !putOff &&
            entry.session !== null &&
            band === "finished" &&
            entry.band === "finished",
          reason:
            !putOff &&
            (band === "new" || band === "needs_attention" || band === "unread")
              ? (agentReason(entry.key, ranks, entry.waiting) ??
                waitingTitle(entry.pages))
              : putOff
                ? null
                : leftAs(entry, latest),
        };
        if (entry.unpaged) return [renderUnpaged(h, entry.unpaged, entry, rowOptions)];
        return entry.pages.length > 1
          ? renderSession(h, entry, options)
          : [renderPageRow(h, entry.pages[0]!, { entry, options }, rowOptions)];
      };
      return h.div
        .key(section.id)
        .class("lf-fleet-band lf-rows-group")
        .children(
          section.fold
            ? bandToggle(
                h,
                { ...section, ...section.fold, readonly },
                FleetMessage.ToggleSection({ section: section.fold.toggle }),
              )
            : h.div
                .class("lf-rows-head lf-fleet-band-head")
                .attr("data-lf-glide", `band:${section.id}`)
                .children(
                  h.span
                    .class("lf-row-main lf-fleet-band-label")
                    .children(section.label),
                  h.span
                    .class("lf-row-end lf-fleet-band-count")
                    .children(
                      String(
                        section.requests.length +
                          section.entries.length +
                          section.ended.length,
                      ),
                    ),
                ),
          section.open || section.drawn.length > 0
            ? h.div.class("lf-fleet-band-rows").children(
                sectionRows(section).flatMap((row) =>
                  "pages" in row
                    ? drawEntry(row)
                    : renderRequest(h, row, {
                        revealed: model.revealed === row.id,
                        readonly,
                      }),
                ),
                section.ended.map((page) =>
                  renderEnded(h, page, model.search ?? "", readonly),
                ),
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
        .on("focusin", () => FleetMessage.KeysInRail({ inside: true }))
        .on("focusout", ({ within }) =>
          within ? undefined : FleetMessage.KeysInRail({ inside: false }),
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
            // Find's field takes the count's place, and the room of the two presses
            // after Find.
            finding
              ? withKeys(h, filterKeys, (filtering) =>
                  filtering
                    .scope(h.div)
                    .key("search")
                    .class("lf-fleet-search-wrap")
                    .children(
                      searchFieldView(h, SEARCH_MARKS, {
                        value: model.search ?? "",
                        input: (input) =>
                          keys
                            .control(filtering.scope(input), "fleet.filter")
                            .ref(SearchRef)
                            .value(model.search ?? "")
                            .attr("disabled", readonly ? "" : undefined)
                            .on("input", ({ value }) =>
                              FleetMessage.SetSearch({ query: value }),
                            ),
                        onClear: FleetMessage.ClearedSearch(),
                      }),
                    ),
                )
              : h.div
                  .key("name")
                  .class("lf-fleet-name")
                  .children(
                    hasSeat ? null : h.span.class("lf-fleet-brand").children("Fleet"),
                    h.span
                      .class("lf-fleet-total")
                      .children(loading ? "" : String(pages.length)),
                  ),
            h.div
              .key("tools")
              .class("lf-fleet-tools")
              .children(
                news && !finding
                  ? h.button
                      .key("news")
                      .attrs(buttonAttributes("inline", "lf-fleet-news"))
                      .attr("disabled", readonly ? "" : undefined)
                      .on("click", FleetMessage.CatchUp())
                      .children(news)
                  : null,
                symbolPress(
                  h,
                  "lf-fleet-find",
                  "Find a page",
                  { action: "find", key: "find", readonly },
                  FleetMessage.ToggledFind(),
                  (press) =>
                    (finding ? press : keys.control(press, "fleet.filter")).attr(
                      "aria-pressed",
                      finding ? "true" : "false",
                    ),
                ),
                finding
                  ? null
                  : symbolPress(
                      h,
                      "lf-fleet-new",
                      "New session",
                      { action: "add", key: "new", readonly },
                      FleetMessage.OpenComposer(),
                      (press) => press.attr("aria-haspopup", "dialog"),
                    ),
              ),
          ),
          withKeys(h, shownRowKeys, (shownRow) =>
            withKeys(h, listKeys, (listing) =>
              listing
                .scope(h.div)
                .class("lf-fleet-list")
                .attr("data-lf-one-mark", '[aria-current="page"]')
                .pipe(asReadingRegion({ name: "fleet-pages" }))
                .children(
                  rows.includes(SUMMARY) ? drawSummaryRow(shownRow) : null,
                  // Where no page or request stands, the notice says so above the
                  // sessions holding no page, the one band left.
                  !searching && sections.every(({ id }) => id === "sessions")
                    ? h.div
                        .class("lf-fleet-list-empty")
                        .children(h.p.class("lf-rows-empty").children(listEmpty))
                    : null,
                  sections.map((section) => drawBand(section, shownRow)),
                  rows.includes(ASK) ? drawAskRow() : null,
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
                    ...sections.flatMap((section) =>
                      sectionRows(section).flatMap((row) =>
                        "pages" in row ? entryRows(row) : `${section.id}/${row.id}`,
                      ),
                    ),
                  ].join(" "),
                  glide: model.glide,
                }),
              ),
        );

    return withKeys(h, fleetKeys, (keys) =>
      renderHost(h, (root) =>
        root
          .ref(HostRef)
          .attr("tabindex", "-1")
          // Fleet's keys answer from the page's arrival, as the user works the page
          // through them; a Fleet shown inside another page takes no focus.
          .attr("autofocus", readonly ? undefined : "")
          .attr("data-lf-focus-surface", model.focusSurface)
          .attr("data-lf-has-icon-slot", hasSeat ? "1" : undefined)
          .attr("data-lf-rail-hidden", h.reads.kept.railHidden ? "1" : "0")
          .attr("data-lf-rail-overlay", model.railOverlayOpen ? "1" : "0")
          .children(
            h.div
              .class("lf-fleet-shell")
              .attr("data-lf-gen", "1")
              .on("pointerleave", ({ pointerType }) =>
                pointerType === "touch"
                  ? undefined
                  : FleetMessage.PointerInRail({ inside: false }),
              )
              .children(
                hasSeat
                  ? h.div
                      .class("lf-fleet-icon-slot")
                      .attr("data-lf-authored", "")
                      .children(renderSource(h, iconNodes))
                  : null,
                h.div
                  .class("lf-fleet-backdrop")
                  .attr("aria-hidden", "true")
                  .on("click", FleetMessage.ToggleRailOverlay({ open: false })),
                drawRail(keys),
                readonly || !h.props.id
                  ? null
                  : renderComposer(h, model, h.props.id, h.props),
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
                        symbolSvg(h, "down", "lf-action-symbol"),
                      ),
                    // What waits on the user across the rail the bar stands for, which
                    // the strip says where there is one.
                    questions > 0 && !here && !model.at && !onSummary
                      ? h.span
                          .class("lf-badge-count")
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
                  here || model.at || onSummary
                    ? renderLine(
                        h,
                        { here, off, line, shown: selectedKey, loading },
                        keys,
                        readonly,
                      )
                    : null,
                  // Keyed, so the strip coming and going above it keeps the loaded
                  // pages.
                  h.div
                    .key("stage")
                    .class("lf-fleet-stage-wrap")
                    .on("pointerenter", FleetMessage.PointerInRail({ inside: false }))
                    .children(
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
                            .children(
                              Summary(h, {
                                key: "summary",
                                props: {
                                  widget: h.props.id,
                                  source: h.props.order?.origin?.source ?? null,
                                  goals: loading ? null : summary(),
                                  shows: h.reads.kept.summaryShows,
                                  at: model.summaryAt,
                                  thread: h.reads.kept.summaryThread,
                                  held: !model.away,
                                },
                                onEmit: {
                                  Shows: ({ shows }) =>
                                    FleetMessage.SetSummaryShows({ shows }),
                                  Stood: ({ at }) => FleetMessage.SummaryStood({ at }),
                                  ShowedThread: ({ shown }) =>
                                    FleetMessage.SummaryThread({ shown }),
                                },
                              }),
                            )
                        : null,
                      (selectedKey === null && !loading) || opening
                        ? h.div
                            .class("lf-fleet-stage-empty")
                            .children(
                              h.p
                                .class("lf-fleet-stage-empty-title")
                                .children(
                                  opening
                                    ? `Opening ${opening.titles[0]}…`
                                    : "No other live pages",
                                ),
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

export default Fleet satisfies WidgetComponent;
