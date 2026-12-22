/* The thread opening: where a thread opens, where the open thread is drawn, and held
   identity.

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
   thread closes it (`release`), and a card that accompanies the target the user
   arrives at opens it as a card asked for (margin-projection.js, `accompany`). As the
   margin's entries change under the card's thread, the margin says how they stand for
   it and the opening chooses whether the thread stays, goes open where the reading puts
   it, closes, or steps on to the next thread at its place, as after Resolve
   (`entriesChanged`); the margin then places its card for what the opening names.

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
   cards, shows the passage a narrow one hid, or the thread reopens, and a card that can
   no longer stand its thread, as on a window narrowing past cards, leaves it to the
   primary; neither moves the user (features/thread-routes.js, passive moves). The
   primary's `open(key, request)` draws the thread the reading puts in it.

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
   destination policy.

   Anchor travel, above this, is the one owner of every route to a thread and of the
   user's place as the reading moves a thread (features/anchor-travel.js,
   features/thread-routes.js). This module only says where a thread opens and where it
   is drawn, and changes the opening by the acts the routes and views call. A revision
   leaves the opening as it stands: it changes what the readers report, and travel
   carries a user who was in the thread to where it is drawn now, from the anchors the
   log serves (anchor-placement.js, `placeAgain`).

   Held identity is the focused Thread across shadow roots. An unheld conversation
   drawn with its page target, by the preview accompanying the target or by a widget's
   seat beside it, is the current conversation while the user is at that target,
   so every thread key reaches it from there (`threadHere`); when focus returns to the
   body, a visible accompanying preview remains the current conversation. Canonical page targets always come from anchor
   placement, independently of whichever view draws a Thread. */
import { Atom, Context, Layer, Schema } from "/vendor/effect-ui.js";
import { registered } from "../../lib/effect-helpers.js";
import { focused, onCurrentLocation } from "../../dom/focus.js";
import { presented } from "../../dom/geometry.js";
import { threadNamed, threadStateAtom } from "./state.js";
import { threadsInPanel } from "./threads-in-panel.js";
import { currentLocationThreadId, heldThread, threadIn } from "./focus.js";
import { surfaceFocusTarget } from "./surfaces.js";
import { seatedThreadsAtom, type SeatOffer } from "./outlets.js";
import { replyIsEditing } from "./replies.js";
import { visibleTargetParts } from "../../readings/visible-target-parts.js";
import { renderedUnder } from "../../lib/shadow-tree.js";
import { drawnThreadId } from "./selectors.js";
import { placedThread } from "./placement.js";
import { placeUnread } from "./anchor-placement.js";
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
export type Asked = { readonly key: string; readonly reader: ThreadReader };
/** Where the open thread is drawn (the header): in the primary, a widget's seat or the
 *  margin's card; and whether Leaf placed it in the primary (`placed`), which it does
 *  only until the page can draw it. */
export type ThreadDrawn = {
  readonly key: string;
  readonly id: string;
  readonly at: "primary" | "seat" | "card";
  readonly placed: boolean;
};
/** What a route to a thread is asked (features/thread-routes.js, `openPageThread`):
 *  the part it lands on, whether it takes focus, travels, adds a Back step and moves
 *  scrollers, the intent it keeps, the frame a card grows from, and the reader. */
export type OpenThreadOptions = {
  part?: "thread" | "reply" | "message" | null;
  focus?: boolean;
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
  target: { id: string; message?: string },
  intent: UserIntent,
) => Promise<boolean>;
/** What travel follows of the opening (`moves`): the opening, whether the user chose the
 *  panel for threads, where the open thread is drawn, the primary reader, and the threads
 *  seats draw. */
