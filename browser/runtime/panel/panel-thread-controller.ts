/* Chrome thread presentation, outlet nomination, thread handoff, and revision
   continuity for the floating panel (`floating-panel.ts`):

   - Registers as the page's primary thread presentation
     (`registerChromeThreadPresentation`), nominating open thread views and On Me
     asked-message outlets (`nominate`, `nominateAsked`, `nominateThread`).
   - Owns view part declarations (`viewParts`), view mounting (`mountView`),
     `declareSide` registration, and post-draw scroll landing (`threadDrawn`).
   - Owns thread handoff and continuity across surfaces and revisions (`openInPackage`,
     `openRow`, `resolveLanding`, `openThread`, `showOnPage`, `captureCurrentLocation`,
     `restoreCurrentLocation`, `showForSample`). */
import { draftOf } from "../annotations/composing/input.js";
import type { ThreadReading } from "../base/held-place.js";
import { coarsePointer } from "../base/pointer.js";
import { currentLocationIn, focused } from "../dom/focus.js";
import { leavePageModes } from "../dom/page-modes.js";
import { keepFoot, scrollToEnd } from "../dom/scrolling.js";
import { retainUserIntent, type UserIntent } from "../dom/user-intent.js";
import { reveal } from "../dom/widget-elements.js";
import type { RegisterChromeThreadPresentation } from "../records/thread/presentation.js";
import type { createThreadActions } from "../records/thread/actions.js";
import { closestAcross, renderedUnder, under } from "../lib/shadow-tree.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { registerReadingRegion } from "../readings/reading-regions.js";
import { focusByKey, focusKey } from "../records/carry.js";
import { declareSide } from "../records/current-target.js";
import {
  obligationPlace,
  readObligations,
  obligationsAtom,
} from "../records/obligations/place.js";
import { ON_CARD } from "../records/obligations/view-elements.js";
import type { OpenPrimary } from "../records/thread/destination.js";
import { openingPart } from "../records/thread/focus.js";
import { readAtom } from "../base/state-atom.js";
import { placedThread } from "../records/thread/placement.js";
import type {
  NominationParts,
  PrimaryCollection,
} from "../records/thread/primary-reader.js";
import { saveDisplacedReply } from "../records/thread/replies.js";
import {
  readingIn,
  showReading,
  showReturnTurn,
} from "../records/thread/reply-landing.js";
import {
  declareThreadParts,
  drawnThreadId,
  type ThreadParts,
} from "../records/thread/selectors.js";
import {
  threadCollectionAtom,
  type ThreadCollection,
  threadStateAtom,
} from "../records/thread/state.js";
import { drawThreadHead, type DrawnThreadHead } from "../records/thread/thread-head.js";
import type { ThreadReplyOptions } from "../records/thread/thread-card.js";
import {
  chooseThreadsInPanel,
  threadsInPanel,
} from "../records/thread/threads-in-panel.js";
import { lastChange, newestFirst } from "../state/thread/model.js";
import { heightOf } from "./box-motion-controller.js";
import {
  type Opening,
  type PanelRoute,
  type RouteFor,
  threadByKey,
  threadOf,
  type ViewLookup,
} from "./panel-routes.js";

type ThreadActions = ReturnType<typeof createThreadActions>;

type ThreadLanding = {
  key: string;
  end: boolean;
  shown?: Set<string>;
  reading?: ThreadReading;
};

export interface PanelThreadControllerOptions {
  host: HTMLElement;
  head: HTMLElement;
  stage: HTMLElement;
  field: HTMLElement;
  replyOutlet: HTMLElement;
  threadActions: ThreadActions;
  registerChromeThreadPresentation: RegisterChromeThreadPresentation;
  replyInput: () => Element | null;
  replyOptionsFor: (key: string) => ThreadReplyOptions;
  fieldInput: () => Element | null;
  holdThread: (height: number | null, options?: { immediate?: boolean }) => boolean;
  holdRoom: () => boolean;
  refit: () => void;
  observeThreadView: (view: Element, outlet: Element | null) => () => void;
  getTrail: () => readonly PanelRoute[];
  getOpening: () => Opening;
  setThreadHead: (openingId: number, head: DrawnThreadHead | null) => void;
  // Live store-backed nomination stamp (`panelNominationStamp`), updated synchronously
  // on `store.dispatch` before `transition()` replaces `opening`.
  getNomination: () => string | null;
  viewOf: ViewLookup;
  open: (
    route: PanelRoute,
    options?: {
      replace?: boolean;
      reopen?: boolean;
      focus?: boolean;
      part?: "reply" | "thread";
      travel?: boolean;
      keepMode?: boolean;
    },
  ) => unknown;
  back: () => void;
  close: (options?: { handedOn?: boolean }) => void;
  clearQuery: () => void;
  paint: () => Promise<void>;
  whenCommitted: () => Promise<void>;
}

