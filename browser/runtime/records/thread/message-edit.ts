/* The user rewriting a message of their own, where the message stands.

   A message the user wrote with words is theirs to rewrite (`editable`), and the rewrite
   is a turn the agent answers (events.md, `edit`). Two facts make up a rewrite, each
   with the owner its kind has elsewhere:

   - Its words are a draft under `rewrite:<message key>` (records/drafts.js), once the
     user changes them, so they survive a reload, reach every tab, and come back on a
     refusal. The key (`messageKey`) stays as the log names the message, so an edit begun
     while the message is sending goes on once it is sent. Discard and Save settle them;
     words left by Escape, Back, a reload, or a refusal the user has acted since wait in
     the draft, the message saying it holds them (`KeptRewrite`), and opening the
     rewrite again finds them. An edit that leaves the words exactly as the message says
     them clears the draft, even while the box stands open. Those words, and no words at
     all, are no rewrite to keep: neither is kept, and a box with no draft holds the
     message's own words, in this tab and in every other. A box the user is in keeps its
     words as another device saves or discards them, and Save, Escape and Discard act on
     what it shows (`holdShown`).
   - That an editor stands open is disclosure, this document's mechanical state, held
     here by message key (`openRewrites`), with the drawing of the thread it stands in
     and whether it has yet to take the user, which every way of opening one writes
     (`openRewrite`). One view of the message draws it: the one it was opened in, or,
     once that view starts to go while the editor holds changed words or the user
     stands in it or on its Save or Discard, another mounted view or the next view of
     the message, which takes the editor as a replacement node takes words and caret. An
     unchanged editor the user has left closes when its view goes. A view in another tab
     draws the message as it was, since nothing the user did there asked it to change. A
     thread holds one open editor whose words are the message's own: opening another
     closes it, as ↑ to an earlier message does. One whose words the user changed stays
     open until a key or press of theirs puts it away, so a second press elsewhere in
     the thread opens a second editor beside it, each named for its message.

   Only explicit Discard throws changed words away, and an accidental Discard loses
   nothing for good: ⌘Z puts the discarded words back in the rewrite's draft and opens its
   message on them (records/undo.js, `takeDiscard`). Where the close leaves the user
   decides when ⌘Z reaches it (below). On the message's Edit control ⌘Z is Leaf's, and the
   discard's notice shows its Undo at once. The thread's reply box keeps ⌘Z for its own
   words, so from there ⌘Z reaches the discard once the user leaves the box, and the
   notice shows its Undo then. The notice answers the user's own gesture with a press, so
   it stays past its time until the first input after it (transport/notifications.js,
   `showNotice`), and the Escape that leaves the box within that time shows its Undo.

   The editor stands where the message stood and as it read (browser/AGENTS.md,
   "Typed words survive"): a comment box over the message's body, every line of its words
   where it stood and broken where it broke, its pictures under them as the message
   draws them (`shelf`), each with the removal mark a rewrite adds, and the field's
   frame and padding in the room around them (response.css, `.lf-msg-editor`). Discard
   and Save stand among the message's head controls as glyphs, where its Edit stood
   (`.lf-msg-edit-actions`), standing over the end of a short head's labels on the
   message's ground (controls.css), so the head's words stay where they stood. The
   thread's Resolve leaves its row while the
   rewrite is open (response.css), and a message of pictures alone gains the line the
   caret needs for words.
   Rejected, by the user: the thread's reply box at its own width and
   padding, with the pictures in a draft's cropped shelf
   over it, which pushes the words down by the pictures' height and rewraps them in
   the panel. Rejected too: a box painted around the words with no padding of
   its own, which reads as a thinner field than the reply box beside it.

   A double click on the message or a press on its Edit control opens it. The keyboard
   opens it with ↑: from the thread's empty reply box, the user's latest message, and
   from the start of an open rewrite not yet changed, their message before it, so Edit
   takes no Tab stop in every thread the user opened. A resolved card shows no reply
   box; Enter on it reopens it into that box, as replying there starts, since a saved
   rewrite reopens it anyway, and ↑ goes on from there. Every reader that draws a
   message offers its rewrite, a package's primary thread view drawing it on its own as Feed
   mode does among them: one owner per thread (`threadRewrites`) gives each the same
   ↑, landing and putting aside, over the views that reader draws. Resume writing
   (`g i`) opens a rewrite whose words were kept on the message where a message part
   opens (`openRewriteAt`). Opening brings the editor into view. Enter and Mod+s save;
   Discard closes it and throws away changed words; Escape and Back close it while
   keeping changed words (showing an "Edit kept" notice and an "unsaved edit" badge until
   reopened or resumed); opening another rewrite in the thread puts this one aside,
   keeping them. Discard and an unchanged Escape take back the gesture that opened the
   rewrite, so they return the user to where that gesture started. A rewrite ↑ opened is
   a rung below the thread's reply box, and discarding or closing it unchanged hands the
   user to that box, or, in a thread showing none, onto the thread (`land`). A rewrite
   opened on its message, by a press on Edit, a double click, Resume writing or ⌘Z,
   returns the user to the message's Edit control, where a changed Escape or Back lands
   too (beside the badge, rather than in the reply box whose caret would raise a phone's
   keyboard and cover the notice).
   Rejected: every close handing the user to the reply box, where ⌘Z is the box's own,
   so after a stray press on Discard ⌘Z seemed to do nothing and no Undo showed until
   the user left the box. Enter leaves the box for the thread, as every send does (`saved`;
   records/thread/landing.js, `landSent`), whether it saves words or finds none changed; `c`
   then ↑ opens the next rewrite. The user chose the thread for a send; Save follows
   because a key pressed just after it most often leaves the box for the thread, and in
   the box a walk key types a letter.
   Rejected: Save handing the user back to the reply box, ↑'s rung, where that letter
   landed, or, in a resolved thread the save reopens, to the box it then draws. Save sends
   through the one ledger, which draws the new words on the message in the gesture
   (`foldThreads`), and a refusal gives its words back to the draft and takes the user
   who has done nothing since back into the box, where they left the caret; else the
   message says it holds them beside the words it stands at. A rewrite names the
   revision it was written over, and the log refuses it once another tab has
   rewritten the message since; opening a rewrite shows what its thread holds, so it
   starts from the words as they stand. Until the user changes them, the editor
   follows the message: a rewrite the reader draws on it, such as one held back as
   news until the editor opened, moves the editor's words and revision too. Words the
   message already says are no rewrite, so saving them closes the editor and sends
   nothing. Saving no words at all deletes the message (events.md, "Messages"), which
   then reads Deleted in its place (messages.js): a box emptied of words says so
   before the press, its field reading Delete message and its Save turning to Delete,
   so no dialog asks again: ⌘Z takes a saved rewrite back, a deletion as any other
   (records/undo.js). Rejected: refusing an empty rewrite, which left a Save that
   drew as live and did nothing, so the user typed a placeholder such as "[removed]"
   over their words (the user's decision); and deleting by withdrawing the message
   (`undo`), which nothing could then take back, as ⌘Z takes back a deletion. ⌘Z
   withdraws the message the user sent last instead, and the empty save deletes an
   older one (the user's decision). */
