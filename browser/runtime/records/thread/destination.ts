/* The thread opening: where a thread opens, where the open thread is drawn, and held
   identity.

   Where a thread about a passage opens is the user's choice (threads-in-panel.js):
   beside its passage, as a card, until they choose the floating panel with a card's
   Open in panel, and in the panel until its Show on page chooses cards again. Every
   route that names no reader follows the choice: `t` and Shift+t, a press on a
   passage's mark, a row of the panel's lists, the next stop a Resolve in a walk goes on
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
   traveling, or one that lands nowhere, leaves the open thread as it was. A route
   that names none asks for the primary where the primary takes the thread by its own
   choice (`takes`), as the floating panel takes every thread once the user has chosen
   it, and otherwise for no reader. A route asking for the primary or for no reader, to
   the thread the primary draws, as Resume writing or a walk to a question in it does,
   leaves the reason the primary draws it. The views that draw a thread change the
   opening only by the user's acts on it: closing the card or the panel's view of the
   thread closes it (`release`), as does a widget putting away the reader that shows it
   (`closeIn`), and a card that accompanies the target the user
   arrives at opens it as a card asked for (margin-projection.js, `accompany`). As the
   margin lets go of the card's thread, the opening chooses whether it stays open,
   closes, or steps on to the next thread at its place, as after Resolve (`leaveMargin`).

   Where the open thread is drawn is one reading of the opening and of what the page
   reports it can draw (`drawnAtom`), which every view of the thread draws from: the
   primary, where the user asked for it there or the primary takes it by its own
   choice; else the seat a widget draws it in (outlets.js); else the margin's card,
   where one can stand for it (margin-projection.js, `stands`); else the primary as the
   last resort, Leaf's placement (`placed`). A seat holds its thread as long as its
   widget draws it and has no close of its own, so the opening ends once a route or a
   move of Leaf's has put the thread in a seat: a seat that stops drawing
   it after the user has moved on gives it to no other view. These are the placements Leaf forces,
   whatever the user chose: a resolved thread holding no draft, which no card draws; one
   whose passage the page doesn't draw; and every thread about a passage on a
   phone-width window, where no margin card stands (margin-projection.js, the user's
   choice). A thread about the whole page always opens in the panel. A thread Leaf
   placed goes back to the page once the page can draw it, as when a wider window holds
   cards, shows the passage a narrow one hid, or the thread reopens. Where the user is in
   the primary then, it stays there until they ask for it on the page. The exception is a
   thread whose words a revision cut: once a reply gives it words on the page, it goes
   beside them and takes the user along, unless they are writing. Until that reply, a card
   open on such a thread stays by the element it stood by, if the revision kept it
   (`cardStandsBy`). A card that can no longer stand its thread, as on a window narrowing
   past cards, leaves it to the primary, and a user in it goes along
   (features/thread-routes.js, passive moves). The primary's `open(key, request)` draws
   the thread the reading puts in it.

   One thread stands open at a time, since one opening names it: a card shows only the
   thread the reading puts in it, and the panel's view only the thread the reading puts
   in the primary, so a `t` walk doesn't leave the panel's thread open under a card. The
   user chose this. A navigation of the user's can hide the passage of the thread they
   are leaving, as `t` to a thread in another tab does. Until it ends, Leaf places no
   thread in the primary, and the one they are leaving stays where it was drawn
   (`reportTravel`). A navigation that lands on no thread, as a step of the page's search
   does, then closes a card's thread whose passage it hid (`leaveCard`), rather than
   leaving the primary to take it. The primary's view of a thread the reading moves to the page stands
   until the user has landed on the page's drawing of it (`handedOn`), so they
   are never left on nothing between the two, and the panel keeps the thread where the
   card cannot place; no route lands on that view meanwhile (`threadFocusTarget`). The
   user closing that view lets the move finish without closing the thread (`leave`).
   The readers report what they can draw, each for as long as it stands: the page's
   primary thread view as it takes the place (`attachPrimary`), and the
   margin's card (`supplyCard`, `MarginCard`), which supplies physical opening,
   placement proof, current focus node and target accompaniment and owns no
   destination policy.

   Anchor travel, above this, is the one owner of every route to a thread and of the
   user's place as the reading moves a thread (features/anchor-travel.js,
   features/thread-routes.js). This module only says where a thread opens and where it
   is drawn, and changes the opening by the acts the routes and views call. A revision
   leaves the opening as it stands: it changes what the readers report, and travel
   carries a user who was in the thread to where it is drawn now, from the anchors the
   log serves (anchor-placement.js, `placeAgain`). A revision can move the open thread's
   passage into a closed box that it then opens for the user, so until it has put them
   back, the thread stays where it was drawn, as in a navigation (`reportRevision`).

   Held identity is the focused Thread across shadow roots. An unheld conversation
   drawn with its page target, by the preview accompanying the target or by a widget's
   seat beside it, is the current conversation while the user is at that target,
   so every thread key reaches it from there (`threadHere`); when focus returns to the
   body, a visible accompanying preview remains the current conversation. Canonical page targets always come from anchor
   placement, independently of whichever view draws a Thread. */
