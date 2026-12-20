/* The floating panel's view (panel/panel.js), which the document's root draws
   (`FloatingPanel`): it renders `<leaf-floating-panel>` and its
   whole shell — host state attributes, card,
   opened head/stage/controls, row, peek and corner marks — and renders every panel view
   (`errorsListView`, `versionsListView`, `menuView`, `threadsListView`,
   `onListView`) and Threads' held-news notice inline as plain view functions.

   `panel.js` owns the panel's navigation trail, openings, holds, search query
   and expanded state, derives one reactive props atom (`panelProps`), and handles the
   domain events this view emits. This component owns the view-local key scopes (on host,
   search input and editor seat): the list walk over the drawn rows (`PanelRowAnyRef`,
   `walkTarget`, `landOn`), Versions' keys and column stepping, the views' own `/`,
   combobox selection for Menu and Threads search (`ariaActiveDescendantElement`,
   `aria-selected`), and tab focus (`TabRef`, `HtmlCommand.focus`). Each step of the
   list walk, and across Versions' columns, is a Command that lands on the stop it
   names (`LandOnStop`, `HtmlCommand.focus`), so a step onto the stop the user stands on
   lands them again.
   The view handles a press of Threads' notice itself. It settles the list through
   `SettleThreads`, which the panel's host provides. The view hears the settle's end
   (`Settled`) once the props that show the rows the notice named have reached it, and
   its Commands land the user on the first of those rows once that draw has committed.
   Focus moves to that row where the press carried the user into the list; otherwise
   only the walk's stop moves there (`walkTo`). Each press lands this way, however many
   joins come.
   Each scope's rows come from the props and the Model, the row or tab the user is on
   among them (`Focused`, which `PanelFocus` reports as focus moves). The panel draws one
   native search field for every scope. A comment box drawn afresh takes up the caret,
   words and undo history of its draft's editing session (records/editor-sessions.js). */
import {
  LandResolution,
  ResolutionPress,
  ThreadCard,
  type ThreadCardEvents,
} from "../records/thread/card.js";
import { PANEL } from "../records/thread/held-news.js";
import { asReadingRegion, ReadingRegions } from "../readings/reading-regions.js";
import {
  Resolution,
  nextUnreadView,
  headNewsView,
  ThreadHead,
} from "../records/thread/thread-head.js";
import {
  Command,
  Component,
  Effect,
  Feature,
  Equal,
  Html,
  HtmlCommand,
  ListNavigation,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  Subscription,
  UiSchema,
} from "/vendor/effect-ui.js";
import { Context } from "/vendor/effect-ui.js";
import type { View, UiAtom } from "effect/ui";
import { coarsePointer } from "../base/pointer.js";
import { leafSays } from "../base/voice.js";
import { asSearchField } from "../dom/control-labels.js";
import { moveScrollerBy } from "../dom/scrolling.js";
import { overlaps } from "../lib/rect.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { contentTop } from "./box-motion-controller.js";
import {
  focusDestination,
  focusLost,
  focused,
  getLastLocation,
  onCurrentLocation,
} from "../dom/focus.js";
import { drawn } from "../dom/focus-targets.js";
import { readAtom } from "../base/state-atom.js";
import { ariaKeys } from "../dom/keyboard/bindings.js";
import {
  ScopeBindings,
  ScopeKeys,
  type ScopeKeysParts,
} from "../dom/keyboard/shown-keys.js";
import { actionPress } from "../lib/controls.js";
import { InlineSchema } from "../lib/inline.js";
import { contents, noop, Press, strictRef } from "../lib/effect-helpers.js";
import { tooltipFace } from "../lib/tooltip.js";
import { TEXT_FIELD } from "../dom/control-selectors.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import type { KeyRow, KeyScope } from "../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../dom/keyboard/key-scopes.js";
import {
  landInThread,
  PANEL_THREAD_SCOPE,
  PANEL_THREAD_SCOPES,
  sayAlreadyResolved,
} from "../records/thread/landing.js";
import { drawingScopes, threadRows } from "../records/thread/thread-keys.js";
import { actionSvg, iconSvg } from "../lib/icon-paths.js";
import { rove } from "../lib/roving.js";
import { isHTML } from "../lib/shadow-tree.js";
import { viewHeadingNodes } from "../records/thread/messages.js";
import {
  landOn,
  walkKeys,
  WalkStopsSchema,
  walkTarget,
} from "../records/walk-position.js";
import {
  LATEST_VERSION_COMMAND,
  LEAF,
  VERSIONS_COMPARE_COMMAND,
} from "./panel-routes.js";
import { PageSearch } from "../state/page-search.js";
import {
  pageSearchAsked,
  PressPicker,
  SearchPage,
  SearchSteps,
} from "../annotations/composing/select-mode.js";
import { ErrorsListEvents, errorsListView } from "./errors-list.js";
import { MenuViewEvents, menuView, menuWalkStops } from "./menu-view.js";
import {
  AnchoredCommentBox,
  CommentSeat,
} from "../annotations/composing/anchored-comment-box.js";
import { attachPanelLeaf, PanelSeat } from "./leaf-icon.js";
import { CommentField, RestPressSchema } from "../records/comment-field.js";
import { HintWordsSchema } from "../records/field-frame.js";
import { PAGE_DRAFT } from "../records/drafts.js";
import { ReplyBox } from "../records/thread/reply-box.js";
import type { PartCommands } from "../records/thread/message-part.js";
import {
  keepsFocus,
  ListboxRef,
  PanelRowAnyRef,
  VoiceWord,
  statusNodes,
  StatusWord,
  ObserveFeedbackFnSchema,
} from "./panel-helpers.js";
import { OnListViewEvents, onListView, onListWalkStops } from "./on-list-view.js";
import {
  ThreadsListEvents,
  threadsListView,
  threadsSearchStops,
  threadsWalkStops,
} from "./threads-list.js";
import {
  VersionsListEvents,
  type VersionsListProps,
  versionsListView,
  versionsWalkModel,
} from "./versions-list.js";

const SearchRef = Html.ref("FloatingPanel.search", "input");
const ViewRef = Html.ref("FloatingPanel.view", "div");
const TabRef = Html.ref("FloatingPanel.tab", "button");

// Threads' notice of the rows its list holds back (panel/threads-controller.js,
// `joinedNoticeProps`): what it says, the rows it holds (`keys`), and whether every one
// of them joined Resolved (`inResolved`).
const JoinedNoticeProps = Schema.Struct({
  text: Schema.String,
  label: Schema.String,
  keys: Schema.Array(Schema.String),
  inResolved: Schema.Boolean,
});
type JoinedNoticeProps = typeof JoinedNoticeProps.Type;

const ThreadHeadingWords = Schema.Struct({
  pending: Schema.Boolean,
  name: InlineSchema,
  titled: Schema.Boolean,
});

const OnPageControl = Schema.Struct({
  inMessage: Schema.Boolean,
  // What the press changes besides where the thread shows.
  says: Schema.NullOr(Schema.String),
});

const PanelHeadProps = Schema.Struct({
  threadHead: Schema.NullOr(ThreadHead),
  threadId: Schema.NullOr(Schema.String),
  // The question the user in the thread is in (records/thread/thread-keys.ts,
  // `threadQuestion`).
  question: Schema.NullOr(Schema.String),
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

const TabId = Schema.Literals(["menu", "user", "agent", "threads"]);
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

type PanelStageProps = NonNullable<FloatingPanelProps["stage"]>;

const PanelModeProps = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("search"),
    scope: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("text"),
    text: Schema.String,
  }),
]);
type PanelModeProps = typeof PanelModeProps.Type;

const LeafSaysProps = Schema.Struct({
  counts: Schema.String,
  status: Schema.NullOr(Schema.Array(StatusWord)),
  observeFeedback: ObserveFeedbackFnSchema,
});
const PanelPeekProps = Schema.Struct({
  kind: Schema.Literal("notice"),
  words: Schema.Array(VoiceWord),
});
type PanelPeekProps = typeof PanelPeekProps.Type;

export interface PanelCallbacks {
  readonly mountView?: (view: HTMLElement) => () => void;
  // The field's outlet for the open thread's reply, which declares the thread's parts
  // on it as it stands (panel-thread-controller.ts).
  readonly mountReplyOutlet?: (outlet: HTMLElement) => () => void;
  // The page's box in the field, which Resume writing waits on to stand
  // (field-controller.ts).
  readonly mountPageBox?: (box: HTMLElement) => () => void;
  // What the messages On Me draws of threads act by (records/thread/message-part.js,
  // `partCommands`).
  readonly partCommands?: PartCommands;
}

const MountViewSchema = strictRef<(view: HTMLElement) => () => void>(
  (value): value is (view: HTMLElement) => () => void => typeof value === "function",
);

// What a box in the field says beside its words (records/comment-field.js)
// and the marks on its editor of whose reading its words are (field-controller.ts).
const FieldWords = {
  label: Schema.String,
  hint: Schema.String,
  hintParts: Schema.NullOr(HintWordsSchema),
  enters: Schema.NullOr(Schema.Union([Schema.String, RestPressSchema])),
  pips: Schema.NullOr(WalkStopsSchema),
  closed: Schema.Boolean,
  marks: Schema.Record(Schema.String, Schema.String),
};
// The field's boxes (field-controller.ts): the page's own, and, while a thread's view
// holds the field (`thread`), the open thread's reply, with the thread's id its outlet
// names, where its thread stands.
const PanelFieldProps = Schema.Struct({
  page: Schema.Struct({
    ...FieldWords,
    // Mod+Shift+s's row on the page's box: what it does now, and whether it would.
    saves: Schema.Struct({
      title: Schema.String,
      does: Schema.Literals(["runs", "unavailable"]),
    }),
  }),
  thread: Schema.Boolean,
  threadId: Schema.NullOr(Schema.String),
  reply: Schema.NullOr(
    Schema.Struct({
      ...FieldWords,
      thread: Schema.String,
      hintLead: Schema.NullOr(HintWordsSchema),
      // Whether the press at the field's end is the thread's Reopen, which the view
      // presses as the head line's (`PressedReopen`).
      reopens: Schema.Boolean,
    }),
  ),
});
export type PanelFieldProps = typeof PanelFieldProps.Type;

type FloatingPanelProps = ReturnType<
  import("./panel.js").PanelDrawing["read"]
>;

// What the status says before the page has one (page-status.js, `statusEntryAtom`).
export const CONNECTING = {
  tone: "",
  summary: "Connecting…",
  summaryParts: [leafSays("Connecting…")],
  explanation: "Connecting…",
  explanationParts: [leafSays("Connecting…")],
  adds: "",
  addsParts: [],
  asks: false,
};
export const SEARCH_PROMPTS = Object.freeze({
  menu: "Find a row, thread or version…",
  threads: "Find a thread or message…",
  page: "Find text…",
});
/** The floating panel, which the document's root draws in the chrome's slot for it
 *  (document-root.ts, `ChromeRoot`) and the application provides (panel.js,
 *  `features`). */
export class FloatingPanel extends Feature.Service<FloatingPanel>()(
  "leaf/FloatingPanel",
  { props: Schema.Struct({}) },
) {}

