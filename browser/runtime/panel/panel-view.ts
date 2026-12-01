/* The floating panel's chrome view (panel/floating-panel.js): one Effect UI root
   mounted on `<leaf-floating-panel>` (readings/effect-root.ts, `mountChrome`) that draws
   the whole shell — card, opened head/stage/controls, row, peek and corner fold mark —
   and hosts every panel view (`ErrorsList`, `VersionsList`, `PagesList`, `MenuView`,
   `ThreadsList`, `QueueView`) and Threads' `NewsNotice` directly as Effect UI child
   components.

   It keeps no state of its own: `floating-panel.js` owns the panel's navigation trail,
   openings, holds, search query, expanded state and keyboard scopes, derives one props
   snapshot per paint, and handles every typed event this view emits. Native editors,
   page search's input and search controls are retained DOM nodes adopted via `Adopt`
   (`beforeCommit: true`) into seats that never empty their drawn children, so caret,
   typed words and undo history survive every redraw. */
import {
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { actionPress, pressAttributes } from "../lib/controls.js";
import { strictRef } from "../lib/effect-helpers.js";
import { voicedNodes } from "../base/voice.js";
import { NewsNotice } from "../records/thread/held-news.js";
import { viewHeadingNodes } from "../records/thread/messages.js";
import { Adopt, SameNode } from "../readings/effect-root.js";
import { actionSvg, iconSvg } from "../lib/icon-paths.js";
import { ErrorsList, ErrorsListEvents, ErrorsListProps } from "./errors-list.js";
import { MenuView, MenuViewEvents, MenuViewProps } from "./menu-view.js";
import { PagesList, PagesListProps } from "./pages-list.js";
import { VoiceWord } from "./panel-helpers.js";
import { QueueView, QueueViewEvents, QueueViewProps } from "./queue-view.js";
import { ThreadsList, ThreadsListEvents, ThreadsListProps } from "./threads-list.js";
import {
  VersionsList,
  VersionsListEvents,
  VersionsListProps,
} from "./versions-list.js";

const keepsFocus = { preventDefault: "always" } as const;

const OpenNewsSchema = strictRef<() => Element | null>(
  (value): value is () => Element | null => typeof value === "function",
);

const JoinedNoticeProps = Schema.Struct({
  text: Schema.String,
  label: Schema.String,
  open: OpenNewsSchema,
});
type JoinedNoticeProps = typeof JoinedNoticeProps.Type;

const HeldPart = Schema.Union([Schema.String, Schema.Struct({ key: Schema.String })]);
type HeldPart = typeof HeldPart.Type;

const ThreadHeadingWords = Schema.Struct({
  pending: Schema.Boolean,
  name: Schema.String,
  titled: Schema.Boolean,
});

const OnPageControl = Schema.Struct({
  inMessage: Schema.Boolean,
  disabled: Schema.Boolean,
});

const PanelHeadProps = Schema.Struct({
  threadId: Schema.NullOr(Schema.String),
  backLabel: Schema.NullOr(Schema.String),
  title: Schema.String,
  threadHeading: Schema.NullOr(ThreadHeadingWords),
  quiet: Schema.Boolean,
  threadKey: Schema.NullOr(Schema.String),
  onPage: Schema.NullOr(OnPageControl),
  showClose: Schema.Boolean,
  closeUnoffered: Schema.Boolean,
});
type PanelHeadProps = typeof PanelHeadProps.Type;

const TabId = Schema.Literals(["menu", "you", "agent", "threads"]);
type TabId = typeof TabId.Type;

const PanelTabProps = Schema.Struct({
  id: TabId,
  label: Schema.String,
  current: Schema.Boolean,
  count: Schema.NullOr(Schema.Number),
  command: Schema.NullOr(Schema.String),
});

const PanelAuxProps = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("find"),
    pressed: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("chooser"),
    label: Schema.String,
    current: Schema.String,
    currentName: Schema.String,
    options: Schema.Array(
      Schema.Struct({
        value: Schema.String,
        label: Schema.String,
      }),
    ),
  }),
]);

const PanelControlsProps = Schema.Struct({
  tabs: Schema.Array(PanelTabProps),
  aux: Schema.NullOr(PanelAuxProps),
  closeUnoffered: Schema.Boolean,
});
type PanelControlsProps = typeof PanelControlsProps.Type;