import { Atom, UiAtom } from "/vendor/effect-ui.js";
import { runsIf } from "../../dom/keyboard/key-reading.js";
import {
  clearDraft,
  draftHasContent,
  dropWritingPlace,
  loadDraft,
  activeDraft,
  isRewrite,
  rewriteContext,
  saveDraft,
  savedWritingSelection,
} from "../drafts.js";
import { discardDraft, sendDraft } from "../draft-delivery.js";
import { readAttachedMedia, writeAttachedMedia } from "../media.js";
import { TEXT_FIELD } from "../../dom/control-selectors.js";
import { focusDestination } from "../../dom/focus.js";
import { holdCurrentLocation } from "../../dom/focus-holds.js";
import { seenRect } from "../../dom/geometry.js";
import { revealEditor } from "./reply-landing.js";
import { landSent } from "./landing.js";
import { showHeld } from "./held-news.js";
import { openFoldOver } from "./summary-ranges.js";
import { messageAround } from "./thread-keys.js";
import { dismissReply } from "./replies.js";
import { PENDING } from "../../state/thread/identity.js";
import { Notifications } from "../../transport/notifications.js";
import { sizeObserver } from "../../lib/frame-pass.js";
import { retainUserIntent } from "../../dom/user-intent.js";
import { Errors } from "../../transport/errors.js";
import { getService } from "../../base/document-context.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { readAtom, until } from "../../base/state-atom.js";
import type { MessageReading } from "./messages.js";
import { firstEditorForContext } from "../draft-editors.js";
import { sessionAt } from "../editor-sessions.js";
import type { ThreadActs } from "./actions.js";

