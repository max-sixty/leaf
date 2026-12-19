/* Focus readings shared by thread paint and commands. */
import { focusDestination, focused, pressLed } from "../../dom/focus.js";
import {
  invalidate,
  invalidation,
  readAtom,
  type AtomRead,
} from "../../base/state-atom.js";
import { onPress, pressRecords } from "../../dom/press.js";
import { coarsePointer } from "../../base/pointer.js";
import { shownBox } from "../../dom/geometry.js";
import { restrictUserIntent, retainUserIntent } from "../../dom/user-intent.js";
import { drawnThreadId, messageWithId, threadPart, THREAD } from "./selectors.js";
import { threadNamed, threadStateAtom } from "./state.js";
import { threadKey } from "../../state/thread/model.js";
import { replyIsEditing } from "./replies.js";
import { closestAcross } from "../../lib/shadow-tree.js";
import type { createThreadDestinations } from "./destination.js";

type UserIntent = ReturnType<typeof retainUserIntent>;
type OpenThread = ReturnType<typeof createThreadDestinations>["openPageThread"];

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

// The id of the thread every mark of current location draws — the page's contour and
// wash, the margin entry's selection and its trace — which is the held thread's except
// across a pointer press. A press moves focus to the page at mousedown, and only the
// gesture as a whole says where it leaves the user: a press on the thread's own mark
// lands them back in it at its click. Read from focus alone, the current location blinked
// off under the hand for the length of every such press. So the thread held at
// pointerdown stays on the press itself (`pressRecords`, dom/press.js) until that press
// is over. Read through `get`, it follows focus and the press's end (`pressOver`); the
// press's start moves nothing, since a press keeps a thread only while it is held. This
// is current location as drawn, which lags focus across a press; a command acts on the
// held thread (`heldThread`).
const pressedThread = pressRecords<string>();
const pressOver = invalidation();
onPress((start) => {
  if (start.button !== 0) return null;
  const id = drawnThreadId(heldThread(readAtom));
  if (!id) return null;
  pressedThread.keep(start, id);
  return () => () => invalidate(pressOver);
});

export const currentLocationThreadId = (get: AtomRead = readAtom) => {
  get(pressOver);
  return drawnThreadId(heldThread(get)) ?? pressedThread.kept();
};

// The intent restricted to the thread `id` still present: every thread takes a reply,
// a resolved one too, which the reply reopens. A resolved thread takes the user's box
// along only while a reply is being written in it (`replyIsEditing`): carrying the
// caret would otherwise open a card that resolution closed again, over a box the user
// never began in, as the empty box an opening leaves.
const mayReplyTo = (id: string, intent: UserIntent) =>
  restrictUserIntent(intent, () => {
    const thread = threadNamed(id, readAtom(threadStateAtom));
    return Boolean(
      thread && (!thread.resolved || replyIsEditing(readAtom, threadKey(thread))),
    );
  });

// A user on a reply box, or its Send, whose thread a surface stopped drawing goes on in
// that thread's reply box wherever it stands now, its margin card or the floating panel
// put up for it, on the same control (replies.js, `replyControlDestination`), with the
// draft, caret and undo history its editing session carries (records/editor-sessions.js):
// the reading of where threads are drawn moving them (destination.js, `goOn`), or a
// live revision putting the user back where they wrote (features/version-continuity.js).
// The thread must still stand open, or be resolved with a reply still being edited in it
// (`mayReplyTo`). `scroll: false` lands the user back in a box they had scrolled away
// from, moving no scroller to show it.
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
