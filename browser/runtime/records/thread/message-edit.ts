/* The user rewriting a message of their own, where the message stands.

   A message the user wrote with words is theirs to rewrite (`editable`), and the rewrite
   is a turn the agent answers (events.md, `edit`). Two facts make up a rewrite, each
   with the owner its kind has elsewhere:

   - Its words are a draft under `rewrite:<message id>` (records/drafts.js), once the user
     changes them, so they survive a reload, reach every tab, and come back on a
     refusal. Discard and Save settle them; words left by Escape, Back, a reload, or a
     refusal wait in the draft, the message saying it holds them (`KeptRewrite`), and
     opening the rewrite again finds them. Words the message already says, and no words
     at all, are no rewrite to keep: neither is kept, and a box with no draft holds the
     message's own words, in this tab and in every other.
   - That an editor stands open is disclosure, this document's mechanical state, held
     here by message id. One view of the message draws it: the one it was opened in,
     or, once that view goes while the editor holds changed words or focus, another
     mounted view or the next view of the message, which takes the editor as a
     replacement node takes words and caret. An unchanged editor without focus closes
     when its view goes. A view in another tab draws the
     message as it was, since nothing the user did there asked it to change. A thread
     holds one open editor whose words are the message's own: opening another closes
     it, as ↑ to an earlier message does. One whose words the user changed stays open
     until a key or press of theirs puts it away, so a second press elsewhere in the
     thread opens a second editor beside it, each named for its message.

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
   draws them (`sentMedia`), each with the removal mark a rewrite adds, and the field's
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
   message offers its rewrite, a package's primary reader drawing it on its own as Feed
   mode does among them: one owner per thread (`threadRewrites`) gives each the same
   ↑, landing and putting aside, over the views that reader draws. Resume writing
   (`g i`) opens a rewrite whose words were kept on the message where a message part
   opens (`openMessageEditIn`). Opening brings the editor into view. Enter and Mod+s save;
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
   (`foldThreads`), and a refusal gives its words back to the draft, the message saying
   it holds them beside the words it stands at. A rewrite names the revision it was
   written over, and the log refuses it once another tab has rewritten the message
   since; opening a rewrite shows what its thread holds, so it starts from the words as
   they stand. Until the user changes them, the editor follows the message: a rewrite
   the reader draws on it, such as one held back as news until the editor opened,
   moves the editor's words and revision too. Words the message already says are no
   rewrite, so saving them closes the editor and sends nothing. Saving no words at all
   deletes the message (events.md, "Messages"), which then reads Deleted in its place
   (messages.js): a box emptied of words says so before the press, its field reading
   Delete message and its Save turning to Delete, so no dialog asks again: ⌘Z takes a
   saved rewrite back, a deletion as any other (records/undo.js).
   Rejected: refusing an empty rewrite, which left a Save that drew as live and did
   nothing, so the user typed a placeholder such as "[removed]" over their words (the
   user's decision); and deleting by withdrawing the message (`undo`),
   which nothing could then take back, as ⌘Z takes back a deletion. ⌘Z withdraws the
   message the user sent last instead, and the empty save deletes an older one (the
   user's decision). */
import { Atom, UiAtom } from "/vendor/effect-ui.js";
import {
  clearDraft,
  draftHasContent,
  loadDraft,
  rewriteContext,
  saveDraft,
  tellDraft,
} from "../drafts.js";
import { forgetWritingPlace, mirrorDraft, watchDraft } from "../draft-editors.js";
import { discardDraft, sendDraft } from "../draft-delivery.js";
import { TEXT_FIELD } from "../../dom/control-selectors.js";
import { messageWithId } from "./selectors.js";
import { caretAtKey, fieldCaret, readCaret } from "../../dom/focus-targets.js";
import { focusDestination, focused } from "../../dom/focus.js";
import { seenRect } from "../../dom/geometry.js";
import { revealEditor } from "./reply-landing.js";
import { landInThread, landSent } from "./landing.js";
import { PENDING } from "../../state/thread/identity.js";
import { declareKeys } from "../../dom/keyboard/outside-keys.js";
import { sayRan } from "../../dom/keyboard/key-scopes.js";
import { Notifications } from "../../transport/notifications.js";
import { sizeObserver } from "../../lib/frame-pass.js";
import { retainUserIntent } from "../../dom/user-intent.js";
import { offer, offerAction } from "../../lib/controls.js";
import { Errors } from "../../transport/errors.js";
import { getService } from "../../base/document-context.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import {
  createStateAtom,
  invalidate,
  invalidation,
  readAtom,
  type AtomRead,
} from "../../base/state-atom.js";
import type { MessageReading } from "./messages.js";
import type { createThreadActions } from "./actions.js";
import type { WireInput } from "../composition-input.js";

