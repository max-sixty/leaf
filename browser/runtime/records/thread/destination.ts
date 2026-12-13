/* Core Thread destinations and held identity.

   Where a thread about a passage opens is the user's choice (threads-in-panel.js):
   beside its passage, as a card, until they choose the floating panel with a card's
   Open in panel, and in the panel until its Show on page chooses cards again. Every
   route that names no reader follows the choice: `t` and Shift+t, a press on a
   passage's mark, a row of the panel's lists, the next thread a Resolve there moves on
   to, a link naming the thread, Page Map, and a return to the thread, as taking back a
   settlement does (records/undo.js). The user chose the two places and the two presses that
   switch between them, with cards the default, and adopted a review's rules for the
   rest: the placements Leaf forces (below) never change the choice; a route that
   moves the page into the panel still brings the thread's passage into view (below);
   the choice lasts for the tab, and its two presses say so; and `t` from a thread in
   the panel stays there. That last rule needs no code of its own: under the panel
   choice every route opens a thread there, and under the cards choice only a forced
   placement puts a passage's thread in the panel, from which `t` goes on to the next
   thread's card.

   A registered primary reader is asked first. Its `open(key, request)` may decline,
   returning false: Leaf's own chrome, the floating panel, declines a thread about a
   passage under the cards choice, which opens beside its passage, and takes it under
   the panel's (panel/panel-thread-controller.ts, `reveal`). A part the
   primary declined uses the page's nearest drawing of its thread: the outlet a widget
   seats it in (surfaces.js, `surfaceFocusTarget`), whose Resolved disclosure opens for
   a resolved thread; then a page preview. A message
   part lands on its message there, or on the thread where the message has no row of
   its own (focus.js, `threadFocusDestination`). Where neither shows it, the primary is
   asked again with `request.last` set, which says
   nothing else will show the thread, so the floating panel takes any thread then; a
   second refusal leaves the thread unopened. These are the placements Leaf forces,
   whatever the user chose: a resolved thread holding no draft, which no card draws; one
   whose passage
   the page doesn't draw; and every thread about a passage on a phone-width window,
   where no margin card stands (margin-projection.js, the user's choice). A
   thread about the whole page always opens in the panel, which never declines one. The
   primary holds a forced thread only until
   the page can draw it again, as when a wider window holds cards, shows the passage a
   narrow one hid, or the thread reopens: once a thread pass has drawn every surface, it
   goes back to the page, and the user in it goes with it, a reply they are writing
   carried with its caret and undo history (`returnToPage`), though only under the cards
   choice, since under the panel's the page draws no card (margin-projection.js,
   `showPreview`). A
   route to the page alone
   (`reader: "page"`), Show on page's and that return, skips the primary first and notifies
   it with `request.page` set once the page shows the thread, which puts the floating
   panel's view away under either choice; where the page shows the thread's place but
   no view of it, a route that travels lands on the place. A route to the primary alone
   (`reader: "primary"`) returns the user to a thread they had there, as a live revision
   carrying the panel's view across does (panel/floating-panel.js, `restoreCurrentLocation`):
   the primary is asked as the last resort is, and keeps the thread once the page could
   draw it, unless it holds it already as a placement Leaf forced (below). A route to a
   card (`reader: "card"`) returns the user to a thread they had read beside its
   passage, as Back to such an entry does (records/thread/address.js): it tries the
   page's drawing first regardless of the current choice, falling back to the primary as
   the last resort where the page cannot show it. A
   route to where a thread stands (`reader: "standing"`) takes the reader of the view
   that shows the thread: the primary where its view does, the page's (`"card"`) where
   a card or a widget's seat does, and none where nothing shows it, which then follows
   the choice. It reads that from the drawing of the thread itself, not of the part
   asked for, which may stand folded inside it; the route then goes as one to that
   reader does, revealing the part and recording the trip as every route does. A draft's
   return fills the box of the view the entry's return opened (records/history.js), and a
   reload's hand-back of the reply being written the box of the view the user writes in
   (features/version.js), so neither moves the thread to where the choice says once the entry's
   record has said where the user stands. A route that asks the primary for a thread it
   already holds leaves the reason it holds it, which belongs to the placement rather
   than the route: one Leaf placed there still goes back to the page once it can.

   A route that travels into the primary brings the thread's passage into view as well
   as the primary's view of it (`taken`): nearest, in the room the floating panel's view
   leaves (dom/geometry.js, `landingInsets`), and not at all where the passage already
   shows. Its departure counts as moving the page only where the passage is out of
   view. Without the landing, a thread in the panel stands apart from the words it is
   about, where comparable products scroll the document to a comment's place. A route
   that doesn't travel, as a press on the passage's words, moves the page only where the
   view now stands over the passage, as far as brings it clear, as a freshly opened card
   may scroll to open clear of its target (browser/AGENTS.md, "A box floating over the
   page grows inside the window"). A thread about an element an agent sent
   in a message has no drawing beside its subject: `openThreadSubject` opens that
   message and lands on the element there.
   A route shows one thread at a time: the primary taking a thread closes the page's
   card, and the page committing to a seat or card calls the primary with `request.page`
   set so its view of any thread closes and hands over any reply for that thread. A
   decline leaves the panel's view standing, so a route that falls back to the panel as
   the last resort transitions directly or stays put on the same thread. The user chose
   this, so a `t` walk doesn't leave the panel's thread open under a card.
   The optional preview supplies physical
   opening, placement proof, current focus node and target accompaniment; it owns
   no destination policy. A command retains its original intent through placement
   and returns its actual focus destination. A route that names no part lands where
   opening a thread does (focus.js, `openingPart`), on a seat, a card or the primary
   alike: a Page Map row and Show on page, by a press in the reply and by a key on the
   thread.
   `travel: false` keeps the page under the gesture while revealing its destination;
   `history: false` arrives at an address the browser already navigated to, revealing
   its passage without adding another return stop.
   `scroll: false` also leaves every scroller where it stands, for a continuation into
   a box the user had scrolled away from.
   A native continuation (`focus: false`) returns its presented route under session
   availability even after Tab supersedes positioning; it never takes focus, and the
   original intent alone permits scrolling or another reveal gesture.
   Addressed part and focus are independent. Materializing a thread obligation asks
   for its message part without focus; a native editing continuation asks for the
   reply part without focus.
   A focused primary arrival uses page travel's ordinary arrival, which clears a
   surface covering the native reader before disclosure, focus and placement. A
   travelling arrival captures its return place before it releases held content,
   changes layout or asks any reader, since the panel puts its view away as it
   declines a thread the page draws. It commits that place only after the destination
   is reached.

   Held identity is the focused Thread across shadow roots. An unheld conversation
   drawn with its page target, by the preview accompanying the target or by a widget's
   seat beside it, is the current conversation while the user is at that target,
   so every thread key reaches it from there (`threadHere`); when focus returns to the
   body, a visible accompanying preview remains the current conversation. Canonical page targets always come from anchor
   placement, independently of whichever view draws a Thread. */
