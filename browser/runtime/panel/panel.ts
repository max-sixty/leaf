/* The floating panel: Leaf's chrome, as one box hovering over the foot of the page, and
 * its owner, built around Effect UI. Its state is atoms its acts write (panel-state.js's
 * store, the rest, and what its box reads of the pointer and the page); the view and the
 * Leaf icon read what they draw from the panel's reading (`reading`), with no second
 * description of it as props; each press in the view runs the Command that does it
 * (presses.js), those that act on the panel's parts provided from them (`commands`);
 * the panel's work on its box runs as the box's
 * Mount (`PanelHost`), around each draw of the root among it (`bind`); and the page's
 * search is page search's (annotations/composing/page-search.js), whose state the view
 * reads and whose words it finds, so the panel takes no part in it. It
 * presents what other owners hold, so it reads their readings and calls their commands:
 * the status (page-status.js), the page's controls (`pageControls`,
 * base/page-controls.js), the threads (`readThreads`), the work lists (`workListsAtom`),
 * the versions (features/version-picker.js, features/version.js), the drafts
 * (records/drafts.js), the passing notices (transport/notifications.js) and the errors
 * (transport/errors.js). It decides only how they are shown.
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
 *   custom-layout pages start folded to the Leaf icon; `.` folds and unfolds, and either
 *   stays as it was left across pages (`rest`). A press on the folded Leaf icon opens
 *   Threads over the fold, which putting it away returns to. Words a finger selects
 *   unfold it while they stand, unless the user folds it over them (panel-state.js,
 *   `unfoldsToOffer`).
 *   Once the page presents, its status tooltip keeps the explanation it opened for
 *   one pointer or focus exposure, so news and aging words cannot move text being
 *   read. The next exposure, including a return from a hidden tab, reads the current
 *   status. The Leaf icon's tone, counts and accessible name stay live, and notices
 *   answering a gesture show immediately.
 * - **The row**: the comment field, and at its end the Leaf icon, coloured by the agent's
 *   state, counting what waits on the user on a badge over its corner, with a dot
 *   while a thread holds a reply they have not read, as it does folded. A press on it
 *   always opens Threads, whatever its marks say, with the field, the page's comment box,
 *   under it (leaf-press.js, `press`): a press the user makes without looking has to land
 *   in the same place each time. The user chose this over a press that follows the marks,
 *   accepting that Questions is one tab further, or `g Q`. The Leaf icon stands on the side
 *   it folds to. While a search or a mode stands, the ✕ that ends it stands
 *   between the field and the Leaf icon, so the mode always has a way out on screen, and
 *   the Leaf icon keeps its place, since it says the agent's state and leads to the rest. A
 *   mode owns the
 *   row while it stands, on the page and in a thread alike: the field's mode chip names it
 *   beside its ✕ in a word ("Draw", "Go to"; its scope's `says`), as a search's chip
 *   names its scope beside its own ✕ (`modeName`). A mode that still takes the user's
 *   presses is named on screen whatever else stands. A panel folded to the Leaf icon
 *   shows the row while a page mode stands, and folds again as it ends; Go-to leaves
 *   the fold, since its hints show it (`panelRow`). Versions opens over a mode, the
 *   menu behind it, and gives it back on Escape; while the menu stands its search holds the
 *   field, and the mode's name and ✕ stay beside the search, which has no ✕ of its own. Outside the
 *   menu the field takes no words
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
 *   Threads is the tabbed view's tab rather than a mark of its own, since Questions already
 *   lists a thread message that waits on the user, which the user chose over a Threads
 *   mark in the row. Rejected, by the user: a press on the row's end pressing Next question
 *   with `q` beside its count: a second place for a press and its key, where the
 *   field's end already offers the moment's. Nothing else stands in the row, so the
 *   field's width follows only the user's own moves, and what its end says never
 *   slides. The empty field says one thing at a time, the agent's status at rest, and
 *   its end the one press that matters most then (field-readings.js says which, for
 *   how long, and why). No transient message adds a row. A pointer resting on the field
 *   reads its words whole, as its `title`, where the field cuts them short, as it cuts a
 *   long status, which the user asked for (`cuts`, records/comment-field.js). Words the field shows whole
 *   have no title, since the user rejected a tooltip repeating them over the page. The Leaf menu holds the full status, and the Errors list, where an error
 *   the field has passed or no box stands for waits, with a dot on the Leaf icon, on the Menu tab and on Errors until the user opens the list
 *   (`errorsListView`, errors-list.js), each copying with its context. The user asked for Errors to show
 *   in red that it is what the Leaf icon's dot marks, which a count in the accent's ink
 *   leaves unclear.
 *   The keys that send are Send's hover name, where Return sends with
 *   Shift+Return's new line beside it (records/comment-field.js).
 * - **Opened**: a view above the same row (the tabbed view, whose tabs are the menu,
 *   Questions, Tasks and Threads; or a thread), what the user reads or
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
 *   and at the bottom-right of the tabbed view's tabs makes ✕ jump corners as the user
 *   moves between a list and a thread, so the panel has no single place for closing an
 *   open view. Replacing inline ✕ with a hover corner mark would clash with Resolve on a
 *   thread header, diverge from thread cards and dialogs, and still need a permanent
 *   control on touch. A thread has no foot, so its reply stands right under its messages.
 *   Where a view's presses don't fit beside ‹, as on a narrow phone beside Next unread
 *   and Show on page, they take a line of their own under its name, Close still last; a
 *   thread's news stands with its name, so its arrival never moves them. The user chose
 *   this over a row of controls between a thread and its reply, where Resolve and Close
 *   stand with the way back as ‹ Threads among them. Rejected: Threads › before the name,
 *   which takes room from the name; a ‹ hanging off the box beside the Leaf icon, far
 *   from the name it leads away from; and no way back, which leaves a pointer two presses
 *   from Threads. The field below keeps its width while a view stands, at rest and
 *   widened alike, which the user chose over Close in the row, which takes room from the
 *   field at rest; only a search's or a mode's ✕ stands there then (**The row**). The
 *   panel stands on the window's foot, so a view grows and shrinks from its top edge, and
 *   its head line moves with it (a phone's thread can stand at the window's top instead,
 *   and grows down; thread-place.ts): news, such as an answer growing a thread, carries the
 *   thread's presses up with its name. A press on the head line that grows the view holds
 *   its height as it acts, so the presses there stay under the pointer for the next
 *   press, as a press in the view holds it (`judgePress`); Resolve, which takes the
 *   thread away, opens the next one at its own height (`resolveLanding`). It lasts while
 *   it is used: Escape, a press on the page, entering the page's field (for any
 *   non-thread view, so bare `Comment…` stands alone over the page), or travel to a place
 *   on the page it would stand over once landed (`clearFor`) puts it away. In a thread,
 *   the first Escape leaves its reply field since the caret is the innermost thing open,
 *   and the second puts the view away. A `q` walk on to a stop the view leaves in sight
 *   keeps it open, which the user chose. One Escape puts away a thread opened over a list,
 *   such as Threads or Questions, as it does any other view; Back returns to that list, as
 *   the ‹ does.
 *   The user chose this over Escape stepping back to Threads at the thread's row, with a
 *   second Escape putting the list away. A thread's view also goes when a route, such as
 *   the `t` walk, opens a thread's card on the page or takes the user into a comment's
 *   box, so one thread stands open (`reveal`; the user chose this, so a walk doesn't
 *   leave the panel's thread under the card it opens). A card's Open in panel moves the
 *   other way, closing the card for this view (`openThread`), which the user chose for a
 *   long thread read in a card's narrow room beside the column; rejected was opening it
 *   wider than other views. It also chooses this panel for the threads after it, until
 *   the view's Show on page chooses cards again (records/thread/threads-in-panel.js). The
 *   view stands right on the row, with no room between them that typing would show or
 *   hide. The user chose that over a blank line's room kept under every open view, which
 *   reads in Threads as a missing row. Rejected there: the line pushing the view up as it
 *   comes. The view's last words scroll clear of New reply
 *   (records/thread/thread-card.js), the one thing that stands over the row. It is as
 *   tall as what it holds, so a one-message thread opens one message tall, up to most of
 *   the window's height, the larger size a long thread or a long Threads list is read at;
 *   past that it scrolls. The user chose views that fit their content with a larger size
 *   for long reading; content alone reaches that size, and a thread's head carries Expand
 *   (hidden at narrow widths where the panel already spans the window) to widen the view
 *   to `--lf-fp-max`'s reading width and full viewport headroom without typing into the
 *   reply box, resetting when the panel closes. Expanding moves the panel, so the centred
 *   view widens both ways and a long thread grows upward, and Expand leaves the pointer:
 *   a second press in the same spot doesn't collapse it. The user accepted that jump,
 *   seeing the press as moving the panel rather than as a toggle held under the pointer.
 *   While it stands it covers the page under it, which reads as unseen (dom/geometry.js,
 *   `declareCover`).
 *
 * The Leaf menu is the tabbed view's first tab, beside Questions, Tasks and Threads: the
 * full status over the rest of the page's
 * controls, each one line, with its key where it has one, and a chevron on a row that
 * opens a list of its own (Versions, and the groups Navigate and Annotations). Such a
 * list opens over the menu, its way back returning there. While the menu stands, the
 * field is its search (menu.js), narrowing the rows to the words typed, with the
 * threads and versions they name and a press that hands the words to the command
 * reference. The user chose this over the menu as a small list of its
 * own over the Leaf icon, which reaches neither Questions nor Threads and, with
 * its lists, keeps a second surface with its own opening, holding and fade beside the
 * views. Rejected with it: the tabbed view's tabs at that menu's foot, a menu of rows for
 * Questions and Threads, and a Leaf icon that folds the panel or opens Tasks. A row that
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
 * use a picker. Features contribute to those surfaces rather than adding strips;
 * a newer page alone takes a line over the row, while the user's words or another box
 * cover the field that would say it (field.ts, `covered`), and with a thread open stands
 * among the facts on its head line instead (panel-view.ts, `readyLine`).
 *
 * A list's tabs stand at its foot, a press on a thread's head line that grows its view
 * holds the view's height as it acts, the Leaf menu holds what it showed while it stands, and a
 * control the user pressed in a thread stays where it was (browser/AGENTS.md, "The
 * page holds still under the user's aim"). Resolving a thread moves the user on to the next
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
 * as the view draws that state (panel-view.js, `shownAnew`); a list the
 * user enters, by a key, a door or the way back, lands as its view draws it, from how
 * the act entered it, which the store publishes with the change that shows the list
 * (panel-state.js, `PanelEntry`); and an act from outside the view, as `g C` asking for
 * the page's field, the page's search asked for, history putting a thread away,
 * or a refused send giving the page's words back, reaches it as what happened
 * (`PanelAct`), never as where to focus, and the view decides the landing as it hears
 * it. A landing on what the draw puts up runs `HtmlCommand.focus`; one on what may
 * already stand looks its node up after the draw commits, in a Command. What waits on
 * a draw for another reason waits on the mount of what the draw puts up: a view's
 * arrival (panel-nav.js, `viewArrival`), and a landing the user's request for a thread
 * asks after it; Resume writing's arrival on the page's box (field.js, `pageBox`). What
 * needs no draw waits on none.
 *
 * Container transitions (dom/motion.js, `tweenMotion` and `createHeightTransition`, in
 * panel/box-motion.ts) animate panel fold/unfold, More room, view switches,
 * list refits, and bare page comments smoothly together on `--lf-motion-ease`, as the
 * panel's state changes what the box stands at, while leaving
 * `height: auto` at rest so typing grows and shrinks the field in one frame. Arriving turns
 * unfold via `unfoldBlock` (`records/thread/answers.ts`) on `--lf-motion-fold`. */
