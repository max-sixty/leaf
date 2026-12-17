/* `<lf-fleet>`: experimental live-pages rail and framed viewer.
 *
 * Reads this machine's other live pages reactively from `readLivePages` (zero extra
 * polling). Layout adapts between a docked 276px sidebar and an overlay drawer via CSS
 * container queries alone (`defaults.css`, `@container (width < 48rem)`), and fills a
 * definite-height container via `@container style(--lf-full-height: 1)`.
 *
 * State boundaries:
 * - Parked pages (page_key -> park signature) record through the `unsent: true` `park`
 *   verb so snoozes survive tab closes, sync across browsers reaching this machine's
 *   Fleet server, undo with ⌘Z, and never create agent attention when a session claims
 *   the page.
 * - Rail fold/group/section-open toggles live in `Kept` (tab-local across reloads).
 * - Selection, search filter, overlay drawer, popover target, and asymmetric FIFO rail
 *   order live in component `Model`. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Renderer,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  asReadingRegion,
  defineWidget,
  type DrawnKeys,
  drawRoot,
  Kept,
  RecordAction,
  widgetProps,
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
  buildRailSections,
  dedupedUnreadThreads,
  type FleetPage,
  isParked,
  isTerminalBlocked,
  normalizePages,
  pageMetaParts,
  type ParkedMap,
  priorityCounter,
  type RailGroup,
  type RailOrder,
  type RailSection,
  rowSubtitle,
  rowTooltipDetail,
  settleRailDemotions,
  syncRailOrder,
  toggleParked,
  visiblePagesInSections,
} from "./model.js";
import { type FocusSurface, makeStageMount } from "./stage.js";

const LivePages = UiAtom.share(
  Atom.make((get) =>
    normalizePages(readLivePages(get), {
      protocol: location.protocol,
      hostname: location.hostname,
    }),
  ),
  { name: "Fleet.livePages" },
);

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
  SetGroup: { group: RailGroupSchema },
  SetSearch: { query: Schema.String },
  ToggleRailHidden: {},
  ToggleRailOverlay: { open: Schema.NullOr(Schema.Boolean) },
  ToggleSection: { section: CollapsibleSectionSchema },
  PopoverToggled: { pageKey: Schema.String, open: Schema.Boolean },
  TogglePark: { pageKey: Schema.String },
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
        focusDestination(row, "step");
        scrollIntoView(row, { block: "nearest" });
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
  selectedKey: string | null,
): FleetPage | null {
  if (selectedKey !== null) {
    const found = pages.find((page) => page.page_key === selectedKey);
    if (found) return found;
  }
  return visible[0] ?? pages[0] ?? null;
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

function renderRow(
  h: Html.H<FleetMessage>,
  page: FleetPage,
  options: {
    readonly active: boolean;
    readonly group: RailGroup;
    readonly popoverOpen: boolean;
    readonly parked: boolean;
    readonly showInlineUnpark: boolean;
    readonly exhibit: boolean;
  },
) {
  const { active, group, popoverOpen, parked, showInlineUnpark, exhibit } = options;
  const detached = page.activity.presence === "gone";
  const counter = priorityCounter(page);
  const subtitle = rowSubtitle(page, group);
  const popId = h.id("pop", page.page_key);

  const selectBtn = tooltip(
    h,
    h.button
      .ref(RowRef.at(page.page_key))
      .attrs(pressAttributes("row", "lf-fleet-row"))
      .attr("aria-current", active ? "page" : undefined)
      .attr("data-lf-detached", detached ? "1" : undefined)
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
            .attr(
              "data-lf-tone",
              subtitle.tone === "default" ? undefined : subtitle.tone,
            )
            .children(subtitle.text),
          page.activity.ts
            ? h
                .el("lf-age")
                .attr("class", "lf-fleet-sub-age")
                .attr("datetime", page.activity.ts)
            : null,
        ),
      ),
    {
      key: `row:${page.page_key}`,
      name: page.title,
      detail: rowTooltipDetail(page),
      disabled: exhibit || popoverOpen,
    },
  );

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
        meta.length > 0
          ? h.div.class("lf-fleet-pop-meta").children(meta.join(" · "))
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
    popoverKey: null,
    popoverSection: null,
    railOrder: {},
    railSeq: 0,
  }),
  update: {
    PagesChanged: ($) => {
      const pages = $.reads.pages;
      const parked = readParked($.props.state);
      const synced = effectiveOrder(pages, parked, $.model);
      const sections = sectionsFor(pages, parked, $.model, synced.order);
      // Clear popover tracking if the row moved sections or left the tree, since
      // detached popover elements do not fire `toggle(open: false)`.
      const nextPopoverSection = openSectionOf(sections, $.model.popoverKey);
      const keepPopover =
        nextPopoverSection !== null && nextPopoverSection === $.model.popoverSection;
      const visible = visiblePagesInSections(sections);
      const selected = resolveSelected(pages, visible, $.model.selectedKey);
      return $.evolve({
        railOrder: () => synced.order,
        railSeq: synced.seq,
        popoverKey: keepPopover ? $.model.popoverKey : null,
        popoverSection: keepPopover ? $.model.popoverSection : null,
        selectedKey: selected ? selected.page_key : null,
      });
    },
    SelectPage: ($, { pageKey, target, thread, focusIfSelected }) => {
      const pages = $.reads.pages;
      const parked = readParked($.props.state);
      const page = pages.find((entry) => entry.page_key === pageKey);
      if (!page) return $.model;
      const synced = effectiveOrder(pages, parked, $.model);
      const visible = visiblePagesInSections(
        sectionsFor(pages, parked, $.model, synced.order),
      );
      const currentSelected = resolveSelected(pages, visible, $.model.selectedKey);
      const currentKey = currentSelected ? currentSelected.page_key : null;
      const settled =
        $.model.railGroup === "attention" && currentKey !== pageKey
          ? settleRailDemotions(pages, parked, synced.order, synced.seq, pageKey)
          : synced;
      const samePage = currentKey === pageKey && target === null && thread === null;
      const shouldFocus =
        (focusIfSelected && samePage) || target !== null || thread !== null;
      return $.evolve({
        selectedKey: pageKey,
        target,
        thread,
        focusSeq: shouldFocus ? $.model.focusSeq + 1 : $.model.focusSeq,
        railOverlayOpen: false,
        popoverKey: null,
        popoverSection: null,
        railOrder: () => settled.order,
        railSeq: settled.seq,
      });
    },
    StepPage: ($, { delta }) => {
      const pages = $.reads.pages;
      const parked = readParked($.props.state);
      const synced = effectiveOrder(pages, parked, $.model);
      const sections = sectionsFor(pages, parked, $.model, synced.order);
      const visible = visiblePagesInSections(sections);
      if (visible.length === 0) return $.model;
      const currentSelected = resolveSelected(pages, visible, $.model.selectedKey);
      const idx = currentSelected
        ? visible.findIndex((page) => page.page_key === currentSelected.page_key)
        : -1;
      const nextIdx =
        idx < 0
          ? delta >= 0
            ? 0
            : visible.length - 1
          : (idx + delta + visible.length) % visible.length;
      const next = visible[nextIdx];
      if (!next) return $.model;
      const settled =
        $.model.railGroup === "attention"
          ? settleRailDemotions(pages, parked, synced.order, synced.seq, next.page_key)
          : synced;
      return $.evolve({
        selectedKey: next.page_key,
        target: null,
        thread: null,
        railOverlayOpen: false,
        popoverKey: null,
        popoverSection: null,
        railOrder: () => settled.order,
        railSeq: settled.seq,
      }).run(FocusRowCmd.make({ pageKey: next.page_key }));
    },
    SetGroup: ($, { group }) => {
      const pages = $.reads.pages;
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
      $.evolve({ search: query, popoverKey: null, popoverSection: null }),
    ToggleRailHidden: ($) => {
      const railHidden = !$.model.railHidden;
      const step = $.evolve({
        railHidden,
        railOverlayOpen: false,
        popoverKey: null,
        popoverSection: null,
      });
      const write = keepValue($.props, "railHidden", railHidden);
      return write ? step.run(write) : step;
    },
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
      const pages = $.reads.pages;
      const parked = readParked($.props.state);
      const synced = effectiveOrder(pages, parked, $.model);
      const sectionId = openSectionOf(
        sectionsFor(pages, parked, $.model, synced.order),
        pageKey,
      );
      return $.evolve({
        popoverKey: sectionId !== null ? pageKey : null,
        popoverSection: sectionId,
      });
    },
    TogglePark: ($, { pageKey }) => {
      const pages = $.reads.pages;
      const page = pages.find((entry) => entry.page_key === pageKey);
      if (!page) return $.model;
      const { parked: nextParked, nowParked } = toggleParked(
        pages,
        readParked($.props.state),
        page,
      );
      const synced = effectiveOrder(pages, nextParked, $.model);
      return $.evolve({
        popoverKey: null,
        popoverSection: null,
        railOrder: () => synced.order,
        railSeq: synced.seq,
      }).run(
        RecordAction.make({
          verb: "park",
          detail: { parked: nextParked },
          says: nowParked ? `Parked ${page.title}` : `Unparked ${page.title}`,
        }).pipe(Command.asNoop),
      );
    },
    FocusPage: ($) => {
      const pages = $.reads.pages;
      const parked = readParked($.props.state);
      const synced = effectiveOrder(pages, parked, $.model);
      const visible = visiblePagesInSections(
        sectionsFor(pages, parked, $.model, synced.order),
      );
      const selected = resolveSelected(pages, visible, $.model.selectedKey);
      if (!selected) return $.model;
      return $.evolve({
        selectedKey: selected.page_key,
        target: null,
        thread: null,
        focusSeq: $.model.focusSeq + 1,
        railOverlayOpen: false,
        popoverKey: null,
        popoverSection: null,
      });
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
    FocusChanged: ($, { surface }) =>
      surface === $.model.focusSurface ? $.model : $.evolve({ focusSurface: surface }),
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
      return $.model;
    },
  },
  view: (h, model) => {
    const exhibit = Boolean(h.props.exhibit);
    const pages = h.reads.pages;
    const parked = readParked(h.props.state);
    const { order } = effectiveOrder(pages, parked, model);
    const sections = sectionsFor(pages, parked, model, order);
    const visible = visiblePagesInSections(sections);
    const selected = resolveSelected(pages, visible, model.selectedKey);
    const activePopoverKey =
      model.popoverKey !== null &&
      model.popoverSection !== null &&
      openSectionOf(sections, model.popoverKey) === model.popoverSection
        ? model.popoverKey
        : null;
    const popoverOpen = activePopoverKey !== null;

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
          id: "fleet.focus-page",
          title: "Focus framed page",
          keys: ["Enter"],
          itself: true,
          when: selected !== null && model.focusSurface === "hub" && !popoverOpen,
          message: FleetMessage.FocusPage(),
        },
        {
          id: "fleet.dismiss",
          title: "Clear filter or close sidebar overlay",
          keys: ["Escape"],
          when: !popoverOpen && (model.railOverlayOpen || model.search.length > 0),
          message: FleetMessage.DismissOverlayOrSearch(),
        },
      ],
    };

    return withKeys(h, fleetKeys, (keys) =>
      drawRoot(h, (root) =>
        root
          .attr("data-lf-focus-surface", model.focusSurface)
          .attr("data-lf-rail-hidden", model.railHidden ? "1" : "0")
          .attr("data-lf-rail-overlay", model.railOverlayOpen ? "1" : "0")
          .children(
            keys
              .scope(h.div)
              .ref(HostRef)
              .class("lf-fleet-shell lf-ui")
              .attr("data-lf-gen", "1")
              .attr("tabindex", "-1")
              .children(
                h.div
                  .class("lf-fleet-backdrop")
                  .attr("aria-hidden", "true")
                  .on("click", FleetMessage.ToggleRailOverlay({ open: false })),
                h.aside
                  .class("lf-fleet-rail")
                  .attr("aria-label", "Fleet pages")
                  .children(
                    h.div.class("lf-fleet-rail-head").children(
                      h.span.class("lf-fleet-brand").children("Fleet"),
                      h.span.class("lf-fleet-total").children(String(pages.length)),
                      h.div.class("lf-fleet-head-actions").children(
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
                        actionPress(
                          h,
                          "symbol",
                          "lf-fleet-rail-close",
                          "Close sidebar",
                          { action: "close", key: "rail-close", disabled: exhibit },
                          (press) =>
                            press
                              .attr("disabled", exhibit ? "" : undefined)
                              .on(
                                "click",
                                FleetMessage.ToggleRailOverlay({ open: false }),
                              ),
                        ),
                        actionPress(
                          h,
                          "symbol",
                          "lf-fleet-rail-toggle",
                          "Hide sidebar",
                          {
                            action: "collapse",
                            key: "rail-hide",
                            disabled: exhibit,
                          },
                          (press) =>
                            keys
                              .control(press, "fleet.sidebar")
                              .attr("disabled", exhibit ? "" : undefined)
                              .on("click", FleetMessage.ToggleRailHidden()),
                        ),
                      ),
                    ),
                    withKeys(
                      h,
                      {
                        title: "In Fleet filter",
                        rows: [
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
                      },
                      (filterKeys) =>
                        filterKeys
                          .scope(h.div)
                          .class("lf-fleet-search-wrap")
                          .children(
                            searchFieldView(h, SEARCH_MARKS, {
                              value: model.search,
                              input: (input) =>
                                keys
                                  .control(input, "fleet.filter")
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
                    h.div
                      .class("lf-fleet-list")
                      .pipe(asReadingRegion({ name: "fleet-pages" }))
                      .children(
                        sections.length === 0
                          ? h.div
                              .class("lf-fleet-list-empty")
                              .attr("data-lf-voice", "leaf")
                              .children(
                                pages.length === 0
                                  ? "No other live pages"
                                  : "No matching pages",
                              )
                          : sections.map((section) =>
                              h.div
                                .key(section.id)
                                .class("lf-fleet-band")
                                .children(
                                  section.toggleId !== null
                                    ? h.button
                                        .attrs(
                                          pressAttributes(
                                            "fold",
                                            "lf-fleet-band-toggle",
                                          ),
                                        )
                                        .attr(
                                          "aria-expanded",
                                          section.open ? "true" : "false",
                                        )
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
                                        section.pages.map((page) =>
                                          renderRow(h, page, {
                                            active:
                                              selected !== null &&
                                              page.page_key === selected.page_key,
                                            group: model.railGroup,
                                            popoverOpen:
                                              activePopoverKey === page.page_key,
                                            parked: isParked(page, parked),
                                            showInlineUnpark: section.showInlineUnpark,
                                            exhibit,
                                          }),
                                        ),
                                      )
                                    : null,
                                ),
                            ),
                      ),
                    selected !== null
                      ? h.div.class("lf-fleet-focus-strip").children(
                          h.button
                            .attrs(pressAttributes("word", "lf-fleet-focus-btn"))
                            .attr(
                              "aria-label",
                              model.focusSurface === "hub"
                                ? "Fleet focused. Activate or press Enter to focus the framed page."
                                : "Framed page focused. Activate or press Escape to return focus to Fleet.",
                            )
                            .attr("disabled", exhibit ? "" : undefined)
                            .on(
                              "click",
                              model.focusSurface === "hub"
                                ? FleetMessage.FocusPage()
                                : FleetMessage.FocusHub(),
                            )
                            .children(
                              h.span
                                .class("lf-fleet-focus-left")
                                .children(
                                  model.focusSurface === "hub"
                                    ? h.span
                                        .class("lf-fleet-focus-dot")
                                        .attr("aria-hidden", "true")
                                    : null,
                                  h.span.children(
                                    model.focusSurface === "hub"
                                      ? "Fleet focused · Focus page →"
                                      : "← Back to Fleet",
                                  ),
                                ),
                              h.kbd
                                .class("lf-fleet-kbd")
                                .children(
                                  model.focusSurface === "hub" ? "Enter" : "Esc",
                                ),
                            ),
                        )
                      : null,
                  ),
                h.div.class("lf-fleet-stage-col").children(
                  h.div.class("lf-fleet-ribbon").children(
                    h.button
                      .attrs(pressAttributes("word", "lf-fleet-ribbon-trigger"))
                      .attr("aria-expanded", model.railOverlayOpen ? "true" : "false")
                      .attr("disabled", exhibit ? "" : undefined)
                      .on("click", FleetMessage.ToggleRailOverlay({ open: null }))
                      .children(
                        h.span
                          .class("lf-fleet-ribbon-name")
                          .children(
                            selected ? selected.title : `Fleet (${pages.length})`,
                          ),
                        h.span.attr("aria-hidden", "true").children(" ▾"),
                      ),
                    h.div.class("lf-fleet-ribbon-actions").children(
                      h.button
                        .attrs(pressAttributes("inline", "lf-fleet-show-rail"))
                        .attr("disabled", exhibit ? "" : undefined)
                        .on("click", FleetMessage.ToggleRailHidden())
                        .children("Show sidebar"),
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
                  ),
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
                    selected === null || exhibit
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