type LeafTextElement = HTMLElementTagNameMap[typeof TEXT_FIELD];
type EditOptions = NonNullable<Parameters<ThreadActs["edit"]>[3]>;
type SendRewrite = (
  text: string,
  options: EditOptions,
) => ReturnType<ThreadActs["edit"]>;
type OpenRewrite = Readonly<{
  thread: string;
  // The drawing of the thread the editor stands in, by the scope its messages report
  // under (thread-keys.ts, `messageScopes`), null once that drawing gives it up
  // (`releaseRewrite`), so another view of the message, or its next one, claims it.
  owner: string | null;
  // The drawing that gave it up, which goes on drawing it until another claims it.
  left?: string;
  // Whether the editor has yet to take the user, as each request for it asks.
  entering: boolean;
  // Whether ↑ opened it, a rung below the thread's reply box.
  walked: boolean;
}>;

// The open rewrites, each by its message's key.
const openRewrites = Atom.make<ReadonlyMap<string, OpenRewrite>>(new Map()).pipe(
  Atom.keepAlive,
);
const rewriteOwnerAtom = Atom.family((id: string) =>
  Atom.make((get) => get(openRewrites).get(id) ?? null),
);
/** Whether `node` stands in a message being rewritten: in its box, or on its Save or
 *  Discard (editor-sessions.js, `sessionAt`). */
export const inRewrite = (node: Node | null) => {
  const session = sessionAt(node);
  return session !== null && isRewrite(session);
};

/** Reactive per-message rewrite ownership read by `ThreadMessage`. */
export const RewriteOwner = UiAtom.family(rewriteOwnerAtom, {
  name: "RewriteOwner",
});

const keptRewriteAtom = Atom.family((id: string) =>
  Atom.make(
    (get) =>
      get(rewriteOwnerAtom(id)) === null &&
      Boolean(activeDraft(get, rewriteContext(id))?.text),
  ),
);

/** Reactive per-message kept-rewrite state read by `ThreadMessage`. */
export const KeptRewrite = UiAtom.family(keptRewriteAtom, {
  name: "KeptRewrite",
});

// Whether the open rewrite of `id` holds no words of the user's own, so that opening
// another rewrite in its thread closes it. Words the message already says leave no
// draft (`saveRewrite`), so a rewrite edited back to them counts as unchanged. The
// words, caret and history of a rewrite move with its editing session from one
// surface's box to the next (records/editor-sessions.js).
const isUnchanged = (id: string) => !draftHasContent(rewriteContext(id));

function setOpen(id: string, state: OpenRewrite | null) {
  documentRuntime.registry.update(openRewrites, (open) => {
    const next = new Map(open);
    if (state) next.set(id, state);
    else next.delete(id);
    return next;
  });
}

/** Claim a released open rewrite of `id` for `drawing`. */
export function claimReleasedRewrite(id: string, drawing: string) {
  const state = readAtom(rewriteOwnerAtom(id));
  if (!state || state.owner !== null) return false;
  const { thread, entering } = state;
  Atom.batch(() => {
    setOpen(id, { thread, owner: drawing, entering, walked: false });
    openFoldOver(thread, id);
  });
  return true;
}

/** The view drawing `id`'s editor in `drawing` unmounted or is leaving; if the user
 *  changed its words, or stands in it or on its Save or Discard, another mounted
 *  view or the next view of `id` takes it, otherwise the editor closes. */
export function releaseRewrite(id: string, drawing: string) {
  const state = readAtom(rewriteOwnerAtom(id));
  if (state?.owner !== drawing) return;
  const held = sessionAt(holdCurrentLocation()?.node) === rewriteContext(id);
  if (!held && isUnchanged(id)) {
    closeRewrite(id, { discard: true });
    return;
  }
  setOpen(id, { ...state, owner: null, left: drawing });
}

/** Open a rewrite of `id`, a message of thread `thread`, in `drawing`, whose editor
 *  takes
 *  the user as it draws, and again where it stands already. In one change: a view of
 *  `id` elsewhere stops drawing its editor, any unchanged open rewrite of another
 *  message in `thread` closes, the thread shows what it holds and opens the fold over
 *  `id`, and the user is no longer writing the thread's reply, which keeps its
 *  words. */
