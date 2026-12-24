/* `<lf-inbox>`: cross-page Decision Inbox widget.
 *
 * Lists every open decision (`questions`) across this machine's live Leaf pages
 * directly from `readLivePages` (zero extra server endpoint or polling), and opens each
 * decision inside a warm `?focus=` frame of its own page. Focus lands straight on the
 * asking question so every native Leaf control, digit shortcut (`1`–`9`), anchored
 * comment draft, and `⌘Z` undo works unchanged.
 *
 * The active pane never swaps away while the user is reading or writing in it: if its
 * question leaves the open list (answered or withdrawn), the pane stays open with a
 * quiet `Left queue` badge and a `Next` control, and `Escape` returns focus cleanly to the
 * queue list so `j`/`k`/`Enter` stay alive. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  defineWidget,
  type DrawnKeys,
  drawRoot,
  drawSource,
  Kept,
  RecordAction,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";
import {
  pressAttributes,
  radioGroup,
  searchFieldMarks,
  searchFieldView,
} from "/runtime/lib/controls.js";
import { iconSvg } from "/runtime/lib/icon-paths.js";
import { asSearchField, focusDestination, readLivePages } from "/runtime/widget-api.js";
import {
  buildFocusUrl,
  buildOpenPageUrl,
  flattenLiveDecisions,
  focusTargetFor,
  isSnoozed,
  nextKeyAfter,
  partitionDecisions,
  prefetchCandidates,
  provenanceLabel,
  toggleSnoozed,
  InboxDecision,
  type InboxLayout,
  type SnoozedMap,
} from "./inbox-model.js";
import { makeInboxStageMount } from "./inbox-stage.js";

const KEPT_KEYS = ["layout", "snoozedOpen"] as const;

const LivePagesAtom = UiAtom.share(
  Atom.make((get) => readLivePages(get)),
  { name: "Inbox.livePages" },
);

const LayoutSchema = Schema.Literals(["queue", "split"]);
const ViewModeSchema = Schema.Literals(["queue", "focus"]);

const InboxModel = Schema.Struct({
  layout: LayoutSchema,
  view: ViewModeSchema,
  selectedKey: Schema.NullOr(Schema.String),
  shown: Schema.NullOr(InboxDecision),
  afterShownKey: Schema.NullOr(Schema.String),
  expanded: Schema.Boolean,
  search: Schema.String,
  snoozedOpen: Schema.Boolean,
  focusSeq: Schema.Number,
  shellFocusSeq: Schema.Number,
});
type InboxModel = typeof InboxModel.Type;

const InboxProps = Schema.Struct({
  ...widgetProps,
});
type InboxProps = typeof InboxProps.Type;

const InboxMessage = UiSchema.TaggedEnum({
  SyncOpen: {},
  SetLayout: { layout: LayoutSchema },
  OpenDecision: { decision: InboxDecision },
  Step: { delta: Schema.Number },
  OpenSelected: {},
  OpenNext: {},
  BackToQueue: {},
  ToggleExpanded: {},
  SetSearch: { value: Schema.String },
  ClearSearch: {},
  ToggleSnoozedBand: {},
  SnoozeDecision: { decision: InboxDecision },
  FrameReturn: {},
});
type InboxMessage = typeof InboxMessage.Type;

function readSnoozed(props: InboxProps): SnoozedMap {
  const reading = props.state?.snooze;
  return reading && "action" in reading && reading.action
    ? ((reading.detail.snoozed as SnoozedMap | undefined) ?? {})
    : {};
}

function keepSetting(
  props: InboxProps,
  name: (typeof KEPT_KEYS)[number],
  value: unknown,
) {
  return Kept.set({ id: props.id ?? "", name, scope: props.scope }, value);
}

const SearchFieldMount = Mount.make(
  "Inbox.SearchField",
  {},
  (field: HTMLInputElement) =>
    Effect.sync(() => {
      asSearchField(field);
      return Component.noop;
    }),
);

/** Returns focus to the selected queue row (or inbox shell) after `Escape` leaves the
 *  framed page so `j`/`k`/`Enter` stay alive immediately. */
const ShellFocusMount = Mount.make(
  "Inbox.ShellFocus",
  { args: { seq: Schema.Number } },
  (shell: HTMLElement, initial: { readonly seq: number }, changes) =>
    Effect.gen(function* () {
      let lastSeq = initial.seq;
      const restore = (seq: number) => {
        if (seq === lastSeq) return;
        lastSeq = seq;
        const target =
          shell.querySelector<HTMLElement>('.lf-inbox-row[aria-current="true"]') ??
          shell.querySelector<HTMLElement>(".lf-inbox-row") ??
          shell;
        focusDestination(target, "move");
      };
      yield* Effect.forkScoped(
        Stream.runForEach(changes, (next) => Effect.sync(() => restore(next.seq))),
      );
      return Component.noop;
    }),
);