export const FloatingPanelEvents = UiSchema.TaggedEnum({
  PressedBack: {},
  PressedClose: {},
  PressedShowOnPage: {},
  PressedNextUnread: { thread: Schema.String },
  // The open thread's notice of the news its cards hold back, by its press or key.
  PressedNews: { thread: Schema.String },
  // This opening of the open thread offers Next unread on the head line.
  OfferedUnread: {},
  ToggledExpand: {},
  UpdatedQuery: { value: Schema.String },
  PressedExit: {},
  PressedLeaf: {},
  PressedMinimize: {},
  PressedTab: { tab: TabId },
  // `/` in Menu or Threads: search the menu, or find a thread.
  PressedFind: {},
  TurnedTab: { tab: TabId, fromStrip: Schema.Boolean },
  SelectedArrangement: { value: Schema.String },
  ToggledFind: {},
  ErrorsEvent: { event: ErrorsListEvents },
  VersionsEvent: { event: VersionsListEvents },
  MenuEvent: { event: MenuViewEvents },
  ThreadsEvent: { event: ThreadsListEvents },
  OnListEvent: { event: OnListViewEvents },
  // The page's box: its words changed, a send, one of its keys, and the press at its
  // field's end; and the open thread's reply box: a send, which the panel lands, ↑ to
  // the user's message `id`, and the press at its field's end.
  PageEdited: { value: Schema.String },
  PageSent: { raw: Schema.String },
  PageKey: { command: Schema.String },
  PressedFieldEnd: { thread: Schema.NullOr(Schema.String) },
  PressedWalkStop: { destination: Schema.String },
  ReplySent: { thread: Schema.String },
  ReplyEditLast: { id: Schema.String },
});
export type FloatingPanelEvents = (typeof FloatingPanelEvents)["Type"];

// Where the user is in the panel, as `update` reads it for the panel's keys and Threads'
// notice: the walk key of the row they are on, the tab they are on, whether they are on
// the open view itself or on the notice (`PressedJoined`), and whether the words there
// run right to left, which swaps the arrows' back and ahead.
const PanelFocusFacts = Schema.Struct({
  row: Schema.NullOr(Schema.String),
  tab: Schema.NullOr(TabId),
  view: Schema.Boolean,
  notice: Schema.Boolean,
  rtl: Schema.Boolean,
});
type PanelFocusFacts = typeof PanelFocusFacts.Type;
const NOWHERE: PanelFocusFacts = {
  row: null,
  tab: null,
  view: false,
  notice: false,
  rtl: false,
};

const SearchSelection = Schema.Struct({
  key: Schema.String,
  mode: Schema.String,
  openingKey: Schema.NullOr(Schema.String),
  queryEdit: Schema.Number,
});
type SearchSelection = typeof SearchSelection.Type;

const FloatingPanelModel = Schema.Struct({
  searchSelection: Schema.NullOr(SearchSelection),
  focus: PanelFocusFacts,
  // The row the walk stands on where a press of Threads' notice settled the list
  // without taking focus into it, until focus next moves (`Settled`, `PanelWalk`).
  walkTo: Schema.NullOr(Schema.String),
});
type FloatingPanelModel = typeof FloatingPanelModel.Type;

/** What happened outside the panel's view that lands the user in it, as the panel
 *  tells the view (`PanelActs`): the page's field asked for, by `g C` or by a send the
 *  server refused (`PageFieldAsked`); a thread put away to the list an entry of
 *  history names, as the user left it (`PutAway`); On's open card folded back to its line (`ItemFolded`); an own task's row opened in On
 *  <agent> (`TaskShown`). */
export const PanelAct = UiSchema.TaggedEnum({
  PageFieldAsked: {},
  PutAway: {
    row: Schema.NullOr(Schema.String),
    from: Schema.NullOr(Schema.String),
    rowTop: Schema.NullOr(Schema.Number),
    scroll: Schema.NullOr(Schema.Number),
    coarse: Schema.Boolean,
  },
  ItemFolded: { key: Schema.String },
  TaskShown: { key: Schema.String, press: Schema.Boolean },
});
export type PanelAct = typeof PanelAct.Type;
/** What happened outside the panel's view (`PanelAct`), as the panel publishes it: a
 *  view hears each act published while it stands, and none before. */
export class PanelActs extends Context.Service<
  PanelActs,
  Readonly<{ acts: Stream.Stream<PanelAct> }>
>()("leaf/FloatingPanel.acts") {}
const FloatingPanelMessage = UiSchema.TaggedEnum({
  Emit: { event: FloatingPanelEvents },
  UpdatedQuery: { value: Schema.String },
  Walked: { binding: Schema.String, from: Schema.NullOr(Schema.String) },
  SwitchedVersionColumn: {
    direction: Schema.Literals(["back", "forward"]),
    from: Schema.String,
  },
  SteppedTab: {
    direction: Schema.Literals([-1, 1]),
    fromTab: Schema.NullOr(TabId),
  },
  SteppedSearch: { direction: Schema.Literals([-1, 1]) },
  // A command of the open thread, by its key, its button or a pick from `?`.
  AskedOfThread: { command: Schema.String },
  // The press at the reply field's end, where it is the thread's Reopen.
  PressedReopen: {},
  // A press of the open thread's resolution sent its gesture under `attempt`, which the
  // view's draw now shows (records/thread/card.ts, `LandResolution`).
  Resolving: { attempt: Schema.String },
  // A press on the notice of the threads Threads holds back.
  PressedJoined: {},
  // The open thread's card says this opening offers Next unread.
  OfferedUnread: {},
  // The stage shows a list the user entered (`PanelStageProps.entry`).
  Entered: {},
  // Threads' list settled at a press of its notice, and draws the rows it held (`keys`);
  // whether the press carried the user into the list.
  Settled: { keys: Schema.Array(Schema.String), carried: Schema.Boolean },
  // `/` in a list, or Threads' search opening where Threads stood
  // (`threadsSearching`).
  Found: {},
  // The active list tab changed while staying in the On view (`currentTab`).
  ShownTab: { tab: TabId },
  // Threads' search press, which opens or closes its search.
  ToggledFind: {},
  // A landing on a node that turned out not to stand, which lands on the list itself.
  Missed: {},
  // Something outside the view happened that lands the user in it (`PanelActs`).
  Acted: { act: PanelAct },
  // The page's search asked for, standing already or not (select-mode.js,
  // `pageSearchAsked`), which takes the field afresh.
  SearchAsked: {},
  // Where the user is in the panel (`PanelFocus`).
  Focused: { at: PanelFocusFacts },
  // Enter in Menu's or Threads' search, which opens the match it names.
  OpenedMatch: { binding: Schema.String },
});
type FloatingPanelMessage = (typeof FloatingPanelMessage)["Type"];
type H = Html.H<FloatingPanelMessage>;

const emit = (event: FloatingPanelEvents) => FloatingPanelMessage.Emit({ event });

// Module-level event mappers so `h.lazy` inside stateless views keeps stable references.
const onErrorsEvent = (event: ErrorsListEvents) =>
  emit(FloatingPanelEvents.ErrorsEvent({ event }));
const onVersionsEvent = (event: VersionsListEvents) =>
  emit(FloatingPanelEvents.VersionsEvent({ event }));
const onMenuEvent = (event: MenuViewEvents) =>
  emit(FloatingPanelEvents.MenuEvent({ event }));
const onThreadsEvent = (event: ThreadsListEvents) =>
  emit(FloatingPanelEvents.ThreadsEvent({ event }));
const onOnListEvent = (event: OnListViewEvents) =>
  emit(FloatingPanelEvents.OnListEvent({ event }));

// Derives the open view's ordered list-walk stops, roving set, default opening stop, and
// Versions column map by delegating to each view's own walk helper beside its renderer.
// Views driven by the combobox search (`menu`, `threads` while searching) walk through
// `PanelSearchField` rather than roving DOM focus, while still reporting `rovingKeys` so
// `PanelWalk` keeps newly mounted combobox options at `tabindex="-1"`.
export function panelWalkModel(stage: PanelStageProps | null, searchMode = "") {
  const empty = {
    stops: [] as string[],
    rovingKeys: [] as string[],
    defaultAtKey: null as string | null,
    compareFor: new Map<string, string>(),
    versionFor: new Map<string, string>(),
  };
  if (!stage) return empty;
  const { body } = stage;
  switch (body.kind) {
    case "menu": {
      const stops = menuWalkStops(body.props);
      return searchMode === "menu"
        ? { ...empty, rovingKeys: stops }
        : { ...empty, stops, rovingKeys: stops };
    }
    case "threads": {
      const { stops, defaultAtKey } = threadsWalkStops(body.props);
      return searchMode === "threads"
        ? { ...empty, rovingKeys: stops }
        : { ...empty, stops, rovingKeys: stops, defaultAtKey };
    }
    case "on-list": {
      const stops = onListWalkStops(body.props);
      return { ...empty, stops, rovingKeys: stops };
    }
    case "versions":
      return versionsWalkModel(body.props);
    case "errors":
    case "thread":
      return empty;
  }
}

// Tells `update` where the user is in the panel each time focus moves, from the node
// focus lands on (`Focused`).
export const PanelFocus = Mount.makeStream(
  "FloatingPanel.focus",
  { args: {} },
  (host: unknown): Stream.Stream<FloatingPanelMessage> =>
    isHTML(host)
      ? Stream.callback<FloatingPanelMessage>((queue) =>
          Effect.acquireRelease(
            Effect.sync(() => {
              const tell = (node: Element | null) => {
                const at = isHTML(node) && host.contains(node) ? node : null;
                const tab = at?.closest<HTMLElement>("[data-lf-tab]")?.dataset.lfTab;
                Queue.offerUnsafe(
                  queue,
                  FloatingPanelMessage.Focused({
                    at: at
                      ? {
                          row: at.dataset.lfWalkKey ?? null,
                          tab: (tab ?? null) as TabId | null,
                          view: at.classList.contains("lf-fp-view"),
                          notice: at.closest(".lf-fp-joined") !== null,
                          rtl: at.matches(":dir(rtl)"),
                        }
                      : NOWHERE,
                  }),
                );
              };
              tell(focused(readAtom));
              return onCurrentLocation((node) => tell(node));
            }),
            (stop) => Effect.sync(stop),
          ),
        )
      : Stream.empty,
);

const isListSearch = (mode: string) => mode === "menu" || mode === "threads";

const searchOptionKeys = (stage: PanelStageProps | null, mode: string): string[] => {
  if (!stage) return [];
  if (mode === "menu" && stage.body.kind === "menu")
    return menuWalkStops(stage.body.props);
  if (mode === "threads" && stage.body.kind === "threads")
    return threadsSearchStops(stage.body.props);
  return [];
};

const activeSearchKey = (
  props: FloatingPanelProps,
  model: FloatingPanelModel,
  stops: readonly string[],
): string | null => {
  if (!isListSearch(props.searchMode) || !stops.length) return null;
  const picked = model.searchSelection;
  const openingKey = props.stage?.openingKey ?? null;
  const sameContext =
    picked !== null &&
    picked.mode === props.searchMode &&
    picked.openingKey === openingKey &&
    picked.queryEdit === props.queryEdit;
  if (sameContext && stops.includes(picked.key)) return picked.key;
  return props.query.trim() !== "" ? (stops[0] ?? null) : null;
};

