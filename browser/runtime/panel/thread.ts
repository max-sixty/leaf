/* A thread in the floating panel (panel.js): its view's head line, where its reader lands
   as its card draws, and the ways into it and out of it.

   - The panel registers, while its box stands, as the page's primary thread presentation
     (`registerChromeThreadPresentation`), whose reader finds the open thread's card, which
     the view draws (records/thread/card.js), and draws no parts.
   - A thread arrives as any view does (`arrive`), and its card's first draw lands the
     reader where its visit asks (`visit`).
   - Its head line's news and Resolve hold the view's height through what they change.
   A revision leaves the view standing, since the root keeps it, and the opening with
   it (records/thread/destination.js). */
import {
  fieldEditor,
  panelNodes,
  shownView,
  threadView,
  type PanelNodes,
} from "./panel-nodes.js";
import {
  closePanel,
  giveWayToThread,
  goBack,
  openPanel,
  viewArrival,
} from "./panel-nav.js";
import { threadQuestion } from "../records/thread/thread-keys.js";
import { threadSubject } from "../records/thread/messages.js";
import { headingTrail, resolutionProps } from "../records/thread/thread-card.js";
import { panelDrawnAtom } from "../records/thread/card.js";
import { landSent } from "../records/thread/landing.js";
import { dismissReply } from "../records/thread/replies.js";
import type { createReadTracking } from "../records/thread/read.js";
import {
  setQuery,
  hasFieldDraft,
  panelAtom,
  panelNow,
  panelSearch,
  panelThread,
  panelTop,
  threadArrived,
} from "./panel-state.js";
import { Atom } from "/vendor/effect-ui.js";
import { coarsePointer } from "../base/pointer.js";
import { sameFields } from "../base/snapshot.js";
import { currentLocationIn } from "../dom/focus.js";
import { leavePageModes } from "../dom/page-modes.js";
import { scrollToEnd } from "../dom/scrolling.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { annotationInventory } from "../features/annotation-inventory.js";
import { findThreadEntry } from "../features/margin-model.js";
import type { RegisterChromeThreadPresentation } from "../records/thread/presentation.js";
import type { createThreadActions } from "../records/thread/actions.js";
import { joinInline } from "../lib/inline.js";
import { closestAcross, renderedUnder, under } from "../lib/shadow-tree.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { declareSide } from "../records/current-target.js";
import { questionPlace, readWork, workAtom } from "../records/work/place.js";
import { QUESTION_CARD } from "../records/questions/view-elements.js";
import {
  drawn as whereDrawn,
  record,
  type OpenPrimary,
  type createThreadDestinations,
  type ShowElement,
} from "../records/thread/destination.js";
import { type AtomRead, createStateAtom, readAtom } from "../base/state-atom.js";
import { placedThread } from "../records/thread/placement.js";
import { PANEL, showHeld } from "../records/thread/held-news.js";
import { showReturnTurn } from "../records/thread/reply-landing.js";
import {
  declareThreadParts,
  drawnThreadId,
  type ThreadParts,
} from "../records/thread/selectors.js";
import { threadStateAtom } from "../records/thread/state.js";
import { threadsInPanel } from "../records/thread/threads-in-panel.js";
import { hasUnread } from "../state/thread/model.js";
import { holdThreadView, letGoHeight } from "./box-motion.js";
import { nextOpenThread } from "./thread-walk.js";
import { threadByKey, threadOf } from "./panel-routes.js";

/** Where a thread's view lands the reader once its card has drawn: at the turn the user
 *  comes back for, as each opening does first; after the user's own turn, past it, at its
 *  end; and after a press on its held news, at the first message the news showed, among
 *  those not `before` it. */
export type ThreadLanding =
  | { at: "turn" }
  | { at: "end" }
  | { at: "news"; before: ReadonlySet<string> };
const REPLY = ".lf-fp-reply-outlet";
const MESSAGE = ".lf-msg[data-lf-message]";