import { Atom, Effect, Layer, Option, Schema } from "/vendor/effect.js";
import { registered } from "../../lib/effect-helpers.js";
import { isLocationWithin, focused, onLocationChange } from "../../dom/focus.js";
import { presented } from "../../dom/geometry.js";
import { ThreadDestinations } from "../app-services.js";
import { draftsAtom } from "../drafts.js";
import { draftedThreads, threadNamed, threadStateAtom } from "./state.js";
import { threadsInPanel } from "./threads-in-panel.js";
import { currentLocationThreadId, heldThread, threadIn } from "./focus.js";
import { surfaceFocusTarget } from "./surfaces.js";
import { outletThreadsAtom, type CardsOffer } from "./outlets.js";
import { replyIsEditing } from "./replies.js";
import { writingAt } from "../editor-sessions.js";
import { awaitsDrawing } from "../../readings/anchor-resolution.js";
import { visibleTargetParts } from "../../readings/visible-target-parts.js";
import { TEXT_FIELD } from "../../dom/control-selectors.js";
import { followDrawn } from "../../readings/passages.js";
import { renderedUnder, treesUnder } from "../../shared/shadow-tree.js";
import { drawnThreadId } from "./selectors.js";
import { placedThread } from "./placement.js";
import { AnchorPlacement } from "./anchor-placement.js";
import {
  type AtomRead,
  createStateAtom,
  readAtom,
  stateOf,
} from "../../base/state-atom.js";
import { sameFields } from "../../base/snapshot.js";
import { tabEntry } from "../../state/storage.js";
import type { Side } from "@floating-ui/dom";
import type { UserIntent } from "../../dom/user-intent.js";
import type { ReaderDestinations } from "./primary-reader.js";
import type { Setting } from "../recorded-settings.js";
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
/** A card opening for a thread, whose `presented` ends once the card stands for it, with
 *  false where the thread left the card first; none where the card declined it. */
export type ThreadCardOpen = { presented: Effect.Effect<boolean> } | null;
/** What the margin supplies the opening for as long as it stands (`supplyCard`): its
 *  entries, as whether a card can stand for a thread as the margin last drew it, read
 *  through `get` (`stands`), and the thread an entry stands for (`standsFor`); their
 *  geometry, as where a route lands on a part of a thread in the card (`focusTarget`)
 *  and the card accompanying the page target the user is at (`accompanied`); the
 *  opener, the margin control standing for a thread (`control`), and the widget's
 *  `<ThreadMark />` the card hangs from where one stands for its thread, read through
 *  `get` (`openMark`); and the card's open, which places the card for a thread,
 *  recording the opening with the reader a route asked for (`open`). */