// The open thread's commands, from what the panel draws of it: Enter goes to its reply,
// `r` resolves it and `Shift+r` reopens it, `p` presses Show on page, and its held news
// shows from `?`. The thread stands in two places, its view and the head line that holds
// its controls, which both carry the scope's name. An unavailable one stays declared,
// so `R` on an open thread runs no outer command. Its messages' copy keys are its
// transcript's, under the second name those places carry (records/thread/thread-keys.ts).
const threadScope = ({ head, stage, field }: FloatingPanelProps): KeyScope | null => {
  const resolution = head?.threadHead?.resolution ?? null;
  if (stage?.body.kind !== "thread" || stage.threadId === null) return null;
  const onPage = head?.onPage && !head.onPage.inMessage;
  return {
    scope: PANEL_THREAD_SCOPE,
    of: stage.threadId,
    title: "In a thread",
    stands: "around",
    rows: threadRows({
      reply: field?.reply ? "runs" : "unavailable",
      resolution: { reopen: resolution?.reopen ?? false, drawn: Boolean(resolution) },
      move: onPage ? "Show on page" : null,
      news: Boolean(head?.threadHead?.news),
    }),
  };
};
const EditorsRef = Html.ref("FloatingPanel.editors", "div");

// The field's box (`PanelFieldProps`): the page's comment box, or, while a thread's
// view holds the field, the thread's reply box, in an outlet that stands for the thread
// (records/thread/selectors.js, `threadPart`). The page's draft keeps its editing
// session while its box stands aside, so the box drawn again as the thread's view goes
// takes up its caret and history (field-controller.ts, `bind`). Each box
// says what the panel's reading says of the field and tells the panel what the user
// asked of it.
const fieldBoxes = (h: H, field: PanelFieldProps, callbacks: PanelCallbacks | null) => {
  const { page, reply } = field;
  return [
    field.thread
      ? null
      : h.div
          .key("page")
          .class("lf-fp-box")
          .onMount(PresentView({ mountView: callbacks?.mountPageBox ?? null }))
          .children(
            CommentField(h, {
              key: PAGE_DRAFT,
              props: {
                draft: PAGE_DRAFT,
                name: "comment",
                label: page.label,
                hint: page.hint,
                hintParts: page.hintParts,
                enters: page.enters,
                pips: page.pips,
                closed: page.closed,
                cornerAtRest: false,
                sends: "send",
                sendClass: "lf-fp-send",
                cuts: true,
                marks: page.marks,
                ring: "surface",
                rows: [
                  {
                    command: "comment.page.draft",
                    title: page.saves.title,
                    keys: ["Mod+Shift+s"],
                    does: page.saves.does,
                  },
                ],
              },
              onEmit: {
                Edited: ({ value }) => emit(FloatingPanelEvents.PageEdited({ value })),
                RequestedSend: ({ raw }) => emit(FloatingPanelEvents.PageSent({ raw })),
                PressedKey: ({ command }) =>
                  emit(FloatingPanelEvents.PageKey({ command })),
                PressedRest: () =>
                  emit(FloatingPanelEvents.PressedFieldEnd({ thread: null })),
                PressedStop: ({ destination }) =>
                  emit(FloatingPanelEvents.PressedWalkStop({ destination })),
                RequestedUndoStroke: () => undefined,
                RequestedRemoveDrawing: () => undefined,
              },
            }),
          ),
    field.thread
      ? h.div
          .key("reply")
          .class("lf-fp-reply-outlet")
          .attr("data-lf-thread", field.threadId ?? undefined)
          .attr("data-lf-thread-view", field.threadId === null ? undefined : "")
          .onMount(PresentView({ mountView: callbacks?.mountReplyOutlet ?? null }))
          .children(
            reply
              ? ReplyBox(h, {
                  key: reply.thread,
                  props: {
                    thread: reply.thread,
                    label: reply.label,
                    hint: reply.hint,
                    hintParts: reply.hintParts,
                    hintLead: reply.hintLead,
                    enters: reply.enters,
                    pips: reply.pips,
                    closed: reply.closed,
                    cornerAtRest: false,
                    marks: reply.marks,
                    ring: "surface",
                  },
                  onEmit: {
                    Changed: () => undefined,
                    EditLast: ({ id }) =>
                      emit(FloatingPanelEvents.ReplyEditLast({ id })),
                    Sent: () =>
                      emit(FloatingPanelEvents.ReplySent({ thread: reply.thread })),
                    PressedRest: () =>
                      reply.reopens
                        ? FloatingPanelMessage.PressedReopen()
                        : emit(
                            FloatingPanelEvents.PressedFieldEnd({
                              thread: reply.thread,
                            }),
                          ),
                    PressedStop: ({ destination }) =>
                      emit(FloatingPanelEvents.PressedWalkStop({ destination })),
                  },
                })
              : null,
          )
      : null,
  ];
};
// Enter on the thread lands the user in its reply as a card's does
// (records/thread/landing.ts).
const EnterReply = Command.make("FloatingPanel.enterReply", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const editors = Option.getOrNull(yield* refs.lookup(EditorsRef));
    landInThread(editors?.querySelector(TEXT_FIELD) ?? null);
    return Component.noop;
  }),
);
const SayResolved = Command.make(
  "FloatingPanel.sayResolved",
  { args: { thread: Schema.String } },
  ({ thread }) =>
    Effect.sync(() => {
      sayAlreadyResolved(thread);
      return Component.noop;
    }),
);
// The list walk's rows, as every list walk names them (records/walk-position.ts).
const WALK_ROWS: readonly KeyRow[] = walkKeys({
  id: "panel.floating.rows",
  noun: "Row",
});
const PANEL_SCOPE = "panel";
const VERSIONS_PICK = "panel.floating.versions.pick";
const there = (live: boolean): KeyRow["does"] => (live ? "runs" : "unavailable");
// Versions' rows the digits show, 1 to 9, in their order.
const numbered = (versions: VersionsListProps) =>
  versions.rows
    .filter(({ version }) => version !== null && version >= 1 && version <= 9)
    .toSorted((a, b) => (a.version ?? 0) - (b.version ?? 0));
// The version `v` compares with: the row the user is on, its version or its Compare,
// else the one Versions opened at.
const comparedRow = (versions: VersionsListProps, { row }: PanelFocusFacts) => {
  const key = row?.startsWith("compare:") ? row.slice("compare:".length) : row;
  return (
    versions.rows.find((one) => one.key === key) ??
    versions.rows.find(({ at }) => at) ??
    null
  );
};

// Whether the user stands in the open view's walk, on a row of it or on the view itself.
// A list search walks its matches from its field, so its view has no stops.
const standsInList = (stops: readonly string[], focus: PanelFocusFacts) =>
  stops.length > 0 && (focus.row !== null || focus.view);

// The panel's own keys, standing on `<leaf-floating-panel>` while the user is in it: the
// views' own `/`, the walk through the open view's rows, the On tabs from the open view,
// a row of it or a tab, and Versions' column and keys. Versions is a list for choosing,
// so a digit shows that version pinned, `l` opens the live latest revision and `v`
// compares with the version the user is on; the page's other keys answer there as they
// do in Threads.
const panelScope = (
  props: FloatingPanelProps,
  { focus }: FloatingPanelModel,
): KeyScope => {
  const { stage, controls } = props;
  const { stops, compareFor, versionFor } = panelWalkModel(stage, props.searchMode);
  const inList = standsInList(stops, focus);
  const tabs = controls?.tabs ?? [];
  const column =
    focus.row !== null && (compareFor.has(focus.row) || versionFor.has(focus.row));
  const atTabs =
    tabs.length > 0 && (focus.tab !== null || focus.view || inList) && !column;
  const names = tabs.map(({ label }) => label);
  const versions = stage?.body.kind === "versions" ? stage.body.props : null;
  const view = stage?.body.kind;
  const digits = versions ? numbered(versions) : [];
  const top = digits.at(-1)?.version ?? null;
  return {
    scope: PANEL_SCOPE,
    title: "In the floating panel",
    stands: "around",
    rows: [
      ...(view === "menu"
        ? [
            {
              command: "panel.floating.menu.find",
              title: "search the menu",
              keys: ["/"],
              does: "runs" as const,
            },
          ]
        : view === "threads"
          ? [
              {
                command: "panel.floating.threads.find",
                title: "find a thread",
                keys: ["/"],
                does: "runs" as const,
              },
            ]
          : []),
      ...WALK_ROWS.map((row) => ({ ...row, does: there(inList) })),
      {
        command: "panel.floating.tabs",
        title: "move through the tabs",
        description: `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`,
        keys: ["ArrowLeft", "ArrowRight"],
        does: there(atTabs),
        travels: true,
      },
      {
        command: "panel.floating.versions.column",
        title: "switch between version and Compare",
        keys: ["ArrowLeft", "ArrowRight"],
        does: there(column),
        travels: true,
      },
      ...(versions
        ? [
            {
              command: VERSIONS_PICK,
              title: "show version",
              keys: digits.map(({ version }) => String(version)),
              label: top !== null && top > 1 ? `1–${top}` : "1",
              does: there(digits.length > 0),
              // Each digit names its version, so `?` lists the keys alone.
              listed: "keys" as const,
            },
            {
              command: LATEST_VERSION_COMMAND,
              title: "latest version",
              keys: ["l"],
              does: there(versions.latest),
            },
            {
              command: VERSIONS_COMPARE_COMMAND,
              title: "compare",
              keys: ["v"],
              does: there(Boolean(comparedRow(versions, focus)?.comparable)),
            },
          ]
        : []),
    ],
  };
};

// What a press of one of the panel's own keys sends: the message the control it stands for
// sends, as a version's row or its Compare does when clicked, or nothing where what it
// names has gone since the keys were read.
const panelPressed =
  (props: FloatingPanelProps, { focus }: FloatingPanelModel) =>
  ({
    command,
    binding,
  }: {
    command: string;
    binding: string | null;
  }): FloatingPanelMessage | undefined => {
    const arrows = ListNavigation.arrowKeys("horizontal", focus.rtl);
    const walk = WALK_ROWS.find((row) => row.command === command);
    if (walk?.keys[0])
      return FloatingPanelMessage.Walked({ binding: walk.keys[0], from: focus.row });
    const versions =
      props.stage?.body.kind === "versions" ? props.stage.body.props : null;
    switch (command) {
      case "panel.floating.tabs":
      case "panel.floating.search.tabs":
        return FloatingPanelMessage.SteppedTab({
          direction: binding === arrows.previous ? -1 : 1,
          fromTab: command === "panel.floating.tabs" ? focus.tab : null,
        });
      case "panel.floating.versions.column":
        return focus.row === null
          ? undefined
          : FloatingPanelMessage.SwitchedVersionColumn({
              direction: binding === arrows.next ? "forward" : "back",
              from: focus.row,
            });
      case "panel.floating.search.step":
        return FloatingPanelMessage.SteppedSearch({
          direction: binding === "ArrowUp" ? -1 : 1,
        });
      case "panel.floating.menu.find":
      case "panel.floating.threads.find":
        return FloatingPanelMessage.Found();
      case LATEST_VERSION_COMMAND:
        return onVersionsEvent(VersionsListEvents.RequestedLatest());
      case VERSIONS_COMPARE_COMMAND: {
        const row = versions && comparedRow(versions, focus);
        return row?.comparable
          ? onVersionsEvent(
              VersionsListEvents.RequestedCompare({ version: row.version }),
            )
          : undefined;
      }
      case VERSIONS_PICK: {
        const row = versions?.rows.find(({ version }) => String(version) === binding);
        return row
          ? onVersionsEvent(
              VersionsListEvents.RequestedShow({
                version: row.version,
                current: row.current,
                active: row.active,
              }),
            )
          : undefined;
      }
    }
    return undefined;
  };

