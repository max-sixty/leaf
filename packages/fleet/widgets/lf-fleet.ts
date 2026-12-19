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
 * - Selection, search filter, overlay drawer, popover target, Sweep and asymmetric FIFO
 *   rail order live in component `Model`. The address names the shown page
 *   (`stage.ts`), and arrival starts `selectedKey` at the key the address names, which
 *   the first listing that holds the page completes (`addressedPage`).
 * - Held rows move down to their own band when the reader looks away from the rail:
 *   stepping into the framed page, leaving the window, hiding the tab, changing the
 *   filter, or choosing a page. The first two glide the rows there (`GlideRows`).
 *
 * A Sweep (`s`) steps through every open question on the user and every question waiting
 * in an agent's terminal across unparked pages (`sweepStops`, taken as it starts),
 * opening each page at its question, with a bar saying which stop of how many, and
 * whether the user has answered it since.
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
  Html,
  HtmlCommand,
  HtmlSubscription,
  ListNavigation,
  Mount,
  Option,
  Renderer,
  Schema,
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
  Kept,
  RecordAction,
  widgetProps,
  type WidgetKeys,
  type WidgetState,
  withKeys,
} from "/runtime/effect-widget.js";
import {
  actionPress,
  pressAttributes,
  radioGroup,
  searchFieldMarks,
  searchFieldView,
} from "/runtime/lib/controls.js";
import { tooltip } from "/runtime/lib/tooltip.js";
import {
  asSearchField,
  focusDestination,
  readLivePages,
  scrollIntoView,
} from "/runtime/widget-api.js";
import {
  addressedPage,
  buildRailSections,
  dedupedUnreadThreads,
  type FleetPage,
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
  type RailOrder,
  type RailSection,
  rowSubtitle,
  rowTooltipDetail,
  settleRailDemotions,
  nextSweepStop,
  type SweepStop,
  sweepStopAnswered,
  sweepStops,
  syncRailOrder,
  toggleParked,
  visiblePagesInSections,
} from "./model.js";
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

const RailGroupSchema = Schema.Literals(["attention", "repo"]);
const RailBandSchema = Schema.Literals([
  "needs_attention",
  "working",
  "stranded",
  "quiet",
]);
const RailSlotSchema = Schema.Struct({ band: RailBandSchema, seq: Schema.Number });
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
  glide: Schema.Number,
  parkedKeys: Schema.Array(Schema.String),
  sweep: Schema.NullOr(SweepSchema),
});