export type MarginCard = {
  accompanied: (get: AtomRead) => Element | null;
  focusTarget: (
    id: string,
    options: { part: ThreadPart },
  ) => ReturnType<typeof surfaceFocusTarget>;
  control: (id: string) => Element | null;
  open: (
    id: string,
    options: {
      origin: SendFrame | null;
      card: boolean;
      reader?: ThreadReader;
      scroll?: boolean;
    },
  ) => ThreadCardOpen;
  stands: (get: AtomRead, key: string) => boolean;
  // The element the card open on the thread `key` names stands by, or null.
  standsBy: (get: AtomRead, key: string) => Element | null;
  // The thread a margin entry stands for, the one its card shows first, or null.
  standsFor: (node: Element) => string | null;
  openMark: (get: AtomRead) => string | null;
};
type PrimaryRequest = {
  part: ThreadPart;
  message: string | null;
  signal: AbortSignal;
};
/** Draws the thread the opening puts in the primary (`drawnAtom`), the promise saying
 *  when the primary has drawn it: a package's reader once its parts of the thread have
 *  drawn in the layout its view committed for it (annotations/thread-widgets.ts, `PrimaryThreadView`). */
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
  readonly id: string;
  readonly at: "primary" | "seat" | "card";
  readonly placed: boolean;
};
/** What a route to a thread is asked (features/thread-routes.js, `openPageThread`):
 *  the part it lands on, whether it takes focus, travels, adds a Back step and moves
 *  scrollers, the intent it keeps, the frame a card grows from, and the reader. */
export type OpenThreadOptions = {
  part?: "thread" | "reply" | "message" | null;
  focus?: boolean | "visible";
  travel?: boolean;
  history?: boolean;
  scroll?: boolean;
  intent?: UserIntent;
  origin?: SendFrame | null;
  reader?: ThreadReader | "standing";
};
/** A route to the thread a name names, which anchor travel runs: it resolves with the
 *  node it landed the user on, or null where it landed nowhere. */
export type OpenThread = (
  id: string,
  options?: OpenThreadOptions,
) => Promise<Element | null>;
/** Show in message and Undo's landing on an element an agent sent in a message, or on
 *  the page (features/thread-routes.js, `showElement`). */
export type ShowElement = (
  target: {
    id: string;
    unit?: string | undefined;
    settings?: readonly Setting[];
    message?: string;
  },
  intent: UserIntent,
) => Promise<boolean>;
/** What travel follows of the opening (`moves`): the opening, whether the user chose the
 *  panel for threads, where the open thread is drawn, the primary thread view, and the threads
 *  seats draw. */
export type OpeningReading = {
  readonly asked: Asked | null;
  readonly chosen: boolean;
  readonly drawn: ThreadDrawn | null;
  readonly primary: PrimaryPresentation | null;
  readonly seats: ReadonlyMap<string, CardsOffer>;
};
/** The registered primary thread view: its owner, how it opens a thread, its reader, which
 *  threads it takes by its own choice (`takes`), which a reader that omits it does with
 *  every thread, and whether a send leaves the user in the box they wrote in (`keeps`). */
export type PrimaryPresentation = {
  owner: Element;
  open: OpenPrimary;
  reader: ReaderDestinations;
  takes?: ((get: AtomRead, key: string) => boolean) | undefined;
  keeps?: boolean | undefined;
};
// The thread opening (the header): the open thread and the reader asked for, which a
// route records as it commits to a reader (`record`), the views that draw it change as
// the user closes it (`release`), and the margin (`leaveMargin`) or a navigation
// (`leaveCard`) lets go of the card's thread. One per document.
// Each request is a new value, even one like the last (`placingAtom`).
const opening = createStateAtom<Asked | null>(null);
// The readers that report what they can draw, each registered by its supplier for as
// long as it stands: the page's primary thread view and the margin's card
// (margin-projection.js). Each change of either is a change of the
// reading of where the open thread is drawn (`drawnAtom`).
//
// One reader is the page's primary at a time: the reader a package registers while it
// stands, since the author's presentation outranks Leaf's defaults, else the floating
// panel's. The thread the panel's showed goes to the reader taking its place as the
// opening's passive moves carry it (features/thread-routes.js, `carry`).
const authored = createStateAtom<PrimaryPresentation | null>(null);
const chrome = createStateAtom<PrimaryPresentation | null>(null);
const primary = Atom.make((get) => get(authored.atom) ?? get(chrome.atom));
// A reader whose view has gone, which keeps its place until the script that took it away
// ends: one a revision draws in its stead takes the place straight from it, and the
// panel, which the same commit draws, never shows a thread for the moment between. With
// none in its stead, the thread open in it closes where its widget still stands, since the
// widget has put that view away, as Fleet does its Summary for a page. Where the widget
// has gone too, as in a revision, the thread stays open for the panel to draw.
const gone = new WeakSet<PrimaryPresentation>();
const attachIn =
  (place: typeof authored) =>
  (presentation: PrimaryPresentation): (() => void) => {
    const held = place.peek();
    if (held && !gone.has(held))
      throw new Error("The page already has a primary Thread presentation");
    place.set(presentation);
    return () => {
      gone.add(presentation);
      queueMicrotask(() => {
        if (place.peek() !== presentation) return;
        Atom.batch(() => {
          if (presentation.owner.isConnected) closeIn(presentation.owner);
          place.set(null);
        });
      });
    };
  };