const PanelStageBody = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("errors"),
    props: ErrorsListProps,
  }),
  Schema.Struct({
    kind: Schema.Literal("versions"),
    props: VersionsListProps,
  }),
  Schema.Struct({
    kind: Schema.Literal("leaves"),
    props: PagesListProps,
  }),
  Schema.Struct({
    kind: Schema.Literal("menu"),
    props: MenuViewProps,
  }),
  Schema.Struct({
    kind: Schema.Literal("threads"),
    props: ThreadsListProps,
  }),
  Schema.Struct({
    kind: Schema.Literal("queue"),
    props: QueueViewProps,
  }),
  Schema.Struct({
    kind: Schema.Literal("thread"),
    threadKey: Schema.String,
  }),
]);

const PanelStageProps = Schema.Struct({
  openingKey: Schema.String,
  route: Schema.String,
  threadId: Schema.NullOr(Schema.String),
  rises: Schema.Boolean,
  room: Schema.NullOr(Schema.Number),
  body: PanelStageBody,
});
type PanelStageProps = typeof PanelStageProps.Type;

const PanelModeProps = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("search"),
    scope: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("held"),
    words: Schema.Array(HeldPart),
  }),
  Schema.Struct({
    kind: Schema.Literal("text"),
    text: Schema.String,
  }),
]);
type PanelModeProps = typeof PanelModeProps.Type;

const PanelExitProps = Schema.Struct({
  label: Schema.String,
  disabled: Schema.Boolean,
});
type PanelExitProps = typeof PanelExitProps.Type;

const PanelLeafProps = Schema.Struct({
  name: Schema.String,
  tone: Schema.String,
  expanded: Schema.NullOr(Schema.Boolean),
});

const PanelBadgesProps = Schema.Struct({
  unseen: Schema.Boolean,
  news: Schema.Number,
  newsOnUser: Schema.Boolean,
  kept: Schema.Number,
  onUser: Schema.Number,
});
type PanelBadgesProps = typeof PanelBadgesProps.Type;

const PanelPeekProps = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("held"),
    words: Schema.Array(HeldPart),
  }),
  Schema.Struct({
    kind: Schema.Literal("notice"),
    words: Schema.Array(VoiceWord),
  }),
]);
type PanelPeekProps = typeof PanelPeekProps.Type;

export interface PanelCallbacks {
  readonly declareView?: (view: HTMLElement) => void;
  readonly leafPreview?: () => unknown;
  readonly onPagePreview?: (inMessage: boolean) => unknown;
  readonly tabPreview?: (label: string, command: string | null) => unknown;
}

const CallbacksSchema = strictRef<PanelCallbacks>(
  (value): value is PanelCallbacks => typeof value === "object" && value !== null,
);

const DeclareViewSchema = strictRef<(view: HTMLElement) => void>(
  (value): value is (view: HTMLElement) => void => typeof value === "function",
);

const FloatingPanelProps = Schema.Struct({
  initial: Schema.Boolean,
  initialWords: Schema.Array(VoiceWord),
  pageFieldName: Schema.String,
  resolved: Schema.Boolean,
  head: Schema.NullOr(PanelHeadProps),
  joinedNotice: Schema.NullOr(JoinedNoticeProps),
  stage: Schema.NullOr(PanelStageProps),
  controls: Schema.NullOr(PanelControlsProps),
  expanded: Schema.Boolean,
  activeEditor: Schema.NullOr(SameNode),
  searchMode: Schema.String,
  searchPrompt: Schema.String,
  query: Schema.String,
  pageSearchInput: Schema.NullOr(SameNode),
  searchControls: Schema.Array(SameNode),
  mode: Schema.NullOr(PanelModeProps),
  modePreview: Schema.NullOr(Schema.String),
  exit: Schema.NullOr(PanelExitProps),
  leaf: PanelLeafProps,
  badges: PanelBadgesProps,
  peek: Schema.NullOr(PanelPeekProps),
  callbacks: Schema.NullOr(CallbacksSchema),
});
type FloatingPanelProps = typeof FloatingPanelProps.Type;

