/* Core Thread destinations and held identity.

   Where a thread about a passage opens is the user's choice (threads-in-panel.js):
   beside its passage, as a card, until they choose the floating panel with a card's
   Open in panel, and in the panel until its Show on page chooses cards again. Every
   route that names no reader follows the choice: `t` and Shift+t, a press on a
   passage's mark, a row of the panel's lists, the next thread a Resolve there moves on
   to, a link naming the thread, Page Map, and a return to the thread, as taking back a
   resolution does (records/undo.js). The user chose the two places and the two presses that
   switch between them, with cards the default, and adopted a review's rules for the
   rest: the placements Leaf forces (below) never change the choice; a route that
   moves the page into the panel still brings the thread's passage into view (below);
   the choice lasts for the tab, and its two presses say so; and `t` from a thread in
   the panel stays there. That last rule needs no code of its own: under the panel
   choice every route opens a thread there, and under the cards choice only a forced
   placement puts a passage's thread in the panel, from which `t` goes on to the next
   thread's card.

   The thread opening is state (`opening`): the open thread and the reader the user
   asked for, which a route records as it commits to a reader, so a route still
   travelling, or one that lands nowhere, leaves the open thread as it was. A route
   that names none asks for the primary where the primary takes the thread by its own
   choice (`takes`), as the floating panel takes every thread once the user has chosen
   it, and otherwise for no reader. A route asking for the primary or for no reader, to
   the thread the primary draws, as Resume writing or a walk to a question in it does,
   leaves the reason the primary draws it. The views that draw a thread change the
   opening only by the user's acts on it: closing the card or the panel's view of the
   thread closes it (`release`), Resolve's step to the next thread at a passage moves it
   on (`advance`), and a card that accompanies the target the user arrives at opens it
   as a card asked for (margin-projection.js, `accompany`).

   Where the open thread is drawn is one reading of the opening and of what the page
   reports it can draw (`drawnAtom`), which every view of the thread draws from: the
   primary, where the user asked for it there or the primary takes it by its own
   choice; else the seat a widget draws it in (outlets.js); else the margin's card,
   where one can stand for it (margin-projection.js, `stands`); else the primary as the
   last resort, Leaf's placement (`placed`). A seat holds its thread as long as its
   widget draws it and has no close of its own, so the opening ends once a route or a
   move of Leaf's has put the thread in a seat (`seatTakes`): a seat that stops drawing
   it after the user has moved on gives it to no other view. These are the placements Leaf forces,
   whatever the user chose: a resolved thread holding no draft, which no card draws; one
   whose passage the page doesn't draw; and every thread about a passage on a
   phone-width window, where no margin card stands (margin-projection.js, the user's
   choice). A thread about the whole page always opens in the panel. A thread Leaf
   placed goes back to the page once the page can draw it, as when a wider window holds
   cards, shows the passage a narrow one hid, or the thread reopens, and a card that can
   no longer stand its thread, as on a window narrowing past cards, leaves it to the
   primary; neither moves the user (`carry`). So a route asks the primary first where
   the reading puts the thread there by request; else the page's drawings, the seat
   with its Resolved disclosure opening for a resolved thread, then the card; else the
   primary as the last resort. A message part lands on its message there, or on the
   thread where the message has no row of its own (focus.js, `threadFocusDestination`).
   The primary's `open(key, request)` draws the thread the reading puts in it.

   A route to the page alone (`reader: "page"`), Show on page's, skips the primary
   first and records the page's drawing it opens as a card asked for, so a window
   narrowing past cards later gives the thread to the primary; where the page shows the
   thread's place but no view of it, a route that travels lands on the place and the
   thread closes. A route to the primary alone (`reader: "primary"`) returns the user to
   a thread they had there, as a live revision carrying the panel's view across does
   (panel/thread.js, `restoreCurrentLocation`), and keeps the thread there
   once the page could draw it. A route to a card (`reader: "card"`) returns the user to
   a thread they had read beside its passage, as Back to such an entry does
   (records/thread/address.js): it tries the page's drawing first regardless of the
   current choice, falling back to the primary as the last resort where the page cannot
   show it. A route to where a thread stands (`reader: "standing"`) takes the reader of
   the view that shows the thread: the primary where its view does, the page's
   (`"card"`) where a card or a widget's seat does, and none where nothing shows it,
   which then follows the choice. It reads that from the drawing of the thread itself,
   not of the part asked for, which may stand folded inside it; the route then goes as
   one to that reader does, revealing the part and recording the trip as every route
   does. A draft's return fills the box of the view the entry's return opened
   (records/history.js), and a reload's hand-back of the reply being written the box of
   the view the user writes in (features/version.js), so neither moves the thread to
   where the choice says once the entry's record has said where the user stands.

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
   in a message has no drawing beside its subject: `showElement` opens that
   message and lands on the element there.
   One thread stands open at a time, since one opening names it: a card shows only the
   thread the reading puts in it, and the panel's view only the thread the reading puts
   in the primary, so a `t` walk doesn't leave the panel's thread open under a card. The
   user chose this. The primary's view of a thread the reading moves to the page stands
   until the user has landed on the page's drawing of it (`handedOn`), so they
   are never left on nothing between the two, and the panel keeps the thread where the
   card cannot place; no route lands on that view meanwhile (`threadFocusTarget`). The
   user closing that view lets the move finish without closing the thread (`leave`).
   The readers report what they can draw, each for as long as it stands: the page's
   primary reader as it takes the place (`attachPrimary`, presentation.js), and the
   margin's card (`supplyCard`, `MarginCard`), which supplies physical opening,
   placement proof, current focus node and target accompaniment and owns no
   destination policy. A command retains its original intent through placement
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
   Addressed part and focus are independent. Materializing a thread question asks
   for its message part without focus; a native editing continuation asks for the
   reply part without focus.
   A focused primary arrival uses page travel's ordinary arrival, which clears a
   surface covering the native reader before disclosure, focus and placement. A
   travelling arrival captures its return place before it releases held content,
   changes layout or records the opening, since the views drawing the thread change
   as it does. It commits that place only after the destination is reached.

   Held identity is the focused Thread across shadow roots. An unheld conversation
   drawn with its page target, by the preview accompanying the target or by a widget's
   seat beside it, is the current conversation while the user is at that target,
   so every thread key reaches it from there (`threadHere`); when focus returns to the
   body, a visible accompanying preview remains the current conversation. Canonical page targets always come from anchor
   placement, independently of whichever view draws a Thread. */
