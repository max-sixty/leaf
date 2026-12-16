/* The floating panel: Leaf's chrome, as one box hovering over the foot of the page. It
 * presents what other owners hold, so it reads their readings and calls their commands:
 * the status (page-status.js), the page's controls (`pageControls`,
 * base/page-controls.js), the threads (`readThreads`), the queues (`queuesAtom`), the
 * versions (`versionPicker`), the drafts (records/drafts.js), the passing notices
 * (transport/notifications.js) and the errors (transport/errors.js). It decides only how they are shown.
 *
 * The box has three sizes, and which it stands at follows what the user does, so no
 * setting chooses it:
 * - **Folded**, the leaf alone in the window's corner, coloured by the agent's state,
 *   with its count of what waits on the user as a badge over its corner and a dot for
 *   threads with news, the row gathered into it where it stands at the row's end. The
 *   user folds it from the leaf's menu or with `.`, or by a pointer with the small round
 *   button that rides the box's bottom-left corner while the pointer is near it, on the
 *   row and on an open view alike. The maintainer accepted the bottom-left corner as a
 *   stopgap and wants a better place for it: desktop windows keep minimize in a top
 *   corner, so the bottom-left is un-idiomatic. Both top corners are taken. An open
 *   view's head line holds its back press at the top-left and its Close at the top-right,
 *   and the leaf's count badge holds the row's top-right. It folds itself where focus
 *   lands on a place the row alone would hide (`giveWay`). Workspaces start folded to the
 *   leaf and document layouts start as the row; a press on the folded leaf unfolds it
 *   (and opens On Me in the same press when `leafOpens` points to On Me), and either
 *   stays as it was left across pages (`rest`).
 *   Once the page presents, its status tooltip keeps the explanation it opened for
 *   one pointer or focus exposure, so news and aging words cannot move text being
 *   read. The next exposure, including a return from a hidden tab, reads the current
 *   status. The leaf's tone, counts and accessible name stay live, and notices
 *   answering a gesture show immediately.
 * - **The row**: the comment field, and at its end the leaf, coloured by the agent's
 *   state, counting what waits on the user on a badge over its corner, with a dot
 *   while a thread holds a reply they have not read, as it does folded. A press on it
 *   opens the On view on the tab those marks point at (`leafOpens`), so the leaf is
 *   both the way to the menu and to what waits on the user. The user chose this over
 *   the leaf at the row's start and an On Me mark at its end, two marks opening one
 *   view's tabs, and over a leaf that always opens the menu, which put On Me two
 *   presses away; the leaf at the end stands on the side it folds to. While a search or a stance stands, the ✕ that ends it stands
 *   between the field and the leaf, so the stance always has a way out on screen, and
 *   the leaf keeps its place, since it says the agent's state and leads to the rest. A
 *   stance owns the
 *   row while it stands, on the page and in a thread alike: the field's mode chip names it
 *   beside its ✕ in a word ("Draw", "Go to"; its scope's `says`), as a search's chip
 *   names its scope beside its own ✕ (`stanceName`), and the field takes no words
 *   (field-readings.js, `still`), offering neither Reply nor the microphone, so the row
 *   reads whose turn it is or the status, Close and esc at the field's end while Escape
 *   would end the stance (`stanceClose`), the name and the ✕. The user chose this: the
 *   name beside its way out over the name first, at the row's far end from the ✕ it
 *   names; one word over "In Draw mode"; and a mode that
 *   stops the field's writing over a reply, its Send and the microphone standing
 *   beside the mode's ✕. On the page too the ✕ is the stance's way out for a pointer.
 *   A draft the field holds
 *   stays, unwritable, through the stance. The ✕ takes a symbol's width, the folded
 *   leaf's, beside the field; more room would stand it apart from the field, which the
 *   user questioned. An open view has its ✕ on a line of its own, its
 *   head line or its tabs (**Opened**), but for a stance's ✕, which keeps its place in
 *   the row there too. Rejected: the ✕
 *   waiting for the view to close, which left a stance entered from a thread, such as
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
 *   have no title, since the user rejected a tooltip repeating them over the page. The leaf's menu holds the full status, and the Errors list, where an error
 *   the field has passed or no box stands for waits, with a dot on the leaf and on Errors until the user opens the list
 *   (`errorsList`), each copying with its context. The user asked for Errors to show
 *   in red that it is what the leaf's dot marks, which a count in the accent's ink
 *   leaves unclear.
 *   The keys that send are Send's hover name, where Return sends with
 *   Shift+Return's new line beside it (records/comment-field.js).
 * - **Opened**: a view above the same row (On, whose tabs are the menu, On Me,
 *   On <agent>, Threads and the plan; a thread; or All pages), what the user reads or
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
 *   view's presses don't fit beside its ‹, as on a phone beside Next unread and Show on
 *   page, they take a line of their own under its name, Close still last; a thread's news stands with its name, so its arrival never
 *   moves them. The user chose
 *   this over a row of controls between a thread and its reply, where Resolve and
 *   Close stand with the way back as ‹ Threads
 *   among them. Rejected: Threads › before the name, which takes room from the name; a
 *   ‹ hanging off the box beside the leaf, far from the name it leads away from; and no
 *   way back, which leaves a pointer two presses from Threads. The field below keeps
 *   its width while a view stands, at rest and widened alike, which the user chose over
 *   Close in the row, which takes room from the field at rest; only a search's or a
 *   stance's ✕ stands there then (**The row**). The
 *   panel stands on the window's foot, so a view grows and shrinks from its top edge,
 *   and its head line moves with it: news, such as an answer growing a thread, carries
 *   the thread's presses up with its name. A press on the head line holds the view's
 *   height as it acts, so the presses there stay under the pointer for the next press,
 *   as a press in the view holds it (`judgePress`); Resolve, which takes the thread
 *   away, opens the next one at its own height (`resolveLanding`). It lasts while it
 *   is used: Escape or a press on the page puts it
 *   away, Escape once the caret has
 *   left the field, since the caret is the innermost thing open, and travel to a
 *   place on the page it would stand over once landed puts it away, so an `m` walk
 *   from a thread's view shows the next stop (`clearFor`). One Escape puts away a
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
 * The leaf's menu is the On view's first tab, beside On Me, On <agent> and Threads,
 * and the leaf opens the view on it where its marks point at no list (`leafOpens`): the
 * full status over the rest of the page's
 * controls, each one line, with its key where it has one, and a chevron on a row that
 * opens a list of its own (Versions, and the groups Navigate and Annotations). Such a
 * list opens over the menu, its way back returning there. While the menu stands, the
 * field is its search (`menuFound`), narrowing the rows to the words typed, with the
 * threads and versions they name and a press that hands the words to the command
 * reference. The user chose this over the menu as a small list of its
 * own over the leaf, which reaches neither On Me nor Threads and, with
 * its lists, keeps a second surface with its own opening, holding and fade beside the
 * views. Rejected with it: the On view's tabs at that menu's foot, a menu of rows for
 * On Me and Threads, and a leaf that folds the panel or opens On <agent>. A row that
 * copies a text is one press in the menu wherever the page can copy (`canCopy`), and
 * says which session or Leaf the page runs only in About this page (base/page-controls.js,
 * the `about` group). Navigation conveniences such as Page Map, Resume writing, Restore
 * selection, and Align current item at top stand under Navigate on desktop and touch
 * alike (base/page-controls.js, the `navigate` group). The row's end shows the presses standing
 * there: external actions as clickable controls (`data-lf-control`, trial), with key
 * caps where keys apply, and `Comment…`/`Reply…` with `c` while `c` enters the field
 * (`pressReading`). The menu's rows carry every other key and `?` opens the full
 * reference, which the user chose over a hint or two in the line over the field, to
 * keep the panel quietest. The field the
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
 * A list's tabs stand at its foot, the presses on a thread's head line hold its view's
 * height as they act, the leaf's menu holds what it showed while it stands, and a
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
 * Container transitions (dom/motion.js, `tweenMotion` and `createHeightTransition`, in
 * panel/box-motion-controller.ts) animate panel fold/unfold, More room, view switches,
 * list refits, and bare page comments smoothly together on `--lf-motion-ease`, while leaving
 * `height: auto` at rest so typing grows and shrinks the field in one frame. Arriving turns
 * unfold via `unfoldBlock` (`records/thread/transcript.ts`) on `--lf-motion-fold`. */