const FloatingPanelMessage = UiSchema.TaggedEnum({
  PressedBack: {},
  PressedClose: {},
  PressedShowOnPage: {},
  ToggledExpand: {},
  UpdatedQuery: { value: Schema.String },
  PressedExit: {},
  PressedLeaf: {},
  PressedMinimize: {},
  PressedTab: { tab: TabId },
  SelectedArrangement: { value: Schema.String },
  ToggledFind: {},
  ErrorsEvent: { event: ErrorsListEvents },
  VersionsEvent: { event: VersionsListEvents },
  MenuEvent: { event: MenuViewEvents },
  ThreadsEvent: { event: ThreadsListEvents },
  QueueEvent: { event: QueueViewEvents },
});
type FloatingPanelMessage = (typeof FloatingPanelMessage)["Type"];
type H = Html.H<FloatingPanelMessage>;

const FloatingPanelEvents = UiSchema.TaggedEnum({
  PressedBack: {},
  PressedClose: {},
  PressedShowOnPage: {},
  ToggledExpand: {},
  UpdatedQuery: { value: Schema.String },
  PressedExit: {},
  PressedLeaf: {},
  PressedMinimize: {},
  PressedTab: { tab: TabId },
  SelectedArrangement: { value: Schema.String },
  ToggledFind: {},
  ErrorsEvent: { event: ErrorsListEvents },
  VersionsEvent: { event: VersionsListEvents },
  MenuEvent: { event: MenuViewEvents },
  ThreadsEvent: { event: ThreadsListEvents },
  QueueEvent: { event: QueueViewEvents },
});
type FloatingPanelEvents = (typeof FloatingPanelEvents)["Type"];

// Applies the opening's held height through CSSOM (`style.height`) so synchronous
// thread holds (`holdThread`) and view commits never fight over the `style` attribute,
// and declares thread parts on the view before commit.
export const PresentView = Mount.make(
  "FloatingPanel.presentView",
  {
    args: {
      room: Schema.NullOr(Schema.Number),
      declareView: Schema.NullOr(DeclareViewSchema),
    },
    beforeCommit: true,
  },
  (
    view: HTMLElement,
    args: {
      room: number | null;
      declareView: ((view: HTMLElement) => void) | null;
    },
    changes: Stream.Stream<{
      room: number | null;
      declareView: ((view: HTMLElement) => void) | null;
    }>,
  ) => {
    args.declareView?.(view);
    return Stream.runForEach(changes, ({ room }) =>
      Effect.sync(() => {
        view.style.height = room !== null ? `${room}px` : "";
      }),
    ).pipe(Effect.as(Component.noop));
  },
);

const heldNodes = (h: H, words: readonly HeldPart[]) =>
  words.map((part) =>
    typeof part === "string"
      ? h.span.attr("data-lf-voice", "leaf").children(part)
      : h.kbd.class("lf-key-badge lf-held-key").children(part.key),
  );

const viewCloseButton = (h: H, unoffered: boolean) =>
  actionPress(h, "symbol", "lf-fp-exit lf-fp-close", "Close", { action: "close" })
    .key("close")
    .attr("data-lf-carry", "close")
    .attr("data-lf-unoffered", unoffered ? "" : undefined)
    .on("mousedown", () => undefined, keepsFocus)
    .on("click", FloatingPanelMessage.PressedClose());