/** `presentation` is a package's reader of threads, the page's primary until what this
 *  returns gives the place up. The page takes one, and refuses a second beside it. */
export const attachPrimary = attachIn(authored);
/** The same for the floating panel's reader, which is primary while no package's is. */
export const attachChromePrimary = attachIn(chrome);
/** Whether a package's reader is the page's primary now. */
export const packageReads = () => authored.peek() !== null;
const marginCard = createStateAtom<MarginCard | null>(null);
// The intent of the navigation under way, and the thread it targets if any
// (features/anchor-travel.js, `navigations`).
const travel = createStateAtom<{
  readonly intent: UserIntent;
  readonly thread: string | null;
} | null>(null);
// The user's intent while a revision being installed has yet to put them back where they
// were (features/version.js).
const revising = createStateAtom<UserIntent | null>(null);
/** The primary thread view holding the place now. */
export const primaryNow = () => readAtom(primary);
/** Whether `at` stands in a reader that keeps the user where they write as they send. */
export const keepsWriter = (get: AtomRead, at: Element | null) => {
  const reader = get(primary);
  return Boolean(at && reader?.keeps && renderedUnder(at, reader.owner));
};
/** The chat the page's threads are read in, a reader that keeps the user where they
 *  write: its widget, and the box it writes in, the last field the widget shows, after
 *  its messages and any of them being rewritten, or null while it is out of sight. Read
 *  through `get`; null where no chat stands. */
export const chatNow = (
  get: AtomRead,
): { readonly owner: Element; readonly box: Element | null } | null => {
  const reader = get(primary);
  if (!reader?.keeps) return null;
  const { owner } = reader;
  followDrawn(get, owner);
  const fields = treesUnder(owner).flatMap((tree): Element[] => [
    ...tree.querySelectorAll(TEXT_FIELD),
  ]);
  return { owner, box: fields.findLast((field) => presented(field)) ?? null };
};
/** The margin's card, where the margin stands. */
export const marginCardNow = () => marginCard.peek();
/** The margin's card reports what it can draw until what this returns lets go. */
export const supplyCard = (supplied: MarginCard) => {
  marginCard.set(supplied);
  return () => {
    if (marginCard.peek() === supplied) marginCard.set(null);
  };
};
/** The `<ThreadMark />` outlet the margin's card hangs from, which the mark reads as
 *  expanded, read through `get` (`MarginCard`, `openMark`). */
export const openMarkOutlet = (get: AtomRead) =>
  get(marginCard.atom)?.openMark(get) ?? null;
const cardStanding = Atom.family((key: string) =>
  Atom.make((get) => get(marginCard.atom)?.standsBy(get, key) ?? null),
);
/** The element the margin's card open on the thread `key` names stands by, or null, read
 *  through `get` (`MarginCard`, `standsBy`), which hears only a change of that element. */
export const cardStandsBy = (get: AtomRead, key: string) => get(cardStanding(key));
/** Whether a thread is about a passage, though the page may no longer hold its words: one
 *  of its messages was placed on some, the first or a reply. */
export const aboutPassage = (thread: Pick<ThreadRecord, "msgs"> | null | undefined) =>
  Boolean(thread?.msgs.some(({ anchor }) => anchor));
/** Travel reports the intent of a navigation as its route starts, and null as the latest
 *  one's ends. */
export const reportTravel = (intent: UserIntent | null, thread: string | null = null) =>
  travel.set(intent ? { intent, thread } : null);
/** A revision reports the user's intent as it starts to draw, and null once it has put
 *  them back where they were, or failed to. */
