/* Draft submission, provisional masking, refusal recovery, discard-to-undo,
   undo word restoration, and the package-facing `draft()` factory.

   Every send draws its result in this document before the log answers. So the send
   masks its generation here at the gesture (`standGesture`) and the box the words were
   typed in reads empty, while the record stands unsettled until the answer accepts it
   or a refusal gives the words back. The mask is this document's; the record is every
   tab's. Words a refusal gives back to a box out of view become the Resume writing
   destination, and the refusal's notice names that address, for every gesture the
   refusal took down (`keepRefusedWords`).

   An editor's Discard throws its changed words away
   (`discardDraft`): the draft settles in every tab, as Cancel settles it, and the words
   go to the page's undo, which keeps them as a gesture ⌘Z takes back (records/undo.js,
   `keepDiscard`) and gives them back here (`giveBackWords`).

   `sendDraft` snapshots the current record, checks ownership immediately before POST,
   and settles only that attempt. */

import { Atom } from "/vendor/effect-ui.js";
import { PENDING } from "../state/thread/identity.js";
import { randomId } from "../base/ids.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { getService } from "../base/document-context.js";
import { ServerClient } from "../transport/server-client.js";
import { takeLeft } from "../state/storage.js";
import {
  RESUME_WRITING,
  activeDraftRecord,
  atEnd,
  clearDraft,
  currentWritingPlace,
  draftDrawing,
  joinedDraftPayload,
  holdReply,
  isReply,
  keepDraft,
  keepWritingPlace,
  loadDraft,
  noticeDraftKept,
  sendingOf,
  startSending,
  takeSending,
  replyContext,
  saveDraft,
  settleDraft,
  widgetDraft,
} from "./drafts.js";
import {
  hasEditorsForContext,
  firstEditorForContext,
  watchDraft,
} from "./draft-editors.js";
import type { ActiveDraft, DraftPayload, Sending } from "./drafts.js";
import type { DraftField, EditorDestination } from "./draft-editors.js";

export type Discarded = {
  ctx: string;
  text: string;
  payload: DraftPayload | undefined;
  at: Element | null;
};

// Who keeps the words a box's Discard throws away: the page's undo (records/undo.js,
// `keepDiscard`), set as the application mounts.
let keepDiscarded: ((discarded: Discarded) => void) | null = null;
export const keepDiscardsWith = (keep: (discarded: Discarded) => void) => {
  keepDiscarded = keep;
};
// Throw away the words `ctx`'s draft holds, as an editor's Discard (or a rewrite's
// Escape) does, with the box they stand in (`at`) while it still stands, which says what
// they were an edit of. A draft holding no words leaves nothing to take back. The editor
// calls it only where its words differ from what its subject already says.
export function discardDraft(ctx: string) {
  const record = activeDraftRecord(ctx);
  clearDraft(ctx);
  if (!record?.text) return;
  const editor = firstEditorForContext(ctx);
  const at = editor?.input ?? null;
  keepDiscarded?.({ ctx, text: record.text, payload: record.payload, at });
}

// One draft generation has one attempt across every tab showing this page. Two tabs may
// POST it together; the append-locked log returns the same event to both. The attempt is
// also what lets a replacement tab recover after the first sender dies.
//
// A successful older send settles only that generation; any later edit has a fresh
// attempt and remains open. This is the claim both senders below make, and the only
// thing they share: a send that no longer owns its generation appends nothing, whichever
// lifecycle it is in.
function claimDraft(ctx: string, owns: () => boolean) {
  const current = activeDraftRecord(ctx);
  return current && owns() ? current : null;
}

