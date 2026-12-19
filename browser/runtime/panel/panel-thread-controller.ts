/* Chrome thread presentation, thread handoff, and revision continuity for the floating
   panel (`floating-panel.ts`):

   - Registers, while the panel's box stands (`bind`), as the page's primary thread
     presentation (`registerChromeThreadPresentation`), whose reader finds the open
     thread's card, which the view draws (records/thread/card.js); the panel draws the
     messages On Me shows itself (on-list-view.ts), so its reader draws no parts.
   - Owns view part declarations (`viewParts`), view mounting (`mountView`),
     `declareSide` registration, what opening a thread in the view shows
     (`showOpened`), what the view does once the card has drawn (`drawn`), and the head
     line's and the field end's resolution (`resolving`).
   - Owns thread handoff and continuity across surfaces and revisions (`openInPackage`,
     `openRow`, `resolveLanding`, `openThread`, `showOnPage`, `captureCurrentLocation`,
     `restoreCurrentLocation`, `showForSample`). */
import { Atom } from "/vendor/effect-ui.js";
import { draftAt } from "../records/comment-field.js";
import { loadDraft } from "../records/drafts.js";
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
import { focusByKey, focusKey } from "../records/carry.js";
import { declareSide } from "../records/current-target.js";
import { questionPlace, readWork, workAtom } from "../records/questions/place.js";
import { ON_CARD } from "../records/questions/view-elements.js";
import type { OpenPrimary } from "../records/thread/destination.js";
import { openingPart } from "../records/thread/focus.js";
import { type AtomRead, readAtom } from "../base/state-atom.js";
import { placedThread } from "../records/thread/placement.js";
import { PANEL, showHeld } from "../records/thread/held-news.js";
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
import { threadCollectionAtom, threadStateAtom } from "../records/thread/state.js";
import {
  chooseThreadsInPanel,
  threadsInPanel,
} from "../records/thread/threads-in-panel.js";
import { lastChange, newestFirst } from "../state/thread/model.js";
import { heightOf } from "./box-motion-controller.js";
import {
  type Opening,
  type PanelRoute,
  threadByKey,
  threadOf,
} from "./panel-routes.js";

type ThreadActions = ReturnType<typeof createThreadActions>;

const NO_PARTS: readonly never[] = Object.freeze([]);

type ThreadLanding = {
  key: string;
  end: boolean;
  shown?: Set<string>;
  reading?: ThreadReading;
};

// The nodes of the panel's box the thread's view stands among, while the box stands.
export type PanelThreadNodes = Readonly<{
  host: HTMLElement;
  head: HTMLElement;
  stage: HTMLElement;
  field: HTMLElement;
}>;

export interface PanelThreadControllerOptions {
  // The panel's box while it stands (floating-panel.js, `bind`), else null.
  box: () => PanelThreadNodes | null;
  replyOutlet: () => Element | null;
  threadActions: ThreadActions;
  registerChromeThreadPresentation: RegisterChromeThreadPresentation;
  replyInput: () => Element | null;
  fieldInput: () => Element | null;
  holdThread: (height: number | null) => boolean;
  refit: () => void;
  observeThreadView: (view: Element, outlet: Element | null) => () => void;
  getTrail: () => readonly PanelRoute[];
  getOpening: () => Opening;
  // Opens a list, resolving with whether it stands once its arrival completes
  // (floating-panel.js, `arrival`).
  open: (
    route: PanelRoute,
    options?: { replace?: boolean; reopen?: boolean; focus?: boolean },
  ) => PromiseLike<boolean>;
  // Records the opening of a thread in the primary, as the user asked for it there
  // (records/thread/destination.js, `record`).
  record: (key: string) => void;
  // The thread the reading puts in the view arriving there, resolving with whether its
  // view stood (floating-panel.js, `arrive`).
  arrive: () => PromiseLike<boolean>;
  // A thread the panel's own act opens here, resolving as `arrive` does
  // (floating-panel.js, `showThread`).
  showThread: (key: string, options?: { focus?: boolean }) => PromiseLike<boolean>;
  back: () => void;
  close: (options?: { handedOn?: boolean }) => void;
  clearQuery: () => void;
}