import { Atom, Equal } from "/vendor/effect-ui.js";
import { aborted } from "../../base/abort.js";
import { replyContext, rewriteContext, threadDraft } from "../drafts.js";
import { registerDraftHost } from "../draft-editors.js";
import { focusDestination, focused, onCurrentLocation } from "../../dom/focus.js";
import { presented } from "../../dom/geometry.js";
import { restrictUserIntent, retainUserIntent } from "../../dom/user-intent.js";
import { replyThreadKey } from "./replies.js";
import { draftThread, threadNamed, threadStateAtom } from "./state.js";
import { currentLocationThreadId, heldThread, openingPart, threadIn } from "./focus.js";
import { showHeld } from "./held-news.js";
import { surfaceFocusTarget } from "./surfaces.js";
import { reveal } from "../../dom/widget-elements.js";
import { visibleTargetParts } from "../../readings/visible-target-parts.js";
import { renderedUnder, closestAcross } from "../../lib/shadow-tree.js";
import { deleted, editable } from "../../state/thread/model.js";
import { openMessageEditIn } from "./message-edit.js";
import { elementById } from "../../readings/passages.js";
import { drawnThreadId, THREAD } from "./selectors.js";
import { placedThread } from "./placement.js";
import { createStateAtom, type AtomRead, readAtom } from "../../base/state-atom.js";
import { getService } from "../../base/document-context.js";
import { LayerClient } from "../../transport/layer-client.js";
import { prepareNavigationStep } from "../history.js";
import { awaitsDrawing } from "../../readings/anchor-resolution.js";
import { tabStore } from "../../state/tab-store.js";
import { leavePageModes } from "../../dom/page-modes.js";
import { savedReadingSettled } from "../../dom/keyboard/bindings.js";
import { declareKeys } from "../../dom/keyboard/outside-keys.js";
import { sayRan } from "../../dom/keyboard/key-scopes.js";
import { GO_TO_OPEN, type KeyScope } from "../../dom/keyboard/key-reading.js";
import type { NavigationStep, Arrive } from "../../dom/arrival-plan.js";
import type { UserIntent } from "../../dom/user-intent.js";
import type { Side } from "@floating-ui/dom";
import type { createPrimaryReader } from "./primary-reader.js";
import type { ThreadPlacements } from "./placement.js";

type ThreadRecord = NonNullable<ReturnType<typeof threadNamed>>;
// The tab's keys for the last two threads the user was in (`lastIn`, `before`).
const LAST_THREAD = "lf-thread-last";
const THREAD_BEFORE = "lf-thread-before";
export type ThreadPart = "thread" | "reply" | "message" | null;
/** Where the comment box stood as Send was pressed, which the card Send opens grows from
 * (annotations/annotation-overlay/composing/floating-response.js, `frame`): its box, its
 * placement as the comment box's placement captured it, which the card's adopts
 * (annotations/annotation-overlay/comment-placement.js, `capture`, `adopt`), the width the
 * card starts at, the field it grows out of, and how far the words stood above their end.
 * A route carries it from the composer to the card. */