// Both senders below stage the same way, because both draw their result in the document
// before the log has answered: `post` paints the message in its thread, and a dispatched
// action paints its projected outcome. So the box stops showing words the user can now
// see painted, and the words stand apart as a generation still owed an answer
// (records/drafts.js, `startSending`), whatever the draft holds after. Acceptance
// settles exactly that generation. A refusal withdraws the result and gives the words back
// (`giveBackRefused`). The store keeps the generation until the log admits it or the
// user writes on in its draft, which is what a tab that went down with the send recovers
// from; once the user writes on, the words stand in this document alone until the send
// is answered. `apart` says whether words written in the draft after the send are
// composed apart from these, as in a message's box, which the send empties, or over
// them, as an action's subject shows its outcome to the next edit.
const standGesture = (ctx: string, current: ActiveDraft, apart: boolean) => {
  startSending({ ctx, words: current, apart });
  return (sent: unknown) => {
    // Lifting the mask and settling the generation are one change, so the sent words
    // never show in their box again.
    if (sent)
      return Atom.batch(() => {
        takeSending(current.attempt);
        settleDraft(ctx, current.attempt);
      });
    // A refusal the server answered gives the words back in the step that raises its
    // error over the box (`keepRefusedWords`).
    if (!refusing.has(current.attempt)) giveBackRefused(current.attempt);
  };
};

// A refused generation's words back in the draft they were sent from, unless the store
// settled them meanwhile, as another tab's send of them or a Cancel there does
// (records/drafts.js, `adopt`). A draft still on that generation shows them again. Where
// the user has written on since, in the box the send emptied or by sending again from
// it, the words come back ahead of what the draft holds, as one new generation, the way
// an undo gives words back (`giveBackWords`), so none are lost. Where the later words
// were written over them, as a rewrite written over one still sending is, those words
// already carry what the user meant, and these stay away. Returns the draft they came
// back to.
function giveBackRefused(attempt: string) {
  const sent = takeSending(attempt);
  if (!sent) return null;
  const { ctx, words, apart } = sent;
  if (activeDraftRecord(ctx)?.attempt === attempt) return ctx;
  if (!apart) return null;
  giveBackWords(ctx, words.text, words.payload);
  return ctx;
}

// The gestures the server refused, each with what waits for its words: a box reopening
// on them (`sendMessage`), or a sender going on (`sendDraft`). Their words stay away
// until the step that raises the refusal's error over their box (`keepRefusedWords`), so
// no box shows them and none reopens on them before the error stands. A reading that
// saw them in a focused box with no error over them would take them for words the user
// is typing (annotations/annotation-overlay/margin-card.js, `keptLine`). Delivery
// names each one before answering it.
const refusing = new Map<string, (() => void)[]>();
export const coverRefusal = (attempt: string) => {
  if (!refusing.has(attempt)) refusing.set(attempt, []);
};
// Run `then` once `attempt`'s words are back in its draft: now, or with the refusal's
// error where delivery covered it.
const onceUnmasked = (attempt: string, then: () => void) => {
  const waiting = refusing.get(attempt);
  if (waiting) waiting.push(then);
  else then();
};

// An action the sender waits on: a rewrite, or a widget's action sending its verb's
// draft, such as an edit or an added option (host/leaf-services.js, `RecordAction`).
// Its dispatch paints the projected outcome before the delivery it returns resolves,
// so the words are already shown in the document by the time this awaits them. The
// caller's own control shows the wait.
//
// `apart` says whether words written in the draft after the send are composed apart
// from its own, as a verb's that adds a child is (`creates`), rather than over them, as
// a rewrite's or a body edit's are (`standGesture`).
export async function sendDraft<T>(
  ctx: string,
  owns: () => boolean,
  send: (attempt: string, payload: DraftPayload | undefined) => T | PromiseLike<T>,
  apart = false,
): Promise<T | null> {
  const current = claimDraft(ctx, owns);
  if (!current) return null;
  const flight = send(current.attempt, current.payload);
  const answer = standGesture(ctx, current, apart);
  const sent = await flight;
  answer(sent);
  // The caller goes on once the words are back in their draft, as a box reopening on
  // them does (`sendMessage`).
  if (!sent)
    await new Promise<void>((resolve) => onceUnmasked(current.attempt, resolve));
  return sent;
}