export function createPanelThreadController({
  host,
  head,
  stage,
  field,
  replyOutlet,
  threadActions,
  registerChromeThreadPresentation,
  replyInput,
  replyOptionsFor,
  fieldInput,
  holdThread,
  holdRoom,
  refit,
  observeThreadView,
  getTrail,
  getOpening,
  setThreadHead,
  getNomination,
  viewOf,
  open,
  back,
  close,
  clearQuery,
  paint,
  whenCommitted,
}: PanelThreadControllerOptions) {
  // A thread inside the panel is drawn by Leaf's own conversation reader: the panel
  // registers as the page's primary thread presentation (records/thread/presentation.js,
  // `registerChromeThreadPresentation`), yielding to one the page's package registers, in
  // whose reader its threads then open, and gives the open thread an outlet here. Leaf
  // draws the thread there as a card on the page draws it (records/thread/thread-card.js,
  // `ThreadView`): the words it is about, its to-dos, and its messages, work under way
  // as the dim working message and an ended step nowhere, New in each unread reply's
  // head, with their reactions, rewrites and agent-authored widgets. The user chose
  // that over every message at full size, which stands each progress step as a reply
  // and marks nothing unread. The thread stands its
  // notice of the news it holds back and its Resolve on the view's head line, and its
  // reply box in the field below, where the panel gives them places (`nominateThread`),
  // so the view and a card share one of each. A thread anchored to a passage stays the
  // page's where the page draws it: its card opens beside the words it is about, and the
  // panel shows it only where nothing on the page does (`reveal`), or for a message of
  // it the view shows.
  let presentation: ReturnType<RegisterChromeThreadPresentation> | null = null;

  // The thread the reader lands in once its reading is drawn: on opening,
  // at the turn the user comes back for (`showReturnTurn`); after the user's turn,
  // past it, at its end (`end`); after a press on its held news, at the first message
  // the news showed, where it showed one (`shown`, the messages drawn before it); and
  // reopened where the user had read it to (`reading`, records/thread/reply-landing.js,
  // `restoreCurrentLocation`).
  let landing: ThreadLanding | null = null;

  const openView = (): HTMLElement | null =>
    stage.querySelector<HTMLElement>(".lf-fp-view[data-lf-thread-view]");

  const viewContents = () => {
    const view = openView();
    if (!view) return null;
    const outlet = view.querySelector<HTMLElement>(".lf-fp-outlet");
    return outlet ? { view, outlet } : null;
  };

  // Opening a thread shows it at its first unread reply, as its card does, else at its
  // end, where the latest turn is. The user chose that over opening at
  // the end with Next unread, which leaves a long unread reply's head, with its New,
  // above the view.
  function arriveAt(key: string) {
    landing = {
      key: threadByKey(key, readAtom(threadStateAtom))?.key ?? key,
      end: false,
    };
  }

  function setReplyLanding(key: string) {
    landing = { key, end: true };
  }

  function setNewsLanding(key: string, view: HTMLElement) {
    landing = {
      key: threadByKey(key, readAtom(threadStateAtom))?.key ?? key,
      end: false,
      shown: new Set(
        [...view.querySelectorAll<HTMLElement>(".lf-msg[data-lf-message]")].map(
          (message) => message.dataset.lfMessage ?? "",
        ),
      ),
    };
  }

  // Resolving a thread opened from Threads moves the user on: to the open thread after it
  // in the list's order, or before it at the end, standing on its view so `r`, `t` and
  // Escape go on from there; or, with none left, back to the list. A thread opened from
  // elsewhere goes back to where it came from. Taking the resolve back, or the log
  // refusing it, opens the thread again (folding.js, `settleThread`).
  const openThreads = () =>
    newestFirst(
      readAtom(threadCollectionAtom).threads.filter((candidate) => !candidate.resolved),
      lastChange,
    );

  // The next thread is a fresh opening, as tall as what it holds (floating-panel.ts's
  // header records why its Resolve doesn't stay under the pointer). The thread resolved
  // is found among the open ones by its key: the record the thread draws from need not
  // be the list's.
  function resolveLanding(key: string) {
    const trail = getTrail();
    const route = trail.at(-1);
    const fromThreads = trail.at(-2)?.view === "threads";
    const at = openThreads().findIndex((candidate) => candidate.key === key);
    const mayLand = retainUserIntent();
    return () => {
      if (!mayLand() || getTrail().at(-1) !== route) return false;
      const kept = openThreads();
      const next = fromThreads ? (kept[at] ?? kept[at - 1]) : null;
      // The next thread opens where every route to a thread opens it
      // (records/thread/destination.js): here, in place of the resolved one, or beside its
      // passage, where this view goes.
      if (next)
        return threadActions
          .open(next.key, { part: "thread", intent: mayLand })
          .then(Boolean);
      back();
      return true;
    };
  }

  // Drawing a thread completes only the navigation intent it began with, in the opening
  // and outlet it drew. The thread reads its own news and its own answer.
  function threadDrawn(
    thread: ThreadCollection["threads"][number],
    view: HTMLElement,
    outlet: HTMLElement,
  ): () => void {
    const intent = landing;
    const drawing = getOpening();
    return () => {
      if (getOpening() !== drawing || outlet !== viewContents()?.outlet) return;
      if (intent && landing === intent && thread.key === intent.key) {
        landing = null;
        if (intent.end) scrollToEnd(view);
        else if (intent.reading) showReading(view, intent.reading);
        else if (intent.shown) {
          const before = intent.shown;
          const shown = [
            ...outlet.querySelectorAll<HTMLElement>(".lf-msg[data-lf-message]"),
          ].find((message) => !before.has(message.dataset.lfMessage ?? ""));
          if (shown) scrollIntoView(shown, { block: "nearest", within: view });
        } else {
          const transcript = outlet.querySelector(".lf-thread-transcript");
          if (!transcript)
            throw new Error("Thread draw completed without its transcript");
          showReturnTurn(transcript, thread);
        }
      }
    };
  }

  // On draws each message its cards ask in, in the card's outlet, aside from the
  // conversation: a thread the page shows keeps the message's widgets (messages.js,
  // `HOLDS`).
  function nominateAsked(collection: PrimaryCollection, parts: NominationParts) {
    const expected = getNomination();
    const view = stage.querySelector<HTMLElement>(".lf-fp-view");
    if (!expected || !view || view.dataset.lfNomination !== expected) return;
    const outlets = view.querySelectorAll<HTMLElement>(".lf-fp-asked");
    for (const outlet of outlets) {
      const { lfThread: key, lfMessage: message } = outlet.dataset;
      const thread = collection.threads.find((candidate) => candidate.key === key);
      const asked = thread?.msgs.find((candidate) => candidate.key === message);
      if (thread && asked) parts.message(thread.key, asked.key, outlet);
    }
  }

  // The thread's held news is a fact about the thread, so it reads whole on the view's
  // head line, after the thread's name and before its presses, and pressing it shows
  // what was held. The name gives it the room it takes, so news arriving moves no press
  // and nothing in the messages (floating-panel.css, `.lf-fp-facts`). The user chose a
  // notice among the thread's presses over the notice at the end of the
  // first message's head, cut to 5rem there ("2 new rep…"), and over the news joining
  // New reply at the view's foot. Its Resolve ends the thread's presses, before Close.
  // While the thread holds news, its Resolve and the field's words say the thread as
  // its view draws it, held news included, as a card's do, so the three change together
  // when the user shows the news. Rejected: Resolve and the field saying the thread
  // as it stands, which shows Reopen and "Reply to reopen" beside a notice still
  // holding the agent's Resolve.
  function nominateThread(
    route: RouteFor<"thread">,
    collection: PrimaryCollection,
    parts: NominationParts,
  ) {
    const expected = getNomination();
    const contents = viewContents();
    const thread = collection.threads.find(
      (candidate) => candidate.key === route.thread || candidate.id === route.thread,
    );
    if (
      !expected ||
      !contents ||
      !thread ||
      contents.view.dataset.lfNomination !== expected
    )
      return;
    const { view, outlet } = contents;
    const openingId = getOpening().id;
    parts.thread(thread.key, outlet, {
      [drawThreadHead]: (next) => {
        setThreadHead(openingId, next);
      },
      reply: { outlet: replyOutlet, options: replyOptionsFor(thread.key) },
      // The view stands over the row, away from the words the thread is about, so it
      // quotes them over its messages.
      quote: true,
      scroller: () => view,
      // Resolving moves on to the next thread, and the way back reopens the thread
      // here (records/thread/folding.js); reopening lands in the reply in the field, as the
      // thread's own landing does.
      landing: (resolved) => {
        // Enter on Resolve runs the thread's command before any click, so the press
        // holds the view here as a pointer's does on the head line (`head`).
        holdThread(heightOf(openView()), { immediate: true });
        return resolved ? null : resolveLanding(thread.key);
      },
      drawn: threadDrawn(thread, view, outlet),
    });
  }

  function nominate(collection: PrimaryCollection, parts: NominationParts) {
    const top = getTrail().at(-1);
    if (top) viewOf(top).nominate?.(top, collection, parts);
  }

  // A deliberate view change shows the reader the whole current thread once the view
  // that holds its outlet has committed.
  function present({ release = false } = {}) {
    if (!presentation) return Promise.resolve();
    return whenCommitted()
      .then(() => presentation?.update({ release }))
      .then(() => {
        holdRoom();
      })
      .catch(() => {});
  }

  // Synchronously supersede an in-flight presentation pass when the panel leaves a
  // nominating route, interrupting stale preparation before the next view commits.
  function supersede() {
    if (!presentation) return;
    void presentation.update().catch(() => {});
  }

  // A thread's reply and Resolve stand outside its view, in the field and on the view's
  // head line, so the view declares them
  // as its thread's own (records/thread/selectors.js,
  // `threadPart`): while it is the thread open, the reply box in the field where the
  // thread takes a reply, and Resolve; and the view itself as the thread whole. The
  // head line is the thread's own, as a card's head is, and the field's outlet holds its
  // reply, so both are drawings of the thread too, declaring the same parts: `r` on
  // Resolve there settles the thread as on a card's, `e` there finds the messages in the
  // view above it, and Escape from the reply returns to the view, as a card's reply
  // returns to the card.
  const openIn = (view: Element) => {
    const top = getTrail().at(-1);
    const thread = threadOf(top, readAtom(threadStateAtom));
    return thread && drawnThreadId(view) === thread.id ? thread : null;
  };
  const viewParts: ThreadParts = Object.freeze({
    reply: (view) => (openIn(view) ? replyInput() : null),
    settlement: (view) =>
      openIn(view)
        ? head.querySelector(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)")
        : null,
    move: (view) => (openIn(view) ? head.querySelector(".lf-thread-move") : null),
    whole: (view) => (openIn(view) ? openView() : null),
    controls: (view) => (openIn(view) ? head : null),
  });
  const declareView = (view: Element | undefined) =>
    view && declareThreadParts(view, viewParts);

  // Each view scrolls what it holds, so each is a reading region while it stands, and a
  // landing in it, as a rewrite opening on a message above its top, scrolls the view
  // rather than the page its fixed box stands still over (readings/reading-regions.js).
  //
  // A thread's view stands on its foot, beside the field, and keeps what stands there
  // as the room the box gives it changes, read back or not (dom/scrolling.js, `keepFoot`).
  // Where the box reaches the window's top, a line the field gains takes its room from
  // the view rather than carrying the view up, so the view gives way at its top and its
  // words move up with the field, as they do while the box has room. The user asked for
  // this over the view keeping its scroll and giving way at its foot, which lets a long
  // reply cover the agent's last line.
  let regionCount = 0;
  function mountView(view: HTMLElement) {
    getOpening().drawn = true;
    declareView(view);
    const stopRegion = registerReadingRegion({
      id: `floating-panel-view-${++regionCount}`,
      host: view,
      body: view,
    });
    const isThread = view.dataset.lfRoute === "thread";
    const stopFoot = isThread ? keepFoot(view) : null;
    const outlet = isThread ? view.querySelector(".lf-fp-outlet") : null;
    const stopFit = isThread ? observeThreadView(view, outlet) : null;
    return () => {
      stopRegion();
      stopFoot?.();
      stopFit?.();
    };
  }
  declareView(head);
  declareView(replyOutlet);

  // A thread's view, its head and its reply stand at what the thread is about, and an On
  // card at the obligation it shows (records/current-target.js, `declareSide`), as the side
  // panel's thread cards and On rows did. So an ask a thread or card in the panel is
  // about wears its ring and takes its digits there, whether the thread is open or
  // resolved. In a thread's view the thread's own keys stay its own, so only `m`, where
  // the thread is not a stop of its own, steps from the ask; from an On card `m`, `t`,
  // `c` and `e` all start at its obligation. An ask in a reply stands for itself. The
  // panel shows them beside the page, so the user in it has not arrived at the ask
  // (`beside`).
  declareSide(
    (get, node) => {
      const part = [openView(), head, replyOutlet].find((at) => at && under(node, at));
      const thread = part && openIn(part);
      if (thread) return placedThread(get, thread.id)?.place ?? null;
      const id = under(node, stage)
        ? closestAcross(node, ON_CARD)?.getAttribute("data-lf-obligation-id")
        : null;
      const record = id ? readObligations(get).byId.get(id) : null;
      return record ? obligationPlace(record, get(obligationsAtom)).node : null;
    },
    { beside: true },
  );

  // Where the page's package draws its conversations, a thread opens in its reader, in
  // its reply as a row's opening does (`focusView`), or on the thread a send starts
  // (`part`), and the view it was chosen from goes, uncovering the page.
  function openInPackage(
    key: string,
    {
      focus = true,
      message = null,
      part = "reply",
      travel = true,
    }: {
      focus?: boolean;
      message?: string | null;
      part?: "reply" | "thread";
      travel?: boolean;
    } = {},
  ) {
    leavePageModes();
    if (getTrail().length) close();
    void threadActions.open(threadByKey(key, readAtom(threadStateAtom))?.key ?? key, {
      part,
      focus,
      message,
      travel,
    });
  }

  // A row of a list here that names a thread, in Threads, On Me's Reply and Discuss or
  // the menu's search, opens it by the route every opening of a thread takes, so it
  // follows the user's choice of where threads open (records/thread/destination.js): in this
  // panel, over the list, which its way back returns to (`reveal`), or beside its
  // passage, where the list goes once the thread stands there, since the user has gone
  // on to the page. It lands in the reply, by a key as by a press, since what the user
  // types after picking a row is an answer (records/thread/focus.js, `openingPart`); a finger
  // lands on the thread, since the keyboard a reply takes would rise over what the user
  // opened to read.
  function openRow(key: string) {
    leavePageModes();
    const intent = retainUserIntent();
    const part = coarsePointer.matches ? "thread" : "reply";
    void threadActions.open(key, { part, intent }).then((landed) => {
      if (!landed || !intent() || renderedUnder(landed, host)) return;
      if (getTrail().length) close();
    });
  }

  // A live sample's host showing its child's threads in the panel (host/sample.js, the
  // `thread` command): the thread it names, else Threads. A host's view never takes the
  // child's focus, nor the field from the child's user: a view that would stand another
  // editor in the field (a thread's reply for the page's comment, or back) is declined
  // while the caret stands in the field or its editor holds words, since the caret never
  // passes between editors and the words would leave the screen under no key or press
  // of the user's.
  function showForSample({ thread }: { thread?: string | null }) {
    const wanted = thread ? threadByKey(thread, readAtom(threadStateAtom)) : null;
    if (thread && !wanted) return Promise.resolve(false);
    const top = getTrail().at(-1);
    const shown = threadOf(top, readAtom(threadStateAtom))?.key;
    if (
      (wanted?.key ?? null) !== (shown ?? null) &&
      (currentLocationIn(readAtom, field) || draftOf(fieldInput()).trim())
    )
      return Promise.resolve(false);
    if (wanted) {
      open({ view: "thread", thread: wanted.key }, { reopen: true, focus: false });
    } else {
      clearQuery();
      refit();
      open({ view: "threads" }, { reopen: true, focus: false });
      // Threads open on no search already leave the panel's state as it was, so the
      // room `refit` let go of is drawn here.
      void paint();
    }
    return present({ release: true }).then(() => true);
  }

  // A margin card's Open in panel hands its thread here, where a long thread reads
  // wider than in the card's room beside the column (thread-preview.js). It chooses
  // this panel for the threads after it, offering this thread's Show on page back, and
  // opens the thread by the route every opening takes (records/thread/destination.js), which
  // the choice now puts here.
  function openThread(id: string) {
    const thread = threadByKey(id, readAtom(threadStateAtom));
    if (!thread) return;
    const { key } = thread;
    chooseThreadsInPanel(true, () => showOnPage(key));
    void threadActions.open(key, {
      part: openingPart({ moved: key }),
      travel: false,
      intent: retainUserIntent(),
    });
  }

  // A thread's Show on page. On a window wide enough for cards it chooses them for the
  // threads after this one too, which its preview says, offering this thread's Open in
  // panel back, and the route then opens this one in its card; on a narrower one it
  // leaves the choice as it stood.
  function showOnPage(key: string) {
    const thread = threadByKey(key, readAtom(threadStateAtom));
    if (!thread) return;
    chooseThreadsInPanel(false, () => openThread(key));
    // The words come into view in the press's own task, so a widget hiding them, as a
    // diff's file filter does, gives them up to this press rather than after the
    // route's awaits (dom/widget-elements.js, `reveal`).
    const intent = retainUserIntent();
    const place = placedThread(readAtom, thread.id)?.place;
    if (place) reveal(place, intent);
    // The route reads where the user is before anything moves, so Back returns to this
    // view, then draws the thread on the page and has this view put away, handing the
    // reply box the field drew to the page's drawing. Where the page draws no view of
    // the thread, as a phone-width window does, it lands on the thread's
    // place (records/thread/destination.js, `reader: "page"`) and the view goes once it has,
    // keeping its reply's words as a close does. A route that lands nowhere leaves the
    // view where the user was.
    saveDisplacedReply(replyOutlet);
    void threadActions
      .open(key, { part: openingPart({ moved: key }), intent, reader: "page" })
      .then((landed) => {
        if (!landed || !intent()) return;
        if (threadOf(getTrail().at(-1), readAtom(threadStateAtom))?.key === key)
          close();
      });
  }

  // A live revision carries the thread open here, and where its view was read to,
  // across it (features/version.js, `patchLocations`): the reader is still at
  // it, so the view comes back as they left it, with the user in it where they were,
  // and with the reply's own editing continuity handing back the field. A revision
  // installed in place keeps the view, which still shows the thread, so its restore
  // changes nothing. A view opened by the user's next visit does not come back
  // (state/restore-state.js); this is not that.
  function captureCurrentLocation() {
    const at = focused(readAtom);
    const top = getTrail().at(-1);
    const view = openView();
    if (!top?.thread || !view) return null;
    const inView = [view, head].some(
      (part) => at && at !== document.body && renderedUnder(at, part),
    );
    // Where the user is in the thread, on its view, a message or its head line, whose
    // Resolve and Show on page stand for the view, as history names it (records/carry.js,
    // `focusKey`); the field's reply is its editing continuity's.
    const focus = inView ? focusKey(at) : null;
    return {
      thread: threadByKey(top.thread, readAtom(threadStateAtom))?.key ?? top.thread,
      reading: readingIn(view),
      focus: focus?.on === "reply" ? null : focus,
    };
  }

  // The view opens again through the thread's route, which keeps one thread open
  // (records/thread/destination.js), so a card a walk opened since closes. The route has this
  // panel open the view in the task that asks (`reveal`), so the landing set after it
  // is the one the view's drawing lands at, and the user goes back to what they were on
  // in it once it is drawn.
  async function restoreCurrentLocation(
    currentLocation: ReturnType<typeof captureCurrentLocation>,
    intent: UserIntent = retainUserIntent(),
  ) {
    const thread =
      currentLocation && threadByKey(currentLocation.thread, readAtom(threadStateAtom));
    if (!thread || !intent()) return false;
    const { reading, focus } = currentLocation;
    const returnFocus = () => {
      const view = openView();
      if (focus && view)
        intent.handoff(() =>
          focusByKey(
            focus,
            () => view,
            (target) => intent() && !currentLocationIn(readAtom, target),
          ),
        );
    };
    if (getTrail().at(-1)?.thread === thread.key && openView()) {
      returnFocus();
      return true;
    }
    const opened = threadActions.open(thread.key, {
      reader: "primary",
      part: "thread",
      focus: false,
      travel: false,
      scroll: false,
      intent,
    });
    landing = { key: thread.key, end: false, ...(reading && { reading }) };
    const shown = Boolean(await opened);
    if (shown) returnFocus();
    return shown;
  }

  function mount() {
    presentation = registerChromeThreadPresentation(host, {
      render: nominate,
      // The view makes room for the agent's answer to the user's last turn itself
      // (the growth under **Opened**), so the reader hands it over at once.
      answersAtOnce: true,
      // The view's only message parts are On Me's cards, which stand aside from
      // the conversation (messages.js, `HOLDS`).
      messagesAside: true,
      // A reader the page's package registers later takes the thread open here, and
      // the user's place in it where they were in the panel, read before the panel's
      // reader, and the message they were on, goes. The thread moves where the user
      // stands, which is no step of theirs (records/history.js).
      yielded: () => {
        const top = getTrail().at(-1);
        if (!top?.thread) return null;
        const focus = currentLocationIn(readAtom, host);
        const message = focus
          ? (closestAcross(focused(readAtom), ".lf-msg")?.getAttribute(
              "data-lf-message",
            ) ?? null)
          : null;
        const key = top.thread;
        return () => openInPackage(key, { focus, message, travel: false });
      },
      // A thread about the whole page opens here, and so does one about a passage once
      // the user has chosen the panel for threads (records/thread/threads-in-panel.js; the rule
      // is records/thread/destination.js's), even where a widget's seat draws it on the page
      // too. Under the cards choice one about a passage opens beside it, where the page draws it, widgets in its messages included, and here
      // only where nothing on the page shows it, as on a page drawing no margin or a
      // phone-width window, the destination's last resort
      // (`request.last`), or for one of its messages
      // while the view already shows it, so a walk to an ask in it leaves the user
      // where they read. Declining (`request.page` false) leaves any open view standing
      // so a last-resort fallback transitions directly or stays put on the same thread.
      // Once the page commits to showing a thread, Leaf calls again with `request.page`
      // set; the panel then closes its thread view so only one thread stands open, and
      // where the page took the thread shown here, records its active reply caret and
      // transfer mark (records/thread/replies.js, `saveDisplacedReply`) so the page
      // mounts the reply fresh from `drafts.ts`.
      // Where the user lands in it is the route's (`request.part`), which Leaf's
      // destinations take them to once it is drawn: the reply, a message, or the thread
      // itself, the view, where the `t` walk goes on from.
      reveal: ((key, { part, last, page }) => {
        const thread = threadByKey(key, readAtom(threadStateAtom));
        if (!thread) return false;
        const top = getTrail().at(-1);
        const shown = threadOf(top, readAtom(threadStateAtom))?.key === thread.key;
        if (page) {
          if (top?.thread) {
            if (shown) saveDisplacedReply(replyOutlet);
            close({ handedOn: shown });
          }
          return false;
        }
        if (
          thread.anchor &&
          !threadsInPanel(readAtom) &&
          !(part === "message" && shown) &&
          !last
        )
          return false;
        open(
          { view: "thread", thread: thread.key },
          // A thread opened as a send's last resort keeps the page mode, unlike every
          // other reading surface, and closes before it (dom/keyboard/AGENTS.md, "Escape").
          { reopen: true, focus: false, keepMode: Boolean(last) },
        );
        return present({ release: true });
      }) satisfies OpenPrimary,
    });
    presentation.setVisible?.(surfaceVisible);
  }

  let surfaceVisible = true;
  function setVisible(visible: boolean) {
    surfaceVisible = visible;
    presentation?.setVisible?.(visible);
  }

  return {
    openView,
    viewParts,
    mountView,
    nominateAsked,
    nominateThread,
    present,
    setVisible,
    supersede,
    hasPrimaryReader: () => presentation?.primary !== false,
    isPackageReader: () => Boolean(presentation && !presentation.primary),
    arriveAt,
    setReplyLanding,
    setNewsLanding,
    openInPackage,
    openRow,
    showForSample,
    openThread,
    showOnPage,
    captureCurrentLocation,
    restoreCurrentLocation,
    mount,
  };
}