// Binds view-scoped setup (thread parts, reading region, foot scroll, resize fit, and
// `opening.drawn`) to the view element's mount lifetime.
export const PresentView = Mount.make(
  "FloatingPanel.presentView",
  {
    args: {
      mountView: Schema.NullOr(MountViewSchema),
    },
    beforeCommit: true,
  },
  (
    view: HTMLElement,
    args: {
      mountView: ((view: HTMLElement) => () => void) | null;
    },
  ) => {
    const unmount = args.mountView?.(view) ?? null;
    return Effect.never.pipe(
      Effect.ensuring(
        Effect.sync(() => {
          unmount?.();
        }),
      ),
      Effect.as(Component.noop),
    );
  },
);

// Owns the floating panel's roving `tabindex`, its one writer across commits and focus
// moves, so a step's landing (`LandOnStop`) roves the stop as the user lands on it.
// The stop is held by its walk key rather than its node, so a row drawn afresh under the
// same key, as an On Me card that moves to another group is, keeps the stop before focus
// follows it there. Where focus stands outside the list, the stop stands on the row the
// Model names (`walkTo`) while it is drawn, as a press of Threads' notice leaves it.
export const PanelWalk = Mount.make(
  "FloatingPanel.walk",
  {
    args: {
      openingKey: Schema.NullOr(Schema.String),
      walkable: Schema.Boolean,
      rovingKeys: Schema.Array(Schema.String),
      defaultAtKey: Schema.NullOr(Schema.String),
      walkTo: Schema.NullOr(Schema.String),
    },
  },
  (
    card: HTMLElement,
    args: {
      openingKey: string | null;
      walkable: boolean;
      rovingKeys: readonly string[];
      defaultAtKey: string | null;
      walkTo: string | null;
    },
    changes: Stream.Stream<{
      openingKey: string | null;
      walkable: boolean;
      rovingKeys: readonly string[];
      defaultAtKey: string | null;
      walkTo: string | null;
    }>,
  ) =>
    Effect.gen(function* () {
      let stopKey: string | undefined;
      let walkable = args.walkable;
      const roveTo = (listed: readonly HTMLElement[], stop: HTMLElement) => {
        stopKey = stop.dataset.lfWalkKey;
        rove(listed, stop);
      };
      const roveElements = () => {
        const viewEl = card.querySelector<HTMLElement>(".lf-fp-view");
        return viewEl
          ? [...viewEl.querySelectorAll<HTMLElement>("[data-lf-walk-key]")]
          : [];
      };
      // A draw that removed the stop row with the user on it left their focus on the
      // body. The panel's hold puts them on a neighbouring row once the draw commits,
      // and `onCurrentLocation` roves the stop there, so the walk leaves the stop to
      // that landing rather than lending it to a row the user won't land on.
      const droppedFromStop = () => {
        if (stopKey === undefined || !focusLost(readAtom)) return false;
        const last = getLastLocation();
        return isHTML(last) && last.dataset.lfWalkKey === stopKey && !drawn(last);
      };
      const syncRove = (walkTo: string | null, defaultAtKey: string | null) => {
        const listed = roveElements();
        if (!listed.length) return;
        if (!walkable) {
          stopKey = undefined;
          rove(listed, null);
          return;
        }
        const kept =
          listed.find((el) => el === focused(readAtom)) ??
          (walkTo !== null
            ? listed.find((el) => el.dataset.lfWalkKey === walkTo)
            : undefined) ??
          (stopKey !== undefined
            ? listed.find((el) => el.dataset.lfWalkKey === stopKey)
            : undefined);
        if (!kept && droppedFromStop()) return;
        const stop =
          kept ??
          (defaultAtKey !== null
            ? listed.find((el) => el.dataset.lfWalkKey === defaultAtKey)
            : undefined) ??
          listed[0];
        if (stop) roveTo(listed, stop);
      };
      const stopLocation = onCurrentLocation((node) => {
        if (
          !walkable ||
          !isHTML(node) ||
          node.dataset.lfWalkKey === undefined ||
          !card.contains(node)
        )
          return;
        const listed = roveElements();
        if (listed.includes(node)) roveTo(listed, node);
      });
      yield* Effect.addFinalizer(() => Effect.sync(() => stopLocation()));
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          walkable = next.walkable;
          syncRove(next.walkTo, next.defaultAtKey);
        }),
      );
      return Component.noop;
    }),
);

// A step of the list walk lands on the row it names, and the stop roves to it as the
// user lands there (`PanelWalk`). The panel's rows name their places to a screen reader
// themselves, so the landing says no position and ends any walk standing
// (records/walk-position.js, `landOn`).
const LandOnStop = Command.make(
  "FloatingPanel.landOnStop",
  { args: { key: Schema.String } },
  ({ key }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const stop = Option.getOrNull(yield* refs.lookup(PanelRowAnyRef.at(key)));
      if (stop)
        landOn(stop, { id: "panel.floating.rows", noun: "Row", position: () => null });
      return Component.noop;
    }),
);

// What the panel's search field names of the drawn panel: whether Menu or Threads search
// holds it, and the match the combobox names.
const SearchFacts = {
  listSearching: Schema.Boolean,
  activeKey: Schema.NullOr(Schema.String),
};
type SearchFacts = Schema.Struct.Type<typeof SearchFacts>;

// Keeps field keys on the panel's native search input and names, while Menu or Threads
// search holds it, the option the combobox stands on (`ariaControlsElements` +
// `ariaActiveDescendantElement`, with `aria-selected` drawn declaratively by
// `menuView`/`threadsListView`), so typing keeps refining live while focus stays in the
// input. Its keys are `searchScope`'s.
export const PanelSearchField = Mount.makeStream(
  "FloatingPanel.searchField",
  { args: SearchFacts },
  (input: HTMLInputElement, _args: SearchFacts, changes: Stream.Stream<SearchFacts>) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        asSearchField(input);
        // The option the field names and the list it controls, as each draw tells it.
        const describe = (next: SearchFacts) =>
          Effect.gen(function* () {
            const row =
              next.listSearching && next.activeKey !== null
                ? Option.getOrNull(
                    yield* refs.lookup(PanelRowAnyRef.at(next.activeKey)),
                  )
                : null;
            if (input.ariaActiveDescendantElement !== row)
              input.ariaActiveDescendantElement = row;
            const controls = next.listSearching
              ? Option.getOrNull(yield* refs.lookup(ListboxRef))
              : null;
            if ((input.ariaControlsElements?.[0] ?? null) !== controls)
              input.ariaControlsElements = controls ? [controls] : null;
          });
        return changes.pipe(
          Stream.tap(describe),
          Stream.ensuring(
            Effect.sync(() => {
              if (input.ariaActiveDescendantElement !== null)
                input.ariaActiveDescendantElement = null;
              if (input.ariaControlsElements !== null)
                input.ariaControlsElements = null;
            }),
          ),
          Stream.drain,
        );
      }),
    ),
);

// The search field's keys while Menu or Threads search holds it, ahead of what the field
// keeps for its words: ArrowDown and ArrowUp choose a match, and, while the field is
// empty, ArrowLeft and ArrowRight turn the panel's tabs. Enter, which presses the match
// the combobox names, is the field's own key (`FloatingPanelView`), as Enter in the
// command reference's search is, since the row it presses says which command ran.
const SEARCH_SCOPE = "panel.search";
const searchScope = (
  { searchMode, query, controls }: FloatingPanelProps,
  optionKeys: readonly string[],
): KeyScope | null =>
  isListSearch(searchMode)
    ? {
        scope: SEARCH_SCOPE,
        title: "In the panel's search",
        stands: "around",
        rows: [
          {
            command: "panel.floating.search.step",
            title: "choose match",
            keys: ["ArrowDown", "ArrowUp"],
            does: there(optionKeys.length > 0),
            repeat: true,
            travels: true,
          },
          {
            command: "panel.floating.search.tabs",
            title: "move through the tabs",
            keys: ["ArrowLeft", "ArrowRight"],
            does: there(Boolean(controls?.tabs.length) && query === ""),
            travels: true,
          },
        ],
      }
    : null;

const viewCloseButton = (h: H, unoffered: boolean) =>
  actionPress(
    h,
    "symbol",
    "lf-fp-exit lf-fp-close",
    "Close",
    { action: "close", key: "close" },
    (press) =>
      press
        .attr("data-lf-carry", "close")
        .attr("data-lf-unoffered", unoffered ? "" : undefined)
        .on("mousedown", () => undefined, keepsFocus)
        .on("click", emit(FloatingPanelEvents.PressedClose())),
  );

const headView = (h: H, head: PanelHeadProps, expanded: boolean) => {
  const hasThreadPresses = head.threadKey !== null;
  const showAux = hasThreadPresses || head.showClose;
  const onPage = head.onPage;
  return [
    h.div
      .key("name")
      .class("lf-fp-name")
      .children(
        head.backLabel !== null
          ? actionPress(
              h,
              "symbol",
              "lf-fp-back",
              head.backLabel,
              { action: "back", key: "back" },
              (press) => press.on("click", emit(FloatingPanelEvents.PressedBack())),
            )
          : null,
        h.h2
          .key("title")
          .class(head.quiet ? "lf-fp-title lf-quiet" : "lf-fp-title")
          .children(
            head.threadHeading ? viewHeadingNodes(h, head.threadHeading) : [head.title],
          ),
        head.threadKey !== null
          ? h.span
              .key("facts")
              .class("lf-fp-facts")
              .children(
                head.threadHead?.news
                  ? headNewsView(
                      h,
                      head.threadHead.news,
                      FloatingPanelMessage.AskedOfThread({ command: "thread.news" }),
                      { key: `news:${head.threadKey}` },
                    )
                  : null,
              )
          : null,
      ),
    showAux
      ? h.div
          .key("aux")
          .class(
            head.threadKey === null ? "lf-fp-aux" : "lf-fp-aux lf-fp-thread-controls",
          )
          .children(
            head.threadKey !== null
              ? nextUnreadView(
                  h,
                  head.threadHead?.unread ?? null,
                  emit(
                    FloatingPanelEvents.PressedNextUnread({ thread: head.threadKey }),
                  ),
                  `unread:${head.threadKey}`,
                )
              : null,
            head.threadKey !== null && onPage !== null
              ? actionPress(
                  h,
                  "symbol",
                  onPage.inMessage ? "lf-fp-on-page" : "lf-fp-on-page lf-thread-move",
                  onPage.inMessage ? "Show in message" : undefined,
                  {
                    action: onPage.inMessage ? "show" : "show-on-page",
                    key: "on-page",
                    detail: [onPage.says],
                  },
                  (press) =>
                    press
                      .attr("data-lf-carry", "show")
                      .on("click", emit(FloatingPanelEvents.PressedShowOnPage())),
                )
              : null,
            head.threadKey !== null
              ? actionPress(
                  h,
                  "symbol",
                  "lf-fp-head-expand",
                  undefined,
                  {
                    action: expanded ? "collapse" : "expand",
                    key: "head-expand",
                  },
                  (press) =>
                    press
                      .attr("data-lf-carry", "expand")
                      .attr("aria-pressed", expanded ? "true" : "false")
                      .on("mousedown", () => undefined, keepsFocus)
                      .on("click", emit(FloatingPanelEvents.ToggledExpand())),
                )
              : null,
            head.threadHead?.resolution
              ? Resolution(h, {
                  key: `resolution:${head.threadKey}`,
                  props: {
                    at: { scope: PANEL_THREAD_SCOPE, of: head.threadId ?? undefined },
                    reopen: head.threadHead.resolution.reopen,
                    label: head.threadHead.resolution.label,
                  },
                  onEmit: {
                    Pressed: () =>
                      FloatingPanelMessage.AskedOfThread({
                        command: head.threadHead?.resolution?.reopen
                          ? "thread.resolution.reopen"
                          : "thread.resolution.resolve",
                      }),
                  },
                })
              : null,
            head.showClose ? viewCloseButton(h, head.closeUnoffered) : null,
          )
      : null,
  ];
};