export const reportRevision = (intent: UserIntent | null) => revising.set(intent);
/** Whether a revision being installed has yet to put the user back, read through `get`. */
export const isRevising = (get: AtomRead) => get(revising.atom) !== null;
/** Whether a navigation to `thread` is under way, read through `get`. */
export const traveling = (get: AtomRead, thread: string) =>
  get(travel.atom)?.thread === thread;
/** The owner of the reader that is primary now, read through `get`. */
export const primaryOwner = (get: AtomRead) => get(primary)?.owner ?? null;
/** Whether the primary takes the thread `key` names by its own choice, as the floating
 *  panel takes every thread once the user has chosen it, and a package's reader every
 *  thread it is asked for. */
export const primaryTakes = (get: AtomRead, key: string) => {
  const presentation = get(primary);
  return Boolean(presentation && (presentation.takes?.(get, key) ?? true));
};
/** `lost` is whether the page has held no place for the thread since Leaf placed it in
 *  the primary. */
type Placing = {
  readonly asked: Asked | null;
  readonly drawn: ThreadDrawn | null;
  readonly lost: boolean;
};
const placedIn = (
  get: AtomRead,
  asked: Asked | null,
  last: Placing | null,
): ThreadDrawn | null => {
  const thread = asked && threadNamed(asked.key, get(threadStateAtom));
  if (!asked || !thread) return null;
  const { id } = thread;
  const owner = primaryOwner(get);
  if (
    owner &&
    (asked.reader === "primary" || (asked.reader === null && primaryTakes(get, id)))
  )
    return { id, at: "primary", placed: false };
  const at = get(outletThreadsAtom).has(id)
    ? "seat"
    : get(marginCard.atom)?.stands(get, id)
      ? "card"
      : null;
  if (at) {
    // A user in the primary as the page comes to draw the thread keeps it there, unless
    // the page had lost its place and they aren't writing.
    const stays =
      owner &&
      last?.asked === asked &&
      last.drawn?.at === "primary" &&
      (!last.drawn.placed ||
        (isLocationWithin(get, owner) && (!last.lost || writingAt(get, focused(get)))));
    return { id, at: stays ? "primary" : at, placed: false };
  }
  // A thread with no anchor has no passage a revision could still show.
  const moving =
    get(travel.atom)?.intent() || (thread.anchor && get(revising.atom)?.());
  if (last?.drawn?.id === id && moving) return last.drawn;
  return owner ? { id, at: "primary", placed: true } : null;
};
// Where the open thread is drawn (the header), kept with the request it answers, since a
// new request for the page takes the thread out of the primary the user is in.
const placingAtom = Atom.make((get): Placing => {
  const asked = get(opening.atom);
  const last = Option.getOrNull(get.self<Placing>());
  const drawn = placedIn(get, asked, last);
  const lost = Boolean(
    drawn?.placed &&
    ((last?.asked === asked && last.lost) || !placedThread(get, drawn.id)?.place),
  );
  return { asked, drawn, lost };
});
const drawnAtom = Atom.make((get) => get(placingAtom).drawn).pipe(
  Atom.withEquality(sameFields),
);
/** Where the open thread is drawn, read through `get`. */
export const drawn = (get: AtomRead) => get(drawnAtom);
/** The same as it stands, which a route reads at each of its steps. */
export const drawnNow = () => readAtom(drawnAtom);
// The reading of where the open thread is drawn whose move away from the primary the
// page has taken on (`handOn`): the primary's view of a thread the reading moves to
// the page stands until the user has landed on the page's drawing of it, or stood
// nowhere in it, so they are never left on nothing between the two (the header).
const handed = createStateAtom<ThreadDrawn | null>(null);
/** The page has taken on the move of the open thread away from the primary. */
export const handOn = () => handed.set(drawnNow());
/** The reading the primary still draws a thread for, until the user has landed on the
 *  page's drawing of it (`handOn`), read through `get`. */
export const handedOn = (get: AtomRead) => get(handed.atom);
/** A route records the opening as it commits to a reader (the header): the reader it
 *  asked for, where one that names none asks for the primary that takes the thread by
 *  its own choice. A route that asks for the primary or for no reader, to the thread
 *  the primary draws, as Resume writing or a walk to a question in it does, leaves the
 *  reason the primary draws it. */