// A message, whose result is the words themselves. `post` stages and paints it before it
// returns, so the caller continues against a thread the user can already see and the
// round trip happens behind them.
//
// The returned handle names the message the send drew. It is what a caller opens or
// focuses, and the log's answer renames that same node rather than replacing it. A send
// the page refuses before posting, such as a reply to a thread being settled, drew
// nothing: the words stay in the box and the caller hears null, as for a draft it could
// not claim.
//
// A refusal gives back what the send took (browser/AGENTS.md, "A refused or withdrawn
// gesture gives back what it took"): the words to their draft (`standGesture`, or with
// the error of a refusal delivery covered, `keepRefusedWords`), and, while the user has
// done nothing since Send, the user to the box they come back in: `back`, the caller's
// way into that box, run once the words are back and only while that draft still holds
// them, which says itself where a box no longer stands for those words. Only whether
// they have acted since counts, not where focus stands, since withdrawing the thread
// the send landed them on hands their focus on.
// After a later key or press the words wait for Resume writing.
export function sendMessage(
  ctx: string,
  owns: () => boolean,
  send: (
    attempt: string,
    payload: DraftPayload | undefined,
  ) => PromiseLike<unknown> | null | undefined,
  back: () => unknown,
) {
  const current = claimDraft(ctx, owns);
  if (!current) return null;
  const untouched = retainUserIntent({ source: document.documentElement });
  const flight = send(current.attempt, current.payload);
  const answer = standGesture(ctx, current, true);
  if (!flight) {
    answer(null);
    return null;
  }
  // A first message opens a thread keyed by its attempt. Until the log takes it, the
  // draft it was sent from owns what is written under it, and a reply a refusal handed
  // back to that draft (`held`) stands in the box of the thread this send opens.
  if (!isReply(ctx)) {
    const under = replyContext(current.attempt);
    if (current.held && !activeDraftRecord(under)) saveDraft(under, current.held);
  }
  // A sent first message now has a durable conversation identity: its attempt is
  // the thread key before and after admission. Continue there, with an empty reply.
  // Refusal returns to the same original editor unless a later edit chose another.
  const previousPlace = currentWritingPlace();
  const sentPlace =
    previousPlace?.context === ctx
      ? {
          context: isReply(ctx) ? ctx : replyContext(current.attempt),
          selection: null,
          generation: previousPlace.generation,
        }
      : null;
  if (sentPlace) keepWritingPlace(sentPlace);
  void Promise.resolve(flight).then((sent) => {
    answer(sent);
    const activePlace = currentWritingPlace();
    if (
      !sent &&
      sentPlace &&
      previousPlace &&
      activePlace?.generation === sentPlace.generation &&
      activePlace.context === sentPlace.context
    )
      keepWritingPlace(previousPlace);
    // Words a refusal moved to another draft, as a reply held under its refused
    // comment (`keepRefusedWords`), are no longer this box's, so nothing calls the user
    // back to it. Nor does anything while a reload onto an updated Leaf is owed, which
    // the user back in a box would hold up (transport/server-client.js).
    if (!sent && !getService(ServerClient).deliveryReloading())
      onceUnmasked(current.attempt, () => {
        if (activeDraftRecord(ctx)?.attempt === current.attempt)
          untouched.handoff(back);
      });
  });
  return { attempt: current.attempt, id: `${PENDING}${current.attempt}` };
}

// Words an undo took back from the log, given back to the draft they were written in
// (records/undo.js, `withdraw`), so taking a message back puts it to draft rather than
// discarding it. They come first, then the words of the box `under` them, the reply box
// of a thread that went with them, then any words the draft holds now, which the user
// wrote after them. A draft holding something of its own keeps its own `payload`, such
// as the passage and mode of a comment begun since, taking only a drawing it lacks; one
// holding nothing takes the words'. A new generation, so the log's record of the send
// settles nothing here (`drafts.py`). They are the user's newest unsent words, so
// Resume writing goes to their end, wherever the box stands.
export function giveBackWords(
  ctx: string,
  text: string,
  payload?: DraftPayload,
  under: string | null = null,
) {
  const current = activeDraftRecord(ctx);
  // Any text counts here, whitespace included, so a box the user has begun keeps
  // what they typed and its own payload, such as the passage of a comment begun since.
  const own =
    current && (current.text || draftDrawing(current.payload)) ? current : null;
  const reply = under === null ? null : activeDraftRecord(under);
  // Giving back nothing, as a reaction with no reply begun under it does, leaves the
  // draft and Resume writing as they stand.
  if (!text && !reply?.text && !draftDrawing(payload)) return;
  const words = [text, reply?.text, own?.text].filter(Boolean).join("\n\n");
  const kept = joinedDraftPayload(own?.payload, payload);
  // The box the user writes in takes the words in ahead of its own (`ahead`).
  const ahead = own?.text ? words.slice(0, words.length - own.text.length) : undefined;
  saveDraft(ctx, words, kept, { ahead });
  if (reply && under !== null) clearDraft(under);
  keepWritingPlace({ context: ctx, selection: atEnd(ctx), generation: randomId() });
}