export type OpeningReading = {
  readonly asked: Asked | null;
  readonly chosen: boolean;
  readonly drawn: ThreadDrawn | null;
  readonly primary: AttachedPrimary | null;
  readonly seats: ReadonlyMap<string, SeatOffer>;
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
/** The primary reader while it holds the place, with the signal its giving the place up
 *  aborts (`released`), which ends an open under way in it. */
export type AttachedPrimary = PrimaryPresentation & { readonly released: AbortSignal };
// The thread opening (the header): the open thread and the reader asked for, which a
// route records as it commits to a reader (`record`), the views that draw it change as
// the user closes it (`release`), and the margin's entries change under its card
// (`entriesChanged`). One per document.
const opening = createStateAtom<Asked | null>(null, { equals: sameFields });
// The readers that report what they can draw, each registered by its supplier for as
// long as it stands: the page's primary reader (presentation.js, `attach`) and the
// margin's card (margin-projection.js). Each change of either is a change of the
// reading of where the open thread is drawn (`drawnAtom`).
const primary = createStateAtom<AttachedPrimary | null>(null);
const marginCard = createStateAtom<MarginCard | null>(null);
/** The primary reader holding the place now. */
export const primaryNow = () => primary.peek();
/** The margin's card, where the margin stands. */
export const marginCardNow = () => marginCard.peek();
/** `presentation` becomes the page's primary reader until what this returns gives the
 *  place up, which ends every open under way in it (`released`). */
export const attachPrimary = (presentation: PrimaryPresentation) => {
  if (primary.peek())
    throw new Error("The page already has a primary Thread presentation");
  const release = new AbortController();
  const attached = { ...presentation, released: release.signal };
  primary.set(attached);
  return () => {
    release.abort();
    if (primary.peek() === attached) primary.set(null);
  };
};
/** The margin's card reports what it can draw until what this returns lets go. */
export const supplyCard = (supplied: MarginCard) => {
  marginCard.set(supplied);
  return () => {
    if (marginCard.peek() === supplied) marginCard.set(null);
  };
};
/** The owner of the reader that is primary now, read through `get`. */
export const primaryOwner = (get: AtomRead) => get(primary.atom)?.owner ?? null;
/** Whether the primary takes the thread `key` names by its own choice, as the floating
 *  panel takes every thread once the user has chosen it, and a package's reader every
 *  thread it is asked for. */
export const primaryTakes = (get: AtomRead, key: string) => {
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
  if (get(marginCard.atom)?.stands(get, key))
    return { key, id, at: "card", placed: false };
  return hasPrimary ? { key, id, at: "primary", placed: true } : null;
}).pipe(Atom.withEquality(sameFields));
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
    now?.key === thread.key &&
    now.at === "primary"
  )
    return;
  const asked =
    reader === null && primaryTakes(readAtom, thread.key) ? "primary" : reader;
  opening.set({ key: thread.key, reader: asked });
};
/** A view the user closed lets go of the thread it drew, which closes it, unless a
 *  route has opened another meanwhile. */
export const release = (key: string) => {
  if (opening.peek()?.key === key) opening.set(null);
};
/** The primary's view the user closes lets go of the thread `key` it draws: one the
 *  reading puts in the primary closes (`release`); one the reading has moved to the
 *  page stays open there, and the view stops standing for the move (`handOn`). */
export const leave = (key: string) => {
  const now = drawnNow();
  if (now?.key === key && now.at !== "primary") handOn();
  else release(key);
};
/** How a margin entry stands for the card hanging from it: from its control
 *  ("ready"), from a control a fold hides ("needs-unfold"), or with no control showing
 *  ("unavailable"). */
export type ControlState = "ready" | "needs-unfold" | "unavailable";
/** How the margin's entries stand for the thread its card holds, as they change
 *  (`entriesChanged`), read off the new entries by the margin
 *  (annotations/annotation-overlay/margin-place.js, `readCard`): the thread's own entry
 *  (`here`), or "gone" once the entries no longer hold the thread, as once it is
 *  resolved, withdrawn or seated in a widget; whether the window holds a card (`room`);
 *  whether the user stood in the card (`inCard`); and the thread the card would step on
 *  to at the gone thread's place, with how its entry stands and whether it is another
 *  entry than the thread's (`next`). */
export type CardEntries = {
  readonly here: ControlState | "gone";
  readonly room: boolean;
  readonly inCard: boolean;
  readonly next: {
    readonly key: string;
    readonly state: ControlState;
    readonly moved: boolean;
  } | null;
};
/** What the opening does with the thread the card holds as the margin's entries change:
 *  the card keeps it; lets it go where the reading of where it is drawn puts it, a seat
 *  or the floating panel, open (`yield`); it closes; or the opening steps on to the
 *  next thread at its place (`advance`). */