export const record = (id: string, reader: ThreadReader) => {
  const thread = threadNamed(id, readAtom(threadStateAtom));
  if (!thread) return;
  const now = drawnNow();
  if (
    (reader === null || reader === "primary") &&
    now?.id === thread.id &&
    now.at === "primary"
  )
    return;
  const asked =
    reader === null && primaryTakes(readAtom, thread.id) ? "primary" : reader;
  opening.set({ key: thread.id, reader: asked });
};
/** A view the user closed lets go of the thread it drew, which closes it, unless a
 *  route has opened another meanwhile. */
export const release = (key: string) => {
  if (opening.peek()?.key === key) opening.set(null);
};
/** The widget `owner` has put away the reader it draws, or the conversations in it, so
 *  the thread open there closes. */
export const closeIn = (owner: Element) => {
  const now = drawnNow();
  if (now?.at === "primary" && primaryNow()?.owner === owner) release(now.id);
};
/** Closes the thread open in a package's reader, as Back to a step that showed none does. */
export const closeReader = () => {
  const now = drawnNow();
  if (now?.at === "primary" && packageReads()) release(now.id);
};
/** The primary's view the user closes lets go of the thread `key` it draws: one the
 *  reading puts in the primary closes (`release`); one the reading has moved to the
 *  page stays open there, and the view stops standing for the move (`handOn`). */
export const leave = (key: string) => {
  const now = drawnNow();
  if (now?.id === key && now.at !== "primary") handOn();
  else release(key);
};
/** The margin no longer holds the thread `key` its card stood. One a widget seats, one
 *  being written in or holding an unsent reply, and an open one where the user was in its card (`inCard`), stay open
 *  where the reading puts them. Any other open one closes, and a resolved or withdrawn
 *  one steps on to `next`, the thread now at its place, as Resolve does, for the reader
 *  the user asked for, or closes where there is none. One resolved elsewhere with the
 *  user in its card is still the margin's (focus.js, `standingRepliesAtom`). From the
 *  card, the user's own Resolve travels to a next thread on a part its widget has yet to
 *  draw, as on another minute of a replay, so that it does. */
export const leaveMargin = (
  get: AtomRead,
  key: string,
  inCard: boolean,
  next: string | null,
): "stays" | "steps" | "travels" | "closes" => {
  const threads = get(threadStateAtom);
  const thread = threadNamed(key, threads);
  const editing =
    replyIsEditing(get, key) || draftedThreads(get(draftsAtom), threads).has(key);
  const open = thread && (!thread.resolved || editing);
  if (thread && get(outletThreadsAtom).has(thread.id)) return "stays";
  if (open && (editing || inCard)) return "stays";
  const to = open ? null : next;
  const asked = opening.peek();
  if (asked?.key === key) opening.set(to ? { key: to, reader: asked.reader } : null);
  if (!to) return "closes";
  const then = threadNamed(to, threads);
  return inCard &&
    thread?.resolved?.author === "user" &&
    awaitsDrawing(then?.anchor, then && placedThread(get, then.id))
    ? "travels"
    : "steps";
};
/** A navigation to a place that is no thread's has landed (features/anchor-travel.js,
 *  `travelTo`): the card's thread whose passage it hid closes rather than moving to the
 *  primary, unless the user is in it or it holds words they haven't sent. */
export const leaveCard = (get: AtomRead) => {
  const now = get(drawnAtom);
  if (now?.at !== "card" || get(marginCard.atom)?.stands(get, now.id)) return;
  const drafted = draftedThreads(get(draftsAtom), get(threadStateAtom));
  if (!heldThread(get) && !drafted.has(now.id)) release(now.id);
};
/** What a change of the opening or of where it is drawn asks of the user's place in
 *  it, which anchor travel follows (features/thread-routes.js, passive moves): the
 *  opening and where the user chose threads to open, where the open thread is drawn,
 *  the primary thread view drawing it, and the threads seats draw. */
export const openingMoves = Atom.make((get): OpeningReading => ({
  asked: get(opening.atom),
  chosen: threadsInPanel(get),
  drawn: get(drawnAtom),
  primary: get(primary),
  seats: get(outletThreadsAtom),
})).pipe(Atom.withEquality<OpeningReading>(sameFields));