import { followPagePlace, keepPlaceFrom } from "./page-place.js";
import {
  fieldEditor,
  inPanel,
  panelNodes,
  shownView,
  standNodes,
  underPanel,
  type PanelNodes,
} from "./panel-nodes.js";
import { createWorkLists } from "./work-lists.js";
import { createThreads } from "./threads.js";
import { createPanelThread } from "./thread.js";
import {
  Atom,
  AtomRegistry,
  Component,
  Context,
  Effect,
  Html,
  Layer,
  Mount,
  Renderer,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { entersPanel, stood } from "../annotations/composing/box.js";
import { KeepChromeKeys } from "../base/field-keys.js";
import { registered } from "../lib/effect-helpers.js";
import type { AnchorTravel, supplyClearance } from "../features/anchor-travel.js";
import { closestAcross, isHTML, under } from "../lib/shadow-tree.js";
import { PAGE_DRAFT } from "../records/drafts.js";
import { EditorSessions } from "../records/editor-sessions.js";
import { PanelThread, threadResolution } from "../records/thread/card.js";
import { mergeSourceAttrs, withSource } from "../readings/authored-tree.js";
import { blockAttributes } from "../readings/block-anchors.js";
import { LeafIconFeature } from "../readings/seat.js";
import { offlineInteractive } from "../state/context.js";
import { type ThreadCommands } from "../records/thread/thread-card.js";
import { partCommands } from "../records/thread/message-part.js";
import { type AtomRead, readAtom } from "../base/state-atom.js";
import { holdFocus } from "../dom/focus-holds.js";
import { drawn } from "../dom/focus-targets.js";
import {
  FloatingPanel,
  FloatingPanelView,
  panelLeafView,
  SettleThreads,
  type PanelCallbacks,
  shownAnew,
} from "./panel-view.js";
import {
  TAB_DOORS,
  PANEL_TABS,
  TABBED_VIEWS,
  type PanelRoute,
  type PanelTabId,
  TAB_LABELS,
  threadOf,
} from "./panel-routes.js";
import {
  clearPanelRow,
  closePanel,
  fieldExit,
  goBack,
  listPlace,
  openPanel,
  putPanelAway,
  setPanelRest,
  turnPanelTab,
  viewIsQuiet,
  viewTitle,
} from "./panel-nav.js";
import {
  hasFieldDraft,
  listArrived,
  panelAtom,
  panelExpanded,
  panelNow,
  panelRow,
  panelSearch,
  panelShows,
  panelTop,
  panelTrail,
  restSeated,
  selectWorkListTab,
  showPageDraft,
  type SearchMode,
} from "./panel-state.js";
import {
  standBox,
  boxFlippedAtom,
  boxPointerAtom,
  heldHeight,
  longDraftAtom,
} from "./box-motion.js";
import { clearedAtom, followGestures } from "./leaf-gestures.js";
import { threadPlaceAtom } from "./thread-place.js";
import { createMenu } from "./menu.js";
import { panelStatus } from "./page-status.js";
import { versionsAtom } from "../features/version-picker.js";
import { PanelAct, tellView } from "./panel-events.js";
import {
  AskAgent,
  CommentOnItem,
  LandOnReply,
  NextUnread,
  OpenThreadRow,
  PressFieldEnd,
  PressLeaf,
  PressPanelKey,
  TurnTab,
  ResumeDraft,
  SavePage,
  SendPage,
  ShowItem,
  ShowNews,
  ShowThreadOnPage,
  StepThread,
  ToggleGroup,
  UndoAnswer,
} from "./presses.js";
import { createField, passing } from "./field.js";
import { createPanelKeys } from "./keys.js";
import { createLeaf } from "./leaf-press.js";
import {
  drawnPanelLeaf,
  hasAuthoredLeafIcon,
  isPanelAnchored,
  PanelSeat,
  registerLeafIcon,
  setLeafHandlers,
  setLeafIconOpen,
} from "./leaf-icon.js";
import { agentLayout, chosenGrouping } from "./question-groups.js";
import type { RegisterChromeThreadPresentation } from "../records/thread/presentation.js";
import type { createThreadActions } from "../records/thread/actions.js";
import type { createUndo } from "../records/undo.js";
import type { createWorkListActions } from "../state/work-list-api.js";
import { type RecordList } from "../records/history.js";
import { threadNamed, threadStateAtom } from "../records/thread/state.js";
import { modeSays } from "../dom/keyboard/shown-keys.js";
import { threadCounts } from "../state/thread/model.js";
import { wordsText } from "../base/voice.js";
import type {
  createThreadDestinations,
  ShowElement,
} from "../records/thread/destination.js";
import type { PageModesService } from "../dom/page-modes.js";
import type { createReadTracking } from "../records/thread/read.js";
import type { createWritingResume } from "../records/draft-resume.js";
import { questionsCountAtom, workListsAtom } from "../state/work-list-api.js";
import { noticeReadingAtom, noticeWords } from "../transport/notifications.js";
import {
  focusDestination,
  lastPlace,
  onCurrentLocation,
  PRESS_FOCUSES,
  documentHoldsKeysAtom,
} from "../dom/focus.js";
import { contributionTakesUserFrom } from "../features/contribution-controls.js";
import { claimReleaseClick, onPressAway, standsFor } from "../dom/press.js";
import { holds } from "../lib/rect.js";
import { coarsePointer } from "../base/pointer.js";
import { afterSettling } from "../base/rendering.js";
import { nativeModalAdmits } from "../dom/layer-stack.js";
import { typingAtom } from "../dom/on-screen-keyboard.js";

// A thread's row in Threads, which names the thread by its key.

export type PanelOptions = {
  modes: PageModesService;
  threadActions: ReturnType<typeof createThreadActions>;
  registerChromeThreadPresentation: RegisterChromeThreadPresentation;
  workListActions: ReturnType<typeof createWorkListActions>;
  withdraw: ReturnType<typeof createUndo>["withdraw"];
  read: Pick<ReturnType<typeof createReadTracking>, "firstUnread">;
  // Where the open thread is drawn, and the opening the panel's own acts change
  // (records/thread/destination.js, `drawnAtom`).
  threadOpening: Pick<ReturnType<typeof createThreadDestinations>, "showsOnPage">;
  // Show in message and Show on page, which anchor travel runs
  // (features/thread-routes.js), and where the panel says it puts itself away under an
  // arrival, while its box stands (features/anchor-travel.js, `supplyClearance`).
  showElement: ShowElement;
  moveThread: Context.Service.Shape<typeof AnchorTravel>["moveThread"];
  supplyClearance: typeof supplyClearance;
  resumeDraft: ReturnType<typeof createWritingResume>["resumeDraft"];
  // What a thread's messages the panel draws act by, its resolution among them
  // (records/thread/thread-card.js), but for showing a task, which is the panel's own.
  messageCommands: Omit<ThreadCommands, "showTask">;
};

const LeafIconMessage = UiSchema.TaggedEnum({ PressedLeaf: {} });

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

// Whether the row's ✕ is the standing mode's while `search` holds the field: with no
// search, or under the menu, whose search has no ✕ of its own (`fieldExit`). Threads'
// search and page search each put their own ✕ there.
const modeOwnsExit = (search: SearchMode) => !search || search === "menu";

function panelCore({
  modes,
  threadActions,
  registerChromeThreadPresentation,
  read: { firstUnread },
  workListActions,
  withdraw,
  threadOpening,
  showElement,
  moveThread,
  supplyClearance,
  resumeDraft,
  messageCommands,
}: PanelOptions) {
  const menu = createMenu();
  const threads = createThreads(modes, resumeDraft);
  const thread = createPanelThread({
    modes,
    threadActions,
    registerChromeThreadPresentation,
    threadOpening,
    showElement,
    moveThread,
    firstUnread,
  });
  const workLists = createWorkLists({
    workListActions,
    withdraw,
    hasPrimaryReader: thread.hasPrimaryReader,
  });
  const field = createField({
    modes,
    threadActions,
    resumeDraft,
    showThread: thread.showThread,
  });
  const panelCallbacks: PanelCallbacks = {
    partCommands: partCommands({
      ...messageCommands,
      showTask: workLists.showTask,
    }),
  };
  // The panel's props, which the document's root draws from its first draw
  // (`features`), the shell among them whose nodes the panel works
  // on while its box stands (`bind`). The peek must follow the Leaf icon in the tree so
  // it can anchor to it.
  // The Leaf icon's count keeps its room even when empty; a count arriving moves nothing
  // beside it. The corner mark presses the fold command's row, as the menu does, so
  // its press is announced and logged like the key's.
  function panelProps(get: AtomRead) {
    get(panelFocusedAtom);
    const state = get(panelAtom);
    const top = state.trail.at(-1) ?? null;
    const search = panelSearch(get);
    const words = hasFieldDraft(get);
    const reading = get(field.reading);
    const selection = !search && reading.says === "selection" && words;
    const { anchored, held, folded } = panelRow(get);
    const statusModel = panelStatus(get);
    const exit = fieldExit(get);
    // A view's Close ends the line its presses stand on: a list's tabs at its foot, or
    // the head line, where a thread's presses stand and every other view's name. A
    // search's own ✕ ends the row under a list's tabs while it holds the field, so the
    // list's Close waits, unseen, for the search to end, and one ✕ shows at the foot;
    // it keeps its room, so the search press beside it stays under the pointer.
    const closeAtFoot = Boolean(top && TABBED_VIEWS.has(top.view));
    // A mode's ✕ in the row has the mode's name beside it, as a search's has its
    // scope, read from the dispatcher as the ✕ is (`fieldExit`), under the menu too.
    const modeName = exit && modeOwnsExit(search) ? modeSays(get) : null;
    const mode = modeName
      ? { kind: "text" as const, text: modeName }
      : search
        ? { kind: "search" as const, scope: search }
        : selection
          ? { kind: "text" as const, text: "Selection" }
          : null;
    const expanded = panelExpanded(get);
    const parent = state.trail.at(-2);
    return {
      rest: folded ? "mark" : "row",
      flipped: get(boxFlippedAtom),
      reach: get(threadPlaceAtom)?.reach,
      // The box offers More room while the draft runs long or stands wide, with no view
      // open: search takes no draft, and a thread's view carries Expand in its head.
      long: (get(longDraftAtom) || expanded) && !search && !top,
      // Only the page field competes with the seated anchored comment box. An open
      // view already keeps that seat out, regardless of what its reply field says.
      offers: !top && !search && reading.offers,
      asks: statusModel.asks,
      // The fold's corner mark, offered where the fold runs: not while a page mode holds
      // the row up (keys.js, the fold's row).
      corner: !anchored && !held && get(boxPointerAtom) === "corner",
      unfocused: !get(documentHoldsKeysAtom),
      yields: get(typingElsewhereAtom),
      // The view's head line: the way back to the list it opened over, a ‹ alone that names
      // that list as its tooltip, and the view's name (`VIEWS`), with what the open thread
      // says and presses there (thread.js, `head`). Its Close stands there where the view
      // has no foot.
      head: top
        ? {
            backLabel: parent ? `Back to ${viewTitle(parent, get)}` : null,
            title: viewTitle(top, get),
            quiet: Boolean(viewIsQuiet(top)),
          }
        : null,
      thread: thread.head(get),
      joinedNotice: threads.notice(get),
      stage: top ? stageProps(top, get) : null,
      controls: top && closeAtFoot ? controlsProps(top, search, get) : null,
      expanded,
      field: field.face(get),
      searchMode: search,
      query: state.query,
      queryEdit: state.queryEdit,
      mode,
      // The selected words, over the chip that names the selection.
      modePreview: selection && !modeName ? wordsText(reading.words) : null,
      exit: exit && { label: exit.label, disabled: exit.disabled },
      leaf: leaf.face(get),
      badges: {
        ...get(leaf.marks),
        cleared: get(clearedAtom) && !get(questionsCountAtom),
      },
      peek: peekProps(folded, get),
      keys: get(keys.scopes),
      callbacks: panelCallbacks,
    } as const;
  }
  const panelFocusedAtom = Atom.make((get) => inPanel(get));
  const typingElsewhereAtom = Atom.make((get) => get(typingAtom) && !inPanel(get));

  const openCount = (get: AtomRead = readAtom) =>
    listArrived("threads", get)
      ? threadCounts(get(threadStateAtom).collection.threads).open
      : null;
  function stageBody(route: PanelRoute, get: AtomRead) {
    switch (route.view) {
      case "errors":
        return { kind: "errors" as const, props: menu.errors(route.errors, get) };
      case "versions":
        return { kind: "versions" as const, props: get(versionsAtom) };
      case "menu":
        return { kind: "menu" as const, props: menu.menu(get) };
      case "group":
        return { kind: "menu" as const, props: menu.group(route.group.name, get) };
      case "threads":
        return { kind: "threads" as const, props: threads.list(get) };
      case "work-list":
        return { kind: "work-list" as const, props: get(workLists.list) };
      case "thread":
        return {
          kind: "thread" as const,
          threadKey: threadOf(route, get(threadStateAtom))?.key ?? route.thread,
        };
    }
  }
  function stageProps(route: PanelRoute, get: AtomRead) {
    const state = get(panelAtom);
    return {
      openingKey: state.opening,
      // The view's own node, drawn afresh from its top only where the user asks for a
      // list anew, by turning to the other work list or choosing another arrangement of
      // it, never by an arrangement news brings, as the grouping the agent's first plan
      // leads Questions to.
      viewKey:
        route.view === "work-list"
          ? `${state.opening}:${state.workListTab}:${
              state.workListTab === "user" ? get(chosenGrouping) : get(agentLayout)
            }`
          : state.opening,
      route: route.view,
      entry: route.thread ? null : state.entry,
      room: heldHeight(get),
      body: stageBody(route, get),
    };
  }
  // Whether a list's row stands for the thread `id`: Threads' row, keyed by the thread,
  // or a work list's card, whose question it draws as a part of the thread
  // (work-list-view.js, `askedMessage`).
  // ---------- Work lists: questions answered where they are read ----------
  // The tabbed view's tabs: the menu, the two lists and Threads, at the controls' start,
  // where every other view's way back stands, since they name the view. The menu and
  // Threads are views of their own, so turning to or from either stands the other view
  // in its place (`turnPanelTab`). The user chose the menu as the first tab,
  // over a menu of its own standing over the Leaf icon, which reaches neither list nor
  // Threads.
  function tabsProps(current: PanelTabId, get: AtomRead) {
    const lists = get(workLists.lists);
    // A list is counted once the server's reading is in, as Threads is (`openCount`),
    // so no tab says 0 of a list the page can't read yet or offline.
    const counted = get(workListsAtom).phase === "ready";
    return PANEL_TABS.map((tab) => ({
      id: tab,
      label: TAB_LABELS[tab],
      current: current === tab,
      count:
        tab === "menu"
          ? null
          : tab === "threads"
            ? openCount(get)
            : counted
              ? lists[tab].length
              : null,
      command: current === tab || tab === "menu" ? null : TAB_DOORS[tab],
      // The Leaf icon's error dot, which leads on to the menu's Errors.
      unseen: tab === "menu" && get(leaf.marks).unseen,
    }));
  }
  // A view's foot, as its head line is in two parts: its tabs, then what stands beside
  // them, ended by its Close; a view outside TABBED_VIEWS has no foot.
  function controlsProps(top: PanelRoute, search: SearchMode, get: AtomRead) {
    const state = get(panelAtom);
    const current =
      top.view === "work-list"
        ? state.workListTab
        : top.view === "threads"
          ? "threads"
          : "menu";
    const aux =
      top.view === "threads"
        ? { kind: "find" as const, pressed: state.searching }
        : top.view === "work-list"
          ? workLists.arrangement(get)
          : null;
    return {
      tabs: tabsProps(current, get),
      aux,
      closeUnoffered: Boolean(search) && !panelShows("menu", get),
    };
  }
  // Folded, the Leaf icon's peek carries passing notices, and between them the newer page
  // that waits for the user, since there is no field to show either.
  function peekProps(folded: boolean, get: AtomRead = readAtom) {
    if (!folded) return null;
    const notice = passing(get) ?? field.pageWaits(get);
    if (!notice) return null;
    const words = noticeWords(notice);
    return {
      kind: "notice" as const,
      words: Array.isArray(words) ? words : [words],
      opens: get(noticeReadingAtom).opens !== null,
    };
  }
  // Where the user goes, while the box stands (`bind`), and where they stood on the Leaf
  // icon (`focusedLeaf`).
  const followLocation = (focusedLeaf: { at: HTMLElement | null }, read: AtomRead) =>
    onCurrentLocation((node) => {
      // Entering the editable page comment field while a non-thread view or folded-draft
      // peek stands open commits the open row so bare `Comment…` stands alone over the
      // page (matching `g C`).
      const pageBox = fieldEditor(".lf-fp-box");
      if (
        node &&
        node === pageBox &&
        !pageBox.readOnly &&
        (panelTrail(read).length > 0 || read(panelAtom).draftShown)
      ) {
        clearPanelRow();
      }
      if (panelTop(read)?.thread && under(node, stood.peek()?.element)) closePanel();
      const inside = underPanel(node);
      const leaf = drawnPanelLeaf();
      const on = focusedLeaf.at;
      if (node && node === leaf) focusedLeaf.at = leaf;
      else if (node || (on && on.isConnected && drawn(on))) focusedLeaf.at = null;
      // While unanchored, focusing the open row (e.g. clicking the editor before scrolling
      // back to a seat) keeps it open on re-anchor; leaving an empty unanchored row clears
      // any carried open state so it does not pop back open when the seat returns, while
      // leaving visible typed words untouched so scrolling never hides them.
      if (
        hasAuthoredLeafIcon() &&
        !isPanelAnchored() &&
        !panelTrail(read).length &&
        !read(panelAtom).draftShown
      ) {
        if (inside && node !== drawnPanelLeaf()) {
          const row = panelRow(read);
          if (!row.folded && row.canClose) restSeated("row");
        } else if (!inside && !hasFieldDraft(read)) {
          restSeated("mark");
        }
      }
    });
  // A press away from the panel puts away what stands open above the row (dom/press.js,
  // `onPressAway`). A press in a modal over the panel is not on the page (`overPanel`).
  const putAwayFrom = (host: HTMLElement, read: AtomRead) =>
    onPressAway(
      (path) =>
        (panelTrail(read).length > 0 ||
          panelRow(read).bareAnchored ||
          read(panelAtom).draftShown) &&
        !path.includes(host) &&
        nativeModalAdmits(host),
      () =>
        panelTrail(read).length > 0
          ? closePanel()
          : read(panelAtom).draftShown
            ? showPageDraft(false)
            : setPanelRest("mark"),
    );
  // ---------- keyboard, doors, and cover give-way ----------
  const leaf = createLeaf(field);
  const keys = createPanelKeys(leaf, workLists);
  // Giving way to a page mode as it enters, unless the mode keeps an open view
  // (dom/page-modes.js, `onYield`): an anchored panel rests at its mark, and the
  // views open go away.
  function yieldToMode() {
    if (isPanelAnchored()) restSeated("mark");
    if (panelTrail().length) putPanelAway();
    showPageDraft(false);
  }
  // The panel's work on its box, while the box stands: the box's Mount binds it as the
  // document's root draws the box, and releases it as the box goes (`features`,
  // `PanelHost`), with every listener, observer and registration it made. It reads the
  // shell the view draws in the box (`nodes`), hears presses and the pointer on it,
  // moves the box (box-motion.js), registers the panel as the page's primary
  // thread presentation, declares the panel's keys, and follows where the user is, the
  // panel's state and the moments the Leaf icon answers. Around each draw of the
  // document's root it holds where the user is in the panel (`before`, `after`).
  function bind(host: HTMLElement, read: AtomRead) {
    const shell = <N extends HTMLElement = HTMLElement>(selector: string) => {
      const node = host.querySelector<N>(selector);
      if (!node) throw new Error(`Floating panel template is missing ${selector}`);
      return node;
    };
    const at: PanelNodes = {
      host,
      card: shell(".lf-fp-card"),
      opened: shell(".lf-fp-opened"),
      stage: shell(".lf-fp-stage"),
      head: shell(".lf-fp-head"),
      field: shell(".lf-fp-field"),
      editorSeat: shell(".lf-fp-editors"),
      restBox: shell(".lf-fp-rest-box"),
      searchInput: shell<HTMLInputElement>("input.lf-fp-search"),
    };
    const unstand = standNodes(at);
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
    const listening = new AbortController();
    const capture = { capture: true, signal: listening.signal };
    document.addEventListener("mousedown", pressRun, capture);
    // A press that no part of the panel takes, as on its head or the field's padding,
    // leaves the user where they are, such as in a half-typed reply.
    const keepFocus = (event: MouseEvent) => {
      const pressed = event.target instanceof Node ? event.target : null;
      if (!under(closestAcross(pressed, PRESS_FOCUSES), host)) event.preventDefault();
    };
    host.addEventListener("mousedown", keepFocus, { signal: listening.signal });
    // Keep keyboard focus on the Leaf icon when it remounts into another seat or the
    // corner tile (including after `display: none` blurs the outgoing seat before the
    // icon leaves it).
    const focusedLeaf: { at: HTMLElement | null } = { at: null };
    setLeafHandlers({
      onPointerDown: keepPlaceFrom,
      onAttached: (button: HTMLElement, seated: boolean) => {
        if (seated) standsFor(button, () => panelNodes()?.host ?? null);
        if (focusedLeaf.at && focusedLeaf.at !== button) {
          focusedLeaf.at = button;
          focusDestination(button, "return");
        }
      },
    });
    const box = standBox(at, read);
    const fitOpened = workLists.fitter();
    const stops = [
      field.bind(at),
      box.release,
      thread.bind(at),
      threads.bind(read),
      workLists.bind(),
      followLocation(focusedLeaf, read),
      followPagePlace(host),
      putAwayFrom(host, read),
      keys.giveWayAt(),
      supplyClearance(keys.clearFor),
      followGestures(host),
      unstand,
    ];
    // Where the user stood in the panel as a draw began, held across it, whether it drew
    // a new reading of the panel (`fresh`), whether it left a thread's reply for no view
    // (field.js, `leavesReply`), and the opening the last such draw left.
    let keeping: ReturnType<typeof holdFocus> = null;
    let drawing = { fresh: false, leavesReply: false };
    let drawnOpening = panelNow().opening;
    return {
      // Before a draw of the root writes anything, told whether it draws a new reading:
      // where the user is in the panel, held across it, and where the box stands.
      before(fresh: boolean) {
        drawing = { fresh, leavesReply: field.leavesReply() };
        keeping = holdFocus(host, { key: "data-lf-key" });
        box.before();
      },
      // Once a draw has written: where the draw took the user's node away, they land on
      // the node its key (`data-lf-key`) marks now, else on the view the same opening
      // still shows, else, where they left a thread's reply for no view, on the Leaf icon
      // (dom/focus-holds.js, `holdFocus`), unless a control a widget in a message
      // contributes dropped them and its contribution places them
      // (features/contribution-controls.js, `contributionTakesUserFrom`); then the box
      // moves and judges the press in the view the draw shows (box-motion.js), and a card
      // On opened in a draw of a new reading fits (work-lists.js, `fitter`).
      after() {
        const keep = contributionTakesUserFrom(lastPlace().node) ? null : keeping;
        keeping = null;
        const { fresh, leavesReply } = drawing;
        void keep?.(
          () => (panelNow().opening === drawnOpening ? shownView() : null),
          () => (leavesReply ? drawnPanelLeaf() : null),
        );
        if (fresh) drawnOpening = panelNow().opening;
        box.after(fresh);
        if (fresh) fitOpened();
      },
      release() {
        for (const stop of stops) stop();
        listening.abort();
        setLeafHandlers(null);
      },
    };
  }
  return {
    // What the panel's view and the Leaf icon draw by, around each draw of the root,
    // and what they act by (`createPanel`).
    drawing: {
      read: (get: AtomRead) => panelProps(get),
      bind,
      // What the view's presses run of what the panel's parts were made with
      // (presses.js).
      commands: Layer.mergeAll(
        TurnTab.toLayer(({ tab, enters }) =>
          Effect.sync(() => {
            threads.settle(false);
            turnPanelTab(tab, { enters });
          }),
        ),
        PressLeaf.toLayer(() => Effect.sync(leaf.press)),
        PressPanelKey.toLayer(({ command }) => Effect.sync(() => keys.press(command))),
        OpenThreadRow.toLayer(({ key, reply }) =>
          Effect.sync(() => thread.openRow(key, reply)),
        ),
        NextUnread.toLayer(({ thread: id }) =>
          Effect.sync(() => thread.nextUnread(id)),
        ),
        ShowNews.toLayer(({ thread: id }) => Effect.sync(() => thread.showNews(id))),
        ShowThreadOnPage.toLayer(() => Effect.sync(thread.showOpenOnPage)),
        StepThread.toLayer(
          Effect.gen(function* () {
            const registry = yield* AtomRegistry.AtomRegistry;
            return ({ delta }) =>
              Effect.sync(() => thread.stepThread(delta, (atom) => registry.get(atom)));
          }),
        ),
        LandOnReply.toLayer(() => Effect.sync(thread.replySent)),
        ResumeDraft.toLayer(({ context }) =>
          Effect.sync(() => threads.resume(context)),
        ),
        ToggleGroup.toLayer(({ key }) => Effect.sync(() => workLists.toggleGroup(key))),
        CommentOnItem.toLayer(({ key, target }) =>
          Effect.sync(() => workLists.comment(key, target)),
        ),
        ShowItem.toLayer(({ key }) => Effect.sync(() => workLists.show(key))),
        UndoAnswer.toLayer(({ key }) => Effect.sync(() => workLists.undo(key))),
        SendPage.toLayer(({ raw, lands }) =>
          Effect.sync(() => field.sendPage(raw, lands)),
        ),
        SavePage.toLayer(() => Effect.sync(field.savePage)),
        AskAgent.toLayer(({ words }) => Effect.sync(() => field.askAgent(words))),
        PressFieldEnd.toLayer(() => Effect.sync(field.pressEnd)),
      ),
      settleThreads: threads.settle,
      thread: thread.card,
    },
    yieldToMode,
    // The page's own comment field, as `c` and `g C` open it.
    writeOnPage: field.writeOnPage,
    showForSample: thread.showForSample,
    showTask: workLists.showTask,
    // Putting the open thread's view away, which the entry's thread address asks for
    // (records/thread/address.js). Where an entry's record names a list, the list shows
    // as the user left it: the view gives way to it where it stood over it, by its way
    // back, which returns the list as the panel kept it (`goBack`); else the list opens,
    // or stays, as after a reload, which forgets the views the panel stood, the tabbed
    // view on the tab it stood at, and stands on the row the record names, the one the
    // user left by, else on the row of `from`, the thread the user was in, wherever it
    // showed, and where it was read to once what it holds has drawn, unless the user has
    // moved since (`intent`). `listShown` names the list that stands open, the list tab,
    // the row focus is on in it and how far it was read, which the record keeps
    // (records/history.js). The lists it names are those whose route is the view's name
    // alone, as Threads, the work lists and Versions are; one a route qualifies, as a
    // menu group or Errors, stays shut.
    // Whether an element is one of the controls a mode puts in the row to close itself
    // (**The row**): the field's end press (`Close esc`) and the ✕ beside it, but not
    // the field itself (which wears `C` for `g C`, or `c` for a thread's reply) or the
    // Leaf icon, and nothing while a search's own ✕ stands there (`modeOwnsExit`). Read
    // from the dispatcher, as `modeSays` is, so it answers in the task that arms a mode,
    // before the row draws it. Go-to, itself a mode, leaves these controls out of its
    // map (page-keys/go-to-targets.ts), since each would only end it.
    heldByMode: (element: Element) =>
      modeSays(readAtom) !== null &&
      modeOwnsExit(panelSearch()) &&
      element.closest(".lf-fp-row") !== null &&
      element.closest(".lf-fp-exit, .lf-compose-press, .lf-stop-press") !== null,
    putThreadAway: (list: RecordList | null, from: string | null) => {
      const top = panelTop();
      const route = list && ({ view: list.view } as PanelRoute);
      if (list?.tab) selectWorkListTab(list.tab);
      if (
        threadOf(top, readAtom(threadStateAtom)) &&
        route &&
        panelTrail().at(-2)?.view === route.view
      )
        return goBack(list);
      if (threadOf(top, readAtom(threadStateAtom))) closePanel();
      const opened =
        route && !panelShows(route.view) ? openPanel(route, { focus: false }) : null;
      // With no list to return to, nothing the panel draws is waited on.
      if (!list) return Promise.resolve();
      // The view returns the user to the list as they left it (panel-view.js,
      // `PutAway`); the entry waits for the list to stand still.
      tellView(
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
      const top = panelTop();
      const place = top && listPlace();
      if (!place || Object.keys(top).some((part) => part !== "view")) return null;
      return {
        view: top.view,
        tab: top.view === "work-list" ? panelNow().workListTab : null,
        ...place,
      };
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
  // The panel's work on its box, from the host the box draws, for as long as the box
  // stands, and around each draw of the root while it does (`panelCore`, `bind`), told
  // whether the draw draws a new reading of the panel, as Effect UI's FLIP form runs
  // (`Renderer.onFlush`).
  const PanelHost = Mount.make("FloatingPanel.host", {}, (box: HTMLElement) =>
    Effect.gen(function* () {
      const drawn = box.firstElementChild;
      if (!(drawn instanceof HTMLElement))
        throw new Error("The floating panel's box drew no host");
      const registry = yield* AtomRegistry.AtomRegistry;
      const read: AtomRead = (atom) => registry.get(atom);
      const work = yield* Effect.acquireRelease(
        Effect.sync(() => drawing.bind(drawn, read)),
        ({ release }) => Effect.sync(release),
      );
      let drawnReading = registry.get(reading.atom);
      yield* Renderer.onFlush({
        before: () => {
          const now = registry.get(reading.atom);
          work.before(now !== drawnReading);
          drawnReading = now;
        },
        after: work.after,
      });
      return Component.noop;
    }),
  );
  // The view's services: what its presses run (`commands`), the open thread's card's
  // place in it (its reply box, its landing and its resolution's hold,
  // records/thread/card.js, `PanelThread`), and how it settles Threads' list.
  const PanelView = Component.provide(
    FloatingPanelView(reading, shownAnew(reading.atom)),
    Layer.mergeAll(
      drawing.commands,
      Layer.succeed(PanelThread, PanelThread.of(drawing.thread)),
      threadResolution,
      SettleThreads.toLayer(
        Effect.succeed(({ inResolved }: { inResolved: boolean }) =>
          Effect.sync(() => drawing.settleThreads(inResolved)),
        ),
      ),
    ),
  );
  // The panel, in the chrome's foreground: a box at the chrome root's corner
  // (chrome.css, `.lf-foreground`). An export's panel stands hidden, and works on nothing.
  const Panel = Html.component({
    name: "leaf/FloatingPanel",
    props: FloatingPanel.props,
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) => {
      const box = h.div.class("lf-ui lf-foreground");
      return (
        offlineInteractive ? box.attr("hidden", "") : box.onMount(PanelHost())
      ).children(PanelView(h, { props: {} }));
    },
  });
  // Leaf's icon where the page seats it (`<lf-leaf-icon>`, readings/seat.js), which
  // draws the panel's Leaf icon while the panel stands anchored to it.
  const LeafIcon = Html.component({
    name: "leaf/LeafIcon",
    props: LeafIconFeature.props,
    model: Schema.Null,
    message: LeafIconMessage,
    reads: { panel: reading, seat: PanelSeat },
  }).make({
    init: () => null,
    update: { PressedLeaf: ($) => $.run(PressLeaf.make()) },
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
              .attr("data-lf-cleared", panel.badges.cleared ? "" : undefined)
              .onMount(KeepChromeKeys())
              .children(
                panelLeafView(h, {
                  leaf: panel.leaf,
                  badges: panel.badges,
                  seated: true,
                  unfocused: panel.unfocused && panel.stage === null,
                  onPress: LeafIconMessage.PressedLeaf(),
                }),
              ),
          )
        : el;
    },
  });
  // The page's box goes while a thread's view holds the field, and comes back as that
  // view goes (panel-view.js, `fieldBox`), so the panel keeps the page draft's editing
  // session for the root's life: the box drawn again takes up the caret and history the
  // last held (records/editor-sessions.js), as the comment surface keeps its last box's.
  // The application builds it on Effect UI's sync Scheduler, with the root's other
  // views (application.js, `applicationLayer`).
  const features = {
    panel: Layer.merge(
      FloatingPanel.toLayer(Panel),
      Layer.effectDiscard(
        Effect.gen(function* () {
          yield* (yield* EditorSessions).keep(PAGE_DRAFT);
          // The comment box opening in its home in the row (panel-view.js) clears the
          // row for it, where it then takes the caret.
          const registry = yield* AtomRegistry.AtomRegistry;
          yield* registered(() =>
            registry.subscribe(entersPanel, (enters) => {
              if (enters) clearPanelRow();
            }),
          );
        }),
      ),
    ),
    icon: LeafIconFeature.toLayer(LeafIcon.pipe(Component.provide(drawing.commands))),
  };
  return { ...asked, features, reading };
}