/** Put back as unsent the words this page's closed tabs were still sending that
 * `logged`, the log's events, doesn't hold, less any this document is sending itself,
 * as one the browser's page cache restored is. Words keep their attempt where their draft
 * holds none but theirs, so the server settles any that arrived or were put away since. */
export function takeUndelivered(logged: readonly { attempt?: string | null }[]) {
  const lost = (takeLeft() as Sending[]).filter(
    ({ words: { attempt } }) =>
      !sendingOf(attempt) && !logged.some((event) => event.attempt === attempt),
  );
  // Newest first, since words given back go ahead of those a draft holds.
  for (const { ctx, words } of lost.toReversed()) {
    // A draft is often the start of these words, saved before the server stopped.
    if (words.text.includes(activeDraftRecord(ctx)?.text ?? "")) {
      keepDraft(ctx, words);
      keepWritingPlace({ context: ctx, selection: atEnd(ctx), generation: randomId() });
    } else giveBackWords(ctx, words.text, words.payload);
  }
  // A reply sent under a comment that comes back too is that draft's (`keepRefusedWords`).
  for (const { ctx, words } of lost) {
    const under = replyContext(words.attempt);
    const reply = activeDraftRecord(under);
    if (reply && holdReply(ctx, reply.text, reply.attempt, true)) clearDraft(under);
  }
  if (lost.length) noticeDraftKept("Not sent before its tab closed — draft kept");
}

