/* `<lf-fleet>`: experimental live-pages rail and framed viewer.
 *
 * Reads this machine's other live pages reactively from `readLivePages` (zero extra
 * polling), saying the pages are loading until the list's first answer. Layout adapts
 * between a docked sidebar, as wide as a fifth of the widget between 14.75rem and
 * 17.25rem, and an overlay drawer via CSS container queries alone (`defaults.css`,
 * `@container (width < 58.75rem)`, below which a framed page would clip its own wide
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
 * State boundaries:
 * - Parked entries (session or page key -> park signature) record through the
 *   `unsent: true` `park` verb so snoozes survive tab closes, sync across browsers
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
 * - Rows hold their places while the reader's pointer or focus is in the sidebar, and
 *   move once both leave it, or once the reader leaves the window, which glides the rows
 *   there (`GlideRows`), or hides the tab. A press on a row or an arrow moves focus into
 *   the framed page, and the rows go on holding while the pointer stays on the sidebar.
 *
 * A Sweep (`s`) steps through every open question on the user and every question waiting
 * in an agent's terminal across unparked pages (`sweepStops`, taken as it starts),
 * opening each page at its question, with a bar saying which stop of how many, and
 * whether the user has answered it since.
 *
 * A launch the user is writing in the New session dialog is Leaf's draft for the
 * `launch` verb, the prompt as its words and the other fields in its payload, so Escape,
 * closing the dialog, a reload and a revision all keep it. Sending records the `launch`
 * action as that draft's generation, which empties the dialog once the log takes it and
 * gives the words back if it refuses them. Images pasted into the prompt upload as the
 * page's media, as in a comment, and the launcher gives the session each file's path
 * (`scripts/launch.py`). The verb asks for the agent's attention:
 * Fleet's agent starts the session and answers in a thread on the page
 * (`instructions/author.md`). End session, beside Park in a session's `···`, saying how
 * many pages it takes where the session holds several, records the `end` action
 * naming one of the session's pages, which asks for the agent's attention the same
 * way: Fleet's agent ends that session in its harness, or asks the user first where
 * ending it would lose work. Close page, in the `···` of each page beneath its
 * session's row, records the `close` action naming that page: Fleet's agent asks the
 * session holding it to close it. No confirmation precedes either press, since the
 * agent's check stands between it and the end, ⌘Z takes the request back, and each
 * harness keeps an ended session's conversation.
 *
 * Sessions without a page, a band folded at the foot of the sidebar, lists the
 * machine's running agent sessions that hold no page Fleet lists, from the
 * `fleet-sessions` data that `scripts/sessions.py` keeps from each harness's own list
 * (`sessionsWithoutPage`), each as a session's row with nothing beneath. Ask for a
 * page, in its `···`, records the `ask` action naming the session, which asks for the
 * agent's attention as End session does: Fleet's agent messages that session to open a
 * page.
 *
 * Each of these draws as a row in the rail (`model.ts`, "What the user asks"). A
 * press on a listed page or session shows its result there at once, "End requested",
 * "Close requested" or "Page requested" on its row, and moves neither the list nor its
 * filter, since the user may be working down it; the request's own row joins as they
 * leave the sidebar. A launch has no such place, so its row draws at once, and the
 * list clears its filter and scrolls to it (`revealed`) as Start closes the dialog; a
 * refusal opens the dialog again on the
 * words. The agent
 * records which thread answers a request and the row's words in the `answers` input
 * (`fleet-answers` data, `scripts/answer.py`), and the row then opens that thread. The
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
  Queue,
  Renderer,
  Schema,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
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
  type WidgetState,
  withKeys,
} from "/runtime/effect-widget.js";
import { OpenThread, readThreads } from "/runtime/threads.js";
import {
  actionPress,
  offerAttributes,
  pressAttributes,
  radioGroup,
  searchFieldMarks,
  searchFieldView,
} from "/runtime/lib/controls.js";
import { listenEvents } from "/runtime/lib/effect-helpers.js";
import { iconSvg } from "/runtime/lib/icon-paths.js";
import { TitleWhereCut, tooltip } from "/runtime/lib/tooltip.js";
import { counted } from "/runtime/lib/words.js";
import {
  asSearchField,
  draft,
  focusDestination,
  readLivePages,
  scrollIntoView,
  WidgetField,
} from "/runtime/widget-api.js";
import {
  addressedPage,
  agentOrder,
  agentReason,
  buildRailSections,
  dedupedUnreadThreads,
  entryRows,
  type FleetPage,
  type FleetRequest,
  fleetRequests,
  isHeld,
  isParked,
  isTerminalBlocked,
  type FleetSession,
  HARNESS_NAMES,
  needsAttention,
  normalizePages,
  questionTotal,
  PAGE_PARAM,
  pageAfterPark,
  pageMetaParts,
  type ParkedMap,
  parkedPages,
  type PriorityCounter,
  priorityCounters,
  type RailEntry,
  railEntries,
  type RailGroup,
  railRows,
  type RailSection,
  requestNeedsUser,
  type RowSubtitle,
  rowSubtitle,
  rowTooltipDetail,
  nextSweepStop,
  type StandingMark,
  type SweepStop,
  sweepStopAnswered,
  sessionKey,
  sessionPlace,
  steppingOrder,
  sweepStops,
  syncRailOrder,
  type ThreadStandings,
  toggleParked,
  visiblePagesInSections,
  waitingTitle,
} from "./model.js";
import type {
  DataFleetAnswers,
  DataFleetOrder,
  DataFleetSessions,
} from "../../../browser/types/contract.js";
import { GlideRows } from "./glide.js";
import { type FocusSurface, makeStageMount } from "./stage.js";

const LivePages = UiAtom.share(
  Atom.make((get) => {
    const pages = readLivePages(get);
    return pages === null
      ? null
      : normalizePages(pages, {
          protocol: location.protocol,
          hostname: location.hostname,
        });
  }),
  { name: "Fleet.livePages" },
);

const NO_PAGES: readonly FleetPage[] = [];

/** How the page's threads stand, for the ones that answer a request. */
const Threads = UiAtom.share(
  Atom.make((get): ThreadStandings =>
    Object.fromEntries(
      readThreads(get).threads.map((thread) => [
        thread.id,
        {
          resolved: thread.resolved !== null,
          onUser: thread.leading?.next_actor === "user",
          unread: Object.keys(thread.unread).length > 0,
        },
      ]),
    ),
  ).pipe(Atom.withEquality(Equal.equals)),
  { name: "Fleet.threads" },
);