type LeafTextElement = HTMLElementTagNameMap[typeof TEXT_FIELD];
type EditOptions = NonNullable<
  Parameters<ReturnType<typeof createThreadActions>["edit"]>[3]
>;
type SendRewrite = (
  text: string,
  options: EditOptions,
) => ReturnType<ReturnType<typeof createThreadActions>["edit"]>;
type RewriteOwnerState = {
  readonly owner: string | null;
  readonly thread: string;
} | null;
type RewriteEditorOptions = {
  id: string;
  // The scope the editor's box and controls name, where its Escape works.
  scope: string;
  wireInput: WireInput;
  said: () => string;
  base: () => string;
  send: SendRewrite;
  land: () => unknown;
  saved: () => unknown;
  previous: () => Element | null;
  reveal: (caretLine: Element) => void;
  onClose: (options: { discard: boolean; fallbackLand: boolean }) => void;
};

// What a message's view answers by opening its rewrite, as a press on its Edit control.
// `detail.walked` is true when ↑ reached the message from the reply box or another rewrite.
export const OPEN_MESSAGE_EDIT = "lf-open-message-edit";

// Per-message open rewrite owner: null when closed, `{ owner, thread }` while open
// (`owner: null` once an owning surface unmounts with changed words so another mounted
// view or the next view of the message claims it).
const rewriteOwnerAtom = Atom.family((_id: string) =>
  Atom.make<RewriteOwnerState>(null).pipe(Atom.keepAlive),
);
const openIds = new Set<string>();

/** Reactive per-message rewrite ownership read by `ThreadMessage`. */
export const RewriteOwner = UiAtom.family(rewriteOwnerAtom, {
  name: "RewriteOwner",
});

// Rewrites whose words are on their way to the log: neither open nor kept.
const sendingIds = createStateAtom<ReadonlySet<string>>(new Set());
const rewriteDraftAtom = Atom.family((id: string) =>
  Atom.make((get) => {
    const off = watchDraft(rewriteContext(id), () => get.refreshSelf());
    get.addFinalizer(off);
    return draftHasContent(rewriteContext(id));
  }),
);
const keptRewriteAtom = Atom.family((id: string) =>
  Atom.make(
    (get) =>
      get(rewriteOwnerAtom(id)) === null &&
      !get(sendingIds.atom).has(id) &&
      get(rewriteDraftAtom(id)),
  ),
);

/** Reactive per-message kept-rewrite state read by `ThreadMessage`. */
export const KeptRewrite = UiAtom.family(keptRewriteAtom, {
  name: "KeptRewrite",
});

// Live mounted rewrite editors (each returning whether its words are unchanged) and the
// last owning `<leaf-text>` per open rewrite, whose words, caret and history the next
// field takes up across surface moves (`LeafText.held`).
const liveEditors = new Map<string, () => boolean>();
const lastInputs = new Map<string, LeafTextElement>();
const isUnchanged = (id: string) =>
  liveEditors.get(id)?.() ?? !draftHasContent(rewriteContext(id));

function setOpen(id: string, state: RewriteOwnerState) {
  if (state !== null) openIds.add(id);
  else openIds.delete(id);
  documentRuntime.registry.set(rewriteOwnerAtom(id), state);
}

