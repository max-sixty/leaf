/* `<lf-inbox>`: cross-page Decision Inbox widget.
 *
 * Lists every open decision (`questions`) across this machine's live Leaf pages
 * directly from `LivePages` (zero extra server endpoint or polling), and opens each
 * decision inside a warm `?focus=` frame of its own page. Focus lands straight on the
 * asking question so every native Leaf control, digit shortcut (`1`–`9`), anchored
 * comment draft, and `⌘Z` undo works unchanged.
 *
 * The active pane never swaps away while the user is reading or writing in it: if its
 * question leaves the open list (answered or withdrawn), the pane stays open with a
 * quiet `Left queue` badge and a `Next` control, and `Escape` returns focus cleanly to the
 * queue list so `j`/`k`/`Enter` stay alive. */
import {
  type Atom,
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
  Option,
  Renderer,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  type RenderedKeys,
  renderHost,
  renderSource,
  Focus,
  Kept,
  LivePages,
  widgetContract,
  withKeys,
} from "/runtime/leaf.js";
import type { LfInbox } from "../registry.js";
import {
  actionPress,
  buttonAttributes,
  buttonFace,
  offerAttributes,
  radioGroup,
  searchFieldMarks,
  searchFieldView,
} from "/runtime/lib/controls.js";
import { Press } from "/runtime/lib/effect-helpers.js";
import { readParked } from "/runtime/lib/parked.js";
import { clamp } from "/runtime/lib/rect.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import {
  buildFocusUrl,
  buildOpenPageUrl,
  flattenLiveDecisions,
  focusTargetFor,
  isParked,
  nextKeyAfter,
  partitionDecisions,
  prefetchCandidates,
  provenanceLabel,
  parkSignature,
  InboxDecision,
} from "./inbox-model.js";
import { makeInboxStageMount } from "./inbox-stage.js";

const LayoutSchema = Schema.Literals(["queue", "split"]);
type Layout = typeof LayoutSchema.Type;
const ViewModeSchema = Schema.Literals(["queue", "focus"]);
type ViewMode = typeof ViewModeSchema.Type;

const InboxKeptSchema = Schema.Struct({
  layout: Schema.NullOr(LayoutSchema),
  parkedOpen: Schema.Boolean,
});
type InboxKeptState = typeof InboxKeptSchema.Type;
export const InboxKept = Kept.atom({
  key: "inbox",
  schema: InboxKeptSchema,
  defaultValue: (): InboxKeptState => ({ layout: null, parkedOpen: false }),
});

const InboxModel = Schema.Struct({
  view: Schema.NullOr(ViewModeSchema),
  selectedKey: Schema.NullOr(Schema.String),
  shown: Schema.NullOr(InboxDecision),
  afterShownKey: Schema.NullOr(Schema.String),
  expanded: Schema.Boolean,
  // The words Find filters by, null while it is shut.
  search: Schema.NullOr(Schema.String),
  focusSeq: Schema.Number,
});
type InboxModel = typeof InboxModel.Type;

const { props: inboxProps, RecordAction } = widgetContract<LfInbox>();
const InboxProps = Schema.Struct(inboxProps);
type InboxProps = typeof InboxProps.Type;

const InboxMessage = UiSchema.TaggedEnum({
  SyncOpen: {},
  SetLayout: { layout: LayoutSchema },
  OptionsOpened: {},
  OptionsReturned: {},
  OpenDecision: { decision: InboxDecision },
  Reached: { decision: InboxDecision },
  Step: { delta: Schema.Number },
  OpenSelected: {},
  OpenNext: {},
  BackToQueue: {},
  ToggleExpanded: {},
  SetSearch: { value: Schema.String },
  ToggledFind: {},
  DismissSearch: {},
  ToggleParkedBand: {},
  ParkDecision: { decision: InboxDecision },
  FrameReturn: {},
});
type InboxMessage = typeof InboxMessage.Type;

const layoutOf = (props: InboxProps, kept: InboxKeptState): Layout =>
  kept.layout ?? (props.attrs?.layout === "split" ? "split" : "queue");