const StageMount = makeInboxStageMount<InboxMessage>(() => InboxMessage.FrameReturn());

const SEARCH_MARKS = searchFieldMarks("lf-inbox-search-wrap", {
  name: "inbox-filter",
  label: "Filter decisions",
  placeholder: "Filter decisions…",
});

/** The listed decisions, in the open and snoozed lists the filter leaves, and `walk`, the
 *  rows drawn, in order. */
function partitionOf({
  model,
  props,
  reads,
}: {
  readonly model: InboxModel;
  readonly props: InboxProps;
  readonly reads: { readonly livePages: ReturnType<typeof readLivePages> };
}) {
  const all = reads.livePages ? flattenLiveDecisions(reads.livePages) : [];
  const snoozed = readSnoozed(props);
  const { open, snoozedItems } = partitionDecisions(all, snoozed, model.search);
  const walk = model.snoozedOpen ? [...open, ...snoozedItems] : open;
  return { all, snoozed, open, snoozedItems, walk };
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

function resolveNextOpen(
  open: readonly InboxDecision[],
  { shown, selectedKey, afterShownKey }: InboxModel,
): InboxDecision | null {
  const shownKey = shown?.key ?? selectedKey;
  const listed = (key: string | null) => open.find((d) => d.key === key) ?? null;
  return listed(shownKey)
    ? listed(nextKeyAfter(open, shownKey))
    : (listed(afterShownKey) ?? open[0] ?? null);
}

const Inbox = Html.component({
  name: "lf-inbox",
  props: InboxProps,
  model: InboxModel,
  message: InboxMessage,
  reads: {
    livePages: {
      provider: LivePagesAtom,
      onChange: () => InboxMessage.SyncOpen(),
    },
  },
}).make({
  init: ($) => {
    const { props } = $;
    const kept = props.kept ?? {};
    const attrLayout = props.attrs?.layout === "split" ? "split" : "queue";
    const layout: InboxLayout =
      kept.layout === "split" || kept.layout === "queue" ? kept.layout : attrLayout;
    return $.set({
      layout,
      view: layout === "split" ? "focus" : "queue",
      selectedKey: null,
      shown: null,
      afterShownKey: null,
      expanded: false,
      search: "",
      snoozedOpen: typeof kept.snoozedOpen === "boolean" ? kept.snoozedOpen : false,
      focusSeq: 0,
      shellFocusSeq: 0,
    });
  },

  update: {
    SyncOpen: ($) => {
      const { open } = partitionOf($);
      const { shown, selectedKey, layout } = $.model;
      if (shown === null)
        return layout === "split" && open[0]
          ? $.evolve(showing(open, open[0]))
          : $.model;
      const live = open.find((d) => d.key === shown.key);
      return live ? $.evolve({ ...showing(open, live), selectedKey }) : $.model;
    },

    SetLayout: ($, { layout }) => {
      const { open } = partitionOf($);
      const shown =
        layout === "split" && $.model.shown === null
          ? (open[0] ?? null)
          : $.model.shown;
      const view =
        layout === "split"
          ? "focus"
          : shown && $.model.view === "focus"
            ? "focus"
            : "queue";
      return $.evolve({
        layout,
        view,
        shown: () => shown,
        selectedKey: $.model.selectedKey ?? shown?.key ?? null,
        afterShownKey:
          $.model.afterShownKey ?? (shown ? nextKeyAfter(open, shown.key) : null),
      }).run(keepSetting($.props, "layout", layout));
    },

    OpenDecision: ($, { decision }) =>
      $.evolve(opening($.model, partitionOf($).open, decision)),

    Step: ($, { delta }) => {
      const { open, walk } = partitionOf($);
      const at = walk.findIndex((d) => d.key === $.model.selectedKey);
      const to =
        at < 0
          ? delta > 0
            ? 0
            : walk.length - 1
          : Math.max(0, Math.min(walk.length - 1, at + delta));
      const next = walk[to];
      if (!next || next.key === $.model.selectedKey) return $.model;
      return $.evolve({
        ...($.model.layout === "split" ? showing(open, next) : {}),
        selectedKey: next.key,
        expanded: false,
        shellFocusSeq: $.model.shellFocusSeq + 1,
      });
    },

    OpenSelected: ($) => {
      const { open, walk } = partitionOf($);
      const target = walk.find((d) => d.key === $.model.selectedKey) ?? walk[0];
      return target ? $.evolve(opening($.model, open, target)) : $.model;
    },

    OpenNext: ($) => {
      const { open } = partitionOf($);
      const next = resolveNextOpen(open, $.model);
      return $.evolve(
        next
          ? opening($.model, open, next)
          : {
              ...showing(open, null),
              view: "queue",
              expanded: false,
              shellFocusSeq: $.model.shellFocusSeq + 1,
            },
      );
    },

    BackToQueue: ($) =>
      $.evolve({
        view: "queue",
        expanded: false,
        shellFocusSeq: $.model.shellFocusSeq + 1,
      }),

    ToggleExpanded: ($) => $.evolve({ expanded: !$.model.expanded }),

    SetSearch: ($, { value }) => $.evolve({ search: value }),

    ClearSearch: ($) => $.evolve({ search: "" }),

    ToggleSnoozedBand: ($) => {
      const snoozedOpen = !$.model.snoozedOpen;
      return $.evolve({ snoozedOpen }).run(
        keepSetting($.props, "snoozedOpen", snoozedOpen),
      );
    },

    SnoozeDecision: ($, { decision }) => {
      const { open, snoozed } = partitionOf($);
      const { next, nowSnoozed } = toggleSnoozed(snoozed, decision);
      const nextKey = nowSnoozed ? nextKeyAfter(open, decision.key) : decision.key;
      const nextItem =
        open.find((d) => d.key === nextKey) ?? (nowSnoozed ? null : decision);
      const view =
        nowSnoozed && !nextItem && $.model.layout === "queue" ? "queue" : $.model.view;
      return $.evolve({
        ...showing(open, nextItem),
        view,
        expanded: false,
        shellFocusSeq:
          nowSnoozed && !nextItem ? $.model.shellFocusSeq + 1 : $.model.shellFocusSeq,
      }).run(
        RecordAction.make({
          verb: "snooze",
          detail: { snoozed: next },
          says: nowSnoozed
            ? `Snoozed ${decision.title}`
            : `Unsnoozed ${decision.title}`,
        }).pipe(Command.asNoop),
      );
    },

    FrameReturn: ($) => {
      const { open } = partitionOf($);
      const shown = open.find((d) => d.key === $.model.shown?.key);
      return $.evolve({
        selectedKey: (shown ?? resolveNextOpen(open, $.model))?.key ?? null,
        view: $.model.layout === "queue" ? "queue" : $.model.view,
        expanded: false,
        shellFocusSeq: $.model.shellFocusSeq + 1,
      });
    },
  },

  view: (h, model) => {
    const props = h.props;
    const exhibit = Boolean(props.exhibit);
    const livePages = h.reads.livePages;
    const loading = !exhibit && livePages === null;
    const { all, snoozed, open, snoozedItems, walk } = partitionOf({
      model,
      props,
      reads: h.reads,
    });

    const liveMatchForShown = model.shown
      ? (all.find((d) => d.key === model.shown!.key) ?? null)
      : null;
    const active: InboxDecision | null = liveMatchForShown ?? model.shown;
    const activeOffQueue = active !== null && !all.some((d) => d.key === active.key);
    const hasNextOpen =
      open.some((d) => d.key !== active?.key) || (activeOffQueue && open.length > 0);

    // Highlight the active/selected row only when it is actually in the list; once an
    // answered decision leaves the queue while its pane stays open, highlight nothing
    // until the user moves so the list doesn't mislabel a different row as open.
    const selectedStillListed =
      model.selectedKey !== null &&
      (open.some((d) => d.key === model.selectedKey) ||
        snoozedItems.some((d) => d.key === model.selectedKey));
    const effectiveSelectedKey = selectedStillListed
      ? model.selectedKey
      : activeOffQueue
        ? null
        : (open[0]?.key ?? snoozedItems[0]?.key ?? null);

    const iconNodes = (props.children ?? []).filter(
      (node) => typeof node !== "string" && node.tag === "lf-leaf-icon",
    );
    const hasSeat = iconNodes.length > 0;
    const openCount = open.length;

    const inboxKeys: DrawnKeys<InboxMessage> = {
      title: "In Decision Inbox",
      rows: [
        {
          id: "inbox.next",
          title: "Next decision",
          keys: ["j", "ArrowDown"],
          repeat: true,
          when: walk.length > 0,
          message: InboxMessage.Step({ delta: 1 }),
        },
        {
          id: "inbox.prev",
          title: "Previous decision",
          keys: ["k", "ArrowUp"],
          repeat: true,
          when: walk.length > 0,
          message: InboxMessage.Step({ delta: -1 }),
        },
        {
          id: "inbox.open",
          title: "Open focused decision",
          keys: ["Enter"],
          when: walk.length > 0,
          message: InboxMessage.OpenSelected(),
        },
        {
          id: "inbox.back",
          title: "Back to queue",
          keys: ["Escape"],
          when:
            (model.layout === "queue" && model.view === "focus") ||
            model.search.length > 0,
          message:
            model.layout === "queue" && model.view === "focus"
              ? InboxMessage.BackToQueue()
              : InboxMessage.ClearSearch(),
        },
      ],
    };

    const drawDecisionRow = (decision: InboxDecision, muted: boolean) => {
      const selected = decision.key === effectiveSelectedKey;
      return h.button
        .key(decision.key)
        .attrs(pressAttributes("row", "lf-inbox-row"))
        .attr("data-lf-pill", "")
        .attr("aria-current", selected ? "true" : undefined)
        .attr("data-lf-muted", muted ? "1" : undefined)
        .on("click", InboxMessage.OpenDecision({ decision }))
        .children(
          h.div.class("lf-inbox-row-top").children(
            h.span
              .class("lf-inbox-dot")
              .attr("data-lf-state", muted ? "snoozed" : "ready")
              .attr("aria-hidden", "true"),
            h.span.class("lf-inbox-row-title").children(decision.title),
          ),
          h.div
            .class("lf-inbox-row-meta")
            .children(
              h.span.children(provenanceLabel(decision)),
              decision.kind !== "widget"
                ? h.span
                    .class("lf-inbox-chip")
                    .children(decision.kind === "message" ? "Thread" : "Reply")
                : null,
            ),
        );
    };

    const prefetch = exhibit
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
      drawRoot(h, (root) =>
        root.children(
          keys
            .scope(h.div)
            .class("lf-inbox-shell")
            .attr("data-lf-gen", "1")
            .attr("data-lf-layout", model.layout)
            .attr("data-lf-view", model.view)
            .attr("data-lf-seated", hasSeat ? "1" : undefined)
            .attr("tabindex", "-1")
            .attr("autofocus", exhibit ? undefined : "")
            .onMount(ShellFocusMount({ seq: model.shellFocusSeq }))
            .children(
              hasSeat
                ? h.div
                    .class("lf-inbox-seat")
                    .attr("data-lf-authored", "")
                    .children(drawSource(h, iconNodes))
                : null,
              h.header.class("lf-inbox-bar").children(
                h.div.class("lf-inbox-brand").children(
                  iconSvg(h, "inbox", "lf-action-icon"),
                  h.span.class("lf-inbox-title").children("Decision Inbox"),
                  h.span
                    .class("lf-inbox-badge")
                    .attr("data-lf-zero", openCount === 0 ? "1" : undefined)
                    .children(String(openCount)),
                ),
                h.div.class("lf-inbox-controls").children(
                  radioGroup(h, {
                    key: "inbox-layout",
                    className: "lf-inbox-layout-toggle",
                    label: "Inbox layout",
                    items: [
                      { id: "queue" as const, label: "Queue" },
                      { id: "split" as const, label: "Split" },
                    ],
                    value: (item) => item.id,
                    checked: (item) => model.layout === item.id,
                    disabled: exhibit,
                    onPick: (item) => InboxMessage.SetLayout({ layout: item.id }),
                    render: (btn, item) => btn.children(item.label),
                  }),
                ),
              ),

              h.div.class("lf-inbox-body").children(
                h.section
                  .class("lf-inbox-queue-pane")
                  .attr("aria-label", "Decision queue")
                  .children(
                    h.div.class("lf-inbox-queue-inner").children(
                      searchFieldView(h, SEARCH_MARKS, {
                        value: model.search,
                        input: (field) =>
                          field
                            .class("lf-inbox-search")
                            .value(model.search)
                            .on("input", ({ value }) =>
                              InboxMessage.SetSearch({ value }),
                            )
                            .onMount(SearchFieldMount()),
                        onClear: InboxMessage.ClearSearch(),
                      }),

                      loading
                        ? h.div
                            .class("lf-inbox-empty")
                            .children(
                              h.p
                                .class("lf-inbox-empty-sub")
                                .children("Loading open decisions…"),
                            )
                        : openCount === 0 && snoozedItems.length === 0
                          ? h.div
                              .class("lf-inbox-empty")
                              .children(
                                h.p
                                  .class("lf-inbox-empty-title")
                                  .children(
                                    model.search
                                      ? "No matching decisions"
                                      : "Inbox zero",
                                  ),
                                h.p
                                  .class("lf-inbox-empty-sub")
                                  .children(
                                    model.search
                                      ? "Try another filter or clear the search box."
                                      : "Nothing waits on you across live Leaf pages.",
                                  ),
                                model.search
                                  ? h.button
                                      .attrs(pressAttributes("word"))
                                      .on("click", InboxMessage.ClearSearch())
                                      .children("Clear filter")
                                  : null,
                              )
                          : null,

                      openCount > 0
                        ? h.div
                            .class("lf-inbox-rows")
                            .children(open.map((d) => drawDecisionRow(d, false)))
                        : null,

                      snoozedItems.length > 0
                        ? h.div.class("lf-inbox-group").children(
                            h.button
                              .attrs(pressAttributes("inline", "lf-inbox-group-toggle"))
                              .attr(
                                "aria-expanded",
                                model.snoozedOpen ? "true" : "false",
                              )
                              .on("click", InboxMessage.ToggleSnoozedBand())
                              .children(
                                h.span
                                  .class("lf-inbox-group-caret")
                                  .children(model.snoozedOpen ? "▾" : "▸"),
                                h.span
                                  .class("lf-inbox-group-label")
                                  .children("Snoozed"),
                                h.span
                                  .class("lf-inbox-group-count")
                                  .children(String(snoozedItems.length)),
                              ),
                            model.snoozedOpen
                              ? h.div
                                  .class("lf-inbox-rows")
                                  .children(
                                    snoozedItems.map((d) => drawDecisionRow(d, true)),
                                  )
                              : null,
                          )
                        : null,
                    ),
                  ),

                h.section
                  .class("lf-inbox-focus-pane")
                  .attr("aria-label", "Focused decision")
                  .children(
                    active
                      ? [
                          h.div.class("lf-inbox-provenance").children(
                            h.button
                              .attrs(pressAttributes("word", "lf-inbox-back-btn"))
                              .on("click", InboxMessage.BackToQueue())
                              .children("← Queue"),
                            h.div
                              .class("lf-inbox-prov-meta")
                              .children(
                                h.span
                                  .class("lf-inbox-prov-title")
                                  .children(provenanceLabel(active)),
                                activeOffQueue
                                  ? h.span.class("lf-inbox-chip").children("Left queue")
                                  : null,
                              ),
                            h.div.class("lf-inbox-prov-actions").children(
                              activeOffQueue && hasNextOpen
                                ? h.button
                                    .attrs(pressAttributes("commit"))
                                    .on("click", InboxMessage.OpenNext())
                                    .children("Next →")
                                : null,
                              h.button
                                .attrs(pressAttributes("word"))
                                .on("click", InboxMessage.ToggleExpanded())
                                .children(
                                  model.expanded
                                    ? "Show focused slice"
                                    : "Show full page",
                                ),
                              openPageUrl
                                ? h.a
                                    .class("lf-inbox-open-link")
                                    .attr("href", openPageUrl)
                                    .attr("target", "_blank")
                                    .attr("rel", "noopener noreferrer")
                                    .children("Open page")
                                : null,
                              !activeOffQueue
                                ? h.button
                                    .attrs(pressAttributes("word"))
                                    .on(
                                      "click",
                                      InboxMessage.SnoozeDecision({
                                        decision: active,
                                      }),
                                    )
                                    .children(
                                      isSnoozed(active, snoozed)
                                        ? "Unsnooze"
                                        : "Snooze",
                                    )
                                : null,
                            ),
                          ),

                          h.div.class("lf-inbox-stage-wrap").children(
                            exhibit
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
                      : h.div
                          .class("lf-inbox-empty")
                          .children(
                            h.p.class("lf-inbox-empty-title").children("All clear"),
                            h.p
                              .class("lf-inbox-empty-sub")
                              .children(
                                "Select a decision from the queue, or wait for an agent to ask for one.",
                              ),
                          ),
                  ),
              ),
            ),
        ),
      ),
    );
  },
});

export default defineWidget("lf-inbox", Inbox, { kept: [...KEPT_KEYS] });