import {
  Atom,
  AtomRegistry,
  Cause,
  Context,
  Effect,
  FiberSet,
  Equal,
  Layer,
  Option,
  Schema,
  Scheduler,
  Stream,
} from "/vendor/effect-ui.js";
import { aborted } from "../../base/abort.js";
import { registered } from "../../lib/effect-helpers.js";
import { syncScheduler } from "../../base/effect-runtime.js";
import { replyContext, rewriteContext, threadDraft } from "../drafts.js";
import { registerDraftHost } from "../draft-editors.js";
import { focusDestination, focused, onCurrentLocation } from "../../dom/focus.js";
import { holdCurrentLocation } from "../../dom/focus-holds.js";
import { presented } from "../../dom/geometry.js";
import { restrictUserIntent, retainUserIntent } from "../../dom/user-intent.js";
import { replyControlDestination, replyIsEditing, replyThreadKey } from "./replies.js";
import { drawn as drawnNode } from "../../dom/focus-targets.js";
import { draftThread, threadNamed, threadStateAtom } from "./state.js";
import { threadsInPanel } from "./threads-in-panel.js";
import {
  currentLocationThreadId,
  heldThread,
  openingPart,
  replyDestination,
  threadIn,
} from "./focus.js";
import { showHeld } from "./held-news.js";
import { surfaceFocusTarget } from "./surfaces.js";
import { seatedThreadsAtom, type SeatOffer } from "./outlets.js";
import { reveal } from "../../dom/widget-elements.js";
import { visibleTargetParts } from "../../readings/visible-target-parts.js";
import { renderedUnder, closestAcross } from "../../lib/shadow-tree.js";
import { deleted, editable } from "../../state/thread/model.js";
import { openMessageEditIn } from "./message-edit.js";
import { elementById } from "../../readings/passages.js";
import { alreadyShown } from "../../readings/landing-scroll.js";
import { drawnThreadId, THREAD } from "./selectors.js";
import { placedThread } from "./placement.js";
import { placeUnread } from "./anchor-placement.js";
import {
  type AtomRead,
  createStateAtom,
  readAtom,
  stateOf,
} from "../../base/state-atom.js";
import { sameFields } from "../../base/snapshot.js";
import { getService } from "../../base/document-context.js";
import { ServerClient } from "../../transport/server-client.js";
import { prepareNavigationStep } from "../history.js";
import { awaitsDrawing } from "../../readings/anchor-resolution.js";
import { tabEntry } from "../../state/storage.js";
import { leavePageModes } from "../../dom/page-modes.js";
import { savedReadingSettled } from "../../dom/keyboard/bindings.js";
import { declareKeys } from "../../dom/keyboard/outside-keys.js";
import { sayRan } from "../../dom/keyboard/key-scopes.js";
import { GO_TO_OPEN, type KeyScope } from "../../dom/keyboard/key-reading.js";
import type { NavigationStep, Arrive } from "../../dom/arrival-plan.js";
import type { UserIntent } from "../../dom/user-intent.js";
import type { Side } from "@floating-ui/dom";
import type { ReaderDestinations } from "./primary-reader.js";
import type { ThreadPlacements } from "./placement.js";

type ThreadRecord = NonNullable<ReturnType<typeof threadNamed>>;
// The tab's keys for the last two threads the user was in (`lastIn`, `before`).
// The thread the user was last in, and the one before it, which the tab keeps, since a
// revision reloads the page (`lastIn`).
const keptThread = (key: string) =>
  tabEntry({ key, schema: Schema.NullOr(Schema.String), defaultValue: () => null });
const LAST_THREAD = keptThread("lf-thread-last");
const THREAD_BEFORE = keptThread("lf-thread-before");
export type ThreadPart = "thread" | "reply" | "message" | null;
/** Where the comment box stood as Send was pressed, which the card Send opens grows from
 * (annotations/annotation-overlay/composing/floating-response.js, `frame`): its box, its
 * placement as the comment box's placement captured it, which the card's adopts
 * (annotations/annotation-overlay/comment-placement.js, `capture`, `adopt`), the width the
 * card starts at, the field it grows out of, and how far the words stood above their end.
 * A route carries it from the anchored comment box to the card. */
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
/** What the margin supplies the opening for as long as it stands (`supplyCard`): its
 *  entries, as whether a card can stand for a thread as the margin last drew it, read
 *  through `get` (`stands`), and the thread an entry stands for (`standsFor`); their
 *  geometry, as where a route lands on a part of a thread in the card (`focusTarget`)
 *  and the card accompanying the page target the user is at (`accompanied`); the
 *  opener, the margin control standing for a thread (`control`); and the card's open,
 *  which places the card for a thread, recording the opening with the reader a route
 *  asked for (`open`). */
export type MarginCard = {
  accompanied: (get: AtomRead) => Element | null;
  focusTarget: (
    id: string,
    options: { part: ThreadPart },
  ) => ReturnType<typeof surfaceFocusTarget>;
  control: (id: string) => Element | null;
  open: (
    id: string,
    options: { origin: SendFrame | null; card: boolean; reader?: ThreadReader },
  ) => ReturnType<ThreadCardOpen>;
  stands: (get: AtomRead, key: string) => boolean;
  // The thread a margin entry stands for, the one its card shows first, or null.
  standsFor: (node: Element) => string | null;
};
type PrimaryRequest = {
  part: ThreadPart;
  message: string | null;
  signal: AbortSignal;
};
/** Draws the thread the opening puts in the primary (`drawnAtom`), the promise saying
 *  when the primary has drawn it: a package's reader once its parts of the thread have
 *  drawn in the layout its view committed for it (threads.js, `PrimaryReader`). */