export type CardChoice = "keep" | "yield" | "close" | "advance";
/** The opening's choice for the thread the card holds, from how the margin's entries
 *  stand for it (`CardEntries`) and the thread as the log reads it (`thread`, none once
 *  it has left the log), and whether a reply is being written in it (`editing`). A
 *  thread whose entry stands stays, unless the window holds no card, which lets it go
 *  open, or its entry shows no control, which closes it. One whose entry is gone goes
 *  open to the widget seating it; an unresolved one, or one being written in, goes open
 *  where the reading puts it while the user is in the card or writing, and closes
 *  otherwise; and a resolved or withdrawn one steps on to the next thread at its place,
 *  as Resolve does, where the card can hang from it, or closes. A step that a fold
 *  would show waits for the margin to unfold it (`keep`). */
export const cardChoice = (
  entries: CardEntries,
  thread: { readonly resolved: boolean; readonly seated: boolean } | null,
  editing: boolean,
): CardChoice => {
  if (entries.here !== "gone") {
    if (!entries.room) return "yield";
    return entries.here === "unavailable" ? "close" : "keep";
  }
  if (thread?.seated) return "yield";
  if (thread && (!thread.resolved || editing))
    return entries.inCard || editing ? "yield" : "close";
  const { next } = entries;
  if (!next || next.state === "unavailable" || (!entries.room && next.moved))
    return "close";
  return next.state === "needs-unfold" ? "keep" : "advance";
};
/** The margin's entries changed under the thread `key` its card holds: the opening
 *  makes its choice (`cardChoice`), closing the thread or stepping on to the next one
 *  with the reader the user asked for, in the margin's own batch, so the entries and the
 *  opening commit together; the margin draws the result. */
export const entriesChanged = (key: string, entries: CardEntries): CardChoice => {
  const thread = threadNamed(key, readAtom(threadStateAtom));
  const choice = cardChoice(
    entries,
    thread && {
      resolved: Boolean(thread.resolved),
      seated: readAtom(seatedThreadsAtom).has(thread.id),
    },
    replyIsEditing(readAtom, key),
  );
  const asked = opening.peek();
  if (asked?.key !== key) return choice;
  if (choice === "close") opening.set(null);
  else if (choice === "advance" && entries.next)
    opening.set({ key: entries.next.key, reader: asked.reader });
  return choice;
};
/** What a change of the opening or of where it is drawn asks of the user's place in
 *  it, which anchor travel follows (features/thread-routes.js, passive moves): the
 *  opening and where the user chose threads to open, where the open thread is drawn,
 *  the primary reader drawing it, and the threads seats draw. */
export const openingMoves = Atom.make((get): OpeningReading => ({
  asked: get(opening.atom),
  chosen: threadsInPanel(get),
  drawn: get(drawnAtom),
  primary: get(primary.atom),
  seats: get(seatedThreadsAtom),
})).pipe(Atom.withEquality<OpeningReading>(sameFields));

/** The page's thread opening with the readings that need the page's inventory
 *  (`createThreadDestinations`), which the application makes before its owners and
 *  provides at the root, so a Layer acquires it as it is built. */
export class ThreadOpening extends Context.Service<
  ThreadOpening,
  ReturnType<typeof createThreadDestinations>
>()("leaf/ThreadOpening") {}
/** The readings of the opening that need where placement puts a thread (`placedAt`,
 *  `placeFirst`, which a test replaces) and the threads at a page node (`threadIdsAt`,
 *  the inventory's), with the opening's acts beside them. */
export function createThreadDestinations({
  placedAt = placedThread,
  placeFirst = placeUnread,
  threadIdsAt,
}: {
  placedAt?: (get: AtomRead, id: string) => ReturnType<ThreadPlacements["placedAt"]>;
  placeFirst?: (id: string) => void;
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
  // The thread `g b` goes back to (`returnName`), read through `get` by Go-to's row, or
  // as the user stands now by its press.
  const returnTo = (get: AtomRead) =>
    returnName(drawnThreadId(heldThread(get)), get(lastIn.atom), get(before.atom));
  const returnNow = () =>
    returnName(currentLocationThreadId(), lastIn.peek(), before.peek());

  // The last thread the user was in, for as long as the document's root stands.
  const layer = Layer.effectDiscard(registered(followLast));

  return {
    layer,
    drawn,
    drawnNow,
    handedOn,
    moves: openingMoves,
    attachPrimary,
    supplyCard,
    primaryNow,
    card: marginCardNow,
    primaryOwner,
    primaryTakes,
    record,
    release,
    leave,
    handOn,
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
    placeDrawn,
    placedAt,
    placeFirst,
    addressedPart,
    standingReader,
    returnTo,
    returnNow,
  };
}