const stageView = (
  h: H,
  stage: PanelStageProps,
  callbacks: PanelCallbacks | null,
  selection: { readonly mode: string; readonly selectedKey: string | null },
  regions: Component.Headless.Parts<typeof ReadingRegions>,
) => {
  const { body } = stage;
  // Each view scrolls a reading region of its own (readings/reading-regions.js), so a
  // landing inside it scrolls the view rather than the page beneath the fixed panel.
  const base = regions
    .region(h.div.key(stage.openingKey), { name: "panel-view" })
    .ref(ViewRef)
    .class("lf-fp-view")
    .attr("tabindex", "-1")
    .attr("data-lf-focus-face", stage.route === "thread" ? undefined : "control")
    .attr("data-lf-route", stage.route)
    .attr("data-lf-thread", stage.threadId ?? undefined)
    .attr("data-lf-thread-view", stage.threadId !== null ? "" : undefined)
    .attr(
      KEY_SCOPE,
      stage.threadId !== null
        ? drawingScopes(PANEL_THREAD_SCOPES, stage.question)
        : undefined,
    )
    .attr("data-lf-rises", stage.rises ? "" : undefined)
    .onMount(
      PresentView({
        mountView: callbacks?.mountView ?? null,
      }),
    );
  if (body.kind === "errors")
    return base.children(errorsListView(h, body.props, onErrorsEvent));
  if (body.kind === "versions")
    return base.children(versionsListView(h, body.props, onVersionsEvent));
  if (body.kind === "menu")
    return base.children(
      menuView(h, body.props, onMenuEvent, {
        combobox: selection.mode === "menu",
        selectedKey: selection.mode === "menu" ? selection.selectedKey : null,
      }),
    );
  if (body.kind === "threads")
    return base.children(
      threadsListView(h, body.props, onThreadsEvent, {
        combobox: selection.mode === "threads",
        selectedKey: selection.mode === "threads" ? selection.selectedKey : null,
      }),
    );
  if (body.kind === "on-list")
    return base.children(
      onListView(h, body.props, onOnListEvent, callbacks?.partCommands ?? null),
    );
  // The thread's card, as every surface draws one, which this view scrolls and whose
  // head and reply box it draws apart (records/thread/card.ts, `PanelThread`).
  return base.children(
    h.div
      .key(`thread:${body.threadKey}`)
      .class("lf-fp-messages")
      .attr("data-lf-reflow", "append")
      .children(
        ThreadCard(h, {
          key: body.threadKey,
          props: { thread: body.threadKey, surface: "panel", folded: false },
          onEmit: (event: ThreadCardEvents) =>
            event._tag === "OfferedUnread"
              ? FloatingPanelMessage.OfferedUnread()
              : undefined,
        }),
      ),
  );
};

const controlsView = (h: H, controls: PanelControlsProps) => {
  const { aux } = controls;
  return [
    h.div
      .key("crumb")
      .class("lf-fp-crumb")
      .children(
        h.div
          .class("lf-fp-filters")
          .pipe(asReadingRegion({ name: "" }))
          .attr("role", "group")
          .attr("aria-label", "Show")
          .children(
            controls.tabs.map((tab) =>
              actionPress(
                h,
                "word",
                "lf-fp-tab",
                undefined,
                { key: `tab:${tab.id}`, name: tab.label },
                (press) =>
                  press
                    .ref(TabRef.at(tab.id))
                    .attr("data-lf-tab", tab.id)
                    .attr("aria-pressed", tab.current ? "true" : "false")
                    .attr("data-lf-command", tab.command ?? undefined)
                    .on("click", emit(FloatingPanelEvents.PressedTab({ tab: tab.id })))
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
                    ),
              ),
            ),
          ),
      ),
    h.div
      .key("aux")
      .class("lf-fp-aux")
      .children(
        aux === null
          ? null
          : aux.kind === "find"
            ? actionPress(
                h,
                "symbol",
                "",
                "Find a thread or message",
                { action: "find", key: "find" },
                (press) =>
                  press
                    .attr("aria-pressed", aux.pressed ? "true" : "false")
                    .attr(
                      "data-lf-command",
                      aux.pressed ? undefined : "panel.floating.threads.find",
                    )
                    .on("click", FloatingPanelMessage.ToggledFind()),
              )
            : (() => {
                const chooser = aux;
                return h.span
                  .key("chooser")
                  .class("lf-fp-chooser")
                  .attr("data-lf-focus-face", "")
                  .attr("title", `${chooser.label}: ${chooser.currentName}`)
                  .children(
                    actionSvg(h, "arrange", "lf-action-icon"),
                    h.select
                      .attr("aria-label", chooser.label)
                      .attr("data-lf-focus-face", "control")
                      .value(chooser.current)
                      .on("change", ({ value }) =>
                        emit(FloatingPanelEvents.SelectedArrangement({ value })),
                      )
                      .children(
                        chooser.options.map((option) =>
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
};

const modeContent = (h: H, mode: PanelModeProps | null) => {
  if (mode === null) return [];
  if (mode.kind === "search")
    return [
      h.span.key("word").class("lf-fp-mode-word").children("Search "),
      iconSvg(h, "search", "lf-fp-mode-icon").key("icon"),
      h.span.key("scope").children(mode.scope),
    ];
  return [mode.text];
};

// Each search slice publishes its matches once. Only the status needs to draw when
// another slice arrives, even when the panel holds a long list above the field.
export const PageMatchCount = Html.component({
  name: "PageMatchCount",
  props: Schema.Struct({}),
  model: Schema.Null,
  message: Schema.Never,
  reads: { search: PageSearch },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const { query, matches, active, finding } = h.reads.search;
    const landing = finding && active < 0;
    const position = `${matches.length ? active + 1 : 0} of ${matches.length}`;
    const label = landing
      ? "Searching"
      : matches.length
        ? `Match ${position}${finding ? " so far" : ""}`
        : "No matches";
    return h.span
      .class("lf-page-search-status")
      .attr("role", "status")
      .attr("aria-label", query ? label : undefined)
      .attr("aria-busy", query && finding ? "true" : undefined)
      .children(query ? (landing ? "…" : position) : "");
  },
});

// The page search's steps back and ahead, each the press of the picker's row for it
// (annotations/composing/select-mode.js, `PressPicker`), as `Shift+Tab` and `Tab` step
// in the search's field. They stand disabled while no search answers a step
// (`SearchSteps`).
const STEPS = [
  { action: "previous-match", command: "page.search.match.previous" },
  { action: "next-match", command: "page.search.match.next" },
] as const;
const PageMatchStepMessage = UiSchema.TaggedEnum({
  Stepped: { command: Schema.String },
});
export const PageMatchSteps = Html.component({
  name: "PageMatchSteps",
  props: Schema.Struct({}),
  model: Schema.Null,
  message: PageMatchStepMessage,
  reads: { stands: SearchSteps },
}).make({
  init: () => null,
  update: {
    Stepped: ($, { command }) => $.run(PressPicker.make({ command, binding: null })),
  },
  view: (h) => {
    const { stands } = h.reads;
    return contents(
      h,
      STEPS.map(({ action, command }) =>
        actionPress(
          h,
          "symbol",
          `lf-page-search-step lf-fp-${action}`,
          undefined,
          { action, key: action },
          (press) =>
            press
              .attr("tabindex", "-1")
              .attr("aria-disabled", stands ? undefined : "true")
              .on("mousedown", () => undefined, keepsFocus)
              .on("click", PageMatchStepMessage.Stepped({ command })),
        ),
      ),
    );
  },
});

// What waits and the page's status in the Leaf icon's tooltip, as they read when the tooltip
// opened: the status's ages go on with the clock, and words that changed under a resting
// pointer would move there.
const LeafSays = Html.component({
  name: "leaf/LeafSays",
  props: LeafSaysProps,
  model: LeafSaysProps,
  message: Schema.Never,
  restore: false,
}).make({
  init: ($) => $.props,
  update: {},
  view: (h, { counts, status, observeFeedback }) =>
    contents(
      h,
      tooltipFace(h, {
        detail: [
          counts,
          status && h.span.children(statusNodes(h, status, observeFeedback)),
        ],
      }),
    ),
});

// The row standing for the thread `key` in the list the stage shows: its own row in
// Threads, or the On card or line asking a message of it.
const threadStop = (stage: PanelStageProps, key: string): string | null => {
  const { body } = stage;
  if (body.kind === "threads")
    return threadsWalkStops(body.props).stops.includes(key) ? key : null;
  if (body.kind !== "on-list" || body.props.kind !== "list") return null;
  for (const group of body.props.groups)
    for (const item of group.items)
      if ("card" in item && item.message?.threadKey === key)
        return `${item.card ? "card" : "line"}:${item.key}`;
  return null;
};

// The view hears the acts while it stands.
const HearSearchAsks = Subscription.make("FloatingPanel.searchAsks", [], () =>
  Stream.map(pageSearchAsked, () => FloatingPanelMessage.SearchAsked()),
);
// The page search's field emptied as the search is asked for again.
const ClearSearch = Command.make("FloatingPanel.clearSearch", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const input = Option.getOrNull(yield* refs.lookup(SearchRef));
    if (input) input.value = "";
    return Component.noop;
  }),
);
const HearActs = Subscription.make("FloatingPanel.acts", [], () =>
  Stream.unwrap(
    Effect.map(PanelActs, ({ acts }) =>
      Stream.map(acts, (act) => FloatingPanelMessage.Acted({ act })),
    ),
  ),
);

// The stop standing for the row `key` names in the list the stage shows: the stop
// itself, or the On card or line of the item it names.
const rowStop = (stage: PanelStageProps, stops: readonly string[], key: string) =>
  stops.includes(key)
    ? key
    : stage.body.kind === "on-list"
      ? (stops.find((stop) => stop === `card:${key}` || stop === `line:${key}`) ?? null)
      : null;

// The way back returns the user to the list as they left it (`PanelEntry.back`): on the
// row they stood on, the list scrolled so that row stands where it stood, as far as the
// list's ends allow, so a row news moved stays in sight; without that row, the list
// scrolled as far as they left it and the user on the row leading to the view they come
// back from, brought into view where none of it shows; without either, on the list
// itself. A list search returns them to its field, or to the list under a coarse
// pointer, the rows placed as they left them. They land as returning, as readers of the
// user's place tell apart (dom/focus.js, `focusDestination`).
const ReturnTo = Command.make(
  "FloatingPanel.returnTo",
  {
    args: {
      to: Schema.String,
      stood: Schema.NullOr(Schema.String),
      row: Schema.NullOr(Schema.String),
      rowTop: Schema.NullOr(Schema.Number),
      scroll: Schema.NullOr(Schema.Number),
    },
  },
  ({ to, stood, row: rowKey, rowTop, scroll }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const found = <N extends Element>(ref: Renderer.Ref<N>) =>
        Effect.map(refs.lookup(ref), Option.getOrNull);
      const view = yield* found(ViewRef);
      const row = rowKey === null ? null : yield* found(PanelRowAnyRef.at(rowKey));
      const at = to === "search" ? yield* found(SearchRef) : to === "view" ? view : row;
      if (at) focusDestination(at, "return");
      if (!view) return Component.noop;
      const stoodRow = stood === null ? null : yield* found(PanelRowAnyRef.at(stood));
      const moved =
        stoodRow?.isConnected && rowTop !== null
          ? contentTop(stoodRow, view) - rowTop
          : 0;
      if (scroll !== null) moveScrollerBy(view, scroll + moved - view.scrollTop);
      if (
        row &&
        row !== stoodRow &&
        row.isConnected &&
        !overlaps(row.getBoundingClientRect(), view.getBoundingClientRect())
      )
        scrollIntoView(row, { block: "nearest", within: view, kept: true });
      return Component.noop;
    }),
);

// The page's field, where the panel's field stands for the page.
const LandInPageField = Command.make("FloatingPanel.landInPageField", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const editors = Option.getOrNull(yield* refs.lookup(EditorsRef));
    const input = editors?.querySelector(`.lf-fp-box ${TEXT_FIELD}`) ?? null;
    if (input) focusDestination(input, "move");
    return Component.noop;
  }),
);
// The line of On's item `key` folded back from its card, where the user is handed back,
// as returning (dom/focus.js, `focusDestination`).
const LandOnLine = Command.make(
  "FloatingPanel.landOnLine",
  { args: { key: Schema.String } },
  ({ key }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const line = Option.getOrNull(
        yield* refs.lookup(PanelRowAnyRef.at(`line:${key}`)),
      );
      if (line) focusDestination(line, "return");
      return Component.noop;
    }),
);