const headView = (
  h: H,
  head: PanelHeadProps,
  expanded: boolean,
  callbacks: PanelCallbacks | null,
) => {
  const hasThreadPresses = head.threadKey !== null;
  const showAux = hasThreadPresses || head.showClose;
  const onPage = head.onPage;
  return [
    h.div
      .key("name")
      .class("lf-fp-name")
      .children(
        head.backLabel !== null
          ? actionPress(h, "symbol", "lf-fp-back", head.backLabel, { action: "back" })
              .key("back")
              .on("click", FloatingPanelMessage.PressedBack())
          : null,
        h.h2
          .key("title")
          .class(head.quiet ? "lf-fp-title lf-quiet" : "lf-fp-title")
          .children(
            ...(head.threadHeading
              ? viewHeadingNodes(h, head.threadHeading)
              : [head.title]),
          ),
        head.threadKey !== null
          ? h.span
              .key("facts")
              .class("lf-fp-facts")
              .children(h.span.key(head.threadKey).class("lf-fp-news-outlet"))
          : null,
      ),
    showAux
      ? h.div
          .key("aux")
          .class("lf-fp-aux")
          .children(
            head.threadKey !== null
              ? h.span.key(`unread:${head.threadKey}`).class("lf-fp-unread-outlet")
              : null,
            head.threadKey !== null && onPage !== null
              ? actionPress(
                  h,
                  "symbol",
                  onPage.inMessage ? "lf-fp-on-page" : "lf-fp-on-page lf-thread-move",
                  onPage.inMessage ? "Show in message" : undefined,
                  { action: onPage.inMessage ? "show" : "show-on-page" },
                )
                  .key("on-page")
                  .prop(
                    "lfPreview",
                    callbacks?.onPagePreview
                      ? () => callbacks.onPagePreview?.(onPage.inMessage) ?? null
                      : null,
                  )
                  .attr("data-lf-carry", "show")
                  .disabled(onPage.disabled)
                  .attr("data-lf-unoffered", onPage.disabled ? "" : undefined)
                  .on("click", FloatingPanelMessage.PressedShowOnPage())
              : null,
            head.threadKey !== null
              ? actionPress(h, "symbol", "lf-fp-head-expand", undefined, {
                  action: expanded ? "collapse" : "expand",
                })
                  .key("head-expand")
                  .attr("data-lf-carry", "expand")
                  .attr("aria-pressed", expanded ? "true" : "false")
                  .on("mousedown", () => undefined, keepsFocus)
                  .on("click", FloatingPanelMessage.ToggledExpand())
              : null,
            head.threadKey !== null
              ? h.span.key(`controls:${head.threadKey}`).class("lf-fp-thread-controls")
              : null,
            head.showClose ? viewCloseButton(h, head.closeUnoffered) : null,
          )
      : null,
  ];
};

const stageView = (h: H, stage: PanelStageProps, callbacks: PanelCallbacks | null) => {
  const { body } = stage;
  const base = h.div
    .key(stage.openingKey)
    .class("lf-fp-view")
    .attr("tabindex", "-1")
    .attr("data-lf-route", stage.route)
    .attr("data-lf-thread", stage.threadId ?? undefined)
    .attr("data-lf-thread-view", stage.threadId !== null ? "" : undefined)
    .attr("data-lf-rises", stage.rises ? "" : undefined)
    .onMount(
      PresentView({
        room: stage.room,
        declareView: callbacks?.declareView ?? null,
      }),
    );
  if (body.kind === "errors")
    return base.children(
      ErrorsList(h, {
        key: `errors:${stage.openingKey}`,
        props: body.props,
        onEmit: (event) => FloatingPanelMessage.ErrorsEvent({ event }),
      }),
    );
  if (body.kind === "versions")
    return base.children(
      VersionsList(h, {
        key: `versions:${stage.openingKey}`,
        props: body.props,
        onEmit: (event) => FloatingPanelMessage.VersionsEvent({ event }),
      }),
    );
  if (body.kind === "leaves")
    return base.children(
      PagesList(h, {
        key: `leaves:${stage.openingKey}`,
        props: body.props,
      }),
    );
  if (body.kind === "menu")
    return base.children(
      MenuView(h, {
        key: `menu:${stage.openingKey}`,
        props: body.props,
        onEmit: (event) => FloatingPanelMessage.MenuEvent({ event }),
      }),
    );
  if (body.kind === "threads")
    return base.children(
      ThreadsList(h, {
        key: `threads:${stage.openingKey}`,
        props: body.props,
        onEmit: (event) => FloatingPanelMessage.ThreadsEvent({ event }),
      }),
    );
  if (body.kind === "queue")
    return base.children(
      QueueView(h, {
        key: `queue:${stage.openingKey}`,
        props: body.props,
        onEmit: (event) => FloatingPanelMessage.QueueEvent({ event }),
      }),
    );
  return base.children(
    h.div
      .key(`thread:${body.threadKey}`)
      .class("lf-fp-messages lf-fp-outlet")
      .attr("data-lf-reflow", "append"),
  );
};