export function openRewrite(
  id: string,
  drawing: string,
  thread: string,
  { walked = false }: { walked?: boolean } = {},
) {
  Atom.batch(() => {
    showHeld(thread);
    for (const [other, open] of readAtom(openRewrites))
      if (other !== id && open.thread === thread && isUnchanged(other))
        closeRewrite(other, { discard: true });
    setOpen(id, { thread, owner: drawing, entering: true, walked });
    openFoldOver(thread, id);
    dismissReply(thread);
  });
}

/** Open the rewrite of the message `key` of thread `thread` where a route landed on it,
 *  at `landed`, and answer the box its words are in once its editor has taken the user:
 *  none where `landed` draws another message, or one the user may not rewrite. */
export async function openRewriteAt(landed: Element, key: string, thread: string) {
  const drawn = messageAround(landed);
  if (drawn?.key !== key) return null;
  openRewrite(key, drawn.scope, thread);
  const { field } = await until((get) => {
    const open = get(rewriteOwnerAtom(key));
    return open?.entering
      ? null
      : { field: open && firstEditorForContext(rewriteContext(key))?.input };
  });
  return field ?? null;
}

/** One thread's rewrites as a reader draws them, whatever shape it lays the thread out
 * in: a whole card, or a package's parts, such as Feed mode's one message each. Each
 * message view takes `edit`, as its commands' `edit`.
 *
 * `messages` answers the reader's `MessageReading`s of the thread in its order;
 * `drawing(message)` names the drawing the reader draws the message in (`openRewrite`);
 * `box` answers the thread's reply box, or null where the reader shows none; `home(node)`
 * answers the drawn thread around message `node`, which the user is on once the
 * editor goes where the box is out of view. */
export function threadRewrites({
  messages,
  drawing,
  box,
  home,
}: {
  messages: () => readonly MessageReading[];
  drawing: (message: MessageReading) => string | undefined;
  box: () => Element | null;
  home: (node?: Element) => Element;
}) {
  // The user's latest words the reader draws before message `before`, which ↑ opens
  // from the start of a rewrite already open. A message with no words, such as a bare
  // drawing, is passed over; none while the words found cannot be rewritten (such as a
  // message being withdrawn) rather than older words.
  const lastEditable = (before: string) => {
    const all = messages();
    const end = all.findIndex(({ key }) => key === before);
    const message = all
      .slice(0, Math.max(end, 0))
      .findLast(
        (item) =>
          item.author === "user" &&
          item.body.kind !== "reaction" &&
          Boolean(item.body.text),
      );
    return message?.editable ? message : null;
  };
  const walk = (message: MessageReading | null | undefined) => {
    const at = message && drawing(message);
    if (at) openRewrite(message.key, at, message.thread, { walked: true });
  };
  return {
    edit: {
      // The rung above a rewrite Discard or unchanged Escape takes back is the thread's reply box,
      // where ↑ came from, while it is in view; a thread showing none, as a resolved
      // one, or one whose box is off screen, hands the user on as a send does. Coming back
      // to the empty box begins no reply (replies.js), so an answer that waited shows.
      land: (message: Element) => {
        const input = box();
        if (input && seenRect(input, new Map())) focusDestination(input, "return");
        else landSent(home(message));
      },
      // A save lands on the thread, as every send does.
      saved: (message: Element) => landSent(home(message)),
      // Whether the user has words before message `key` that ↑ from its rewrite opens.
      hasPrevious: (key: string) => lastEditable(key) !== null,
      previous: (key: string) => walk(lastEditable(key)),
      // Opens message `key` as ↑ from the thread's empty reply box does.
      walk: (key: string) => walk(messages().find((message) => message.key === key)),
      reveal: (message: Element, caretLine: Element) =>
        revealEditor(message, caretLine),
    },
  };
}

export function closeRewrite(id: string, { discard }: { discard: boolean }) {
  setOpen(id, null);
  if (!discard) return;
  const ctx = rewriteContext(id);
  clearDraft(ctx);
  dropWritingPlace(ctx);
}

// ---------------------------------------------------------------------------
// The rewrite's box
// ---------------------------------------------------------------------------

/** What a rewrite's box says and does (records/comment-field.js), drawn
 *  over the message's body with its Save in the message's head (`seated`): its words
 *  are the rewrite's draft, else the message's own (`blank`), its pictures stand where
 *  the message draws them (`shelf`), an emptied box says it deletes the message
 *  and its Save turns to Delete, and Enter and Mod+s save it. A draft started from the
 *  message's words while no box shows them, as a picture landing after Escape starts
 *  one, keeps the revision `base` those words come from, as an edit's draft does
 *  (`saveRewrite`). ↑ walks to the message before while the box is unchanged and the
 *  caret stands at its start, ahead of the field's own ↑ (`startRows`); words the user
 *  changed hold ↑ for the caret, as a reply box holding words does. Escape closes the
 *  editor, keeping an edit, ahead of the way back to the thread every box in one
 *  offers. */