const returned = (
  stage: PanelStageProps,
  searchMode: string,
  entry: Pick<NonNullable<PanelStageProps["entry"]>, "coarse" | "stood">,
  back: NonNullable<NonNullable<PanelStageProps["entry"]>["back"]>,
) => {
  // The rows the walk roves, a search's matches and a column's controls among them.
  const { rovingKeys } = panelWalkModel(stage, searchMode);
  const stood = back.row === null ? null : rowStop(stage, rovingKeys, back.row);
  const row =
    stood ??
    (back.left !== null ? rowStop(stage, rovingKeys, back.left) : null) ??
    (entry.stood !== null ? threadStop(stage, entry.stood) : null);
  const to = isListSearch(searchMode)
    ? entry.coarse
      ? "view"
      : "search"
    : (row ?? "view");
  return ReturnTo.make({ to, stood, row, rowTop: back.rowTop, scroll: back.scroll });
};

// Where a list the user entered lands them (`PanelStageProps.entry`), and the row it
// brings into view: a list search on its field, or under a coarse pointer, which
// reads before the keyboard rises, on the list itself; else on the row of the thread
// the user stood in, as `g T` from a thread does; else, entered by a pointer, on the
// list itself, its declared row brought into view; else on the row the list declares,
// else its first row that is no fold's heading, else on the list itself. A fold's
// heading is never a landing: a list holding only what was put away holds focus itself.
const entered = (
  stage: PanelStageProps,
  searchMode: string,
): { at: "search" | "view" | "control" | string; reveal: string | null } | null => {
  const { entry } = stage;
  if (!entry) return null;
  if (isListSearch(searchMode))
    return { at: entry.coarse ? "view" : "search", reveal: null };
  const { stops, defaultAtKey } = panelWalkModel(stage, searchMode);
  const stood = entry.stood !== null ? threadStop(stage, entry.stood) : null;
  if (stood) return { at: stood, reveal: stood };
  if (entry.press) return { at: "view", reveal: defaultAtKey };
  const row = defaultAtKey ?? stops.find((key) => !key.startsWith("group:")) ?? null;
  return row
    ? { at: row, reveal: row }
    : { at: stops.length ? "view" : "control", reveal: null };
};

// A list holding no rows, as Errors' does, lands a key on its first control, which no
// ref names, else on the list itself.
// A press of the open thread's resolution, Reopen where `reopen`, as its head line or the
// reply field's end takes it (records/thread/card.ts, `ResolutionPress`), whose gesture
// the view lands once it has drawn it (`Resolving`); null with no open thread.
const resolutionPress = (props: FloatingPanelProps, reopen: boolean) => {
  const { threadId = null, threadKey = null } = props.head ?? {};
  return threadId === null || threadKey === null
    ? null
    : ResolutionPress.make({
        key: threadKey,
        id: threadId,
        reopen,
        surface: PANEL,
      }).pipe(
        Command.map((attempt) =>
          attempt === null
            ? Component.noop
            : FloatingPanelMessage.Resolving({ attempt }),
        ),
      );
};

const LandOnFirstControl = Command.make("FloatingPanel.landOnFirstControl", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const view = Option.getOrNull(yield* refs.lookup(ViewRef));
    const at = view?.querySelector<HTMLElement>("button, input") ?? view;
    if (at) focusDestination(at, "move");
    return Component.noop;
  }),
);

/** Settles Threads' list at a press of its notice: the rows it holds come into the list,
 *  and where every one of them joined Resolved (`inResolved`), Resolved unfolds to show
 *  them (panel/threads-controller.js, `settle`). The panel's host provides it beside the
 *  view's other services (panel/panel.js). */
export class SettleThreads extends Command.Service<SettleThreads>()(
  "FloatingPanel.settleThreads",
  { args: { inResolved: Schema.Boolean } },
) {}

// A press of Threads' notice that carries the user into the list while a search holds
// it lands them in the search's field, or under a coarse pointer, which reads before the
// keyboard rises, on the list itself, as entering a list search does (`entered`).
const LandInListSearch = Command.make("FloatingPanel.landInListSearch", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const at = coarsePointer.matches
      ? Option.getOrNull(yield* refs.lookup(ViewRef))
      : Option.getOrNull(yield* refs.lookup(SearchRef));
    if (at) focusDestination(at, "move");
    return Component.noop;
  }),
);

// Whether Threads' search is open where Threads stands, as its find press says, else
// null where Threads doesn't stand. Only the search opening where Threads stood answers
// the view's own `/` or press; Threads arriving with its search open lands as a list
// entered does (`entered`), or nowhere, as for a live sample's host.
const threadsSearching = ({ controls }: FloatingPanelProps) =>
  controls?.aux?.kind === "find" ? controls.aux.pressed : null;
const currentTab = ({ controls }: FloatingPanelProps) =>
  controls?.tabs.find((tab) => tab.current)?.id ?? null;
const revealTab = (tab: TabId) =>
  HtmlCommand.scrollIntoView(TabRef.at(tab), noop, { block: "nearest" });

export const ActiveLeaf = Mount.make(
  "FloatingPanel.leaf",
  { args: { seated: Schema.Boolean } },
  (button: HTMLElement, { seated }: { seated: boolean }) =>
    Effect.acquireRelease(
      Effect.sync(() => attachPanelLeaf(button, seated)),
      (stop) => Effect.sync(stop),
    ).pipe(Effect.as(Component.noop)),
);

/** The panel's `.lf-fp-leaf` button, shared between `<leaf-floating-panel>` (when no
 *  `<lf-leaf-icon>` is visible) and the active `<lf-leaf-icon>` (`panel.ts`). */
export function panelLeafView<Msg>(
  h: Html.H<Msg>,
  {
    leaf,
    badges,
    seated = false,
    unfocused = false,
    onPress,
  }: {
    leaf: FloatingPanelProps["leaf"];
    badges: FloatingPanelProps["badges"];
    seated?: boolean;
    unfocused?: boolean;
    onPress: Msg;
  },
) {
  // The Leaf icon names `o`, the page's key that presses it, where that key runs it
  // (`aria-keyshortcuts`), and so does its tooltip.
  return ScopeKeys(h, {
    key: "leaf-keys",
    props: { scope: "page" },
    view: (keys: ScopeKeysParts) =>
      actionPress(
        h,
        "symbol",
        "lf-fp-leaf",
        leaf.name,
        {
          action: "menu",
          key: "leaf",
          // The panel opens over or under its seat, where the kit's own side would
          // stand the tooltip on it.
          side: seated && leaf.expanded ? "inline-end" : undefined,
          name: leaf.says?.name ?? "",
          face:
            leaf.says &&
            LeafSays(h, {
              props: {
                counts: leaf.says.counts,
                status: leaf.says.status,
                observeFeedback: leaf.says.observeFeedback,
              },
            }),
          disabled: leaf.says === null,
        },
        (press) =>
          keys.control(
            press
              .onMount(ActiveLeaf({ seated }))
              .attr("data-lf-tone", leaf.tone || undefined)
              .attr("data-lf-cleared", badges.cleared ? "" : undefined)
              .attr("data-lf-seated", seated ? "" : undefined)
              .attr("data-lf-unfocused", seated && unfocused ? "" : undefined)
              .attr(KEY_SCOPE, seated ? PANEL_SCOPE : undefined)
              .attr(
                "aria-expanded",
                leaf.expanded === null ? undefined : leaf.expanded ? "true" : "false",
              )
              .on("click", () => onPress)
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
                      .attr(
                        "data-lf-shown",
                        badges.onUser > 0 || badges.cleared ? "" : undefined,
                      )
                      .children(
                        badges.onUser > 0
                          ? String(badges.onUser)
                          : badges.cleared
                            ? iconSvg(h, "check", "lf-action-icon")
                            : undefined,
                      ),
                  ),
              ),
            LEAF,
          ),
      ),
  });
}

