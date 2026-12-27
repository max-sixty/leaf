/* Focus readings shared by thread paint and commands. */
import { Atom, AtomRegistry, Effect, Equal, Layer } from "/vendor/effect-ui.js";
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
import { drawnThreadId, messageWithId, threadPart, THREAD } from "./selectors.js";
import { replyIsEditing, replyThreadKey } from "./replies.js";
import { engagedAtom } from "../editor-sessions.js";
import { replyContext, threadDraft } from "../drafts.js";
import { applicationState } from "../../state/semantic-state.js";
import { threadNamed, threadStateAtom } from "./state.js";
import { THREAD_CARD } from "./outlets.js";
import { closestAcross } from "../../lib/shadow-tree.js";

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
// Questions keeps the caret in the reply instead, as a press on one does, and the floating
// panel owns that (`openRow`). It does so because what the user
// types after picking a row is an answer. Stood on the thread, after `g T` and Enter,
// "really?" resolves the thread with `r`, moves on and opens the Command reference with
// `?`, and Escape closes the panel in one press rather than two. Reply in Questions
// lands in the reply for a finger too, since it asks to write.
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
// the node its origin was read from (records/walks.js, `threadOf`).
export const threadIn = (node: Node | null | undefined) =>
  closestAcross(node ?? null, THREAD);
export const heldThread = (get: AtomRead) => threadIn(focused(get));

/** The replies a thread stands on the page for, whatever takes it from them: each one
 *  the user is writing, and that of the thread they are in with the caret in its box, or
 *  on its card as a resolve arrives from the agent or another window. So the thread stays
 *  under their hands until they leave it, and what they type next goes into its reply box
 *  rather than running as keys. A Resolve they press here takes the card on at once,
 *  before the log numbers it. */
export const standingRepliesAtom = Atom.make((get) => {
  const writing = get(engagedAtom);
  const held = heldThread(get);
  const id = held && drawnThreadId(held);
  const thread = id ? threadNamed(id, get(threadStateAtom)) : null;
  const stays = thread?.resolved
    ? held?.closest(`#${THREAD_CARD}`) && thread.resolved.seq !== undefined
    : replyThreadKey(focused(get)) !== null;
  return thread && stays ? new Set([...writing, replyContext(thread.key)]) : writing;
}).pipe(Atom.withEquality<ReadonlySet<string>>(Equal.equals));

// Their threads stay in the page's reading should an undo take one from the log
// (`goneFrom`, state/semantic-application.js).
const standing = Atom.make((get) =>
  [...get(standingRepliesAtom)].flatMap((context) => {
    const draft = threadDraft(context);
    return draft?.part === "reply" ? [draft.name] : [];
  }),
);
export const keepRepliedThreads = Layer.effectDiscard(
  Effect.acquireRelease(
    Effect.map(AtomRegistry.AtomRegistry, (registry) =>
      registry.subscribe(standing, applicationState.setReplying, { immediate: true }),
    ),
    (stop) => Effect.sync(stop),
  ),
);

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