export type OpenPrimary = (
  key: string,
  request: PrimaryRequest,
) => void | PromiseLike<void>;
/** Which reader a route asks for (the header): the page's drawing alone, the primary
 *  alone, a card beside the passage, or, with none, the one the user's choice and the
 *  page's drawings pick. */
export type ThreadReader = "page" | "primary" | "card" | null;
/** The thread opening: the thread the user asked to open, by its key, and the reader they
 *  asked for (the header). */
type Asked = { readonly key: string; readonly reader: ThreadReader };
/** Where the open thread is drawn (the header): in the primary, a widget's seat or the
 *  margin's card; and whether Leaf placed it in the primary (`placed`), which it does
 *  only until the page can draw it. */
export type ThreadDrawn = {
  readonly key: string;
  readonly id: string;
  readonly at: "primary" | "seat" | "card";
  readonly placed: boolean;
};
/** The registered primary reader: its owner, how it opens a thread, its reader, and
 *  which threads it takes by its own choice (`takes`), which a reader that omits it does
 *  with every thread. */
export type PrimaryPresentation = {
  owner: Element;
  open: OpenPrimary;
  reader: ReaderDestinations;
  takes?: ((get: AtomRead, key: string) => boolean) | undefined;
};
/** The page's thread opening (`createThreadDestinations`), which the application makes
 *  before its owners and provides at the root, so a Layer acquires it as it is built. */
export class ThreadOpening extends Context.Service<
  ThreadOpening,
  ReturnType<typeof createThreadDestinations>
