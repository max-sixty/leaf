/* The floating panel: Leaf's chrome, as one box hovering over the foot of the page, and
 * its owner, built around Effect UI. Its state is atoms its acts write (panel-state.js's
 * store, the rest, and what its box reads of the pointer and the page); the view and the
 * Leaf icon read what they draw from the panel's reading (`reading`), with no second
 * description of it as props; each event the view says runs the panel's act as one
 * Command (`HearPanel`); the panel's work on its box runs as the box's
 * Mount (`PanelHost`) and around each draw of the root (`PanelFlush`); and the page's
 * search is select mode's (annotations/composing/select-mode.js), whose state the view
 * reads and whose words it finds, so the panel takes no part in it. It
 * presents what other owners hold, so it reads their readings and calls their commands:
 * the status (page-status.js), the page's controls (`pageControls`,
 * base/page-controls.js), the threads (`readThreads`), the On lists (`onListsAtom`), the
 * versions (`versionPicker`), the drafts (records/drafts.js), the passing notices
 * (transport/notifications.js) and the errors (transport/errors.js). It decides only how they are shown.
 *
 * The box has three sizes, and which it stands at follows what the user does, so no
 * setting chooses it:
 * - **Folded**, the Leaf icon alone in the window's corner, coloured by the agent's state,
 *   with its count of what waits on the user as a badge over its corner and a dot for
 *   threads with news, the row gathered into it where it stands at the row's end. The
 *   user folds it from the Leaf menu or with `.`, or by a pointer with the small round
 *   button that rides the box's bottom-left corner while the pointer is near it, on the
 *   row and on an open view alike. The maintainer accepted the bottom-left corner as a
 *   stopgap and wants a better place for it: desktop windows keep minimize in a top
 *   corner, so the bottom-left is un-idiomatic. Both top corners are taken. An open
 *   view's head line holds its back press at the top-left and its Close at the top-right,
 *   and the Leaf icon's count badge holds the row's top-right. It folds itself where focus
 *   lands on a place the row alone would hide (`giveWay`). Reading-column pages
 *   (`layout-column`, without `layout-workspace`) start as the row while workspaces and
 *   custom-layout pages start folded to the Leaf icon; a press on the folded Leaf icon unfolds it
 *   (and opens On Me in the same press when `leafOpens` points to On Me), and either
 *   stays as it was left across pages (`rest`).
 *   Once the page presents, its status tooltip keeps the explanation it opened for
 *   one pointer or focus exposure, so news and aging words cannot move text being
 *   read. The next exposure, including a return from a hidden tab, reads the current
 *   status. The Leaf icon's tone, counts and accessible name stay live, and notices
 *   answering a gesture show immediately.
 * - **The row**: the comment field, and at its end the Leaf icon, coloured by the agent's
 *   state, counting what waits on the user on a badge over its corner, with a dot
 *   while a thread holds a reply they have not read, as it does folded. A press on it
 *   opens the On view on the tab those marks point at (`leafOpens`), so the Leaf icon is
 *   both the way to the menu and to what waits on the user. The user chose this over
 *   the Leaf icon at the row's start and an On Me mark at its end, two marks opening one
 *   view's tabs, and over a Leaf icon that always opens the menu, which put On Me two
 *   presses away; the Leaf icon at the end stands on the side it folds to. While a search or a mode stands, the ✕ that ends it stands
 *   between the field and the Leaf icon, so the mode always has a way out on screen, and
 *   the Leaf icon keeps its place, since it says the agent's state and leads to the rest. A
 *   mode owns the
 *   row while it stands, on the page and in a thread alike: the field's mode chip names it
 *   beside its ✕ in a word ("Draw", "Go to"; its scope's `says`), as a search's chip
 *   names its scope beside its own ✕ (`modeName`), and the field takes no words
 *   (field-readings.js, `still`), offering neither Reply nor the microphone, so the row
 *   reads whose turn it is or the status, Close and esc at the field's end while Escape
 *   would end the mode (`modeClose`), the name and the ✕. The user chose this: the
 *   name beside its way out over the name first, at the row's far end from the ✕ it
 *   names; one word over "In Draw mode"; and a mode that
 *   stops the field's writing over a reply, its Send and the microphone standing
 *   beside the mode's ✕. On the page too the ✕ is the mode's way out for a pointer.
 *   A draft the field holds
 *   stays, unwritable, through the mode. The ✕ takes a symbol's width, the folded
 *   Leaf icon's, beside the field; more room would stand it apart from the field, which the
 *   user questioned. An open view has its ✕ on a line of its own, its
 *   head line or its tabs (**Opened**), but for a mode's ✕, which keeps its place in
 *   the row there too. Rejected: the ✕
 *   waiting for the view to close, which left a mode entered from a thread, such as
 *   Go-to or Draw mode, unnamed and with no way out on screen.
 *   Threads is the On view's tab rather than a mark of its own, since On Me already
 *   lists a thread message that waits on the user, which the user chose over a Threads
 *   mark in the row. Rejected, by the user: a press on the row's end pressing Next On Me
 *   with `m` beside its count: a second place for a press and its key, where the
 *   field's end already offers the moment's. Nothing else stands in the row, so the
 *   field's width follows only the user's own moves, and what its end says never
 *   slides. The empty field says one thing at a time, the agent's status at rest, and
 *   its end the one press that matters most then (field-readings.js says which, for
 *   how long, and why). No transient message adds a row. A pointer resting on the field
 *   reads its words whole, as its `title`, where the field cuts them short, as it cuts a
 *   long status, which the user asked for (`cuts`, records/comment-field.js). Words the field shows whole
 *   have no title, since the user rejected a tooltip repeating them over the page. The Leaf menu holds the full status, and the Errors list, where an error
 *   the field has passed or no box stands for waits, with a dot on the Leaf icon and on Errors until the user opens the list
 *   (`errorsListView`, errors-list.js), each copying with its context. The user asked for Errors to show
 *   in red that it is what the Leaf icon's dot marks, which a count in the accent's ink
 *   leaves unclear.
 *   The keys that send are Send's hover name, where Return sends with
 *   Shift+Return's new line beside it (records/comment-field.js).
 * - **Opened**: a view above the same row (On, whose tabs are the menu, On Me,
 *   On <agent>, Threads and the plan; or a thread), what the user reads or
 *   chooses there, under its head
 *   line: the way back to the list the view opened over, a ‹ alone before the name,
 *   which names that list as its tooltip; the view's name; a thread's own presses, its
 *   held news, Next unread, Show on page, Expand and Resolve; and last its Close, in the
 *   top-right corner. A list's name is the tab its foot shows, so its head line stands
 *   only for what Threads holds while it is read (`threadsListing`), and its Close ends
 *   its tabs, on the row, which its growing view never moves, so a
 *   tab, filter, search or Close the user presses stays under the pointer as the list
 *   fits what it shows; a line for ✕ alone read as a missing name (browser/AGENTS.md,
 *   "A control takes only its own room"). The maintainer kept this split for Close as a
 *   stopgap and wants a better design. Putting Close at the top-right of headered views
 *   and at the bottom-right of the On view's tabs makes ✕ jump corners as the user moves
 *   between a list and a thread, so the panel has no single place for closing an open
 *   view. Replacing inline ✕ with a hover corner mark would clash with Resolve on a thread
 *   header, diverge from thread cards and dialogs, and still need a permanent control on
 *   touch. A thread has no foot, so its reply stands right under its messages. Where a
 *   view's presses don't fit beside ‹, as on a narrow phone
 *   beside Next unread and Show on page, they take a line of their own under its name, Close still last; a thread's news stands with its name, so its arrival never
 *   moves them. The user chose
 *   this over a row of controls between a thread and its reply, where Resolve and
 *   Close stand with the way back as ‹ Threads
 *   among them. Rejected: Threads › before the name, which takes room from the name; a
 *   ‹ hanging off the box beside the Leaf icon, far from the name it leads away from; and no
 *   way back, which leaves a pointer two presses from Threads. The field below keeps
 *   its width while a view stands, at rest and widened alike, which the user chose over
 *   Close in the row, which takes room from the field at rest; only a search's or a
 *   mode's ✕ stands there then (**The row**). The
 *   panel stands on the window's foot, so a view grows and shrinks from its top edge,
 *   and its head line moves with it: news, such as an answer growing a thread, carries
 *   the thread's presses up with its name. A press on the head line that grows the view
 *   holds its height as it acts, so the presses there stay under the pointer for the
 *   next press, as a press in the view holds it (`judgePress`); Resolve, which takes the thread
 *   away, opens the next one at its own height (`resolveLanding`). It lasts while it
 *   is used: Escape, a press on the page, entering the page's field (for any
 *   non-thread view, so bare `Comment…` stands alone over the page), or travel to a
 *   place on the page it would stand over once landed (`clearFor`) puts it away. In a
 *   thread, the first Escape leaves its reply field since the caret is the innermost
 *   thing open, and the second puts the view away; an `m` walk from a thread's view
 *   also clears it to show the next stop. One Escape puts away a
 *   thread opened over a list, such as Threads or On Me, as it does any other view;
 *   Back returns to that list, as the ‹ does. The user chose this over Escape stepping
 *   back to Threads at the thread's row, with a second Escape putting the list away. A
 *   thread's view
 *   also goes when a route, such as the `t` walk, opens a thread's card on the page,
 *   so one thread stands open (`reveal`; the user chose this, so a walk doesn't
 *   leave the panel's thread under the card it opens). A card's Open in panel
 *   moves the other way, closing the card for this view (`openThread`), which the
 *   user chose for a long thread read in a card's narrow room beside
 *   the column; rejected was opening it wider than other views. It also chooses this
 *   panel for the threads after it, until the view's Show on page chooses cards again
 *   (records/thread/threads-in-panel.js). The view stands right
 *   on the row, with no room between them that typing would show or hide.
 *   The user chose that over a blank line's room kept under every
 *   open view, which reads in Threads as a missing row. Rejected there: the line pushing
 *   the view up as it comes. The view's last words scroll clear of New reply
 *   (records/thread/thread-card.js), the one thing that stands over the row. It is as tall as
 *   what it holds, so a one-message thread opens one message tall, up to most of the
 *   window's height, the larger size a long thread or a long Threads list is read at;
 *   past that it scrolls. The user chose views that fit their content with a larger size for long
 *   reading; content alone reaches that size, and a thread's head carries Expand (hidden
 *   at narrow widths where the panel already spans the window) to widen the view to
 *   `--lf-fp-max`'s reading width and full viewport headroom without typing into the
 *   reply box, resetting when the panel closes. Expanding moves the panel, so the
 *   centred view widens both ways and a long thread grows upward, and Expand leaves
 *   the pointer: a second press in the same spot doesn't collapse it. The user
 *   accepted that jump, seeing the press as moving the panel rather than as a toggle
 *   held under the pointer.
 *   While it stands it covers the page under it, which reads as unseen (dom/geometry.js,
 *   `declareCover`).
 *
 * The Leaf menu is the On view's first tab, beside On Me, On <agent> and Threads,
 * and the Leaf icon opens the view on it where its marks point at no list (`leafOpens`): the
 * full status over the rest of the page's
 * controls, each one line, with its key where it has one, and a chevron on a row that
 * opens a list of its own (Versions, and the groups Navigate and Annotations). Such a
 * list opens over the menu, its way back returning there. While the menu stands, the
 * field is its search (`menuProps`, menu-controller.js), narrowing the rows to the words typed, with the
 * threads and versions they name and a press that hands the words to the command
 * reference. The user chose this over the menu as a small list of its
 * own over the Leaf icon, which reaches neither On Me nor Threads and, with
 * its lists, keeps a second surface with its own opening, holding and fade beside the
 * views. Rejected with it: the On view's tabs at that menu's foot, a menu of rows for
 * On Me and Threads, and a Leaf icon that folds the panel or opens On <agent>. A row that
 * copies a text is one press in the menu wherever the page can copy (`canCopy`), and
 * says which session or Leaf the page runs only in About this page (base/page-controls.js,
 * the `about` group). Navigation conveniences such as Page Map, Resume writing, Restore
 * selection, and Align current item at top stand under Navigate on desktop and touch
 * alike (base/page-controls.js, the `navigate` group). The row's end shows the presses standing
 * there: external actions as clickable controls (`data-lf-control`, trial), with key
 * caps where keys apply, and `Comment…`/`Reply…` with `c` while `c` enters the field
 * (`pressReading`). The menu's rows carry every other key and `?` opens the full
 * reference, which the user chose over a hint or two in the line over the field, to
 * keep the panel quietest. A row shows its key only where it runs from where focus
 * stands, as the row's end does, so no row shows one while the user types in the
 * menu's search. The field the
 * user clicks in is the field they write in: a page
 * comment where no thread is open, a reply where one is: the reply box every view of a
 * thread draws (records/thread/replies.js), with its ↑ to the user's last message, which Leaf's
 * reader draws in the field's place. Each destination keeps its own native editor (its
 * draft, caret and send), and the panel stands the current one in the field's place, so
 * words never move between editors. Page and Threads search take this same field
 * with their own native inputs: a right-hand scope chip and a faint tint name the
 * mode after its placeholder is gone. Search never borrows an editor or its send,
 * attachments or dictation. Every mode keeps its field on the bottom row, with
 * mode-specific controls beside it. Content opens in a view; response choices
 * use a picker. Features contribute to those surfaces rather than adding strips.
 *
 * A list's tabs stand at its foot, a press on a thread's head line that grows its view
 * holds the view's height as it acts, the Leaf menu holds what it showed while it stands, and a
 * control the user pressed in a thread stays where it was (browser/AGENTS.md, "The
 * page holds still under the user's aim"). Resolving a thread opened from Threads moves the user on to the next
 * one (`resolveLanding`), a view of its own as tall as what it holds, so its head line
 * stands where that height puts it: the press took the pressed Resolve away, and the
 * next thread is its result, which the user said is fine. A control
 * that arrives under the pointer takes the next press at once, as the user chose.
 * Rejected: holding such a control inert until the pointer moves; and opening the next
 * thread at the height the resolved one stood at, so Resolve stays under the pointer,
 * which the user rejected: a run of Resolves shows every
 * thread at the first one's height, cut off or with room under it, until their next
 * turn, and a key's Resolve, which aims at nothing, holds it too.
 *
 * The view owns every landing: where the user lands as an act shows them something in
 * the panel is the view's to decide (panel-view.js), in the draw that shows it, so no
 * draw comes between the act and the landing and nothing here focuses after one. An
 * act of the view's own controls or keys lands in the update handling it, or, where
 * the state it changes here draws what it lands on, as Threads' search opening does,
 * as the view draws that state (panel-view.js, `onPropsChange`); a list the
 * user enters, by a key, a door or the way back, lands as its view draws it, from how
 * the act entered it, which the store publishes with the change that shows the list
 * (panel-state.js, `PanelEntry`); and an act from outside the view, as `g C` asking for
 * the page's field, the page's search asked for, history putting a thread away,
 * or a refused send giving the page's words back, reaches it as what happened
 * (`PanelAct`), never as where to focus, and the view decides the landing as it hears
 * it. A landing on what the draw puts up runs `HtmlCommand.focus`; one on what may
 * already stand looks its node up after the draw commits, in a Command. What waits on
 * a draw for another reason waits on the mount of what the draw puts up: a view's
 * arrival (`arrival`), and a landing the user's request for a thread asks
 * (`focusThread`) after it, on the view's (`Opening.shown`); Resume writing's arrival
 * on the page's box (field-controller.js, `mountPageBox`). What needs no draw waits on
 * none.
 *
 * Container transitions (dom/motion.js, `tweenMotion` and `createHeightTransition`, in
 * panel/box-motion-controller.ts) animate panel fold/unfold, More room, view switches,
 * list refits, and bare page comments smoothly together on `--lf-motion-ease`, while leaving
 * `height: auto` at rest so typing grows and shrinks the field in one frame. Arriving turns
 * unfold via `unfoldBlock` (`records/thread/transcript.ts`) on `--lf-motion-fold`. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  Layer,
  Mount,
  Scheduler,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { syncScheduler } from "../base/effect-runtime.js";
import { KeepChromeKeys } from "../base/field-keys.js";
import { isHTML } from "../lib/shadow-tree.js";
import { PAGE_DRAFT } from "../records/drafts.js";
import { EditorSessions } from "../records/editor-sessions.js";
import { PanelThread, threadResolution } from "../records/thread/card.js";
import {
  flushSubscription,
  mergeSourceAttrs,
  withSource,
} from "../readings/authored-tree.js";
import { blockAttributes } from "../readings/block-anchors.js";
import { LeafIconFeature } from "../readings/seat.js";
import { offlineInteractive } from "../state/context.js";
import { pageSearchOpen } from "../annotations/composing/select-mode.js";
import { panelDrawnAtom } from "../records/thread/card.js";
import { resolutionProps, type ThreadCommands } from "../records/thread/thread-card.js";
import { partCommands } from "../records/thread/message-part.js";
import { documentRuntimeFor } from "../base/effect-runtime.js";
import { type AtomRead, createStateAtom, readAtom } from "../base/state-atom.js";
import { holdFocus } from "../dom/focus-holds.js";
import { documentHoldsKeysAtom, drawn } from "../dom/focus-targets.js";
import { whenChanges } from "../dom/geometry.js";
import {
  CONNECTING,
  FloatingPanel,
  FloatingPanelEvents,
  FloatingPanelView,
  landing,
  PanelAct,
  PanelActs,
  panelLeafView,
  SEARCH_PROMPTS,
  SettleThreads,
  type PanelCallbacks,
  type PanelFieldProps,
  type PanelControlsProps,
  type PanelHeadProps,
  type PanelModeProps,
  type PanelPeekProps,
} from "./panel-view.js";
import {
  createOpening,
  FOLD,
  type Opening,
  LEAF_PRESSES,
  ON_DOORS,
  ON_TABS,
  ON_VIEW,
  panelRouteKey,
  type PanelDoor,
  type PanelRoute,
  type PanelTabId,
  type PanelView,
  type PanelViews,
  type RouteFor,
  threadByKey,
  threadOf,
  threadTitle,
} from "./panel-routes.js";
import {
  createPanelStore,
  type PanelEntering,
  type PanelUiState,
} from "./panel-state.js";
import { contentTop, createBoxMotionController } from "./box-motion-controller.js";
import { createMenuController } from "./menu-controller.js";
import { createThreadsController } from "./threads-controller.js";
import {
  createOnListController,
  type OnListControllerOptions,
  tabLabel,
} from "./on-list-controller.js";
import { createFieldController, passing, pressReading } from "./field-controller.js";
import { createPanelThreadController } from "./panel-thread-controller.js";
import { createPanelKeyboardController } from "./panel-keyboard-controller.js";
import {
  drawnPanelLeaf,
  hasAuthoredLeafIcon,
  isPanelAnchored,
  panelAnchoredAtom,
  PanelSeat,
  registerLeafIcon,
  setLeafHandlers,
  setLeafIconOpen,
} from "./leaf-icon.js";
import {
  commentSeat,
  anchoredCommentBoxOpen,
} from "../annotations/composing/anchored-comment-box.js";
import type { createOnListWalk } from "./on-list-walk.js";
import { statusEntryAtom } from "./page-status.js";
import type { RegisterChromeThreadPresentation } from "../records/thread/presentation.js";
import type { createThreadActions } from "../records/thread/actions.js";
import type { createUndo } from "../records/undo.js";
import type { createOnListActions } from "../state/on-list-api.js";
import { pageControls, readPageControls } from "../base/page-controls.js";
import { readPlace, type RecordList } from "../records/history.js";
import { threadNamed, threadStateAtom } from "../records/thread/state.js";
import { modeSays } from "../dom/keyboard/shown-keys.js";
import { hasUnread, isNews, threadCounts } from "../state/thread/model.js";
import { threadLeading } from "../records/thread/workflow.js";
import { wordsText } from "../base/voice.js";
import { threadHeadingWords } from "../records/thread/messages.js";
import { drawnThreadId, messageWithId, THREAD } from "../records/thread/selectors.js";
import { openWalkedRewrite } from "../records/thread/message-edit.js";
import { dismissReply } from "../records/thread/replies.js";
import { BESIDE_PASSAGES, wouldChoose } from "../records/thread/threads-in-panel.js";
import { landSent } from "../records/thread/landing.js";
import { threadQuestion } from "../records/thread/thread-keys.js";
import type { createThreadDestinations } from "../records/thread/destination.js";
import type { createReadTracking } from "../records/thread/read.js";
import { putAwayDraftsAtom } from "../records/draft-editors.js";
import type { createWritingResume } from "../records/draft-resume.js";
import { retainUserIntent, type UserIntent } from "../dom/user-intent.js";
import { onUserCountAtom, onListsAtom } from "../state/on-list-api.js";
import { placedThread } from "../records/thread/placement.js";
import { holdPagePlace } from "../records/current-target.js";
import { gestureAtom, noticeWords } from "../transport/notifications.js";
import { playMotion } from "../dom/motion.js";
import {
  focusDestination,
  focused,
  getLastLocation,
  onCurrentLocation,
  pressLed,
  currentLocationIn,
} from "../dom/focus.js";
import { letGo, openLayer } from "../dom/focus-layers.js";
import { contributionTakesUserFrom } from "../features/contribution-controls.js";
import {
  claimReleaseClick,
  onPressAway,
  pressRecords,
  standsFor,
} from "../dom/press.js";
import { counted } from "../lib/words.js";
import { holds } from "../lib/rect.js";
import { listenEvents } from "../lib/effect-helpers.js";
import { coarsePointer } from "../base/pointer.js";
import { afterSettling } from "../base/rendering.js";
import { sizeObserver } from "../lib/frame-pass.js";
import { agentAtom } from "../state/semantic-state.js";
import { renderedUnder, closestAcross } from "../lib/shadow-tree.js";
import { nativeModalAdmits } from "../dom/layer-stack.js";
import { type ChromeRest, chromeRest } from "../state/storage.js";
import { leavePageModes } from "../dom/page-modes.js";

// What the Leaf icon's marks count, as its label and tooltip say them: what waits on the user,
// and the threads with news or, where none has news, the drafts put away.
const leafMarks = (onUser: number, news: number, kept: number) =>
  [
    onUser ? `${onUser} waiting on me` : "",
    news
      ? `${counted(news, "thread")} with news`
      : kept
        ? `${counted(kept, "draft")} unsent`
        : "",
  ]
    .filter(Boolean)
    .join(", ");
// A thread's row in Threads, which names the thread by its key.
const THREAD_ROW = ".lf-fp-thread[data-lf-key]";
// How long the Leaf icon's green check confirmation stands once On Me empties.
const CLEARED_MS = 1200;

type OnListWalk = ReturnType<typeof createOnListWalk>;
type SearchMode = "" | keyof typeof SEARCH_PROMPTS;
type ListPlace = { row: string | null; rowTop: number | null; scroll: number };
// The shell the panel's view draws in its box (panel-view.js), which the panel works on
// while the box stands (`bind`).
type PanelNodes = Readonly<{
  host: HTMLElement;
  card: HTMLElement;
  opened: HTMLElement;
  stage: HTMLElement;
  head: HTMLElement;
  field: HTMLElement;
  editorSeat: HTMLElement;
  restBox: HTMLElement;
  searchInput: HTMLInputElement;
}>;

export type PanelOptions = {
  threadActions: ReturnType<typeof createThreadActions>;
  registerChromeThreadPresentation: RegisterChromeThreadPresentation;
  onListActions: ReturnType<typeof createOnListActions>;
  withdraw: ReturnType<typeof createUndo>["withdraw"];
  read: Pick<ReturnType<typeof createReadTracking>, "firstUnread" | "observeFeedback">;
  onMe: OnListWalk["onMe"];
  // Where the open thread is drawn, and the opening the panel's own acts change
  // (records/thread/destination.js, `drawnAtom`).
  threadOpening: Pick<
    ReturnType<typeof createThreadDestinations>,
    | "drawn"
    | "handedOn"
    | "primaryOwner"
    | "record"
    | "leave"
    | "showElement"
    | "showsOnPage"
  >;
  resumeDraft: ReturnType<typeof createWritingResume>["resumeDraft"];
  // What a thread's messages the panel draws act by, its resolution among them
  // (records/thread/thread-card.js).
  messageCommands: ThreadCommands;
  commentOnTarget: OnListControllerOptions["commentOnTarget"];
};

// An event the view or the Leaf icon says, which the panel acts on (`heardPanel`).
class HearPanel extends Command.Service<HearPanel>()("FloatingPanel.heard", {
  args: { event: FloatingPanelEvents },
}) {}
const PanelMessage = UiSchema.TaggedEnum({ Heard: { event: FloatingPanelEvents } });

// Registers the Leaf icon's seat with the panel and says whether the panel stands open
// at it (leaf-icon.js).
const WatchLeafIcon = Mount.make(
  "LeafIcon.watch",
  { args: { id: Schema.String, open: Schema.Boolean } },
  (
    node: unknown,
    initial: { id: string; open: boolean },
    changes: Stream.Stream<{ id: string; open: boolean }>,
  ) =>
    Effect.gen(function* () {
      if (!isHTML(node)) return Component.noop;
      setLeafIconOpen(node, initial.open);
      yield* Effect.acquireRelease(
        Effect.sync(() => registerLeafIcon(initial.id, node)),
        (stop) =>
          Effect.sync(() => {
            setLeafIconOpen(node, false);
            stop();
          }),
      );
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => setLeafIconOpen(node, next.open)),
      );
      return Component.noop;
    }),
);

/** What the panel's view and the Leaf icon draw by and act by (`createPanel`). */
export type PanelDrawing = ReturnType<typeof panelCore>["drawing"];

