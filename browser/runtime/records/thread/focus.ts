/* Focus readings shared by thread paint and commands. */
import { drawn } from "../../dom/focus-targets.js";
import { focusDestination, focused, pressLed } from "../../dom/focus.js";
import { readAtom, type AtomRead } from "../../base/state-atom.js";
import { holdCurrentLocation } from "../../dom/focus-holds.js";
import { onPress, pressRecords } from "../../dom/press.js";
import { coarsePointer } from "../../base/pointer.js";
import { shownBox } from "../../dom/geometry.js";
import { restrictUserIntent, retainUserIntent } from "../../dom/user-intent.js";
import { repaint } from "../../dom/repaint.js";
import { drawnThreadId, messageWithId, threadPart, THREAD } from "./selectors.js";
import { threadNamed, threadStateAtom } from "./state.js";
import { threadKey } from "../../state/thread/model.js";
import { replyControlDestination, replyIsEditing, replyThreadKey } from "./replies.js";
import { closestAcross } from "../../lib/shadow-tree.js";
import type { createThreadDestinations } from "./destination.js";

type UserIntent = ReturnType<typeof retainUserIntent>;
type OpenThread = ReturnType<typeof createThreadDestinations>["openPageThread"];
type CarriedPlace = { node: Element; may: UserIntent };

// A drawn thread's root is where the user is on it.
export function focusThread(thread: Element, cause: "move" | "return") {
  focusDestination(thread, cause);
}

// Where opening a thread puts the user: a fine pointer's press puts the caret in its
// reply, so what they type answers at once, and Escape stands them on the thread
// (landing.js); a key puts them on the thread, where keys act, and so does a finger,
// since the keyboard that a box takes would rise over what they opened to read. The user
// chose this over opening on the thread wherever a press opens it,
// where `r`, `t` and the other keys act at once and `c` starts a reply.
// That choice is about clicks. A key that opens a thread in a walk, `t` or Enter on a
// marker or Next, keeps the user on the thread to walk on. Enter on a row of Threads or
// On Me keeps the caret in the reply instead, as a press on one does, and the floating
// panel owns that (`openRow`). It does so because what the user
// types after picking a row is an answer. Stood on the thread, after `g T` and Enter,
// "really?" resolves the thread with `r`, moves on and opens the Command reference with
// `?`, and Escape closes the panel in one press rather than two.
//
// A thread moved between its card and the floating panel (`moved`, its key), by Open in
// panel or Show on page, a press or `p`, opens where the user was in it: in its reply
// while they are writing there (`replyIsEditing`), which the move carries with its
// caret, so the words and the editing position go on; else on the thread, where the
// panel's field shows the move's notice and its press back
// (records/thread/threads-in-panel.js), which a caret in the reply would cover, and where a
// second `p` moves it back. Words the user left in the reply stay there for `c`.
export const openingPart = ({ moved }: { moved?: string } = {}): "reply" | "thread" => {
  if (moved !== undefined) return replyIsEditing(readAtom, moved) ? "reply" : "thread";
  return pressLed() && !coarsePointer.matches ? "reply" : "thread";
};

export const threadReplyInput = (thread: Element | null | undefined) => {
  const input = thread && threadPart(thread, "reply");
  return input && shownBox(input).height ? input : null;
};

// Where in a drawing of a thread a route lands: the thread, its reply box (else the
// thread), or the message `message` names, else the thread where the drawing gives the
// message no row of its own, as it gives a later reaction or a step of the agent's
// work (transcript.js).
export function threadFocusDestination(
  thread: Element,
  options:
    | { part?: "thread" | "reply" | "message" | null; message: string }
    | { part?: "thread" | "reply" | null; message?: null } = {},
) {
  if (options.part === "message")
    return thread.querySelector(messageWithId(options.message)) ?? thread;
  return (
    (options.part === "thread" ? thread : null) ?? threadReplyInput(thread) ?? thread
  );
}

// The thread whose root holds focus. A control inside it keeps its own command scope.
export function focusedThreadTarget(get: AtomRead) {
  const active = focused(get);
  return active?.matches(THREAD) ? active : null;
}

// The thread the user is in, wherever it is drawn — the Threads list, the margin card, a
// seat on the page — with a control inside one standing in it too. Climbing from the
// inner focus reaches a seat a widget stages in its shadow tree. A walk asks the same of
// the node its origin was read from (records/current-target.js, `threadOf`).
export const threadIn = (node: Node | null | undefined) =>
  closestAcross(node ?? null, THREAD);