function setSending(id: string, inFlight: boolean) {
  const current = sendingIds.peek();
  if (current.has(id) === inFlight) return;
  const next = new Set(current);
  if (inFlight) next.add(id);
  else next.delete(id);
  sendingIds.set(next);
}

/** Claim a released open rewrite of `id` for `surface`. */
export function claimReleasedRewrite(id: string, surface: string) {
  const state = readAtom(rewriteOwnerAtom(id));
  if (!state || state.owner !== null) return false;
  setOpen(id, { owner: surface, thread: state.thread });
  return true;
}

/** The surface drawing `id`'s editor unmounted; if the user changed its words or kept
 *  focus in it, another mounted view or the next view of `id` takes it, otherwise the
 *  unchanged unfocused editor closes. */
export function releaseRewrite(id: string, surface: string) {
  const state = readAtom(rewriteOwnerAtom(id));
  if (state?.owner !== surface) return;
  const held = focused(readAtom) === lastInputs.get(id);
  if (!held && isUnchanged(id)) {
    closeRewrite(id, { discard: true });
    return;
  }
  setOpen(id, { owner: null, thread: state.thread });
}

/** Open a rewrite of `id`, a message of thread `thread`, in `surface`. Another surface
 *  drawing `id` stops drawing its editor reactively, and any unchanged open rewrite on
 *  another message in `thread` closes in the same batch. */
export function openRewrite(id: string, surface: string, thread: string) {
  Atom.batch(() => {
    for (const other of [...openIds]) {
      if (other === id) continue;
      const state = readAtom(rewriteOwnerAtom(other));
      if (state?.thread !== thread) continue;
      if (isUnchanged(other)) closeRewrite(other, { discard: true });
    }
    setOpen(id, { owner: surface, thread });
  });
}

// The requests from outside a thread to open a rewrite (`openMessageEditIn`), by the
// message's id, each waiting for the rewrite's editor to take the user (`enter`).
const entering: Map<string, (field: LeafTextElement | null) => void> = new Map();

/** Close a rewrite if `surface` still owns it (leaving any draft kept) and settle any
 *  pending `openMessageEditIn` for `id` with null. */
export function rejectRewrite(id: string, surface: string) {
  if (readAtom(rewriteOwnerAtom(id))?.owner === surface)
    closeRewrite(id, { discard: false });
  entering.get(id)?.(null);
  entering.delete(id);
}

// Open the rewrite of message `id` where `thread`, a drawn thread, shows it, and answer
// the box its words are in once its editor has taken the user: none where the thread
// does not draw that message as one the user may rewrite, whose element leaves the
// request uncancelled (records/thread/transcript.js), and none for a request a newer
// one for the same message replaced.
export function openMessageEditIn(thread: Element | null, id: string) {
  const message = thread?.querySelector(messageWithId(id));
  return new Promise<LeafTextElement | null>((entered) => {
    entering.get(id)?.(null);
    entering.set(id, entered);
    const request = new CustomEvent(OPEN_MESSAGE_EDIT, { cancelable: true });
    if (!message || message.dispatchEvent(request)) {
      entering.delete(id);
      entered(null);
    }
  });
}

export const openWalkedRewrite = (node: Element | null) =>
  node?.dispatchEvent(
    new CustomEvent(OPEN_MESSAGE_EDIT, {
      cancelable: true,
      detail: { walked: true },
    }),
  );

/** One thread's rewrites as a reader draws them, whatever shape it lays the thread out
 * in: a whole card, or a package's parts, such as Feed mode's one message each. Each
 * message view takes `edit`, as its commands' `edit`; the reader's reply box takes
 * `editLast`, its ↑ route.
 *
 * `messages` answers the reader's `MessageReading`s of the thread in its order;
 * `messageNode(id)` finds the drawn `.lf-msg` element for `id`;
 * `box` answers the thread's reply box, or null where the reader shows none; `home(node)`
 * answers the drawn thread around message `node`, which the user is on once the
 * editor goes where the box is out of view; `opening()` runs the reader's own share
 * when a rewrite opens, such as showing held news. */