import { Atom, Component, Layer } from "/vendor/effect-ui.js";
import type { CommentBox } from "../annotations/composing/comment-bar.js";
import {
  panelDrawnAtom,
  PanelThread,
  settle,
  threadSettlement,
} from "../records/thread/card.js";
import { PANEL } from "../records/thread/held-news.js";
import { settlementProps, type ThreadCommands } from "../records/thread/thread-card.js";
import { partCommands, type PartCommands } from "../records/thread/message-part.js";
import { documentRuntimeFor } from "../base/effect-runtime.js";
import { type AtomRead, createStateAtom, readAtom } from "../base/state-atom.js";
import { mountChrome } from "../readings/effect-root.js";
import {
  type FloatingPanelEvents,
  FloatingPanelView,
  type FloatingPanelProps,
  isInPanelList,
  type PanelCallbacks,
  type PanelFieldProps,
  type PanelControlsProps,
  type PanelHeadProps,
  type PanelModeProps,
  type PanelPeekProps,
  type PanelStageProps,
} from "./panel-view.js";
import {
  createOpening,
  FOLD,
  LEAF_PRESSES,
  ON_DOORS,
  ON_TABS,
  ON_VIEW,
  panelRouteKey,
  panelRouteOver,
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
import { createPanelStore, type PanelUiState } from "./panel-state.js";
import { contentTop, createBoxMotionController } from "./box-motion-controller.js";
import { createMenuController } from "./menu-controller.js";
import { createThreadsController } from "./threads-controller.js";
import { createQueueController, tabLabel } from "./queue-controller.js";
import { createFieldController, passing, pressReading } from "./field-controller.js";
import { createPanelThreadController } from "./panel-thread-controller.js";
import { createPanelKeyboardController } from "./panel-keyboard-controller.js";
import type { PagesListProps } from "./pages-list.js";
import type { createQueueWalk } from "./queue-walk.js";
import { statusEntryAtom } from "./page-status.js";
import { leavesRows } from "../host/live-leaves.js";
import type { RegisterChromeThreadPresentation } from "../records/thread/presentation.js";
import type { createThreadActions } from "../records/thread/actions.js";
import type { createUndo } from "../records/undo.js";
import type { createQueueActions } from "../state/queue-api.js";
import { pageControls, readPageControls } from "../base/page-controls.js";
import { readPlace, type RecordList } from "../records/history.js";
import { threadNamed, threadStateAtom } from "../records/thread/state.js";
import { isNews, threadCounts } from "../state/thread/model.js";
import { threadAttention } from "../records/thread/workflow.js";
import { leafSays, wordsText } from "../base/voice.js";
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
import { onUserCountAtom, queuesAtom } from "../state/queue-api.js";
import { placedThread } from "../records/thread/placement.js";
import { holdPagePlace } from "../records/current-target.js";
import { gestureAtom, noticeWords } from "../transport/notifications.js";
import { stanceSays } from "./page-keys/status-context.js";
import { playMotion } from "../dom/motion.js";
import {
  focusDestination,
  focused,
  onCurrentLocation,
  pressLed,
  currentLocationIn,
} from "../dom/focus.js";
import { letGo, openLayer } from "../dom/focus-layers.js";
import { onPressAway, pressRecords } from "../dom/press.js";
import { counted } from "../lib/words.js";
import { coarsePointer } from "../base/pointer.js";
import { afterSettling } from "../base/rendering.js";
import { sizeObserver } from "../lib/frame-pass.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { moveScrollerBy } from "../dom/scrolling.js";
import { overlaps } from "../lib/rect.js";
import { agentAtom } from "../state/semantic-state.js";
import { renderedUnder, closestAcross } from "../lib/shadow-tree.js";
import { nativeModalAdmits } from "../dom/layer-stack.js";
import { type ChromeRest, chromeRest } from "../state/storage.js";
import { leavePageModes, onPageModeEnter } from "../dom/page-modes.js";

// What the status says before the page has one (page-status.js, `statusEntryAtom`).
const CONNECTING = {
  tone: "",
  summary: "Connecting…",
  summaryParts: [leafSays("Connecting…")],
  explanation: "Connecting…",
  explanationParts: [leafSays("Connecting…")],
  adds: "",
  addsParts: [],
  asks: false,
};
// What the leaf's marks count, as its label and tooltip say them: what waits on the user,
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
const SEARCH_PROMPTS = Object.freeze({
  menu: "Find a row, thread or version…",
  threads: "Find a thread or message…",
  page: "Find text…",
});
// A thread's row in Threads, which names the thread by its key.
const THREAD_ROW = ".lf-fp-thread[data-lf-key]";

const initialPanelProps = (callbacks: PanelCallbacks): FloatingPanelProps => ({
  rest: null,
  long: false,
  offers: false,
  asks: false,
  corner: false,
  resolved: false,
  head: null,
  joinedNotice: null,
  stage: null,
  controls: null,
  expanded: false,
  field: null,
  searchMode: "",
  searchPrompt: SEARCH_PROMPTS.threads,
  query: "",
  queryEdit: 0,
  mode: null,
  modePreview: null,
  exit: null,
  leaf: {
    name: `${LEAF_PRESSES.menu} · ${CONNECTING.summary}`,
    tone: "",
    expanded: false,
    says: null,
  },
  badges: { unseen: false, news: 0, newsOnUser: false, kept: 0, onUser: 0 },
  peek: null,
  callbacks,
});

type QueueWalk = ReturnType<typeof createQueueWalk>;
type SearchMode = "" | keyof typeof SEARCH_PROMPTS;
type RunPress = {
  control: WeakRef<Element> | null;
  draws: number;
  refused: boolean;
};
type ListPlace = { row: string | null; rowTop: number | null; scroll: number };

export type FloatingPanelOptions = {
  pageSearchOpen: (get: AtomRead) => boolean;
  searchPageText: (value: string) => void;
  threadActions: ReturnType<typeof createThreadActions>;
  registerChromeThreadPresentation: RegisterChromeThreadPresentation;
  queueActions: ReturnType<typeof createQueueActions>;
  withdraw: ReturnType<typeof createUndo>["withdraw"];
  read: Pick<ReturnType<typeof createReadTracking>, "firstUnread" | "observeFeedback">;
  onMe: QueueWalk["onMe"];
  openThreadSubject: ReturnType<typeof createThreadDestinations>["openThreadSubject"];
  showsOnPage: ReturnType<typeof createThreadDestinations>["showsOnPage"];
  // Where the open thread is drawn, and the opening the panel's own acts change
  // (records/thread/destination.js, `drawnAtom`).
  threadOpening: Pick<
    ReturnType<typeof createThreadDestinations>,
    "drawn" | "handedOn" | "primaryOwner" | "record" | "leave"
  >;
  resumeDraft: ReturnType<typeof createWritingResume>["resumeDraft"];
  // What the comment box's bar in the panel's row acts by (comment-bar.js).
  commentBox: Layer.Layer<CommentBox>;
  // What a thread's messages the panel draws act by, its settlement among them
  // (records/thread/thread-card.js).
  messageCommands: ThreadCommands;
};

export function createFloatingPanel({
  pageSearchOpen,
  searchPageText,
  threadActions,
  registerChromeThreadPresentation,
  read: { firstUnread, observeFeedback },
  queueActions,
  onMe,
  withdraw,
  openThreadSubject,
  showsOnPage,
  threadOpening,
  resumeDraft,
  commentBox,
  messageCommands,
}: FloatingPanelOptions) {
  const mountPoint = document.createElement("div");
  mountPoint.style.display = "contents";
  const { registry } = documentRuntimeFor(mountPoint.ownerDocument);
  // The panel's host, once its root has drawn it, which the page's primary reader names
  // as its owner while the panel is the primary (`registerChromeThreadPresentation`).
  let panelHost: Element | null = null;
  // The panel's view of a thread is the thread the reading of where the open thread is
  // drawn puts in the primary, while the panel is the primary, or one the reading has
  // moved to the page until the user has landed there (records/thread/destination.js,
  // `drawnAtom`, `handedOn`; panel-state.js, `shownOver`). Its trail holds the lists the
  // view opened over. The panel's own way back, Close and doors taking the view away
  // from a thread let go of it: the editing session of its reply ends, keeping the
  // draft, since the field no longer draws that reply, and the thread closes unless the
  // reading has moved it to the page, where it stays (`leave`).
  const store = createPanelStore(mountPoint.ownerDocument, {
    reading: (get) => {
      const owner = threadOpening.primaryOwner(get);
      return {
        drawn: threadOpening.drawn(get),
        handedOn: threadOpening.handedOn(get),
        primary: owner !== null && owner === panelHost,
      };
    },
    letGo: (key) => {
      dismissReply(key);
      threadOpening.leave(key);
    },
  });
  // Follows panel store transitions to sync On Me seating and track reply exits.
  let observedState = store.peek();
  registry.subscribe(store.atom, (next) => {
    const prev = observedState;
    observedState = next;
    if (next.trail !== prev.trail) {
      onQueueTransition(prev.trail.at(-1), next.trail.at(-1), prev.trail, next.trail);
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
  const mountedAtom = createStateAtom(false, { registry });
  const pointerState = createStateAtom<"out" | "in" | "corner">("out", { registry });
  const hasPointerAtom = Atom.make((get) => get(pointerState.atom) !== "out");
  const longDraftAtom = createStateAtom(false, { registry });
  const getTrail = () => store.peek().trail;
  const getQueueTab = (get: AtomRead = readAtom) => get(store.atom).queueTab;
  const shownThreadAtom: Atom.Atom<string | null> = Atom.make((get) => {
    const key = get(store.trailAtom).at(-1)?.thread;
    return key ? (threadNamed(key, get(threadStateAtom))?.id ?? null) : null;
  });
  const panelCallbacks: PanelCallbacks = {
    mountView: (view) => mountView(view),
    mountReplyOutlet: (outlet) => mountReplyOutlet(outlet),
    partCommands: (thread) => partCommandsOf(thread),
  };
  // What each message On Me draws of a thread acts by (records/thread/message-part.js,
  // `partCommands`), one for each thread so a redraw hands its message the same. On Me
  // draws the questions the agent's messages ask, so the user's messages it draws,
  // which a rewrite opens on, are none.
  const partCommandsByThread = new Map<string, PartCommands>();
  const partCommandsOf = (thread: string) => {
    let commands = partCommandsByThread.get(thread);
    if (!commands) {
      commands = partCommands(messageCommands, thread, {
        messages: () => [],
        messageNode: () => null,
      });
      partCommandsByThread.set(thread, commands);
    }
    return commands;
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
      case "PressedJoined":
        showJoined();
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
        jumpWalkStop(event.index);
        return;
      case "ReplySent":
        // The user's turn lets go of the height a press held (`pressAt`).
        getOpening().room = null;
        getOpening().rewriting = false;
        setReplyLanding(event.thread);
        queueMicrotask(() => {
          syncRoom(openView());
          void present();
        });
        return;
      case "ReplyEditLast":
        openWalkedRewrite(openView()?.querySelector(messageWithId(event.id)) ?? null);
        return;
      case "PressedShowOnPage": {
        const top = getTrail().at(-1);
        const thread = threadOf(top, readAtom(threadStateAtom));
        if (!thread) return;
        if (placedThread(readAtom, thread.id)?.message)
          void openThreadSubject(thread.id, { intent: retainUserIntent() });
        else showOnPage(thread.key);
        return;
      }
      case "ToggledExpand": {
        const top = getTrail().at(-1);
        if (top?.view === "thread") getOpening().room = null;
        else if (top) refit();
        store.dispatch({ _tag: "ToggleExpand" });
        return;
      }
      case "UpdatedQuery":
        if (pageSearchOpen(readAtom)) {
          searchPageText(event.value);
          return;
        }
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
        else focusDestination(searchInput, "move");
        return;
      case "PressedMinimize":
        pageControls()
          .find((entry) => entry.key === `command:${FOLD}`)
          ?.press?.(null);
        return;
      case "PressedTab":
        refit();
        store.dispatch({ _tag: "SettleThreads", keys: [] });
        onTab(event.tab);
        return;
      case "TurnedTab": {
        onTab(event.tab);
        // Strip arrow navigation focuses the new tab via `HtmlCommand.focus(TabRef.at(to))`.
        if (event.fromStrip) return;
        const route = getTrail().at(-1);
        const targetOpening = getOpening();
        const byPress = pressLed();
        const intent = retainUserIntent();
        void whenCommitted().then(() => {
          if (
            getOpening() !== targetOpening ||
            getTrail().at(-1) !== route ||
            !intent()
          )
            return;
          focusView(route, null, null, "reply", byPress);
        });
        return;
      }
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
      case "QueueEvent":
        heardQueue(event.event);
        return;
    }
  }
  // One Effect UI root (`mountChrome` with `panelPropsAtom`) owns `<leaf-floating-panel>`,
  // its host attributes, views, and editor placement. Its detached initial drawing
  // (`mountedAtom` false) establishes the retained nodes that setup wires below. The peek
  // must follow the leaf in the tree so it can anchor to it.
  // The leaf's count keeps its room even when empty; a count arriving moves nothing
  // beside it. The corner mark presses the fold command's row, as the menu does, so
  // its press is announced and logged like the key's.
  function panelProps(get: AtomRead): FloatingPanelProps {
    get(panelFocusedAtom);
    const state = get(store.atom);
    const top = state.trail.at(-1) ?? null;
    const search = activeSearch(state, get);
    const searchLabel = `Search ${search}`;
    const words = hasFieldDraft(get);
    const reading = fieldReading(top?.thread ?? null, null, get);
    const selection = !search && reading.says === "selection" && words;
    const folded = isFolded(state, get);
    const statusModel = status(get);
    const { onUser, news, newsOnUser, kept } = leafCounts(get);
    const exit = fieldExit(search, top, get);
    // A view's Close ends the line its presses stand on: a list's tabs at its foot, or
    // the head line, where a thread's presses stand and every other view's name. A
    // search's own ✕ ends the row under a list's tabs while it holds the field, so the
    // list's Close waits, unseen, for the search to end, and one ✕ shows at the foot;
    // it keeps its room, so the search press beside it stays under the pointer.
    const closeAtFoot = Boolean(top && ON_VIEW.has(top.view));
    // A stance's ✕ in the row has the stance's name beside it, as a search's has its
    // scope, read from the dispatcher as the ✕ is (`fieldExit`).
    const stanceName = exit && !search ? stanceSays(get) : null;
    const mode: PanelModeProps | null = search
      ? { kind: "search", scope: search }
      : stanceName
        ? { kind: "text", text: stanceName }
        : selection
          ? { kind: "text", text: "Selection" }
          : null;
    const expanded = expandedNow(top, words, state, get);
    const head = top ? headProps(top, closeAtFoot, search, state, get) : null;
    const leafTarget = leafOpens(reading, get);
    const leafLabel = folded
      ? leafTarget === "you"
        ? LEAF_PRESSES.you
        : "Unfold Leaf"
      : LEAF_PRESSES[leafTarget];
    return {
      rest: folded ? "mark" : "row",
      // The row's More room mark stands while the draft runs long or while the non-thread
      // field is wide; search takes no draft and a thread view carries Expand in its head.
      long: (get(longDraftAtom.atom) || expanded) && !search && top?.view !== "thread",
      // Only the page field competes with the seated annotation composer. An open
      // view already keeps that seat out, regardless of what its reply field says.
      offers: !top && !search && reading.offers,
      asks: statusModel.asks,
      corner: get(pointerState.atom) === "corner",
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
        : selection && !stanceName
          ? wordsText(reading.words)
          : null,
      exit: exit ? { label: exit.label, disabled: Boolean(exit.disabled) } : null,
      leaf: {
        name: [leafLabel, leafMarks(onUser, news, kept), statusModel.summary]
          .filter(Boolean)
          .join(" · "),
        tone: statusModel.tone || "",
        expanded: folded ? null : onViewStands(state),
        // The label carries the status's summary for a screen reader; the tooltip says
        // it in full, folded, where neither the row nor the menu shows it.
        says:
          folded && passing(get)
            ? null
            : {
                name: leafLabel,
                counts: leafMarks(onUser, news, kept),
                status:
                  folded && get(mountedAtom.atom) ? statusModel.explanationParts : null,
                observeFeedback,
              },
      },
      badges: {
        unseen: errorsWaiting(reading, get),
        news,
        newsOnUser,
        kept,
        onUser,
      },
      peek: peekProps(folded, get),
      callbacks: panelCallbacks,
    };
  }
  const initialProps = initialPanelProps(panelCallbacks);
  const panelPropsAtom = Atom.make((get) =>
    get(mountedAtom.atom) ? panelProps(get) : initialProps,
  );
  // A press that changes the view brings other controls under a pointer that hasn't
  // moved: the ‹ back to the menu, at the head of a shorter list, stands where the
  // menu's Undo comes. No control in the panel means anything by a second click, so a
  // click that goes on a run of clicks presses nothing and takes no focus where it lands
  // on another control than the run's last press did and the panel has drawn since that
  // press began: a double-click on ‹ goes back once. Clicks repeated on one control, as
  // Next match, each press it. The run is the browser's, which counts every press into it,
  // one whose click never came included, so the panel hears each press as it begins
  // rather than the clicks it receives.
  const pressed = (event: Event) =>
    event.target instanceof Element ? event.target.closest("button") : null;
  // The control a press lands on and how many times the panel has drawn as it began
  // (`draws`): this press's, and the last one's it pressed. A press refused leaves the
  // run judged by the press before it, so a triple click's third presses nothing either.
  let draws = 0;
  let pressNow: RunPress | null = null;
  let pressBefore: RunPress | null = null;
  mountPoint.addEventListener(
    "pointerdown",
    (event) => {
      if (pressNow && !pressNow.refused) pressBefore = pressNow;
      const control = pressed(event);
      pressNow = { control: control && new WeakRef(control), draws, refused: false };
    },
    { capture: true },
  );
  const runOfClicks = (event: MouseEvent) => {
    const control = pressed(event);
    if (
      event.detail > 1 &&
      control &&
      control !== pressBefore?.control?.deref() &&
      pressNow?.draws !== pressBefore?.draws
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (pressNow) pressNow.refused = true;
    }
  };
  mountPoint.addEventListener("mousedown", runOfClicks, { capture: true });
  mountPoint.addEventListener("click", runOfClicks, { capture: true });
  // Where a click on an open thread's head line or in its view stood, read before the
  // views' handlers draw what it changes (box-motion-controller.ts, `beforeClick`).
  let beforeClick: ((event: Event) => void) | null = null;
  mountPoint.addEventListener("click", (event) => beforeClick?.(event), {
    capture: true,
  });
  // Effect UI delivers the views' handlers from its own capture listeners on `mountPoint`,
  // and listeners on one node run in the order they were added, so the judge of a run
  // of clicks listens before `mountChrome` mounts: a press it refuses reaches no
  // view's handler.
  let committedOpening = "";
  let pendingLeaveReply: UserIntent | null = null;
  // The panel's root gives the open thread's card the field's place for its reply box,
  // the view's landing and its settlement's hold (records/thread/card.js,
  // `PanelThread`), made once the panel's host stands.
  const panelThread = Layer.succeed(PanelThread, {
    drawn: (key) => threadDrawn(key),
    settling: (key, reopen) => settling(key, reopen),
  });
  const chrome = mountChrome(
    Component.provide(
      FloatingPanelView,
      Layer.mergeAll(panelThread, commentBox, threadSettlement),
    ),
    mountPoint,
    panelPropsAtom,
    {
      onEmit: heardPanel,
      keep: {
        key: "data-lf-key",
        standIns: [
          () => (store.peek().opening === committedOpening ? shownView() : null),
        ],
      },
      latest: afterCommit,
    },
  );
  const whenCommitted = chrome.committed;
  const rawHost = mountPoint.firstElementChild;
  if (!(rawHost instanceof HTMLElement))
    throw new Error("Floating panel root did not render its host element");
  const host: HTMLElement = rawHost;
  panelHost = host;
  const panelFocusedAtom = Atom.make((get) => currentLocationIn(get, host));
  const shell = (name: string) => {
    const node = host.querySelector(`.lf-fp-${name}`);
    if (!(node instanceof HTMLElement))
      throw new Error(`Floating panel template is missing ${name}`);
    return node;
  };
  const card = shell("card");
  const opened = shell("opened");
  const stage = shell("stage");
  const head = shell("head");
  // The fold mark rides the box's bottom-left corner on both the row and open views,
  // clear of an open view's head controls, the leaf's count badge, and draft pictures
  // above the box (the module header records the maintainer's caveat on that placement).
  // The menu's row and `.` provide its keyboard and touch routes. It shows only while
  // the pointer is within `CORNER` of the bottom-left corner, so the panel at rest, and
  // under a pointer passing over the field or the leaf, carries no control the user did
  // not reach for. Nearness is read again when the box changes size under a still pointer
  // (`follow`), such as expanding or un-expanding a thread or field, so the mark does not
  // stay shown after its corner moves away.
  const CORNER = { across: 64, up: 24 };
  let pointer: { x: number; y: number } | null = null;
  const readCorner = () => {
    if (!pointer) {
      pointerState.set("out");
      return;
    }
    const box = card.getBoundingClientRect();
    const near =
      pointer.x <= box.left + CORNER.across && pointer.y >= box.bottom - CORNER.up;
    pointerState.set(near ? "corner" : "in");
  };
  host.addEventListener("pointermove", (event) => {
    pointer = { x: event.clientX, y: event.clientY };
    readCorner();
  });
  host.addEventListener("pointerleave", () => {
    pointer = null;
    readCorner();
  });
  const leaf = shell("leaf");
  const field = shell("field");
  const editorSeat = shell("editors");
  // A long draft offers more room, by the user's press rather than on its own: past
  // three lines a quiet mark stands over the leaf, in the corner the draft leaves free
  // beside its first line, so it takes no room of its own (browser/AGENTS.md, "A
  // control takes only its own room"). Pressing it widens the
  // panel and gives the field more lines (floating-panel.css), so the words
  // re-wrap because the user asked. It folds back when the field empties, a send included, or on a second
  // press. The user chose this over the panel widening by itself at the
  // third line, which re-wraps every line under the caret; composers such as Open WebUI
  // and Zulip don't widen on their own either, and offer the same press once text is long.
  // Whether the draft in the field runs past three lines, read from the editor's own
  // height as the field's size changes.
  const lengthWatch = sizeObserver(() => {
    const input = fieldInput();
    const lines = input
      ? (input.getBoundingClientRect().height - 10) /
        Number.parseFloat(getComputedStyle(input).lineHeight)
      : 0;
    longDraftAtom.set(lines > 3.5);
  });
  // Whether the panel currently stands widened: a thread view widens on its head's
  // Expand press (and stays wide across replies and thread switches until the panel
  // closes), and a long draft widens on the row's More room mark while it holds words.
  const expandedNow = (
    top: PanelRoute | null = getTrail().at(-1) ?? null,
    words = hasFieldDraft(),
    state: PanelUiState = store.peek(),
    get: AtomRead = readAtom,
  ) => {
    const { threadExpanded, fieldExpanded } = state;
    return (
      !activeSearch(state, get) &&
      (top?.view === "thread" ? threadExpanded : fieldExpanded && words)
    );
  };
  lengthWatch.observe(field);

  const status = (get: AtomRead = readAtom) =>
    get(statusEntryAtom)?.model ?? CONNECTING;
  const searchInput = (() => {
    const input = host.querySelector("input.lf-fp-search");
    if (!(input instanceof HTMLInputElement))
      throw new Error("Floating panel template is missing its search input");
    return input;
  })();
  // While the menu stands the field is its search, so the leaf opens a list the user
  // narrows by typing (`menuFound`); Threads' search opens on `/` or its press. Both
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
  const isListSearch = (search: SearchMode = activeSearch()) =>
    search === "menu" || search === "threads";
  // A combobox search view (`menu`, or `threads` while searching) lands desktop focus in
  // its search input and leaves touch on the view so the soft keyboard waits for a tap.
  const comboboxLanding = (view: HTMLElement | null = shownView()) =>
    !coarsePointer.matches ? searchInput : view;
  const isFolded = (state: PanelUiState = store.peek(), get: AtomRead = readAtom) =>
    get(chromeRest) === "mark" && !state.trail.at(-1) && !activeSearch(state, get);
  // The search field survives a change of scope. Focus it after the new name and
  // prompt are drawn, so a reader hearing the focus event learns which search opened.
  function focusSearch() {
    const scope = activeSearch();
    const targetOpening = getOpening();
    const intent = retainUserIntent();
    void whenCommitted().then(() => {
      if (getOpening() === targetOpening && activeSearch() === scope && intent())
        focusDestination(searchInput, "move");
    });
  }
  function closeThreadSearch() {
    refit();
    store.dispatch({ _tag: "CloseThreadsSearch" });
    const view = shownView();
    if (!view) throw new Error("Closing thread search requires its mounted view");
    focusDestination(view, "return");
  }
  // The beat of the moment the leaf last answered (`gestureLeaf`).
  let answered = registry.get(gestureAtom).beat;

  // ---------- one native editor per destination ----------
  const {
    fieldReading,
    stanceHolds,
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
    keepPageSession,
  } = createFieldController({
    host,
    field,
    threadActions,
    // The field end's Reopen settles the thread as the head line's does
    // (records/thread/card.js, `settle`).
    reopenThread: (id, key) =>
      settle(
        { key, id, reopen: true, surface: PANEL },
        settling(key, true),
        messageCommands.settlement,
      ),
    observeFeedback,
    getStatus: status,
    getTop: (get = readAtom) => get(store.trailAtom).at(-1),
    isFolded: (get = readAtom) => isFolded(get(store.atom), get),
    hasPointerAtom,
    hasActiveSearch: (get = readAtom) => Boolean(activeSearch(get(store.atom), get)),
    streamSend: () => streamSend(),
    showThread,
    openPageField,
    writeOnPage,
    whenCommitted,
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
  // The way out between the field and the leaf: a search's, or a stance's while one
  // stands, on the page and in a thread alike. An open view's Close stands on the
  // view's own line (`closeAtFoot`); the menu's search, which holds the field while the
  // menu stands, has no ✕ of its own. It asks the keyboard's reading whether a stance
  // stands now (`stanceSays`), since the stance's words and its exit row are read in the
  // repaint frame: for the paint a search's close makes, they still name the search,
  // and the row would draw its ✕ for that paint and take it away in the next.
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
    if (!search && stanceSays(get) === null) return null;
    const exit = readPageControls(get, { exitOnly: true }).find((entry) => entry.exit);
    return exit ? { ...exit, press: () => exit.press?.(null) } : null;
  };

  // ---------- readings ----------
  // The threads the page draws, this tab's sends among them while the saved ones are
  // still on their way, so a thread the user just started opens and lists at once. A
  // count is a reading of the saved inventory, so the leaf and tabs say one only once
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
  // - `at`: the row a list opens at (`focusView`).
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
      // It opens on its first thread, so Enter there opens a conversation whether or
      // not Drafts stands over it.
      at: ".lf-fp-thread",
      listed: inventoried,
    },
    thread: {
      title: (route, get) => threadTitle(route.thread, get(threadStateAtom)),
    },
    queue: {
      title: (_route, get) => tabLabel(get(store.atom).queueTab, get(agentAtom)),
      quiet: () => true,
      listed: (get) => get(queuesAtom).phase === "ready",
    },
    leaves: {
      title: () => "All pages",
      row: { view: "leaves" },
    },
    versions: {
      title: () => "Versions",
      launcher: true,
      at: ".lf-fp-version[data-lf-at] > .lf-fp-item",
      row: { view: "versions" },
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
  // The views the menu's rows open, in the order they lead it.
  const OWN_VIEWS = Object.values(VIEWS).flatMap((view) =>
    view.row ? [view.row] : [],
  );
  // Whether the route is the view standing over the row.
  const showing = (route: PanelRoute, state: PanelUiState = store.peek()) => {
    const at = state.trail.at(-1);
    return Boolean(at && panelRouteKey(at) === panelRouteKey(route));
  };
  // Whether the On view stands on any of its tabs, itself or under a view it leads to,
  // such as a thread opened from Threads or a list from the menu, so the leaf that opened
  // it closes it.
  const onViewStands = (state: PanelUiState = store.peek()) =>
    state.trail.some((level) => ON_VIEW.has(level.view));
  let opening = createOpening(store.peek().opening);
  const getOpening = () => {
    const id = store.peek().opening;
    if (opening.id !== id) opening = createOpening(id);
    return opening;
  };
  function stageBody(route: PanelRoute, get: AtomRead): PanelStageProps["body"] {
    switch (route.view) {
      case "errors":
        return { kind: "errors", props: errorsProps(route, get) };
      case "versions":
        return { kind: "versions", props: versionsProps(get) };
      case "leaves":
        return { kind: "leaves", props: pagesProps(get) };
      case "menu":
        return { kind: "menu", props: menuProps(get) };
      case "group":
        return { kind: "menu", props: groupProps(route.group.name, get) };
      case "threads":
        return { kind: "threads", props: threadsProps(get) };
      case "queue":
        return { kind: "queue", props: queueProps(get) };
      case "thread":
        return {
          kind: "thread",
          threadKey: threadOf(route, get(threadStateAtom))?.key ?? route.thread,
        };
    }
  }
  function stageProps(
    route: PanelRoute,
    state: PanelUiState,
    get: AtomRead,
  ): PanelStageProps {
    const thread = route.thread ? threadOf(route, get(threadStateAtom)) : null;
    const { gen, keys } = state.threadsSettle;
    return {
      openingKey: state.opening,
      route: route.view,
      threadId: thread?.id ?? null,
      question: threadQuestion(get, thread),
      rises: Boolean(route.thread),
      ...(route.view === "threads" && keys.length
        ? { landingGen: gen, landingKeys: keys }
        : {}),
      body: stageBody(route, get),
    };
  }

  // ---------- navigation ----------
  // Where the user stood in each list a view opened over (`placeOf`), which its way back
  // returns them to (`back`).
  const places = new WeakMap<PanelRoute, ListPlace>();
  // A list the panel opens; a thread's view opens as the reading puts the thread here
  // (`arrive`).
  function open(
    route: PanelRoute,
    {
      replace = false,
      reopen = false,
      focus = true,
    }: { replace?: boolean; reopen?: boolean; focus?: boolean } = {},
  ) {
    const before = getTrail().at(-1);
    if (before && panelRouteKey(before) === panelRouteKey(route) && !replace) {
      if (reopen) return;
      // A view the menu launches, such as Versions, hands the user back to the leaf,
      // the menu's door, as the menu's own close does.
      if (viewOf(route).launcher) putAwayThen(() => {});
      else putAway();
      return;
    }
    if (!viewOf(route).launcher) leavePageModes();
    const place = before && placeOf();
    const { next } = store.dispatch({ _tag: "Open", route, replace });
    if (place && next.trail.at(-2) === before) places.set(before, place);
    openLayer(host);
    transition(before, { focus });
  }
  // Asking to write is asking for the field, so a folded panel unfolds, and the field
  // stands for the page again, with nothing open above it.
  function clearRow() {
    const before = getTrail().at(-1);
    Atom.batch(() => {
      registry.set(chromeRest, "row");
      store.dispatch({ _tag: "ClearRow" });
    });
    transition(before, { focus: false });
  }
  function focusPageField(source: unknown = focused(readAtom)) {
    pendingLeaveReply = null;
    const intent = retainUserIntent({ source });
    void whenCommitted().then(() => {
      if (!intent() || getTrail().at(-1)?.thread || activeSearch()) return;
      const input = pageField();
      if (input) focusDestination(input, "move");
    });
  }
  function writeOnPage() {
    leavePageModes();
    clearRow();
    focusPageField();
  }
  // The field standing for the page again, with the caret left to an arrival that
  // places it itself once the panel has committed (Resume writing, records/drafts.js,
  // `resumeAt`). A caret this panel moved in its own commit would land after the
  // arrival's handoff, and read to it as the user going elsewhere.
  function openPageField() {
    leavePageModes();
    clearRow();
    pendingLeaveReply = null;
  }
  // The way back returns the user to the list as they left it, drawn afresh
  // (`returnTo`).
  function back() {
    backTo(null, null);
  }
  // The way back to `place`, the list's place history recorded for the entry a step
  // Back returns to (`putThreadAway`), else to the place the panel kept as the view
  // opened over the list (`places`), which a reload forgets; `intent` is that step's.
  function backTo(place: ListPlace | null, intent: UserIntent | null) {
    const before = getTrail().at(-1);
    const { next } = store.dispatch({ _tag: "Back" });
    const after = next.trail.at(-1);
    const drawn = transition(before, { focus: false });
    return returnTo(
      place ?? (after && places.get(after)) ?? null,
      before,
      drawn,
      intent,
    );
  }
  // Stands the user in the list just drawn as `place` left them, once the reader has
  // drawn into it (`drawn`). On the row they stood on, the list scrolls so that row
  // stands where it stood in the window, as far as the list's ends allow, so a row news
  // moved, as a reply carries its thread to the head of Threads, stays in sight.
  // Without that row, as where a press left focus on the list rather than its row, the
  // list scrolls as far as they left it and stands them on the row that leads to `left`,
  // the view they come back from (the menu's row that opens it, or the row of its
  // thread), brought into view where none of it shows; without either, the list holds
  // focus itself. The scroll waits on `intent`, else on the user staying where this
  // lands them.
  function returnTo(
    place: ListPlace | null,
    left: PanelRoute | null | undefined,
    drawn: PromiseLike<unknown> | null,
    intent: UserIntent | null,
  ) {
    const targetOpening = getOpening();
    const still = intent ?? retainUserIntent();
    const leaveReply = pendingLeaveReply;
    pendingLeaveReply = null;
    return whenCommitted().then(() => {
      if (getOpening() !== targetOpening || !still()) return;
      const view = shownView();
      if (!view) return;
      const rows = listRows();
      const thread = threadOf(left, readAtom(threadStateAtom));
      const stood =
        rows.find((node) => place?.row != null && rowKey(node) === place.row) ??
        (place?.row != null
          ? view.querySelector<HTMLElement>(`[data-lf-key="${CSS.escape(place.row)}"]`)
          : null);
      const row =
        stood ??
        rows.find(
          (node) =>
            (left && rowKey(node) === panelRouteKey(left)) ||
            (thread && rowOf(node, thread.id)),
        );
      const at = isListSearch()
        ? comboboxLanding(view)
        : (row ?? (left || place ? view : leaveReply?.() ? leaf : null));
      if (at) still.handoff(() => focusDestination(at, "return"));
      return Promise.resolve(drawn).then(() => {
        if (!still() || shownView() !== view) return;
        const moved =
          stood?.isConnected && place?.rowTop != null
            ? contentTop(stood, view) - place.rowTop
            : 0;
        if (place) moveScrollerBy(view, place.scroll + moved - view.scrollTop);
        if (
          row &&
          row !== stood &&
          row.isConnected &&
          !overlaps(row.getBoundingClientRect(), view.getBoundingClientRect())
        )
          scrollIntoView(row, { block: "nearest", within: view, kept: true });
      });
    });
  }
  // A press that puts the view away, the leaf's or a door's, takes a user standing in
  // it back to the page, as Escape does (the `floating panel` rung), rather than
  // leaving focus on nothing as the view goes. One standing anywhere else stays there.
  function putAway() {
    const inside = currentLocationIn(readAtom, opened);
    if (inside) letGo();
    close();
  }
  function close() {
    const before = getTrail().at(-1);
    store.dispatch({ _tag: "Close" });
    transition(before);
  }
  // A row's press puts away the view it stands in, the menu or a list it leads to, and
  // the command owns any navigation it causes. Hand back to the leaf, the menu's door,
  // before its command runs, so the pressed row going takes no one's focus to the body:
  // a layer the command opens records the leaf as where its close returns (dom/focus-layers.js,
  // `openLayer`), folding leaves the user on the leaf it folds to, and a command that
  // places the user elsewhere still does. The hand-back comes before the state changes,
  // since Effect UI commits what is pending before a handler hears the leaf's focus.
  // After it, Effect UI commits once per microtask and `box-motion-controller.ts` reports
  // the closed row rect while `!getTop()`, so the command runs against the cleared page
  // immediately and the panel commits once at the final state.
  function putAwayThen(run: () => unknown) {
    if (currentLocationIn(readAtom, host)) focusDestination(leaf, "return");
    close();
    run();
  }

  // ---------- motion: CSS container transitions and leaf gestures ----------
  let deferHeightCount = 0;
  const {
    beforeClick: heardBeforeClick,
    fadeMs,
    gestureLeaf,
    streamSend,
    isSending,
    captureHeight,
    playPendingHeight,
    extendViewMotion,
    syncRoom,
    holdThread,
    holdRoom,
    refit,
    observeThreadView,
    mount: mountBoxMotion,
  } = createBoxMotionController({
    restBox: shell("rest-box"),
    host,
    card,
    head,
    stage,
    getTop: () => getTrail().at(-1),
    getOpening,
    listed: (top) => VIEWS[top.view].listed?.(readAtom) ?? true,
    openView: () => openView(),
    shownView: () => shownView(),
    readCorner,
    onRoomHeld: () => fitOpened(),
  });
  beforeClick = heardBeforeClick;
  function transition(
    before: PanelRoute | null | undefined,
    { focus = true }: { focus?: boolean } = {},
  ) {
    const after = getTrail().at(-1);
    // The thread the user is in as the change begins, on the page or in the panel,
    // read before the paint that may take its view away.
    const stoodIn = drawnThreadId(closestAcross(focused(readAtom), THREAD));
    const reading = [before, after].some((route) => route?.thread);
    const changed =
      (before ? panelRouteKey(before) : null) !== (after ? panelRouteKey(after) : null);
    // The view going away goes in the paint that draws the one arriving, whose words
    // fade in as the card transitions to its new height.
    if (changed) extendViewMotion();
    const targetOpening = getOpening();
    const byPress = pressLed();
    const intent = retainUserIntent();
    const needsPresent = reading;
    let deferred = changed && needsPresent;
    const releaseDeferred = (play: boolean) => {
      if (!deferred) return;
      deferred = false;
      deferHeightCount = Math.max(0, deferHeightCount - 1);
      if (play && deferHeightCount === 0 && getOpening() === targetOpening)
        playPendingHeight({ includeSend: true });
    };
    if (deferred) deferHeightCount += 1;
    // The reader draws what the view arriving holds, and lets go of what the one
    // going held: a thread's messages, or the obligations On shows as messages.
    const drawn = whenCommitted().then(
      () => {
        if (getOpening() !== targetOpening) {
          releaseDeferred(false);
          return;
        }
        const arriving = changed ? shownView() : null;
        if (arriving && !isSending())
          playMotion(arriving, [{ opacity: 0 }, { opacity: 1 }], {
            duration: fadeMs(),
            easing: "linear",
          });
        let presented: Promise<void> | null;
        try {
          presented = needsPresent ? present({ release: reading }) : null;
        } catch (error) {
          releaseDeferred(false);
          throw error;
        }
        if (focus && intent()) focusView(after, presented, stoodIn, "reply", byPress);
        if (deferred) {
          void Promise.resolve(presented).finally(() => releaseDeferred(true));
        }
        return presented;
      },
      (error) => {
        releaseDeferred(false);
        throw error;
      },
    );
    return drawn;
  }
  function focusView(
    route: PanelRoute | undefined,
    drawn: PromiseLike<unknown> | null,
    stoodIn: string | null = null,
    part: "reply" | "thread" = "reply",
    byPress = pressLed(),
  ) {
    if (!route) return;
    const view = shownView();
    // A thread opens with the caret in its reply, as the one field means, once Leaf's
    // reader has drawn the reply there, from a list's row by a key as by a press
    // (records/thread/focus.js, `openingPart`, says why a row differs from a card); one taking
    // no reply, as a resolved thread does, holds focus itself, so the user is in it. The
    // thread a send starts lands the user on its view, as a send does (`landSent`). A
    // list stands on the row of the thread the user was in, where it lists it, as `g T`
    // from a thread does; else, opened by a key, in the panel or on the page as `g T`
    // is, on its first row, or its first control where it has none, or itself where it
    // holds neither, as an empty Threads does, so the key's landing wears a ring; opened
    // by a pointer, it holds focus itself. The user chose this over leaving focus on
    // the list's view after `g T` from the page, where nothing shows it and
    // Enter goes nowhere seen. A list that declares a row it opens at, such as the
    // version Versions offers to compare with, brings that row into view by either
    // route, a key lands on it, and Tab enters the list there (`rove`).
    // A fold's heading (`settledHeading`) is a row the arrows reach and never a landing:
    // a list holding only what was put away holds focus itself, with no ring
    // (floating-panel.css, `.lf-fp-view:focus`), and ↓ enters the fold. The user asked
    // for that, since a ring on Resolved, where `r` on the last open thread returns them
    // to Threads, reads as Resolved chosen.
    if (route.thread) {
      // A finger opening a thread reads it first, standing in the view, whose box
      // raises no keyboard; the keyboard rises when they tap in.
      const intent = retainUserIntent();
      void Promise.resolve(drawn).then(() => {
        const at = shownView();
        if (!at || getTrail().at(-1) !== route || !intent()) return;
        if (part === "thread") landSent(at);
        else
          focusDestination(
            (!coarsePointer.matches && viewParts.reply(at)) || at,
            "move",
          );
      });
      return;
    }
    if (isListSearch()) {
      const target = comboboxLanding(view);
      if (target) focusDestination(target, "move");
      return;
    }
    const rows = listRows();
    const stoodRow = rows.find((row) => rowOf(row, stoodIn));
    const declared = viewOf(route).at;
    const at = declared ? view?.querySelector(declared) : null;
    const first =
      rows.find((row) => !row.matches(".lf-fp-settled")) ??
      (rows.length ? null : view?.querySelector("button, input"));
    const target = stoodRow || (byPress ? view : (at ?? first ?? view));
    // The row of the thread the user was in takes them back where they came from.
    if (target) focusDestination(target, target === stoodRow ? "return" : "move");
    // The row the user lands on comes into view, or the one the list opens at where
    // the list holds focus itself.
    const shown = target === view ? at : target;
    if (shown) scrollIntoView(shown, { block: "nearest", within: view });
  }

  // ---------- thread presentation and handoff ----------
  const {
    openView,
    viewParts,
    mountView,
    mountReplyOutlet,
    drawn: threadDrawn,
    showNews,
    settling,
    present,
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
    mount: mountThreadPresentation,
  } = createPanelThreadController({
    host,
    head,
    stage,
    field,
    replyOutlet: () => host.querySelector(".lf-fp-reply-outlet"),
    threadActions,
    registerChromeThreadPresentation,
    replyInput,
    fieldInput,
    holdThread,
    holdRoom,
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
    whenCommitted,
  });

  // ---------- the leaf's menu ----------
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
    ownViews: OWN_VIEWS,
    opensOverMenu: (route) => Boolean(panelRouteOver(route)?.includes("menu")),
    open,
    putAwayThen,
    openRow,
    getHeldCurrentLocation: () => heldCurrentLocation,
    getLeaf: () => leaf,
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
  const { joinedNoticeProps, showJoined, threadsProps, heardThreads } =
    createThreadsController({
      stateAtom: store.atom,
      toggleFoldGroup,
      settleThreads: (keys, unfoldResolved) => {
        store.dispatch({ _tag: "SettleThreads", keys, unfoldResolved });
      },
      resumeDraft,
      refit,
      whenCommitted,
      openRow,
      putAwayThen,
      inList: () =>
        !isListSearch() && isInPanelList(readAtom, host, () => listRows().length > 0),
      landJoined: (row) => {
        const target = isListSearch() ? comboboxLanding() : row;
        if (target) focusDestination(target, "move");
      },
      threadRows: () => threadRows(),
    });

  // The view standing open.
  const shownView = (): HTMLElement | null =>
    stage.querySelector<HTMLElement>(".lf-fp-view");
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
  const threadRows = () => (showing({ view: "threads" }) ? listRows() : []);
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
    const at =
      focusedNode === searchInput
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
  // or On's card, whose question it draws as a part of the thread (queue-view.js,
  // `askedMessage`).
  const rowOf = (row: HTMLElement, id: string | null) =>
    id !== null &&
    (threadByKey(rowKey(row), readAtom(threadStateAtom))?.id === id ||
      drawnThreadId(row.querySelector(".lf-fp-asked > .lf-primary-part")) === id);

  // ---------- On: obligations answered where they are read ----------
  const {
    chooseQueueTab,
    openOnList,
    queueLists,
    visibleOpenItem,
    afterCommit: afterQueueCommit,
    fitOpened,
    foldItem,
    showTodo,
    selectArrangement,
    queueControlsAux,
    onTransition: onQueueTransition,
    queueProps,
    heardQueue,
  } = createQueueController({
    stage,
    queueActions,
    withdraw,
    onMe,
    getQueueTab,
    selectQueueTab: (tab) => store.dispatch({ _tag: "SelectQueueTab", tab }).changed,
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
    showingQueue: () => showing({ view: "queue" }),
    shownView,
    hasPrimaryReader,
    open,
    close,
    openRow,
    focusQueueView: (route, byPress) => focusView(route, null, null, "reply", byPress),
    refit,
    extendViewMotion,
    syncRoom,
    playPendingHeight: () => {
      if (deferHeightCount === 0) playPendingHeight();
    },
    whenCommitted,
  });

  // ---------- All pages: the pages live on this machine ----------
  // Each page served on this machine now, this one first (`host/live-leaves.js`,
  // `leavesRows`), drawn by `pagesListView` (`panel/pages-list.ts`).
  function pagesProps(get: AtomRead = readAtom): PagesListProps {
    return { rows: leavesRows(get) };
  }

  // ---------- the head and the controls: the view's name, and its presses ----------
  // Threads' own search, which its search button and `/` in Threads open: a fresh
  // search the first time, and the one standing, words kept, after that.
  function findThreads() {
    if (store.dispatch({ _tag: "OpenThreadsSearch" }).changed) refit();
    focusSearch();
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
      const inMessage = Boolean(placedThread(get, thread.id)?.message);
      if (inMessage || showsOnPage(get, thread.key))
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
        settlement: settlementProps(shown),
        unread: state.unreadSeat ? shown.source.unread.length > 0 : null,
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
  // over a menu of its own standing over the leaf, which reaches neither list nor
  // Threads; the leaf opens the view on it, or on the list its marks point at.
  const TAB_LABELS = Object.freeze({ menu: "Menu", threads: "Threads" });
  function onTabsProps(current: PanelTabId, get: AtomRead): PanelControlsProps["tabs"] {
    const lists = queueLists(get);
    // A list is counted once the server's reading is in, as Threads is (`openCount`),
    // so no tab says 0 of a list the page can't read yet or offline.
    const counted = get(queuesAtom).phase === "ready";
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
  function onTab(tab: PanelTabId) {
    Atom.batch(() => {
      if (tab === "menu" || tab === "threads") {
        store.dispatch({ _tag: "SetQuery", query: "" });
        open({ view: tab }, { replace: true, focus: false });
        return;
      }
      chooseQueueTab(tab);
      if (!showing({ view: "queue" }))
        open({ view: "queue" }, { replace: true, focus: false });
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
      top.view === "queue"
        ? state.queueTab
        : top.view === "threads"
          ? "threads"
          : "menu";
    const aux: PanelControlsProps["aux"] =
      top.view === "threads"
        ? { kind: "find", pressed: state.searching }
        : top.view === "queue"
          ? queueControlsAux(get)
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
    // Folding takes away whatever the user was on in the panel but the leaf, so it
    // keeps them on the leaf it folds to; from the page they stay where they are.
    const inside = currentLocationIn(readAtom, host);
    Atom.batch(() => {
      registry.set(chromeRest, rest);
      store.dispatch({ _tag: "SetRest", rest });
      transition(before, { focus: false });
    });
    if (inside) focusDestination(leaf, "return");
  }

  function afterCommit() {
    draws += 1;
    committedOpening = store.peek().opening;
    const leaveReply = pendingLeaveReply;
    pendingLeaveReply = null;
    if (leaveReply?.() && !getTrail().at(-1)?.thread && !activeSearch())
      focusDestination(leaf, "return");
    syncRoom();
    holdRoom({ fit: false });
    if (deferHeightCount === 0) playPendingHeight();
    afterQueueCommit();
  }

  // ---------- gestures ----------
  // The leaf unfolds a folded panel (and opens On Me in the same step whenever
  // `leafOpens` points to On Me, whether clicked or pressed with `o`; `.` unfolds
  // only), and otherwise opens the On view on the tab its marks point at (`leafOpens`),
  // or puts the view away where it stands, a view it leads to included. Go-to's doors
  // open their view over the fold. Menu opens into its combobox search on desktop
  // (where empty ← and → turn the other tabs, and ↑ and ↓ pick a row without leaving
  // the field), and a finger reads the menu first, as it reads a thread before the
  // keyboard rises (`focusView`).
  function pressLeaf() {
    if (isFolded()) {
      const opensYou =
        leafOpens(fieldReading(getTrail().at(-1)?.thread ?? null)) === "you";
      Atom.batch(() => {
        registry.set(chromeRest, "row");
        if (opensYou) openDoor("you");
      });
      return;
    }
    if (onViewStands()) {
      putAway();
      return;
    }
    openDoor(leafOpens(fieldReading(getTrail().at(-1)?.thread ?? null)));
  }
  // A door to one of the panel's views, as the leaf opens the one its marks point at and
  // Go-to's `g T`, `g M`, `g A`, `g L` and `g V` press theirs: it opens the view with no
  // search words standing, turns On to the list it names (`openOnList`), or puts the
  // view away where it already stands, so the press that opened it closes it.
  function openDoor(door: PanelDoor) {
    Atom.batch(() => {
      store.dispatch({ _tag: "SetQuery", query: "" });
      if (door === "you" || door === "agent") openOnList(door);
      else {
        if (door === "threads") refit();
        open({ view: door });
      }
    });
  }
  // What the leaf's marks count: what waits on the user, the threads with news, and the
  // drafts put away. Where no thread has news, the leaf's unread dot turns grey for
  // drafts the user put away (records/draft-editors.js, `putAwayDraftsAtom`), and
  // pressing the leaf opens Threads, which lists them (`leafOpens`). The user asked for
  // both, so a put-away draft stays in sight without opening Threads. A draft whose box
  // is open doesn't count, so typing in a box doesn't dot the leaf.
  function leafCounts(get: AtomRead = readAtom) {
    const news = newCount(get);
    const agent = news > 0 ? get(agentAtom) : "";
    return {
      onUser: get(onUserCountAtom),
      news,
      newsOnUser:
        news > 0 &&
        threads(get).some(
          (thread) => isNews(thread) && threadAttention(thread, agent)?.turn === "user",
        ),
      kept: news ? 0 : get(putAwayDraftsAtom).length,
    };
  }
  // The tab a press on the leaf opens the On view on, read from what its marks say: the
  // menu while a page mode stands (so the leaf acts as its launcher interrupt without
  // leaving the mode) or while an error waits unseen in its Errors list, so the dotted
  // leaf opens to the dotted row; else On Me while anything waits on the user; else
  // Threads while a thread holds a reply they have not read or a draft they put away;
  // else the menu.
  function leafOpens(
    reading: ReturnType<typeof fieldReading> | null,
    get: AtomRead = readAtom,
  ): keyof typeof LEAF_PRESSES {
    if (stanceHolds(get) || errorsWaiting(reading, get)) return "menu";
    if (get(onUserCountAtom)) return "you";
    return newCount(get) || get(putAwayDraftsAtom).length ? "threads" : "menu";
  }
  // Folded, the leaf's peek carries passing notices, since there is no field to show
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
  holdPagePlace(() => (currentLocationIn(readAtom, host) ? heldCurrentLocation : null));
  // A press reads it before the press moves focus, which may put away what held it, and
  // the focus that press moves, a finger's included, which lands only after its release,
  // keeps it (dom/press.js, `pressing`).
  const fromThePage = pressRecords<boolean>();
  host.addEventListener(
    "pointerdown",
    (event) => {
      if (currentLocationIn(readAtom, host)) return;
      heldCurrentLocation = readPlace();
      fromThePage.keep(event, true);
    },
    true,
  );
  onCurrentLocation((node, _cause, left) => {
    const inside = Boolean(node) && renderedUnder(node, host);
    // Stepping in from the page holds where the user was, and from nowhere holds no
    // place. A row the panel just took away, as a pressed menu row hands the user to the
    // leaf, is no longer under the panel but came from it, and holds nothing.
    if (inside && !left && !fromThePage.kept()) heldCurrentLocation = null;
    else if (inside && left?.isConnected && !renderedUnder(left, host))
      heldCurrentLocation = readPlace(left);
  });
  // A press away from the panel puts away what stands open above the row (dom/press.js,
  // `onPressAway`). A press in a modal over the panel is not on the page (`overPanel`).
  onPressAway(
    (path) => getTrail().length > 0 && !path.includes(host) && nativeModalAdmits(host),
    () => close(),
  );

  // ---------- keyboard, doors, and cover give-way ----------
  const { clearFor, doors } = createPanelKeyboardController({
    host,
    opened,
    leaf,
    onMeLists: onMe.lists,
    viewOf,
    getTrail: (get) => get(store.trailAtom),
    getOpenItem: visibleOpenItem,
    getQuery: (get) => get(store.atom).query,
    clearQuery: () => {
      refit();
      store.dispatch({ _tag: "SetQuery", query: "" });
      if (focused(readAtom) !== searchInput) focusDestination(searchInput, "return");
    },
    threadsSearching: (get) => get(store.atom).searching,
    getQueueTab: (get) => get(store.atom).queueTab,
    openDoor,
    back,
    close,
    setRest,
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
  // puts here as a route the panel's reader takes does (`present`'s `reveal`) or the
  // panel's own act does (`showThread`), opens as any view does (`transition`), once per
  // opening: over the list it opens from, whose place its way back returns to
  // (`places`), and leaving the page's mode, which a thread Leaf placed here keeps, as a
  // send's last resort does (dom/keyboard/AGENTS.md, "Escape"). It lands no one; the
  // route that opened the thread does (records/thread/destination.js). A move Leaf makes
  // into the primary draws the thread here with no arrival, as a view the user didn't
  // open (`carry`).
  function arrive() {
    const route = getTrail().at(-1);
    if (!route?.thread) return present({ release: true });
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
    if (opening.arrived) return present({ release: true });
    opening.arrived = true;
    if (!drawn?.placed) leavePageModes();
    if (opening.drawn) return present({ release: true });
    const parent = getTrail().at(-2) ?? null;
    if (parent && shownView()?.dataset.lfRoute === parent.view) {
      const place = placeOf();
      if (place) places.set(parent, place);
    }
    openLayer(host);
    return transition(parent, { focus: false });
  }
  // A thread the panel's own act opens here, as a page comment's send starts one or a
  // live sample's host shows one: the opening records it in the primary, the view draws
  // it (`createPanelStore`), and the user lands in it as in any view the panel opens
  // (`focusView`).
  function showThread(
    key: string,
    { part, focus = true }: { part: "reply" | "thread"; focus?: boolean },
  ) {
    if (isPackageReader()) {
      openInPackage(key, { part, focus, travel: false });
      return;
    }
    threadOpening.record(key, "primary");
    const top = getTrail().at(-1);
    if (top?.thread !== threadByKey(key, readAtom(threadStateAtom))?.key) return;
    const arrived = arrive();
    if (focus) focusView(top, arrived, null, part);
  }

  function mount(parent: Element) {
    parent.append(mountPoint);
    keepPageSession();
    onPageModeEnter(({ keepsView }) => {
      if (!keepsView && getTrail().length) putAway();
    });
    mountBoxMotion();
    mountThreadPresentation();
    // Each moment the leaf answers has a beat of its own (transport/notifications.js), so
    // it plays once per moment directly on the leaf mark without rebuilding the panel.
    const playGesture = (next: {
      moment: Parameters<typeof gestureLeaf>[0] | null;
      beat: number;
    }) => {
      if (next.beat === answered) return;
      answered = next.beat;
      if (next.moment) gestureLeaf(next.moment);
    };
    registry.subscribe(gestureAtom, playGesture);
    playGesture(registry.get(gestureAtom));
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
    let prevSize = readSize();
    registry.subscribe(panelSizeStateAtom, () => {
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
    mountedAtom.set(true);
  }

  return {
    host,
    mount,
    clearFor,
    pageComment,
    searchPanel: {
      previous: shell("previous-match"),
      next: shell("next-match"),
      present() {
        if (pageSearchOpen(readAtom)) {
          searchInput.value = "";
          focusSearch();
        }
      },
    },
    doors,
    showForSample,
    openThread,
    showTodo,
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
    // alone, as Threads, On, Versions and All pages are; one a route qualifies, as a
    // menu group or Errors, stays shut.
    // Whether an element is one of the controls a stance puts in the row to close itself
    // (**The row**): the field's end press (`Close esc`) and the ✕ beside it, but not
    // the field itself (which wears `C` for `g C`, or `c` for a thread's reply) or the
    // leaf, and nothing while a search holds the field. Read from the dispatcher, as
    // `stanceHolds` is, so it answers in the task that arms a stance, before the row
    // draws it. Go-to, itself a stance, leaves these controls out of its map
    // (page-keys/go-to-sequence.js), since each would only end it.
    heldByStance: (element: Element) =>
      stanceHolds(readAtom) &&
      !activeSearch() &&
      element.closest(".lf-fp-row") !== null &&
      element.closest(".lf-fp-exit, .lf-compose-press, .lf-stop-press") !== null,
    putThreadAway: (
      list: RecordList | null,
      from: string | null,
      intent: UserIntent,
    ) => {
      const top = getTrail().at(-1);
      const route = list && ({ view: list.view } as PanelRoute);
      if (list?.tab) chooseQueueTab(list.tab);
      if (
        threadOf(top, readAtom(threadStateAtom)) &&
        route &&
        getTrail().at(-2)?.view === route.view
      )
        return backTo(list, intent);
      if (threadOf(top, readAtom(threadStateAtom))) close();
      if (route && !showing(route)) open(route, { focus: false });
      if (!list) return whenCommitted();
      const drawn = present().then(
        () => new Promise((settled) => afterSettling(() => settled(undefined))),
      );
      return returnTo(
        list,
        from ? { view: "thread", thread: from } : null,
        drawn,
        intent,
      );
    },
    listShown: () => {
      const top = getTrail().at(-1);
      const place = top && placeOf();
      if (!place || Object.keys(top).some((part) => part !== "view")) return null;
      return {
        view: top.view,
        tab: top.view === "queue" ? getQueueTab() : null,
        ...place,
      };
    },
    // The anchored comment box opening in its home in the row (panel-view.js) clears
    // the row for it, where the composer then takes the caret
    // (annotations/composing/surface.js, `fabPositioned`).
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