export const heldThread = (get: AtomRead) => threadIn(focused(get));

// Its logged id.
const heldThreadId = () => drawnThreadId(heldThread(readAtom));

// The thread every painter of current location draws — the page's contour and wash, the margin
// entry's selection — which is the held thread except across a pointer press. A press
// moves focus to the page at mousedown, and only the gesture as a whole says where it
// leaves the user: a press on the thread's own mark lands them back in it at its click.
// Read from focus alone, the current location blinked off under the hand for the length of every
// such press. So the thread held at pointerdown stays on the press itself (`pressRecords`,
// dom/press.js) until that press is over, when the current location repaint reads focus again.
// This is current location as drawn, which lags focus across a press; a command acts on the
// held thread (`heldThreadId`).
const pressedThread = pressRecords<string>();
onPress((start) => {
  if (start.button !== 0) return null;
  const id = heldThreadId();
  if (!id) return null;
  pressedThread.keep(start, id);
  return () => () => repaint();
});

export const currentLocationThreadId = () => heldThreadId() ?? pressedThread.kept();

// The intent restricted to the thread `id` still present: every thread takes a reply,
// a resolved one too, which the reply reopens. A resolved thread takes the user's box
// along only while a reply is being written in it (`replyIsEditing`): carrying the
// caret would otherwise open a card that settlement closed again, over a box the user
// never began in, as the empty box an opening leaves.
const mayReplyTo = (id: string, intent: UserIntent) =>
  restrictUserIntent(intent, () => {
    const thread = threadNamed(id, readAtom(threadStateAtom));
    return Boolean(
      thread && (!thread.resolved || replyIsEditing(readAtom, threadKey(thread))),
    );
  });
// Whether the thread `id` names stands open.
const standsOpen = (id: string) => {
  const thread = threadNamed(id, readAtom(threadStateAtom));
  return Boolean(thread && !thread.resolved);
};

// A pass that redraws threads hands the user on a thread across itself, under
// the thread's identity. A surface that stops drawing a thread takes what the user was
// on with it: a widget rebuilding its tree, a thread leaving a widget for the margin
// because its anchor no longer lands there, or coming back, which closes its margin card
// and takes its marker away. The thread still stands somewhere, and the user goes on
// with it there. From its reply box they go on in that thread's reply box wherever the
// thread stands, its margin card or Threads put up for it, with the draft, caret, and
// undo history restored on mount (replies.js). From anywhere else on the thread or its
// marker they land on the thread itself, since the node they had focused has no like
// there, wherever the page draws the open thread: the seat the pass drew it in, or its
// margin card, as when a revision moves the words its card quoted to another row. The
// pass puts up no view of the thread outside the page, in the primary reader or
// floating panel, which would undo a route that has just shown another thread there or
// hold a thread whose passage the page hides as the last resort.
//
// Read before the pass (`holdThreadPlace`): the node the user is on in a drawn thread,
// or on a node standing for one, as a margin marker does (`threadAt`), or the one a
// change took out from under them before the pass began (focus.js, `holdCurrentLocation`). The
// step it returns runs once the pass has drawn every surface. Where the node is still
// drawn, they stay on it. Otherwise it lands them through `open`, which puts the thread
// up where it stands. Typing on in the box during the pass keeps them in it; standing
// anywhere else, a press on the page included, is a newer word, and so is a surface
// that landed them itself, as a list carrying its own row does. A node left behind is
// carried once, to an open thread the reading still holds, and for a reply box also a
// resolved one with a reply still being edited. Nothing is put up for a thread that is
// gone, and one that comes back later does not pull the user to it.
// Replacement resolves through the current route, never another visible mirror of
// the same draft. Both in-document paint and executable replacement use this admission.
// `scroll: false` lands the user back in a box they had scrolled away from, moving no
// scroller to show it.
//
// From the pass's start until that step has run, the node is being carried
// (`carryingThreadPlace`) wherever the step would place the user: a surface closing
// under them meanwhile, as the margin card does when its thread goes back to a widget
// or to another row, places no one, and the step places them.
export async function replyDestination(
  id: string,
  open: OpenThread,
  intent: UserIntent,
  {
    destination = (thread) => threadPart(thread, "reply"),
    scroll = true,
  }: { destination?: (thread: Element) => Element | null; scroll?: boolean } = {},
) {
  const mayReply = mayReplyTo(id, intent);
  if (!mayReply()) return null;
  const shown = await open(id, { part: "reply", scroll, intent: mayReply });
  const thread = shown instanceof Element ? closestAcross(shown, THREAD) : null;
  if (!thread || focused(readAtom) !== shown || !mayReply()) return null;
  // Map the departed reply control (input or Send) to its counterpart on the new view
  // (replies.js, `replyControlDestination`).
  const control = destination(thread);
  if (!control) return null;
  if (control !== focused(readAtom))
    mayReply.handoff(() => focusDestination(control, "move"));
  return focused(readAtom) === control && mayReply() ? control : null;
}