const controlsView = (
  h: H,
  controls: PanelControlsProps,
  callbacks: PanelCallbacks | null,
) => [
  h.div
    .key("crumb")
    .class("lf-fp-crumb")
    .children(
      h.div
        .class("lf-fp-filters")
        .attr("data-lf-scroll", "")
        .attr("role", "group")
        .attr("aria-label", "Show")
        .children(
          ...controls.tabs.flatMap((tab, at) => {
            const button = h.button
              .key(`tab:${tab.id}`)
              .attrs(pressAttributes("word", "lf-fp-tab"))
              .attr("aria-pressed", tab.current ? "true" : "false")
              .attr("data-lf-command", tab.command ?? undefined)
              .prop(
                "lfPreview",
                callbacks?.tabPreview
                  ? () => callbacks.tabPreview?.(tab.label, tab.command) ?? null
                  : null,
              )
              .on("click", FloatingPanelMessage.PressedTab({ tab: tab.id }))
              .children(
                h.span.class("lf-fp-tab-words").children(
                  tab.label,
                  tab.count !== null ? " " : null,
                  tab.count !== null
                    ? h.span
                        .class("lf-fp-count")
                        .attr("data-lf-zero", tab.count === 0 ? "" : undefined)
                        .children(String(tab.count))
                    : null,
                ),
              );
            return at > 0
              ? [h.span.key(`gap:${tab.id}`).class("lf-fp-tab-gap"), button]
              : [button];
          }),
        ),
    ),
  h.div
    .key("aux")
    .class("lf-fp-aux")
    .children(
      controls.aux === null
        ? null
        : controls.aux.kind === "find"
          ? actionPress(h, "symbol", "", "Find a thread or message", { action: "find" })
              .key("find")
              .attr("aria-pressed", controls.aux.pressed ? "true" : "false")
              .attr(
                "data-lf-command",
                controls.aux.pressed ? undefined : "panel.floating.threads.find",
              )
              .on("click", FloatingPanelMessage.ToggledFind())
          : (() => {
              const chooser = controls.aux;
              return h.span
                .key("chooser")
                .class("lf-fp-chooser")
                .prop("lfPreview", () => ({
                  name: `${chooser.label}: ${chooser.currentName}`,
                }))
                .children(
                  actionSvg(h, "arrange", "lf-action-icon"),
                  h.select
                    .attr("aria-label", chooser.label)
                    .value(chooser.current)
                    .on("change", ({ value }) =>
                      FloatingPanelMessage.SelectedArrangement({ value }),
                    )
                    .children(
                      ...chooser.options.map((option) =>
                        h.option
                          .key(option.value)
                          .attr("value", option.value)
                          .children(option.label),
                      ),
                    ),
                );
            })(),
      viewCloseButton(h, controls.closeUnoffered),
    ),
];

const modeContent = (h: H, mode: PanelModeProps | null) => {
  if (mode === null) return [];
  if (mode.kind === "search")
    return [
      h.span.key("word").class("lf-fp-mode-word").children("Search "),
      iconSvg(h, "search", "lf-fp-mode-icon").key("icon"),
      h.span.key("scope").children(mode.scope),
    ];
  if (mode.kind === "held") return heldNodes(h, mode.words);
  return [mode.text];
};