const viewOf = (model: InboxModel, layout: Layout): ViewMode =>
  model.view ?? (layout === "split" ? "focus" : "queue");

const Shell = Renderer.ref<HTMLDivElement>("Inbox.shell");
const SearchRef = Html.ref("Inbox.search", "input");
const OptionsRef = Html.ref("Inbox.options", "button");
const LayoutRef = Html.ref("Inbox.layout", "button");

/** Puts focus on the selected queue row, or the inbox shell, so `j`/`k`/`Enter` answer. */
const FocusQueue = Command.make("Inbox.FocusQueue", {}, () =>
  Effect.gen(function* () {
    const shell = Option.getOrNull(yield* (yield* Renderer.Refs).lookup(Shell));
    if (shell)
      Focus.to(
        shell.querySelector<HTMLElement>('.lf-inbox-row[aria-current="true"]') ??
          shell.querySelector<HTMLElement>(".lf-inbox-row") ??
          shell,
        "move",
      );
    return Component.noop;
  }),
);

const StageMount = makeInboxStageMount<InboxMessage>(() => InboxMessage.FrameReturn());

const SEARCH_MARKS = searchFieldMarks("lf-inbox-search-wrap", {
  name: "inbox-filter",
  label: "Find a question",
});

/** The listed decisions, in the open and parked lists the filter leaves, and `walk`, the
 *  rows drawn, in order. */
function partitionOf({
  model,
  props,
  reads,
}: {
  readonly model: InboxModel;
  readonly props: InboxProps;
  readonly reads: {
    readonly livePages: Atom.Type<typeof LivePages.atom>;
    readonly kept: InboxKeptState;
  };
}) {
  const all = reads.livePages ? flattenLiveDecisions(reads.livePages) : [];
  const parked = readParked(props.state);
  const { open, parkedItems } = partitionDecisions(all, parked, model.search ?? "");
  const walk = reads.kept.parkedOpen ? [...open, ...parkedItems] : open;
  return { all, parked, open, parkedItems, walk };
}

/** The Model's fields while the pane shows `decision`, or nothing. */
const showing = (open: readonly InboxDecision[], decision: InboxDecision | null) => ({
  selectedKey: decision?.key ?? null,
  shown: () => decision,
  afterShownKey: decision && nextKeyAfter(open, decision.key),
});

/** The Model's fields as the user opens `decision` and goes into its page. */
const opening = (
  model: InboxModel,
  open: readonly InboxDecision[],
  decision: InboxDecision,
) => ({
  ...showing(open, decision),
  view: "focus" as const,
  expanded: false,
  focusSeq: model.focusSeq + 1,
});

/** The open decision after a shown one that has left the queue. */
const nextOpen = (open: readonly InboxDecision[], { afterShownKey }: InboxModel) =>
  open.find((d) => d.key === afterShownKey) ?? open[0] ?? null;