type FleetModel = typeof FleetModel.Type;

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
  EnterFromRow: {},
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
  ToggleSweep: {},
  StepSweep: { delta: Schema.Number },
  FocusPage: {},
  FocusHub: {},
  FocusSearch: {},
  OpenOverlayForSearch: {},
  FocusChanged: { surface: FocusSurfaceSchema },
  ReturnedFromPage: {},
  DismissOverlayOrSearch: {},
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
  { args: { pageKey: Schema.String } },
  ({ pageKey }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const row = Option.getOrNull(yield* refs.lookup(RowRef.at(pageKey)));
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

// ArrowRight on a row steps into the framed page when the row is the shown page's.
const EnterFromRowCmd = Command.make(
  "Fleet.enterFromRow",
  { args: { pageKey: Schema.String } },
  ({ pageKey }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const row = Option.getOrNull(yield* refs.lookup(RowRef.at(pageKey)));
      return row?.closest(".lf-fleet-row-shell")?.contains(document.activeElement)
        ? FleetMessage.FocusPage()
        : Component.noop;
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

function effectiveOrder(
  pages: readonly FleetPage[],
  parked: ParkedMap,
  model: FleetModel,
): { readonly order: RailOrder; readonly seq: number } {
  if (model.railGroup !== "attention" || model.search.trim().length > 0) {
    return { order: model.railOrder, seq: model.railSeq };
  }
  return syncRailOrder(pages, parked, model.railOrder, model.railSeq);
}

function resolveSelected(
  pages: readonly FleetPage[],
  visible: readonly FleetPage[],
  model: FleetModel,
): FleetPage | null {
  return addressedPage(pages, model.selectedKey) ?? visible[0] ?? pages[0] ?? null;
}

function sectionsFor(
  pages: readonly FleetPage[],
  parked: ParkedMap,
  model: FleetModel,
  railOrder: RailOrder,
): readonly RailSection[] {
  return buildRailSections(pages, {
    group: model.railGroup,
    search: model.search,
    parked,
    railOrder,
    quietOpen: model.quietOpen,
    strandedOpen: model.strandedOpen,
    parkedOpen: model.parkedOpen,
  });
}

/** What the rail shows from the pages, the parks and the Model: its order, its
 *  sections, the rows open in them, and the shown page. */
function railOf(pages: readonly FleetPage[], parked: ParkedMap, model: FleetModel) {
  const order = effectiveOrder(pages, parked, model);
  const sections = sectionsFor(pages, parked, model, order.order);
  const visible = visiblePagesInSections(sections);
  return { order, sections, visible, selected: resolveSelected(pages, visible, model) };
}

/** The Model's fields once `pageKey` is shown: choosing another page settles the rows
 *  held above their bands, and a deep link, or a press on the page already shown,
 *  moves focus into it. */
function showing(
  pages: readonly FleetPage[],
  parked: ParkedMap,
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
  const { order, selected } = railOf(pages, parked, model);
  const currentKey = selected ? selected.page_key : null;
  const settled =
    model.railGroup === "attention" && currentKey !== pageKey
      ? settleRailDemotions(pages, parked, order.order, order.seq, pageKey)
      : order;
  const samePage = currentKey === pageKey && target === null && thread === null;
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
    railOrder: () => settled.order,
    railSeq: settled.seq,
  };
}

/** The Model's fields once the filter reads `query`. A new filter settles every held
 *  row, the shown page's included, so clearing it shows each page in its own band. */
function filtering(
  pages: readonly FleetPage[],
  parked: ParkedMap,
  model: FleetModel,
  query: string,
) {
  const order =
    query.trim() !== model.search.trim() && model.railGroup === "attention"
      ? settleRailDemotions(pages, parked, model.railOrder, model.railSeq)
      : { order: model.railOrder, seq: model.railSeq };
  return {
    search: query,
    popoverKey: null,
    popoverSection: null,
    railOrder: () => order.order,
    railSeq: order.seq,
  };
}

/** The order once the rows held above their bands move down, keeping the shown page's,
 *  or null where none moves. */
function settledOrder(
  pages: readonly FleetPage[],
  parked: ParkedMap,
  model: FleetModel,
) {
  if (model.railGroup !== "attention" || model.search.trim().length > 0) return null;
  const { order, selected } = railOf(pages, parked, model);
  const next = settleRailDemotions(
    pages,
    parked,
    order.order,
    order.seq,
    selected ? selected.page_key : null,
  );
  return next.seq === order.seq ? null : next;
}

/** The Model's fields once the Sweep shows its stop `index`, at its question, where its
 *  page is still listed. */
function sweepStopFields(
  pages: readonly FleetPage[],
  parked: ParkedMap,
  model: FleetModel,
  stops: readonly SweepStop[],
  index: number,
) {
  const stop = stops[index];
  const listed = stop && pages.some((page) => page.page_key === stop.pageKey);
  return {
    ...(listed
      ? showing(pages, parked, model, stop.pageKey, {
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
  parked: ParkedMap,
  model: FleetModel,
  page: FleetPage,
) {
  const { parked: nextParked, nowParked } = toggleParked(pages, parked, page);
  const { sweep } = model;
  const atStop = nowParked && sweep?.stops[sweep.index]?.pageKey === page.page_key;
  const stop =
    sweep && atStop
      ? nextSweepStop(sweep.stops, sweep.index, 1, pages, nextParked)
      : null;
  const shown = railOf(pages, parked, model).selected;
  const next =
    nowParked && stop === null && shown?.page_key === page.page_key
      ? pageAfterPark(pages, nextParked, page.page_key)
      : null;
  const synced = effectiveOrder(pages, nextParked, model);
  const fields = {
    railOrder: () => synced.order,
    railSeq: synced.seq,
    ...(sweep && stop !== null
      ? sweepStopFields(pages, nextParked, model, sweep.stops, stop)
      : next
        ? showing(pages, nextParked, model, next.page_key)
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
    focus: next ? FocusRowCmd.make({ pageKey: next.page_key }) : null,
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
  } = options;
  const detached = page.activity.presence === "gone";
  const counter = priorityCounter(page);
  const subtitle = rowSubtitle(page, group);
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
  const selectBtn = tooltip(h, button, says);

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
          .attrs(pressAttributes("inline", "lf-fleet-unpark-btn"))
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
        .attrs(pressAttributes("inline", "lf-fleet-pop-act"))
        .attrs({ popovertarget: popId, popovertargetaction: "hide" })
        .attr("disabled", exhibit ? "" : undefined)
        .on("click", FleetMessage.TogglePark({ pageKey: page.page_key }))
        .children(parked ? "Unpark" : "Park"),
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

const Fleet = Html.component({
  name: "lf-fleet",
  props: Schema.Struct(widgetProps),
  model: FleetModel,
  message: FleetMessage,
  reads: {
    pages: {
      provider: LivePages,
      onChange: () => FleetMessage.PagesChanged(),
    },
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
    glide: 0,
    parkedKeys: [],
    sweep: null,
  }),
  update: {
    PagesChanged: ($) => {
      const pages = $.reads.pages ?? NO_PAGES;
      const parked = readParked($.props.state);
      const { order, sections, selected } = railOf(pages, parked, $.model);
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
        railOrder: () => order.order,
        railSeq: order.seq,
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
        showing(pages, readParked($.props.state), $.model, pageKey, {
          target,
          thread,
          focusIfSelected,
        }),
      );
    },
    StepPage: ($, { delta }) => {
      const pages = $.reads.pages ?? NO_PAGES;
      const parked = readParked($.props.state);
      const { visible, selected } = railOf(pages, parked, $.model);
      const at = visible.findIndex((page) => page.page_key === selected?.page_key);
      const next =
        visible[ListNavigation.step(at, visible.length - 1, delta > 0 ? 1 : -1)];
      if (!next) return $.model;
      return $.evolve(showing(pages, parked, $.model, next.page_key)).run(
        FocusRowCmd.make({ pageKey: next.page_key }),
      );
    },
    StepRowFocus: ($, { delta }) => {
      const { visible } = railOf(
        $.reads.pages ?? NO_PAGES,
        readParked($.props.state),
        $.model,
      );
      return $.evolve({}).run(
        StepRowFocusCmd.make({
          keys: visible.map((page) => page.page_key),
          delta,
          toFilter: $.model.search.length > 0,
        }),
      );
    },
    EnterFromRow: ($) => {
      const { selected } = railOf(
        $.reads.pages ?? NO_PAGES,
        readParked($.props.state),
        $.model,
      );
      return selected
        ? $.evolve({}).run(EnterFromRowCmd.make({ pageKey: selected.page_key }))
        : $.model;
    },
    FocusRowAt: ($, { last }) => {
      const { visible } = railOf(
        $.reads.pages ?? NO_PAGES,
        readParked($.props.state),
        $.model,
      );
      const page = last ? visible.at(-1) : visible[0];
      return page
        ? $.evolve({}).run(FocusRowCmd.make({ pageKey: page.page_key }))
        : $.model;
    },
    OpenFirstMatch: ($) => {
      const pages = $.reads.pages ?? NO_PAGES;
      const parked = readParked($.props.state);
      const [first] = railOf(pages, parked, $.model).visible;
      if (!first) return $.model;
      return $.evolve(showing(pages, parked, $.model, first.page_key)).run(
        FocusRowCmd.make({ pageKey: first.page_key }),
      );
    },
    SetGroup: ($, { group }) => {
      const pages = $.reads.pages ?? NO_PAGES;
      const parked = readParked($.props.state);
      const nextOrder =
        group !== $.model.railGroup
          ? syncRailOrder(pages, parked, {}, 0)
          : group === "attention"
            ? settleRailDemotions(pages, parked, $.model.railOrder, $.model.railSeq)
            : { order: $.model.railOrder, seq: $.model.railSeq };
      const step = $.evolve({
        railGroup: group,
        popoverKey: null,
        popoverSection: null,
        railOrder: () => nextOrder.order,
        railSeq: nextOrder.seq,
      });
      const write = keepValue($.props, "railGroup", group);
      return write ? step.run(write) : step;
    },
    SetSearch: ($, { query }) =>
      $.evolve(
        filtering($.reads.pages ?? NO_PAGES, readParked($.props.state), $.model, query),
      ),
    Settle: ($, { glide }) => {
      const settled = settledOrder(
        $.reads.pages ?? NO_PAGES,
        readParked($.props.state),
        $.model,
      );
      if (!settled) return $.model;
      return $.evolve({
        railOrder: () => settled.order,
        railSeq: settled.seq,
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
      $.evolve(
        filtering($.reads.pages ?? NO_PAGES, readParked($.props.state), $.model, ""),
      ).run(FocusSearchCmd.make({ openIfHidden: false })),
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
      const { sections } = railOf(
        $.reads.pages ?? NO_PAGES,
        readParked($.props.state),
        $.model,
      );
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
      const { fields, record, focus } = parking(
        pages,
        readParked($.props.state),
        $.model,
        page,
      );
      const step = $.evolve(fields).run(record);
      return focus ? step.run(focus) : step;
    },
    ToggleSweep: ($) => {
      if ($.model.sweep) return $.evolve({ sweep: null });
      const pages = $.reads.pages ?? NO_PAGES;
      const parked = readParked($.props.state);
      const stops = sweepStops(pages, parked);
      const [first] = stops;
      if (!first) return $.model;
      return $.evolve({
        ...showing(pages, parked, $.model, first.pageKey, {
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
      const parked = readParked($.props.state);
      const index = nextSweepStop(
        sweep.stops,
        sweep.index,
        delta > 0 ? 1 : -1,
        pages,
        parked,
      );
      return $.evolve(
        index === null
          ? { sweep: null }
          : sweepStopFields(pages, parked, $.model, sweep.stops, index),
      );
    },
    FocusPage: ($) => {
      const pages = $.reads.pages ?? NO_PAGES;
      const parked = readParked($.props.state);
      const { selected } = railOf(pages, parked, $.model);
      if (!selected) return $.model;
      return $.evolve(
        showing(pages, parked, $.model, selected.page_key, { focusIfSelected: true }),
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
      // Stepping into the framed page is the reader looking away from the rail.
      const settled =
        surface === "page"
          ? settledOrder($.reads.pages ?? NO_PAGES, readParked($.props.state), $.model)
          : null;
      return $.evolve({
        focusSurface: surface,
        railOrder: () => settled?.order ?? $.model.railOrder,
        railSeq: settled?.seq ?? $.model.railSeq,
        glide: settled ? $.model.glide + 1 : $.model.glide,
      });
    },
    ReturnedFromPage: ($) =>
      $.evolve({ focusSurface: "hub", target: null, thread: null }).run(
        FocusHostCmd.make({ cause: "return" }),
      ),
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
  // Leaving the window or hiding the tab is the reader looking away from the rail, so
  // the rows held above their bands move down; a hidden tab draws no glide.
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
    const { order, sections, visible, selected } = railOf(pages, parked, model);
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
          when: visible.length > 0 && !popoverOpen,
          message: FleetMessage.StepRowFocus({ delta: 1 }),
        },
        {
          id: "fleet.row.previous",
          title: "Previous row",
          keys: ["ArrowUp"],
          repeat: true,
          when: visible.length > 0 && !popoverOpen,
          message: FleetMessage.StepRowFocus({ delta: -1 }),
        },
        {
          id: "fleet.row.enter-page",
          title: "Focus framed page from its row",
          keys: ["ArrowRight"],
          when: selected !== null && model.focusSurface === "hub" && !popoverOpen,
          message: FleetMessage.EnterFromRow(),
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
          when: visible.length > 0,
          message: FleetMessage.FocusRowAt({ last: false }),
        },
        {
          id: "fleet.filter.last",
          title: "To the last row",
          keys: ["ArrowUp"],
          travels: true,
          when: visible.length > 0,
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

    const drawRail = (keys: WidgetKeys) =>
      h.aside
        .class("lf-fleet-rail")
        .attr("aria-label", "Fleet pages")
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
          withKeys(h, listKeys, (listing) =>
            listing
              .scope(h.div)
              .class("lf-fleet-list")
              .pipe(asReadingRegion({ name: "fleet-pages" }))
              .children(
                sections.length === 0
                  ? h.div
                      .class("lf-fleet-list-empty")
                      .attr("data-lf-voice", "leaf")
                      .children(
                        h.p.children(listEmpty),
                        searching
                          ? h.button
                              .attrs(pressAttributes("inline", "lf-fleet-clear-filter"))
                              .attr("disabled", exhibit ? "" : undefined)
                              .on("click", FleetMessage.ClearFilter())
                              .children("Clear filter")
                          : null,
                      )
                  : sections.map((section) =>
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
                                .on(
                                  "click",
                                  FleetMessage.ToggleSection({
                                    section: section.toggleId,
                                  }),
                                )
                                .children(
                                  h.span
                                    .class("lf-fleet-band-caret")
                                    .attr("aria-hidden", "true")
                                    .children(section.open ? "▾" : "▸"),
                                  h.span
                                    .class("lf-fleet-band-label")
                                    .children(section.label),
                                  h.span
                                    .class("lf-fleet-band-count")
                                    .children(String(section.count)),
                                )
                            : h.div
                                .class("lf-fleet-band-head")
                                .attr("data-lf-glide", `band:${section.id}`)
                                .children(
                                  h.span
                                    .class("lf-fleet-band-label")
                                    .children(section.label),
                                  h.span
                                    .class("lf-fleet-band-count")
                                    .children(String(section.count)),
                                ),
                          section.open
                            ? h.div.class("lf-fleet-band-rows").children(
                                section.pages.map((page) => {
                                  const active =
                                    selected !== null &&
                                    page.page_key === selected.page_key;
                                  const pageParked = isParked(page, parked);
                                  return renderRow(h, page, {
                                    active,
                                    held:
                                      model.railGroup === "attention" &&
                                      !searching &&
                                      !active &&
                                      !pageParked &&
                                      isHeld(page, order.order),
                                    focusSurface: model.focusSurface,
                                    group: model.railGroup,
                                    popoverOpen: activePopoverKey === page.page_key,
                                    parked: pageParked,
                                    showInlineUnpark: section.showInlineUnpark,
                                    exhibit,
                                  });
                                }),
                              )
                            : null,
                        ),
                    ),
              ),
          ),
        )
        .pipe((box) =>
          exhibit
            ? box
            : box.onMount(
                GlideRows({
                  order: visible.map((page) => page.page_key).join(" "),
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