function panelCore({
  threadActions,
  registerChromeThreadPresentation,
  read: { firstUnread, observeFeedback },
  onListActions,
  onMe,
  withdraw,
  threadOpening,
  resumeDraft,
  messageCommands,
  commentOnTarget,
}: PanelOptions) {
  const { registry } = documentRuntimeFor(document);
  // The nodes of the panel's box, from the box drawing it while it stands (`bind`): its
  // host, which the page's primary reader names as its owner while the panel is the
  // primary (`registerChromeThreadPresentation`), and the shell the view draws in it.
  // The panel's readings and acts work without them, as for a box not yet drawn, where
  // nothing stands to read, press or land in.
  let nodes: PanelNodes | null = null;
  // What happened outside the panel's view that lands the user in it (panel-view.js,
  // `PanelAct`), told to each view hearing then (`acts`), and to none before it hears.
  const hearers = new Set<(act: PanelAct) => void>();
  const tellPanel = (act: PanelAct) => {
    for (const hear of hearers) hear(act);
  };
  const acts = listenEvents<PanelAct>((hear) => {
    hearers.add(hear);
    return () => hearers.delete(hear);
  });
  // Page-local rest state when `<lf-leaf-icon>` seats the panel, keeping the shared
  // `chromeRest` preference untouched while anchored. Pages without a seat never write
  // `anchoredRest` so cross-tab `chromeRest` sync stays intact; on a page with a seat,
  // an open row carries across fallback (and `onCurrentLocation` below carries an active
  // editor back onto the seat and clears an empty blurred row).
  const anchoredRest = createStateAtom<ChromeRest>("mark", { registry });
  const restAtom: Atom.Writable<ChromeRest> = Atom.writable(
    (get) =>
      get(panelAnchoredAtom) || get(anchoredRest.atom) === "row"
        ? get(anchoredRest.atom)
        : get(chromeRest),
    (ctx, next) => {
      if (hasAuthoredLeafIcon()) anchoredRest.set(next);
      if (!ctx.get(panelAnchoredAtom)) ctx.set(chromeRest, next);
    },
  );
  // Whether CSS Anchor Positioning flipped an open anchored panel below its seat
  // (`flip-block` resolves computed `align-self` from `"end"` to `"start"` across engines).
  const flippedAtom = createStateAtom(false, { registry });
  const clearedAtom = createStateAtom(false, { registry });
  let clearedTimer: ReturnType<typeof setTimeout> | null = null;
  let stopFlipWatch: (() => void) | null = null;
  const syncFlip = () => {
    const host = nodes?.host;
    if (!host || !isPanelAnchored() || isFolded()) {
      stopFlipWatch?.();
      stopFlipWatch = null;
      flippedAtom.set(false);
      return;
    }
    const readFlipped = () => getComputedStyle(host).alignSelf === "start";
    flippedAtom.set(readFlipped());
    stopFlipWatch ??= whenChanges(readFlipped, flippedAtom.set, [host]);
  };
  // The panel's view of a thread is the thread the reading of where the open thread is
  // drawn puts in the primary, while the panel is the primary, or one the reading has
  // moved to the page until the user has landed there (records/thread/destination.js,
  // `drawnAtom`, `handedOn`; panel-state.js, `shownOver`). Its trail holds the lists the
  // view opened over. The panel's own way back, Close and doors taking the view away
  // from a thread let go of it: the editing session of its reply ends, keeping the
  // draft, since the field no longer draws that reply, and the thread closes unless the
  // reading has moved it to the page, where it stays (`leave`).
  const store = createPanelStore(document, {
    reading: (get) => {
      const owner = threadOpening.primaryOwner(get);
      return {
        drawn: threadOpening.drawn(get),
        handedOn: threadOpening.handedOn(get),
        primary: owner !== null && owner === nodes?.host,
      };
    },
    letGo: (key) => {
      dismissReply(key);
      threadOpening.leave(key);
    },
  });
  // Follows panel store transitions to sync On Me seating and track reply exits, while
  // the box stands (`bind`).
  const followStore = (editorSeat: HTMLElement) => {
    let observedState = store.peek();
    return registry.subscribe(store.atom, (next) => {
      const prev = observedState;
      observedState = next;
      if (next.trail !== prev.trail) {
        onOnListTransition(
          prev.trail.at(-1),
          next.trail.at(-1),
          prev.trail,
          next.trail,
        );
        if (
          prev.trail.at(-1)?.thread &&
          !next.trail.at(-1)?.thread &&
          editorSeat.querySelector(".lf-fp-reply-outlet") &&
          currentLocationIn(readAtom, editorSeat) &&
          !activeSearch(next)
        )
          pendingLeaveReply = retainUserIntent();
      }
    });
  };
  const pointerState = createStateAtom<"out" | "in" | "corner">("out", { registry });
  const hasPointerAtom = Atom.make((get) => get(pointerState.atom) !== "out");
  const longDraftAtom = createStateAtom(false, { registry });
  const getTrail = () => store.peek().trail;
  const getOnListTab = (get: AtomRead = readAtom) => get(store.atom).onListTab;
  const shownThreadAtom: Atom.Atom<string | null> = Atom.make((get) => {
    const key = get(store.trailAtom).at(-1)?.thread;
    return key ? (threadNamed(key, get(threadStateAtom))?.id ?? null) : null;
  });
  const panelCallbacks: PanelCallbacks = {
    mountView: (view) => mountView(view),
    mountReplyOutlet: (outlet) => mountReplyOutlet(outlet),
    mountPageBox: () => mountPageBox(),
    partCommands: partCommands(messageCommands),
  };
  function heardPanel(event: FloatingPanelEvents) {
    switch (event._tag) {
      case "PressedBack":
        back();
        return;
      case "PressedClose":
        close();
        return;
      case "PressedNextUnread":
        void firstUnread(event.thread);
        return;
      case "PressedNews":
        showNews(event.thread);
        return;
      case "OfferedUnread":
        store.dispatch({ _tag: "OfferUnread", opening: getOpening().id });
        return;
      case "PageEdited":
        savePage(event.value);
        // An empty field folds the room a long draft took back (`expandedNow`).
        if (!event.value) store.dispatch({ _tag: "ClearFieldExpanded" });
        return;
      case "PageSent":
        store.dispatch({ _tag: "ClearFieldExpanded" });
        sendPage(event.raw);
        return;
      case "PageKey":
        pressPageKey(event.command);
        return;
      case "PressedFieldEnd":
        pressEnd(
          event.thread,
          event.thread ? readAtom(panelDrawnAtom(event.thread)) : null,
        );
        return;
      case "PressedWalkStop":
        jumpWalkStop(event.destination);
        return;
      case "ReplySent":
        // The user's turn lets go of the height a press held (`pressAt`), before the
        // draw of the sent turn that the view's landing scrolls to (`setReplyLanding`).
        getOpening().room = null;
        getOpening().writing = false;
        syncRoom(openView());
        setReplyLanding(event.thread);
        return;
      case "ReplyEditLast":
        openWalkedRewrite(openView()?.querySelector(messageWithId(event.id)) ?? null);
        return;
      case "PressedShowOnPage": {
        const top = getTrail().at(-1);
        const thread = threadOf(top, readAtom(threadStateAtom));
        if (!thread) return;
        const target = placedThread(readAtom, thread.id)?.messageTarget;
        if (target) void threadOpening.showElement(target, retainUserIntent());
        else showOnPage(thread.key);
        return;
      }
      case "ToggledExpand": {
        const top = getTrail().at(-1);
        if (top?.view === "thread") getOpening().room = null;
        store.dispatch({ _tag: "ToggleExpand" });
        return;
      }
      case "UpdatedQuery":
        refit({ instant: true });
        store.dispatch({ _tag: "SetQuery", query: event.value });
        return;
      case "PressedExit":
        fieldExit(activeSearch(), getTrail().at(-1) ?? null)?.press();
        return;
      case "PressedLeaf":
        pressLeaf();
        return;
      // `/` in a list: Menu searches its rows, Threads finds a thread.
      case "PressedFind":
        if (getTrail().at(-1)?.view === "threads") findThreads();
        return;
      case "PressedMinimize":
        pageControls()
          .find((entry) => entry.key === `command:${FOLD}`)
          ?.press?.(null);
        return;
      case "PressedTab":
        refit();
        settleThreads(false);
        onTab(event.tab);
        return;
      case "TurnedTab":
        // An arrow from the list enters the list turned to, as a key opening it does
        // (panel-view.js, `entered`); one on the strip stays on the strip, where the
        // view focuses the tab itself.
        onTab(event.tab, event.fromStrip ? undefined : entering());
        return;
      case "SelectedArrangement":
        selectArrangement(event.value);
        return;
      case "ToggledFind":
        if (!store.peek().searching) findThreads();
        else closeThreadSearch();
        return;
      case "ErrorsEvent":
        heardErrors(event.event);
        return;
      case "VersionsEvent":
        heardVersions(event.event);
        return;
      case "MenuEvent":
        heardMenu(event.event);
        return;
      case "ThreadsEvent":
        heardThreads(event.event);
        return;
      case "OnListEvent":
        heardOnList(event.event);
        return;
    }
  }
  // The panel's props, which the document's root draws from its first draw
  // (`features`), the shell among them whose nodes the panel works
  // on while its box stands (`bind`). The peek must follow the Leaf icon in the tree so
  // it can anchor to it.
  // The Leaf icon's count keeps its room even when empty; a count arriving moves nothing
  // beside it. The corner mark presses the fold command's row, as the menu does, so
  // its press is announced and logged like the key's.
  function panelProps(get: AtomRead) {
    get(panelFocusedAtom);
    const state = get(store.atom);
    const top = state.trail.at(-1) ?? null;
    const search = activeSearch(state, get);
    const searchLabel = `Search ${search}`;
    const words = hasFieldDraft(get);
    const reading = fieldReading(top?.thread ?? null, null, get);
    const selection = !search && reading.says === "selection" && words;
    const { anchored, folded, leafCloses } = readRow(state, get);
    const statusModel = status(get);
    const { onUser, news, newsOnUser, kept } = leafCounts(get);
    const exit = fieldExit(search, top, get);
    // A view's Close ends the line its presses stand on: a list's tabs at its foot, or
    // the head line, where a thread's presses stand and every other view's name. A
    // search's own ✕ ends the row under a list's tabs while it holds the field, so the
    // list's Close waits, unseen, for the search to end, and one ✕ shows at the foot;
    // it keeps its room, so the search press beside it stays under the pointer.
    const closeAtFoot = Boolean(top && ON_VIEW.has(top.view));
    // A mode's ✕ in the row has the mode's name beside it, as a search's has its
    // scope, read from the dispatcher as the ✕ is (`fieldExit`).
    const modeName = exit && !search ? modeSays(get) : null;
    const mode: PanelModeProps | null = search
      ? { kind: "search", scope: search }
      : modeName
        ? { kind: "text", text: modeName }
        : selection
          ? { kind: "text", text: "Selection" }
          : null;
    const expanded = expandedNow(top, words, state, get);
    const head = top ? headProps(top, closeAtFoot, search, state, get) : null;
    const leafTarget = leafOpens(reading, get);
    const leafLabel =
      anchored && leafCloses
        ? "Close"
        : folded &&
            (anchored
              ? anchoredUnfoldsSelection(leafTarget, reading, get)
              : leafTarget !== "user")
          ? "Unfold Leaf"
          : LEAF_PRESSES[leafTarget];
    return {
      rest: folded ? "mark" : "row",
      flipped: get(flippedAtom.atom),
      // The box offers More room while the draft runs long or stands wide, with no view
      // open: search takes no draft, and a thread's view carries Expand in its head.
      long: (get(longDraftAtom.atom) || expanded) && !search && !top,
      // Only the page field competes with the seated anchored comment box. An open
      // view already keeps that seat out, regardless of what its reply field says.
      offers: !top && !search && reading.offers,
      asks: statusModel.asks,
      corner: !anchored && get(pointerState.atom) === "corner",
      unfocused: !get(documentHoldsKeysAtom),
      // Whether the open thread stands resolved as its cards draw it (`headProps`).
      resolved: Boolean(head?.threadHead?.resolved),
      head,
      joinedNotice: joinedNoticeProps(get),
      stage: top ? stageProps(top, state, get) : null,
      controls: top && closeAtFoot ? controlsProps(top, search, state, get) : null,
      expanded,
      field: fieldBoxes(top, get),
      searchMode: search,
      searchPrompt: SEARCH_PROMPTS[search || "threads"],
      query: state.query,
      queryEdit: state.queryEdit,
      mode,
      modePreview: search
        ? searchLabel
        : selection && !modeName
          ? wordsText(reading.words)
          : null,
      exit: exit ? { label: exit.label, disabled: Boolean(exit.disabled) } : null,
      leaf: {
        name: [leafLabel, leafMarks(onUser, news, kept), statusModel.summary]
          .filter(Boolean)
          .join(" · "),
        tone: statusModel.tone || "",
        expanded: anchored ? !folded : folded ? null : onViewStands(state),
        // The label carries the status's summary for a screen reader; the tooltip says
        // it in full, folded, where neither the row nor the menu shows it.
        says:
          folded && passing(get)
            ? null
            : {
                name: leafLabel,
                counts: leafMarks(onUser, news, kept),
                status: folded ? statusModel.explanationParts : null,
                observeFeedback,
              },
      },
      badges: {
        unseen: errorsWaiting(reading, get),
        news,
        newsOnUser,
        kept,
        onUser,
        cleared: onUser === 0 && get(clearedAtom.atom),
      },
      peek: peekProps(folded, get),
      callbacks: panelCallbacks,
    } as const;
  }
  let committedOpening = "";
  let pendingLeaveReply: UserIntent | null = null;
  // Where the user stood as a draw of the panel began, and whether it draws new props
  // (`before`).
  let keeping: ReturnType<typeof holdFocus> = null;
  let drawingProps = false;
  // Whether `node` (or the user's current location) stands inside the panel host or its
  // active `.lf-fp-leaf` button (which may live inside a page `<lf-leaf-icon>`).
  const underPanel = (node: Node | null) => {
    const button = drawnPanelLeaf();
    const host = nodes?.host;
    return Boolean(
      node &&
      ((host && renderedUnder(node, host)) || (button && renderedUnder(node, button))),
    );
  };
  const inPanel = (get: AtomRead) => {
    const button = drawnPanelLeaf();
    const host = nodes?.host;
    return (
      Boolean(host && currentLocationIn(get, host)) ||
      Boolean(button && currentLocationIn(get, button))
    );
  };
  const focusLeaf = () => {
    const button = drawnPanelLeaf();
    if (button) focusDestination(button, "return");
  };
  const panelFocusedAtom = Atom.make((get) => inPanel(get));
  // The fold mark rides the box's bottom-left corner on both the row and open views,
  // clear of an open view's head controls, the Leaf icon's count badge, and draft pictures
  // above the box (the module header records the maintainer's caveat on that placement).
  // The menu's row and `.` provide its keyboard and touch routes. It shows only while
  // the pointer is within `CORNER` of the bottom-left corner, so the panel at rest, and
  // under a pointer passing over the field or the Leaf icon, carries no control the user did
  // not reach for. Nearness is read again when the box changes size under a still pointer
  // (`follow`), such as expanding or un-expanding a thread or field, so the mark does not
  // stay shown after its corner moves away.
  const CORNER = { across: 64, up: 24 };
  let pointer: { x: number; y: number } | null = null;
  const readCorner = () => {
    if (!pointer || !nodes) {
      pointerState.set("out");
      return;
    }
    const box = nodes.card.getBoundingClientRect();
    const near =
      pointer.x <= box.left + CORNER.across && pointer.y >= box.bottom - CORNER.up;
    pointerState.set(near ? "corner" : "in");
  };
  const pointerMoved = (event: PointerEvent) => {
    pointer = { x: event.clientX, y: event.clientY };
    readCorner();
  };
  const pointerLeft = () => {
    pointer = null;
    readCorner();
  };
  // A long draft offers more room, by the user's press rather than on its own: past
  // three lines a mark rides the box's top right corner, shown to a pointer over the box
  // as an attachment's removal is to one over its picture. It rides the corner rather
  // than a strip beside the words, which narrowed the field and rewrapped the draft as
  // the fourth line came. Pressing it widens the
  // panel and gives the field more lines (floating-panel.css), so the words
  // re-wrap because the user asked. It folds back when the field empties, a send included, or on a second
  // press. The user chose this over the panel widening by itself at the
  // third line, which re-wraps every line under the caret; the message boxes of Open WebUI
  // and Zulip don't widen on their own either, and offer the same press once text is long.
  // Whether the draft in the field runs past three lines, read from the height of its
  // words, which a field capped by its room scrolls, as the field's size changes.
  const lengthWatch = sizeObserver(() => {
    const input = fieldInput();
    const lines = input
      ? (input.scrollHeight - 10) /
        Number.parseFloat(getComputedStyle(input).lineHeight)
      : 0;
    longDraftAtom.set(lines > 3.5);
  });
  // Whether the panel currently stands widened: a thread view widens on its head's
  // Expand press (and stays wide across replies and thread switches until the panel
  // closes), and a long draft widens on the box's More room mark while it holds words.
  const expandedNow = (
    top: PanelRoute | null = getTrail().at(-1) ?? null,
    words = hasFieldDraft(),
    state: PanelUiState = store.peek(),
    get: AtomRead = readAtom,
  ) => {
    const { threadExpanded, fieldExpanded } = state;
    return (
      !activeSearch(state, get) &&
      (top ? top.view === "thread" && threadExpanded : fieldExpanded && words)
    );
  };

  const status = (get: AtomRead = readAtom) =>
    get(statusEntryAtom)?.model ?? CONNECTING;
  // While the menu stands the field is its search, so the Leaf icon opens a list the user
  // narrows by typing (`menuProps`, menu-controller.js); Threads' search opens on `/` or its press. Both
  // take the same native input, each with its own words. The user chose the menu's
  // search, with the menu as the On view's first tab.
  const menuSearching = (state: PanelUiState = store.peek()) =>
    showing({ view: "menu" }, state);
  const activeSearch = (
    state: PanelUiState = store.peek(),
    get: AtomRead = readAtom,
  ): SearchMode =>
    pageSearchOpen(get)
      ? "page"
      : menuSearching(state)
        ? "menu"
        : state.searching && showing({ view: "threads" }, state)
          ? "threads"
          : "";
  const readRow = (state: PanelUiState = store.peek(), get: AtomRead = readAtom) => {
    const anchored = get(panelAnchoredAtom);
    const search = activeSearch(state, get);
    const top = state.trail.at(-1);
    const response = get(anchoredCommentBoxOpen.atom) && get(commentSeat) === "panel";
    const inMode = modeSays(get) !== null;
    const canClose = !search && !inMode && !response;
    const folded = get(restAtom) === "mark" && !top && !search && !(anchored && inMode);
    const bareAnchored =
      anchored && get(anchoredRest.atom) === "row" && !top && canClose;
    const leafCloses = anchored
      ? !folded && (Boolean(top) || bareAnchored || response)
      : onViewStands(state);
    return { anchored, response, canClose, folded, bareAnchored, leafCloses };
  };
  const isFolded = (state?: PanelUiState, get?: AtomRead) => readRow(state, get).folded;
  function closeThreadSearch() {
    refit();
    store.dispatch({ _tag: "CloseThreadsSearch" });
    const view = shownView();
    if (!view) throw new Error("Closing thread search requires its mounted view");
    focusDestination(view, "return");
  }
  // The beat of the moment the Leaf icon last answered (`gestureLeaf`).
  let answered = registry.get(gestureAtom).beat;

  // ---------- one native editor per destination ----------
  const {
    fieldReading,
    modeHolds,
    errorsWaiting,
    hasFieldDraft,
    pageFieldProps,
    replyFieldProps,
    pressEnd,
    jumpWalkStop,
    savePage,
    sendPage,
    pressPageKey,
    pageField,
    replyInput,
    fieldInput,
    pageComment,
    mountPageBox,
    bind: bindField,
  } = createFieldController({
    host: () => nodes?.host ?? null,
    threadActions,
    observeFeedback,
    getStatus: status,
    getTop: (get = readAtom) => get(store.trailAtom).at(-1),
    isFolded: (get = readAtom) => isFolded(get(store.atom), get),
    hasPointerAtom,
    hasActiveSearch: (get = readAtom) => Boolean(activeSearch(get(store.atom), get)),
    onMeLeads: onMe.leads,
    streamSend: () => streamSend(),
    showThread,
    openPageField,
    writeOnPage,
    focusPageField,
    resumeDraft,
  });
  // The field's boxes as the panel's view draws them (panel-view.ts, `fieldBoxes`): the
  // page's, and the open thread's reply, which says what the thread's view draws of it,
  // held news included (records/thread/card.js, `panelDrawnAtom`).
  function fieldBoxes(top: PanelRoute | null, get: AtomRead): PanelFieldProps {
    const thread = top?.thread ? threadOf(top, get(threadStateAtom)) : null;
    const drawn = thread ? get(panelDrawnAtom(thread.key)) : null;
    return {
      page: pageFieldProps(get),
      thread: Boolean(top?.thread),
      threadId: get(shownThreadAtom),
      reply: thread && drawn ? replyFieldProps(thread.key, drawn, get) : null,
    };
  }
  // The way out between the field and the Leaf icon: a search's, or a mode's while one
  // stands, on the page and in a thread alike. An open view's Close stands on the
  // view's own line (`closeAtFoot`); the menu's search, which holds the field while the
  // menu stands, has no ✕ of its own. It asks the keyboard's reading whether a mode
  // stands now (`modeSays`), so the draw a search's close makes, which no longer names
  // the search, draws no ✕ for it.
  const fieldExit = (
    search: SearchMode,
    top: PanelRoute | null | undefined,
    get: AtomRead = readAtom,
  ) => {
    if (search === "threads")
      return {
        label: "Close search",
        press: closeThreadSearch,
        disabled: false,
        action: null,
      };
    if (top && menuSearching()) return null;
    if (!search && modeSays(get) === null) return null;
    const exit = readPageControls(get, { exitOnly: true }).find((entry) => entry.exit);
    return exit ? { ...exit, press: () => exit.press?.(null) } : null;
  };

  // ---------- readings ----------
  // The threads the page draws, this tab's sends among them while the saved ones are
  // still on their way, so a thread the user just started opens and lists at once. A
  // count is a reading of the saved inventory, so the Leaf icon and tabs say one only once
  // it has arrived (`inventoried`).
  const threads = (get: AtomRead = readAtom) => get(threadStateAtom).collection.threads;
  const inventoried = (get: AtomRead = readAtom) =>
    get(threadStateAtom).collection.phase === "ready";
  const newCount = (get: AtomRead = readAtom) =>
    inventoried(get) ? threadCounts(threads(get)).unread : 0;
  const openCount = (get: AtomRead = readAtom) =>
    inventoried(get) ? threadCounts(threads(get)).open : null;

  // ---------- the views ----------
  // What each route the panel shows is, by its `view`, so the panel asks this table
  // rather than a route's name, and a new view is one entry here. A route names its
  // view and what that view shows. One that names a `thread` is that thread's view,
  // which draws the thread's card and whose height follows its messages, as the
  // header's "Opened" says (`holdThread`); every other view fits what
  // the user chose it to show and holds that (`refit`, `holdRoom`).
  // - `title`: its name, over it, on the way back to it and in the Escape that closes it;
  //   `quiet` where something in view already says it, so the heading names it to
  //   assistive tech alone, as On's tabs do.
  // - `row`: the menu leads to it by a row of the page's controls, which the panel then
  //   opens itself, those rows leading the menu in this order.
  // - `listed`: whether what it lists has arrived with the page's state. Until then it
  //   fits what it shows without holding that height (`holdRoom`), so the rows that
  //   arrive, after a wait or a failed read and its retry, set the height it holds.
  // Route keys and nesting parents (`panelRouteKey`, `panelRouteOver`, `pathToRoute`)
  // live in `panel-routes.ts` for `reducePanel` (`panel-state.ts`).
  const VIEWS: PanelViews = Object.freeze({
    menu: {
      title: () => "Menu",
      quiet: () => true,
      launcher: true,
    },
    threads: {
      title: () => "Threads",
      quiet: () => true,
      listed: inventoried,
    },
    thread: {
      title: (route, get) => threadTitle(route.thread, get(threadStateAtom)),
    },
    "on-list": {
      title: (_route, get) => tabLabel(get(store.atom).onListTab, get(agentAtom)),
      quiet: () => true,
      listed: (get) => get(onListsAtom).phase === "ready",
    },
    versions: {
      title: () => "Versions",
      launcher: true,
    },
    errors: {
      title: () => "Errors",
      launcher: true,
    },
    group: {
      title: (route) => route.group.label,
      launcher: true,
    },
  });
  const viewOf = <K extends PanelRoute["view"]>(
    route: RouteFor<K>,
  ): PanelView<RouteFor<K>> => VIEWS[route.view];
  const titleOf = (route: PanelRoute, get: AtomRead = readAtom) =>
    viewOf(route).title(route, get);
  // Whether the route is the view standing over the row.
  const showing = (route: PanelRoute, state: PanelUiState = store.peek()) => {
    const at = state.trail.at(-1);
    return Boolean(at && panelRouteKey(at) === panelRouteKey(route));
  };
  // Whether the On view stands on any of its tabs, itself or under a view it leads to,
  // such as a thread opened from Threads or a list from the menu, so the Leaf icon that opened
  // it closes it.
  const onViewStands = (state: PanelUiState = store.peek()) =>
    state.trail.some((level) => ON_VIEW.has(level.view));
  let opening = createOpening(store.peek().opening);
  const getOpening = () => {
    const id = store.peek().opening;
    if (opening.id === id) return opening;
    opening.markShown();
    opening = createOpening(id);
    return opening;
  };
  function stageBody(route: PanelRoute, get: AtomRead) {
    switch (route.view) {
      case "errors":
        return { kind: "errors" as const, props: errorsProps(route, get) };
      case "versions":
        return { kind: "versions" as const, props: versionsProps(get) };
      case "menu":
        return { kind: "menu" as const, props: menuProps(get) };
      case "group":
        return { kind: "menu" as const, props: groupProps(route.group.name, get) };
      case "threads":
        return { kind: "threads" as const, props: threadsProps(get) };
      case "on-list":
        return { kind: "on-list" as const, props: onListProps(get) };
      case "thread":
        return {
          kind: "thread" as const,
          threadKey: threadOf(route, get(threadStateAtom))?.key ?? route.thread,
        };
    }
  }
  function stageProps(route: PanelRoute, state: PanelUiState, get: AtomRead) {
    const thread = route.thread ? threadOf(route, get(threadStateAtom)) : null;
    return {
      openingKey: state.opening,
      route: route.view,
      threadId: thread?.id ?? null,
      question: threadQuestion(get, thread),
      rises: Boolean(route.thread),
      entry: route.thread ? null : state.entry,
      body: stageBody(route, get),
    };
  }

  // ---------- navigation ----------
  // Where the user stood in each list a view opened over (`placeOf`), which its way back
  // returns them to (`back`).
  const places = new WeakMap<PanelRoute, ListPlace>();
  // A list the panel opens, resolving with whether it stands once its arrival
  // completes (`transition`); a thread's view opens as the reading puts the thread here
  // (`arrive`).
  function open(
    route: PanelRoute,
    {
      replace = false,
      reopen = false,
      focus = true,
      entry = focus && !route.thread ? entering() : undefined,
    }: {
      replace?: boolean;
      reopen?: boolean;
      focus?: boolean;
      entry?: PanelEntering | undefined;
    } = {},
  ): Promise<boolean> {
    const before = getTrail().at(-1);
    if (before && panelRouteKey(before) === panelRouteKey(route) && !replace) {
      if (reopen) return arrival(getOpening());
      // A view the menu launches, such as Versions, hands the user back to the Leaf icon,
      // the menu's door, as the menu's own close does.
      if (viewOf(route).launcher) putAwayThen(() => {});
      else putAway();
      return Promise.resolve(false);
    }
    if (!viewOf(route).launcher) leavePageModes();
    const place = before && placeOf();
    const { next } = store.dispatch({
      _tag: "Open",
      route,
      replace,
      ...(entry ? { entry } : {}),
    });
    if (place && next.trail.at(-2) === before) places.set(before, place);
    if (nodes) openLayer(nodes.host);
    return transition(before);
  }
  // Asking to write is asking for the field, so a folded panel unfolds, and the field
  // stands for the page again, with nothing open above it.
  // How the act under way enters a list (panel-state.js, `PanelEntry`): led by a
  // pointer's press or not, under a coarse pointer or not, from the thread the user
  // stands in, on the page or in the panel.
  function entering(back: PanelEntering["back"] = null): PanelEntering {
    const stood = drawnThreadId(closestAcross(focused(readAtom), THREAD));
    return {
      press: pressLed(),
      coarse: coarsePointer.matches,
      stood: stood
        ? (threadNamed(stood, readAtom(threadStateAtom))?.key ?? null)
        : null,
      back,
    };
  }
  function clearRow() {
    const before = getTrail().at(-1);
    Atom.batch(() => {
      registry.set(restAtom, "row");
      store.dispatch({ _tag: "ClearRow" });
    });
    transition(before);
  }
  // The page's field is asked for; the view lands in it where the field stands for the
  // page (panel-view.js, `PageFieldAsked`).
  function focusPageField() {
    pendingLeaveReply = null;
    tellPanel(PanelAct.PageFieldAsked());
  }
  function writeOnPage() {
    leavePageModes();
    clearRow();
    focusPageField();
  }
  // The field standing for the page again, with the caret left to an arrival that
  // places it itself once the panel has committed (Resume writing, records/draft-resume.js,
  // `resumeDraft`). A caret this panel moved in its own commit would land after the
  // arrival's handoff, and read to it as the user going elsewhere.
  function openPageField() {
    leavePageModes();
    clearRow();
    pendingLeaveReply = null;
  }
  // The way back returns the user to the list as they left it, drawn afresh
  // (`returnTo`).
  function back() {
    backTo(null);
  }
  // The way back to `place`, the list's place history recorded for the entry a step
  // Back returns to (`putThreadAway`), else to the place the panel kept as the view
  // opened over the list (`places`), which a reload forgets; `intent` is that step's.
  function backTo(place: ListPlace | null) {
    const before = getTrail().at(-1);
    const after = getTrail().at(-2);
    const kept = place ?? (after && places.get(after)) ?? null;
    // The thread the way back leaves, whose row it returns to where the user stood on
    // none.
    const left = threadOf(before, readAtom(threadStateAtom));
    store.dispatch({
      _tag: "Back",
      entry: {
        ...entering({
          row: kept?.row ?? null,
          left: before ? panelRouteKey(before) : null,
          rowTop: kept?.rowTop ?? null,
          scroll: kept?.scroll ?? null,
        }),
        stood: left?.key ?? null,
      },
    });
    return transition(before);
  }
  // A press that puts the view away, the Leaf icon's or a door's, takes a user standing in
  // it back to the page, as Escape does (the `floating panel` rung), rather than
  // leaving focus on nothing as the view goes. One standing anywhere else stays there.
  function putAway() {
    const inside = Boolean(nodes && currentLocationIn(readAtom, nodes.opened));
    if (inside) letGo();
    close();
  }
  function close() {
    const before = getTrail().at(-1);
    Atom.batch(() => {
      store.dispatch({ _tag: "Close" });
      if (isPanelAnchored() && !readRow().response) anchoredRest.set("mark");
    });
    transition(before);
  }
  // A row's press puts away the view it stands in, the menu or a list it leads to, and
  // the command owns any navigation it causes. Hand back to the Leaf icon, the menu's door,
  // before its command runs, so the pressed row going takes no one's focus to the body:
  // a layer the command opens records the Leaf icon as where its close returns (dom/focus-layers.js,
  // `openLayer`), folding leaves the user on the Leaf icon it folds to, and a command that
  // places the user elsewhere still does. The hand-back comes before the state changes,
  // since Effect UI commits what is pending before a handler hears the Leaf icon's focus.
  // After it, Effect UI commits once per microtask and `box-motion-controller.ts` reports
  // the closed row rect while `!getTop()`, so the command runs against the cleared page
  // immediately and the panel commits once at the final state.
  function putAwayThen(run: () => unknown) {
    if (inPanel(readAtom)) focusLeaf();
    close();
    run();
  }

  // ---------- motion: CSS container transitions and the Leaf icon's gestures ----------
  // The box's motion stands with the box (`bind`, box-motion-controller.js), and moves
  // nothing while no box does.
  let deferHeightCount = 0;
  let motion: ReturnType<typeof createBoxMotionController> | null = null;
  type Motion = ReturnType<typeof createBoxMotionController>;
  const fadeMs = () => motion?.fadeMs() ?? 0;
  const gestureLeaf: Motion["gestureLeaf"] = (moment) => motion?.gestureLeaf(moment);
  const streamSend = () => motion?.streamSend();
  const isSending = () => motion?.isSending() ?? false;
  const captureHeight: Motion["captureHeight"] = (kind) => motion?.captureHeight(kind);
  const playPendingHeight: Motion["playPendingHeight"] = (options) =>
    motion?.playPendingHeight(options) ?? false;
  const extendViewMotion = () => motion?.extendViewMotion();
  const syncRoom: Motion["syncRoom"] = (view) => motion?.syncRoom(view);
  const holdThread: Motion["holdThread"] = (height) =>
    motion?.holdThread(height) ?? false;
  const holdRoom: Motion["holdRoom"] = (options) => motion?.holdRoom(options) ?? false;
  const refit: Motion["refit"] = (options) => motion?.refit(options);
  const observeThreadView: Motion["observeThreadView"] = (view, outlet) =>
    motion?.observeThreadView(view, outlet) ?? (() => {});
  const moveBox = (at: PanelNodes) =>
    createBoxMotionController({
      restBox: at.restBox,
      host: at.host,
      card: at.card,
      getTop: () => getTrail().at(-1),
      getOpening,
      listed: (top) => VIEWS[top.view].listed?.(readAtom) ?? true,
      openView: () => openView(),
      shownView: () => shownView(),
      readCorner,
      onRoomHeld: () => fitOpened(),
      isAnchored: isPanelAnchored,
      isFlipped: flippedAtom.peek,
      isFolded: () => isFolded(),
      getLeaf: drawnPanelLeaf,
    });
  // A view's arrival completes once the view stands (`Opening.shown`), unless a newer
  // opening has replaced it first, which wins: a thread opening in it shows what its
  // card holds back (panel-thread-controller.js, `showOpened`). It resolves with whether
  // the view stood. Whatever waits on a view the panel shows waits on the one arrival
  // that shows it; a list takes its room as the draw that shows it commits
  // (`afterCommit`).
  function arrival(opening: Opening) {
    return opening.shown.then(() => {
      if (getOpening() !== opening) return false;
      showOpened();
      return true;
    });
  }
  function transition(before: PanelRoute | null | undefined): Promise<boolean> {
    const after = getTrail().at(-1);
    const changed =
      (before ? panelRouteKey(before) : null) !== (after ? panelRouteKey(after) : null);
    // The view going away goes in the paint that draws the one arriving, whose words
    // fade in as the card transitions to its new height.
    if (changed) extendViewMotion();
    // Where no view arrives, nothing waits on the draw.
    if (!changed || !after) return Promise.resolve(false);
    const opening = getOpening();
    // A view arriving in a thread's place, or a thread's arriving, plays the box's
    // height once it has arrived, a send's included where the send starts the thread.
    const deferred = Boolean(before?.thread || after.thread);
    if (deferred) deferHeightCount += 1;
    return arrival(opening).then((stood) => {
      const current = stood && getOpening() === opening;
      const arriving = current ? shownView() : null;
      if (arriving && !isSending())
        playMotion(arriving, [{ opacity: 0 }, { opacity: 1 }], {
          duration: fadeMs(),
          easing: "linear",
        });
      if (deferred) {
        deferHeightCount -= 1;
        if (current && deferHeightCount === 0) playPendingHeight({ includeSend: true });
      }
      return stood;
    });
  }
  // The thread the panel's own act opens lands the user on its view once the view has
  // arrived, as a send does (`landSent`).
  function focusThread(route: PanelRoute, arrived: PromiseLike<boolean>) {
    const intent = retainUserIntent();
    void arrived.then(() => {
      const at = shownView();
      if (at && getTrail().at(-1) === route && intent()) landSent(at);
    });
  }

  // ---------- thread presentation and handoff ----------
  const {
    openView,
    mountView,
    mountReplyOutlet,
    drawn: threadDrawn,
    showNews,
    resolving,
    showOpened,
    hasPrimaryReader,
    isPackageReader,
    setReplyLanding,
    openInPackage,
    openRow,
    showForSample,
    openThread,
    showOnPage,
    captureCurrentLocation,
    restoreCurrentLocation,
    bind: bindThreadPresentation,
  } = createPanelThreadController({
    box: () => nodes,
    replyOutlet: () => nodes?.host.querySelector(".lf-fp-reply-outlet") ?? null,
    threadActions,
    registerChromeThreadPresentation,
    replyInput,
    fieldInput,
    holdThread,
    refit,
    observeThreadView,
    getTrail,
    getOpening,
    open,
    record: (key) => threadOpening.record(key, "primary"),
    arrive: () => arrive(),
    showThread,
    back,
    close,
    clearQuery: () => {
      store.dispatch({ _tag: "SetQuery", query: "" });
    },
  });

  // ---------- the Leaf menu ----------
  const {
    menuProps,
    groupProps,
    heardMenu,
    versionsProps,
    heardVersions,
    errorsProps,
    heardErrors,
  } = createMenuController({
    stateAtom: store.atom,
    refuseCopy: () => {
      store.dispatch({ _tag: "RefuseCopy" });
    },
    getStatus: status,
    observeFeedback,
    unseenErrors: (get = readAtom) => errorsWaiting(fieldReading(null, null, get), get),
    open,
    putAwayThen,
    openRow,
    getHeldCurrentLocation: () => heldCurrentLocation,
    getLeaf: () => drawnPanelLeaf() ?? nodes?.host ?? null,
    runPress: (press) => {
      pressReading(press).run();
    },
    replaceErrorsRoute: (id) => {
      store.dispatch({ _tag: "ReplaceErrors", id });
    },
  });

  function toggleFoldGroup(key: string) {
    refit();
    store.dispatch({ _tag: "ToggleFoldGroup", key });
  }
  const {
    joinedNoticeProps,
    settle: settleThreads,
    threadsProps,
    heardThreads,
  } = createThreadsController({
    stateAtom: store.atom,
    toggleFoldGroup,
    resumeDraft,
    openRow,
    putAwayThen,
  });

  // The view standing open.
  const shownView = (): HTMLElement | null =>
    nodes?.stage.querySelector<HTMLElement>(".lf-fp-view") ?? null;
  // The vertical list-walk rows drawn by the open view (`data-lf-walk-key` markers,
  // excluding Versions' horizontal Compare column).
  const listRows = (): HTMLElement[] => {
    const view = shownView();
    return view
      ? [
          ...view.querySelectorAll<HTMLElement>(
            "[data-lf-walk-key]:not([data-lf-walk-column])",
          ),
        ]
      : [];
  };
  // What names a list's row: its item's key, or the route a menu row opens. A row that
  // is one part of a keyed item, as an On line is, takes the item's.
  const rowKey = (row: HTMLElement) =>
    row.dataset.lfKey ??
    row.dataset.lfRow ??
    row.closest(".lf-fp-view [data-lf-key]")?.getAttribute("data-lf-key") ??
    null;
  // Where the user stands in the open list: the row focus is on, or on a
  // control of, as an On line's Discuss is of its item, where that row stands in the
  // list (`rowTop`), and how far the list is scrolled. Its way back (`back`) and
  // history's record of the entry (`listShown`) both keep it.
  const placeOf = (): ListPlace | null => {
    const view = shownView();
    if (!view) return null;
    const focusedNode = focused(readAtom);
    // In a list's search, the row its combobox names, read from the field as a thread
    // arriving over the list finds it (`arrive`).
    const searchInput = nodes?.searchInput;
    const at =
      searchInput && focusedNode === searchInput
        ? (searchInput.ariaActiveDescendantElement ?? focusedNode)
        : focusedNode;
    const row = at
      ? at instanceof HTMLElement && at.matches(".lf-fp-compare") && view.contains(at)
        ? at
        : listRows().find((node) =>
            renderedUnder(at, node.closest("[data-lf-key]") ?? node),
          )
      : null;
    return {
      row: row ? rowKey(row) : null,
      rowTop: row ? contentTop(row, view) : null,
      scroll: view.scrollTop,
    };
  };
  // Whether a list's row stands for the thread `id`: Threads' row, keyed by the thread,
  // or On's card, whose question it draws as a part of the thread (on-list-view.js,
  // `askedMessage`).
  // ---------- On: questions answered where they are read ----------
  const {
    chooseOnListTab,
    openOnList,
    panelLists,
    visibleOpenItem,
    afterCommit: afterOnListCommit,
    fitOpened,
    foldItem,
    showTask,
    selectArrangement,
    onListControlsAux,
    onTransition: onOnListTransition,
    onListProps,
    heardOnList,
    bind: bindOnList,
  } = createOnListController({
    stage: () => nodes?.stage ?? null,
    onListActions,
    withdraw,
    onMe,
    commentOnTarget,
    getOnListTab,
    selectOnListTab: (tab, entry) =>
      store.dispatch({ _tag: "SelectOnListTab", tab, ...(entry ? { entry } : {}) })
        .changed,
    entering,
    getOpenItem: (get = readAtom) => get(store.atom).openItem,
    toggleOpenItem: (key) => {
      store.dispatch({ _tag: "ToggleOpenItem", key });
    },
    setOpenItem: (key) => {
      store.dispatch({ _tag: "SetOpenItem", key });
    },
    getUnfolded: (get = readAtom) => get(store.atom).unfolded,
    toggleFoldGroup,
    getTop: () => getTrail().at(-1),
    getOpening,
    showingOnList: () => showing({ view: "on-list" }),
    shownView,
    hasPrimaryReader,
    open,
    close,
    openRow,
    refit,
    extendViewMotion,
    syncRoom,
    playPendingHeight: () => {
      if (deferHeightCount === 0) playPendingHeight();
    },
    tell: tellPanel,
  });

  // ---------- the head and the controls: the view's name, and its presses ----------
  // Threads' own search, which its search button and `/` in Threads open: a fresh
  // search the first time, and the one standing, words kept, after that. The view lands
  // the user in its field as it draws the search open (panel-view.js,
  // `onPropsChange`).
  function findThreads() {
    if (store.dispatch({ _tag: "OpenThreadsSearch" }).changed) refit();
  }
  // The view's head line, in two parts. First its name: the way back to the list it
  // opened over, a ‹ alone that names that list as its tooltip; the view's name
  // (`VIEWS`, `title`, and `quiet`), which for a thread says whether a title is on its
  // way (`threadHeadingWords` / `viewHeadingNodes`); and the facts the view states after
  // it. Then the view's presses, ended by its Close where the view has no tabs
  // (`closeAtFoot`).
  function headProps(
    top: PanelRoute,
    closeAtFoot: boolean,
    search: SearchMode,
    state: PanelUiState,
    get: AtomRead,
  ): PanelHeadProps {
    const view = viewOf(top);
    const parent = state.trail.at(-2);
    const thread = top.view === "thread" ? threadOf(top, get(threadStateAtom)) : null;
    let onPage = null;
    if (thread?.anchor) {
      const inMessage = Boolean(placedThread(get, thread.id)?.messageTarget);
      if (inMessage || threadOpening.showsOnPage(get, thread.key))
        onPage = {
          inMessage,
          says:
            !inMessage && wouldChoose(false) ? `${BESIDE_PASSAGES} from now on` : null,
        };
    }
    // The thread's controls as the view's card draws it, held news included (card.ts).
    const shown = thread ? get(panelDrawnAtom(thread.key)) : null;
    return {
      threadId: thread?.id ?? null,
      question: threadQuestion(get, thread),
      threadHead: shown && {
        resolved: shown.resolved,
        news: shown.news,
        resolution: resolutionProps(shown),
        unread: state.unreadSeat ? hasUnread(shown.source) : null,
      },
      backLabel: parent ? `Back to ${titleOf(parent, get)}` : null,
      title: titleOf(top, get),
      threadHeading: thread ? threadHeadingWords(get, thread) : null,
      quiet: Boolean(view.quiet?.(top)),
      threadKey: thread?.key ?? null,
      onPage,
      showClose: !closeAtFoot,
      closeUnoffered: Boolean(search) && !menuSearching(state) && closeAtFoot,
    };
  }
  // The On view's tabs: the menu, the two lists and Threads, at the controls' start,
  // where every other view's way back stands, since they name the view. The menu and
  // Threads are views of their own, so turning to or from either stands the other view
  // in its place (`onTab`). The user chose the menu as the first tab,
  // over a menu of its own standing over the Leaf icon, which reaches neither list nor
  // Threads; the Leaf icon opens the view on it, or on the list its marks point at.
  const TAB_LABELS = Object.freeze({ menu: "Menu", threads: "Threads" });
  function onTabsProps(current: PanelTabId, get: AtomRead): PanelControlsProps["tabs"] {
    const lists = panelLists(get);
    // A list is counted once the server's reading is in, as Threads is (`openCount`),
    // so no tab says 0 of a list the page can't read yet or offline.
    const counted = get(onListsAtom).phase === "ready";
    const agent = get(agentAtom);
    return ON_TABS.map((tab) => ({
      id: tab,
      label:
        tab === "menu" || tab === "threads" ? TAB_LABELS[tab] : tabLabel(tab, agent),
      current: current === tab,
      count:
        tab === "menu"
          ? null
          : tab === "threads"
            ? openCount(get)
            : counted
              ? lists[tab].length
              : null,
      command: current === tab || tab === "menu" ? null : ON_DOORS[tab],
    }));
  }
  // A tab keeps the user on it, as turning between the lists always has, so the press
  // that stands Threads in the list's place leaves focus on the Threads tab.
  function onTab(tab: PanelTabId, entry?: PanelEntering) {
    Atom.batch(() => {
      if (tab === "menu" || tab === "threads") {
        store.dispatch({ _tag: "SetQuery", query: "" });
        open({ view: tab }, { replace: true, focus: false, entry });
        return;
      }
      chooseOnListTab(tab, entry);
      if (!showing({ view: "on-list" }))
        open({ view: "on-list" }, { replace: true, focus: false, entry });
    });
  }
  // A view's foot, as its head line is in two parts: its tabs, then what stands beside
  // them, ended by its Close; a view outside ON_VIEW has no foot.
  function controlsProps(
    top: PanelRoute,
    search: SearchMode,
    state: PanelUiState,
    get: AtomRead,
  ): PanelControlsProps {
    const current =
      top.view === "on-list"
        ? state.onListTab
        : top.view === "threads"
          ? "threads"
          : "menu";
    const aux: PanelControlsProps["aux"] =
      top.view === "threads"
        ? { kind: "find", pressed: state.searching }
        : top.view === "on-list"
          ? onListControlsAux(get)
          : null;
    return {
      tabs: onTabsProps(current, get),
      aux,
      closeUnoffered: Boolean(search) && !menuSearching(state),
    };
  }

  // ---------- reactive commit lifecycle ----------
  function setRest(rest: ChromeRest) {
    const before = getTrail().at(-1);
    // Folding takes away whatever the user was on in the panel but the Leaf icon, so it
    // keeps them on the Leaf icon it folds to; from the page they stay where they are.
    const inside = inPanel(readAtom);
    Atom.batch(() => {
      registry.set(restAtom, rest);
      store.dispatch({ _tag: "SetRest", rest });
      transition(before);
    });
    if (inside) focusLeaf();
  }

  function afterCommit() {
    committedOpening = store.peek().opening;
    pendingLeaveReply = null;
    syncRoom();
    holdRoom({ fit: false });
    syncFlip();
    if (deferHeightCount === 0) playPendingHeight();
    afterOnListCommit();
  }

  // ---------- gestures ----------
  // The Leaf icon unfolds a folded panel (and opens On Me in the same step whenever
  // `leafOpens` points to On Me, whether clicked or pressed with `o`; `.` unfolds
  // only), and otherwise opens the On view on the tab its marks point at (`leafOpens`),
  // or puts the view away where it stands, a view it leads to included. Go-to's doors
  // open their view over the fold. Menu opens into its combobox search on desktop
  // (where empty ← and → turn the other tabs, and ↑ and ↓ pick a row without leaving
  // the field), and a finger reads the menu first, as it reads a thread before the
  // keyboard rises (panel-view.js, `entered`).
  function pressLeaf() {
    if (isPanelAnchored()) {
      const row = readRow();
      if (row.leafCloses) setRest("mark");
      else {
        const reading = fieldReading(getTrail().at(-1)?.thread ?? null);
        const door = leafOpens(reading);
        if (row.folded && anchoredUnfoldsSelection(door, reading)) setRest("row");
        else openDoor(door);
      }
      return;
    }
    if (isFolded()) {
      const opensUser =
        leafOpens(fieldReading(getTrail().at(-1)?.thread ?? null)) === "user";
      Atom.batch(() => {
        registry.set(restAtom, "row");
        if (opensUser) openDoor("user");
      });
      return;
    }
    if (onViewStands()) {
      putAway();
      return;
    }
    openDoor(leafOpens(fieldReading(getTrail().at(-1)?.thread ?? null)));
  }
  // A door to one of the panel's views, as the Leaf icon opens the one its marks point at and
  // Go-to's `g T`, `g M`, `g A` and `g V` press theirs: it opens the view with no
  // search words standing, turns On to the list it names (`openOnList`), or puts the
  // view away where it already stands, so the press that opened it closes it.
  function openDoor(door: PanelDoor) {
    Atom.batch(() => {
      store.dispatch({ _tag: "SetQuery", query: "" });
      if (door === "user" || door === "agent") openOnList(door);
      else {
        if (door === "threads") refit();
        open({ view: door });
      }
    });
  }
  // What the Leaf icon's marks count: what waits on the user, the threads with news, and the
  // drafts put away. Where no thread has news, the Leaf icon's unread dot turns grey for
  // drafts the user put away (records/draft-editors.js, `putAwayDraftsAtom`), and
  // pressing the Leaf icon opens Threads, which lists them (`leafOpens`). The user asked for
  // both, so a put-away draft stays in sight without opening Threads. A draft whose box
  // is open doesn't count, so typing in a box doesn't dot the Leaf icon. The page's own
  // draft is on no list, since the field shows it, so it counts while the folded panel
  // hides the field (`keptDrafts`), as a draft put away elsewhere on the page does.
  function keptDrafts(get: AtomRead) {
    const folded = isFolded(get(store.atom), get);
    return get(putAwayDraftsAtom).length + (folded && hasFieldDraft(get) ? 1 : 0);
  }
  function leafCounts(get: AtomRead = readAtom) {
    const news = newCount(get);
    const agent = news > 0 ? get(agentAtom) : "";
    return {
      onUser: get(onUserCountAtom),
      news,
      newsOnUser:
        news > 0 &&
        threads(get).some(
          (thread) => isNews(thread) && threadLeading(thread, agent)?.turn === "user",
        ),
      kept: news ? 0 : keptDrafts(get),
    };
  }
  // While folded onto `<lf-leaf-icon>`, a page selection unfolds the bare row instead
  // of opening Menu, unless unseen errors wait. Menu focuses its search input and clears
  // a desktop selection; on touch it hides the selection field — the finger's only route
  // to comment on selected words (`field-readings.ts`). On Me and Threads already keep
  // both the selection and the field.
  function anchoredUnfoldsSelection(
    door: keyof typeof LEAF_PRESSES,
    reading: ReturnType<typeof fieldReading>,
    get?: AtomRead,
  ): boolean {
    return (
      door === "menu" && reading.says === "selection" && !errorsWaiting(reading, get)
    );
  }
  // The tab a press on the Leaf icon opens the On view on, read from what its marks say: the
  // menu while a page mode stands (so the Leaf icon acts as its launcher interrupt without
  // leaving the mode) or while an error waits unseen in its Errors list, so the dotted
  // Leaf icon opens to the dotted row; else On Me while anything waits on the user; else
  // Threads while a thread holds a reply they have not read or a draft they put away, or
  // the fold hides the page's, which the field under Threads shows; else the menu.
  function leafOpens(
    reading: ReturnType<typeof fieldReading> | null,
    get: AtomRead = readAtom,
  ): keyof typeof LEAF_PRESSES {
    if (modeHolds(get) || errorsWaiting(reading, get)) return "menu";
    if (get(onUserCountAtom)) return "user";
    return newCount(get) || keptDrafts(get) ? "threads" : "menu";
  }
  // Folded, the Leaf icon's peek carries passing notices, since there is no field to show
  // them.
  function peekProps(folded: boolean, get: AtomRead = readAtom): PanelPeekProps | null {
    if (!folded) return null;
    const notice = passing(get);
    if (!notice) return null;
    const words = noticeWords(notice);
    return { kind: "notice", words: Array.isArray(words) ? words : [words] };
  }
  // Where the reader stood before stepping into the panel, which a row's command that
  // acts on that place gets back (records/history.js, `readPlace`).
  let heldCurrentLocation: ReturnType<typeof readPlace> | null = null;
  // It is still where they are on the page while they stand in the panel.
  const heldWhileIn = () => (inPanel(readAtom) ? heldCurrentLocation : null);
  // A press reads it before the press moves focus, which may put away what held it, and
  // the focus that press moves, a finger's included, which lands only after its release,
  // keeps it (dom/press.js, `pressing`).
  const fromThePage = pressRecords<boolean>();
  const holdFromPointer = (event: PointerEvent) => {
    if (inPanel(readAtom)) return;
    heldCurrentLocation = readPlace();
    fromThePage.keep(event, true);
  };
  // Keep keyboard focus on the Leaf icon when it remounts into another seat or the corner tile
  // (including after `display: none` blurs the outgoing seat before `whenChanges` runs).
  let focusedLeaf: HTMLElement | null = null;
  const leafHandlers = {
    onPointerDown: holdFromPointer,
    onAttached: (button: HTMLElement, seated: boolean) => {
      if (seated) standsFor(button, () => nodes?.host ?? null);
      if (focusedLeaf && focusedLeaf !== button) {
        focusedLeaf = button;
        focusDestination(button, "return");
      }
    },
  };
  const followLocation = () =>
    onCurrentLocation((node, _cause, left) => {
      // Entering the editable page comment field while a non-thread view stands open
      // closes that view so bare `Comment…` stands alone over the page (matching `g C`).
      const field = pageField();
      if (node && node === field && !field.readOnly && getTrail().length > 0) {
        clearRow();
      }
      const inside = underPanel(node);
      const leaf = drawnPanelLeaf();
      if (node && node === leaf) focusedLeaf = leaf;
      else if (node || (focusedLeaf && focusedLeaf.isConnected && drawn(focusedLeaf)))
        focusedLeaf = null;
      // Stepping in from the page holds where the user was, and from nowhere holds no
      // place. A row the panel just took away, as a pressed menu row hands the user to the
      // Leaf icon, is no longer under the panel but came from it, and holds nothing.
      if (inside && !left && !fromThePage.kept()) heldCurrentLocation = null;
      else if (inside && left?.isConnected && !underPanel(left))
        heldCurrentLocation = readPlace(left);
      // While unanchored, focusing the open row (e.g. clicking the editor before scrolling
      // back to a seat) keeps it open on re-anchor; leaving an empty unanchored row clears
      // any carried open state so it does not pop back open when the seat returns, while
      // leaving visible typed words untouched so scrolling never hides them.
      if (hasAuthoredLeafIcon() && !isPanelAnchored() && !getTrail().length) {
        if (inside && node !== drawnPanelLeaf()) {
          const row = readRow();
          if (!row.folded && row.canClose) anchoredRest.set("row");
        } else if (!inside && !hasFieldDraft()) {
          anchoredRest.set("mark");
        }
      }
    });
  // A press away from the panel puts away what stands open above the row (dom/press.js,
  // `onPressAway`). A press in a modal over the panel is not on the page (`overPanel`).
  const putAwayFrom = (host: HTMLElement) =>
    onPressAway(
      (path) =>
        (getTrail().length > 0 || readRow().bareAnchored) &&
        !path.includes(host) &&
        nativeModalAdmits(host),
      () => (getTrail().length > 0 ? close() : setRest("mark")),
    );

  // ---------- keyboard, doors, and cover give-way ----------
  const {
    clearFor,
    doors,
    bind: bindKeys,
  } = createPanelKeyboardController({
    box: () => nodes,
    focusLeaf,
    inPanel,
    underPanel,
    onMeLists: onMe.lists,
    viewOf,
    getTrail: (get) => get(store.trailAtom),
    getOpenItem: visibleOpenItem,
    getQuery: (get) => get(store.atom).query,
    clearQuery: () => {
      refit();
      store.dispatch({ _tag: "SetQuery", query: "" });
      const searchInput = nodes?.searchInput;
      if (searchInput && focused(readAtom) !== searchInput)
        focusDestination(searchInput, "return");
    },
    threadsSearching: (get) => get(store.atom).searching,
    getOnListTab: (get) => get(store.atom).onListTab,
    openDoor,
    back,
    close,
    setRest,
    restAtom,
    isAnchored: (get) => get(panelAnchoredAtom),
    isFolded: (get) => isFolded(get(store.atom), get),
    canCloseRow: (get) => readRow(get(store.atom), get).canClose,
    leafCloses: (get) => readRow(get(store.atom), get).leafCloses,
    foldItem,
    closeThreadSearch,
    leafOpensNow: (get) =>
      leafOpens(
        fieldReading(get(store.trailAtom).at(-1)?.thread ?? null, null, get),
        get,
      ),
    pressLeaf,
  });

  // A thread arriving in the view, which the reading of where the open thread is drawn
  // puts here as a route the panel's reader takes does (its `reveal`) or the panel's
  // own act does (`showThread`), opens as any view does (`transition`), once per
  // opening: over the list it opens from, whose place its way back returns to
  // (`places`), and leaving the page's mode, which a thread Leaf placed here keeps, as a
  // send's last resort does (dom/keyboard/AGENTS.md, "Escape"). A view already standing
  // for the opening, as one a move Leaf made drew, or an arrival asked again, completes
  // as it stands (`arrival`), and with no thread here nothing arrives. It lands no one;
  // the route that opened the thread does (records/thread/destination.js). A move Leaf
  // makes into the primary draws the thread here with no arrival, as a view the user
  // didn't open (`carry`).
  function arrive(): Promise<boolean> {
    const route = getTrail().at(-1);
    if (!route?.thread) return Promise.resolve(false);
    // The view standing as the thread arrives: its own, where a move Leaf made drew it
    // here before the route, or the one the thread arrives in place of, whose reply's
    // editing session then ends, as the way back ends it (`createPanelStore`, `letGo`).
    const standing = drawnThreadId(shownView());
    const drawn = threadOpening.drawn(readAtom);
    const again = standing !== null && standing === drawn?.id;
    const before = store.peek().under?.thread;
    if (standing && !again && before && before !== route.thread) dismissReply(before);
    store.arrive(route.thread, { open: Boolean(shownView()), again });
    const opening = getOpening();
    if (opening.arrived) return arrival(opening);
    opening.arrived = true;
    if (!drawn?.placed) leavePageModes();
    if (opening.drawn) return arrival(opening);
    const parent = getTrail().at(-2) ?? null;
    if (parent && shownView()?.dataset.lfRoute === parent.view) {
      const place = placeOf();
      if (place) places.set(parent, place);
    }
    if (nodes) openLayer(nodes.host);
    return transition(parent);
  }
  // A thread the panel's own act opens here, as a page comment's send starts one or a
  // live sample's host shows one: the opening records it in the primary, the view draws
  // it (`createPanelStore`), and the user lands on it once it has arrived
  // (`focusThread`). It resolves with whether the thread's view stood. Where the page's
  // package draws its conversations, its reader shows the thread itself, and says when
  // it has.
  function showThread(key: string, { focus = true } = {}): Promise<boolean> {
    if (isPackageReader())
      return Promise.resolve(
        openInPackage(key, { part: "thread", focus, travel: false }),
      ).then(() => true);
    threadOpening.record(key, "primary");
    const top = getTrail().at(-1);
    if (top?.thread !== threadByKey(key, readAtom(threadStateAtom))?.key)
      return Promise.resolve(false);
    const arrived = arrive();
    if (focus && top?.thread) focusThread(top, arrived);
    return arrived;
  }

  // Giving way to a page mode as it enters, unless the mode keeps an open view
  // (dom/page-modes.js, `PageModeSurfaces`): an anchored panel rests at its mark, and the
  // views open go away.
  function yieldToMode() {
    if (isPanelAnchored()) anchoredRest.set("mark");
    if (getTrail().length) putAway();
  }

  // Each moment the Leaf icon answers has a beat of its own (transport/notifications.js), so
  // it plays once per moment directly on the Leaf icon's mark without rebuilding the panel.
  const playGesture = (next: {
    moment: Parameters<typeof gestureLeaf>[0] | null;
    beat: number;
  }) => {
    if (next.beat === answered) return;
    answered = next.beat;
    if (next.moment === "on-me-empty") {
      clearedAtom.set(true);
      if (clearedTimer !== null) clearTimeout(clearedTimer);
      clearedTimer = setTimeout(() => {
        clearedTimer = null;
        clearedAtom.set(false);
      }, CLEARED_MS);
    } else if (next.moment === "new-on-me") {
      if (clearedTimer !== null) {
        clearTimeout(clearedTimer);
        clearedTimer = null;
      }
      clearedAtom.set(false);
    }
    if (next.moment) gestureLeaf(next.moment);
  };
  const followGestures = () => {
    const stop = registry.subscribe(gestureAtom, playGesture);
    playGesture(registry.get(gestureAtom));
    return () => {
      stop();
      if (clearedTimer !== null) clearTimeout(clearedTimer);
      clearedTimer = null;
    };
  };
  // The box's height moves as the panel folds, widens or turns to another view.
  const panelSizeStateAtom = Atom.make((get) => {
    const state = get(store.atom);
    const top = state.trail.at(-1) ?? null;
    return `${isFolded(state, get) ? 1 : 0}:${expandedNow(top, hasFieldDraft(get), state, get) ? 1 : 0}:${top?.view ?? ""}`;
  });
  const readSize = () => ({
    folded: isFolded(),
    expanded: expandedNow(),
    view: getTrail().at(-1)?.view ?? null,
  });
  const followSize = () => {
    let prevSize = readSize();
    return registry.subscribe(panelSizeStateAtom, () => {
      const next = readSize();
      if (next.folded !== prevSize.folded)
        captureHeight(next.folded ? "fold" : "resize");
      if (next.expanded !== prevSize.expanded && !next.folded)
        captureHeight(
          !prevSize.view && !next.view && !prevSize.folded
            ? "expand"
            : prevSize.view && prevSize.view === next.view && !prevSize.folded
              ? "open-expand"
              : "resize",
        );
      prevSize = next;
    });
  };

  // The panel's work on its box, while the box stands: the box's Mount binds it as the
  // document's root draws the box, and releases it as the box goes (`features`,
  // `PanelHost`), with every listener, observer and registration it made. It reads the
  // shell the view draws in the box (`nodes`), hears presses and the pointer on it,
  // moves the box (box-motion-controller.js), registers the panel as the page's primary
  // thread presentation, declares the panel's keys, and follows where the user is, the
  // panel's state and the moments the Leaf icon answers.
  function bind(host: HTMLElement): () => void {
    const shell = (selector: string) => {
      const node = host.querySelector(selector);
      if (!(node instanceof HTMLElement))
        throw new Error(`Floating panel template is missing ${selector}`);
      return node;
    };
    const searchInput = host.querySelector("input.lf-fp-search");
    if (!(searchInput instanceof HTMLInputElement))
      throw new Error("Floating panel template is missing its search input");
    const at: PanelNodes = {
      host,
      card: shell(".lf-fp-card"),
      opened: shell(".lf-fp-opened"),
      stage: shell(".lf-fp-stage"),
      head: shell(".lf-fp-head"),
      field: shell(".lf-fp-field"),
      editorSeat: shell(".lf-fp-editors"),
      restBox: shell(".lf-fp-rest-box"),
      searchInput,
    };
    nodes = at;
    // Back can expose a menu command or the page itself. The browser counts
    // clicks at mousedown. A continuation still aimed inside the old button
    // can press that button again (Next match), never its replacement. Moving
    // to a different target or starting a new run hands the pointer back.
    let run: { button: WeakRef<Element>; box: DOMRect } | null = null;
    const pressRun = (event: MouseEvent) => {
      const button =
        event.button === 0 &&
        event.target instanceof Element &&
        host.contains(event.target)
          ? event.target.closest("button")
          : null;
      if (
        event.button === 0 &&
        event.detail > 1 &&
        run &&
        button !== run.button.deref() &&
        holds(run.box, event.clientX, event.clientY)
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        claimReleaseClick();
        return;
      }
      run = button
        ? { button: new WeakRef(button), box: button.getBoundingClientRect() }
        : null;
    };
    document.addEventListener("mousedown", pressRun, true);
    host.addEventListener("pointermove", pointerMoved);
    host.addEventListener("pointerleave", pointerLeft);
    lengthWatch.observe(at.field);
    const stops = [bindField(at)];
    const moving = moveBox(at);
    motion = moving;
    stops.push(bindThreadPresentation(at), bindOnList());
    holdPagePlace(heldWhileIn);
    host.addEventListener("pointerdown", holdFromPointer, true);
    setLeafHandlers(leafHandlers);
    stops.push(
      followLocation(),
      putAwayFrom(host),
      bindKeys(),
      followStore(at.editorSeat),
      followGestures(),
      followSize(),
    );
    return () => {
      for (const stop of stops) stop();
      document.removeEventListener("mousedown", pressRun, true);
      host.removeEventListener("pointermove", pointerMoved);
      host.removeEventListener("pointerleave", pointerLeft);
      host.removeEventListener("pointerdown", holdFromPointer, true);
      lengthWatch.disconnect();
      stopFlipWatch?.();
      stopFlipWatch = null;
      setLeafHandlers(null);
      holdPagePlace(() => null);
      moving.release();
      if (motion === moving) motion = null;
      if (nodes === at) nodes = null;
    };
  }

  return {
    // What the panel's view and the Leaf icon draw by, around each draw of the root,
    // and what they act by (`createPanel`).
    drawing: {
      read: (get: AtomRead) => panelProps(get),
      bind,
      // Before a draw of the root writes anything, told whether it draws a new reading,
      // where the user is in the panel, held across it: where a draw takes their node
      // away, they land on the node its key (`data-lf-key`) marks now, else on the view
      // the same opening still shows, else, where they left a thread's reply for no view,
      // on the Leaf icon (dom/focus-holds.js, `holdFocus`), unless a control a widget in
      // a message contributes dropped them and its contribution places them
      // (features/contribution-controls.js, `contributionTakesUserFrom`); once a draw of
      // a new reading has written, the panel's own work after it (`afterCommit`); and
      // once any draw has, the judge of the press in the view the draw shows
      // (box-motion-controller.js, `judgePress`).
      before: (fresh: boolean) => {
        drawingProps = fresh;
        keeping = nodes ? holdFocus(nodes.host, { key: "data-lf-key" }) : null;
      },
      after: () => {
        const keep = contributionTakesUserFrom(getLastLocation()) ? null : keeping;
        keeping = null;
        void keep?.(
          () => (store.peek().opening === committedOpening ? shownView() : null),
          () =>
            pendingLeaveReply?.() && !getTrail().at(-1)?.thread && !activeSearch()
              ? drawnPanelLeaf()
              : null,
        );
        if (drawingProps) {
          drawingProps = false;
          afterCommit();
        }
        motion?.judgePress();
      },
      heard: heardPanel,
      settleThreads,
      thread: { drawn: threadDrawn, resolving },
      acts,
    },
    yieldToMode,
    clearFor,
    pageComment,
    doors,
    showForSample,
    openThread,
    showTask,
    captureCurrentLocation,
    restoreCurrentLocation,
    // Putting the open thread's view away, which the entry's thread address asks for
    // (records/thread/address.js). Where an entry's record names a list, the list shows
    // as the user left it: the view gives way to it where it stood over it, by its way
    // back, which returns the list as the panel kept it (`back`); else the list opens,
    // or stays, as after a reload, which forgets the views the panel stood, On on the
    // tab it stood at, and stands on the row the record names,
    // the one the user left by, else on the row of `from`, the thread the user was in,
    // wherever it showed, and where it was read to once what it holds has drawn, unless
    // the user has moved since (`intent`). `listShown` names the list that stands open,
    // the On tab, the row focus is on in it and how far it was read, which the record
    // keeps (records/history.js). The lists it names are those whose route is the view's name
    // alone, as Threads, On and Versions are; one a route qualifies, as a
    // menu group or Errors, stays shut.
    // Whether an element is one of the controls a mode puts in the row to close itself
    // (**The row**): the field's end press (`Close esc`) and the ✕ beside it, but not
    // the field itself (which wears `C` for `g C`, or `c` for a thread's reply) or the
    // Leaf icon, and nothing while a search holds the field. Read from the dispatcher, as
    // `modeHolds` is, so it answers in the task that arms a mode, before the row
    // draws it. Go-to, itself a mode, leaves these controls out of its map
    // (page-keys/go-to-sequence.js), since each would only end it.
    heldByMode: (element: Element) =>
      modeHolds(readAtom) &&
      !activeSearch() &&
      element.closest(".lf-fp-row") !== null &&
      element.closest(".lf-fp-exit, .lf-compose-press, .lf-stop-press") !== null,
    putThreadAway: (list: RecordList | null, from: string | null) => {
      const top = getTrail().at(-1);
      const route = list && ({ view: list.view } as PanelRoute);
      if (list?.tab) chooseOnListTab(list.tab);
      if (
        threadOf(top, readAtom(threadStateAtom)) &&
        route &&
        getTrail().at(-2)?.view === route.view
      )
        return backTo(list);
      if (threadOf(top, readAtom(threadStateAtom))) close();
      const opened = route && !showing(route) ? open(route, { focus: false }) : null;
      // With no list to return to, nothing the panel draws is waited on.
      if (!list) return Promise.resolve();
      // The view returns the user to the list as they left it (panel-view.js,
      // `PutAway`); the entry waits for the list to stand still.
      tellPanel(
        PanelAct.PutAway({
          row: list.row,
          from: from
            ? (threadNamed(from, readAtom(threadStateAtom))?.key ?? null)
            : null,
          rowTop: list.rowTop,
          scroll: list.scroll,
          coarse: coarsePointer.matches,
        }),
      );
      return Promise.resolve(opened).then(
        () => new Promise((settled) => afterSettling(() => settled(undefined))),
      );
    },
    listShown: () => {
      const top = getTrail().at(-1);
      const place = top && placeOf();
      if (!place || Object.keys(top).some((part) => part !== "view")) return null;
      return {
        view: top.view,
        tab: top.view === "on-list" ? getOnListTab() : null,
        ...place,
      };
    },
    // The anchored comment box opening in its home in the row (panel-view.js) clears
    // the row for it, where the anchored comment box then takes the caret
    // (annotations/composing/surface.js, `boxPositioned`).
    revealResponse: clearRow,
    // The thread whose row in Threads holds `under`, the element under the pointer, and
    // the row Threads draws for a thread, through which hover links a row and its
    // passage both ways (annotations/comment-marks.js, `row`). Each asks the rows' own markup, so
    // a pointer move costs the same however many threads Threads lists.
    hoveredThread: (under: Element | null) => {
      const row = showing({ view: "threads" })
        ? closestAcross(under, THREAD_ROW)
        : null;
      return row instanceof HTMLElement
        ? (threadByKey(row.dataset.lfKey, readAtom(threadStateAtom))?.id ?? null)
        : null;
    },
    threadRow: (id: string) => {
      const key = threadByKey(id, readAtom(threadStateAtom))?.key;
      return key && showing({ view: "threads" })
        ? (shownView()?.querySelector(
            `${THREAD_ROW}[data-lf-key="${CSS.escape(key)}"]`,
          ) ?? null)
        : null;
    },
  };
}

