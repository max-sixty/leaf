/* One reply draft and send lifecycle shared by every view of a thread.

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

   Each surface drawing a thread mounts its own `<leaf-text>`, which presents the
   reply's editing session while it stands, so a thread moving from one surface to
   another — diff seat, margin card, or floating panel — carries its caret, undo
   history and dictation from the field that goes to the one that comes. A surface its
   thread leaves outside a thread pass, as a seat a widget stops drawing or the floating
   panel whose thread the page takes, releases its box (`release`), so the next pass
   continues the reply where the thread now stands (records/thread/presentation.js),
   and puts back there a user who was writing in it. A surface put away, as a closed
   margin card's is, waits for the next surface on its thread instead. */
import { REPLY_HINT } from "../../base/voice.js";
import {
  draftHasContent,
  isReply,
  loadDraft,
  replyContext,
  saveDraft,
  threadDraft,
} from "../drafts.js";
import { mirrorDraft } from "../draft-editors.js";
import { sendMessage } from "../draft-delivery.js";
import { sendLanding } from "./reply-landing.js";
import { SAY_ROW } from "./selectors.js";
import { offer } from "../../lib/controls.js";
import { getService } from "../../base/document-context.js";
import { type AtomRead, readAtom } from "../../base/state-atom.js";
import { TEXT_FIELD } from "../../dom/control-selectors.js";
import { createHeightTransition } from "../../dom/motion.js";
import { threadKey } from "../../state/thread/model.js";
import { INPUT_DRAFT } from "../composition-input.js";
import { EditorSessions, engagedAtom, sessionAt } from "../editor-sessions.js";

import type {
  Cell,
  WireInput,
  InputField,
  InputOptions,
  InputSync,
} from "../composition-input.js";
import type { createThreadActions } from "./actions.js";
import type { threadRewrites } from "./message-edit.js";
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
  wireInput: WireInput;
  landSent: typeof landSent;
  landInThread: typeof landInThread;
};
export type ReplyOptions = Partial<
  Pick<
    InputOptions,
    | "hint"
    | "hintParts"
    | "hintLead"
    | "enters"
    | "accessibleName"
    | "busy"
    | "closed"
    | "cornerAtRest"
  >
> & {
  onChange?: () => void;
  editLast?: ReturnType<typeof threadRewrites>["editLast"] | null;
  sent?: (() => unknown) | null;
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
  node?.querySelector<InputField & { [INPUT_DRAFT]?: InputSync }>(
    `${SAY_ROW} ${TEXT_FIELD}`,
  ) ?? null;

// The thread the reply box under `node` draws leaves it for another surface, as the
// floating panel's does when the page takes its thread.
export const releaseReplyIn = (node: Element) => {
  const field = replyFieldIn(node);
  const context = replyAt(field);
  if (field && context) sessions().release(context, field);
};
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
    return part === "input" ? field : (field[INPUT_DRAFT]?.button() ?? null);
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

// Native editor construction has one home; cards and package fragments share its draft,
// input, delivery, and recovery lifetime rather than constructing another one.
export function createReplyView(
  key: string,
  commands: ReplyCommands,
  {
    onChange = () => {},
    editLast = null,
    hint = () => REPLY_HINT,
    hintParts = null,
    hintLead = () => "",
    enters = () => "",
    accessibleName = "Reply",
    busy = () => false,
    closed = () => false,
    cornerAtRest = () => true,
    sent = null,
  }: ReplyOptions = {},
) {
  const draftCtx = replyContext(key);
  const row = offer("div", "lf-thread-reply");
  row.classList.add("lf-comment-box");
  const input = offer(TEXT_FIELD);
  input.name = "reply";
  input.setAttribute("data-lf-voice", "leaf");
  input.value = loadDraft(draftCtx)?.text ?? "";
  row.append(input);

  const shrink = createHeightTransition(row);
  const read = (cell: Cell<string> | null) =>
    typeof cell === "function" ? cell(readAtom) : cell;
  let disposed = false;
  // The user's own act in this box begins their writing there.
  const begin = () => {
    if (disposed || sessions().engaged(draftCtx)) return;
    sessions().engage(draftCtx);
    onChange();
  };

  const sync = commands.wireInput(input, {
    hint: () => read(hint) ?? "",
    hintParts: () => hintParts?.() ?? null,
    hintLead,
    enters,
    accessibleName: () => read(accessibleName) ?? "",
    busy,
    closed,
    cornerAtRest,
    sends: "send",
    sendClass: "lf-thread-send",
    session: draftCtx,
    // Page, margin, and panel reply boxes are views of one draft, and each follows its
    // reading (`mirrorDraft`).
    save: (v) => {
      saveDraft(draftCtx, v);
      begin();
    },
    // The new turn is drawn above the box, and the send leaves the user on the thread;
    // the landing shows the turn with the box, read before the send draws.
    send: (_text, raw, owns) => {
      const land = sendLanding(input);
      if (!shrink.active()) shrink.cancel();
      shrink.capture();
      // A refusal returns the user to whichever connected view currently holds this
      // thread's reply box.
      const back = () => {
        const shown = sessions().field(draftCtx);
        const target = input.isConnected ? input : shown?.isConnected ? shown : null;
        return target && commands.landInThread(target);
      };
      if (
        !sendMessage(
          draftCtx,
          owns,
          (attempt) => commands.actions.reply(key, raw, { attempt }),
          back,
        )
      ) {
        shrink.cancel();
        return;
      }
      commands.landSent(input);
      if (sent) return sent();
      land();
    },
    // ↑ from an empty box reaches back to the user's own last words in the thread, to
    // rewrite them where they stand (`message-edit.js`).
    keys: {
      rows: (get, box) => [
        {
          command: "message.edit.last",
          title: "edit last message",
          keys: ["ArrowUp"],
          does: box.empty(get) && editLast?.available(get) ? "runs" : "unavailable",
        },
      ],
      press: () => editLast?.open(),
    },
  });

  sync();

  // Only a press on the editor itself begins writing; slotted field-end presses (such
  // as Show on page or Undo) live as light-DOM children of `input` and begin nothing.
  const pressed = (event: PointerEvent) => {
    if (event.target === input && !sync.closed(readAtom)) begin();
  };
  const stopMirror = mirrorDraft(input, sync, draftCtx, {
    retained: true,
    mirrored: true,
    onChange: (value) => {
      // A provisional send masks words; only settlement ends the user's writing.
      // Refusal restores the same generation unless the user already put it away.
      if (value === null && !draftHasContent(draftCtx)) dismissContext(draftCtx);
      onChange();
    },
  });
  input.addEventListener("pointerdown", pressed);
  input.addEventListener("input", shrink.cancel);

  return {
    node: row,
    input,
    playShrink: () => shrink.play({ durationToken: "--lf-motion-fold" }),
    cancelShrink: shrink.cancel,
    // Paint the box again where what its `hint` reads has changed.
    sync: () => sync(),
    release: () => sessions().release(draftCtx, input),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      shrink.cancel();
      stopMirror();
      input.removeEventListener("pointerdown", pressed);
      input.removeEventListener("input", shrink.cancel);
    },
  };
}