export function createPanelThreadController({
  box,
  replyOutlet,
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
  record,
  arrive,
  showThread,
  back,
  close,
  clearQuery,
}: PanelThreadControllerOptions) {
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

  // The thread the reader lands in once its reading is drawn: on opening, at the turn
  // the user comes back for (`showReturnTurn`), once each opening of the view; after the
  // user's turn, past it, at its end (`end`); after a press on its held news, at the
  // first message the news showed, where it showed one (`shown`, the messages drawn
  // before it); and reopened where the user had read it to (`reading`,
  // records/thread/reply-landing.js, `restoreCurrentLocation`).
  let landing: ThreadLanding | null = null;

  const openView = (): HTMLElement | null =>
    box()?.stage.querySelector<HTMLElement>(".lf-fp-view[data-lf-thread-view]") ?? null;

  const viewContents = () => {
    const view = openView();
    if (!view) return null;
    const outlet = view.querySelector<HTMLElement>(".lf-fp-messages");
    return outlet ? { view, outlet } : null;
  };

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
  // refusing it, opens the thread again (folding.js, `changeResolution`).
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

  // The open thread's card has drawn a reading (records/thread/card.js, `PanelThread`):
  // the view lands the reader where the navigation intent standing for this thread
  // asks. The thread reads its own news, its own answer and whether this opening offers
  // Next unread.
  function drawn(key: string) {
    const contents = viewContents();
    const thread = threadOf(getTrail().at(-1), readAtom(threadStateAtom));
    if (!contents || !thread || thread.key !== key) return;
    const { view, outlet } = contents;
    // Opening a thread shows it at its first unread reply, as its card does, else at its
    // end, where the latest turn is. The user chose that over opening at the end with
    // Next unread, which leaves a long unread reply's head, with its New, above the view.
    const opening = getOpening();
    const asked = landing?.key === thread.key ? landing : null;
    const intent = asked ?? (opening.landed ? null : { key: thread.key, end: false });
    if (!intent) return;
    if (asked) landing = null;
    opening.landed = true;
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
      if (!transcript) throw new Error("Thread draw completed without its transcript");
      showReturnTurn(transcript, thread);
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
  // when the user shows the news (floating-panel.js, `headProps`). Rejected: Resolve and
  // the field saying the thread as it stands, which shows Reopen and "Reply to reopen"
  // beside a notice still holding the agent's Resolve.
  // The press holds the view's height and reads the messages drawn before the news shows,
  // since the card draws what it held in the press's own task: the view lands at the
  // first message the news showed (`setNewsLanding`), and the presses beside the notice
  // stay under the pointer (box-motion-controller.ts, `headPress`).
  function showNews(id: string) {
    const top = getTrail().at(-1);
    const view = openView();
    if (top?.thread && view) {
      holdThread(heightOf(view));
      setNewsLanding(top.thread, view);
    }
    showHeld(id);
  }

  // The head line's Resolve and Reopen resolve or reopen the thread as a press of a card's
  // resolution does (records/thread/card.ts, `ResolutionPress`), which reads of the view
  // the card it resolves or reopens, after holding the view's height: resolving moves on to the
  // next thread (`resolveLanding`), and the way back reopens the thread here
  // (records/thread/folding.js); reopening lands where the card lands it, in the reply
  // in the field. `r` runs the thread's command with no click, so the command holds the
  // view here as a press on the head line does (box-motion-controller.ts, `headPress`).
  function resolving(key: string, reopen: boolean) {
    holdThread(heightOf(openView()));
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
  // The view's arrival does this once it stands (floating-panel.js, `arrival`).
  function showOpened() {
    const id = presentation?.primary ? drawnThreadId(openView()) : null;
    if (id) showHeld(id, [PANEL]);
  }

  // A thread's reply and Resolve stand outside its view, in the field and on the view's
  // head line, so the view declares them
  // as its thread's own (records/thread/selectors.js,
  // `threadPart`): while it is the thread open, the reply box in the field where the
  // thread takes a reply, and Resolve; and the view itself as the thread whole. The
  // head line is the thread's own, as a card's head is, and the field's outlet holds its
  // reply, so both are drawings of the thread too, declaring the same parts: `r` on
  // Resolve there resolves the thread as on a card's, `e` there finds the messages in the
  // view above it, and Escape from the reply returns to the view, as a card's reply
  // returns to the card.
  const openIn = (view: Element) => {
    const top = getTrail().at(-1);
    const thread = threadOf(top, readAtom(threadStateAtom));
    return thread && drawnThreadId(view) === thread.id ? thread : null;
  };
  const viewParts: ThreadParts = Object.freeze({
    reply: (view) => (openIn(view) ? replyInput() : null),
    resolution: (view) =>
      openIn(view)
        ? (box()?.head.querySelector(
            ".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)",
          ) ?? null)
        : null,
    move: (view) =>
      openIn(view) ? (box()?.head.querySelector(".lf-thread-move") ?? null) : null,
    whole: (view) => (openIn(view) ? openView() : null),
    controls: (view) => (openIn(view) ? (box()?.head ?? null) : null),
  });
  const declareView = (view: Element | undefined) =>
    view && declareThreadParts(view, viewParts);

  // A thread's view stands on its foot, beside the field, and keeps what stands there
  // as the room the box gives it changes, read back or not (dom/scrolling.js, `keepFoot`).
  // Where the box reaches the window's top, a line the field gains takes its room from
  // the view rather than carrying the view up, so the view gives way at its top and its
  // words move up with the field, as they do while the box has room. The user asked for
  // this over the view keeping its scroll and giving way at its foot, which lets a long
  // reply cover the agent's last line.
  function mountView(view: HTMLElement) {
    const opening = getOpening();
    opening.drawn = true;
    opening.markShown();
    declareView(view);
    const isThread = view.dataset.lfRoute === "thread";
    const stopFoot = isThread ? keepFoot(view) : null;
    const outlet = isThread ? view.querySelector(".lf-fp-messages") : null;
    const stopFit = isThread ? observeThreadView(view, outlet) : null;
    return () => {
      stopFoot?.();
      stopFit?.();
    };
  }
  // The field's outlet for the reply, as the view draws it (panel-view.ts).
  const mountReplyOutlet = (outlet: HTMLElement) => {
    declareView(outlet);
    return () => {};
  };

  // Where the page's package draws its conversations, a thread opens in its reader, in
  // its reply as a row's opening does (floating-panel.js, `focusThread`), or on the thread a send starts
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
    return threadActions.open(threadByKey(key, readAtom(threadStateAtom))?.key ?? key, {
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
      const at = box()?.host;
      if (!landed || !intent() || (at && renderedUnder(landed, at))) return;
      if (getTrail().length) close();
    });
  }

  // A live sample's host showing its child's threads in the panel (host/sample.js, the
  // `thread` command): the thread it names, else Threads. A host's view never takes the
  // child's focus, nor the field from the child's user: a view that would stand another
  // editor in the field (a thread's reply for the page's comment, or back) is declined
  // while the caret stands in the field or its editor holds words, since the caret never
  // passes between editors and the words would leave the screen under no key or press
  // of the user's. It answers once what it shows has arrived (floating-panel.js,
  // `arrival`): the thread's view, or Threads.
  const isPackageReader = () => Boolean(presentation && !presentation.primary);
  function showForSample({ thread }: { thread?: string | null }) {
    const wanted = thread ? threadByKey(thread, readAtom(threadStateAtom)) : null;
    if (thread && !wanted) return Promise.resolve(false);
    const top = getTrail().at(-1);
    const shown = threadOf(top, readAtom(threadStateAtom))?.key;
    const field = box()?.field;
    if (
      (wanted?.key ?? null) !== (shown ?? null) &&
      ((field && currentLocationIn(readAtom, field)) ||
        loadDraft(draftAt(fieldInput()) ?? "")?.text.trim())
    )
      return Promise.resolve(false);
    if (wanted) return showThread(wanted.key, { focus: false });
    let opened: PromiseLike<boolean> = Promise.resolve(false);
    Atom.batch(() => {
      clearQuery();
      refit();
      opened = open({ view: "threads" }, { reopen: true, focus: false });
    });
    return opened;
  }

  // A margin card's Open in panel hands its thread here, where a long thread reads
  // wider than in the card's room beside the column (margin-card.js). It chooses
  // this panel for the threads after it, offering this thread's Show on page back, and
  // asks for the thread here with the choice, so the reading moves it as the user's
  // act, not Leaf's, and the card goes as the panel takes it. It then lands the user by
  // the route every opening takes (records/thread/destination.js).
  function openThread(id: string) {
    const thread = threadByKey(id, readAtom(threadStateAtom));
    if (!thread) return;
    const { key } = thread;
    Atom.batch(() => {
      chooseThreadsInPanel(true, () => showOnPage(key));
      record(key);
    });
    void threadActions.open(key, {
      part: openingPart({ moved: key }),
      travel: false,
      intent: retainUserIntent(),
    });
  }

  // A thread's Show on page. On a window wide enough for cards it chooses them for the
  // threads after this one too, which its tooltip says, offering this thread's Open in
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
    // view, then draws the thread on the page, and this view goes once the user has
    // landed there, the reply box the field drew handed to the page's drawing. Where the
    // page draws no view of the thread, as a phone-width window does, it lands on the
    // thread's place (records/thread/destination.js, `reader: "page"`) and the thread
    // closes, keeping its reply's words as a close does. A route that lands nowhere
    // leaves the view where the user was.
    void threadActions.open(key, {
      part: openingPart({ moved: key }),
      intent,
      reader: "page",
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
    const inView = [view, box()?.head].some(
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

  // The threads this panel takes by its own choice: one about the whole page, and every
  // thread once the user has chosen the panel for threads.
  const takes = (get: AtomRead, key: string) =>
    !threadByKey(key, get(threadStateAtom))?.anchor || threadsInPanel(get);

  // The view's work while the panel's box stands (floating-panel.js, `bind`), which goes
  // with the box: its head line declared its thread's own, where the panel's asks
  // stand, and the panel registered as the page's primary thread presentation, whose
  // reader names the panel's host as its owner.
  function bind({ host, head, stage }: PanelThreadNodes) {
    declareView(head);
    // A thread's view, its head and its reply stand at what the thread is about, and an On
    // card at the question it shows (records/current-target.js, `declareSide`), as the side
    // panel's thread cards and On rows did. So an ask a thread or card in the panel is
    // about wears its ring and takes its digits there, whether the thread is open or
    // resolved. In a thread's view the thread's own keys stay its own, so only `m`, where
    // the thread is not a stop of its own, steps from the ask; from an On card `m`, `t`,
    // `c` and `e` all start at its question. An ask in a reply stands for itself. The
    // panel shows them beside the page, so the user in it has not arrived at the ask
    // (`beside`).
    const unside = declareSide(
      (get, node) => {
        const part = [openView(), head, replyOutlet()].find(
          (at) => at && under(node, at),
        );
        const thread = part && openIn(part);
        if (thread) return placedThread(get, thread.id)?.place ?? null;
        const card = under(node, stage) ? closestAcross(node, ON_CARD) : null;
        const id = card?.getAttribute("data-lf-question-id");
        const record = id ? readWork(get).byId.get(id) : null;
        return record ? questionPlace(record, get(workAtom), card).node : null;
      },
      { beside: true },
    );
    const registered = registerChromeThreadPresentation(host, {
      parts: () => NO_PARTS,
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
      // the user has chosen the panel for threads (records/thread/threads-in-panel.js;
      // the rule is records/thread/destination.js's), even where a widget's seat draws
      // it on the page too: the threads this panel takes by its own choice (`takes`).
      // Under the cards choice one about a passage opens beside it, where the page
      // draws it, widgets in its messages included, and here only where nothing on the
      // page shows it, as on a page drawing no margin or a phone-width window: Leaf's
      // placement, which ends once the page can draw it. The view shows the thread the
      // reading of where the open thread is drawn puts here (panel-state.js,
      // `createPanelStore`); asked to open it, the thread arrives in the view
      // (floating-panel.js, `arrive`), and the user lands in it where the route takes
      // them once it is drawn (`request.part`): the reply, a message, or the thread
      // itself, the view, where the `t` walk goes on from.
      takes,
      reveal: (() => Promise.resolve(arrive()).then(() => {})) satisfies OpenPrimary,
    });
    presentation = registered;
    return () => {
      unside();
      if (presentation === registered) presentation = null;
      registered.unregister();
    };
  }

  return {
    openView,
    mountView,
    mountReplyOutlet,
    drawn,
    showNews,
    resolving,
    showOpened,
    hasPrimaryReader: () => presentation?.primary !== false,
    isPackageReader,
    setReplyLanding,
    openInPackage,
    openRow,
    showForSample,
    openThread,
    showOnPage,
    captureCurrentLocation,
    restoreCurrentLocation,
    bind,
  };
}