/** The floating panel and the Leaf icon as the document's root draws them
 *  (`features`), from what the panel holds and does (`panelCore`), with what the rest
 *  of the page asks of the panel. The view's reading is typed by what the panel's core
 *  reads (panel-view.js, `FloatingPanelProps`), so the core is built apart from the
 *  view that draws it. */
export function createPanel(options: PanelOptions) {
  const { drawing, ...asked } = panelCore(options);
  // ---------- the panel and the Leaf icon as the document's root draws them ----------
  // What the view and the Leaf icon draw, from the root's first draw.
  const reading = UiAtom.share(
    Atom.make((get) => drawing.read(get)),
    { name: "FloatingPanel.reading" },
  );
  // The panel's work around each draw of the root (`panelCore`, `before`, `after`).
  const PanelFlush = flushSubscription(
    "FloatingPanel.flush",
    () => ({ before: drawing.before, after: drawing.after }),
    reading.atom,
  );
  // The panel's work on its box, from the host the box draws, for as long as the box
  // stands (`panelCore`, `bind`).
  const PanelHost = Mount.make("FloatingPanel.host", {}, (box: HTMLElement) =>
    Effect.gen(function* () {
      const drawn = box.firstElementChild;
      if (!(drawn instanceof HTMLElement))
        throw new Error("The floating panel's box drew no host");
      yield* Effect.acquireRelease(
        Effect.sync(() => drawing.bind(drawn)),
        (release) => Effect.sync(release),
      );
      return Component.noop;
    }),
  );
  // Each event the view and the Leaf icon say runs the panel's act (`panelCore`, `heardPanel`); one
  // it fails to act on is reported and the panel goes on.
  const heard = HearPanel.toLayer(
    Effect.succeed(({ event }: { event: FloatingPanelEvents }) =>
      Effect.sync(() => {
        try {
          drawing.heard(event);
        } catch (error) {
          reportError(error);
        }
      }),
    ),
  );
  // The view's services: what it says, the open thread's card's place in it (its
  // reply box, its landing and its resolution's hold, records/thread/card.js,
  // `PanelThread`), how it settles Threads' list, and what happened outside it that
  // lands the user in it (`acts`).
  const PanelView = Component.provide(
    FloatingPanelView(reading),
    Layer.mergeAll(
      Layer.succeed(PanelThread, PanelThread.of(drawing.thread)),
      threadResolution,
      Layer.succeed(PanelActs, PanelActs.of({ acts: drawing.acts })),
      SettleThreads.toLayer(
        Effect.succeed(({ inResolved }: { inResolved: boolean }) =>
          Effect.sync(() => drawing.settleThreads(inResolved)),
        ),
      ),
    ),
  );
  // The panel, in the chrome's foreground: a box at the chrome root's corner
  // (chrome.css, `.lf-foreground`) that a press between the panel's controls focuses,
  // rather than the page's body. An export's panel stands hidden, and works on nothing.
  const Panel = Html.component({
    name: "leaf/FloatingPanel",
    props: FloatingPanel.props,
    model: Schema.Null,
    message: PanelMessage,
    reads: { panel: reading },
  }).make({
    subscriptions: () => (offlineInteractive ? [] : [PanelFlush]),
    init: () => null,
    update: {
      Heard: ($, { event }) => $.run(HearPanel.make({ event })),
    },
    view: (h) => {
      const box = h.div.class("lf-ui lf-foreground").attr("tabindex", "-1");
      return (
        offlineInteractive ? box.attr("hidden", "") : box.onMount(PanelHost())
      ).children(
        PanelView(h, {
          props: landing(h.reads.panel),
          onEmit: (event) => PanelMessage.Heard({ event }),
        }),
      );
    },
  });
  // Leaf's icon where the page seats it (`<lf-leaf-icon>`, readings/seat.js), which
  // draws the panel's Leaf icon while the panel stands anchored to it.
  const LeafIcon = Html.component({
    name: "leaf/LeafIcon",
    props: LeafIconFeature.props,
    model: Schema.Null,
    message: PanelMessage,
    reads: { panel: reading, seat: PanelSeat },
  }).make({
    init: () => null,
    update: {
      Heard: ($, { event }) => $.run(HearPanel.make({ event })),
    },
    view: (h) => {
      const { node, overrides } = h.props;
      const id = h.id("seat");
      const seated = h.reads.seat === id;
      const { panel } = h.reads;
      const attrs = blockAttributes(node, mergeSourceAttrs(node, overrides?.attrs));
      const el = withSource(
        h
          .el("lf-leaf-icon")
          .attrs(attrs)
          .attr("data-lf-panel-seat", seated ? "" : undefined)
          .onMount(WatchLeafIcon({ id, open: seated && panel.rest === "row" })),
        node,
      );
      return seated
        ? el.children(
            h.span
              .class("lf-chrome lf-fp-seat")
              .onMount(KeepChromeKeys())
              .children(
                panelLeafView(h, {
                  leaf: panel.leaf,
                  badges: panel.badges,
                  seated: true,
                  unfocused: panel.unfocused && panel.stage === null,
                  onPress: PanelMessage.Heard({
                    event: FloatingPanelEvents.PressedLeaf(),
                  }),
                }),
              ),
          )
        : el;
    },
  });
  // The page's box goes while a thread's view holds the field, and comes back as that
  // view goes (panel-view.js, `fieldBoxes`), so the panel keeps the page draft's editing
  // session for the root's life: the box drawn again takes up the caret and history the
  // last held (records/editor-sessions.js), as the comment surface keeps the comment's.
  // Its Subscriptions, Mounts and Commands run on the Scheduler of the context this
  // Layer is built in rather than of the root that draws it, so it brings Effect UI's
  // sync Scheduler, as the margin's chrome does (margin-card.js, `chrome`): what the
  // user types in the field reaches its draft in the task they type in.
  const features = {
    panel: Layer.merge(
      FloatingPanel.toLayer(Panel.pipe(Component.provide(heard))),
      Layer.effectDiscard(
        Effect.gen(function* () {
          yield* (yield* EditorSessions).keep(PAGE_DRAFT);
        }),
      ),
    ).pipe(Layer.provide(Layer.succeed(Scheduler.Scheduler, syncScheduler))),
    icon: LeafIconFeature.toLayer(LeafIcon.pipe(Component.provide(heard))),
  };
  return { ...asked, features, reading };
}