export function rewriteField(
  id: string,
  said: string,
  base: string,
  words: string,
  hasPrevious: boolean,
) {
  const unchanged = !words.trim() || words === said;
  const deletes = !words.trim();
  return {
    draft: rewriteContext(id),
    name: "edit",
    label: `Edit message: ${said.slice(0, 60)}`,
    // The field shows its hint only once emptied, when saving deletes the message.
    hint: "Delete message",
    sends: deletes ? "delete" : "save",
    action: deletes ? "delete" : "save",
    sendClass: "lf-msg-control lf-msg-edit-save",
    extraSendKeys: ["Mod+s"],
    content: "always" as const,
    seated: true,
    shelf: "message" as const,
    blank: { text: said, payload: { over: base } },
    inThread: true,
    startRows: [
      {
        command: "message.edit.previous",
        title: "edit previous message",
        description: "When the box is unchanged and the caret is at its start",
        keys: ["ArrowUp"],
        does: runsIf(unchanged && hasPrevious),
      },
    ],
    rows: [
      {
        command: "message.edit.close",
        title: unchanged ? "close" : "close — edit kept",
        keys: ["Escape"],
        does: "runs" as const,
      },
    ],
  };
}

// What the rewrite of message `id` holds: its draft's words, emptied ones too, else the
// message's own.
const rewriteWords = (id: string, said: string) =>
  loadDraft(rewriteContext(id))?.text ?? said;
/** What the message already says, exactly, and nothing at all, leave no rewrite to keep,
 *  take back or walk past. */
const rewriteUnchanged = (id: string, said: string) => {
  const whole = rewriteWords(id, said);
  return !whole.trim() || whole === said;
};

/** The revision the rewrite of message `id` is written over, which the log holds it to:
 *  the one its kept words were written over, else the message as it stands now
 *  (`base`), which the box follows until the user changes its words. */
const rewriteBase = (id: string, base: string) => {
  const payload = loadDraft(rewriteContext(id))?.payload;
  return payload && "over" in payload && typeof payload.over === "string"
    ? payload.over
    : base;
};

/** The rewrite of message `id` opens on words kept from an earlier opening: where the
 *  message has changed since they were written, the user is told what it says now,
 *  and the kept words go over it, the revision they are written over now. Words kept
 *  over the user's own edit still sending name it by its pending id, which is no
 *  change of anyone else's. An emptied rewrite keeps no words, so it opens on the
 *  message's own rather than an empty box in its place. */
export function openedRewrite(id: string, said: string, base: string) {
  const ctx = rewriteContext(id);
  const kept = loadDraft(ctx);
  if (kept && !draftHasContent(ctx)) {
    clearDraft(ctx);
    return;
  }
  const over = rewriteBase(id, base);
  if (!kept || over === base) return;
  if (!over.startsWith(PENDING))
    getService(Errors).raiseError(
      `This message changed since this edit began. It now says: “${said}”`,
    );
  saveDraft(ctx, kept.text, { over: base });
}

/** Saves the user's words in the rewrite of message `id` to its draft, with the
 *  revision they are written over. Words exactly as the message says them (`said`)
 *  clear the draft instead, and the box shows the message's own words again. Leading
 *  and trailing space is part of what a rewrite sends, as a suggestion's newline is, so
 *  the comparison is exact. */
export const saveRewrite = (id: string, value: string, said: string, base: string) =>
  value === said
    ? clearDraft(rewriteContext(id))
    : saveDraft(rewriteContext(id), value, { over: rewriteBase(id, base) });

/** The rewrite of message `id` holds the words its box shows, which it keeps under the
 *  user as another device saves or discards them (records/comment-field.js, `follow`),
 *  so every act on the rewrite, drawn in `message`, acts on what the user sees. */
export function holdShown(
  id: string,
  said: string,
  base: string,
  message: Element | null,
) {
  const field = message?.querySelector<LeafTextElement>(`.lf-msg-editor ${TEXT_FIELD}`);
  const { text, paths } = readAttachedMedia(rewriteWords(id, said));
  if (field && field.value !== text)
    saveRewrite(id, writeAttachedMedia(field.value, paths), said, base);
}