// What a refusal left the user, given every attempt it refused, read once each sender's
// own answer has run (`standGesture`). The words of each gesture delivery covered
// (`coverRefusal`) come back to their draft here, in the step that raises the error over
// them, and any owner reopens its box for them before the error reads where they are.
//
// A thread this tab opened goes with its first message, and with it the box under it,
// whose draft keys by that message's attempt (`reply:<attempt>`), whether its words were
// sent behind the message or still unsent. That box began with any reply the draft held,
// so its words now are the draft's held reply (`held`), part of the draft the message
// was sent from, which brings them to the thread its next send opens,
// edited, carried elsewhere or not (`sendMessage`). Resume writing, shown in the
// withdrawn box, moves to that draft, the one place the user acts to get them back.
//
// Words back in a box need no sentence. Words back in no box are the ones a refusal
// otherwise appears to lose, so they become the Resume writing destination, a content
// change to that draft like any other, and the refusal's error says they are kept
// (host/delivery.js). A box holds words once a field is registered for their draft, as
// an owner's reopening registers one at once, though a view may draw the field later or
// draw it afresh. So the error is about the draft the sending gesture's words came back
// to, where a box holds it (`draft`), and stands at whichever field holds that draft
// (transport/errors.js); otherwise it is about no box and offers Resume writing as its
// press (`press`), since a box's cover draws no press.
//
// Resume writing comes back to words a refusal handed back at their end (`atEnd`), as a
// press on the error over them does (records/comment-field.js), so Enter sends them.
export function keepRefusedWords(attempts: readonly string[]) {
  const gaveBack: string[] = [];
  const waiting: (() => void)[] = [];
  // Each first message's draft, and whether its send carried a held reply into the box
  // under the thread it opened, which that box's words now take the place of.
  const opened: [attempt: string, from: string, carried: boolean][] = [];
  for (const attempt of attempts) {
    const pending = refusing.get(attempt);
    if (!pending) continue;
    refusing.delete(attempt);
    waiting.push(...pending);
    const sent = sendingOf(attempt);
    if (sent && !isReply(sent.ctx))
      opened.push([attempt, sent.ctx, Boolean(sent.words.held)]);
    const back = giveBackRefused(attempt);
    if (back !== null) gaveBack.push(back);
  }
  let held = 0;
  for (const [attempt, from, carried] of opened) {
    const under = replyContext(attempt);
    const box = activeDraftRecord(under);
    if (!box || !holdReply(from, box.text, box.attempt, !carried)) continue;
    const resumed = currentWritingPlace()?.context === under;
    clearDraft(under);
    if (resumed)
      keepWritingPlace({
        context: from,
        selection: atEnd(from),
        generation: randomId(),
      });
    if (box.text) held += 1;
  }
  for (const then of waiting) then();
  // The drafts holding the words now, which leaves out a reply box the held replies
  // above emptied.
  const returned = gaveBack.filter((ctx) => activeDraftRecord(ctx));
  return whereRefusedWordsStand(returned, held);
}
// Where the words a refusal gave back stand (`keepRefusedWords`): what the refusal's
// error says of them, the draft a box holds that it is about, what it adds where no box
// on screen shows that draft (`away`), and the press it offers where it is about none.
// The draft the error is about is a Resume writing destination too, since its box may
// be one the user can't see, as a reply's whose view they closed while it sent.
// A box holds the words where an editor is registered for their draft: a box that
// stands, though a view may draw it a moment later, or a place Resume writing opens a
// box at, whose owner opens one for words that come back, as a draft at rest reopens
// its editor.
const boxed = hasEditorsForContext;
function whereRefusedWordsStand(returned: readonly string[], held: number) {
  const hidden = returned.filter((ctx) => !boxed(ctx));
  // Words back where Resume writing already goes are resumed at their end too, not at
  // the start of the box the send emptied.
  const place = currentWritingPlace();
  const resumes = returned.find((ctx) => ctx === place?.context);
  if (resumes !== undefined && place)
    keepWritingPlace({ ...place, selection: atEnd(resumes) });
  // The gesture delivery was sending comes first, so it is the place Resume writing
  // reaches first, and the others stand behind it.
  const draft = returned.find(boxed) ?? null;
  for (const ctx of [...(draft === null ? [] : [draft]), ...hidden].toReversed())
    if (currentWritingPlace()?.context !== ctx)
      keepWritingPlace({ context: ctx, selection: atEnd(ctx), generation: randomId() });
  const sentences = [
    hidden.length && "Draft kept",
    held && "Reply kept — it comes back once its comment is saved",
  ].filter(Boolean);
  return {
    said: sentences.length ? sentences.join(". ") : null,
    draft,
    away:
      draft === null
        ? null
        : {
            words: hidden.length ? null : "Draft kept",
            press: currentWritingPlace() ? RESUME_WRITING : null,
          },
    press: hidden.length && currentWritingPlace() && !draft ? RESUME_WRITING : null,
  };
}

// A package's draft: the words widget `widget` writes for its verb `verb`, kept where
// Leaf names them (`widgetDraft`), with the functions above bound to them, which the
// package API exports in their place (widget-api.js). The widget sends a generation by
// recording the verb with its attempt (host/leaf-services.js, `RecordAction`), and
// taking that action back gives the words the verb declares back here
// (records/undo.js). Its types offer none of what only Leaf's own boxes pass: a reply
// the draft holds (`held`), and a mirror's options.
export const draft = (widget: string, verb: string) => {
  const ctx = widgetDraft(widget, verb);
  return {
    read: () => loadDraft(ctx),
    save: (text: string, payload?: DraftPayload) => saveDraft(ctx, text, payload),
    clear: () => clearDraft(ctx),
    discard: () => discardDraft(ctx),
    watch: (
      callback: (value: string | null, payload?: DraftPayload) => void,
      options?: {
        input?: DraftField;
        resume?: () => EditorDestination | null;
        box?: () => Element | null;
      },
    ) => watchDraft(ctx, callback, options),
  };
};
