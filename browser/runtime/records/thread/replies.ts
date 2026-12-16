/* One reply draft and send lifecycle shared by every view of a thread.

   Each surface drawing a thread draws its reply box (reply-box.js, `ReplyBox`), a
   comment box on the thread's reply draft (`reply:<key>`, records/comment-field.js), which
   presents the reply's editing session while it stands (records/editor-sessions.js), so
   a thread moving from one surface to another, diff seat, margin card or floating
   panel, carries its caret, undo history and dictation from the box that goes to the
   one that comes. A surface its thread leaves outside a thread pass, as a seat a widget
   stops drawing, releases its box (`releases`), so the next pass continues the reply
   where the thread now stands (records/thread/presentation.js), and puts back there a
   user who was writing in it. A surface put away, as a closed margin card's is, waits
   for the next surface on its thread instead.

   A reply send draws its turn in the gesture that makes it. Its provisional result
   masks the words while the user's writing there still owes a refusal; acceptance ends
   that writing, and it begins again when the user comes back to the box or types in it.
   The user writing a reply is the reply's engagement (records/editor-sessions.js),
   which only their own act begins, as that module says: words typed, a press in the
   box, a Tab into its row, or a command that takes them there (`c`, Enter on a thread,
   or Dictate; `beginReplyAt`, landing.js). Everything that asks whether the user is
   writing reads it (`replyIsEditing`), a margin card's news as a margin's entry
   (annotations/annotation-overlay/thread-preview.js, `endNewsMoves`); the line the card
   keeps asks only whether the user is typing words in its reply box (`keptLine`), not
   the engagement, which stands through a send until the server accepts it. Rejected:
   beginning on every `focusin`, which made an opening's caret a session nobody began
   and kept a resolved thread's card standing over its empty box.
   The send preserves the panel's narrowing and, whichever control sent it, leaves the
   box for the conversation's card, seat or view (`landSent`, landing.js, which
   says why the user chose that over keeping the caret in the box): `c` or Enter on
   the thread opens the box again for the next message. A refusal gives the words back
   to the box, and the user with them while they have done nothing since the send
   (records/draft-delivery.js, `sendMessage`). A saved draft preserves words independently of the
   editor. External settlement retains a reply the user is
   editing; deliberate Resolve leaves that editing place and closes the editor. Native
   Tab preserves the row's engagement independently of focus.

   ↑ from the empty box reaches back to the user's own last words in the thread, to
   rewrite them where they stand (message-edit.js); the box tells the surface drawing
   it which message that is (`EditLast`), since only the surface knows where it draws
   the thread's messages. */
import { Atom, AtomRegistry, Effect, Layer, Stream } from "/vendor/effect-ui.js";
import { isReply, loadDraft, replyContext, threadDraft } from "../drafts.js";
import { threadCollectionAtom } from "./state.js";
import { SAY_ROW } from "./selectors.js";
import { getService } from "../../base/document-context.js";
import { type AtomRead, readAtom } from "../../base/state-atom.js";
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
// left by Tab. Persisted words alone are no such reply.
export const replyDraftsHold = (retains: (input: Element | undefined) => boolean) =>
  [...readAtom(engagedAtom)].some(
    (context) =>
      isReply(context) &&
      loadDraft(context) !== null &&
      !retains(sessions().field(context) ?? undefined),
  );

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

// null means this is not a reply composition. False is the useful third state: a row
// opened by the runtime but never edited, whose empty focus is a landing rather than
// a composition the next live revision must preserve.
export const replyCompositionHasDraft = (node: Element | null) => {
  const context = replyAt(node);
  return context ? loadDraft(context) !== null : null;
};

// Writing belongs to the reply's engagement, including Send and native Tab browsing.
// Persisted words alone never reopen an editor after settlement or reload.
export const repliesTo = (editing: ReadonlySet<string>, key: string) =>
  editing.has(replyContext(key));
export const replyIsEditing = (get: AtomRead, key: string) =>
  repliesTo(get(engagedAtom), key);

// Whether a thread stands on the page (margin entry, walk stop, current location): open,
// being replied to, or holding an unsent reply or rewrite draft.
export const standsOnPage = (
  thread: ThreadRecord,
  replies: ReadonlySet<string>,
  drafted: ReadonlySet<string>,
) =>
  !thread.resolved || repliesTo(replies, threadKey(thread)) || drafted.has(thread.id);

// A reply whose thread leaves the log, as one a withdrawal takes back, ends with it: the
// writing in it ends and its dictation stops, since no box will show it again.
const sameMembers = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((context, at) => context === b[at]);
const goneReplies = Atom.make((get) => {
  const standing = new Set(
    get(threadCollectionAtom).threads.map((thread) => replyContext(threadKey(thread))),
  );
  return [...get(engagedAtom)].filter(
    (context) => isReply(context) && !standing.has(context),
  );
}).pipe(Atom.withEquality(sameMembers));
export const endGoneReplies = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    yield* AtomRegistry.toStream(registry, goneReplies).pipe(
      Stream.runForEach((contexts) =>
        Effect.sync(() => {
          const sessions = getService(EditorSessions);
          for (const context of contexts) {
            sessions.end(context);
            sessions.cancelDictation(context);
          }
        }),
      ),
      Effect.forkScoped,
    );
  }),
);