export const landing = (props: FloatingPanelProps) => ({
  entry: props.stage?.entry ?? null,
  searching: threadsSearching(props),
  tab: currentTab(props),
});
export const FloatingPanelView = (
  panel: UiAtom.Shared<"FloatingPanel.reading", FloatingPanelProps>,
) =>
  Html.component({
    name: "FloatingPanelView",
    props: Schema.Struct({
      entry: Schema.NullOr(
        Schema.Struct({
          at: Schema.String,
          press: Schema.Boolean,
          coarse: Schema.Boolean,
          stood: Schema.NullOr(Schema.String),
          back: Schema.NullOr(
            Schema.Struct({
              row: Schema.NullOr(Schema.String),
              left: Schema.NullOr(Schema.String),
              rowTop: Schema.NullOr(Schema.Number),
              scroll: Schema.NullOr(Schema.Number),
            }),
          ),
        }),
      ),

      searching: Schema.NullOr(Schema.Boolean),
      tab: Schema.NullOr(TabId),
    }),
    model: FloatingPanelModel,
    message: FloatingPanelMessage,
    events: FloatingPanelEvents,
    reads: {
      panel,
      // The keys that run the panel's own commands now, which it names to assistive
      // technology (`aria-keyshortcuts`), as its search field names its own (`ScopeKeys`).
      panelKeys: { provider: ScopeBindings, select: () => ({ scope: PANEL_SCOPE }) },
      comment: CommentSeat,
      seat: PanelSeat,
    },
  }).make({
    init: () => ({ searchSelection: null, focus: NOWHERE, walkTo: null }),
    subscriptions: () => [HearActs, HearSearchAsks],
    // A list the user entered lands them as the draw that shows it commits (`entered`),
    // Threads' search opening where Threads stood lands them in its field (`Found`), and
    // a changed list tab reveals itself inside `.lf-fp-filters` when the strip overflows
    // (`HtmlCommand.focus` never scrolls, `effect-root.ts`).
    onPropsChange: (props, previous) => {
      if (props.entry && !Equal.equals(props.entry, previous.entry))
        return FloatingPanelMessage.Entered();
      if (props.searching && previous.searching === false)
        return FloatingPanelMessage.Found();
      const { tab } = props;
      return tab !== null && tab !== previous.tab
        ? FloatingPanelMessage.ShownTab({ tab })
        : undefined;
    },
    update: {
      // What happened outside the view lands the user where it says (`PanelAct`).
      Acted: ($, { act }) => {
        const { stage, searchMode } = $.reads.panel;
        switch (act._tag) {
          case "PageFieldAsked":
            return stage?.route === "thread" || searchMode
              ? $.model
              : $.run(LandInPageField.make({}));
          case "ItemFolded":
            return $.run(LandOnLine.make({ key: act.key }));
          case "TaskShown":
            return $.run(
              act.press
                ? HtmlCommand.focus(ViewRef, noop)
                : HtmlCommand.focus(PanelRowAnyRef.at(`line:${act.key}`), ({ found }) =>
                    found ? Component.noop : FloatingPanelMessage.Missed(),
                  ),
            );
          case "PutAway":
            return stage && stage.route !== "thread"
              ? $.run(
                  returned(
                    stage,
                    searchMode,
                    { coarse: act.coarse, stood: act.from },
                    {
                      row: act.row,
                      left: null,
                      rowTop: act.rowTop,
                      scroll: act.scroll,
                    },
                  ),
                )
              : $.model;
        }
      },
      // `/` lands in the search field that stands, Menu's or Threads' open one. Threads'
      // search, `/` or its press opens, stands once the panel's answer to the press draws
      // it, and the view lands in its field as that draw commits (`onPropsChange`);
      // closing it hands the user to the list (panel.js, `closeThreadSearch`).
      Found: ($) =>
        $.reads.panel.searchMode
          ? $.run(HtmlCommand.focus(SearchRef, noop))
          : $.emit(FloatingPanelEvents.PressedFind()),
      ToggledFind: ($) => $.emit(FloatingPanelEvents.ToggledFind()),
      ShownTab: ($, { tab }) => $.run(revealTab(tab)),
      Missed: ($) => $.run(HtmlCommand.focus(ViewRef, noop)),
      // A press of Threads' notice settles the list, which then draws the rows it held
      // (`SettleThreads`). The press carries the user into the list where they stood on
      // the notice, or in the list's walk, since the arrows walk from focus there; a press
      // from elsewhere, as a pointer's while the caret is in the field, leaves focus where
      // it is. The view hears the settle's end (`Settled`) once the props that show those
      // rows have reached it.
      PressedJoined: ($) => {
        const notice = $.reads.panel.joinedNotice;
        if (!notice) return $.model;
        const { focus } = $.model;
        const { stops } = panelWalkModel($.reads.panel.stage, $.reads.panel.searchMode);
        const carried = focus.notice || standsInList(stops, focus);
        const { keys, inResolved } = notice;
        return $.run(
          SettleThreads.make({ inResolved }).pipe(
            Command.as(FloatingPanelMessage.Settled({ keys, carried })),
          ),
        );
      },
      // The first row the notice named, in the list's order, comes into sight once the
      // draw that shows it has committed, and the user lands on it where the press carried
      // them into the list, or on the search's field while a search holds the list;
      // otherwise the walk stands on it and focus stays.
      Settled: ($, { keys, carried }) => {
        const stage = $.reads.panel.stage;
        if (stage?.body.kind !== "threads") return $.model;
        const named = new Set(keys);
        const { stops } = threadsWalkStops(stage.body.props);
        const first = stops.find((key) => named.has(key));
        if (first === undefined) return $.model;
        const seen = HtmlCommand.scrollIntoView(PanelRowAnyRef.at(first), noop, {
          block: "nearest",
        });
        if (!carried) return $.evolve({ walkTo: first }).run(seen);
        return $.run(seen).run(
          isListSearch($.reads.panel.searchMode)
            ? LandInListSearch.make({})
            : HtmlCommand.focus(PanelRowAnyRef.at(first), noop),
        );
      },
      Entered: ($) => {
        const stage = $.reads.panel.stage;
        const back = stage?.entry?.back;
        const active = currentTab($.reads.panel);
        const after = active === null ? null : revealTab(active);
        if (stage?.entry && back) {
          const step = $.run(
            returned(stage, $.reads.panel.searchMode, stage.entry, back),
          );
          return after ? step.run(after) : step;
        }
        const landing = stage && entered(stage, $.reads.panel.searchMode);
        if (!landing) return after ? $.run(after) : $.model;
        if (landing.at === "control") {
          const step = $.run(LandOnFirstControl.make({}));
          return after ? step.run(after) : step;
        }
        const focus =
          landing.at === "search"
            ? HtmlCommand.focus(SearchRef, noop)
            : landing.at === "view"
              ? HtmlCommand.focus(ViewRef, noop)
              : HtmlCommand.focus(PanelRowAnyRef.at(landing.at), noop);
        const step =
          landing.reveal === null
            ? $.run(focus)
            : $.run(focus).run(
                HtmlCommand.scrollIntoView(PanelRowAnyRef.at(landing.reveal), noop, {
                  block: "nearest",
                }),
              );
        return after ? step.run(after) : step;
      },
      Emit: ($, { event }) =>
        event._tag === "OnListEvent" && event.event._tag === "PressedPlanOnMe"
          ? $.emit(event).run(HtmlCommand.focus(TabRef.at("user"), noop))
          : $.emit(event),
      // The field is a controlled input bound to `props.query`. Typing changes the
      // query's count (`queryEdit`), which ends the highlighted row's hold, so the update
      // writes no Model: a render here would write the props' earlier words over the
      // letter just typed before the props that carry it arrive.
      // Words typed while the page's search stands are select mode's to find
      // (`SearchPage`); any other search's are the panel's query.
      UpdatedQuery: ($, { value }) =>
        $.reads.panel.searchMode === "page"
          ? $.run(SearchPage.make({ value }))
          : $.emit(FloatingPanelEvents.UpdatedQuery({ value })),
      // The page's search takes the field afresh, its words cleared, and lands the user
      // in it once the draw naming the search has committed.
      SearchAsked: ($) =>
        $.run(ClearSearch.make({})).run(HtmlCommand.focus(SearchRef, noop)),
      Walked: ($, { binding, from }) => {
        const { stops, versionFor } = panelWalkModel(
          $.reads.panel.stage,
          $.reads.panel.searchMode,
        );
        const current = from !== null ? (versionFor.get(from) ?? from) : null;
        const target = walkTarget(stops, current, binding);
        if (target === undefined) return $.model;
        return $.run(LandOnStop.make({ key: target }));
      },
      SwitchedVersionColumn: ($, { direction, from }) => {
        const { compareFor, versionFor } = panelWalkModel(
          $.reads.panel.stage,
          $.reads.panel.searchMode,
        );
        const target =
          direction === "forward" ? compareFor.get(from) : versionFor.get(from);
        if (target === undefined) return $.model;
        return $.run(HtmlCommand.focus(PanelRowAnyRef.at(target), noop));
      },
      SteppedTab: ($, { direction, fromTab }) => {
        const tabs = $.reads.panel.controls?.tabs;
        if (!tabs?.length) return $.model;
        const from = fromTab ?? tabs.find((tab) => tab.current)?.id ?? null;
        if (from === null) return $.model;
        const at = tabs.findIndex((tab) => tab.id === from);
        const to = tabs[ListNavigation.step(at, tabs.length - 1, direction)]?.id;
        if (to === undefined) return $.model;
        const emitted = $.emit(
          FloatingPanelEvents.TurnedTab({ tab: to, fromStrip: fromTab !== null }),
        );
        return fromTab !== null
          ? emitted.run(HtmlCommand.focus(TabRef.at(to), noop))
          : emitted;
      },
      SteppedSearch: ($, { direction }) => {
        if (!isListSearch($.reads.panel.searchMode)) return $.model;
        const stops = searchOptionKeys($.reads.panel.stage, $.reads.panel.searchMode);
        if (!stops.length) return $.model;
        const current = activeSearchKey($.reads.panel, $.model, stops);
        const at = current === null ? -1 : stops.indexOf(current);
        const next = stops[ListNavigation.step(at, stops.length - 1, direction)];
        if (next === undefined) return $.model;
        return $.evolve({
          searchSelection: {
            key: next,
            mode: $.reads.panel.searchMode,
            openingKey: $.reads.panel.stage?.openingKey ?? null,
            queryEdit: $.reads.panel.queryEdit,
          },
        }).run(
          HtmlCommand.scrollIntoView(PanelRowAnyRef.at(next), noop, {
            block: "nearest",
          }),
        );
      },
      Focused: ($, { at }) =>
        Equal.equals(at, $.model.focus)
          ? $.model
          : $.evolve({ focus: () => at, walkTo: null }),
      OpenedMatch: ($, { binding }) => {
        const { stage, searchMode } = $.reads.panel;
        const active = activeSearchKey(
          $.reads.panel,
          $.model,
          searchOptionKeys(stage, searchMode),
        );
        if (active === null) return $.model;
        const row =
          stage?.body.kind === "menu"
            ? stage.body.props.rows.find(({ key }) => key === active)
            : undefined;
        return row?.kind === "control"
          ? $.emit(
              FloatingPanelEvents.MenuEvent({
                event: MenuViewEvents.PressedControl({ key: row.row, binding }),
              }),
            )
          : // Enter in a list's search opens the match the combobox names, as a click on
            // it does. A menu row that runs a page command asks for it with the key, so
            // its owner says the command ran under Enter
            // (`MenuViewEvents.PressedControl`); any other row's click runs no command.
            $.run(Press.make({ ref: PanelRowAnyRef.at(active) }));
      },
      OfferedUnread: ($) => $.emit(FloatingPanelEvents.OfferedUnread()),
      AskedOfThread: ($, { command }) => {
        const { threadHead = null, threadId = null } = $.reads.panel.head ?? {};
        switch (command) {
          case "thread.primary":
            return $.run(EnterReply.make({}));
          case "thread.resolution.already-resolved":
            return $.reads.panel.stage?.threadId
              ? $.run(SayResolved.make({ thread: $.reads.panel.stage.threadId }))
              : $.model;
          case "thread.move":
            return $.emit(FloatingPanelEvents.PressedShowOnPage());
          case "thread.news":
            return threadHead?.news && threadId !== null
              ? $.emit(FloatingPanelEvents.PressedNews({ thread: threadId }))
              : $.model;
          // Resolve or Reopen resolves or reopens the thread as its head line draws it, as a press of
          // a card's resolution does (records/thread/card.ts, `ResolutionPress`).
          default: {
            const press =
              threadHead?.resolution &&
              resolutionPress($.reads.panel, threadHead.resolution.reopen);
            return press ? $.run(press) : $.model;
          }
        }
      },
      PressedReopen: ($) => {
        const press = resolutionPress($.reads.panel, true);
        return press ? $.run(press) : $.model;
      },
      Resolving: ($, { attempt }) => $.run(LandResolution.make({ attempt })),
    },
    view: (h, model) => {
      const props = h.reads.panel;
      const {
        head,
        stage,
        controls,
        expanded,
        searchMode,
        query,
        mode,
        exit,
        leaf,
        badges,
        peek,
        callbacks,
      } = props;
      const headThreadId = head?.threadId ?? null;
      const searchLabel = `Search ${searchMode}`;
      const roomLabel = expanded ? "Less room to write" : "More room to write";
      const walkModel = panelWalkModel(stage, searchMode);
      const menuSearching = searchMode === "menu";
      const listSearching = isListSearch(searchMode);
      const pageSearching = searchMode === "page";
      const optionKeys = searchOptionKeys(stage, searchMode);
      const activeKey = activeSearchKey(props, model, optionKeys);
      const field = h.input
        .ref(SearchRef)
        .attr("type", "search")
        .attr("role", listSearching ? "combobox" : undefined)
        .attr("aria-autocomplete", listSearching ? "list" : undefined)
        .attr("aria-expanded", listSearching ? "true" : undefined)
        .attr("aria-haspopup", listSearching ? "listbox" : undefined)
        .class(
          pageSearching
            ? "lf-fp-search lf-page-search-box lf-search-input"
            : "lf-fp-search lf-search-input",
        )
        .attr("name", pageSearching ? "page-search" : "thread-search")
        .attr("placeholder", props.searchPrompt)
        .attr("data-lf-voice", "leaf")
        .attr("aria-label", pageSearching ? "Search page text" : searchLabel)
        .attr("maxlength", pageSearching ? "160" : undefined)
        .attr("autocomplete", "off")
        .attr("spellcheck", "false")
        .attr(
          "data-lf-command",
          menuSearching
            ? "panel.floating.menu.find"
            : searchMode === "threads"
              ? "panel.floating.threads.find"
              : undefined,
        )
        .on("input", ({ value }) => FloatingPanelMessage.UpdatedQuery({ value }))
        .on(
          "keydown",
          (key) =>
            listSearching &&
            activeKey !== null &&
            key.key === "Enter" &&
            !key.shift &&
            !key.ctrl &&
            !key.alt &&
            !key.meta &&
            !key.composing &&
            !key.repeat
              ? FloatingPanelMessage.OpenedMatch({ binding: "Enter" })
              : undefined,
          { preventDefault: true },
        )
        .attr(KEY_SCOPE, listSearching ? SEARCH_SCOPE : undefined)
        .onMount(PanelSearchField({ listSearching, activeKey }));
      // The picker takes edits as they are typed. Its published search query is trimmed
      // for matching, so writing it back would erase a space before the next word.
      const searchField = ScopeKeys(h, {
        key: "search",
        props: { scope: SEARCH_SCOPE },
        view: (keys) => keys.control(pageSearching ? field : field.value(query)),
      });

      const stageEl = h.div
        .key("stage")
        .class("lf-fp-stage")
        .attr("data-lf-focus-face", "over")
        .children(
          stage
            ? ReadingRegions(h, {
                key: stage.openingKey,
                // Each kind of view the stage draws asks for what its own parts need.
                view: (
                  regions,
                ): View.Content<
                  FloatingPanelMessage,
                  View.Requirements<ReturnType<typeof stageView>>
                > =>
                  stageView(
                    h,
                    stage,
                    callbacks,
                    { mode: searchMode, selectedKey: activeKey },
                    regions,
                  ),
              })
            : null,
        );
      const thread = threadScope(props);
      const search = searchScope(props, optionKeys);
      const asked = {
        Pressed: ({ command }: { command: string }) =>
          FloatingPanelMessage.AskedOfThread({ command }),
      };
      const boxes = props.field;
      const editors = h.div
        .class("lf-fp-editors")
        .ref(EditorsRef)
        // A thread's reply is a box in the thread, so it stands in the question the thread
        // asks and leaves for the thread by its own Escape.
        .attr(KEY_SCOPE, thread ? (stage?.question ?? undefined) : undefined)
        .children(boxes ? fieldBoxes(h, boxes, props.callbacks) : null);
      // When flipped below a seat in a top header, place the comment row and list controls
      // first in both DOM and paint order so they stay pinned to the fixed top edge and
      // Tab order matches top-to-bottom reading; thread views keep the reply under messages.
      // Keep the row first when no view stands open so closing a view on field focus does
      // not reorder the row in DOM and blur `leaf-text`.
      const invert = props.flipped && stage?.route !== "thread";
      const orderInner = <O, R>(opened: O, row: R) =>
        invert ? [row, opened] : [opened, row];
      return h
        .el("leaf-floating-panel")
        .attrs({
          class: "lf-ui lf-floating-panel",
          part: "panel",
          role: "region",
          "aria-label": "Leaf",
          "data-lf-rest": props.rest,
          "data-lf-anchored": h.reads.seat !== null ? "" : undefined,
          "data-lf-flipped": props.flipped ? "" : undefined,
          "data-lf-open": stage?.route ?? undefined,
          "data-lf-search": searchMode || undefined,
          "data-lf-expanded": expanded ? "" : undefined,
          "data-lf-long": props.long ? "" : undefined,
          "data-lf-offers": props.offers ? "" : undefined,
          "data-lf-tone": leaf.tone || undefined,
          "data-lf-asks": props.asks ? "" : undefined,
          "data-lf-cleared": badges.cleared ? "" : undefined,
          "data-lf-corner": props.corner ? "" : undefined,
          "data-lf-unfocused": props.unfocused ? "" : undefined,
          [KEY_SCOPE]: "panel",
          "aria-keyshortcuts": ariaKeys(Object.values(h.reads.panelKeys).flat()),
        })
        .onMount(PanelFocus({}))
        .children(
          h.div
            .key("card")
            .class("lf-fp-card")
            .onMount(
              PanelWalk({
                openingKey: stage?.openingKey ?? null,
                walkable: walkModel.stops.length > 0,
                rovingKeys: walkModel.rovingKeys,
                defaultAtKey: walkModel.defaultAtKey,
                walkTo: model.walkTo,
              }),
            )
            .children(
              h.div.class("lf-fp-inner").children(
                orderInner(
                  h.div
                    .key("opened")
                    .class("lf-fp-opened")
                    .attr("data-lf-resolved", props.resolved ? "" : undefined)
                    .children(
                      ((headEl, controlsEl) =>
                        invert
                          ? [controlsEl, headEl, stageEl]
                          : [headEl, stageEl, controlsEl])(
                        h.div
                          .key("head")
                          .class("lf-fp-head")
                          .attr("data-lf-thread", headThreadId ?? undefined)
                          .attr(
                            "data-lf-thread-view",
                            headThreadId !== null ? "" : undefined,
                          )
                          .attr(
                            KEY_SCOPE,
                            headThreadId !== null
                              ? drawingScopes(
                                  PANEL_THREAD_SCOPES,
                                  head?.question ?? null,
                                )
                              : undefined,
                          )
                          .children(
                            head ? headView(h, head, expanded) : [],
                            props.joinedNotice
                              ? h.span
                                  .key("joined")
                                  .class("lf-fp-joined")
                                  .children(
                                    headNewsView(
                                      h,
                                      props.joinedNotice,
                                      FloatingPanelMessage.PressedJoined(),
                                      { key: "joined", lands: false },
                                    ),
                                  )
                              : null,
                          ),
                        h.div
                          .key("controls")
                          .class("lf-fp-controls")
                          .attr("hidden", controls === null ? "" : undefined)
                          .children(controls ? controlsView(h, controls) : []),
                      ),
                    ),
                  h.div
                    .key("row")
                    .class("lf-fp-row")
                    .children(
                      h.div
                        .key("field")
                        .class("lf-fp-field")
                        .attr("data-lf-focus-face", "over")
                        .children(
                          editors,
                          h.div
                            .class(
                              `lf-fp-search-surface${searchMode === "page" ? " lf-page-search" : ""}`,
                            )
                            .attr("role", "search")
                            .attr("aria-label", searchMode ? searchLabel : undefined)
                            .children(searchField),
                          h.span
                            .class("lf-fp-mode")
                            .attr("hidden", mode === null ? "" : undefined)
                            .attr(
                              "aria-label",
                              mode?.kind === "search" ? searchLabel : undefined,
                            )
                            .attr("title", props.modePreview ?? undefined)
                            .children(modeContent(h, mode)),
                          h.div
                            .class("lf-fp-actions")
                            .attr("hidden", searchMode === "page" ? undefined : "")
                            .children(
                              searchMode === "page"
                                ? PageMatchCount(h, { key: "count", props: {} })
                                : null,
                              PageMatchSteps(h, { key: "steps", props: {} }),
                            ),
                        ),
                      // The anchored comment box's home on a page that draws its own
                      // annotations (`data-annotations="page"`), where the page gives the box
                      // no seat of its own and no widget's outlet draws it
                      // (annotations/composing/anchored-comment-box.js). While its anchored comment box is open it
                      // stands in the field's place, as each destination's own editor does
                      // there: its words go to a new thread on the passage it quotes, which
                      // the box says. The field comes back when the box closes, while a view
                      // is open above the row, whose field it is, and while the field quotes
                      // words selected on the page, which a press there comments on. Which of
                      // the two shows is the stylesheet's reading of the anchored comment box's own open
                      // state and the row's `data-lf-offers` (floating-panel.css), so the box
                      // seated in the page, or put away, moves nothing here. Rejected: a view
                      // of its own above the row, which stood a second field over the panel's
                      // own.
                      h.div
                        .key("response")
                        .class("lf-fp-response")
                        .children(
                          h.reads.comment === "panel"
                            ? AnchoredCommentBox(h, {
                                key: "comment",
                                props: { surface: "panel" },
                              })
                            : null,
                        ),
                      exit
                        ? actionPress(
                            h,
                            "symbol",
                            "lf-fp-exit",
                            exit.label,
                            {
                              action: "close",
                              key: "exit",
                            },
                            (press) =>
                              press
                                .disabled(exit.disabled)
                                .on("mousedown", () => undefined, keepsFocus)
                                .on("click", emit(FloatingPanelEvents.PressedExit())),
                          )
                        : null,
                      h.reads.seat === null
                        ? panelLeafView(h, {
                            leaf,
                            badges,
                            onPress: emit(FloatingPanelEvents.PressedLeaf()),
                          })
                        : null,
                    ),
                ),
              ),
            ),
          h.div.key("rest-box").class("lf-fp-rest-box").attr("aria-hidden", "true"),
          h.div
            .key("peek")
            .class("lf-fp-peek")
            .attr("data-lf-shown", peek !== null ? "" : undefined)
            .children(peek === null ? [] : statusNodes(h, peek.words, null)),
          actionPress(
            h,
            "mark",
            "lf-fp-minimize",
            "Fold to the Leaf icon",
            {
              action: "minimize",
              key: "minimize",
            },
            (press) =>
              press
                .attr("data-lf-corner", "")
                .attr("tabindex", "-1")
                .on("click", emit(FloatingPanelEvents.PressedMinimize())),
          ),
          actionPress(
            h,
            "mark",
            "lf-fp-expand",
            roomLabel,
            {
              action: expanded ? "collapse" : "expand",
              key: "expand",
            },
            (press) =>
              press
                .attr("data-lf-corner", "")
                .attr("aria-pressed", expanded ? "true" : "false")
                .on("mousedown", () => undefined, keepsFocus)
                .on("click", emit(FloatingPanelEvents.ToggledExpand())),
          ),
          KeyScopeRows(h, {
            key: "keys:panel",
            props: { scope: panelScope(props, model) },
            onEmit: { Pressed: panelPressed(props, model) },
          }),
          search
            ? KeyScopeRows(h, {
                key: "keys:search",
                props: { scope: search },
                onEmit: { Pressed: panelPressed(props, model) },
              })
            : null,
          thread
            ? KeyScopeRows(h, {
                key: "keys:thread",
                props: { scope: thread },
                onEmit: asked,
              })
            : null,
        );
    },
  });

export type {
  FloatingPanelProps,
  JoinedNoticeProps,
  PanelControlsProps,
  PanelHeadProps,
  PanelModeProps,
  PanelPeekProps,
  PanelStageProps,
};