export type CapturedPlacement = {
  side: Side | null;
  boundary: readonly number[] | null;
  moved: boolean;
  holds: "left" | "right" | null;
};
export type SendFrame = {
  box: DOMRect;
  placement: CapturedPlacement;
  width: number;
  field: DOMRect;
  fromEnd: number;
};
/** Opens a thread card once travel has revealed its target, returning its presentation promise or falsy when declined. */
export type ThreadCardOpen = () =>
  | { presented: PromiseLike<unknown> }
  | null
  | undefined
  | false;
/** The margin's thread card, where the overlay draws one
 * (annotations/annotation-overlay/margin-projection.js, `threadPreview`). */
type ThreadPreview = {
  accompanied: (get: AtomRead) => Element | null;
  focusTarget: (
    id: string,
    options: { part: ThreadPart },
  ) => ReturnType<typeof surfaceFocusTarget>;
  close: () => unknown;
  control: (id: string) => Element | null;
  open: (
    id: string,
    options: { origin: SendFrame | null; card: boolean },
  ) => ReturnType<ThreadCardOpen>;
};
type PrimaryRequest = {
  part: ThreadPart;
  message: string | null;
  focus: boolean;
  last: boolean;
  page: boolean;
  signal: AbortSignal;
  current: () => boolean;
};
export type OpenPrimary = (
  key: string,
  request: PrimaryRequest,
) => boolean | void | PromiseLike<void>;
export type PrimaryPresentation = {
  owner: Element;
  open: OpenPrimary;
  reader: ReturnType<typeof createPrimaryReader>;
};
export function createThreadDestinations({
  placedAt = placedThread,
  primaryPresentation = () => null,
  threadIdsAt,
  scrollToThread,
  revealThread,
  arrive,
  preview = null,
}: {
  placedAt?: (get: AtomRead, id: string) => ReturnType<ThreadPlacements["placedAt"]>;
  primaryPresentation?: () => PrimaryPresentation | null;
  threadIdsAt: (get: AtomRead, node: Element) => readonly string[];
  scrollToThread: (
    id: string,
    options: {
      part?: ThreadPart;
      focus?: boolean;
      presented?: PromiseLike<unknown> | null;
      open?: ThreadCardOpen | null;
      intent?: UserIntent | undefined;
      departure: NavigationStep | null;
      block?: "center" | "nearest";
      drawn?: boolean;
    },
  ) => Promise<boolean>;
  revealThread: (id: string, intent: UserIntent | undefined) => Promise<boolean>;
  arrive: Arrive;
  preview?: ThreadPreview | null;
}) {
  // The primary reader's open under way, one at a time, and the thread it opens, which
  // goes nowhere else until the user has landed in it (`returnToPage`); `held` says a
  // return waited for the open, which the open's end asks again.
  let activeOpen: { abort: AbortController; key: string; held: boolean } | null = null;
  let returning = false;
  let returnAgain = false;
  // The keys of the threads the primary was handed as the last resort (`request.last`),
  // which nothing on the page drew when they were asked for.
  const lastResort = new Set<string>();
  const cancelOpen = () => {
    activeOpen?.abort.abort();
  };
  // Where placement puts a thread, and whether the page draws it there, read through
  // `get` by a view, or once with `readAtom` where a travel reads them.
  const threadTarget = (get: AtomRead, id: string) => placedAt(get, id)?.place ?? null;
  const placeDrawn = (get: AtomRead, id: string) => {
    const place = threadTarget(get, id);
    return place !== null && visibleTargetParts(place).length > 0;
  };
  // The thread the user is at, the one every thread key acts on: the thread they hold,
  // else the one conversation drawn with the place they stand at, which is one place
  // with it (glossary, Current target). The preview accompanying the place draws one,
  // and a widget may seat its threads beside it, as lf-diff does under a line; where
  // several are drawn there, the user is at none of them. Chrome standing at no place
  // is at none. Returning to the page can leave a margin card open with focus on the
  // body, and its visible conversation remains the current one in that state. A walk
  // asks the same of the node its origin was read from (records/current-target.js).
  const threadAt = (get: AtomRead, active: Element | null) => {
    const held = threadIn(active);
    if (held) return held;
    const shown = preview?.accompanied(get) ?? null;
    if (!active || active === document.body) return shown;
    const ids = threadIdsAt(get, active);
    const drawn = [
      shown,
      ...ids.map((id) => surfaceFocusTarget(get, id, { part: "thread" })),
    ]
      .filter((thread) => thread !== null)
      .filter((thread) => ids.some((id) => id === drawnThreadId(thread)));
    return drawn.length === 1 ? drawn[0] : null;
  };
  // Discussion identity precedes the view that realizes it: where no thread is shown,
  // the thread at the place the user was last in, else the first there, so a walk back
  // to a place they let go of returns to the thread they left.
  //
  // Back to last thread (`g b`) goes to that last thread from anywhere but inside it,
  // and from inside it to the one the user was in before (`before`), so arriving swaps
  // the two and a second press comes back, as an editor's alternate file does. A thread
  // keeps its place under a new name, as when the log names a thread just sent: a name
  // is the held thread's where what it opens (`threadFocusTarget`) is drawn under the
  // held thread's name (`names`).
  // The tab keeps both, since a revision reloads the page.
  const lastIn = createStateAtom(tabStore.get(LAST_THREAD));
  const before = createStateAtom(tabStore.get(THREAD_BEFORE));
  const keep = (last: string, earlier: string | null) => {
    lastIn.set(last);
    tabStore.set(LAST_THREAD, last);
    before.set(earlier);
    tabStore.set(THREAD_BEFORE, earlier);
  };
  onCurrentLocation((node) => {
    const here = drawnThreadId(threadIn(node));
    if (!here) return;
    const last = lastIn.peek();
    keep(here, names(last, here) ? before.peek() : last);
  });
  // Whether `name` names the thread drawn as `here`, under either name.
  const names = (name: string | null, here: string | null) =>
    name !== null &&
    here !== null &&
    (name === here ||
      drawnThreadId(threadFocusTarget(name, { part: "thread" })) === here);
  const returnName = (
    here: string | null,
    last: string | null,
    earlier: string | null,
  ) => (names(last, here) ? earlier : last);
  // Go-to's `b`, a page command that names Go-to its door. A finger reaches a thread
  // through its passage or a row of Threads, so it has no touch row: opening the leaf's
  // menu takes the user out of the thread, so a menu row could only reopen it.
  declareKeys(
    Atom.make((get): readonly KeyScope[] => {
      const here = drawnThreadId(heldThread(get));
      const name = returnName(here, get(lastIn.atom), get(before.atom));
      return [
        {
          scope: "page",
          stands: "page",
          title: null,
          rows: [
            {
              command: "thread.return",
              title: "Back to last thread",
              keys: [],
              through: { command: GO_TO_OPEN, binding: "b" },
              does: !savedReadingSettled(get)
                ? "pending"
                : name !== null && threadNamed(name, get(threadStateAtom)) !== null
                  ? "runs"
                  : "unavailable",
              travels: true,
            },
          ],
        },
      ];
    }).pipe(Atom.withEquality(Equal.equals)),
    (row, _scope, binding) => {
      if (row.does !== "runs") return;
      const name = returnName(currentLocationThreadId(), lastIn.peek(), before.peek());
      if (name === null) return;
      sayRan(row, binding);
      leavePageModes();
      void openPageThread(name, { part: "thread" });
    },
  );
  const threadHere = (get: AtomRead) => threadAt(get, focused(get));
  const threadAtCurrentLocation = (get: AtomRead, active = focused(get)) => {
    const here = drawnThreadId(threadAt(get, active));
    if (here) return here;
    const ids = active ? threadIdsAt(get, active) : [];
    const last = get(lastIn.atom);
    return (ids.some((id) => id === last) ? last : ids[0]) ?? null;
  };
  const addressedPart = (thread: ThreadRecord, id: string, part: ThreadPart) => ({
    part,
    message:
      part === "message"
        ? (thread.msgs.find((message) => message.id === id)?.key ?? null)
        : null,
  });
  // Prefer a shown destination in the same order opening asks: the primary reader,
  // then the page's own surfaces. Otherwise return a retained node to reveal; a
  // hidden primary's retained rows must not mask the page's open card. An arrival on
  // the page (`page`) lands on the page's drawing, never on the primary's view: the
  // primary declined the thread or is about to put its view away, and its view can
  // still draw the message, as On Me's card does, closing as the user arrives, which
  // would leave them on nothing.
  const threadFocusTarget = (
    id: string,
    { part = null, page = false }: { part?: ThreadPart; page?: boolean } = {},
  ) => {
    const thread = threadNamed(id, readAtom(threadStateAtom));
    const presentation = primaryPresentation();
    const primary =
      !page && thread && presentation?.owner.isConnected
        ? presentation.reader.destination(thread.key, addressedPart(thread, id, part))
        : null;
    const candidates = [
      primary,
      surfaceFocusTarget(readAtom, id, { part }),
      preview?.focusTarget(id, { part }),
    ].filter((candidate) => candidate != null);
    return candidates.find(presented) ?? candidates[0] ?? null;
  };

  // What `inPrimary` returns where the primary declined the thread, or took it and drew
  // no destination for it, so another surface may show it; and what `onPage` returns
  // where nothing on the page shows it.
  const DECLINED = Symbol("declined");
  const UNDRAWN = Symbol("undrawn");

  type OpenThreadOptions = {
    part?: "thread" | "reply" | "message" | null;
    focus?: boolean;
    travel?: boolean;
    history?: boolean;
    scroll?: boolean;
    intent?: ReturnType<typeof retainUserIntent>;
    origin?: SendFrame | null;
    reader?: "page" | "primary" | "card" | "standing" | null;
  };
  async function openPageThread(
    id: string,
    {
      part = null,
      focus = true,
      travel = true,
      history = true,
      scroll = true,
      intent = retainUserIntent(),
      origin = null,
      reader = null,
    }: OpenThreadOptions = {},
  ) {
    if (!intent()) return null;
    part ??= openingPart();
    if (reader === "standing") {
      const shown = threadFocusTarget(id, { part: "thread" });
      const presentation = primaryPresentation();
      reader =
        !shown || !presented(shown)
          ? null
          : presentation?.owner.isConnected && renderedUnder(shown, presentation.owner)
            ? "primary"
            : "card";
    }
    const page = reader === "page";
    const card = reader === "card";
    // A navigation step moves the page, so a destination that may move no scroller takes none.
    const navigationStep = travel && scroll;
    // The return place, read before any reader is asked (the header).
    const departure = navigationStep && history ? prepareNavigationStep() : null;
    const standing = primaryPresentation();
    const selected = standing?.owner.isConnected ? standing : null;
    const thread = threadNamed(id, readAtom(threadStateAtom));
    const primary = selected && thread ? { selected, thread } : null;
    if (selected && !primary) return null;
    // Notify the primary reader with `request.page` once the page commits to showing a
    // thread, so its view of any thread closes and hands over a live reply for this one.
    const dismissPrimary = () => {
      if (!primary) return;
      lastResort.delete(primary.thread.key);
      const notify = () => {
        const current = () =>
          primaryPresentation() === primary.selected &&
          primary.selected.owner.isConnected &&
          (focus === false ? intent.available() : intent());
        void primary.selected.open(primary.thread.key, {
          ...addressedPart(primary.thread, id, part),
          focus,
          last: false,
          page: true,
          signal: new AbortController().signal,
          current,
        });
      };
      if (focus === false) notify();
      else intent.handoff(notify);
    };
    // Whether the thread is on a part its widget hasn't drawn, or has drawn where the
    // page doesn't show it, as in a file the user closed or a line a diff's search
    // hides, so travel has the widget show the part (`onPage`, `inPrimary`).
    const partUndrawn = () => {
      const anchor = threadNamed(id, readAtom(threadStateAtom))?.anchor;
      const placement = placedAt(readAtom, id);
      return Boolean(
        placement &&
        (anchor?.datum || anchor?.visual) &&
        (awaitsDrawing(anchor, placement) || !placeDrawn(readAtom, id)),
      );
    };
    // The registered primary reader, asked to show the thread: `last` says nothing on the
    // page will show it if the reader declines, and `resort` that the page could not,
    // so the thread goes back to the page once it can (`returnToPage`).
    function inPrimary(
      { selected, thread }: NonNullable<typeof primary>,
      last: boolean,
      resort = last,
    ) {
      activeOpen?.abort.abort();
      const abort = new AbortController();
      const open = { abort, key: thread.key, held: false };
      activeOpen = open;
      const ended = () => {
        if (activeOpen === open) activeOpen = null;
        if (open.held)
          void returnToPage().catch((error) =>
            getService(LayerClient).reportPageError(
              error,
              "Returning a thread to the page failed",
            ),
          );
      };
      const cancelled = aborted(abort.signal);
      const whileCurrent = <T>(work: T | PromiseLike<T>) =>
        Promise.race([work, cancelled]);
      const mayPresent = () =>
        !abort.signal.aborted &&
        primaryPresentation() === selected &&
        selected.owner.isConnected &&
        (focus === false ? intent.available() : intent());
      const request = {
        ...addressedPart(thread, id, part),
        focus,
        last,
        page: false,
        signal: abort.signal,
        current: mayPresent,
      };
      const arriving = restrictUserIntent(intent, mayPresent);
      // A thread the primary already holds keeps the reason it holds it (the header).
      const holds = selected.reader
        .destination(thread.key, { part: "thread" })
        ?.checkVisibility();
      let result: ReturnType<OpenPrimary>;
      try {
        result = selected.open(thread.key, request);
      } catch (error) {
        ended();
        throw error;
      }
      // Decline is synchronous, leaving `lastResort` and any standing primary view
      // unchanged, so the page's drawing opens in the gesture's own task (`onPage`),
      // and a fallback to `last` transitions directly.
      if (result === false) {
        ended();
        return mayPresent() ? DECLINED : null;
      }
      if (resort) lastResort.add(thread.key);
      else if (!holds) lastResort.delete(thread.key);
      // The reader shows the thread, so the card standing beside another thread's
      // passage goes, in the same task, and one thread stands open.
      if (preview) intent.handoff(preview.close);
      // A route that travels brings the passage into view after the reader's view
      // (below); the widget starts drawing its part in the gesture's own task, as on
      // the page (`onPage`), so a search that hid it gives way to this gesture rather
      // than to a wait after it. A thread the primary holds as the last resort goes
      // back to the page once the page draws it (`returnToPage`), so its part is
      // drawn only after the user lands in the reader's view, which hands that
      // return the reply they are writing.
      if (navigationStep && !lastResort.has(thread.key) && partUndrawn())
        void revealThread(id, intent);
      const ready =
        result && typeof result === "object" && "then" in result ? result : null;
      return taken(ready).finally(ended);
      // The reader takes the thread: its layout, then its drawing of it.
      async function taken(ready: PromiseLike<void> | null) {
        if (ready) await whileCurrent(ready);
        if (!mayPresent()) return null;
        await whileCurrent(selected.reader.update());
        if (!mayPresent()) return null;
        const destination = selected.reader.destination(thread.key, request);
        if (destination === null) return UNDRAWN;
        if (
          !(destination instanceof Element) ||
          !destination.isConnected ||
          !renderedUnder(destination, selected.owner) ||
          !selected.reader.ownsDestination(destination)
        )
          throw new TypeError(
            "A Thread destination must be a retained part of its registered presentation",
          );
        if (focus === false) {
          await whileCurrent(reveal(destination, intent).ready);
          return mayPresent() ? destination : null;
        }
        // The user lands in the reader's view at once. The page then brings the
        // thread's passage into view, as travel to its card does (features/anchor-travel.js,
        // `scrollToThread`): after a route that travels, wherever the passage is, the
        // widget holding it drawing it; after one that doesn't, as a press on the
        // passage, only where the page draws it, so a passage the view opened over comes
        // clear of it. Focus stays in the view (the header). The route's departure is
        // planned on the view, a Back step where the user lands in a thread they weren't
        // in (records/history.js, `prepareNavigationStep`), and planned again by where the
        // passage's landing puts the passage. It commits once the last landing is
        // reached, so a thread with no passage on the page, one about the whole page or
        // one whose passage a revision removed, is a step as well.
        departure?.plan(destination);
        const reached = await whileCurrent(
          arrive(
            () => {
              const current = selected.reader.destination(thread.key, request);
              return (
                current && {
                  where: current,
                  focus: current,
                  scroll: navigationStep ? [{ at: current, block: "nearest" }] : [],
                }
              );
            },
            { intent: arriving },
          ),
        );
        if (!reached) return null;
        if (
          thread.anchor &&
          (navigationStep || (scroll && placeDrawn(readAtom, thread.id)))
        )
          await whileCurrent(
            scrollToThread(thread.id, {
              part: null,
              focus: false,
              intent: arriving,
              departure,
              block: "nearest",
              drawn: !navigationStep,
            }),
          );
        if (!mayPresent()) return null;
        departure?.commit();
        return selected.reader.destination(thread.key, request);
      }
    }
    // The page's own drawings of the thread: its outlet or seat, a preview. Its
    // arrival lands there, never on the primary's view (`threadFocusTarget`'s `page`).
    async function onPage() {
      const mayPresent = () => (focus === false ? intent.available() : intent());
      // A thread on a part its widget hasn't drawn, or has drawn where the page doesn't
      // show it, as in a file the user closed, moves there or gains a seat beside it
      // once the widget shows the part, so travel has the widget show it before choosing
      // which of the page's drawings shows the thread (readings/anchor-resolution.js,
      // `awaitsDrawing`).
      if (navigationStep && partUndrawn() && !(await revealThread(id, intent)))
        return null;
      if (!mayPresent()) return null;
      // A route to a message is an arrival at it, so a seat holding it back shows it,
      // and the route finds the message once the seats holding it have drawn it.
      const showing = part === "message" ? showHeld(id) : null;
      if (showing) {
        await showing;
        if (!mayPresent()) return null;
      }
      const openSurface = async () => {
        // A passive continuation keeps the reader's chosen file, tab or disclosure.
        // Its hidden outlet cannot be the route without revealing that subject again.
        const surface = surfaceFocusTarget(readAtom, id, { part });
        if (!scroll && (!surface || !presented(surface))) return DECLINED;
        if (preview) intent.handoff(preview.close);
        dismissPrimary();
        if (navigationStep) {
          // Travel lands on the thread's place, so a disclosure holding the drawing
          // closed there, as a seat's Resolved disclosure holds a resolved thread,
          // opens first.
          if (surface) await reveal(surface, intent).ready;
          if (!mayPresent()) return null;
          if (!(await scrollToThread(id, { part, focus, intent, departure })))
            return null;
        } else if (focus === false) {
          if (scroll)
            await reveal(surfaceFocusTarget(readAtom, id, { part }), intent).ready;
          if (!mayPresent()) return null;
        } else if (
          !(await arrive(
            () => {
              const current = surfaceFocusTarget(readAtom, id, {
                part,
              });
              return (
                current && {
                  where: current,
                  focus: current,
                  scroll: scroll
                    ? [{ at: current, block: "nearest", behavior: "auto" }]
                    : [],
                }
              );
            },
            { intent },
          ))
        )
          return null;
        return surfaceFocusTarget(readAtom, id, { part });
      };
      if (surfaceFocusTarget(readAtom, id, { part })) return openSurface();
      // A card stands beside its passage while the passage is drawn
      // (`commentAttachment`), and a card with nowhere to stand never places. A navigation step
      // whose target sits in an inactive tab or closed disclosure reveals the passage
      // before opening the card so placement runs once against the drawn target, after
      // departure is planned. A thread opened where the user is reveals
      // it here, opening the tab or disclosure that holds it, unless the caller keeps
      // every scroller still, since a tab switch scrolls its strip. A passage that stays
      // hidden leaves the thread to the primary reader.
      if (
        preview &&
        navigationStep &&
        threadTarget(readAtom, id) &&
        !placeDrawn(readAtom, id)
      ) {
        let opened: ReturnType<ThreadPreview["open"]> = null;
        const arrived = await scrollToThread(id, {
          part,
          focus,
          intent,
          departure,
          open: () => {
            opened = preview.open(id, { origin, card });
            if (opened) dismissPrimary();
            return opened;
          },
        });
        if (!opened) return mayPresent() ? DECLINED : null;
        return arrived ? threadFocusTarget(id, { part, page: true }) : null;
      }
      const place = preview && !navigationStep ? threadTarget(readAtom, id) : null;
      if (place && scroll && !placeDrawn(readAtom, id)) {
        await reveal(place, intent).ready;
        if (!mayPresent()) return null;
      }
      const invocation: {
        opened: ReturnType<
          NonNullable<Parameters<typeof createThreadDestinations>[0]["preview"]>["open"]
        >;
      } = { opened: null };
      if (preview && (!place || placeDrawn(readAtom, id)))
        intent.handoff(() => {
          invocation.opened = preview.open(id, { origin, card });
        });
      const opened = invocation.opened;
      if (opened) {
        if (navigationStep) {
          dismissPrimary();
          if (
            !(await scrollToThread(id, {
              part,
              focus,
              presented: opened.presented,
              intent,
              departure,
            }))
          )
            return null;
        } else {
          // A press on the page closes any standing primary thread in the same task so
          // only one thread shows; a non-travel `reader: "page"` handoff (`returnToPage`)
          // waits for `presented` and moves focus to the page drawing before closing the
          // primary view, so the panel keeps the thread if the card cannot place and
          // closing the panel never steals focus to the leaf.
          if (!page) dismissPrimary();
          if (!(await opened.presented) || !mayPresent()) return null;
          if (
            focus !== false &&
            !(await arrive(
              () => {
                const current = threadFocusTarget(id, { part, page: true });
                return (
                  current && {
                    where: current,
                    focus: current,
                    scroll: scroll ? [{ at: current, block: "nearest" }] : [],
                  }
                );
              },
              { intent },
            ))
          )
            return null;
          if (page) dismissPrimary();
        }
        return threadFocusTarget(id, { part, page: true });
      }
      return DECLINED;
    }

    if (reader === "primary") {
      const kept = primary ? await inPrimary(primary, true, false) : null;
      return kept === DECLINED || kept === UNDRAWN ? null : kept;
    }
    // A route to the page alone (`reader: "page"`), as Show on page and `returnToPage`
    // are, draws the thread on the page first and notifies the primary with
    // `request.page` once the page shows it, handing on the reply being written there.
    // Where the page shows the thread's place but draws no view of it, as a phone-width
    // window does (margin-projection.js), a route that travels brings that
    // place into view and lands on the margin control standing for the thread, whose
    // focus traces the place (`refreshHighlight`) after a pointer's press as after a
    // key's, and from which a tap or Enter opens the thread again; with no margin, on the
    // place itself, its current target. Bringing the place into view can draw a view of
    // the thread there after all, as a widget's seat does once the file holding its line
    // loads, replacing the control that stood for it: the route lands in that seat, as on
    // a wide window, at every width.
    const asked = primary && !page && !card ? inPrimary(primary, false) : DECLINED;
    const first = asked instanceof Promise ? await asked : asked;
    if (first !== DECLINED && first !== UNDRAWN) return first;
    const shown = await onPage();
    if (page) {
      if (shown && shown !== DECLINED) return shown;
      if (!shown || !navigationStep || !placeDrawn(readAtom, id)) return null;
      const control = focus ? (preview?.control(id) ?? null) : null;
      const arrived = await scrollToThread(id, {
        part: null,
        focus: focus && !control,
        intent,
        departure,
      });
      if (!arrived) return null;
      if (focus && surfaceFocusTarget(readAtom, id, { part })) {
        const seated = await arrive(
          () => {
            const current = surfaceFocusTarget(readAtom, id, { part });
            return (
              current && {
                where: current,
                focus: current,
                scroll: [{ at: current, block: "nearest" }],
              }
            );
          },
          { intent },
        );
        if (!seated) return null;
        dismissPrimary();
        return surfaceFocusTarget(readAtom, id, { part });
      }
      if (!control) return threadTarget(readAtom, id);
      intent.handoff(() => focusDestination(control, "move"));
      return control;
    }
    if (shown !== DECLINED) return shown;
    // Only a reader that declined is asked again; one that took the thread has shown it.
    if (!primary || first !== DECLINED) return null;
    const last = await inPrimary(primary, true);
    return last === DECLINED || last === UNDRAWN ? null : last;
  }

  // A thread the primary holds as the last resort goes back to the page once the page
  // can draw it, which each thread pass asks once it has drawn every surface. The page
  // draws it first, and only then does the primary put its view away, so a page that
  // still has nowhere to show it leaves the view standing. The user goes with the thread
  // from where they were in the view: from its reply box to the card's reply box with
  // its editor state, caret, and undo history (replies.js), or from the thread to the
  // card's. A user elsewhere stays there, and every scroller stays still, since the user
  // has not moved.
  async function returnToPage() {
    if (returning) {
      returnAgain = true;
      return;
    }
    returning = true;
    try {
      do {
        returnAgain = false;
        const standing = primaryPresentation();
        const selected = standing?.owner.isConnected ? standing : null;
        if (!selected || !lastResort.size) return;
        for (const key of [...lastResort]) {
          const thread = threadNamed(key, readAtom(threadStateAtom));
          // A thread the primary is still opening goes back once the user has landed
          // in it, as the open ends.
          if (activeOpen?.key === key) {
            activeOpen.held = true;
            continue;
          }
          // A view the user has put away holds nothing to give back.
          const drawing = selected.reader.destination(key, { part: "thread" });
          if (!thread || !drawing?.checkVisibility()) {
            lastResort.delete(key);
            continue;
          }
          // Nor does a resolved thread go back: the page draws one only in a seat's
          // Resolved disclosure, or in a card while it stands on the page with a live
          // reply or unsent draft (`records/thread/replies.js`, `standsOnPage`), and any
          // reply being written is the one the primary holds. It goes back once reopened.
          if (thread.resolved) continue;
          const inReply = replyThreadKey(focused(readAtom)) === key;
          await openPageThread(thread.id, {
            part: inReply ? "reply" : "thread",
            focus: inReply || drawnThreadId(heldThread(readAtom)) === thread.id,
            travel: false,
            scroll: false,
            reader: "page",
          });
        }
      } while (returnAgain);
    } finally {
      returning = false;
    }
  }

  // Where a thread about an element an agent sent in a message goes to its subject: the
  // message stands in for a place on the page (records/thread/anchor-placement.js), so the message's
  // thread opens there without moving focus, as a thread ask's does (records/obligations/view.js), and
  // the user lands on the element in it. A thread whose subject stands on the page goes
  // there by opening itself, beside its words.
  async function openThreadSubject(
    id: string,
    {
      intent = retainUserIntent(),
    }: { intent?: ReturnType<typeof retainUserIntent> } = {},
  ) {
    const held = placedAt(readAtom, id)?.messageTarget;
    if (!held) return null;
    const { message } = held;
    const shown = await openPageThread(message, {
      part: "message",
      focus: false,
      travel: false,
      intent,
    });
    const resolveTarget = () =>
      (shown ? elementById(held.id, shown) : null) ?? elementById(held.id);
    const element = shown ? resolveTarget() : null;
    if (!shown || !element?.isConnected) return null;
    const arrived = await arrive(
      () => {
        const live = resolveTarget();
        return live?.isConnected
          ? {
              where: live,
              focus: live,
              scroll: [{ at: live, block: "nearest" }],
            }
          : null;
      },
      { intent },
    );
    return arrived ? resolveTarget() : null;
  }

  // Where a thread holds the user's draft `context`, with its box ready for the caret:
  // the thread's reply box, or the rewrite of one of its messages, which opens on that
  // message where a message part lands (`message-edit.js`).
  // Landed on the thread instead, a long one's landing on its latest turn took the view
  // away from a rewrite it had just opened higher up.
  async function openThreadDraft(
    context: string,
    intent: ReturnType<typeof retainUserIntent>,
    { travel = true }: { travel?: boolean } = {},
  ) {
    const route = threadDraft(context);
    if (!route) return null;
    const { part, name } = route;
    const thread = draftThread(route, readAtom(threadStateAtom));
    if (!thread) return null;
    if (part === "reply")
      return openPageThread(thread.id, {
        part: "reply",
        intent,
        travel,
        reader: "standing",
      });
    const landed = await openPageThread(name, {
      part: "message",
      intent,
      travel,
      reader: "standing",
    });
    const card = landed && closestAcross(landed, THREAD);
    return card ? await openMessageEditIn(card, name) : null;
  }
  // The thread a thread-held draft is written under: the thread a reply is keyed by, or
  // the one holding the message a rewrite is of; none once it has left the log's
  // reading, and none for a rewrite of a message the user may no longer rewrite, as one
  // taken back while an answer stands on it, which opens no editor.
  function threadHolding(context: string) {
    const route = threadDraft(context);
    const thread = route ? draftThread(route, readAtom(threadStateAtom)) : null;
    if (!thread || route?.part !== "rewrite") return thread;
    const message = thread.msgs.find(({ id }) => id === route.name);
    return message && editable(message) && !deleted(message) ? thread : null;
  }

  const threadDraftHost = {
    holds: (context: string) => Boolean(threadHolding(context)),
    reveal: openThreadDraft,
  };
  registerDraftHost(replyContext(""), threadDraftHost);
  registerDraftHost(rewriteContext(""), threadDraftHost);

  return {
    cancelOpen,
    openPageThread,
    openThreadSubject,
    returnToPage,
    // Whether the page shows the thread `key` names, or at least its place, so a route
    // to the page alone has somewhere to go: false for a thread whose passage no longer
    // resolves, and for one the primary holds as the last resort while the page draws
    // its place nowhere. A view reads it through `get`, and follows the threads and
    // where placement puts them; which threads the primary holds as the last resort,
    // and whether a place draws anything, are read as they stand.
    showsOnPage: (get: AtomRead, key: string) => {
      const thread = threadNamed(key, get(threadStateAtom));
      if (!thread) return true;
      return lastResort.has(key)
        ? placeDrawn(get, thread.id)
        : threadTarget(get, thread.id) !== null;
    },
    threadFocusTarget,
    threadHere,
    threadAtCurrentLocation,
    threadTarget,
  };
}