export const FloatingPanelView = Html.component({
  name: "FloatingPanelView",
  props: FloatingPanelProps,
  model: Schema.Struct({}),
  message: FloatingPanelMessage,
  events: FloatingPanelEvents,
}).make({
  init: () => ({}),
  update: {
    PressedBack: ($) => $.emit(FloatingPanelEvents.PressedBack()),
    PressedClose: ($) => $.emit(FloatingPanelEvents.PressedClose()),
    PressedShowOnPage: ($) => $.emit(FloatingPanelEvents.PressedShowOnPage()),
    ToggledExpand: ($) => $.emit(FloatingPanelEvents.ToggledExpand()),
    UpdatedQuery: ($, { value }) => $.emit(FloatingPanelEvents.UpdatedQuery({ value })),
    PressedExit: ($) => $.emit(FloatingPanelEvents.PressedExit()),
    PressedLeaf: ($) => $.emit(FloatingPanelEvents.PressedLeaf()),
    PressedMinimize: ($) => $.emit(FloatingPanelEvents.PressedMinimize()),
    PressedTab: ($, { tab }) => $.emit(FloatingPanelEvents.PressedTab({ tab })),
    SelectedArrangement: ($, { value }) =>
      $.emit(FloatingPanelEvents.SelectedArrangement({ value })),
    ToggledFind: ($) => $.emit(FloatingPanelEvents.ToggledFind()),
    ErrorsEvent: ($, { event }) => $.emit(FloatingPanelEvents.ErrorsEvent({ event })),
    VersionsEvent: ($, { event }) =>
      $.emit(FloatingPanelEvents.VersionsEvent({ event })),
    MenuEvent: ($, { event }) => $.emit(FloatingPanelEvents.MenuEvent({ event })),
    ThreadsEvent: ($, { event }) => $.emit(FloatingPanelEvents.ThreadsEvent({ event })),
    QueueEvent: ($, { event }) => $.emit(FloatingPanelEvents.QueueEvent({ event })),
  },
  view: (h) => {
    const props = h.props;
    const {
      initial,
      initialWords,
      pageFieldName,
      resolved,
      head,
      joinedNotice,
      stage,
      controls,
      expanded,
      activeEditor,
      searchMode,
      searchPrompt,
      query,
      pageSearchInput,
      searchControls,
      mode,
      modePreview,
      exit,
      leaf,
      badges,
      peek,
      callbacks,
    } = props;
    const headThreadId = head?.threadId ?? null;
    const searchLabel = `Search ${searchMode}`;
    const roomLabel = expanded ? "Less room to write" : "More room to write";
    return h.div.class("lf-fp-shell").children(
      h.div
        .key("card")
        .class("lf-fp-card")
        .children(
          h.div.class("lf-fp-inner").children(
            h.div
              .class("lf-fp-opened")
              .attr("data-lf-resolved", resolved ? "" : undefined)
              .children(
                h.div
                  .class("lf-fp-head")
                  .attr("data-lf-thread", headThreadId ?? undefined)
                  .attr("data-lf-thread-view", headThreadId !== null ? "" : undefined)
                  .children(
                    ...(head ? headView(h, head, expanded, callbacks) : []),
                    joinedNotice
                      ? h.span
                          .key("joined")
                          .class("lf-fp-joined")
                          .children(
                            h.span.class("lf-fp-news-outlet").children(
                              NewsNotice(h, {
                                key: "joined-news",
                                props: {
                                  news: joinedNotice,
                                  primary: false,
                                  reflows: false,
                                  header: null,
                                },
                              }),
                            ),
                          )
                      : null,
                  ),
                h.div
                  .class("lf-fp-stage")
                  .children(stage ? stageView(h, stage, callbacks) : null),
                h.div
                  .class("lf-fp-controls")
                  .attr("hidden", controls === null ? "" : undefined)
                  .children(...(controls ? controlsView(h, controls, callbacks) : [])),
              ),
            h.div.class("lf-fp-row").children(
              actionPress(h, "symbol", "lf-fp-expand", roomLabel, {
                action: expanded ? "collapse" : "expand",
              })
                .key("expand")
                .attr("aria-pressed", expanded ? "true" : "false")
                .on("mousedown", () => undefined, keepsFocus)
                .on("click", FloatingPanelMessage.ToggledExpand()),
              h.div
                .key("field")
                .class("lf-fp-field")
                .children(
                  h.div.class("lf-fp-editors").children(
                    initial
                      ? h.div
                          .key("served")
                          .class("lf-compose-field")
                          .children(
                            h.span
                              .class("lf-fp-words")
                              .children(
                                h.span
                                  .class("lf-compose-placeholder")
                                  .children(
                                    h.span
                                      .class("lf-compose-placeholder-words")
                                      .children(...voicedNodes(h, initialWords)),
                                  ),
                              ),
                            h.textarea
                              .class("lf-fp-served-field")
                              .attr("name", "comment")
                              .attr("rows", "1")
                              .attr("aria-label", pageFieldName)
                              .attr("autocapitalize", "sentences"),
                          )
                      : activeEditor
                        ? h.div
                            .key("live")
                            .style({ display: "contents" })
                            .onMount(Adopt({ nodes: [activeEditor] }))
                        : h.div.key("live").style({ display: "contents" }),
                  ),
                  (() => {
                    const searchSurface = h.div
                      .class(
                        `lf-fp-search-surface${searchMode === "page" ? " lf-page-search" : ""}`,
                      )
                      .attr("role", "search")
                      .attr("aria-label", searchMode ? searchLabel : undefined)
                      .children(
                        h.input
                          .attr("type", "search")
                          .class("lf-fp-search")
                          .attr("name", "thread-search")
                          .attr("placeholder", searchPrompt)
                          .attr("data-lf-voice", "leaf")
                          .attr("aria-label", searchLabel)
                          .attr(
                            "data-lf-command",
                            searchMode === "menu"
                              ? "panel.floating.menu.find"
                              : searchMode === "threads"
                                ? "panel.floating.threads.find"
                                : undefined,
                          )
                          .value(query)
                          .on("input", ({ value }) =>
                            FloatingPanelMessage.UpdatedQuery({ value }),
                          ),
                      );
                    return pageSearchInput
                      ? searchSurface.onMount(Adopt({ nodes: [pageSearchInput] }))
                      : searchSurface;
                  })(),
                  h.span
                    .class("lf-fp-mode")
                    .attr("hidden", mode === null ? "" : undefined)
                    .attr(
                      "aria-label",
                      mode?.kind === "search" ? searchLabel : undefined,
                    )
                    .prop(
                      "lfPreview",
                      modePreview ? () => ({ name: modePreview }) : null,
                    )
                    .children(...modeContent(h, mode)),
                  searchControls.length > 0
                    ? h.div
                        .class("lf-fp-actions")
                        .onMount(Adopt({ nodes: searchControls }))
                    : h.div.class("lf-fp-actions").attr("hidden", ""),
                ),
              h.div.key("response").class("lf-fp-response"),
              exit
                ? actionPress(h, "symbol", "lf-fp-exit", exit.label, {
                    action: "close",
                  })
                    .key("exit")
                    .disabled(exit.disabled)
                    .on("mousedown", () => undefined, keepsFocus)
                    .on("click", FloatingPanelMessage.PressedExit())
                : null,
              actionPress(h, "symbol", "lf-fp-leaf", leaf.name, { action: "menu" })
                .key("leaf")
                .attr("data-lf-tone", leaf.tone || undefined)
                .attr(
                  "aria-expanded",
                  leaf.expanded === null ? undefined : leaf.expanded ? "true" : "false",
                )
                .prop("lfPreview", callbacks?.leafPreview ?? null)
                .on("click", FloatingPanelMessage.PressedLeaf())
                .children(
                  h.span
                    .class("lf-badges")
                    .attr("aria-hidden", "true")
                    .children(
                      h.span
                        .class("lf-fp-error-dot")
                        .attr("data-lf-shown", badges.unseen ? "" : undefined),
                      h.span
                        .class("lf-fp-news-dot lf-unread-dot")
                        .attr(
                          "data-lf-shown",
                          badges.news > 0 || badges.kept > 0 ? "" : undefined,
                        )
                        .attr("data-lf-drafts", !badges.news ? "" : undefined)
                        .attr("data-lf-turn", badges.newsOnUser ? "user" : undefined),
                      h.span
                        .class("lf-fp-badge lf-badge-count")
                        .attr("data-lf-shown", badges.onUser > 0 ? "" : undefined)
                        .children(
                          badges.onUser > 0 ? String(badges.onUser) : undefined,
                        ),
                    ),
                ),
            ),
          ),
        ),
      h.div
        .key("peek")
        .class("lf-fp-peek")
        .attr("data-lf-shown", peek !== null ? "" : undefined)
        .children(
          ...(peek === null
            ? []
            : peek.kind === "held"
              ? heldNodes(h, peek.words)
              : voicedNodes(h, peek.words)),
        ),
      actionPress(h, "mark", "lf-fp-minimize", "Fold to the leaf", {
        action: "minimize",
      })
        .key("minimize")
        .attr("data-lf-corner", "")
        .attr("tabindex", "-1")
        .on("click", FloatingPanelMessage.PressedMinimize()),
    );
  },
});

export type {
  FloatingPanelEvents,
  FloatingPanelProps,
  JoinedNoticeProps,
  PanelBadgesProps,
  PanelControlsProps,
  PanelExitProps,
  PanelHeadProps,
  PanelModeProps,
  PanelPeekProps,
  PanelStageProps,
};