/** How a rewrite of the message `id`, which says `said`, ends: where the user lands as
 *  it closes, `land` for a close and `saved` for a save, and `back` into it where
 *  the log refuses that save, the message view's own close (`closed`), and whether ↑
 *  opened it (`walked`). */
export type RewriteEnding = {
  id: string;
  said: string;
  walked: boolean;
  land: () => unknown;
  saved: () => unknown;
  back: () => unknown;
  closed: (options: { discard: boolean; fallbackLand: boolean }) => void;
};
// The rewrite closes where its landing puts the user: a closing box shows no more of
// its draft, settled by a save.
const leave = (
  id: string,
  discard: boolean,
  landing: (() => unknown) | null,
  says: string | null,
) => {
  landing?.();
  closeRewrite(id, { discard });
  if (says) getService(Notifications).announce(says);
};
const finish = (
  { closed }: RewriteEnding,
  discard: boolean,
  fallbackLand: boolean,
  says: string | null,
) => {
  if (says) getService(Notifications).announce(says);
  closed({ discard, fallbackLand });
};

/** Discard: the editor closes and throws away changed words, which ⌘Z puts back
 *  (records/undo.js, `takeDiscard`); an unchanged one only stops editing. */
export function discardRewrite(ending: RewriteEnding) {
  const { id, said, walked, land } = ending;
  const says = rewriteUnchanged(id, said) ? "Stopped editing" : null;
  if (!says) discardDraft(rewriteContext(id));
  if (walked) return leave(id, true, land, says);
  finish(ending, true, true, says);
}

/** Escape and Back: the editor closes keeping changed words, which the message says it
 *  holds (`KeptRewrite`). */
export function keepRewrite(ending: RewriteEnding) {
  if (rewriteUnchanged(ending.id, ending.said)) return discardRewrite(ending);
  finish(ending, false, false, null);
  getService(Notifications).notice("Edit kept", { about: "edit" });
}

/** Save: words the message already says close the editor and send nothing; any others
 *  go to the log over the revision they were written over, and an empty box deletes the
 *  message. The send's own paint, which draws the new words on the message, closes the
 *  editor too in the same flush, so the message changes once. Saved words leave nothing
 *  to resume; a refusal gives them back to the draft and opens the editor on them again
 *  for the user who has done nothing since, saying what the message says now where
 *  another tab has rewritten it (`openedRewrite`). */
export async function sendRewrite(
  { id, said, saved, back }: RewriteEnding,
  base: string,
  send: SendRewrite,
) {
  const raw = rewriteWords(id, said);
  if (raw === said) return leave(id, true, saved, "No change to save");
  const ctx = rewriteContext(id);
  const deleting = !raw.trim();
  const over = rewriteBase(id, base);
  // The message takes the words as its editor goes, in one change, so no draw has neither.
  let flight: ReturnType<SendRewrite> | null = null;
  Atom.batch(() => {
    flight = sendDraft(
      ctx,
      () => rewriteWords(id, said) === raw,
      (attempt) => send(deleting ? "" : raw, { attempt, base: over }),
      { back },
    );
    leave(id, false, saved, deleting ? "Message deleted" : null);
  });
  await flight;
}

/** The rewrite's editor takes the user, as ↑ or a press opening it does: the caret where
 *  the user left it in a kept edit, else after its words, the box's last line brought
 *  into view, and kept there while the box settles its size, until the user's word on
 *  seeing it changes. Gives back the settling's end. */
export function enterRewrite(
  id: string,
  node: HTMLElement,
  reveal: (caretLine: Element) => void,
) {
  const input = node.querySelector<LeafTextElement>(TEXT_FIELD);
  const foot = node.querySelector(".lf-msg-edit-foot");
  if (!input || !foot) return () => {};
  const end = input.value.length;
  focusDestination(input, "move", {
    caret: savedWritingSelection(rewriteContext(id)) ?? [end, end],
  });
  documentRuntime.registry.update(openRewrites, (open) => {
    const now = open.get(id);
    return now ? new Map(open).set(id, { ...now, entering: false }) : open;
  });
  reveal(foot);
  const mayReveal = retainUserIntent();
  const settling = sizeObserver((_entries, observer) => {
    if (!mayReveal() || !node.isConnected) return observer.disconnect();
    reveal(foot);
  });
  settling.observe(node);
  return () => settling.disconnect();
}
