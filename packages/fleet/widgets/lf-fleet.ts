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
 * State boundaries:
 * - Parked pages (page_key -> park signature) record through the `unsent: true` `park`
 *   verb so snoozes survive tab closes, sync across browsers reaching this machine's
 *   Fleet server, undo with ⌘Z, and never create agent attention when a session claims
 *   the page. Parking the page shown moves on (`parking`): to the Sweep's next stop on
 *   an unparked page, else to the next page that needs attention (`pageAfterPark`). A
 *   parked page whose standing moves leaves Parked, which Leaf's notice seat says
 *   ("resurfaced"); `parkedKeys` holds the pages last drawn parked, so each move is
 *   said once.
 * - Rail fold/group/section-open toggles live in `Kept` (tab-local across reloads).
 * - The agent's order arrives as the `order` input (`fleet-order` data), so every tab
 *   of the page draws the same one.
 * - Selection, search filter, overlay drawer, popover target, Sweep, rail order, and
 *   what the reader saw on entering the sidebar (`held`, `model.ts` "Rail order") live
 *   in component `Model`. The address names the shown page (`stage.ts`), and arrival
 *   starts `selectedKey` at the key the address names, which the first listing that
 *   holds the page completes (`addressedPage`).
 * - Rows hold their places while the reader's pointer or focus is in the sidebar, and
 *   move once both leave it or the reader looks away from the rail with the pointer
 *   still on it: stepping into the framed page or leaving the window, which glide the
 *   rows there (`GlideRows`), or hiding the tab.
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
 * (`instructions/author.md`). End session, beside Park in a row's popover, records
 * the `end` action naming the row's page, which asks for the agent's attention the
 * same way: Fleet's agent ends that session in its harness, or asks the user first
 * where ending it would lose work. No confirmation precedes the press, since the
 * agent's check stands between it and the end, ⌘Z takes the request back, and each
 * harness keeps an ended session's conversation.
 *
 * Both draw as a row in the rail at once (`model.ts`, "What the user asks"), which the
 * list scrolls to (`revealed`), so Start closes the dialog onto its result; a refusal
 * opens the dialog again on the words. The agent records which thread answers a request
 * and the row's words in the `answers` input (`fleet-answers` data,
 * `scripts/answer.py`), and the row then opens that thread. The verb's state keeps each
 * request apart, by the id it carries.
 *
 * Keys beyond the rail's `j`/`k` steps (which open the page): ArrowDown/ArrowUp on a
 * row move focus without opening it, ArrowUp from the first row returns to a filter
 * holding words, and ArrowRight on the shown row enters the framed page. In the filter,
 * Enter opens the first match and ArrowDown/ArrowUp jump to the first or last row. */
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
import { iconSvg } from "/runtime/lib/icon-paths.js";
import { tooltip } from "/runtime/lib/tooltip.js";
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
  type FleetPage,
  type FleetRequest,
  fleetRequests,
  isHeld,
  isParked,
  isTerminalBlocked,
  needsAttention,
  normalizePages,
  onMeTotal,
  PAGE_PARAM,
  pageAfterPark,
  pageMetaParts,
  type ParkedMap,
  priorityCounter,
  type RailGroup,
  type RailSection,
  requestNeedsUser,
  type RequestSection,
  rowSubtitle,
  rowTooltipDetail,
  nextSweepStop,
  type SweepStop,
  sweepStopAnswered,
  sweepStops,
  syncRailOrder,
  type ThreadStandings,
  toggleParked,
  visiblePagesInSections,
  withRequests,
} from "./model.js";
import type {
  DataFleetAnswers,
  DataFleetOrder,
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
  on_user: Schema.Array(Schema.String),
  unread: Schema.Array(Schema.String),
});
const AgentPlaceSchema = Schema.Struct({
  rank: Schema.Number,
  why: Schema.String,
  waiting: WaitingSchema,
});
const FocusSurfaceSchema = Schema.Literals(["hub", "page"]);
const CollapsibleSectionSchema = Schema.Literals(["quiet", "stranded", "parked"]);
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
  popoverKey: Schema.NullOr(Schema.String),
  popoverSection: Schema.NullOr(Schema.String),
  railOrder: Schema.Record(Schema.String, RailSlotSchema),
  railSeq: Schema.Number,
  pointerInRail: Schema.Boolean,
  focusInRail: Schema.Boolean,
  // While the reader's pointer or focus is in the sidebar: the agent's order, what
  // waited on the user in each row, and whether each request needed them, as they stood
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
  sweep: Schema.NullOr(SweepSchema),
  composerOpen: Schema.Boolean,
  // The id of the request the user just made, until the list has scrolled to its row.
  revealed: Schema.NullOr(Schema.String),
});

type FleetModel = typeof FleetModel.Type;

const FleetProps = Schema.Struct({
  ...widgetProps,
  order: Schema.optional(InputReading<DataFleetOrder>()),
  answers: Schema.optional(InputReading<DataFleetAnswers>()),
});

type FleetProps = typeof FleetProps.Type;