>()("leaf/ThreadOpening") {}
export function createThreadDestinations({
  placedAt = placedThread,
  placeFirst = placeUnread,
  threadIdsAt,
  scrollToThread,
  revealThread,
  arrive,
  travellingTo = () => false,
}: {
  placedAt?: (get: AtomRead, id: string) => ReturnType<ThreadPlacements["placedAt"]>;
  placeFirst?: (id: string) => void;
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
  // Whether a route travelling to the thread `id` names may still land, which lands
  // the user there itself (features/anchor-travel.js).
  travellingTo?: (id: string) => boolean;
}) {
  // The thread opening (the header): the open thread and the reader asked for, which a
  // route records as it commits to a reader (`record`) and the views that draw it change
  // as the user closes it or moves on from it (`release`, `advance`).
  const opening = createStateAtom<Asked | null>(null, { equals: sameFields });
  // The readers that report what they can draw, each registered by its supplier for as
  // long as it stands: the page's primary reader (presentation.js, `attach`) and the
  // margin's card (margin-projection.js). Each change of either is a change of the
  // reading of where the open thread is drawn (`drawnAtom`).
  const primary = createStateAtom<PrimaryPresentation | null>(null);
  const marginCard = createStateAtom<MarginCard | null>(null);
  const primaryNow = () => primary.peek();
  // The primary reader's open under way, one at a time, which a newer open or a change
  // of primary reader cancels.
  let activeOpen: AbortController | null = null;
  // `presentation` becomes the page's primary reader until what this returns gives the
  // place up; a reader taking the place cancels the open under way in the one before.
  const attachPrimary = (presentation: PrimaryPresentation) => {
    if (primary.peek())
      throw new Error("The page already has a primary Thread presentation");
    activeOpen?.abort();
    primary.set(presentation);
    return () => {
      if (primary.peek() !== presentation) return;
      activeOpen?.abort();
      primary.set(null);
    };
  };
  // The margin's card reports what it can draw for as long as the margin stands.
  const supplyCard = (supplied: MarginCard) => {
    marginCard.set(supplied);
    return () => {
      if (marginCard.peek() === supplied) marginCard.set(null);
    };
  };
  // The reading of where the open thread is drawn whose move away from the primary the
  // page has taken on (`handOn`): the primary's view of a thread the reading moves to
  // the page stands until the user has landed on the page's drawing of it, or stood
  // nowhere in it, so they are never left on nothing between the two (the header).
  const handedOn = createStateAtom<ThreadDrawn | null>(null);
  const handOn = () => handedOn.set(drawnNow());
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
    const shown = get(marginCard.atom)?.accompanied(get) ?? null;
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
  const lastIn = stateOf(LAST_THREAD);
  const before = stateOf(THREAD_BEFORE);
  const keep = (last: string, earlier: string | null) => {
    lastIn.set(last);
    before.set(earlier);
  };
  const followLast = () =>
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
  // through its passage or a row of Threads, so it has no touch row: opening the Leaf icon's
  // menu takes the user out of the thread, so a menu row could only reopen it.
  const declareReturnKeys = () =>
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
        const name = returnName(
          currentLocationThreadId(),
          lastIn.peek(),
          before.peek(),
        );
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
    const presentation = primaryNow();
    // The primary's view of a thread the reading has moved to the page, which stands
    // until the user lands there (`handedOn`), is no destination.
    const now = drawnNow();
    const moved = now?.key === thread?.key && now?.at !== "primary";
    const primary =
      !page && !moved && thread && presentation?.owner.isConnected
        ? presentation.reader.destination(thread, addressedPart(thread, id, part))
        : null;
    const candidates = [
      primary,
      surfaceFocusTarget(readAtom, id, { part }),
      marginCard.peek()?.focusTarget(id, { part }),
    ].filter((candidate) => candidate != null);
    return candidates.find(presented) ?? candidates[0] ?? null;
  };

  // What `onPage` returns where nothing on the page shows the thread.
  const DECLINED = Symbol("declined");

  type OpenThreadOptions = {
    part?: "thread" | "reply" | "message" | null;
    focus?: boolean;
    travel?: boolean;
    history?: boolean;
    scroll?: boolean;
    intent?: ReturnType<typeof retainUserIntent>;
    origin?: SendFrame | null;
    reader?: ThreadReader | "standing";
  };
  // Whether the primary takes the thread `key` names by its own choice, as the floating
  // panel takes every thread once the user has chosen it, and a package's reader every
  // thread it is asked for. Which reader is primary is read as it stands.
  const primaryTakes = (get: AtomRead, key: string) => {
    const presentation = get(primary.atom);
    return Boolean(presentation && (presentation.takes?.(get, key) ?? true));
  };
  // Where the open thread is drawn (the header), from the opening and what the page
  // reports it can draw: the primary, where the user asked for it there or it takes the
  // thread by its own choice; else the seat a widget draws it in; else the margin's
  // card, where one can stand for it; else the primary, as Leaf's placement (`placed`),
  // which ends once the page can draw the thread. Every view of a thread draws the
  // thread this names for it.
  const drawnAtom = Atom.make((get): ThreadDrawn | null => {
    const asked = get(opening.atom);
    const thread = asked && threadNamed(asked.key, get(threadStateAtom));
    if (!asked || !thread) return null;
    const { key, id } = thread;
    const hasPrimary = get(primary.atom) !== null;
    if (
      hasPrimary &&
      (asked.reader === "primary" || (asked.reader === null && primaryTakes(get, key)))
    )
      return { key, id, at: "primary", placed: false };
    if (get(seatedThreadsAtom).has(id)) return { key, id, at: "seat", placed: false };
    if (get(marginCard.atom)?.stands(get, key)) return { key, id, at: "card", placed: false };
    return hasPrimary ? { key, id, at: "primary", placed: true } : null;
  }).pipe(Atom.withEquality(sameFields));
  const drawn = (get: AtomRead) => get(drawnAtom);
  // The reading as it stands, which a route reads at each of its steps.
  const drawnNow = () => readAtom(drawnAtom);
  // A route records the opening as it commits to a reader (the header): the reader it
  // asked for, where one that names none asks for the primary that takes the thread by
  // its own choice. A route that asks for the primary or for no reader, to the thread
  // the primary draws, as Resume writing or a walk to a question in it does, leaves the
  // reason the primary draws it.
  const record = (id: string, reader: ThreadReader) => {
    const thread = threadNamed(id, readAtom(threadStateAtom));
    if (!thread) return;
    const now = drawnNow();
    if (
      (reader === null || reader === "primary") &&
      now?.key === thread.key &&
      now.at === "primary"
    )
      return;
    const asked =
      reader === null && primaryTakes(readAtom, thread.key) ? "primary" : reader;
    opening.set({ key: thread.key, reader: asked });
  };
  // A view the user closed lets go of the thread it drew, which closes it, unless a
  // route has opened another meanwhile.
  const release = (key: string) => {
    if (opening.peek()?.key === key) opening.set(null);
  };
  // The primary's view the user closes lets go of the thread `key` it draws: one the
  // reading puts in the primary closes (`release`); one the reading has moved to the page
  // stays open there, and the view stops standing for the move (`handOn`).
  const leave = (key: string) => {
    const now = drawnNow();
    if (now?.key === key && now.at !== "primary") handOn();
    else release(key);
  };
  // The reader of the view that shows the thread now (`reader: "standing"`).
  const standingReader = (id: string): ThreadReader => {
    const shown = threadFocusTarget(id, { part: "thread" });
    const presentation = primaryNow();
    return !shown || !presented(shown)
      ? null
      : presentation?.owner.isConnected && renderedUnder(shown, presentation.owner)
        ? "primary"
        : "card";
  };
  async function openPageThread(id: string, options: OpenThreadOptions = {}) {
    const { intent = retainUserIntent(), reader = null } = options;
    if (!intent()) return null;
    // A route to a thread placement has yet to read, as one a send started in this
    // task, has it placed first, where the page stands (anchor-placement.js).
    placeFirst(id);
    const asked = reader === "standing" ? standingReader(id) : reader;
    return route(id, { ...options, intent, reader: asked });
  }
  async function route(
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
    }: OpenThreadOptions & { reader?: ThreadReader } = {},
  ) {
    if (!intent()) return null;
    part ??= openingPart();
    const seatedPart = part;
    // The page's drawing of the thread in the outlet a widget seats it in, as it stands.
    const seated = () => surfaceFocusTarget(readAtom, id, { part: seatedPart });
    const page = reader === "page";
    const card = reader === "card";
    // A navigation step moves the page, so a destination that may move no scroller takes none.
    const navigationStep = travel && scroll;
    // The return place, read before any reader is asked (the header).
    const departure = navigationStep && history ? prepareNavigationStep() : null;
    const standing = primaryNow();
    const selected = standing?.owner.isConnected ? standing : null;
    const thread = threadNamed(id, readAtom(threadStateAtom));
    const primary = selected && thread ? { selected, thread } : null;
    if (selected && !primary) return null;
    // The reader the page's drawing records (the header): a route to the page alone
    // that the page draws asks for the page's drawing, as one to a card does, so a
    // window narrowing past cards gives the thread to the primary as Leaf's placement.
    const pageReader: ThreadReader = page ? "card" : reader;
    // A seat a widget draws the thread in holds it as long as the widget draws it, and
    // has no close of its own, so the opening ends once the route has moved the thread
    // there (`release`): a seat that later stops drawing it, once the user has moved on,
    // gives it to no other view (the header).
    const seatTakes = () => {
      if (thread) release(thread.key);
    };
    // Whether the thread is on a part its widget hasn't drawn, or has drawn where the
    // page doesn't show it, as in a file the user closed or a line a diff's search
    // hides, so travel has the widget show the part (`onPage`, `inPrimary`).
    const partUndrawn = () => {
      const anchor = threadNamed(id, readAtom(threadStateAtom))?.anchor;
      const placement = placedAt(readAtom, id);
      return Boolean(
        placement &&
        (anchor?.datum || anchor?.part) &&
        (awaitsDrawing(anchor, placement) || !placeDrawn(readAtom, id)),
      );
    };
    // The registered primary reader, which the opening now puts the thread in: the route
    // records it, so the primary draws it, and lands the user there.
    function inPrimary({ selected, thread }: NonNullable<typeof primary>) {
      activeOpen?.abort();
      const abort = new AbortController();
      activeOpen = abort;
      const ended = () => {
        if (activeOpen === abort) activeOpen = null;
      };
      const cancelled = aborted(abort.signal);
      const whileCurrent = <T>(work: T | PromiseLike<T>) =>
        Promise.race([work, cancelled]);
      // The reading still puts the thread in this primary: one it moved to the page
      // while the primary opened it lands no one here (`carry`).
      const mayPresent = () => {
        const now = drawnNow();
        return (
          !abort.signal.aborted &&
          primaryNow() === selected &&
          selected.owner.isConnected &&
          now?.key === thread.key &&
          now.at === "primary" &&
          (focus === false ? intent.available() : intent())
        );
      };
      const request = { ...addressedPart(thread, id, part), signal: abort.signal };
      const arriving = restrictUserIntent(intent, mayPresent);
      record(id, reader);
      let result: ReturnType<OpenPrimary>;
      try {
        result = selected.open(thread.key, request);
      } catch (error) {
        ended();
        throw error;
      }
      // A route that travels brings the passage into view after the reader's view
      // (below); the widget starts drawing its part in the gesture's own task, as on
      // the page (`onPage`), so a search that hid it gives way to this gesture rather
      // than to a wait after it. A thread Leaf placed in the primary goes back to the
      // page once the page draws it (`drawnAtom`), so its part is drawn only after the
      // user lands in the reader's view, which hands that return the reply they are
      // writing.
      if (navigationStep && !drawnNow()?.placed && partUndrawn())
        void revealThread(id, intent);
      const ready =
        result && typeof result === "object" && "then" in result ? result : null;
      return taken(ready).finally(ended);
      // The reader takes the thread: its layout, then its drawing of it.
      async function taken(ready: PromiseLike<void> | null) {
        if (ready) await whileCurrent(ready);
        if (!mayPresent()) return null;
        const destination = selected.reader.destination(thread, request);
        if (destination === null) return null;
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
              const current = selected.reader.destination(thread, request);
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
        return selected.reader.destination(thread, request);
      }
    }
    // The page's own drawings of the thread: its outlet or seat, a preview. Its
    // arrival lands there, never on the primary's view (`threadFocusTarget`'s `page`).
    async function onPage() {
      const preview = marginCard.peek();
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
      // which it draws in the flush this starts.
      if (part === "message") showHeld(id);
      const openSurface = async () => {
        // A passive continuation keeps the reader's chosen file, tab or disclosure.
        // Its hidden outlet cannot be the route without revealing that subject again.
        const surface = seated();
        if (!scroll && (!surface || !presented(surface))) return DECLINED;
        record(id, pageReader);
        try {
          return await inSeat(surface);
        } finally {
          seatTakes();
        }
      };
      // The route into the seat, once the opening names it there.
      const inSeat = async (surface: Element | null) => {
        if (navigationStep) {
          // Travel lands on the thread's place, so a disclosure holding the drawing
          // closed there, as a seat's Resolved disclosure holds a resolved thread,
          // opens first.
          if (surface) await reveal(surface, intent).ready;
          if (!mayPresent()) return null;
          if (!(await scrollToThread(id, { part, focus, intent, departure })))
            return null;
        } else if (focus === false) {
          if (scroll) await reveal(seated(), intent).ready;
          if (!mayPresent()) return null;
        } else if (
          !(await arrive(
            () => {
              const current = seated();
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
        handOn();
        return seated();
      };
      // A seat placement gives the thread draws it in a task after the reading that
      // gives it, as after the send that started it (`seatDraws`).
      if (!seated() && runSeat) {
        await runSeat(seatDraws(thread?.id ?? id, "thread"));
        if (!mayPresent()) return null;
      }
      if (seated()) return openSurface();
      // The card shows the thread the opening puts in it, which it records as it opens
      // (`preview.open`).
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
        let opened: ReturnType<MarginCard["open"]> = null;
        const arrived = await scrollToThread(id, {
          part,
          focus,
          intent,
          departure,
          open: () => {
            opened = preview.open(id, { origin, card, reader: pageReader });
            return opened;
          },
        });
        if (!opened) return mayPresent() ? DECLINED : null;
        if (!arrived) return null;
        handOn();
        return threadFocusTarget(id, { part, page: true });
      }
      const place = preview && !navigationStep ? threadTarget(readAtom, id) : null;
      if (place && scroll && !placeDrawn(readAtom, id)) {
        await reveal(place, intent).ready;
        if (!mayPresent()) return null;
      }
      const invocation: { opened: ReturnType<MarginCard["open"]> } = {
        opened: null,
      };
      if (preview && (!place || placeDrawn(readAtom, id)))
        intent.handoff(() => {
          invocation.opened = preview.open(id, { origin, card, reader: pageReader });
        });
      const opened = invocation.opened;
      if (opened) {
        if (navigationStep) {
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
          // The primary's view of the thread a route to the page alone moves stands
          // until the user has left it (`handedOn`), so focus moves to the
          // page's drawing before that view goes, and the panel keeps the thread where
          // the card cannot place.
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
        }
        handOn();
        return threadFocusTarget(id, { part, page: true });
      }
      return DECLINED;
    }

    if (reader === "primary") return primary ? inPrimary(primary) : null;
    // The primary is asked first where it takes the thread by its own choice, or already
    // draws it, as Resume writing or a walk to a question in it finds it (`record`). A
    // route to the page alone or to a card skips it.
    const now = drawnNow();
    const first =
      primary &&
      !page &&
      !card &&
      (primaryTakes(readAtom, primary.thread.key) ||
        (now?.key === primary.thread.key && now.at === "primary"))
        ? await inPrimary(primary)
        : DECLINED;
    if (first !== DECLINED) return first;
    const shown = await onPage();
    // A route to the page alone (`reader: "page"`), as Show on page is, draws the
    // thread on the page; once the user has landed there, the primary's view of it goes
    // (`handOn`), handing on the reply being written there.
    // Where the page shows the thread's place but draws no view of it, as a phone-width
    // window does (margin-projection.js), a route that travels brings that
    // place into view and lands on the margin control standing for the thread, whose
    // focus traces the place (`refreshHighlight`) after a pointer's press as after a
    // key's, and from which a tap or Enter opens the thread again; with no margin, on the
    // place itself, its current target. The thread then closes, keeping a reply's words
    // as a close does (`release`), so a window widening later opens no card for it.
    // Bringing the place into view can draw a view of the thread there after all, as a
    // widget's seat does once the file holding its line loads, replacing the control
    // that stood for it: the route lands in that seat, as on a wide window, at every
    // width.
    if (page) {
      if (shown && shown !== DECLINED) return shown;
      if (!shown || !navigationStep || !placeDrawn(readAtom, id)) return null;
      const control = focus ? (marginCard.peek()?.control(id) ?? null) : null;
      const arrived = await scrollToThread(id, {
        part: null,
        focus: focus && !control,
        intent,
        departure,
      });
      if (!arrived) return null;
      if (focus && seated()) {
        record(id, pageReader);
        try {
          const landed = await arrive(
            () => {
              const current = seated();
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
          if (!landed) return null;
          handOn();
          return seated();
        } finally {
          seatTakes();
        }
      }
      if (!control) {
        if (thread) release(thread.key);
        return threadTarget(readAtom, id);
      }
      intent.handoff(() => {
        focusDestination(control, "move");
        if (thread) release(thread.key);
      });
      return control;
    }
    if (shown !== DECLINED) return shown;
    // Nothing on the page shows the thread, so the primary takes it as the last resort,
    // which the opening records as Leaf's placement there (`drawnAtom`).
    return primary ? inPrimary(primary) : null;
  }

  // Resolve's step to the next thread at a passage moves the opening on to that thread
  // with the reader the user asked for (annotations/annotation-overlay/margin-place.js).
  const advance = (from: string, to: string) => {
    const asked = opening.peek();
    if (asked?.key === from) opening.set({ key: to, reader: asked.reader });
  };

  // Where the user stands on a thread, or stood in a place a draw took away
  // (`holdCurrentLocation`): in its reply box, on Send among its controls, which names
  // the reply even once a draw has taken it out of the box; on a drawing of it, or on a
  // margin entry standing for it, which is the thread's as the card it opens is; or
  // elsewhere, writing its reply (`replyIsEditing`).
  type UserOn =
    | {
        part: "reply";
        node: Element;
        control: ReturnType<typeof replyControlDestination>;
      }
    | { part: "thread"; node: Element }
    | { part: "writing" };
  type Standing = Exclude<UserOn, { part: "writing" }>;
  // Whether `name`, any name of a thread, its id before or after the log's answer
  // included, names the thread keyed `key`.
  const namesKey = (name: string | null | undefined, key: string) =>
    name != null && threadNamed(name, readAtom(threadStateAtom))?.key === key;
  const drawsThread = (node: Element, key: string) =>
    namesKey(drawnThreadId(threadIn(node)), key);
  const userOn = ({ key }: { key: string }): UserOn | null => {
    const node = holdCurrentLocation()?.node ?? null;
    if (node && replyThreadKey(node) === key)
      return { part: "reply", node, control: replyControlDestination(node) };
    if (
      node &&
      (drawsThread(node, key) || namesKey(marginCard.peek()?.standsFor(node), key))
    )
      return { part: "thread", node };
    return replyIsEditing(readAtom, key) ? { part: "writing" } : null;
  };
  // A seat taking a thread draws it in a later task than the reading that gives it:
  // this waits while a seat takes the thread `id` and hasn't drawn it.
  const seatDraws = (id: string, part: Standing["part"]) =>
    Stream.runForEachWhile(
      Atom.toStream(
        Atom.make(
          (get) =>
            get(seatedThreadsAtom).has(id) &&
            surfaceFocusTarget(get, id, { part }) === null,
        ),
      ),
      (undrawn) => Effect.succeed(undrawn),
    );
  // The user lands in the page's drawing of the thread on the part they stood on: on the
  // counterpart of the reply control (replies.js, `replyControlDestination`), else the
  // box or the thread, brought into view where `shows`.
  const landIn = (
    id: string,
    on: Standing,
    shows: boolean,
    intent: ReturnType<typeof retainUserIntent>,
  ) =>
    Effect.promise(() =>
      arrive(
        () => {
          const part = threadFocusTarget(id, { part: on.part, page: true });
          const thread =
            on.part === "reply" && on.control && part
              ? closestAcross(part, THREAD)
              : null;
          const at = (thread && on.part === "reply" && on.control?.(thread)) || part;
          return (
            at && {
              where: at,
              focus: at,
              scroll: shows ? [{ at, block: "nearest" as const }] : [],
            }
          );
        },
        { intent },
      ),
    );
  // Leaf moving the open thread into or out of the primary, or from the margin's card
  // into a seat, as a window crossing the card breakpoint, a thread reopened or a seat a
  // widget comes to draw does (the header), moves no one. The view the reading now puts
  // the thread in draws it: the primary by itself, the card at the place the margin
  // gives it (`preview.open`), a seat once it draws it. A user who stood in the thread
  // or on a margin entry standing for it, or whom a draw dropped from it, then lands on
  // the same part there (`landIn`), its reply box with the editor's words, caret and
  // undo history (records/editor-sessions.js) or the thread, and every scroller stays
  // still, but for a seat taking the thread from a card, which comes into view; only
  // then does the primary's view of a thread moved to the page go (`handedOn`). A route
  // moves the thread itself, as it records a new opening, and lands the user there; this
  // follows a reading that moves under the same opening, the latest move winning over
  // one still waiting on its view.
  const carry = (drawn: ThreadDrawn, from: ThreadDrawn["at"]) =>
    Effect.gen(function* () {
      const user = userOn(drawn);
      const on = user && user.part !== "writing" ? user : null;
      const intent = retainUserIntent();
      if (drawn.at === "primary") {
        if (on)
          yield* Effect.promise(() =>
            route(drawn.id, {
              part: on.part,
              travel: false,
              scroll: false,
              intent,
              reader: "primary",
            }),
          );
        return;
      }
      if (drawn.at === "card") {
        const opened = marginCard.peek()?.open(drawn.id, { origin: null, card: true });
        if (!opened || !(yield* Effect.promise(async () => opened.presented))) return;
      } else if (on) yield* seatDraws(drawn.id, on.part);
      // A seat taking the thread from a card stands where the page puts it, which may
      // be out of the window, as a line far down its diff; a move out of the primary
      // moves no scroller.
      const shows = drawn.at === "seat" && from === "card";
      if (on && !(yield* landIn(drawn.id, on, shows, intent))) return;
      handOn();
      // The seat holds the thread from here, as a route into one leaves it (`seatTakes`).
      if (drawn.at === "seat") release(drawn.key);
    });
  // A seat taking or letting go of a thread `carry` isn't moving, as one a route put in
  // a seat (`seatTakes`), one standing for itself in the margin, or the open thread a
  // seat draws beside the primary's view of it, moves a user who stood on it anywhere
  // but in a view still drawing it: one the draw took from their place in it, or one on
  // a margin entry standing for it. They go on with it as a route there without travel
  // takes them (the header): into the seat that takes it, once it draws it, brought into
  // view (`landIn`); else a user in its reply goes on in the box where the thread stands
  // now, as the panel's view of it, or where the choice puts it, on the same control,
  // with the editor's words, caret and undo history (focus.js, `replyDestination`), and
  // a user on the thread goes on with it on the page, as Show on page takes it. A reply
  // the user was writing elsewhere goes on in the box of the view a seat's letting go
  // opens, which takes no focus. A travel
  // to the thread lands the user itself (`travellingTo`), and a user who has gone on to
  // another drawn node since stays there.
  type Seats = ReadonlyMap<string, SeatOffer>;
  const sameSeat = (a: SeatOffer | undefined, b: SeatOffer | undefined) =>
    a?.outlet === b?.outlet && a?.datum === b?.datum;
  type Work = Effect.Effect<void, never, AtomRegistry.AtomRegistry>;
  const goOn = (thread: ThreadRecord, on: UserOn, seated: boolean): Work =>
    Effect.gen(function* () {
      if (on.part === "writing") {
        yield* Effect.promise(() =>
          route(thread.id, {
            part: "reply",
            focus: false,
            travel: false,
            scroll: false,
          }),
        );
        return;
      }
      const intent = retainUserIntent({ source: on.node });
      if (travellingTo(thread.id)) return;
      const at = focused(readAtom);
      if (at && at !== document.body && at !== on.node && drawnNode(at)) return;
      if (seated) {
        yield* seatDraws(thread.id, on.part);
        yield* landIn(thread.id, on, true, intent);
      } else if (on.part === "reply")
        yield* Effect.promise(() =>
          replyDestination(
            thread.id,
            (id, options) =>
              openPageThread(id, { ...options, travel: false, reader: "standing" }),
            intent,
            on.control ? { destination: on.control } : {},
          ),
        );
      else
        yield* Effect.promise(() =>
          openPageThread(thread.id, {
            part: "thread",
            reader: "page",
            travel: false,
            scroll: false,
            intent,
          }),
        );
    });
  // Of the threads whose seats changed, the one the user stood on goes on first; a reply written elsewhere goes on only where no such user
  // does, and needs nothing where a seat takes its thread, which draws its box.
  // A seat holds a thread by its key, which the log's answer to a thread the user
  // started doesn't change, so that answer moves it nowhere.
  const seatsByThread = (seats: Seats) => {
    const threads = readAtom(threadStateAtom);
    const held = new Map<string, { thread: ThreadRecord; offer: SeatOffer }>();
    for (const [id, offer] of seats) {
      const thread = threadNamed(id, threads);
      if (thread) held.set(thread.key, { thread, offer });
    }
    return held;
  };
  const seatWork = (was: Seats, now: Seats, carried: string | null): Work | null => {
    const before = seatsByThread(was);
    const after = seatsByThread(now);
    let writing: Work | null = null;
    for (const key of new Set([...before.keys(), ...after.keys()])) {
      const seat = after.get(key);
      const left = before.get(key);
      if (key === carried || sameSeat(left?.offer, seat?.offer)) continue;
      const thread = (seat ?? left)!.thread;
      const on = userOn(thread);
      if (on?.part === "writing") {
        if (!seat) writing ??= goOn(thread, on, false);
      } else if (on && !(on.node.isConnected && drawsThread(on.node, key)))
        return goOn(thread, on, Boolean(seat));
    }
    return writing;
  };

  // What the user asked for, the opening and where they chose threads to open, where the
  // open thread is drawn, and the threads seats draw. A change of where the open thread
  // is drawn under the same request, into or out of the primary or into a seat, is a
  // move Leaf makes (`leafMove`), which `carry` follows; a press that chooses where
  // threads open, as the card's Open in panel, moves its thread by a route of its own
  // (threads-in-panel.js). A seat taking or letting go of another thread, or of the open
  // thread beside where it is drawn, is followed by `seatWork`.
  type Reading = {
    asked: Asked | null;
    chosen: boolean;
    drawn: ThreadDrawn | null;
    seats: Seats;
  };
  const readingAtom = Atom.make((get): Reading => ({
    asked: get(opening.atom),
    chosen: threadsInPanel(get),
    drawn: get(drawnAtom),
    seats: get(seatedThreadsAtom),
  })).pipe(Atom.withEquality<Reading>(sameFields));
  const leafMove = (before: Reading, { drawn }: Reading) =>
    drawn !== null &&
    before.drawn?.key === drawn.key &&
    before.drawn.at !== drawn.at &&
    (before.drawn.at === "primary" || drawn.at === "primary" || drawn.at === "seat")
      ? { drawn, from: before.drawn.at }
      : null;
  // The work a change of the reading asks for: a move Leaf makes of the open thread and
  // the user going on with a thread a seat took or let go of, which one change can bring
  // together; none for a change of the request, which ends the work under way; and
  // nothing at all, leaving that work be, for seats moving no thread the user is on.
  const workFor = ([before, now]: readonly [
    Option.Option<Reading>,
    Reading,
  ]): Work | null => {
    if (Option.isNone(before)) return null;
    const was = before.value;
    if (was.asked !== now.asked || was.chosen !== now.chosen) return Effect.void;
    const move = leafMove(was, now);
    const seats = seatWork(was.seats, now.seats, move?.drawn.key ?? null);
    if (was.drawn === now.drawn && !seats) return null;
    return Effect.all(
      [move ? carry(move.drawn, move.from) : Effect.void, seats ?? Effect.void],
      {
        concurrency: "unbounded",
        discard: true,
      },
    );
  };
  // What runs a wait of the layer's from a route (`seatDraws`), once the layer stands.
  let runSeat:
    | (<A>(wait: Effect.Effect<A, never, AtomRegistry.AtomRegistry>) => Promise<A>)
    | null = null;
  const layer = Layer.effectDiscard(
    Effect.gen(function* () {
      // The last thread the user was in, and Go-to's way back to it.
      yield* registered(followLast);
      yield* registered(declareReturnKeys);
      runSeat = yield* FiberSet.makeRuntimePromise<AtomRegistry.AtomRegistry>();
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          runSeat = null;
        }),
      );
    }),
  ).pipe(
    Layer.merge(
      Layer.effectDiscard(
        Atom.toStream(readingAtom).pipe(
          Stream.zipWithPrevious,
          Stream.map(workFor),
          Stream.filter((work) => work !== null),
          // Every change of the opening ends work still waiting on its view, and so does
          // the user going on with another thread.
          Stream.switchMap((work) =>
            Stream.fromEffect(
              work.pipe(
                Effect.catchCause((cause) =>
                  Effect.sync(() => {
                    if (!Cause.hasInterruptsOnly(cause))
                      getService(ServerClient).reportPageError(
                        Cause.squash(cause),
                        "Carrying a thread failed",
                      );
                  }),
                ),
              ),
            ),
          ),
          Stream.runDrain,
          Effect.forkScoped({ startImmediately: true }),
        ),
      ),
    ),
    // On Effect UI's sync Scheduler, as the seats' is (host/widget-seat.js,
    // `seatLayer`): a seat that lets go of a thread the user writes in takes their box in
    // the draw that moved it, and they go on in the card or the panel in that task, so
    // no task finds them on the page with their words off the screen.
    Layer.provide(Layer.succeed(Scheduler.Scheduler, syncScheduler)),
  );

  // Show in message and Undo put the user on the element itself, without a Back
  // step. Open the owning message without focusing it, then let arrival reveal
  // the element in that drawing. A page element already in sight after reveal,
  // as on the deck card Undo brought back, stays where it stands.
  async function showElement(
    { id, message }: { id: string; message?: string },
    intent: ReturnType<typeof retainUserIntent>,
  ) {
    const scope = message
      ? await openPageThread(message, {
          part: "message",
          focus: false,
          travel: false,
          intent,
        })
      : document;
    if (!scope) return false;
    return arrive(
      () => {
        const where = elementById(id, scope);
        return where?.isConnected
          ? {
              where,
              focus: where,
              scroll: message
                ? [{ at: where, block: "nearest" }]
                : [
                    {
                      at: where,
                      block: "start",
                      when: () => !alreadyShown(where, { block: "start" }),
                    },
                  ],
            }
          : null;
      },
      { intent },
    );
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
    layer,
    drawn,
    attachPrimary,
    supplyCard,
    // The owner of the reader that is primary now, read through `get`.
    primaryOwner: (get: AtomRead) => get(primary.atom)?.owner ?? null,
    // Whether the primary still draws the thread the reading has moved to the page,
    // which it does until the user has landed there (`handedOn`).
    handedOn: (get: AtomRead) => get(handedOn.atom),
    record,
    release,
    leave,
    advance,
    openPageThread,
    showElement,
    // Whether the page shows the thread `key` names, or at least its place, so a route
    // to the page alone has somewhere to go: false for a thread whose passage no longer
    // resolves, and for one Leaf placed in the primary while the page draws its place
    // nowhere. A view reads it through `get`, and follows the threads, the opening and
    // where it is drawn; which reader is primary, and whether a place draws anything,
    // are read as they stand.
    showsOnPage: (get: AtomRead, key: string) => {
      const thread = threadNamed(key, get(threadStateAtom));
      if (!thread) return true;
      const at = get(drawnAtom);
      return at?.key === thread.key && at.placed
        ? placeDrawn(get, thread.id)
        : threadTarget(get, thread.id) !== null;
    },
    threadFocusTarget,
    threadHere,
    threadAtCurrentLocation,
    threadTarget,
  };
}