// A thread's reply and Resolve stand outside its view, in the field and on the view's
// head line, so the view declares them
// as its thread's own (records/thread/selectors.js,
// `threadPart`): while it is the thread open, the reply box in the field where the
// thread takes a reply, and Resolve; and the view itself as the thread whole. The
// head line is the thread's own, as a card's head is, and the field's outlet holds its
// reply, so both are drawings of the thread too, declaring the same parts: `r` on
// Resolve there resolves the thread as on a card's, `e` there finds the messages in the
// view above it, and Escape from the reply returns to the view, as a card's reply
// returns to the card. The view, the head line and the outlet each declare them as they
// stand (panel-view.js, `PresentView`; `bind`).
const openIn = (view: Element) => {
  const top = panelTop();
  const thread = threadOf(top, readAtom(threadStateAtom));
  return thread && drawnThreadId(view) === thread.id ? thread : null;
};
const viewParts: ThreadParts = Object.freeze({
  reply: (view) => (openIn(view) ? fieldEditor(REPLY) : null),
  resolution: (view) =>
    openIn(view)
      ? (panelNodes()?.head.querySelector(
          ".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)",
        ) ?? null)
      : null,
  move: (view) =>
    openIn(view) ? (panelNodes()?.head.querySelector(".lf-thread-move") ?? null) : null,
  whole: (view) => (openIn(view) ? threadView() : null),
  controls: (view) => (openIn(view) ? (panelNodes()?.head ?? null) : null),
});
/** `view`, the panel's view, its head line or the field's outlet for a reply, declares
 *  the open thread's parts as its own. */
export const declareView = (view: Element) => declareThreadParts(view, viewParts);

// The visit to the thread the view stands for: the opening it is a visit of, whether its
// arrival has run (`arrive`), and where its reader lands the user as its card next draws
// (`drawn`), null for nowhere. A fresh opening is a fresh visit.
type Visit = Readonly<{
  opening: string;
  arrived: boolean;
  landing: ThreadLanding | null;
}>;