const FleetMessage = UiSchema.TaggedEnum({
  PagesChanged: {},
  SelectPage: {
    pageKey: Schema.String,
    target: Schema.NullOr(Schema.String),
    thread: Schema.NullOr(Schema.String),
    focusIfSelected: Schema.Boolean,
  },
  StepPage: { delta: Schema.Number },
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
  PopoverToggled: { pageKey: Schema.String, open: Schema.Boolean },
  TogglePark: { pageKey: Schema.String },
  EndSession: { pageKey: Schema.String },
  EndReady: { pageKey: Schema.String, asked: Schema.String },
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

const HostRef = Html.ref("Fleet.host", "div");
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
        focusDestination(input, "move");
        return Component.noop;
      }
      return openIfHidden ? FleetMessage.OpenOverlayForSearch() : Component.noop;
    }),
);

const SearchFieldMount = Mount.make(
  "Fleet.SearchField",
  {},
  (field: HTMLInputElement) =>
    Effect.sync(() => {
      asSearchField(field);
      return Component.noop;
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
  { id: "claude-code", label: "Claude Code" },
  { id: "codex", label: "Codex" },
  { id: "antigravity", label: "Antigravity" },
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

/* Reads the launch the draft holds as its generation, so a resend after a reload is the
 * same action, which the log takes once. Empty fields are left to the agent. A send from
 * the fields with no prompt written takes the user to the prompt. */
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

/* Dates an end request, which its id is made from. */
const DateEnd = Command.make(
  "Fleet.dateEnd",
  { args: { pageKey: Schema.String } },
  ({ pageKey }) =>
    Effect.sync(() =>
      FleetMessage.EndReady({ pageKey, asked: new Date().toISOString() }),
    ),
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

// Brings a request the user just made into the list's view as its row is drawn, with its
// band's head where the band fits.
const RevealRequest = Mount.make("Fleet.revealRequest", {}, (row: HTMLElement) =>
  Effect.sync(() => {
    scrollIntoView(row.closest(".lf-fleet-band") ?? row, { block: "nearest" });
    return FleetMessage.RequestShown();
  }),
);

const StageMount = makeStageMount<FleetMessage>({
  onReturn: () => FleetMessage.ReturnedFromPage(),
  onFocus: (surface: FocusSurface) => FleetMessage.FocusChanged({ surface }),
});

const SEARCH_MARKS = searchFieldMarks("lf-fleet-search", {
  name: "fleet-filter",
  label: "Filter pages",
  placeholder: "Filter pages, repos, questions…",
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

const recordPark = (parked: ParkedMap, page: FleetPage, nowParked: boolean) =>
  RecordAction.make({
    verb: "park",
    detail: { parked },
    says: nowParked ? `Parked ${page.title}` : `Unparked ${page.title}`,
  }).pipe(Command.asNoop);

function resurfacedWords(pages: readonly FleetPage[]): string | null {
  const [only] = pages;
  if (!only) return null;
  return pages.length === 1
    ? `“${only.title}” changed — resurfaced`
    : `${pages.length} parked pages changed — resurfaced`;
}

function resolveSelected(
  pages: readonly FleetPage[],
  visible: readonly FleetPage[],
  model: FleetModel,
): FleetPage | null {
  return addressedPage(pages, model.selectedKey) ?? visible[0] ?? pages[0] ?? null;
}

/** The rail as the reader sees it: each unparked row's slot (`syncRailOrder`, held
 *  while the reader is in the sidebar), the agent's order it draws (the one held as
 *  they entered the sidebar, or else the latest), and the sections, visible rows and
 *  shown page those make. */
function railOf(
  pages: readonly FleetPage[],
  props: FleetProps,
  model: FleetModel,
  parked: ParkedMap = readParked(props.state),
) {
  const synced = syncRailOrder(
    pages,
    parked,
    model.railOrder,
    model.railSeq,
    model.held !== null,
  );
  const ranks = model.held?.order ?? agentOrder(props.order?.value);
  const sections = buildRailSections(pages, {
    group: model.railGroup,
    search: model.search,
    parked,
    railOrder: synced.order,
    agentOrder: ranks,
    quietOpen: model.quietOpen,
    strandedOpen: model.strandedOpen,
    parkedOpen: model.parkedOpen,
  });
  const visible = visiblePagesInSections(sections);
  return {
    ...synced,
    ranks,
    sections,
    visible,
    selected: resolveSelected(pages, visible, model),
  };
}

/** What the user has asked of Fleet's agent, as the page holds it now. */
const requestsOf = (props: FleetProps, threads: ThreadStandings) =>
  fleetRequests(props.state, props.answers?.value, threads);

/** The rail's sections as drawn: `railOf`'s with the user's requests at their head. */
const drawnSections = (
  sections: readonly RailSection[],
  requests: readonly FleetRequest[],
  model: FleetModel,
) =>
  withRequests(sections, requests, {
    group: model.railGroup,
    search: model.search,
    held: model.held?.requests ?? {},
  });

/** The rows the arrows step focus through, in order: each request that opens a thread,
 *  then each page. */
const steppedRows = (drawn: readonly RequestSection[]): readonly string[] =>
  drawn.flatMap(({ requests, pages, open }) => [
    ...requests.filter(({ thread }) => thread !== null).map(({ id }) => id),
    ...(open ? pages.map((page) => page.page_key) : []),
  ]);

/** The agent's order, what waits on the user in each row, and whether each request
 *  needs them, as they stand now. */
function heldNow(
  pages: readonly FleetPage[],
  requests: readonly FleetRequest[],
  props: FleetProps,
) {
  return {
    order: agentOrder(props.order?.value),
    waiting: Object.fromEntries(pages.map((page) => [page.page_key, page.waiting])),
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

/** The Model's fields once `pageKey` is shown: a deep link, or a press on the page
 *  already shown, moves focus into it. */
function showing(
  pages: readonly FleetPage[],
  props: FleetProps,
  model: FleetModel,
  pageKey: string,
  {
    target = null,
    thread = null,
    focusIfSelected = false,
  }: {
    readonly target?: string | null;
    readonly thread?: string | null;
    readonly focusIfSelected?: boolean;
  } = {},
) {
  const { selected } = railOf(pages, props, model);
  const samePage = selected?.page_key === pageKey && target === null && thread === null;
  const shouldFocus =
    (focusIfSelected && samePage) || target !== null || thread !== null;
  return {
    selectedKey: pageKey,
    target,
    thread,
    focusSeq: shouldFocus ? model.focusSeq + 1 : model.focusSeq,
    railOverlayOpen: false,
    popoverKey: null,
    popoverSection: null,
  };
}

/** The Model's fields once the Sweep shows its stop `index`, at its question, where its
 *  page is still listed. */
function sweepStopFields(
  pages: readonly FleetPage[],
  props: FleetProps,
  model: FleetModel,
  stops: readonly SweepStop[],
  index: number,
) {
  const stop = stops[index];
  const listed = stop && pages.some((page) => page.page_key === stop.pageKey);
  return {
    ...(listed
      ? showing(pages, props, model, stop.pageKey, {
          target: stop.target,
          thread: stop.thread,
        })
      : {}),
    sweep: () => ({ stops, index }),
  };
}

/** The Model's fields and Commands once the user parks or unparks `page`: the park
 *  recorded, the pages drawn parked, and, where the park takes away the Sweep's stop
 *  or the page shown, the Sweep's next stop on an unparked page, else the next page
 *  that needs attention, with its row focused. */
function parking(
  pages: readonly FleetPage[],
  props: FleetProps,
  model: FleetModel,
  page: FleetPage,
) {
  const { parked: nextParked, nowParked } = toggleParked(
    pages,
    readParked(props.state),
    page,
  );
  const { sweep } = model;
  const atStop = nowParked && sweep?.stops[sweep.index]?.pageKey === page.page_key;
  const stop =
    sweep && atStop
      ? nextSweepStop(sweep.stops, sweep.index, 1, pages, nextParked)
      : null;
  const shown = railOf(pages, props, model).selected;
  const next =
    nowParked && stop === null && shown?.page_key === page.page_key
      ? pageAfterPark(pages, nextParked, page.page_key)
      : null;
  const synced = railOf(pages, props, model, nextParked);
  const fields = {
    railOrder: () => synced.order,
    railSeq: synced.seq,
    ...(sweep && stop !== null
      ? sweepStopFields(pages, props, model, sweep.stops, stop)
      : next
        ? showing(pages, props, model, next.page_key)
        : {}),
    ...(atStop && stop === null ? { sweep: null } : {}),
    popoverKey: null,
    popoverSection: null,
    parkedKeys: () => [
      ...model.parkedKeys.filter((key) => key !== page.page_key),
      ...(nowParked ? [page.page_key] : []),
    ],
  };
  return {
    fields,
    record: recordPark(nextParked, page, nowParked),
    focus: next ? FocusRowCmd.make({ key: next.page_key }) : null,
  };
}

function openSectionOf(
  sections: readonly RailSection[],
  pageKey: string | null,
): string | null {
  if (pageKey === null) return null;
  return (
    sections.find(
      (section) =>
        section.open && section.pages.some((page) => page.page_key === pageKey),
    )?.id ?? null
  );
}

function liveAge(h: Html.H<FleetMessage>, page: FleetPage, className?: string) {
  if (!page.activity.ts) return null;
  const age = h.el("lf-age").attr("datetime", page.activity.ts);
  return className ? age.attr("class", className) : age;
}

function renderRow(
  h: Html.H<FleetMessage>,
  page: FleetPage,
  options: {
    readonly active: boolean;
    readonly held: boolean;
    readonly focusSurface: FocusSurface;
    readonly group: RailGroup;
    readonly popoverOpen: boolean;
    readonly parked: boolean;
    readonly showInlineUnpark: boolean;
    readonly exhibit: boolean;
    readonly reason: string | null;
    // The keys of the shown page's row, which stand on its button alone.
    readonly shownRow: WidgetKeys;
  },
) {
  const {
    active,
    held,
    focusSurface,
    group,
    popoverOpen,
    parked,
    showInlineUnpark,
    exhibit,
    reason,
    shownRow,
  } = options;
  const detached = page.activity.presence === "gone";
  const counter = priorityCounter(page);
  const subtitle = rowSubtitle(page, group, reason);
  const popId = h.id("pop", page.page_key);
  const [meta = "", ...notes] = rowTooltipDetail(page);
  const age = liveAge(h, page);

  const button = h.button
    .ref(RowRef.at(page.page_key))
    .attrs(pressAttributes("row", "lf-fleet-row"))
    .attr("data-lf-pill", "")
    .attr("data-lf-soft", active && focusSurface === "page" ? "" : undefined)
    .attr("aria-current", active ? "page" : undefined)
    .attr("data-lf-detached", detached ? "1" : undefined)
    .attr("data-lf-attention", needsAttention(page) ? "1" : undefined)
    .attr("data-lf-held", held ? "1" : undefined)
    .attr("disabled", exhibit ? "" : undefined)
    .on(
      "click",
      FleetMessage.SelectPage({
        pageKey: page.page_key,
        target: null,
        thread: null,
        focusIfSelected: true,
      }),
    )
    .children(
      h.div
        .class("lf-fleet-row-main")
        .children(
          h.span
            .class("lf-fleet-mark")
            .attr("data-lf-mark-kind", page.standing.mark)
            .attr("aria-hidden", "true"),
          h.span.class("lf-fleet-row-title").children(page.title),
          page.threads.unread > 0
            ? h.span
                .class("lf-fleet-unread")
                .attr("aria-label", `${page.threads.unread} unread`)
            : null,
          counter
            ? h.span
                .class("lf-fleet-count")
                .attr("data-lf-count-kind", counter.kind)
                .attr("aria-label", counter.title)
                .children(counter.text)
            : null,
        ),
      h.div.class("lf-fleet-row-sub").children(
        h.span
          .class("lf-fleet-sub-text")
          .attr(
            "data-lf-voice",
            subtitle.voice === "interface" ? undefined : subtitle.voice,
          )
          .attr("data-lf-tone", subtitle.tone === "default" ? undefined : subtitle.tone)
          .children(subtitle.text, subtitle.dated && age ? [" ", age] : null),
        subtitle.dated ? null : liveAge(h, page, "lf-fleet-sub-age"),
      ),
    );
  const says = {
    key: `row:${page.page_key}`,
    name: page.title,
    detail: [meta && age ? h.span.children(meta, " · ", age) : meta || age, ...notes],
    disabled: exhibit || popoverOpen,
  };
  const selectBtn = tooltip(h, active ? shownRow.scope(button) : button, says);

  const moreSlot = h.span.class("lf-fleet-more-slot").children(
    actionPress(
      h,
      "symbol",
      "lf-fleet-more-btn",
      `Details and actions for ${page.title}`,
      {
        action: "more",
        key: `more:${page.page_key}`,
        disabled: exhibit || popoverOpen,
      },
      (press) =>
        press
          .attr("popovertarget", popId)
          .attr("aria-haspopup", "dialog")
          // `dom/layer-stack.js` updates `aria-expanded` on `popovertarget` triggers.
          .attr("aria-expanded", "false")
          .attr("disabled", exhibit ? "" : undefined),
    ),
  );

  const popover = h.div
    .key(popId)
    .attr("id", popId)
    .class("lf-popover lf-fleet-popover")
    .attr("popover", "auto")
    .attr("role", "dialog")
    .attr("aria-label", `Details and actions for ${page.title}`)
    .on("toggle", ({ open }) =>
      FleetMessage.PopoverToggled({ pageKey: page.page_key, open }),
    )
    .children(renderPopoverContent(h, page, popId, parked, exhibit));

  const shell = h.div
    .key(page.page_key)
    .class("lf-fleet-row-shell")
    .attr("data-lf-glide", page.page_key)
    .attr("data-lf-active", active ? "1" : "0")
    .attr("data-lf-has-unpark", showInlineUnpark ? "1" : "0")
    .attr("data-lf-popover-open", popoverOpen ? "1" : "0");

  if (showInlineUnpark) {
    return shell.children(
      h.div.class("lf-fleet-parked-bar").children(
        selectBtn,
        h.button
          .attrs(pressAttributes("word", "lf-fleet-unpark-btn"))
          .attr("disabled", exhibit ? "" : undefined)
          .on("click", FleetMessage.TogglePark({ pageKey: page.page_key }))
          .children("Unpark"),
      ),
      moreSlot,
      popover,
    );
  }
  return shell.children(selectBtn, moreSlot, popover);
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
  const parts = [
    h.div.class("lf-fleet-row-main").children(
      h.span
        .class("lf-fleet-mark")
        .attr(
          "data-lf-mark-kind",
          failed ? "failed" : onUser ? "waiting_me" : line === null ? "asked" : "idle",
        )
        .attr("aria-hidden", "true"),
      h.span.class("lf-fleet-row-title").children(title),
      unread ? h.span.class("lf-fleet-unread").attr("aria-label", "Unread") : null,
      onUser
        ? h.span
            .class("lf-fleet-count")
            .attr("data-lf-count-kind", "onme")
            .attr("aria-label", "1 On Me")
            .children("1")
        : null,
    ),
    h.div.class("lf-fleet-row-sub").children(
      h.span
        .class("lf-fleet-sub-text")
        .attr("data-lf-voice", line === null ? "leaf" : "agent")
        .attr("data-lf-tone", failed ? "danger" : undefined)
        .children(line ?? "Requested"),
      h.el("lf-age").attr("datetime", asked).attr("class", "lf-fleet-sub-age"),
    ),
  ];
  if (thread === null) {
    return shell.children(
      h.div.class("lf-fleet-row").attr("title", title).children(parts),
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
        .children(parts),
      { key: `row:${id}`, name: title, detail: line ? [line] : [], disabled: exhibit },
    ),
  );
}

function renderPopoverContent(
  h: Html.H<FleetMessage>,
  page: FleetPage,
  popId: string,
  parked: boolean,
  exhibit: boolean,
) {
  const waitsTerminal = isTerminalBlocked(page);
  const unread = dedupedUnreadThreads(page);
  const meta = pageMetaParts(page);
  const age = liveAge(h, page);
  const hasItems = waitsTerminal || page.on_user_items.length > 0 || unread.length > 0;
  const emptyText =
    page.activity.detail ||
    page.standing.text ||
    "No open On Me items or unread threads.";

  const onMeTotal = page.on_user_items.length + (waitsTerminal ? 1 : 0);

  return [
    h.div
      .class("lf-fleet-pop-head")
      .children(
        h.div.class("lf-fleet-pop-title").children(page.title),
        meta.length > 0 || age
          ? h.div
              .class("lf-fleet-pop-meta")
              .children(meta.join(" · "), meta.length > 0 && age ? " · " : null, age)
          : null,
      ),
    h.div.class("lf-fleet-pop-body").children(
      onMeTotal > 0
        ? h.div.class("lf-fleet-pop-section").children(
            h.div
              .class("lf-fleet-pop-label")
              .attr("data-lf-tone", "ok")
              .children(h.span.children("On Me"), h.span.children(String(onMeTotal))),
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
                      focusIfSelected: true,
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
            page.on_user_items.map((item) => {
              const kind =
                item.kind === "message"
                  ? "Reply"
                  : item.kind === "update"
                    ? "Update"
                    : "Question";
              return h.button
                .key(`onme:${item.id}`)
                .attrs(pressAttributes("row", "lf-fleet-pop-item"))
                .attrs({ popovertarget: popId, popovertargetaction: "hide" })
                .attr("disabled", exhibit ? "" : undefined)
                .on(
                  "click",
                  FleetMessage.SelectPage({
                    pageKey: page.page_key,
                    target: item.target,
                    thread: item.thread,
                    focusIfSelected: false,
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
              .children(
                h.span.children("Unread threads"),
                h.span.children(String(unread.length)),
              ),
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
                    focusIfSelected: false,
                  }),
                )
                .children(
                  h.span
                    .class("lf-fleet-pop-glyph")
                    .attr("aria-hidden", "true")
                    .children("•"),
                  h.span.class("lf-fleet-pop-text").children(thread.title || thread.id),
                  h.span.class("lf-fleet-pop-kind").children("Thread"),
                ),
            ),
          )
        : null,
      hasItems ? null : h.div.class("lf-fleet-pop-empty").children(emptyText),
    ),
    h.div.class("lf-fleet-pop-foot").children(
      h.button
        .attrs(pressAttributes("word", "lf-fleet-pop-act"))
        .attrs({ popovertarget: popId, popovertargetaction: "hide" })
        .attr("disabled", exhibit ? "" : undefined)
        .on("click", FleetMessage.TogglePark({ pageKey: page.page_key }))
        .children(parked ? "Unpark" : "Park"),
      h.button
        .attrs(pressAttributes("word", "lf-fleet-pop-act"))
        .attrs({ popovertarget: popId, popovertargetaction: "hide" })
        .attr("disabled", exhibit ? "" : undefined)
        .on("click", FleetMessage.EndSession({ pageKey: page.page_key }))
        .children("End session"),
      page.url
        ? h.a
            .class("lf-fleet-pop-link")
            .attr("href", page.url)
            .attr("target", "_blank")
            .attr("rel", "noopener")
            .children("Open tab")
        : null,
    ),
  ];
}

// The Sweep's bar over the stage: which stop of how many, the page and its question,
// whether the user has answered it since the Sweep began, and the steps out of it.
function renderSweep(
  h: Html.H<FleetMessage>,
  sweep: { readonly stops: readonly SweepStop[]; readonly index: number },
  pages: readonly FleetPage[],
  parked: ParkedMap,
  exhibit: boolean,
) {
  const stop = sweep.stops[sweep.index];
  if (!stop) return null;
  const page = pages.find((entry) => entry.page_key === stop.pageKey);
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
        // Parking moves on to the next stop on an unparked page (`parking`).
        page && !isParked(page, parked)
          ? h.button
              .attrs(pressAttributes("word", "lf-fleet-sweep-park"))
              .attr("disabled", exhibit ? "" : undefined)
              .on("click", FleetMessage.TogglePark({ pageKey: page.page_key }))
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
          WidgetField(h, {
            key: "prompt",
            props: {
              widget,
              verb: "launch",
              name: "prompt",
              label: "Prompt",
              hint: "What should the session do…",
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
              field("branch", "Branch", "None: work in the repository"),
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
    selectedKey: new URL(location.href).searchParams.get(PAGE_PARAM),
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
    popoverKey: null,
    popoverSection: null,
    railOrder: {},
    railSeq: 0,
    pointerInRail: false,
    focusInRail: false,
    held: null,
    glide: 0,
    parkedKeys: [],
    sweep: null,
    composerOpen: false,
    revealed: null,
  }),
  update: {
    PagesChanged: ($) => {
      const pages = $.reads.pages ?? NO_PAGES;
      const parked = readParked($.props.state);
      const { order, seq, sections, selected } = railOf(
        pages,
        $.props,
        $.model,
        parked,
      );
      // Clear popover tracking if the row moved sections or left the tree, since
      // detached popover elements do not fire `toggle(open: false)`.
      const nextPopoverSection = openSectionOf(sections, $.model.popoverKey);
      const keepPopover =
        nextPopoverSection !== null && nextPopoverSection === $.model.popoverSection;
      // A page drawn parked whose park the user kept, but whose standing moved since.
      const drawnParked = new Set($.model.parkedKeys);
      const resurfaced = pages.filter(
        (page) =>
          drawnParked.has(page.page_key) &&
          Object.hasOwn(parked, page.page_key) &&
          !isParked(page, parked),
      );
      const step = $.evolve({
        railOrder: () => order,
        railSeq: seq,
        popoverKey: keepPopover ? $.model.popoverKey : null,
        popoverSection: keepPopover ? $.model.popoverSection : null,
        // Until a listing holds it, the shown page stays the one the address named.
        selectedKey: selected ? selected.page_key : $.model.selectedKey,
        parkedKeys: () =>
          pages.filter((page) => isParked(page, parked)).map((page) => page.page_key),
      });
      const words = resurfacedWords(resurfaced);
      return words ? step.run(Announce.make({ words, shown: true })) : step;
    },
    SelectPage: ($, { pageKey, target, thread, focusIfSelected }) => {
      const pages = $.reads.pages ?? NO_PAGES;
      if (!pages.some((entry) => entry.page_key === pageKey)) return $.model;
      return $.evolve(
        showing(pages, $.props, $.model, pageKey, {
          target,
          thread,
          focusIfSelected,
        }),
      );
    },
    StepPage: ($, { delta }) => {
      const pages = $.reads.pages ?? NO_PAGES;
      const { visible, selected } = railOf(pages, $.props, $.model);
      const at = visible.findIndex((page) => page.page_key === selected?.page_key);
      const next =
        visible[ListNavigation.step(at, visible.length - 1, delta > 0 ? 1 : -1)];
      if (!next) return $.model;
      return $.evolve(showing(pages, $.props, $.model, next.page_key)).run(
        FocusRowCmd.make({ key: next.page_key }),
      );
    },
    StepRowFocus: ($, { delta }) => {
      const { sections } = railOf($.reads.pages ?? NO_PAGES, $.props, $.model);
      const requests = requestsOf($.props, $.reads.threads);
      return $.evolve({}).run(
        StepRowFocusCmd.make({
          keys: steppedRows(drawnSections(sections, requests, $.model)),
          delta,
          toFilter: $.model.search.length > 0,
        }),
      );
    },
    FocusRowAt: ($, { last }) => {
      const { sections } = railOf($.reads.pages ?? NO_PAGES, $.props, $.model);
      const requests = requestsOf($.props, $.reads.threads);
      const rows = steppedRows(drawnSections(sections, requests, $.model));
      const key = last ? rows.at(-1) : rows[0];
      return key ? $.evolve({}).run(FocusRowCmd.make({ key })) : $.model;
    },
    OpenFirstMatch: ($) => {
      const pages = $.reads.pages ?? NO_PAGES;
      const [first] = railOf(pages, $.props, $.model).visible;
      if (!first) return $.model;
      return $.evolve(showing(pages, $.props, $.model, first.page_key)).run(
        FocusRowCmd.make({ key: first.page_key }),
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
      const strandedOpen = !$.model.strandedOpen;
      const step = $.evolve({ strandedOpen, popoverKey: null, popoverSection: null });
      const write = keepValue($.props, "strandedOpen", strandedOpen);
      return write ? step.run(write) : step;
    },
    PopoverToggled: ($, { pageKey, open }) => {
      if (!open) {
        return $.model.popoverKey === pageKey
          ? $.evolve({ popoverKey: null, popoverSection: null })
          : $.model;
      }
      const { sections } = railOf($.reads.pages ?? NO_PAGES, $.props, $.model);
      const sectionId = openSectionOf(sections, pageKey);
      return $.evolve({
        popoverKey: sectionId !== null ? pageKey : null,
        popoverSection: sectionId,
      });
    },
    TogglePark: ($, { pageKey }) => {
      const pages = $.reads.pages ?? NO_PAGES;
      const page = pages.find((entry) => entry.page_key === pageKey);
      if (!page) return $.model;
      const { fields, record, focus } = parking(pages, $.props, $.model, page);
      const step = $.evolve(fields).run(record);
      return focus ? step.run(focus) : step;
    },
    EndSession: ($, { pageKey }) => $.run(DateEnd.make({ pageKey })),
    EndReady: ($, { pageKey, asked }) => {
      const page = ($.reads.pages ?? NO_PAGES).find(
        (entry) => entry.page_key === pageKey,
      );
      if (!page) return $.model;
      const request = `${pageKey}@${asked}`;
      return $.evolve({ revealed: request }).run(
        RecordAction.make({
          verb: "end",
          detail: { request, asked, page_key: pageKey, title: page.title },
          says: `Asked to end ${page.title}`,
        }).pipe(Command.asNoop),
      );
    },
    ToggleSweep: ($) => {
      if ($.model.sweep) return $.evolve({ sweep: null });
      const pages = $.reads.pages ?? NO_PAGES;
      const stops = sweepStops(pages, readParked($.props.state));
      const [first] = stops;
      if (!first) return $.model;
      return $.evolve({
        ...showing(pages, $.props, $.model, first.pageKey, {
          target: first.target,
          thread: first.thread,
        }),
        sweep: () => ({ stops, index: 0 }),
      });
    },
    StepSweep: ($, { delta }) => {
      const { sweep } = $.model;
      if (!sweep) return $.model;
      const pages = $.reads.pages ?? NO_PAGES;
      const index = nextSweepStop(
        sweep.stops,
        sweep.index,
        delta > 0 ? 1 : -1,
        pages,
        readParked($.props.state),
      );
      return $.evolve(
        index === null
          ? { sweep: null }
          : sweepStopFields(pages, $.props, $.model, sweep.stops, index),
      );
    },
    FocusPage: ($) => {
      const pages = $.reads.pages ?? NO_PAGES;
      const { selected } = railOf(pages, $.props, $.model);
      if (!selected) return $.model;
      return $.evolve(
        showing(pages, $.props, $.model, selected.page_key, { focusIfSelected: true }),
      );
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
      // Focus on the framed page is outside the sidebar, which also lets go of a hold
      // whose focused row was removed without a `focusout`.
      if (surface === "page" && $.model.focusInRail) {
        return $.evolve({
          focusSurface: surface,
          focusInRail: false,
          ...railPresence(
            $.reads.pages ?? NO_PAGES,
            requestsOf($.props, $.reads.threads),
            $.props,
            $.model,
            $.model.pointerInRail,
          ),
        });
      }
      return $.evolve({ focusSurface: surface });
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
      $.evolve({ composerOpen: false, revealed: attempt }).run(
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
  // Leaving the window, or stepping into the framed page, or hiding the tab is the
  // reader looking away from the rail even with the pointer on it, so the rows held
  // there move; a hidden tab draws no glide.
  subscriptions: () => [
    HtmlSubscription.onWindow("blur", FleetMessage.Settle({ glide: true })),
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
    const { order, ranks, sections, visible, selected } = railOf(
      pages,
      h.props,
      model,
      parked,
    );
    const drawn = drawnSections(sections, requestsOf(h.props, h.reads.threads), model);
    const stepped = steppedRows(drawn);
    const searching = model.search.trim().length > 0;
    const activePopoverKey =
      model.popoverKey !== null &&
      model.popoverSection !== null &&
      openSectionOf(sections, model.popoverKey) === model.popoverSection
        ? model.popoverKey
        : null;
    const popoverOpen = activePopoverKey !== null;
    const onMe = onMeTotal(pages, parked);

    const fleetKeys: DrawnKeys<FleetMessage> = {
      title: "In Fleet",
      rows: [
        {
          id: "fleet.next",
          title: "Next page",
          keys: ["j", "ArrowDown"],
          repeat: true,
          travels: true,
          when: visible.length > 0 && !popoverOpen,
          message: FleetMessage.StepPage({ delta: 1 }),
        },
        {
          id: "fleet.previous",
          title: "Previous page",
          keys: ["k", "ArrowUp"],
          repeat: true,
          travels: true,
          when: visible.length > 0 && !popoverOpen,
          message: FleetMessage.StepPage({ delta: -1 }),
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
          title: model.sweep ? "End Sweep" : "Sweep On Me",
          keys: ["s"],
          travels: true,
          // A Sweep stops at each question the On Me total counts.
          when: model.sweep !== null || onMe.count > 0,
          message: FleetMessage.ToggleSweep(),
        },
        {
          id: "fleet.focus-page",
          title: "Focus framed page",
          keys: ["Enter"],
          itself: true,
          when: selected !== null && model.focusSurface === "hub" && !popoverOpen,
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

    // On a row, ArrowDown and ArrowUp move focus along the rail without opening a page,
    // as `j` and `k` do, and ArrowRight on the shown page's row steps into the page.
    const listKeys: DrawnKeys<FleetMessage> = {
      title: "In Fleet's list",
      rows: [
        {
          id: "fleet.row.next",
          title: "Next row",
          keys: ["ArrowDown"],
          repeat: true,
          when: stepped.length > 0 && !popoverOpen,
          message: FleetMessage.StepRowFocus({ delta: 1 }),
        },
        {
          id: "fleet.row.previous",
          title: "Previous row",
          keys: ["ArrowUp"],
          repeat: true,
          when: stepped.length > 0 && !popoverOpen,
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
          when: visible.length > 0,
          message: FleetMessage.OpenFirstMatch(),
        },
        {
          id: "fleet.filter.first",
          title: "To the first row",
          keys: ["ArrowDown"],
          travels: true,
          when: stepped.length > 0,
          message: FleetMessage.FocusRowAt({ last: false }),
        },
        {
          id: "fleet.filter.last",
          title: "To the last row",
          keys: ["ArrowUp"],
          travels: true,
          when: stepped.length > 0,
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

    const drawBand = (section: RequestSection, shownRow: WidgetKeys) =>
      h.div
        .key(section.id)
        .class("lf-fleet-band")
        .children(
          section.toggleId !== null
            ? h.button
                .attrs(pressAttributes("fold", "lf-fleet-band-toggle"))
                .attr("data-lf-glide", `band:${section.id}`)
                .attr("aria-expanded", section.open ? "true" : "false")
                .attr("disabled", exhibit ? "" : undefined)
                .on("click", FleetMessage.ToggleSection({ section: section.toggleId }))
                .children(
                  h.span
                    .class("lf-fleet-band-caret")
                    .attr("aria-hidden", "true")
                    .children(section.open ? "▾" : "▸"),
                  h.span.class("lf-fleet-band-label").children(section.label),
                  h.span.class("lf-fleet-band-count").children(String(section.count)),
                )
            : h.div
                .class("lf-fleet-band-head")
                .attr("data-lf-glide", `band:${section.id}`)
                .children(
                  h.span.class("lf-fleet-band-label").children(section.label),
                  h.span.class("lf-fleet-band-count").children(String(section.count)),
                ),
          section.open
            ? h.div.class("lf-fleet-band-rows").children(
                section.requests.map((request) =>
                  renderRequest(h, request, {
                    revealed: model.revealed === request.id,
                    exhibit,
                  }),
                ),
                section.pages.map((page) => {
                  const active =
                    selected !== null && page.page_key === selected.page_key;
                  const pageParked = isParked(page, parked);
                  return renderRow(h, page, {
                    active,
                    held:
                      model.railGroup === "attention" &&
                      !active &&
                      !pageParked &&
                      isHeld(page, order),
                    focusSurface: model.focusSurface,
                    group: model.railGroup,
                    popoverOpen: activePopoverKey === page.page_key,
                    parked: pageParked,
                    showInlineUnpark: section.showInlineUnpark,
                    exhibit,
                    reason:
                      section.id === "needs_attention"
                        ? agentReason(
                            page.page_key,
                            ranks,
                            model.held?.waiting[page.page_key] ?? page.waiting,
                          )
                        : null,
                    shownRow,
                  });
                }),
              )
            : null,
        );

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
                  drawn.map((section) => drawBand(section, shownRow)),
                  sections.length === 0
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
                ),
            ),
          ),
        )
        .pipe((box) =>
          exhibit
            ? box
            : box.onMount(
                GlideRows({
                  order: drawn
                    .flatMap(({ id, requests, open, pages: listedPages }) => [
                      ...requests.map((request) => `${id}/${request.id}`),
                      ...(open ? listedPages.map((page) => page.page_key) : []),
                    ])
                    .join(" "),
                  glide: model.glide,
                }),
              ),
        );

    return withKeys(h, fleetKeys, (keys) =>
      drawRoot(h, (root) =>
        root
          .attr("data-lf-focus-surface", model.focusSurface)
          .attr("data-lf-has-seat", hasSeat ? "1" : undefined)
          .attr("data-lf-rail-hidden", model.railHidden ? "1" : "0")
          .attr("data-lf-rail-overlay", model.railOverlayOpen ? "1" : "0")
          .children(
            keys
              .scope(h.div)
              .ref(HostRef)
              .class("lf-fleet-shell")
              .attr("data-lf-gen", "1")
              .attr("tabindex", "-1")
              // Fleet's keys answer from the page's arrival, as the user works the page
              // through them; a Fleet shown inside another page takes no focus.
              .attr("autofocus", exhibit ? undefined : "")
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
                    onMe.count > 0
                      ? h.span
                          .class("lf-fleet-count lf-fleet-ribbon-count")
                          .attr(
                            "data-lf-count-kind",
                            onMe.stranded ? "stranded" : "onme",
                          )
                          .attr(
                            "title",
                            onMe.stranded
                              ? `${onMe.count} On Me (not on this page)`
                              : `${onMe.count} On Me`,
                          )
                          .children(String(onMe.count))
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
                                .on("click", FleetMessage.StepPage({ delta: -1 })),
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
                                .on("click", FleetMessage.StepPage({ delta: 1 })),
                          ),
                        )
                      : null,
                  ),
                  model.sweep
                    ? renderSweep(h, model.sweep, pages, parked, exhibit)
                    : null,
                  h.div.class("lf-fleet-stage-wrap").children(
                    exhibit
                      ? null
                      : h.div.class("lf-fleet-stage").onMount(
                          StageMount({
                            pageKey: selected ? selected.page_key : null,
                            title: selected ? selected.title : "",
                            url: selected ? selected.url : "",
                            target: model.target,
                            thread: model.thread,
                            isGone: selected
                              ? selected.activity.presence === "gone"
                              : false,
                            focusSeq: model.focusSeq,
                          }),
                        ),
                    selected === null && !loading
                      ? h.div
                          .class("lf-fleet-stage-empty")
                          .children(
                            h.p
                              .class("lf-fleet-stage-empty-title")
                              .children("No other live pages"),
                            h.p
                              .class("lf-fleet-stage-empty-body")
                              .attr("data-lf-voice", "leaf")
                              .children(
                                "Start a Leaf page server on this machine and it will appear here.",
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

export default defineWidget("lf-fleet", Fleet, { kept: [...KEPT_KEYS] });