/** The user's latest words among `messages`, or the latest before message `before`, which
 *  ↑ opens: from the empty reply box, or from the start of a rewrite already open. A
 *  message with no words, such as a bare drawing, is passed over; none while the words
 *  found cannot be rewritten, such as a message still sending, rather than older words. */
export function lastEditableIn(
  messages: readonly MessageReading[],
  before: string | null = null,
) {
  const end =
    before === null ? messages.length : messages.findIndex(({ id }) => id === before);
  const message = messages
    .slice(0, Math.max(end, 0))
    .findLast(
      (item) =>
        item.author === "user" &&
        item.body.kind !== "reaction" &&
        Boolean(item.body.text),
    );
  return message?.editable ? message : null;
}

export function threadRewrites({
  messages,
  messageNode,
  box,
  home,
  opening = () => {},
}: {
  messages: () => readonly MessageReading[];
  messageNode: (id: string) => Element | null;
  box: () => Element | null;
  home: (node?: Element) => Element;
  opening?: () => void;
}) {
  // Moves as the reader presents the thread (`drawn`), so the reply box's ↑ row, which
  // reads it through `get`, moves when the user's editable messages change.
  const drawn = invalidation();
  // The user's latest words the reader draws, or the latest before message `before`,
  // which ↑ opens: from the empty reply box, or from the start of a rewrite already
  // open. A message with no words, such as a bare drawing, is passed over; none while
  // the words found cannot be rewritten, such as a message still sending, rather than
  // older words.
  const lastEditable = (before: string | null = null) =>
    lastEditableIn(messages(), before);
  return {
    edit: {
      // The rung above a rewrite Discard or unchanged Escape takes back is the thread's reply box,
      // where ↑ came from, while it is in view; a thread showing none, as a resolved
      // one, or one whose box is off screen, hands the user on as a send does.
      land: (message: Element) => {
        const input = box();
        if (input && seenRect(input, new Map())) landInThread(input);
        else landSent(home(message));
      },
      // A save lands on the thread, as every send does.
      saved: (message: Element) => landSent(home(message)),
      previous: (id: string) => {
        const before = lastEditable(id);
        return before ? messageNode(before.id) : null;
      },
      opening,
      reveal: (message: Element, caretLine: Element) =>
        revealEditor(message, caretLine),
    },
    editLast: {
      available: (get: AtomRead) => {
        get(drawn);
        return Boolean(lastEditable());
      },
      open: () => {
        const last = lastEditable();
        if (last) openWalkedRewrite(messageNode(last.id));
      },
    },
    drawn: () => invalidate(drawn),
  };
}

export function closeRewrite(id: string, { discard }: { discard: boolean }) {
  lastInputs.delete(id);
  setOpen(id, null);
  if (!discard) return;
  const ctx = rewriteContext(id);
  clearDraft(ctx);
  tellDraft(ctx, null);
  forgetWritingPlace(ctx);
}

/** Attach one rewrite editor inside Effect UI's `.lf-msg-editor` (`node`) and
 *  `.lf-msg-edit-actions` (`actions`). Restores caret and CodeMirror history from a
 *  previous surface's field (`LeafText.held`), wires `wireInput`, `mirrorDraft`,
 *  and Escape keys, and returns `{ input, follow, enter, dispose }`. */