const RailGroupSchema = Schema.Literals(["attention", "repo"]);
const RailBandSchema = Schema.Literals([
  "needs_attention",
  "working",
  "stranded",
  "quiet",
]);
const RailSlotSchema = Schema.Struct({
  band: RailBandSchema,
  idle: Schema.Boolean,
  seq: Schema.Number,
});
const WaitingSchema = Schema.Struct({
  questions: Schema.Array(Schema.String),
  unread: Schema.Array(Schema.String),
});
const AgentPlaceSchema = Schema.Struct({
  rank: Schema.Number,
  why: Schema.String,
  waiting: WaitingSchema,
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
  railGroup: RailGroupSchema,
  railHidden: Schema.Boolean,
  railOverlayOpen: Schema.Boolean,
  quietOpen: Schema.Boolean,
  strandedOpen: Schema.Boolean,
  parkedOpen: Schema.Boolean,
  sessionsOpen: Schema.Boolean,
  popoverKey: Schema.NullOr(Schema.String),
  popoverSection: Schema.NullOr(Schema.String),
  railOrder: Schema.Record(Schema.String, RailSlotSchema),
  railSeq: Schema.Number,
  pointerInRail: Schema.Boolean,
  focusInRail: Schema.Boolean,
  // While the reader's pointer or focus is in the sidebar: the agent's order, what
  // waited on the user in each row, and the requests and which needed them, as they stood
  // when the reader entered it.
  held: Schema.NullOr(
    Schema.Struct({
      order: Schema.Record(Schema.String, AgentPlaceSchema),
      waiting: Schema.Record(Schema.String, WaitingSchema),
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
  StepRowFocus: { delta: Schema.Number },
  FocusRowAt: { last: Schema.Boolean },
  OpenFirstMatch: {},
  SetGroup: { group: RailGroupSchema },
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
  ReturnedFromPage: {},
  DismissOverlayOrSearch: {},
  OpenComposer: {},
  CloseComposer: {},
  PromptEdited: { value: Schema.String },
  SendLaunch: {},
  LaunchReady: {
    attempt: Schema.String,
    asked: Schema.String,
    prompt: Schema.String,
    fields: Schema.Record(Schema.String, Schema.String),
  },
  LaunchRefused: {},
  PromptWanted: {},
  RequestShown: {},
  OpenAnswer: { thread: Schema.String },
});

type FleetMessage = typeof FleetMessage.Type;

const HostRef = Renderer.ref<HTMLElement>("Fleet.host");
const SearchRef = Html.ref("Fleet.search", "input");
const RowRef = Html.ref("Fleet.row", "button");
const HideRailRef = Html.ref("Fleet.hideRail", "button");
const ShowRailRef = Html.ref("Fleet.showRail", "button");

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

// A Fleet drawn anew, as a revision draws it, already holds the list: once the field
// stands, Fleet takes in the pages it mounted with.
const SearchFieldMount = Mount.make(
  "Fleet.SearchField",
  {},
  (field: HTMLInputElement) =>
    Effect.sync(() => {
      asSearchField(field);
      return FleetMessage.PagesChanged();
    }),
);

/* The New session dialog's fields beside its prompt, each standing for one key of the
 * `launch` draft's payload. They hold what the user types as they type it, writing it to
 * the draft in the same task, and take the draft's reading wherever it differs from
 * theirs, as when a send empties the draft or a refusal gives it back, so the echo of
 * their own typing writes nothing. Resume writing reaches the draft's words with the
 * dialog shut, so it opens the dialog and lands in the prompt. */
const LAUNCH_FIELDS = ["repo", "harness", "branch", "model"] as const;
type LaunchFields = Partial<Record<(typeof LAUNCH_FIELDS)[number], string>>;

const HARNESS_ITEMS: readonly { readonly id: string; readonly label: string }[] = [
  { id: "", label: "Fleet’s agent picks" },
  ...Object.entries(HARNESS_NAMES).map(([id, label]) => ({ id, label })),
];

const launchFields = (payload: unknown): LaunchFields =>
  payload && typeof payload === "object" ? (payload as LaunchFields) : {};

const LaunchFieldsMount = Mount.makeStream(
  "Fleet.LaunchFields",
  { args: { widget: Schema.String } },
  (fields: HTMLElement, { widget }: { readonly widget: string }) =>
    Stream.callback<FleetMessage>((queue) =>
      Effect.gen(function* () {
        const kept = draft(widget, "launch");
        const dialog = fields.closest("dialog");
        const controls = () =>
          fields.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[name]");
        const show = (payload: unknown) => {
          const values = launchFields(payload);
          for (const control of controls()) {
            const value = values[control.name as keyof LaunchFields] ?? "";
            if (control.value !== value) control.value = value;
          }
        };
        const write = (event: Event) => {
          const control = event.target as HTMLInputElement | HTMLSelectElement;
          if (!control.name) return;
          const current = kept.read();
          kept.save(current?.text ?? "", {
            ...launchFields(current?.payload),
            [control.name]: control.value,
          });
        };
        show(kept.read()?.payload);
        const stop = kept.watch((_text, payload) => show(payload), {
          resume: () =>
            dialog && {
              where: dialog.open ? dialog : (fields.closest("lf-fleet") ?? dialog),
              input: () =>
                dialog.querySelector<HTMLElement & { value: string }>(
                  '[name="prompt"]',
                ),
              open: () => {
                Queue.offerUnsafe(queue, FleetMessage.OpenComposer());
              },
              present: () =>
                dialog.open ||
                new Promise<void>((shown) =>
                  dialog.addEventListener("toggle", () => shown(), { once: true }),
                ),
            },
        });
        fields.addEventListener("input", write);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            stop();
            fields.removeEventListener("input", write);
          }),
        );
      }),
    ),
);

const SaveLaunchPrompt = Command.make(
  "Fleet.saveLaunchPrompt",
  { args: { widget: Schema.String, text: Schema.String } },
  ({ widget, text }) =>
    Effect.sync(() => {
      const kept = draft(widget, "launch");
      const current = kept.read();
      if (text || current) kept.save(text, current?.payload);
      return Component.noop;
    }),
);

/* Reads the launch the draft holds, to be sent as that generation of it. Empty fields are
 * left to the agent. A send from the fields with no prompt written takes the user to the
 * prompt. */
const ReadLaunch = Command.make(
  "Fleet.readLaunch",
  { args: { widget: Schema.String } },
  ({ widget }) =>
    Effect.sync(() => {
      const generation = draft(widget, "launch").read();
      const prompt = generation?.text.trim();
      if (!generation || !prompt) return FleetMessage.PromptWanted();
      const values = launchFields(generation.payload);
      const fields = LAUNCH_FIELDS.flatMap((name) => {
        const value = values[name]?.trim();
        return value ? [[name, value] as const] : [];
      });
      return FleetMessage.LaunchReady({
        attempt: generation.attempt,
        asked: new Date().toISOString(),
        prompt,
        fields: Object.fromEntries(fields),
      });
    }),
);

/* Dates a request about one page or session, its `subject`, and makes its id of both. */
const DateRequest = Command.make(
  "Fleet.dateRequest",
  { args: { subject: Schema.String, ...RequestFields } },
  ({ subject, verb, detail, says }) =>
    Effect.sync(() => {
      const asked = new Date().toISOString();
      const request = `${subject}@${asked}`;
      return FleetMessage.RequestReady({ request, asked, verb, detail, says });
    }),
);

const ComposerRef = Html.ref("Fleet.composer", "dialog");

const FocusPromptCmd = Command.make("Fleet.focusPrompt", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const dialog = Option.getOrNull(yield* refs.lookup(ComposerRef));
    const prompt = dialog?.querySelector<HTMLElement>('[name="prompt"]');
    if (prompt) focusDestination(prompt, "move");
    return Component.noop;
  }),
);

// Brings a launch the user just made into the list's view as its row is drawn, with its
// band's head where the band fits.
const RevealRequest = Mount.make("Fleet.revealRequest", {}, (row: HTMLElement) =>
  Effect.sync(() => {
    scrollIntoView(row, { block: "nearest", including: row.closest(".lf-fleet-band") });
    return FleetMessage.RequestShown();
  }),
);

// The reader leaving the window. Focus moving into the framed page, as a press on a row
// moves it with the pointer still on the rail, blurs the window too but leaves the
// document focused.
const LeftWindow = Subscription.make("Fleet.leftWindow", null, () =>
  listenEvents<FleetMessage>((send, signal) => {
    const left = () => {
      if (!document.hasFocus()) send(FleetMessage.Settle({ glide: true }));
    };
    window.addEventListener("blur", left, { signal });
  }),
);

const StageMount = makeStageMount<FleetMessage>({
  onReturn: () => FleetMessage.ReturnedFromPage(),
  onFocus: (surface: FocusSurface) => FleetMessage.FocusChanged({ surface }),
});

const SEARCH_MARKS = searchFieldMarks("lf-fleet-search", {
  name: "fleet-filter",
  label: "Filter pages",
  placeholder: "Filter…",
});

const GROUP_ITEMS: readonly { readonly id: RailGroup; readonly label: string }[] = [
  { id: "attention", label: "Attention" },
  { id: "repo", label: "Repo" },
];

const KEPT_KEYS = [
  "railHidden",
  "railGroup",
  "quietOpen",
  "strandedOpen",
  "parkedOpen",
  "sessionsOpen",
] as const;

function readParked(state: WidgetState | undefined): ParkedMap {
  const reading = state?.park;
  return reading && "action" in reading && reading.action
    ? (reading.detail.parked as ParkedMap)
    : {};
}

function keepValue(
  props: { readonly id?: string | undefined; readonly scope?: string | undefined },
  name: (typeof KEPT_KEYS)[number],
  value: unknown,
) {
  return props.id
    ? Kept.set({ id: props.id, name, scope: props.scope }, value)
    : undefined;
}

