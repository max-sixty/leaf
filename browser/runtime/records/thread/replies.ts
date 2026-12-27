/* One reply draft and send lifecycle shared by every view of a thread.

   Each surface drawing a thread draws its reply box (reply-box.js, `ReplyBox`), a
   comment box on the thread's reply draft (`reply:<key>`, records/comment-field.js), which
   presents the reply's editing session while it stands (records/editor-sessions.js), so
   a thread moving from one surface to another, diff seat, margin card or floating
   panel, carries its caret, undo history and dictation from the box that goes to the
   one that comes. A seat a widget stops drawing releases its box (`releases`), and the
   reply goes on where the thread now stands, a user who was writing in it with it
   (features/thread-routes.js, `seatWork`). A surface put away, as a closed margin
   card's is, waits for the next surface on its thread instead.

   A reply send draws its turn in the gesture that makes it. Its provisional result
   masks the words while the user's writing there still owes a refusal; acceptance ends
   that writing, and it begins again when the user comes back to the box or types in it.
   The user writing a reply is the reply's engagement (records/editor-sessions.js),
   which only their own act begins, as that module says: words typed, a press in the
   box, a Tab into its row, or a command that takes them there (`c`, Enter on a thread,
   or Dictate; `beginReplyAt`, landing.js). Everything that asks whether the user is
   writing reads it (`replyIsEditing`), a margin card's news as a margin's entry
   (annotations/annotation-overlay/margin-card.js, `endNewsMoves`); the line the card
   keeps asks only whether the user is typing words in its reply box (`keptLine`), not
   the engagement, which stands through a send until the server accepts it. Rejected:
   beginning on every `focusin`, which made an opening's caret a session nobody began
   and kept a resolved thread's card standing over its empty box once the user had left.
   The send preserves the panel's narrowing and, whichever control sent it, leaves the
   box for the conversation's card, seat or view (`landSent`, landing.js, which
   says why the user chose that over keeping the caret in the box): `c` or Enter on
   the thread opens the box again for the next message. A refusal gives the words back
   to the box, and the user with them while they have done nothing since the send
   (records/draft-delivery.js, `sendMessage`). A saved draft preserves words independently of the
   editor. External resolution retains a reply the user is
   editing; deliberate Resolve leaves that editing place and closes the editor. Native
   Tab preserves the row's engagement independently of focus.

   ↑ from the empty box reaches back to the user's own last words in the thread, to
   rewrite them where they stand (message-edit.js); the box tells the surface drawing
   it which message that is (`EditLast`), since only the surface knows where it draws
   the thread's messages. */
import { Atom, AtomRegistry, Effect, Layer } from "/vendor/effect-ui.js";
import { activeDraft, isReply, replyContext, threadDraft } from "../drafts.js";
import { applicationState } from "../../state/semantic-state.js";
import { focused } from "../../dom/focus.js";
import { SAY_ROW } from "./selectors.js";
import { getService } from "../../base/document-context.js";
import type { AtomRead } from "../../base/state-atom.js";
import { TEXT_FIELD } from "../../dom/control-selectors.js";
import { threadKey } from "../../state/thread/model.js";
import { EditorSessions, engagedAtom, sessionAt } from "../editor-sessions.js";

import type { InputField } from "../editor-sessions.js";
import type { createThreadActions } from "./actions.js";
import type { ThreadRecord } from "./thread-card.js";
import type { landInThread, landSent } from "./landing.js";

export type ReplyCommands = {
  actions: {
    reply: (
      key: string,
      text: string,
      options: { attempt: string },
    ) => ReturnType<ReturnType<typeof createThreadActions>["reply"]>;
  };
  landSent: typeof landSent;
  landInThread: typeof landInThread;
};

const sessions = () => getService(EditorSessions);
// The reply draft the box or Send `node` stands in names (editor-sessions.js,
// `sessionAt`), or null for any other.
const replyAt = (node: Element | null) => {
  const context = sessionAt(node);
  return context !== null && isReply(context) ? context : null;
};
// The reply box a drawing of a thread holds.
const replyFieldIn = (node: Element | null | undefined) =>
  node?.querySelector<InputField>(`${SAY_ROW} ${TEXT_FIELD}`) ?? null;