export function attachRewriteEditor(
  node: HTMLElement,
  actions: HTMLElement,
  {
    id,
    scope,
    wireInput,
    said,
    base: currentBase,
    send,
    land,
    saved,
    previous,
    reveal,
    onClose,
  }: RewriteEditorOptions,
) {
  const ctx = rewriteContext(id);
  // The revision these words are written over, which the log holds the rewrite to: the
  // message as it stands now. Words kept from an earlier opening carry the revision
  // they were written over; where the message has changed since, the user is told what
  // it says now before the kept words go over it.
  let base = currentBase();
  const kept = loadDraft(ctx);
  const payload = kept?.payload;
  const keptOver =
    payload && "over" in payload && typeof payload.over === "string"
      ? payload.over
      : null;
  // Words kept over the user's own edit still sending name it by its pending id, which
  // is no change of anyone else's.
  if (keptOver && keptOver !== base && !keptOver.startsWith(PENDING))
    getService(Errors).raiseError(
      `This message changed since this edit began. It now says: “${said()}”`,
    );
  const input = offer(TEXT_FIELD);
  input.name = "edit";
  const cancel = offerAction("symbol", "lf-msg-control lf-msg-edit-cancel", undefined, {
    action: "discard",
  });
  cancel.type = "button";
  // The box's last line, where the caret stands on opening: the field's own lines are
  // in a closed tree, so a mark of no size after it is what a reveal can aim at.
  const foot = document.createElement("span");
  foot.className = "lf-msg-edit-foot";
  node.replaceChildren(input, foot);
  actions.replaceChildren(cancel);
  // The words a closed rewrite left, or the message's own. An empty draft is none.
  input.value = kept?.text || said();
  // The field the rewrite last stood in, where it holds the same words, hands this one
  // its caret and undo history.
  const last = lastInputs.get(id);
  if (last && last !== input && last.held.text === input.value) input.adopt(last.held);

  let walked = false;
  let settling: ResizeObserver | null = null;
  let sync: ReturnType<typeof wireInput> | null = null;
  const whole = () => sync?.value() ?? input.value;
  let opened: string | null = null;
  // Until the user changes them, the words are the message's, so a rewrite the view
  // draws on the message meanwhile, as one a reader held back as news while this
  // opened, carries them and its revision with it: Save then writes over what the
  // message says, rather than sending the old words over the new revision, which
  // the log refuses.
  const follow = () => {
    if (base === currentBase() || draftHasContent(ctx) || whole() !== opened) return;
    base = currentBase();
    sync?.load((opened = said()));
  };
  // What the message already says, exactly, and nothing at all, leave no rewrite to
  // keep, take back or walk past. Leading and trailing space is part of what a rewrite
  // sends, as a suggestion's newline is.
  const emptied = () => !whole().trim();
  const unchanged = () => emptied() || whole() === said();

  let stop = () => {};
  const leave = (
    discard: boolean,
    {
      landing = land,
      says = null,
    }: {
      landing?: (() => unknown) | null;
      says?: string | null;
    } = {},
  ) => {
    landing?.();
    // A closing box shows no more of its draft: settled by a save, it would refill
    // with the message's old words before the paint that takes it away.
    stop();
    closeRewrite(id, { discard });
    if (says) getService(Notifications).announce(says);
  };
  const finishClose = (
    discard: boolean,
    fallbackLand: boolean,
    says: string | null,
  ) => {
    stop();
    if (says) getService(Notifications).announce(says);
    onClose({ discard, fallbackLand });
  };
  const close = () => {
    const says = unchanged() ? "Stopped editing" : null;
    if (!says) discardDraft(ctx);
    if (walked) return leave(true, { says });
    finishClose(true, true, says);
  };
  const keep = () => {
    if (unchanged()) return close();
    finishClose(false, false, null);
    getService(Notifications).notice("Edit kept");
  };
  const wired = wireInput(input, {
    // The field shows its hint only once emptied, when saving deletes the message.
    hint: "Delete message",
    accessibleName: () => `Edit message: ${said().slice(0, 60)}`,
    sends: () => (emptied() ? "delete" : "save"),
    sendClass: "lf-msg-control lf-msg-edit-save",
    action: () => (emptied() ? "delete" : "save"),
    extraSubmitKeys: ["Mod+s"],
    hasContent: () => true,
    submitIn: actions,
    sentMedia: true,
    // The foot follows the words, ahead of the message's pictures under them.
    fieldNodes: [foot],
    save: (value) => {
      saveDraft(ctx, value, { over: base });
      tellDraft(ctx, value, { over: base });
    },
    send: async (_text, raw, owns) => {
      if (whole() === said())
        return leave(true, { landing: saved, says: "No change to save" });
      const deleting = emptied();
      setSending(id, true);
      // The send's own paint, which draws the new words on the message, closes the
      // editor too in the same flush, so the message changes once.
      const flight = sendDraft(ctx, owns, (attempt) =>
        send(deleting ? "" : raw, { attempt, base }),
      );
      leave(false, {
        landing: saved,
        says: deleting ? "Message deleted" : null,
      });
      let sent;
      try {
        sent = await flight;
      } finally {
        setSending(id, false);
      }
      // Saved words leave nothing to resume. A refusal gives them back to the draft,
      // which `KeptRewrite` reflects reactively without opening the editor over a
      // rewrite another tab may have made since.
      if (sent) forgetWritingPlace(ctx);
    },
    // ↑ walks to the message before while the box is unchanged and the caret stands at
    // its start, as it stood before the key, ahead of the field's own ↑ that takes it to
    // the start of a first line (`caretAtKey`); a held ↑'s repeats run no row. Words the
    // user changed hold ↑ for the caret, as a reply box holding words does, until Save or
    // Escape. Escape closes the editor, keeping an edit, ahead of the way back to the
    // thread that every box in one offers (field-frame.js, `frameScope`). A reading
    // through `get` follows the field's words and caret.
    keys: {
      rows: (get) => {
        fieldCaret(get, input);
        const caret = caretAtKey(get, input) ?? readCaret(input);
        const walks =
          caret?.[0] === 0 && caret[1] === 0 && unchanged() && Boolean(previous());
        return [
          {
            command: "message.edit.previous",
            title: "edit previous message",
            description: "When the box is unchanged and the caret is at its start",
            keys: ["ArrowUp"],
            does: walks ? "runs" : "unavailable",
          },
          {
            command: "message.edit.close",
            title: unchanged() ? "close" : "close — edit kept",
            keys: ["Escape"],
            does: "runs",
          },
        ];
      },
      press: (command) =>
        command === "message.edit.close" ? keep() : openWalkedRewrite(previous()),
    },
  });
  sync = wired;
  opened = whole();
  // Escape answers on the editor's controls as in its words, so it is a scope of the
  // editor's own, which its box and its controls name (transcript.ts), rather than a row
  // of the text box alone; it stands around the box, so it closes the editor before the
  // way out of a text box takes a step.
  const withdrawKeys = declareKeys(
    Atom.make((get) => {
      fieldCaret(get, input);
      return [
        {
          scope,
          title: "Editing a message",
          stands: "around" as const,
          rows: [
            {
              command: "message.edit.close",
              title: unchanged() ? "close" : "close — edit kept",
              keys: ["Escape"],
              does: "runs" as const,
            },
          ],
        },
      ];
    }),
    (row, _scope, binding) => {
      sayRan(row, binding);
      keep();
    },
  );
  cancel.addEventListener("mousedown", (event) => event.preventDefault());
  cancel.addEventListener("click", () => close());
  stop = mirrorDraft(input, wired, ctx, { retained: true, blank: said });

  const enter = (isWalked: boolean) => {
    walked = isWalked;
    const end = input.value.length;
    focusDestination(input, "move", { caret: [end, end] });
    entering.get(id)?.(input);
    entering.delete(id);
    reveal(foot);
    settling?.disconnect();
    const mayReveal = retainUserIntent();
    settling = sizeObserver((_entries, observer) => {
      if (!mayReveal() || !node.isConnected) return observer.disconnect();
      reveal(foot);
    });
    settling.observe(node);
  };

  liveEditors.set(id, unchanged);
  lastInputs.set(id, input);

  return {
    input,
    follow,
    enter,
    dispose() {
      settling?.disconnect();
      withdrawKeys();
      stop();
      if (liveEditors.get(id) === unchanged) liveEditors.delete(id);
      node.replaceChildren();
      actions.replaceChildren();
    },
  };
}