const recordPark = (parked: ParkedMap, entry: RailEntry, nowParked: boolean) =>
  RecordAction.make({
    verb: "park",
    detail: { parked },
    says: nowParked ? `Parked ${entry.title}` : `Unparked ${entry.title}`,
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
  const arrival = addressedPage(pages, model.addressed) ?? visible[0] ?? pages[0];
  return arrival?.page_key ?? null;
}

/** The machine's running sessions, as `fleet-sessions` lists them. */
const runningSessions = (props: FleetProps) => props.sessions?.value?.sessions ?? [];

/** The rail as the reader sees it: its entries (`railEntries`), each unparked entry's
 *  slot (`syncRailOrder`, held while the reader is in the sidebar), the agent's order it
 *  draws (the one held as they entered the sidebar, or else the latest), and the
 *  sections, visible pages and shown page those make. Only what draws or steps through
 *  rows passes `requests`. The machine's running sessions fill Sessions without a
 *  page; the view passes none until the pages have loaded. */
function railOf(
  pages: readonly FleetPage[],
  props: FleetProps,
  model: FleetModel,
  {
    parked = readParked(props.state),
    requests = [],
    sessions = runningSessions(props),
  }: {
    readonly parked?: ParkedMap;
    readonly requests?: readonly FleetRequest[];
    readonly sessions?: readonly FleetSession[];
  } = {},
) {
  const entries = railEntries(pages);
  const synced = syncRailOrder(
    entries,
    parked,
    model.railOrder,
    model.railSeq,
    model.held !== null,
  );
  const ranks = model.held?.order ?? agentOrder(props.order?.value);
  const sections = buildRailSections(entries, {
    group: model.railGroup,
    search: model.search,
    parked,
    railOrder: synced.order,
    agentOrder: ranks,
    requests,
    heldRequests: model.held?.requests ?? null,
    quietOpen: model.quietOpen,
    strandedOpen: model.strandedOpen,
    parkedOpen: model.parkedOpen,
    sessions,
    agent: props.sessions?.value?.agent ?? null,
    sessionsOpen: model.sessionsOpen,
  });
  const visible = visiblePagesInSections(sections);
  return {
    ...synced,
    entries,
    ranks,
    sections,
    visible,
    selectedKey: resolveSelectedKey(pages, visible, model),
  };
}

/** What the user has asked of Fleet's agent, as the page holds it now. */
const requestsOf = (props: FleetProps, threads: ThreadStandings) =>
  fleetRequests(props.state, props.answers?.value, threads);

/** The agent's order, what waits on the user in each entry, and the requests and which
 *  need them, as they stand now. */
function heldNow(
  pages: readonly FleetPage[],
  requests: readonly FleetRequest[],
  props: FleetProps,
) {
  return {
    order: agentOrder(props.order?.value),
    waiting: Object.fromEntries(
      railEntries(pages).map((entry) => [entry.key, entry.waiting]),
    ),
    requests: Object.fromEntries(
      requests.map((request) => [request.id, requestNeedsUser(request)]),
    ),
  };
}

/** The reader's pointer or focus entering or leaving the sidebar: entering holds what
 *  `heldNow` reads as it stands, and every row's slot (`syncRailOrder`); leaving lets go
 *  of it all, gliding the rows that move. */
function railPresence(
  pages: readonly FleetPage[],
  requests: readonly FleetRequest[],
  props: FleetProps,
  model: FleetModel,
  inside: boolean,
) {
  if (inside) return { held: () => model.held ?? heldNow(pages, requests, props) };
  if (model.held === null) return {};
  const { order, seq } = railOf(pages, props, { ...model, held: null });
  return {
    held: null,
    railOrder: () => order,
    railSeq: seq,
    glide: model.glide + 1,
  };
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
    popoverKey: null,
    popoverSection: null,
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
function parking(
  pages: readonly FleetPage[],
  props: FleetProps,
  model: FleetModel,
  entry: RailEntry,
) {
  const entries = railEntries(pages);
  const { parked: nextParked, nowParked } = toggleParked(
    entries,
    readParked(props.state),
    entry,
  );
  const nowHidden = parkedPages(entries, nextParked);
  const holds = (key: string | undefined) =>
    entry.pages.some((page) => page.page_key === key);
  const { sweep } = model;
  const atStop = nowParked && holds(sweep?.stops[sweep.index]?.pageKey);
  const stop =
    sweep && atStop ? nextSweepStop(sweep.stops, sweep.index, 1, nowHidden) : null;
  const shown = railOf(pages, props, model).selectedKey;
  const next =
    nowParked && stop === null && shown !== null && holds(shown)
      ? pageAfterPark(pages, nowHidden, shown)
      : null;
  const synced = railOf(pages, props, model, { parked: nextParked });
  const fields = {
    railOrder: () => synced.order,
    railSeq: synced.seq,
    ...(sweep && stop !== null
      ? sweepStopFields(pages, model, sweep.stops, stop)
      : next
        ? showing(model, next.page_key)
        : {}),
    ...(atStop && stop === null ? { sweep: null } : {}),
    popoverKey: null,
    popoverSection: null,
    parkedKeys: () => [
      ...model.parkedKeys.filter((key) => key !== entry.key),
      ...(nowParked ? [entry.key] : []),
    ],
  };
  return {
    fields,
    record: recordPark(nextParked, entry, nowParked),
    focus: next ? FocusRowCmd.make({ key: next.page_key }) : null,
  };
}

/** The open section drawing the row `key` names (`entryRows`, or a session without a
 *  page by `sessionKey`). */
function openSectionOf(
  sections: readonly RailSection[],
  key: string | null,
): string | null {
  if (key === null) return null;
  return (
    sections.find(
      (section) =>
        section.drawn.some((entry) => entryRows(entry).includes(key)) ||
        (section.open &&
          section.sessions.some((session) => sessionKey(session) === key)),
    )?.id ?? null
  );
}

const liveAge = (h: Html.H<FleetMessage>, ts: string | null) =>
  ts ? h.el("lf-age").attr("datetime", ts) : null;

const lineCounts = (h: Html.H<FleetMessage>, added: number, removed: number) => [
  h.span.class("lf-fleet-added").children(`+${added.toLocaleString()}`),
  " ",
  h.span.class("lf-fleet-removed").children(`−${removed.toLocaleString()}`),
];

/** A row's lines: its mark, title, unread dot and counts, over its subtitle and what its
 *  session has changed that hasn't landed (`changes`), or its age where that is nothing.
 *  A page's row beneath its session's draws no mark, and a second line only to say what
 *  the user asked of the page. */
function rowLines(
  h: Html.H<FleetMessage>,
  row: {
    readonly mark: StandingMark | "asked" | "failed" | null;
    readonly title: string;
    readonly unread: number;
    readonly counters: readonly PriorityCounter[];
    readonly subtitle: RowSubtitle | null;
    readonly ts: string | null;
    readonly changes?: FleetSession["changes"];
  },
) {
  const { mark, title, unread, counters, subtitle, ts, changes = [] } = row;
  const age = liveAge(h, ts);
  const open = changes.filter(({ landed }) => !landed);
  const added = open.reduce((sum, change) => sum + change.added, 0);
  const removed = open.reduce((sum, change) => sum + change.removed, 0);
  return [
    h.div.class("lf-fleet-row-main").children(
      mark === null
        ? null
        : h.span
            .class("lf-fleet-mark")
            .attr("data-lf-mark-kind", mark)
            .attr("aria-hidden", "true"),
      h.span.class("lf-fleet-row-title").children(title),
      unread > 0
        ? h.span
            .class("lf-fleet-unread")
            .attr("role", "img")
            .attr("aria-label", `${unread} unread`)
        : null,
      counters.map((counter) =>
        h.span
          .class("lf-fleet-count")
          .attr("data-lf-count-kind", counter.kind)
          .attr("aria-label", counter.title)
          .children(counter.text),
      ),
    ),
    subtitle === null
      ? null
      : h.div
          .class("lf-fleet-row-sub")
          .attr("data-lf-unmarked", mark === null ? "" : undefined)
          .children(
            h.span
              .class("lf-fleet-sub-text")
              .attr(
                "data-lf-voice",
                subtitle.voice === "interface" ? undefined : subtitle.voice,
              )
              .attr(
                "data-lf-tone",
                subtitle.tone === "default" ? undefined : subtitle.tone,
              )
              .children(subtitle.text, subtitle.dated && age ? [" ", age] : null),
            added > 0 || removed > 0
              ? h.span.class("lf-fleet-sub-end").children(lineCounts(h, added, removed))
              : subtitle.dated
                ? null
                : age?.attr("class", "lf-fleet-sub-end"),
          ),
  ];
}

/** What a row says, in Leaf's words, of a request the user made of it until the agent
 *  answers. */
const requestedLine = (text: string): RowSubtitle => ({
  text,
  voice: "leaf",
  tone: "default",
  dated: false,
});

/** A row's `···` (`trigger`) and the menu it opens (`box`), which the row fills with its
 *  words over its actions. */
function rowMenu(
  h: Html.H<FleetMessage>,
  key: string,
  title: string,
  options: { readonly open: boolean; readonly exhibit: boolean },
) {
  const { open, exhibit } = options;
  const popId = h.id("pop", key);
  const label = `Details and actions for ${title}`;
  return {
    popId,
    trigger: h.span.class("lf-fleet-more-slot").children(
      actionPress(
        h,
        "symbol",
        "lf-fleet-more-btn",
        label,
        { action: "more", key: `more:${key}`, disabled: exhibit || open },
        (press) =>
          press
            .attr("popovertarget", popId)
            .attr("aria-haspopup", "dialog")
            // `dom/layer-stack.js` updates `aria-expanded` on `popovertarget` triggers.
            .attr("aria-expanded", "false")
            .attr("disabled", exhibit ? "" : undefined),
      ),
    ),
    box: h.div
      .key(popId)
      .attr("id", popId)
      .class("lf-popover lf-fleet-popover")
      .attr("popover", "auto")
      .attr("role", "dialog")
      .attr("aria-label", label)
      .on("toggle", ({ open: shown }) =>
        FleetMessage.PopoverToggled({ key, open: shown }),
      ),
  };
}

/** The head of a row's menu: its title over where its session works, its agent and its
 *  age. */
function menuHead(
  h: Html.H<FleetMessage>,
  title: string,
  meta: readonly string[],
  ts: string | null,
) {
  const age = liveAge(h, ts);
  return h.div
    .class("lf-fleet-pop-head")
    .children(
      h.div.class("lf-fleet-pop-title").children(title),
      meta.length > 0 || age
        ? h.div
            .class("lf-fleet-pop-meta")
            .children(meta.join(" · "), meta.length > 0 && age ? " · " : null, age)
        : null,
    );
}

/** What a session has changed, in its menu: a line for each worktree or branch that adds
 *  or removes lines or has landed, named by its branch, or by its directory where HEAD
 *  is detached. */
function menuChanges(h: Html.H<FleetMessage>, changes: FleetSession["changes"]) {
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
    exhibit,
    pending = false,
  }: { readonly exhibit: boolean; readonly pending?: boolean },
) =>
  h.button
    .attrs(pressAttributes("word", "lf-fleet-pop-act"))
    .attrs({ popovertarget: popId, popovertargetaction: "hide" })
    .attr("disabled", exhibit ? "" : undefined)
    .attr("aria-disabled", pending ? "true" : undefined)
    .on("click", () => (pending ? undefined : message))
    .children(words);

const openTab = (h: Html.H<FleetMessage>, page: FleetPage) =>
  page.url
    ? h.a
        .class("lf-fleet-pop-link")
        .attr("href", page.url)
        .attr("target", "_blank")
        .attr("rel", "noopener")
        .children("Open tab")
    : null;

/** A row's shell, which the rail glides by `key` and anchors the row's menu to. A
 *  session of several pages (`session`) and each page beneath it (`beneath`) stand in
 *  their band beside every other row, so a page's row keeps its node, with the focus
 *  and menu the user has on it, as its session gains or loses pages. */
const rowShell = (
  h: Html.H<FleetMessage>,
  key: string,
  options: {
    readonly active: boolean;
    readonly popoverOpen: boolean;
    readonly showInlineUnpark: boolean;
    readonly place?: "session" | "beneath" | undefined;
  },
) =>
  h.div
    .key(key)
    .class("lf-fleet-row-shell")
    .attr("data-lf-glide", key)
    .attr("data-lf-row", options.place)
    .attr("data-lf-active", options.active ? "1" : "0")
    .attr("data-lf-has-unpark", options.showInlineUnpark ? "1" : "0")
    .attr("data-lf-popover-open", options.popoverOpen ? "1" : "0");

/** The Unpark that stands beside the press of a row in Parked. */
const unparkPress = (h: Html.H<FleetMessage>, entry: RailEntry, exhibit: boolean) =>
  h.button
    .attrs(pressAttributes("word", "lf-fleet-unpark-btn"))
    .attr("disabled", exhibit ? "" : undefined)
    .on("click", FleetMessage.TogglePark({ key: entry.key }))
    .children("Unpark");

type RowOptions = {
  // The key of the page the stage shows, listed or not.
  readonly selectedKey: string | null;
  readonly focusSurface: FocusSurface;
  readonly group: RailGroup;
  readonly popoverKey: string | null;
  readonly exhibit: boolean;
  // The keys of the shown page's row, which stand on its button alone.
  readonly shownRow: WidgetKeys;
  // The user's requests, which a row they are about says it stands for.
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

/** The user's request to end the entry's session, until the agent answers it. */
const endingOf = (entry: RailEntry, requests: readonly FleetRequest[]) =>
  requests.find(
    ({ verb, about, line }) =>
      verb === "end" &&
      line === null &&
      entry.pages.some((page) => page.page_key === about),
  );

/** What the session holding the entry has changed, as the machine's list says of the id
 *  its pages' listings name, since they name no harness. */
const changesOf = (entry: RailEntry, running: readonly FleetSession[]) =>
  running.find(({ session }) => session === entry.session)?.changes ?? [];

/** A page's row: two lines where it stands for its entry, a session holding it alone or
 *  a page no session holds (`entry`), and one line beneath its session's row. Its menu
 *  lists what waits on the user in the page, over what its session has changed, Park and
 *  End session for its entry, or Close page beneath a session's row. */
function renderPageRow(
  h: Html.H<FleetMessage>,
  page: FleetPage,
  lead: FleetPage,
  entry: { readonly entry: RailEntry; readonly options: EntryOptions } | null,
  options: RowOptions,
) {
  const { selectedKey, focusSurface, group, popoverKey, exhibit, shownRow, requests } =
    options;
  const active = selectedKey === page.page_key;
  const popoverOpen = popoverKey === page.page_key;
  const ending = entry && endingOf(entry.entry, requests);
  const changes = entry ? changesOf(entry.entry, options.running) : [];
  const closing = requests.find(
    ({ verb, about, line }) =>
      verb === "close" && about === page.page_key && line === null,
  );
  const subtitle: RowSubtitle | null = entry
    ? ending
      ? requestedLine("End requested")
      : rowSubtitle(page, group, entry.options.reason)
    : closing
      ? requestedLine("Close requested")
      : null;
  const [meta = "", ...notes] = rowTooltipDetail(page);
  const age = liveAge(h, page.activity.ts);
  const button = h.button
    .ref(RowRef.at(page.page_key))
    .attrs(pressAttributes("row", "lf-fleet-row"))
    .attr("data-lf-pill", "")
    .attr("data-lf-soft", active && focusSurface === "page" ? "" : undefined)
    .attr("aria-current", active ? "page" : undefined)
    .attr("data-lf-detached", page.activity.presence === "gone" ? "1" : undefined)
    .attr("data-lf-attention", needsAttention(page) ? "1" : undefined)
    .attr("data-lf-held", entry?.options.held ? "1" : undefined)
    .attr("disabled", exhibit ? "" : undefined)
    .on(
      "click",
      FleetMessage.SelectPage({ pageKey: page.page_key, target: null, thread: null }),
    )
    .children(
      rowLines(h, {
        mark: entry ? page.standing.mark : null,
        title: page.title,
        unread: page.threads.unread,
        counters: priorityCounters(page, lead),
        subtitle,
        ts: (ending ?? closing)?.asked ?? (entry ? page.activity.ts : null),
        changes,
      }),
    );
  const row = tooltip(h, active ? shownRow.scope(button) : button, {
    key: `row:${page.page_key}`,
    side: "inline-end",
    name: page.title,
    detail: [meta && age ? h.span.children(meta, " · ", age) : meta || age, ...notes],
    disabled: exhibit || popoverOpen,
  });
  const menu = rowMenu(h, page.page_key, page.title, { open: popoverOpen, exhibit });
  const session = entry?.entry.session ?? null;
  const showInlineUnpark = entry?.options.showInlineUnpark ?? false;
  return rowShell(h, page.page_key, {
    active,
    popoverOpen,
    showInlineUnpark,
    place: entry ? undefined : "beneath",
  }).children(
    entry && showInlineUnpark
      ? h.div
          .class("lf-fleet-parked-bar")
          .children(row, unparkPress(h, entry.entry, exhibit))
      : row,
    menu.trigger,
    menu.box.children(
      pageMenuItems(h, page, menu.popId, exhibit),
      menuChanges(h, changes),
      h.div
        .class("lf-fleet-pop-foot")
        .children(
          entry
            ? menuAct(
                h,
                menu.popId,
                entry.options.parked ? "Unpark" : "Park",
                FleetMessage.TogglePark({ key: entry.entry.key }),
                { exhibit },
              )
            : null,
          entry && session !== null
            ? menuAct(
                h,
                menu.popId,
                "End session",
                FleetMessage.EndSession({ key: entry.entry.key }),
                { exhibit, pending: Boolean(ending) },
              )
            : null,
          entry
            ? null
            : menuAct(
                h,
                menu.popId,
                "Close page",
                FleetMessage.ClosePage({ pageKey: page.page_key }),
                { exhibit, pending: Boolean(closing) },
              ),
          openTab(h, page),
        ),
    ),
  );
}

/** A session holding several pages: its own row, with the mark and status line of its
 *  lead page (`leadPage`) or the agent's reason, over a one-line row for each page. A
 *  press on its row opens the shown page where that is one of its own, and its first
 *  page otherwise. Its menu holds what the session has changed, and Park and End session
 *  for all of it. */
function renderSession(
  h: Html.H<FleetMessage>,
  entry: RailEntry,
  options: EntryOptions,
) {
  const { selectedKey, group, popoverKey, exhibit, held, parked, showInlineUnpark } =
    options;
  const { lead } = entry;
  const popoverOpen = popoverKey === entry.key;
  const ending = endingOf(entry, options.requests);
  const changes = changesOf(entry, options.running);
  const shown = entry.pages.find((page) => page.page_key === selectedKey);
  const meta = pageMetaParts(lead);
  const age = liveAge(h, lead.activity.ts);
  const button = h.button
    .ref(RowRef.at(entry.key))
    .attrs(pressAttributes("row", "lf-fleet-row"))
    .attr("data-lf-pill", "")
    .attr("data-lf-attention", entry.pages.some(needsAttention) ? "1" : undefined)
    .attr("data-lf-held", held ? "1" : undefined)
    .attr("disabled", exhibit ? "" : undefined)
    .on(
      "click",
      FleetMessage.SelectPage({
        pageKey: (shown ?? entry.pages[0]).page_key,
        target: null,
        thread: null,
      }),
    )
    .children(
      rowLines(h, {
        mark: lead.standing.mark,
        title: entry.title,
        unread: 0,
        counters: [],
        subtitle: ending
          ? requestedLine("End requested")
          : rowSubtitle(lead, group, options.reason),
        ts: ending?.asked ?? lead.activity.ts,
        changes,
      }),
    );
  const row = tooltip(h, button, {
    key: `row:${entry.key}`,
    side: "inline-end",
    name: entry.title,
    detail: [
      meta.length > 0 && age
        ? h.span.children(meta.join(" · "), " · ", age)
        : meta.join(" · ") || age,
    ],
    disabled: exhibit || popoverOpen,
  });
  const menu = rowMenu(h, entry.key, entry.title, { open: popoverOpen, exhibit });
  return [
    rowShell(h, entry.key, {
      active: false,
      popoverOpen,
      showInlineUnpark,
      place: "session",
    }).children(
      showInlineUnpark
        ? h.div
            .class("lf-fleet-parked-bar")
            .children(row, unparkPress(h, entry, exhibit))
        : row,
      menu.trigger,
      menu.box.children(
        menuHead(h, entry.title, meta, lead.activity.ts),
        menuChanges(h, changes),
        h.div
          .class("lf-fleet-pop-foot")
          .children(
            menuAct(
              h,
              menu.popId,
              parked ? "Unpark" : "Park",
              FleetMessage.TogglePark({ key: entry.key }),
              { exhibit },
            ),
            menuAct(
              h,
              menu.popId,
              `End session · ${entry.pages.length} pages`,
              FleetMessage.EndSession({ key: entry.key }),
              { exhibit, pending: Boolean(ending) },
            ),
          ),
      ),
    ),
    ...entry.pages.map((page) => renderPageRow(h, page, lead, null, options)),
  ];
}

const sessionName = (session: FleetSession) => session.name || "Untitled session";

/** A running session holding no page Fleet lists: a session's row with nothing beneath,
 *  by its name over its harness and where it works, whose menu holds what it has
 *  changed and asks Fleet's agent to get it a page. */
function renderUnpaged(
  h: Html.H<FleetMessage>,
  session: FleetSession,
  options: RowOptions,
) {
  const { popoverKey, exhibit, requests } = options;
  const key = sessionKey(session);
  const name = sessionName(session);
  const popoverOpen = popoverKey === key;
  const asking = requests.find(
    ({ verb, about, line }) => verb === "ask" && about === key && line === null,
  );
  const place = sessionPlace(session);
  const menu = rowMenu(h, key, name, { open: popoverOpen, exhibit });
  return rowShell(h, key, {
    active: false,
    popoverOpen,
    showInlineUnpark: false,
  }).children(
    h.div.class("lf-fleet-row lf-fleet-unpaged").children(
      rowLines(h, {
        mark: null,
        title: name,
        unread: 0,
        counters: [],
        subtitle: asking
          ? requestedLine("Page requested")
          : { text: place, voice: "interface", tone: "default", dated: false },
        ts: asking?.asked ?? null,
        changes: session.changes,
      }),
    ),
    menu.trigger,
    menu.box.children(
      menuHead(h, name, [place], null),
      menuChanges(h, session.changes),
      h.div.class("lf-fleet-pop-foot").children(
        menuAct(
          h,
          menu.popId,
          "Ask for a page",
          FleetMessage.AskForPage({
            harness: session.harness,
            session: session.session,
            name,
          }),
          { exhibit, pending: Boolean(asking) },
        ),
      ),
    ),
  );
}

/** A request's row: what the user asked over how it stands, "Requested" until the agent
 *  answers and then the agent's words, which opens the thread holding the answer. */
function renderRequest(
  h: Html.H<FleetMessage>,
  request: FleetRequest,
  options: { readonly revealed: boolean; readonly exhibit: boolean },
) {
  const { revealed, exhibit } = options;
  const { id, title, asked, line, failed, thread, onUser, unread } = request;
  const shell = h.div
    .key(id)
    .class("lf-fleet-row-shell lf-fleet-request")
    .attr("data-lf-glide", id)
    .pipe((box) => (revealed ? box.onMount(RevealRequest()) : box));
  const lines = rowLines(h, {
    mark: failed ? "failed" : onUser ? "waiting_me" : line === null ? "asked" : "idle",
    title,
    unread: unread ? 1 : 0,
    counters: onUser ? [{ kind: "questions", text: "1", title: "1 question" }] : [],
    subtitle: {
      text: line ?? "Requested",
      voice: line === null ? "leaf" : "agent",
      tone: failed ? "danger" : "default",
      dated: false,
    },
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
      h.button
        .ref(RowRef.at(id))
        .attrs(pressAttributes("row", "lf-fleet-row"))
        .attr("data-lf-pill", "")
        .attr(
          "data-lf-attention",
          requestNeedsUser(request) || unread ? "1" : undefined,
        )
        .attr("disabled", exhibit ? "" : undefined)
        .on("click", FleetMessage.OpenAnswer({ thread }))
        .children(lines),
      {
        key: `row:${id}`,
        side: "inline-end",
        name: title,
        detail: line ? [line] : [],
        disabled: exhibit,
      },
    ),
  );
}

/** The words of a page's menu: its head, and what waits on the user in the page, each of
 *  which opens the page at it. */
function pageMenuItems(
  h: Html.H<FleetMessage>,
  page: FleetPage,
  popId: string,
  exhibit: boolean,
) {
  const waitsTerminal = isTerminalBlocked(page);
  const unread = dedupedUnreadThreads(page);
  const hasItems = waitsTerminal || page.questions.length > 0 || unread.length > 0;
  const emptyText = page.activity.detail || page.standing.text || "No questions.";

  return [
    menuHead(h, page.title, pageMetaParts(page), page.activity.ts),
    h.div.class("lf-fleet-pop-body").children(
      waitsTerminal || page.questions.length > 0
        ? h.div.class("lf-fleet-pop-section").children(
            h.div
              .class("lf-fleet-pop-label")
              .attr("data-lf-tone", "ok")
              .children("Questions"),
            waitsTerminal
              ? h.button
                  .key("terminal")
                  .attrs(pressAttributes("row", "lf-fleet-pop-item"))
                  .attrs({ popovertarget: popId, popovertargetaction: "hide" })
                  .attr("disabled", exhibit ? "" : undefined)
                  .on(
                    "click",
                    FleetMessage.SelectPage({
                      pageKey: page.page_key,
                      target: null,
                      thread: null,
                    }),
                  )
                  .children(
                    h.span
                      .class("lf-fleet-pop-glyph")
                      .attr("aria-hidden", "true")
                      .children(">_"),
                    h.span
                      .class("lf-fleet-pop-text")
                      .children(
                        page.activity.observed || "Question waiting in the terminal",
                      ),
                    h.span.class("lf-fleet-pop-kind").children("Terminal"),
                  )
              : null,
            page.questions.map((item) => {
              const kind =
                item.kind === "message"
                  ? "Reply"
                  : item.kind === "update"
                    ? "Send it again"
                    : "Question";
              return h.button
                .key(`questions:${item.id}`)
                .attrs(pressAttributes("row", "lf-fleet-pop-item"))
                .attrs({ popovertarget: popId, popovertargetaction: "hide" })
                .attr("disabled", exhibit ? "" : undefined)
                .on(
                  "click",
                  FleetMessage.SelectPage({
                    pageKey: page.page_key,
                    target: item.target,
                    thread: item.thread,
                  }),
                )
                .children(
                  h.span
                    .class("lf-fleet-pop-glyph")
                    .attr("aria-hidden", "true")
                    .children("↳"),
                  h.span
                    .class("lf-fleet-pop-text")
                    .children(item.title || "Untitled question"),
                  h.span.class("lf-fleet-pop-kind").children(kind),
                );
            }),
          )
        : null,
      unread.length > 0
        ? h.div.class("lf-fleet-pop-section").children(
            h.div
              .class("lf-fleet-pop-label")
              .attr("data-lf-tone", "accent")
              .children("Unread threads"),
            unread.map((thread) =>
              h.button
                .key(`thread:${thread.id}`)
                .attrs(pressAttributes("row", "lf-fleet-pop-item"))
                .attrs({ popovertarget: popId, popovertargetaction: "hide" })
                .attr("disabled", exhibit ? "" : undefined)
                .on(
                  "click",
                  FleetMessage.SelectPage({
                    pageKey: page.page_key,
                    target: null,
                    thread: thread.id,
                  }),
                )
                .children(
                  h.span
                    .class("lf-fleet-pop-glyph")
                    .attr("aria-hidden", "true")
                    .children("•"),
                  h.span.class("lf-fleet-pop-text").children(thread.title || thread.id),
                ),
            ),
          )
        : null,
      hasItems ? null : h.div.class("lf-fleet-pop-empty").children(emptyText),
    ),
  ];
}

// The head of a band the user folds: its caret, its name and its count.
function bandToggle(
  h: Html.H<FleetMessage>,
  band: {
    readonly id: string;
    readonly label: string;
    readonly count: number;
    readonly open: boolean;
    readonly toggle: typeof CollapsibleSectionSchema.Type;
  },
  exhibit: boolean,
) {
  return h.button
    .attrs(pressAttributes("fold", "lf-fleet-band-toggle"))
    .attr("data-lf-glide", `band:${band.id}`)
    .attr("aria-expanded", band.open ? "true" : "false")
    .attr("disabled", exhibit ? "" : undefined)
    .on("click", FleetMessage.ToggleSection({ section: band.toggle }))
    .children(
      h.span
        .class("lf-fleet-band-caret")
        .attr("aria-hidden", "true")
        .children(band.open ? "▾" : "▸"),
      h.span.class("lf-fleet-band-label").children(band.label),
      h.span.class("lf-fleet-band-count").children(String(band.count)),
    );
}

// The Sweep's bar over the stage: which stop of how many, the page and its question,
// whether the user has answered it since the Sweep began, and the steps out of it.
function renderSweep(
  h: Html.H<FleetMessage>,
  sweep: { readonly stops: readonly SweepStop[]; readonly index: number },
  pages: readonly FleetPage[],
  entries: readonly RailEntry[],
  parked: ParkedMap,
  exhibit: boolean,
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
    actionPress(
      h,
      "symbol",
      "lf-fleet-sweep-step",
      label,
      { action, key: `sweep-${action}`, disabled: exhibit },
      (press) => press.attr("disabled", exhibit ? "" : undefined).on("click", message),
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
      sweepStopAnswered(stop, pages)
        ? h.span
            .class("lf-fleet-sweep-answered")
            .attr("data-lf-voice", "leaf")
            .children("✓ Answered")
        : null,
      h.div.class("lf-fleet-sweep-actions").children(
        step("previous", "Previous question", FleetMessage.StepSweep({ delta: -1 })),
        // Parking the stop's session moves on to the next stop on an unparked page
        // (`parking`).
        entry && !isParked(entry, parked)
          ? h.button
              .attrs(pressAttributes("word", "lf-fleet-sweep-park"))
              .attr("disabled", exhibit ? "" : undefined)
              .on("click", FleetMessage.TogglePark({ key: entry.key }))
              .children("Park")
          : null,
        step("next", "Next question", FleetMessage.StepSweep({ delta: 1 })),
        step("close", "End Sweep", FleetMessage.ToggleSweep()),
      ),
    );
}

/* The New session dialog: the prompt in Leaf's comment field on the `launch` draft, whose
 * Send records the launch, and the optional fields under it. */
function renderComposer(h: Html.H<FleetMessage>, model: FleetModel, widget: string) {
  // Return in a field sends, as it does in a form. Each field is its own key scope,
  // since a text box keeps Return from the scopes around it.
  const sends = (label: string) => ({
    title: `In ${label}`,
    rows: [
      {
        id: "fleet.composer.send",
        title: "Start session",
        keys: ["Enter"],
        when: model.composerOpen,
        message: FleetMessage.SendLaunch(),
      },
    ],
  });
  const field = (name: string, label: string, placeholder: string) =>
    h.label.class("lf-fleet-composer-field").children(
      h.span.children(label),
      withKeys(h, sends(label), (keys) =>
        keys
          .scope(h.input)
          .attrs(offerAttributes("input", "", { type: "text" }))
          .attr("type", "text")
          .attr("name", name)
          .attr("placeholder", placeholder)
          .attr("autocomplete", "off")
          .attr("spellcheck", "false")
          .attr("data-lf-voice", "leaf"),
      ),
    );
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
        .ref(ComposerRef)
        .class("lf-ui lf-fleet-composer")
        .attr("aria-labelledby", h.id("composer-title"))
        .modal(model.composerOpen)
        .on("cancel", FleetMessage.CloseComposer(), { preventDefault: "always" })
        .on("close", FleetMessage.CloseComposer())
        .children(
          h.h2
            .class("lf-fleet-composer-title")
            .attr("id", h.id("composer-title"))
            .attr("data-lf-said", "")
            .children("New session"),
          // Closing the dialog puts the prompt's box away, and with it a Send still
          // waiting for a picture.
          model.composerOpen &&
            WidgetField(h, {
              key: "prompt",
              props: {
                widget,
                verb: "launch",
                name: "prompt",
                label: "Prompt",
                hint: "Prompt…",
                sends: "start session",
              },
              onEmit: {
                Edited: ({ value }) => FleetMessage.PromptEdited({ value }),
                RequestedSend: () => FleetMessage.SendLaunch(),
              },
            }),
          h.div
            .class("lf-fleet-composer-fields")
            .onMount(LaunchFieldsMount({ widget }))
            .children(
              field("repo", "Repository", "From the prompt"),
              field("branch", "Branch", "None"),
              h.label.class("lf-fleet-composer-field").children(
                h.span.children("Harness"),
                h.select
                  .attrs(offerAttributes("select"))
                  .attr("name", "harness")
                  .children(
                    HARNESS_ITEMS.map((item) =>
                      h.option.attr("value", item.id).children(item.label),
                    ),
                  ),
              ),
              field("model", "Model", "Harness default"),
            ),
          // Last, so opening the dialog lands the user in the prompt, its first stop;
          // the sheet draws it in its top corner.
          actionPress(
            h,
            "symbol",
            "lf-fleet-composer-close",
            "Close",
            { action: "close", key: "composer-close" },
            (press) => press.on("click", FleetMessage.CloseComposer()),
          ),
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
  },
}).make({
  init: ({ props }): FleetModel => ({
    addressed: new URL(location.href).searchParams.get(PAGE_PARAM),
    selectedKey: null,
    target: null,
    thread: null,
    focusSeq: 0,
    focusSurface: "hub",
    search: "",
    railGroup: props.kept?.railGroup === "repo" ? "repo" : "attention",
    railHidden: props.kept?.railHidden === true,
    railOverlayOpen: false,
    quietOpen: props.kept?.quietOpen === true,
    strandedOpen: props.kept?.strandedOpen === true,
    parkedOpen: props.kept?.parkedOpen === true,
    sessionsOpen: props.kept?.sessionsOpen === true,
    popoverKey: null,
    popoverSection: null,
    railOrder: {},
    railSeq: 0,
    pointerInRail: false,
    focusInRail: false,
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
      const pages = $.reads.pages ?? NO_PAGES;
      const parked = readParked($.props.state);
      const { order, seq, sections, selectedKey, entries } = railOf(
        pages,
        $.props,
        $.model,
        { parked },
      );
      // Clear popover tracking if the row moved sections or left the tree, since
      // detached popover elements do not fire `toggle(open: false)`.
      const nextPopoverSection = openSectionOf(sections, $.model.popoverKey);
      const keepPopover =
        nextPopoverSection !== null && nextPopoverSection === $.model.popoverSection;
      // An entry drawn parked whose park the user kept, but whose standing moved since.
      const drawnParked = new Set($.model.parkedKeys);
      const resurfaced = entries.filter(
        (entry) =>
          drawnParked.has(entry.key) &&
          Object.hasOwn(parked, entry.key) &&
          !isParked(entry, parked),
      );
      const step = $.evolve({
        railOrder: () => order,
        railSeq: seq,
        popoverKey: keepPopover ? $.model.popoverKey : null,
        popoverSection: keepPopover ? $.model.popoverSection : null,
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
      return $.evolve(showing($.model, pageKey, { target, thread, focus: true }));
    },
    StepPage: ($, { delta, enter }) => {
      const pages = $.reads.pages ?? NO_PAGES;
      const { visible, selectedKey } = railOf(pages, $.props, $.model);
      const order = steppingOrder(visible, selectedKey, $.model.entered);
      const at = selectedKey === null ? -1 : order.indexOf(selectedKey);
      const next = order[ListNavigation.step(at, order.length - 1, delta > 0 ? 1 : -1)];
      if (!next) return $.model;
      const step = $.evolve(showing($.model, next, { focus: enter }));
      return enter ? step : step.run(FocusRowCmd.make({ key: next }));
    },
    StepRowFocus: ($, { delta }) => {
      const { sections } = railOf($.reads.pages ?? NO_PAGES, $.props, $.model, {
        requests: requestsOf($.props, $.reads.threads),
      });
      return $.evolve({}).run(
        StepRowFocusCmd.make({
          keys: railRows(sections),
          delta,
          toFilter: $.model.search.length > 0,
        }),
      );
    },
    FocusRowAt: ($, { last }) => {
      const { sections } = railOf($.reads.pages ?? NO_PAGES, $.props, $.model, {
        requests: requestsOf($.props, $.reads.threads),
      });
      const rows = railRows(sections);
      const key = last ? rows.at(-1) : rows[0];
      return key ? $.evolve({}).run(FocusRowCmd.make({ key })) : $.model;
    },
    OpenFirstMatch: ($) => {
      const pages = $.reads.pages ?? NO_PAGES;
      const requests = requestsOf($.props, $.reads.threads);
      const { sections, entries } = railOf(pages, $.props, $.model, { requests });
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
    SetGroup: ($, { group }) => {
      const step = $.evolve({
        railGroup: group,
        popoverKey: null,
        popoverSection: null,
      });
      const write = keepValue($.props, "railGroup", group);
      return write ? step.run(write) : step;
    },
    SetSearch: ($, { query }) =>
      $.evolve({ search: query, popoverKey: null, popoverSection: null }),
    // The reader looked away with the pointer still on the rail: the moves held so far
    // apply, and the rows hold again from where they now stand.
    Settle: ($, { glide }) => {
      if ($.model.held === null) return $.model;
      const pages = $.reads.pages ?? NO_PAGES;
      const { order, seq } = railOf(pages, $.props, { ...$.model, held: null });
      return $.evolve({
        railOrder: () => order,
        railSeq: seq,
        held: () => heldNow(pages, requestsOf($.props, $.reads.threads), $.props),
        glide: glide ? $.model.glide + 1 : $.model.glide,
      });
    },
    ToggleRailHidden: ($) => {
      const railHidden = !$.model.railHidden;
      // Focus goes to the control that undoes the toggle, so Fleet's keys go on
      // working where the rail took away the control or row the user was on.
      const step = $.evolve({
        railHidden,
        railOverlayOpen: false,
        popoverKey: null,
        popoverSection: null,
      }).run(
        HtmlCommand.focus(railHidden ? ShowRailRef : HideRailRef, () => Component.noop),
      );
      const write = keepValue($.props, "railHidden", railHidden);
      return write ? step.run(write) : step;
    },
    // The empty list's Clear filter goes away as the rows come back, so the user lands
    // in the filter they cleared.
    ClearFilter: ($) =>
      $.evolve({ search: "", popoverKey: null, popoverSection: null }).run(
        FocusSearchCmd.make({ openIfHidden: false }),
      ),
    ToggleRailOverlay: ($, { open }) =>
      $.evolve({
        railOverlayOpen: open === null ? !$.model.railOverlayOpen : open,
        popoverKey: null,
        popoverSection: null,
      }),
    ToggleSection: ($, { section }) => {
      if (section === "quiet") {
        const quietOpen = !$.model.quietOpen;
        const step = $.evolve({ quietOpen, popoverKey: null, popoverSection: null });
        const write = keepValue($.props, "quietOpen", quietOpen);
        return write ? step.run(write) : step;
      }
      if (section === "parked") {
        const parkedOpen = !$.model.parkedOpen;
        const step = $.evolve({ parkedOpen, popoverKey: null, popoverSection: null });
        const write = keepValue($.props, "parkedOpen", parkedOpen);
        return write ? step.run(write) : step;
      }
      if (section === "sessions") {
        const sessionsOpen = !$.model.sessionsOpen;
        const step = $.evolve({ sessionsOpen, popoverKey: null, popoverSection: null });
        const write = keepValue($.props, "sessionsOpen", sessionsOpen);
        return write ? step.run(write) : step;
      }
      const strandedOpen = !$.model.strandedOpen;
      const step = $.evolve({ strandedOpen, popoverKey: null, popoverSection: null });
      const write = keepValue($.props, "strandedOpen", strandedOpen);
      return write ? step.run(write) : step;
    },
    PopoverToggled: ($, { key, open }) => {
      if (!open) {
        return $.model.popoverKey === key
          ? $.evolve({ popoverKey: null, popoverSection: null })
          : $.model;
      }
      const { sections } = railOf($.reads.pages ?? NO_PAGES, $.props, $.model);
      const sectionId = openSectionOf(sections, key);
      return $.evolve({
        popoverKey: sectionId !== null ? key : null,
        popoverSection: sectionId,
      });
    },
    TogglePark: ($, { key }) => {
      const pages = $.reads.pages ?? NO_PAGES;
      const entry = railEntries(pages).find((each) => each.key === key);
      if (!entry) return $.model;
      const { fields, record, focus } = parking(pages, $.props, $.model, entry);
      const step = $.evolve(fields).run(record);
      return focus ? step.run(focus) : step;
    },
    // End session names one of the session's pages, by which Fleet's agent finds the
    // session (`scripts/end.py`).
    EndSession: ($, { key }) => {
      const entry = railEntries($.reads.pages ?? NO_PAGES).find(
        (each) => each.key === key,
      );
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
    AskForPage: ($, { harness, session, name }) =>
      $.run(
        DateRequest.make({
          subject: sessionKey({ harness, session }),
          verb: "ask",
          detail: { harness, session, name },
          says: `Asked ${name} for a page`,
        }),
      ),
    RequestReady: ($, { request, asked, verb, detail, says }) =>
      $.run(
        RecordAction.make({
          verb,
          detail: { request, asked, ...detail },
          says,
        }).pipe(Command.asNoop),
      ),
    ToggleSweep: ($) => {
      if ($.model.sweep) return $.evolve({ sweep: null });
      const pages = $.reads.pages ?? NO_PAGES;
      const stops = sweepStops(
        pages,
        parkedPages(railEntries(pages), readParked($.props.state)),
      );
      if (stops.length === 0) return $.model;
      return $.evolve(sweepStopFields(pages, $.model, stops, 0));
    },
    StepSweep: ($, { delta }) => {
      const { sweep } = $.model;
      if (!sweep) return $.model;
      const pages = $.reads.pages ?? NO_PAGES;
      const index = nextSweepStop(
        sweep.stops,
        sweep.index,
        delta > 0 ? 1 : -1,
        parkedPages(railEntries(pages), readParked($.props.state)),
      );
      return $.evolve(
        index === null
          ? { sweep: null }
          : sweepStopFields(pages, $.model, sweep.stops, index),
      );
    },
    FocusPage: ($) => {
      const pages = $.reads.pages ?? NO_PAGES;
      const { selectedKey } = railOf(pages, $.props, $.model);
      if (selectedKey === null) return $.model;
      return $.evolve(showing($.model, selectedKey, { focus: true }));
    },
    FocusHub: ($) =>
      $.evolve({ focusSurface: "hub", target: null, thread: null }).run(
        FocusHostCmd.make({ cause: "press" }),
      ),
    FocusSearch: ($) => $.evolve({}).run(FocusSearchCmd.make({ openIfHidden: true })),
    OpenOverlayForSearch: ($) =>
      $.evolve({ railOverlayOpen: true }).run(
        FocusSearchCmd.make({ openIfHidden: false }),
      ),
    FocusChanged: ($, { surface }) => {
      if (surface === $.model.focusSurface) return $.model;
      if (surface === "hub") return $.evolve({ focusSurface: surface });
      const pages = $.reads.pages ?? NO_PAGES;
      const { visible, selectedKey } = railOf(pages, $.props, $.model);
      const shown = visible.find((page) => page.page_key === selectedKey);
      return $.evolve({
        focusSurface: surface,
        entered: () =>
          shown && needsAttention(shown)
            ? visible.map((page) => page.page_key)
            : $.model.entered,
        // Focus on the framed page is outside the sidebar, which also lets go of a hold
        // whose focused row was removed without a `focusout`.
        ...($.model.focusInRail
          ? {
              focusInRail: false,
              ...railPresence(
                pages,
                requestsOf($.props, $.reads.threads),
                $.props,
                $.model,
                $.model.pointerInRail,
              ),
            }
          : {}),
      });
    },
    PointerInRail: ($, { inside }) =>
      $.evolve({
        pointerInRail: inside,
        ...railPresence(
          $.reads.pages ?? NO_PAGES,
          requestsOf($.props, $.reads.threads),
          $.props,
          $.model,
          inside || $.model.focusInRail,
        ),
      }),
    FocusInRail: ($, { inside }) =>
      $.evolve({
        focusInRail: inside,
        ...railPresence(
          $.reads.pages ?? NO_PAGES,
          requestsOf($.props, $.reads.threads),
          $.props,
          $.model,
          inside || $.model.pointerInRail,
        ),
      }),
    ReturnedFromPage: ($) =>
      $.evolve({ focusSurface: "hub", target: null, thread: null }).run(
        FocusHostCmd.make({ cause: "return" }),
      ),
    // The drawer stays open behind the dialog, so closing it returns the user to New.
    OpenComposer: ($) =>
      $.evolve({ composerOpen: true, popoverKey: null, popoverSection: null }),
    // Closing keeps what the dialog holds, which is the draft's.
    CloseComposer: ($) => $.evolve({ composerOpen: false }),
    PromptEdited: ($, { value }) =>
      $.props.id
        ? $.run(SaveLaunchPrompt.make({ widget: $.props.id, text: value }))
        : $.model,
    SendLaunch: ($) =>
      $.props.id ? $.run(ReadLaunch.make({ widget: $.props.id })) : $.model,
    LaunchReady: ($, { attempt, asked, prompt, fields }) =>
      $.evolve({ composerOpen: false, revealed: attempt, search: "" }).run(
        RecordAction.make({
          verb: "launch",
          detail: { request: attempt, asked, prompt, ...fields },
          says: "Asked for a new session",
          attempt,
        }).pipe(
          Command.map((outcome) =>
            outcome === "admitted" ? Component.noop : FleetMessage.LaunchRefused(),
          ),
        ),
      ),
    // A refusal gives the draft its words back, so the dialog opens again on them.
    LaunchRefused: ($) => $.evolve({ composerOpen: true, revealed: null }),
    PromptWanted: ($) => $.run(FocusPromptCmd.make({})),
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
  subscriptions: () => [
    LeftWindow,
    HtmlSubscription.onVisibility((visible) =>
      visible ? undefined : FleetMessage.Settle({ glide: false }),
    ),
  ],
  view: (h, model) => {
    const exhibit = Boolean(h.props.exhibit);
    const listed = h.reads.pages;
    const loading = listed === null;
    const pages = listed ?? NO_PAGES;
    const parked = readParked(h.props.state);
    const requests = requestsOf(h.props, h.reads.threads);
    const { order, ranks, sections, visible, selectedKey, entries } = railOf(
      pages,
      h.props,
      model,
      { parked, requests, sessions: loading ? [] : runningSessions(h.props) },
    );
    const selected = pages.find((page) => page.page_key === selectedKey);
    const rows = railRows(sections);
    const searching = model.search.trim().length > 0;
    const activePopoverKey =
      model.popoverKey !== null &&
      model.popoverSection !== null &&
      openSectionOf(sections, model.popoverKey) === model.popoverSection
        ? model.popoverKey
        : null;
    const popoverOpen = activePopoverKey !== null;
    const questions = questionTotal(pages, parkedPages(entries, parked));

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
          when: visible.length > 0 && !popoverOpen,
          message: FleetMessage.StepPage({ delta: 1, enter: false }),
        },
        {
          id: "fleet.previous",
          title: "Previous page",
          keys: ["k", "ArrowUp"],
          repeat: true,
          travels: true,
          when: visible.length > 0 && !popoverOpen,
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
          title: "Filter pages",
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
            ? "Clear filter"
            : model.railOverlayOpen
              ? "Close sidebar overlay"
              : model.sweep
                ? "End Sweep"
                : "Clear filter or close sidebar overlay",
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
      title: "In Fleet's list",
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
      title: "On the shown page's row",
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
      title: "In Fleet filter",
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
            ? "Clear filter"
            : model.railOverlayOpen
              ? "Close sidebar overlay"
              : "Leave filter",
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

    const iconNodes = exhibit
      ? []
      : (h.props.children ?? []).filter(
          (child) => typeof child !== "string" && child.tag === "lf-leaf-icon",
        );
    const hasSeat = iconNodes.length > 0;
    const listEmpty = loading
      ? "Loading pages…"
      : searching
        ? "No matching pages"
        : "No other live pages";

    const drawBand = (section: RailSection, shownRow: WidgetKeys) => {
      const rowOptions = {
        selectedKey,
        focusSurface: model.focusSurface,
        group: model.railGroup,
        popoverKey: activePopoverKey,
        exhibit,
        shownRow,
        requests,
        running: runningSessions(h.props),
      };
      const drawEntry = (entry: RailEntry) => {
        const entryParked = isParked(entry, parked);
        const options = {
          ...rowOptions,
          held:
            model.railGroup === "attention" &&
            !entryParked &&
            !entry.pages.some((page) => page.page_key === selectedKey) &&
            isHeld(entry, order),
          parked: entryParked,
          showInlineUnpark: section.showInlineUnpark,
          reason:
            section.id === "needs_attention"
              ? (agentReason(
                  entry.key,
                  ranks,
                  model.held?.waiting[entry.key] ?? entry.waiting,
                ) ?? waitingTitle(entry.pages))
              : null,
        };
        return entry.pages.length > 1
          ? renderSession(h, entry, options)
          : [
              renderPageRow(
                h,
                entry.pages[0],
                entry.lead,
                { entry, options },
                rowOptions,
              ),
            ];
      };
      return h.div
        .key(section.id)
        .class("lf-fleet-band")
        .children(
          section.fold
            ? bandToggle(h, { ...section, ...section.fold }, exhibit)
            : h.div
                .class("lf-fleet-band-head")
                .attr("data-lf-glide", `band:${section.id}`)
                .children(h.span.class("lf-fleet-band-label").children(section.label)),
          section.open || section.drawn.length > 0
            ? h.div.class("lf-fleet-band-rows").children(
                section.requests.map((request) =>
                  renderRequest(h, request, {
                    revealed: model.revealed === request.id,
                    exhibit,
                  }),
                ),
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
            actionPress(
              h,
              "symbol",
              "lf-fleet-rail-close",
              "Close sidebar",
              { action: "close", key: "rail-close", disabled: exhibit },
              (press) =>
                press
                  .attr("disabled", exhibit ? "" : undefined)
                  .on("click", FleetMessage.ToggleRailOverlay({ open: false })),
            ),
            actionPress(
              h,
              "symbol",
              "lf-fleet-rail-toggle",
              "Hide sidebar",
              { action: "sidebar", key: "rail-hide", disabled: exhibit },
              (press) =>
                keys
                  .control(press, "fleet.sidebar")
                  .ref(HideRailRef)
                  .attr("disabled", exhibit ? "" : undefined)
                  .on("click", FleetMessage.ToggleRailHidden()),
            ),
            hasSeat ? null : h.span.class("lf-fleet-brand").children("Fleet"),
            h.span
              .class("lf-fleet-total")
              .children(loading ? "" : String(pages.length)),
            radioGroup(h, {
              className: "lf-fleet-group",
              label: "Group pages",
              items: GROUP_ITEMS,
              optionClass: "lf-fleet-group-btn",
              value: (item) => item.id,
              checked: (item) => item.id === model.railGroup,
              disabled: exhibit,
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
                        .onMount(SearchFieldMount())
                        .value(model.search)
                        .attr("disabled", exhibit ? "" : undefined)
                        .on("input", ({ value }) =>
                          FleetMessage.SetSearch({ query: value }),
                        ),
                    onClear: FleetMessage.SetSearch({ query: "" }),
                  }),
                ),
            ),
            h.button
              .attrs(pressAttributes("word", "lf-fleet-new"))
              .attr("aria-haspopup", "dialog")
              .attr("aria-label", "New session")
              .attr("disabled", exhibit ? "" : undefined)
              .on("click", FleetMessage.OpenComposer())
              .children(iconSvg(h, "add", "lf-action-icon"), "New"),
          ),
          withKeys(h, shownRowKeys, (shownRow) =>
            withKeys(h, listKeys, (listing) =>
              listing
                .scope(h.div)
                .class("lf-fleet-list")
                .pipe(asReadingRegion({ name: "fleet-pages" }))
                .children(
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
                          h.p.children(listEmpty),
                          searching
                            ? h.button
                                .attrs(
                                  pressAttributes("inline", "lf-fleet-clear-filter"),
                                )
                                .attr("disabled", exhibit ? "" : undefined)
                                .on("click", FleetMessage.ClearFilter())
                                .children("Clear filter")
                            : null,
                        )
                    : null,
                  sections.map((section) => drawBand(section, shownRow)),
                ),
            ),
          ),
        )
        .pipe((box) =>
          exhibit
            ? box
            : box.onMount(
                GlideRows({
                  order: sections
                    .flatMap(({ id, requests: asked, drawn }) => [
                      ...asked.map((request) => `${id}/${request.id}`),
                      ...drawn.flatMap(entryRows),
                    ])
                    .join(" "),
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
          .attr("autofocus", exhibit ? undefined : "")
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
                exhibit || !h.props.id ? null : renderComposer(h, model, h.props.id),
                h.div.class("lf-fleet-stage-col").children(
                  h.div.class("lf-fleet-ribbon").children(
                    actionPress(
                      h,
                      "symbol",
                      "lf-fleet-show-rail",
                      "Show sidebar",
                      {
                        action: "sidebar",
                        key: "rail-show",
                        disabled: exhibit,
                      },
                      (press) =>
                        keys
                          .control(press, "fleet.sidebar")
                          .ref(ShowRailRef)
                          .attr("disabled", exhibit ? "" : undefined)
                          .on("click", FleetMessage.ToggleRailHidden()),
                    ),
                    h.button
                      .attrs(pressAttributes("word", "lf-fleet-ribbon-trigger"))
                      .attr("aria-expanded", model.railOverlayOpen ? "true" : "false")
                      .attr("disabled", exhibit ? "" : undefined)
                      .on("click", FleetMessage.ToggleRailOverlay({ open: null }))
                      .children(
                        h.span
                          .class("lf-fleet-ribbon-name")
                          .children(
                            selected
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
                          .class("lf-fleet-count lf-fleet-ribbon-count")
                          .attr("data-lf-count-kind", "questions")
                          .attr("title", counted(questions, "question"))
                          .children(String(questions))
                      : null,
                    visible.length > 1
                      ? h.div.class("lf-fleet-nav-pair").children(
                          actionPress(
                            h,
                            "symbol",
                            "lf-fleet-step-btn",
                            "Previous page",
                            {
                              action: "previous",
                              key: "step-prev",
                              disabled: exhibit,
                            },
                            (press) =>
                              press
                                .attr("disabled", exhibit ? "" : undefined)
                                .on(
                                  "click",
                                  FleetMessage.StepPage({ delta: -1, enter: true }),
                                ),
                          ),
                          actionPress(
                            h,
                            "symbol",
                            "lf-fleet-step-btn",
                            "Next page",
                            { action: "next", key: "step-next", disabled: exhibit },
                            (press) =>
                              press
                                .attr("disabled", exhibit ? "" : undefined)
                                .on(
                                  "click",
                                  FleetMessage.StepPage({ delta: 1, enter: true }),
                                ),
                          ),
                        )
                      : null,
                  ),
                  model.sweep
                    ? renderSweep(h, model.sweep, pages, entries, parked, exhibit)
                    : null,
                  // Keyed, so the Sweep's strip coming and going above it keeps the
                  // loaded pages.
                  h.div
                    .key("stage")
                    .class("lf-fleet-stage-wrap")
                    .children(
                      exhibit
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