export const replyThreadKey = (node: Element | null) => {
  const context = replyAt(node);
  return context === null ? null : (threadDraft(context)?.name ?? null);
};

// Revision admission asks about every reply the user is writing, including one they
// left by Tab, through `get`. Persisted words alone are no such reply, nor is one whose
// box was put away, which nothing on the page then shows as unfinished.
export const replyDraftsHold = (
  get: AtomRead,
  intact: (input: Element | undefined) => boolean,
) =>
  [...get(engagedAtom)].some((context) => {
    if (!isReply(context) || activeDraft(get, context) === null) return false;
    const field = sessions().field(context, get);
    return field !== null && !intact(field);
  });

// Writing a reply is the reply's engagement, not the saved draft and not focus.
// Native Tab walks its controls and the surrounding page without ending it.
function dismissContext(context: string) {
  sessions().end(context);
  sessions().cancelDictation(context);
}
export const dismissReply = (key: string) => dismissContext(replyContext(key));
export const dismissReplyAt = (node: Element | null) => {
  const context = replyAt(node);
  if (context !== null) dismissContext(context);
};

// Maps a focused reply control on a retiring surface to its counterpart on the thread's
// replacement surface: the box, or its Send, which names the reply even once a draw has
// taken it out of the box. The box takes up what the last held as it presents the
// reply's session.
export function replyControlDestination(node: Element | null) {
  if (!node || replyAt(node) === null) return null;
  const part = node.matches(TEXT_FIELD)
    ? "input"
    : node.matches("button.lf-compose-submit")
      ? "send"
      : null;
  if (!part) return null;
  return (thread: Element | null) => {
    const field = replyFieldIn(thread);
    if (!field) return null;
    return part === "input"
      ? field
      : (field
          .closest(".lf-compose-seat")
          ?.querySelector<HTMLElement>("button.lf-compose-submit") ?? null);
  };
}

// A command that takes the user into a box says so as it lands (landing.js, `landInThread`).
export const beginReplyAt = (node: Element | null) => {
  const context = replyAt(node);
  if (context !== null) sessions().engage(context);
};

// Writing belongs to the reply's engagement, including Send and native Tab browsing.
// Persisted words alone never reopen an editor after resolution or reload.
export const repliesTo = (editing: ReadonlySet<string>, key: string) =>
  editing.has(replyContext(key));
export const replyIsEditing = (get: AtomRead, key: string) =>
  repliesTo(get(engagedAtom), key);

// Whether a thread stands on the page (margin entry, walk stop, current location): open,
// kept for its reply (focus.js, `standingRepliesAtom`), or holding an unsent reply or
// rewrite draft.
export const standsOnPage = (
  thread: ThreadRecord,
  replies: ReadonlySet<string>,
  drafted: ReadonlySet<string>,
) =>
  !thread.resolved || repliesTo(replies, threadKey(thread)) || drafted.has(thread.id);

const focusedReply = Atom.make((get) => replyAt(focused(get)));
/** The replies the user is in: each one they are writing, and the one whose box holds the
 *  caret before they have typed in it. Its thread stays where they are until they leave
 *  it, whatever takes the thread away, so what they type next goes into the box rather
 *  than running as keys. */
export const heldRepliesAtom = Atom.make((get) => {
  const writing = get(engagedAtom);
  const context = get(focusedReply);
  return context === null ? writing : new Set(writing).add(context);
});

// Their threads, which the page keeps should the log lose one (`goneFrom`,
// state/semantic-application.js).
const replying = Atom.make((get) =>
  [...get(heldRepliesAtom)].flatMap((context) => {
    const draft = threadDraft(context);
    return draft?.part === "reply" ? [draft.name] : [];
  }),
);
export const keepRepliedThreads = Layer.effectDiscard(
  Effect.acquireRelease(
    Effect.map(AtomRegistry.AtomRegistry, (registry) =>
      registry.subscribe(replying, applicationState.setReplying, { immediate: true }),
    ),
    (stop) => Effect.sync(stop),
  ),
);