export const Inbox = Html.component({
  name: "lf-inbox",
  props: InboxProps,
  model: InboxModel,
  message: InboxMessage,
  reads: {
    livePages: {
      provider: LivePages,
      onChange: () => InboxMessage.SyncOpen(),
    },
    kept: {
      provider: InboxKept,
      select: (_model, props) => props,
    },
  },
}).make({
  init: () => ({
    view: null,
    selectedKey: null,
    shown: null,
    afterShownKey: null,
    expanded: false,
    search: null,
    focusSeq: 0,
  }),

  update: {
    SyncOpen: ($) => {
      const { open } = partitionOf($);
      const { shown, selectedKey } = $.model;
      const layout = layoutOf($.props, $.reads.kept);
      if (shown === null)
        return layout === "split" && open[0]
          ? $.evolve(showing(open, open[0]))
          : $.model;
      const live = open.find((d) => d.key === shown.key);
      return live ? $.evolve({ ...showing(open, live), selectedKey }) : $.model;
    },

    SetLayout: ($, { layout }) => {
      const { open } = partitionOf($);
      const { shown, selectedKey } = $.model;
      const currentLayout = layoutOf($.props, $.reads.kept);
      const currentView = viewOf($.model, currentLayout);
      const first = layout === "split" && shown === null ? open[0] : undefined;
      return $.evolve({
        view:
          layout === "split" || (shown && currentView === "focus") ? "focus" : "queue",
        ...(first && showing(open, first)),
        selectedKey: selectedKey ?? (first ?? shown)?.key ?? null,
      }).run(InboxKept.set($.props, { ...$.reads.kept, layout }));
    },

    // The box behind the bar's ⋯ works as an `lf-shot`'s Image options does: it opens on
    // the layout that stands, the arrows pick, and a press or Return closes it and leaves
    // the user on the ⋯.
    OptionsOpened: ($) =>
      $.run(
        HtmlCommand.focus(
          LayoutRef.at(layoutOf($.props, $.reads.kept)),
          () => Component.noop,
        ),
      ),
    OptionsReturned: ($) => $.run(Press.make({ ref: OptionsRef })),

    OpenDecision: ($, { decision }) =>
      $.evolve(opening($.model, partitionOf($).open, decision)),

    Reached: ($, { decision }) => $.evolve({ selectedKey: decision.key }),

    Step: ($, { delta }) => {
      const { open, walk } = partitionOf($);
      const layout = layoutOf($.props, $.reads.kept);
      const at = walk.findIndex((d) => d.key === $.model.selectedKey);
      const to =
        at < 0
          ? delta > 0
            ? 0
            : walk.length - 1
          : clamp(at + delta, 0, walk.length - 1);
      const next = walk[to];
      if (!next || next.key === $.model.selectedKey) return $.model;
      return $.evolve({
        ...(layout === "split" ? showing(open, next) : {}),
        selectedKey: next.key,
        expanded: false,
      }).run(FocusQueue.make({}));
    },

    OpenSelected: ($) => {
      const { open, walk } = partitionOf($);
      const target = walk.find((d) => d.key === $.model.selectedKey) ?? walk[0];
      return target ? $.evolve(opening($.model, open, target)) : $.model;
    },

    OpenNext: ($) => {
      const { open } = partitionOf($);
      const next = nextOpen(open, $.model);
      return next
        ? $.evolve(opening($.model, open, next))
        : $.evolve({ ...showing(open, null), view: "queue", expanded: false }).run(
            FocusQueue.make({}),
          );
    },

    BackToQueue: ($) =>
      $.evolve({ view: "queue", expanded: false }).run(FocusQueue.make({})),

    ToggleExpanded: ($) => $.evolve({ expanded: !$.model.expanded }),

    SetSearch: ($, { value }) => $.evolve({ search: value }),

    ToggledFind: ($) =>
      $.model.search === null
        ? $.evolve({ search: "" }).run(
            HtmlCommand.focus(SearchRef, () => Component.noop),
          )
        : $.evolve({ search: null }),

    // Escape clears the words, and then shuts the empty field.
    DismissSearch: ($) =>
      $.model.search
        ? $.evolve({ search: "" })
        : $.evolve({ search: null }).run(FocusQueue.make({})),

    ToggleParkedBand: ($) =>
      $.run(
        InboxKept.set($.props, {
          ...$.reads.kept,
          parkedOpen: !$.reads.kept.parkedOpen,
        }),
      ),

    ParkDecision: ($, { decision }) => {
      const { open, parked } = partitionOf($);
      const layout = layoutOf($.props, $.reads.kept);
      const nowParked = !isParked(decision, parked);
      const nextKey = nowParked ? nextKeyAfter(open, decision.key) : decision.key;
      const nextItem =
        open.find((d) => d.key === nextKey) ?? (nowParked ? null : decision);
      const view =
        nowParked && !nextItem && layout === "queue"
          ? "queue"
          : viewOf($.model, layout);
      return $.evolve({
        ...showing(open, nextItem),
        view,
        expanded: false,
      }).run(
        ...(nextItem ? [] : [FocusQueue.make({})]),
        RecordAction.make({
          verb: "park",
          detail: {
            decision: decision.key,
            as: nowParked ? parkSignature(decision) : null,
          },
          summary: nowParked
            ? `Parked ${decision.title}`
            : `Unparked ${decision.title}`,
        }),
      );
    },

    FrameReturn: ($) => {
      const { open } = partitionOf($);
      const layout = layoutOf($.props, $.reads.kept);
      const shown = open.find((d) => d.key === $.model.shown?.key);
      return $.evolve({
        selectedKey: (shown ?? nextOpen(open, $.model))?.key ?? null,
        view: layout === "queue" ? "queue" : viewOf($.model, layout),
        expanded: false,
      }).run(FocusQueue.make({}));
    },
  },

  view: (h, model) => {
    const props = h.props;
    const readonly = Boolean(props.readonly);
    const livePages = h.reads.livePages;
    const kept = h.reads.kept;
    const layout = layoutOf(props, kept);
    const currentView = viewOf(model, layout);
    const loading = !readonly && livePages === null;
    const { all, parked, open, parkedItems, walk } = partitionOf({
      model,
      props,
      reads: h.reads,
    });

    const live = all.find((d) => d.key === model.shown?.key);
    const active = live ?? model.shown;
    const activeOffQueue = active !== null && !live;

    // Highlight the active/selected row only when it is actually in the list; once an
    // answered decision leaves the queue while its pane stays open, highlight nothing
    // until the user moves so the list doesn't mislabel a different row as open.
    const listed = [...open, ...parkedItems];
    const highlighted =
      listed.find((d) => d.key === model.selectedKey) ??
      (activeOffQueue ? undefined : listed[0]);
    const stop = walk.find((d) => d.key === highlighted?.key) ?? walk[0];

    const iconNodes = (props.children ?? []).filter(
      (node) => typeof node !== "string" && node.tag === "lf-icon",
    );
    const hasSeat = iconNodes.length > 0;
    const openCount = open.length;
    const waiting = all.filter((d) => !isParked(d, parked)).length;

    const finding = model.search !== null;
    const backs = layout === "queue" && currentView === "focus";
    const optionsId = h.id("options");
    const inboxKeys: RenderedKeys<InboxMessage> = {
      title: "In Decision Inbox",
      rows: [
        {
          id: "inbox.next",
          title: "Next question",
          keys: ["j", "ArrowDown"],
          repeat: true,
          when: walk.length > 0,
          message: InboxMessage.Step({ delta: 1 }),
        },
        {
          id: "inbox.prev",
          title: "Previous question",
          keys: ["k", "ArrowUp"],
          repeat: true,
          when: walk.length > 0,
          message: InboxMessage.Step({ delta: -1 }),
        },
        {
          id: "inbox.open",
          title: "Open question",
          keys: ["Enter"],
          when: walk.length > 0,
          message: InboxMessage.OpenSelected(),
        },
        {
          id: "inbox.back",
          title: backs
            ? "Back to queue"
            : model.search
              ? "Clear search"
              : "Close search",
          keys: ["Escape"],
          when: backs || finding,
          message: backs ? InboxMessage.BackToQueue() : InboxMessage.DismissSearch(),
        },
      ],
    };

    const drawDecisionRow = (decision: InboxDecision, muted: boolean) => {
      const selected = decision.key === highlighted?.key;
      return h.button
        .key(decision.key)
        .attrs(buttonAttributes("row", "lf-inbox-row"))
        .attr("data-lf-echo", "")
        .attr("data-lf-pill", "")
        .attr("aria-current", selected ? "true" : undefined)
        .attr("tabindex", decision === stop ? "0" : "-1")
        .attr("data-lf-muted", muted ? "1" : undefined)
        .on("focus", InboxMessage.Reached({ decision }))
        .on("click", InboxMessage.OpenDecision({ decision }))
        .children(
          h.div.class("lf-inbox-row-top").children(
            h.span
              .class("lf-inbox-dot")
              .attr("data-lf-inbox-state", muted ? "parked" : "ready")
              .attr("aria-hidden", "true"),
            h.span.class("lf-inbox-row-title").children(decision.title),
          ),
          h.div
            .class("lf-inbox-row-meta")
            .children(
              h.span.children(provenanceLabel(decision)),
              decision.kind !== "widget"
                ? h.span
                    .class("lf-tag")
                    .children(decision.kind === "message" ? "Reply" : "Send it again")
                : null,
            ),
        );
    };

    const prefetch = readonly
      ? []
      : prefetchCandidates(open, active?.key ?? null).map((item) => ({
          pageKey: item.pageKey,
          title: item.pageTitle,
          url: buildFocusUrl(item, location),
          target: focusTargetFor(item),
        }));

    const activeFocusUrl = active ? buildFocusUrl(active, location) : null;
    const openPageUrl = active ? buildOpenPageUrl(active, location) : null;

    return withKeys(h, inboxKeys, (keys) =>
      renderHost(h, (root) =>
        root.children(
          keys
            .scope(h.div)
            .class("lf-inbox-shell")
            .attr("data-lf-gen", "1")
            .attr("data-lf-inbox-layout", layout)
            .attr("data-lf-inbox-view", active ? currentView : "queue")
            .attr("data-lf-has-icon-slot", hasSeat ? "1" : undefined)
            .attr("tabindex", "-1")
            .attr("autofocus", readonly ? undefined : "")
            .ref(Shell)
            .children(
              hasSeat
                ? h.div
                    .class("lf-inbox-icon-slot")
                    .attr("data-lf-authored", "")
                    .children(renderSource(h, iconNodes))
                : null,
              h.header.class("lf-inbox-bar").children(
                h.div
                  .class("lf-inbox-brand")
                  .children(
                    symbolSvg(h, "inbox", "lf-action-symbol"),
                    h.span.class("lf-inbox-title").children("Decision Inbox"),
                    waiting > 0
                      ? h.span.class("lf-badge-count").children(String(waiting))
                      : null,
                  ),
                h.div.class("lf-inbox-controls").children(
                  finding
                    ? searchFieldView(h, SEARCH_MARKS, {
                        value: model.search ?? "",
                        input: (field) =>
                          field
                            .ref(SearchRef)
                            .class("lf-inbox-search")
                            .value(model.search ?? "")
                            .on("input", ({ value }) =>
                              InboxMessage.SetSearch({ value }),
                            ),
                        onClear: InboxMessage.SetSearch({ value: "" }),
                      }).key("search")
                    : null,
                  actionPress(
                    h,
                    "symbol",
                    "lf-inbox-find",
                    "Find a question",
                    { action: "find", key: "find" },
                    (press) =>
                      press
                        .attr("aria-pressed", finding ? "true" : "false")
                        .attr("disabled", readonly ? "" : undefined)
                        .on("click", InboxMessage.ToggledFind()),
                  ),
                  actionPress(
                    h,
                    "symbol",
                    "lf-inbox-more",
                    "Inbox options",
                    { action: "more", key: "options" },
                    (press) =>
                      press
                        .ref(OptionsRef)
                        .attr("popovertarget", optionsId)
                        .attr("disabled", readonly ? "" : undefined),
                  ),
                  h.div
                    .key("options-box")
                    .attrs(offerAttributes("div", "lf-inbox-options lf-popover"))
                    .attrs({
                      id: optionsId,
                      popover: "auto",
                      role: "group",
                      "aria-label": "Inbox options",
                    })
                    .on("toggle", ({ open: opened }) =>
                      opened ? InboxMessage.OptionsOpened() : undefined,
                    )
                    .children(
                      h.span.attr("aria-hidden", "true").children("Layout"),
                      radioGroup(h, {
                        key: "inbox-layout",
                        label: "Layout",
                        items: [
                          { id: "queue" as const, label: "Queue" },
                          { id: "split" as const, label: "Split" },
                        ],
                        value: (item) => item.id,
                        checked: (item) => layout === item.id,
                        onPick: (item) => InboxMessage.SetLayout({ layout: item.id }),
                        render: (btn, item) =>
                          btn
                            .ref(LayoutRef.at(item.id))
                            .attrs({
                              popovertarget: optionsId,
                              popovertargetaction: "hide",
                            })
                            // The kit cancels a radio's Enter, which would press it as
                            // Space does.
                            .on("keydown", ({ key, repeat }) =>
                              key === "Enter" && !repeat
                                ? InboxMessage.OptionsReturned()
                                : undefined,
                            )
                            .children(item.label),
                      }),
                    ),
                ),
              ),

              h.div.class("lf-inbox-body").children(
                h.section
                  .class("lf-inbox-queue-pane")
                  .attr("aria-label", "Queue")
                  .children(
                    h.div.class("lf-inbox-queue-inner").children(
                      loading || (openCount === 0 && parkedItems.length === 0)
                        ? h.p
                            .class("lf-rows-empty")
                            .children(
                              loading
                                ? "Loading…"
                                : model.search
                                  ? "Nothing matches."
                                  : "No questions.",
                            )
                        : null,

                      openCount > 0
                        ? h.div
                            .class("lf-inbox-rows")
                            .children(open.map((d) => drawDecisionRow(d, false)))
                        : null,

                      parkedItems.length > 0
                        ? h.div.class("lf-inbox-group").children(
                            h.button
                              .attrs(buttonAttributes("fold", "lf-inbox-group-toggle"))
                              .attr("data-lf-band", "")
                              .attr("aria-expanded", kept.parkedOpen ? "true" : "false")
                              .on("click", InboxMessage.ToggleParkedBand())
                              .children(
                                h.span.children("Parked"),
                                h.span
                                  .class("lf-inbox-group-count")
                                  .children(String(parkedItems.length)),
                              ),
                            kept.parkedOpen
                              ? h.div
                                  .class("lf-inbox-rows")
                                  .children(
                                    parkedItems.map((d) => drawDecisionRow(d, true)),
                                  )
                              : null,
                          )
                        : null,
                    ),
                  ),

                h.section
                  .class("lf-inbox-focus-pane")
                  .attr("aria-label", "Question")
                  .children(
                    active
                      ? [
                          h.div.class("lf-inbox-provenance").children(
                            h.button
                              .attrs(buttonAttributes("word", "lf-inbox-back-btn"))
                              .on("click", InboxMessage.BackToQueue())
                              .children(
                                symbolSvg(h, "previous", "lf-action-symbol"),
                                "Queue",
                              ),
                            h.div
                              .class("lf-inbox-prov-meta")
                              .children(
                                h.span
                                  .class("lf-inbox-prov-title")
                                  .children(provenanceLabel(active)),
                                activeOffQueue
                                  ? h.span.class("lf-tag").children("Left queue")
                                  : null,
                              ),
                            h.div.class("lf-inbox-prov-actions").children(
                              activeOffQueue && openCount > 0
                                ? h.button
                                    .attrs(
                                      buttonAttributes("commit", "lf-inbox-next-btn"),
                                    )
                                    .on("click", InboxMessage.OpenNext())
                                    .children(
                                      "Next",
                                      symbolSvg(h, "next", "lf-action-symbol"),
                                    )
                                : null,
                              h.button
                                .attrs(buttonAttributes("word"))
                                .on("click", InboxMessage.ToggleExpanded())
                                .children(
                                  model.expanded ? "Show question" : "Show full page",
                                ),
                              openPageUrl
                                ? h.a
                                    .attrs(offerAttributes("a", buttonFace("word")))
                                    .attr("href", openPageUrl)
                                    .attr("target", "_blank")
                                    .attr("rel", "noopener noreferrer")
                                    .children("Open page")
                                : null,
                              !activeOffQueue
                                ? h.button
                                    .attrs(buttonAttributes("word"))
                                    .on(
                                      "click",
                                      InboxMessage.ParkDecision({
                                        decision: active,
                                      }),
                                    )
                                    .children(
                                      isParked(active, parked) ? "Unpark" : "Park",
                                    )
                                : null,
                            ),
                          ),

                          h.div.class("lf-inbox-stage-wrap").children(
                            readonly
                              ? null
                              : h.div.class("lf-inbox-stage").onMount(
                                  StageMount({
                                    pageKey: active.pageKey,
                                    title: active.pageTitle,
                                    url: activeFocusUrl,
                                    target: focusTargetFor(active),
                                    expanded: model.expanded,
                                    focusSeq: model.focusSeq,
                                    prefetch,
                                  }),
                                ),
                          ),
                        ]
                      : null,
                  ),
              ),
            ),
        ),
      ),
    );
  },
});

export default Inbox satisfies WidgetComponent;