export function createPanelThread({
  threadActions,
  registerChromeThreadPresentation,
  threadOpening,
  showElement,
  moveThread,
  firstUnread,
}: {
  threadActions: ReturnType<typeof createThreadActions>;
  registerChromeThreadPresentation: RegisterChromeThreadPresentation;
  // Where the open thread is drawn, and the opening the panel's own acts change
  // (records/thread/destination.js, `drawnAtom`).
  threadOpening: Pick<ReturnType<typeof createThreadDestinations>, "showsOnPage">;
  // Show in message, and Show on page, which moves the thread to the page
  // (features/thread-routes.js, `showElement`, `moveThread`).
  showElement: ShowElement;
  moveThread: (id: string, to: "panel" | "page") => void;
  firstUnread: ReturnType<typeof createReadTracking>["firstUnread"];
}) {
  // A thread inside the panel is drawn as Leaf's own conversation reader presents it: the
  // panel registers as the page's primary thread presentation
  // (records/thread/presentation.js, `registerChromeThreadPresentation`), yielding to one
  // the page's package registers, in whose reader its threads then open, and its view
  // draws the open thread's card, as a card on the page draws it (records/thread/card.js):
  // the words it is about, its tasks, and its messages, work under way
  // as the dim working message and an ended step nowhere, New in each unread reply's
  // head, with their reactions, rewrites and agent-authored widgets. The user chose
  // that over every message at full size, which stands each progress step as a reply
  // and marks nothing unread. The thread stands its
  // notice of the news it holds back and its Resolve on the view's head line, and its
  // reply box in the field below, where the panel gives them places,
  // so the view and a card share one of each (records/thread/card.js, `PanelThread`).
  // A thread anchored to a passage stays the
  // page's where the page draws it: its card opens beside the words it is about, and the
  // panel shows it only where nothing on the page does (`reveal`), or for a message of
  // it the view shows.
  let presentation: ReturnType<RegisterChromeThreadPresentation> | null = null;

  const visit = createStateAtom<Visit>({ opening: "", arrived: false, landing: null });
  const visiting = (): Visit => {
    const { opening } = panelNow();
    const at = visit.peek();
    return at.opening === opening
      ? at
      : { opening, arrived: false, landing: { at: "turn" } };
  };
  const visitWith = (change: Partial<Visit>) => visit.set({ ...visiting(), ...change });

  const viewContents = () => {
    const view = threadView();
    if (!view) return null;
    const outlet = view.querySelector<HTMLElement>(".lf-fp-messages");
    return outlet ? { view, outlet } : null;
  };

  // Resolving a thread moves the user on to the next open one, as `t` comes to them,
  // standing on its view so `r`, `t` and Escape go on from there; or, with none left,
  // back as its ‹ goes. The next thread is a fresh opening, as
  // tall as what it holds (panel.ts's header records why its Resolve doesn't stay under
  // the pointer). Taking the resolve back, or the log refusing it, opens the thread
  // again (folding.js, `changeResolution`).
  function resolveLanding(key: string) {
    const route = panelTop();
    const next = nextOpenThread(key);
    const mayLand = retainUserIntent();
    return () => {
      if (!mayLand() || panelTop() !== route) return false;
      // The next thread opens where every route to a thread opens it
      // (records/thread/destination.js): here, in place of the resolved one, or beside its
      // passage, where this view goes.
      if (next)
        return threadActions
          .open(next, { part: "thread", intent: mayLand })
          .then(Boolean);
      goBack();
      return true;
    };
  }

  // The open thread's card has drawn a reading (records/thread/card.js, `PanelThread`):
  // the view lands the reader where the navigation intent standing for this thread
  // asks. The thread reads its own news, its own answer and whether this opening offers
  // Next unread.
  function drawn(key: string) {
    const contents = viewContents();
    const thread = panelThread();
    if (!contents || !thread || thread.key !== key) return;
    const { view, outlet } = contents;
    const { landing } = visiting();
    visitWith({ landing: null });
    if (landing?.at === "end") scrollToEnd(view);
    else if (landing?.at === "news") {
      const shown = messagesIn(outlet).find(
        ({ dataset }) => !landing.before.has(dataset.lfMessage ?? ""),
      );
      if (shown) scrollIntoView(shown, { block: "nearest", within: view });
    } else if (landing) {
      // Opening a thread shows it at its first unread reply, as its card does, else at its
      // end, where the latest turn is. The user chose that over opening at the end with
      // Next unread, which leaves a long unread reply's head, with its New, above the view.
      const transcript = outlet.querySelector(".lf-thread-transcript");
      if (!transcript) throw new Error("Thread draw completed without its transcript");
      showReturnTurn(transcript, thread);
    }
  }
  const messagesIn = (node: Element) => [
    ...node.querySelectorAll<HTMLElement>(MESSAGE),
  ];

  // The thread's held news is a fact about the thread, so it reads whole on the view's
  // head line, after the thread's name and before its presses, and pressing it shows
  // what was held. The name gives it the room it takes, so news arriving moves no press
  // and nothing in the messages (floating-panel.css, `.lf-fp-facts`). The user chose a
  // notice among the thread's presses over the notice at the end of the
  // first message's head, cut to 5rem there ("2 new rep…"), and over the news joining
  // New reply at the view's foot. Its Resolve ends the thread's presses, before Close.
  // While the thread holds news, its Resolve and the field's words say the thread as
  // its view draws it, held news included, as a card's do, so the three change together
  // when the user shows the news (`head`). Rejected: Resolve and
  // the field saying the thread as it stands, which shows Reopen and "Reply to reopen"
  // beside a notice still holding the agent's Resolve.
  // The press holds the view's height and reads the messages drawn before the news shows,
  // since the card draws what it held in the press's own task: the view lands at the
  // first message the news showed (`visit`), and the presses beside the notice
  // stay under the pointer (box-motion.ts, header).
  function showNews(id: string) {
    const view = threadView();
    if (view) {
      holdThreadView();
      const before = messagesIn(view).map(({ dataset }) => dataset.lfMessage ?? "");
      visitWith({ landing: { at: "news", before: new Set(before) } });
    }
    showHeld(id);
  }

  // The head line's Resolve and Reopen resolve or reopen the thread as a press of a card's
  // resolution does (records/thread/card.ts, `ResolutionPress`), which reads of the view
  // the card it resolves or reopens, after holding the view's height: resolving moves on to the
  // next thread (`resolveLanding`), and the way back reopens the thread here
  // (records/thread/folding.js); reopening lands where the card lands it, in the reply
  // in the field. A press of Resolve or Reopen and `r` run this one command, which holds
  // the view (box-motion.ts, header).
  function resolving(key: string, reopen: boolean) {
    holdThreadView();
    return {
      node:
        viewContents()?.outlet.querySelector<HTMLElement>(":scope > .lf-page-thread") ??
        null,
      landing: reopen ? null : resolveLanding(key),
    };
  }

  // Opening a thread in the view shows what the card the view draws holds back, as
  // opening a thread does (records/thread/held-news.ts, `showHeld`), while the panel is
  // the page's primary reader; a seat drawing the same thread keeps what it holds back.
  // The view's arrival does this once it stands (panel-nav.js, `viewArrival`).
  function showOpened() {
    const id = presentation?.primary ? drawnThreadId(threadView()) : null;
    if (id) showHeld(id, [PANEL]);
  }

  // Where the page's package draws its conversations, a thread opens in its reader, in
  // its reply as a row's opening does (records/thread/focus.js), or on the thread a
  // send starts (`part`), and the view it was chosen from goes, uncovering the page.
  function openInPackage(
    key: string,
    {
      focus = true,
      part = "reply",
      travel = true,
    }: {
      focus?: boolean;
      part?: "reply" | "thread";
      travel?: boolean;
    } = {},
  ) {
    leavePageModes();
    if (panelTop()) closePanel();
    return threadActions.open(threadByKey(key, readAtom(threadStateAtom))?.key ?? key, {
      part,
      focus,
      travel,
    });
  }

  // A row of a list here that names a thread, in Threads, Questions' Reply and Discuss or
  // the menu's search, opens it by the route every opening of a thread takes, so it
  // follows the user's choice of where threads open (records/thread/destination.js): in this
  // panel, over the list, which its way back returns to (`reveal`), or beside its
  // passage, where the list goes once the thread stands there, since the user has gone
  // on to the page. It lands in the reply, by a key as by a press, since what the user
  // types after picking a row is an answer (records/thread/focus.js, `openingPart`); a finger
  // lands on the thread, since the keyboard a reply takes would rise over what the user
  // opened to read, unless it pressed Reply (`reply`), which asks to write.
  function openRow(key: string, reply: boolean) {
    leavePageModes();
    const intent = retainUserIntent();
    const part = coarsePointer.matches && !reply ? "thread" : "reply";
    void threadActions.open(key, { part, intent }).then((landed) => {
      const at = panelNodes()?.host;
      if (!landed || !intent() || (at && renderedUnder(landed, at))) return;
      if (panelTop()) closePanel();
    });
  }

  // A live sample's host showing its child's threads in the panel (host/sample.js, the
  // `thread` command): the thread it names, else Threads. A host's view never takes the
  // child's focus, nor the field from the child's user: a view that would stand another
  // editor in the field (a thread's reply for the page's comment, or back) is declined
  // while the caret stands in the field or its editor holds words, since the caret never
  // passes between editors and the words would leave the screen under no key or press
  // of the user's. It answers once what it shows has arrived (panel-nav.js,
  // `viewArrival`): the thread's view, or Threads.
  const isPackageReader = () => Boolean(presentation && !presentation.primary);
  function showForSample({ thread }: { thread?: string | null }) {
    const wanted = thread ? threadByKey(thread, readAtom(threadStateAtom)) : null;
    if (thread && !wanted) return Promise.resolve(false);
    const shown = panelThread()?.key;
    const field = panelNodes()?.field;
    if (
      (wanted?.key ?? null) !== (shown ?? null) &&
      ((field && currentLocationIn(readAtom, field)) ||
        (!panelSearch() && hasFieldDraft()))
    )
      return Promise.resolve(false);
    if (wanted) return showThread(wanted.key, { focus: false });
    let opened: PromiseLike<boolean> = Promise.resolve(false);
    Atom.batch(() => {
      setQuery("");
      opened = openPanel({ view: "threads" }, { reopen: true, focus: false });
    });
    return opened;
  }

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
    const key = panelTop()?.thread;
    if (!key) return Promise.resolve(false);
    // The view standing as the thread arrives: its own, where a move Leaf made drew it
    // here before the route, or the one the thread arrives in place of, whose reply's
    // editing session then ends, as the way back ends it (`createPanelStore`, `letGo`).
    const standing = drawnThreadId(shownView());
    const drawn = whereDrawn(readAtom);
    const again = standing !== null && standing === drawn?.id;
    const before = panelNow().under?.thread;
    if (standing && !again && before && before !== key) dismissReply(before);
    threadArrived(key, { open: Boolean(shownView()), again });
    const { arrived } = visiting();
    visitWith({ arrived: true });
    if (!arrived && !drawn?.placed) leavePageModes();
    if (arrived || again)
      return viewArrival().then((stood) => {
        if (stood) showOpened();
        return stood;
      });
    return giveWayToThread(showOpened);
  }
  // A thread the panel's own act opens here, as a page comment's send starts one or a
  // live sample's host shows one: the opening records it in the primary, the view draws
  // it (`createPanelStore`), and the user lands on it once it has arrived
  // (`landSent`). It resolves with whether the thread's view stood. Where the page's
  // package draws its conversations, its reader shows the thread itself, and says when
  // it has.
  function showThread(key: string, { focus = true } = {}): Promise<boolean> {
    if (isPackageReader())
      return Promise.resolve(
        openInPackage(key, { part: "thread", focus, travel: false }),
      ).then(() => true);
    record(key, "primary");
    const route = panelTop();
    if (
      !route?.thread ||
      route.thread !== threadByKey(key, readAtom(threadStateAtom))?.key
    )
      return Promise.resolve(false);
    const arrived = arrive();
    if (!focus) return arrived;
    const intent = retainUserIntent();
    return arrived.then((stood) => {
      const view = shownView();
      if (view && panelTop() === route && intent()) landSent(view);
      return stood;
    });
  }

  // The threads this panel takes by its own choice: one about the whole page, and every
  // thread once the user has chosen the panel for threads.
  const takes = (get: AtomRead, key: string) =>
    !threadByKey(key, get(threadStateAtom))?.anchor || threadsInPanel(get);

  // The view's work while the panel's box stands (panel.js, `bind`), which goes
  // with the box: its head line declared its thread's own, where the panel's asks
  // stand, and the panel registered as the page's primary thread presentation, whose
  // reader names the panel's host as its owner.
  function bind({ host, head, stage }: PanelNodes) {
    declareView(head);
    // A thread's view, its head and its reply stand at what the thread is about, and a
    // work-list card at the question it shows (records/current-target.js, `declareSide`),
    // as the side panel's thread cards and work-list rows did. So an ask a thread or card
    // in the panel is about wears its ring and takes its digits there, whether the thread
    // is open or resolved. In a thread's view the thread's own keys stay its own, so only
    // `q`, where the thread is not a stop of its own, steps from the ask; from a
    // work-list card `q`, `t`, `c` and `e` all start at its question. An ask in a reply
    // stands for itself. The panel shows them beside the page, so the user in it has not
    // arrived at the ask (`beside`).
    const unside = declareSide(
      (get, node) => {
        const part = [threadView(), head, host.querySelector(REPLY)].find(
          (at) => at && under(node, at),
        );
        const thread = part && openIn(part);
        if (thread) return placedThread(get, thread.id)?.place ?? null;
        const card = under(node, stage) ? closestAcross(node, QUESTION_CARD) : null;
        const id = card?.getAttribute("data-lf-question-id");
        const record = id ? readWork(get).byId.get(id) : null;
        return record ? questionPlace(record, get(workAtom), card).node : null;
      },
      { beside: true },
    );
    const registered = registerChromeThreadPresentation(host, {
      // A thread about the whole page opens here, and so does one about a passage once
      // the user has chosen the panel for threads (records/thread/threads-in-panel.js;
      // the rule is records/thread/destination.js's), even where a widget's seat draws
      // it on the page too: the threads this panel takes by its own choice (`takes`).
      // Under the cards choice one about a passage opens beside it, where the page
      // draws it, widgets in its messages included, and here only where nothing on the
      // page shows it, as on a page drawing no margin or a phone-width window, as Leaf's
      // placement. The view shows the thread the
      // reading of where the open thread is drawn puts here (panel-state.js,
      // `createPanelStore`); asked to open it, the thread arrives in the view
      // (`arrive`), and the user lands in it where the route takes
      // them once it is drawn (`request.part`): the reply, a message, or the thread
      // itself, the view, where the `t` walk goes on from.
      takes,
      reveal: (() => arrive().then(() => {})) satisfies OpenPrimary,
    });
    presentation = registered;
    return () => {
      unside();
      if (presentation === registered) presentation = null;
      registered.unregister();
    };
  }

  // The open thread's sibling row and index when two or more threads share its margin
  // entry; the head line reads `index/count` from it and stepping takes its neighbour.
  // Isolated by shallow equality so unrelated inventory updates don't redraw the panel.
  const siblingRowAtom = Atom.make((get) => {
    const thread = panelThread(get);
    if (!thread?.anchor) return null;
    const found = findThreadEntry(get(annotationInventory.atom).entries, thread.key);
    return found && found.choice.items.length >= 2
      ? { key: thread.key, items: found.choice.items, index: found.index }
      : null;
  }).pipe(Atom.withEquality(sameFields));

  // What the view's head line says of the open thread (panel-view.js, `headView`): the
  // headings over what it is about, since the view quotes the words under it, or with
  // none over it, what a margin card's head says (`threadSubject`); the thread's
  // controls as the view's card draws it, held news included (card.ts), its place among
  // sibling threads on the same margin entry, and Show on page where the page draws it.
  function head(get: AtomRead) {
    const thread = panelThread(get);
    if (!thread) return null;
    const shown = get(panelDrawnAtom(thread.key));
    const inMessage = Boolean(placedThread(get, thread.id)?.messageTarget);
    const trail = headingTrail(get, thread);
    const siblings = get(siblingRowAtom);
    return {
      key: thread.key,
      id: thread.id,
      question: threadQuestion(get, thread),
      over: joinInline(trail.slice(0, -1), " › "),
      heading: trail.at(-1) || threadSubject(get, thread),
      controls: shown && {
        resolved: shown.resolved,
        news: shown.news,
        resolution: resolutionProps(shown),
        unread: get(panelAtom).unreadSeat ? hasUnread(shown.source) : null,
      },
      place: siblings ? { index: siblings.index, count: siblings.items.length } : null,
      onPage:
        thread.anchor && (inMessage || threadOpening.showsOnPage(get, thread.key))
          ? {
              inMessage,
            }
          : null,
    };
  }

  // The user's turn lets go of the height a press held (box-motion.js, `pressAt`),
  // before the draw of the sent turn that the view's landing scrolls to.
  function replySent() {
    visitWith({ landing: { at: "end" } });
    letGoHeight();
  }
  // Previous and Next on the head line step between sibling threads sharing this
  // thread's margin entry without adding a Back step. Keep `placed` threads eligible to
  // return to a card on widening, and keep non-placed panel threads in the panel.
  function stepThread(delta: -1 | 1, get: AtomRead) {
    const siblings = get(siblingRowAtom);
    const item = siblings?.items[siblings.index + delta];
    if (!item) return;
    const placed = whereDrawn(get)?.placed;
    dismissReply(siblings.key);
    void threadActions.open(item.thread.id, {
      travel: false,
      ...(placed ? {} : { reader: "primary" }),
    });
  }
  // The head line's Show on page, or Show in message where the thread stands for a
  // widget in one.
  function showOpenOnPage() {
    const thread = panelThread();
    if (!thread) return;
    const target = placedThread(readAtom, thread.id)?.messageTarget;
    if (target) void showElement(target, retainUserIntent());
    else moveThread(thread.key, "page");
  }
  return {
    head,
    openRow,
    nextUnread: firstUnread,
    showNews,
    replySent,
    stepThread,
    showOpenOnPage,
    // The open thread's card's place in the view (records/thread/card.js, `PanelThread`).
    card: { drawn, resolving },
    hasPrimaryReader: () => presentation?.primary !== false,
    showThread,
    showForSample,
    bind,
  };
}