const addressedPart = (thread: ThreadRecord, id: string, part: ThreadPart) => ({
  part,
  message:
    part === "message"
      ? (thread.msgs.find((message) => message.id === id)?.id ?? null)
      : null,
});
// Prefer a shown destination in the same order opening asks: the primary thread view,
// then the page's own surfaces. Otherwise return a retained node to reveal; a
// hidden primary's retained rows must not mask the page's open card. An arrival on
// the page (`page`) lands on the page's drawing, never on the primary's view: the
// primary declined the thread or is about to put its view away, and its view can
// still draw the message, as Questions' card does, closing as the user arrives, which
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
  const moved = now?.id === thread?.id && now?.at !== "primary";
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
// Whether `name` names the thread drawn as `here`, under either name.
const names = (name: string | null, here: string | null) =>
  name !== null &&
  here !== null &&
  (name === here ||
    drawnThreadId(threadFocusTarget(name, { part: "thread" })) === here);
const returnName = (here: string | null, last: string | null, earlier: string | null) =>
  names(last, here) ? earlier : last;
// The thread `g b` goes back to (`returnName`), read through `get` by Go-to's row, or
// as the user stands now by its press.
export const returnThread = (get: AtomRead) =>
  returnName(drawnThreadId(heldThread(get)), get(lastIn.atom), get(before.atom));
export const returnThreadNow = () =>
  returnName(currentLocationThreadId(), lastIn.peek(), before.peek());

/** The readings of the opening that need where placement puts a thread (`placedAt`,
 *  `placeFirst`, which a test replaces) and the threads at a page node (`threadIdsAt`,
 *  the inventory's). */
export function createThreadDestinations({
  placedAt = placedThread,
  placeFirst,
  threadIdsAt,
}: {
  placedAt?: typeof placedThread;
  placeFirst: (id: string) => void;
  threadIdsAt: (get: AtomRead, node: Element) => readonly string[];
}) {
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
  // asks the same of the node its origin was read from (records/walks.js).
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
  const followLast = () =>
    onLocationChange((node) => {
      const here = drawnThreadId(threadIn(node));
      if (!here) return;
      const last = lastIn.peek();
      keep(here, names(last, here) ? before.peek() : last);
    });
  const threadHere = (get: AtomRead, active = focused(get)) => threadAt(get, active);
  // Discussion identity precedes the view that realizes it: where no thread is shown,
  // the thread at the place the user was last in, else the first there, so a walk back
  // to a place they let go of returns to the thread they left. Without `spots` it is a
  // thread on the whole place, and passes over those a ring or an arrow puts on one spot.
  const threadAtCurrentLocation = (
    get: AtomRead,
    active = focused(get),
    { spots = true } = {},
  ) => {
    const counts = (id: string) =>
      spots || !threadNamed(id, get(threadStateAtom))?.root.drawing;
    const here = drawnThreadId(threadAt(get, active));
    if (here && counts(here)) return here;
    const ids = active ? threadIdsAt(get, active).filter(counts) : [];
    const last = get(lastIn.atom);
    return (ids.some((id) => id === last) ? last : ids[0]) ?? null;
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
  // The last thread the user was in, for as long as the document's root stands.
  const layer = Layer.effectDiscard(registered(followLast));

  return {
    layer,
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
      return at?.id === thread.id && at.placed
        ? placeDrawn(get, thread.id)
        : threadTarget(get, thread.id) !== null;
    },
    threadFocusTarget,
    threadHere,
    threadAtCurrentLocation,
    threadTarget,
    placeDrawn,
    placedAt,
    placeFirst,
    addressedPart,
    standingReader,
  };
}

export const threadDestinationsLayer = (
  options: Omit<Parameters<typeof createThreadDestinations>[0], "placeFirst">,
) =>
  Layer.unwrap(
    Effect.map(AnchorPlacement, (placement) => {
      const { layer, ...destinations } = createThreadDestinations({
        ...options,
        placeFirst: placement.placeUnread,
      });
      return Layer.merge(Layer.succeed(ThreadDestinations, destinations), layer);
    }),
  );