// The thread itself, for a user whose node has no like where it now stands. Another
// owner that put them on a drawn node meanwhile, as a list keeping its rows does, has
// placed them already, and a travel taking them to the thread lands them itself
// (features/anchor-travel.js, `travellingTo`), as when a press on a closed file's marker
// opens the file and the thread leaves the marker for a seat beside its line. A seat the
// pass drew the thread in is brought into view (`seated`), as when a patch returns the
// thread to a line far down its diff. Elsewhere the user asked for nothing, so no scroller
// moves and no tab or disclosure they left closed opens, and a thread the page no
// longer shows leaves the user to the surface that closed (`reader: "page"`).
async function threadDestination(
  id: string,
  open: OpenThread,
  may: UserIntent,
  travellingTo: (id: string) => boolean,
  seated: (id: string) => boolean,
) {
  const at = focused(readAtom);
  if (travellingTo(id) || (at && at !== document.body && drawn(at))) return null;
  const shown = await open(id, {
    part: "thread",
    reader: "page",
    scroll: seated(id),
    intent: may,
  });
  return shown instanceof Element && focused(readAtom) === shown && may()
    ? shown
    : null;
}

const carried = new WeakSet<Element>();
let carrying: CarriedPlace | null = null;
// The same admission the step lands the user by (`may`). A thread's new place, such as
// a seat, can appear later in the pass than the close of the card that showed it, so
// the close defers whenever the open thread still stands.
export const carryingThreadPlace = (node: Element | null | undefined) => {
  const place = carrying;
  return Boolean(place && place.node === node && place.may());
};
export function holdThreadPlace(
  open: OpenThread,
  {
    threadAt,
    seated,
    travellingTo,
  }: {
    threadAt: (node: Element) => string | null;
    seated: (id: string) => boolean;
    travellingTo: (id: string) => boolean;
  },
) {
  carrying = null;
  const held = holdCurrentLocation();
  const node = held?.node;
  if (!node || carried.has(node)) return null;
  const destination = replyControlDestination(node);
  // A reply box in any view of its thread names its thread itself; anything else on a
  // thread the page draws, its margin card or a seat, or on its margin entry. Threads
  // keeps its own cards' places.
  const key = destination && replyThreadKey(node);
  const thread = !destination && closestAcross(node, ".lf-page-thread");
  const id = key
    ? threadNamed(key, readAtom(threadStateAtom))?.id
    : thread
      ? drawnThreadId(thread)
      : threadAt(node);
  if (!id) return null;
  // Margin card transitions (staying, moving rows, advancing, or closing) belong to the
  // margin card's place owner (`margin-place.js`); the thread pass carries a non-reply
  // user out of a margin card only when a widget seat claims the thread.
  const fromCard = closestAcross(node, ".lf-margin-thread") !== null;
  const intent = retainUserIntent({ source: node });
  const may = destination
    ? mayReplyTo(id, intent)
    : restrictUserIntent(intent, () => standsOpen(id) && (!fromCard || seated(id)));
  const carry = { node, may };
  carrying = carry;
  return async () => {
    try {
      return await held.restore(async () => {
        carried.add(node);
        const control = destination
          ? await replyDestination(id, open, intent, { destination })
          : await threadDestination(id, open, may, travellingTo, seated);
        // The row itself came along (replies.js), so it is the user's box still.
        if (control === node) carried.delete(node);
        return control;
      });
    } finally {
      if (carrying === carry) carrying = null;
    }
  };
}
