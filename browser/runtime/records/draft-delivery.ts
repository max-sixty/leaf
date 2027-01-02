/* Draft submission, provisional masking, refusal recovery, discard-to-undo,
   undo word restoration, and the package-facing `Draft` `UiAtom.family`.

   Every send draws its result in this document before the log answers. So the send
   masks its generation here at the gesture (`startSending`) and the box the words were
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

import { Atom, Effect, type Scope, UiAtom } from "/vendor/effect-ui.js";
import { deriveEventId } from "../shared/event-id.js";
import { randomId } from "../base/ids.js";
import { focusDestination } from "../dom/focus.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { registered } from "../lib/effect-helpers.js";
import {
  RESUME_WRITING,
  activeDraft,
  activeDraftRecord,
  atEnd,
  clearDraft,
  currentWritingPlace,
  draftDrawing,
  joinedDraftPayload,
  holdReply,
  isReply,
  isRewrite,
  keepWritingPlace,
  sendingOf,
  startSending,
  takeSending,
  replyContext,
  rewriteContext,
  saveDraft,
  settleDraft,
  updateWritingSelection,
  widgetDraft,
  writingCaret,
} from "./drafts.js";
import {
  hasEditorsForContext,
  firstEditorForContext,
  registerDraftEditor,
} from "./draft-editors.js";
import type { ActiveDraft, DraftPayload, DraftReading } from "./drafts.js";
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
// attempt and remains open. So a send claims its generation first, and one that no
// longer owns it appends nothing.
//
// A refusal gives back what the send took (browser/AGENTS.md, "A refused or withdrawn
// gesture gives back what it took"): the words to their draft, and, while the user has
// done nothing since Send, the user to the box they come back in: `back`, the sender's
// way into that box (`keepRefusedWords`), which says itself where a box no longer stands
// for those words. Only whether they have acted since counts, not where focus stands,
// since withdrawing the thread the send landed them on hands their focus on.
// After a later key or press the words wait for Resume writing.
//
// `apart` says whether words written in the draft after the send are composed apart
// from its own, as a message or an answer in words is, rather than over them, as a
// rewrite's or a body edit's are.
function claimAndSend<T>(
  ctx: string,
  owns: () => boolean,
  send: (attempt: string, payload: DraftPayload | undefined) => T | null | undefined,
  back: () => unknown,
  apart: boolean,
) {
  const words = activeDraftRecord(ctx);
  if (!words || !owns()) return null;
  const untouched = retainUserIntent({ source: document.documentElement });
  // The words leave their box as their message or outcome is drawn, in one change, so
  // nothing places either by a page showing both.
  let flight: T | null | undefined = null;
  Atom.batch(() => {
    flight = send(words.attempt, words.payload);
    if (flight)
      startSending({ ctx, words, apart, back: () => untouched.handoff(back) });
  });
  return flight ? { words, flight: flight as T } : null;
}

// Both senders below draw their result in the document before the log has answered:
// `post` paints the message in its thread, and a dispatched action paints its projected
// outcome. So the box stops showing words the user can now see painted, and the words
// stand apart as a generation still owed an answer (records/drafts.js, `startSending`),
// whatever the draft holds after. The store keeps the generation until the log admits it
// or the user writes on in its draft, which is what a tab that went down with the send
// recovers from; once the user writes on, this document and the browser's store hold the
// words (`keepUnsent`) until the send is answered. Delivery settles that generation when
// the log takes the gesture (`settleSent`), and gives its words back when it refuses it
// (`keepRefusedWords`), before the sender hears.

/** The log holds the gesture sent under `attempt`, so its words are settled. Lifting the
 *  mask and settling are one change, so they never show in their box again. */
export const settleSent = (attempt: string) =>
  Atom.batch(() => {
    const sent = takeSending(attempt);
    if (sent) settleDraft(sent.ctx, attempt);
  });

// A refused generation's words back in the draft they were sent from, unless the store
// settled them meanwhile, as another tab's send of them or a Cancel there does
// (records/drafts.js, `adopt`). A draft still on that generation shows them again, as does
// one another window joined them into (`parts`). Where
// the draft holds words written apart from them since, in the box the send emptied, by
// sending again from it or on a device that never had them, they come back ahead of what
// it holds, as one new generation, the way an undo gives words back (`giveBackWords`), so
// none are lost. Where the later words were written over them, as a rewrite written over
// one still sending is, those words already carry what the user meant, and these stay
// away. Returns the draft they came back to.
function giveBackRefused(attempt: string) {
  const sent = takeSending(attempt);
  if (!sent) return null;
  const { ctx, words, apart } = sent;
  // When a message is refused after the user started or queued a rewrite of it, carry
  // the revised words back into the message's own box and settle the orphaned rewrite.
  const rewrite = rewriteContext(deriveEventId(attempt));
  const edited = activeDraftRecord(rewrite);
  const now = activeDraftRecord(ctx);
  if (edited) settleDraft(rewrite, edited.attempt);
  if (edited?.text.trim()) {
    if (now?.attempt === attempt) saveDraft(ctx, edited.text, now.payload);
    else giveBackWords(ctx, edited.text, words.payload);
    return ctx;
  }
  if (now?.attempt === attempt || now?.parts?.some((part) => part.attempt === attempt))
    return ctx;
  if (!apart) return null;
  // The log can still take the send, and then only its own words leave the draft.
  giveBackWords(ctx, words.text, words.payload, null, words);
  return ctx;
}

// An action the sender waits on: a rewrite, or a widget's action sending its verb's
// draft, such as an edit or an answer in words (host/leaf-services.js, `RecordAction`).
// Its dispatch paints the projected outcome before the delivery it returns resolves,
// so the words are already shown in the document before the sender hears. The
// caller's own control shows the wait.
export function sendDraft<T>(
  ctx: string,
  owns: () => boolean,
  send: (attempt: string, payload: DraftPayload | undefined) => T | null,
  { back = () => backToWords(ctx), apart = false } = {},
): T | null {
  return claimAndSend(ctx, owns, send, back, apart)?.flight ?? null;
}
// The user back in the box standing for the draft `ctx`, where they left the caret in
// its words, else at their end.
function backToWords(ctx: string) {
  const field = firstEditorForContext(ctx)?.input;
  if (field) focusDestination(field, "move", { caret: writingCaret(ctx) });
}

/** The generation a field of the widget asks it to send, for the task that asks. */
export const asked = Atom.family((_widget: string) =>
  Atom.writable<string | null, string>(
    () => null,
    (ctx, attempt) => {
      ctx.setSelf(attempt);
      queueMicrotask(() => ctx.setSelf(null));
    },
  ).pipe(Atom.keepAlive),
);
/** Set by a widget's field as it asks its widget to send a generation of its draft. What
 *  the widget records or posts in answer, in that task, sends that generation, though the
 *  widget doesn't name it. */
export const AskToSend = UiAtom.family(asked, { name: "AskToSend" });

// A message, whose result is the words themselves. `post` stages and paints it before it
// returns, so the caller continues against a thread the user can already see and the
// round trip happens behind them.
//
// The returned handle names the message the send drew. It is what a caller opens or
// focuses, and the log's answer renames that same node rather than replacing it. A send
// the page refuses before posting, such as a reply to a thread being settled, drew
// nothing: the words stay in the box and the caller hears null, as for a draft it could
// not claim.
export function sendMessage<T extends PromiseLike<unknown>>(
  ctx: string,
  owns: () => boolean,
  send: (attempt: string, payload: DraftPayload | undefined) => T | null | undefined,
  back: () => unknown = () => backToWords(ctx),
) {
  const sent = claimAndSend(ctx, owns, send, back, true);
  if (!sent) return null;
  const { words: current, flight: delivery } = sent;
  const id = deriveEventId(current.attempt);
  // A first message opens a thread with its derived event id. Until the log takes it, the
  // draft it was sent from owns what is written under it, and a reply a refusal handed
  // back to that draft (`held`) stands in the box of the thread this send opens.
  if (!isReply(ctx)) {
    const under = replyContext(id);
    if (current.held && !activeDraftRecord(under)) saveDraft(under, current.held);
  }
  // The send empties the box, so words a refusal gives back there are resumed at their
  // end, where Enter sends them again.
  updateWritingSelection(ctx, null);
  // A sent first message already carries its durable conversation id before and after
  // admission. Continue there, with an empty reply.
  const previousPlace = currentWritingPlace();
  if (previousPlace?.context === ctx)
    keepWritingPlace({
      context: isReply(ctx) ? ctx : replyContext(id),
      selection: null,
      generation: previousPlace.generation,
    });
  return { attempt: current.attempt, id, delivery };
}

// Words an undo took back from the log, given back to the draft they were written in
// (records/undo.js, `withdraw`), so taking a message back puts it to draft rather than
// discarding it. They come first, then the words of the box `under` them, the reply box
// of a thread that went with them, then any words the draft holds now, which the user
// wrote after them. A draft holding something of its own keeps its own `payload`, such
// as the passage and mode of a comment begun since, taking only what it lacks, such as a
// drawing (`joinedDraftPayload`); one holding nothing takes the words'. A new
// generation, so the log's record of the send settles nothing here
// (server/serving/drafts.ts). They are the user's newest unsent words, so Resume writing
// goes to their end, wherever the box stands.
export function giveBackWords(
  ctx: string,
  text: string,
  payload?: DraftPayload,
  under: string | null = null,
  from?: ActiveDraft,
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
  const back = [text, reply?.text].filter(Boolean).join("\n\n");
  // Another tab that took the same gesture back has given these words already.
  const given = own && `${own.text}\n\n`.startsWith(`${back}\n\n`);
  const words = given ? own.text : [back, own?.text].filter(Boolean).join("\n\n");
  const kept = joinedDraftPayload(own?.payload, payload);
  // The box the user writes in takes the words in ahead of its own (`ahead`).
  const ahead = own?.text ? words.slice(0, words.length - own.text.length) : undefined;
  // The draft holds the words as a part of its own only where they were put back ahead of
  // some: words the user typed alike are theirs, and stay once the log takes these.
  saveDraft(ctx, words, kept, { ahead, from: given ? undefined : from });
  if (reply && under !== null) clearDraft(under);
  keepWritingPlace({ context: ctx, selection: atEnd(ctx), generation: randomId() });
}

// What a refusal left the user, given every attempt it refused. The words of each come
// back to their draft, and any owner reopens its box for them (`back`) before the
// refusal's error reads where they are.
//
// A thread this tab opened goes with its first message, and with it the box under it,
// whose draft keys by that message's id (`reply:<thread id>`), whether its words were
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
// Resume writing comes back to words a refusal handed back where the user left the
// caret in them, else at their end (`writingCaret`), as after a message, whose box the
// send emptied.
export function keepRefusedWords(
  attempts: readonly string[],
  { reloading = false }: { reloading?: boolean } = {},
) {
  const gaveBack: string[] = [];
  const refused: ReturnType<typeof sendingOf>[] = [];
  // Each first message's draft, and whether its send carried a held reply into the box
  // under the thread it opened, which that box's words now take the place of.
  const opened: [attempt: string, from: string, carried: boolean][] = [];
  // Rewrites first, so a message refused with one finds the revised words in its draft.
  const rewrites = (attempt: string) =>
    Number(isRewrite(sendingOf(attempt)?.ctx ?? ""));
  for (const attempt of attempts.toSorted((a, b) => rewrites(b) - rewrites(a))) {
    const sent = sendingOf(attempt);
    refused.push(sent);
    if (sent && !isReply(sent.ctx))
      opened.push([attempt, sent.ctx, Boolean(sent.words.held)]);
    const back = giveBackRefused(attempt);
    if (back !== null) gaveBack.push(back);
  }
  let held = 0;
  for (const [attempt, from, carried] of opened) {
    const under = replyContext(deriveEventId(attempt));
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
  // Words a refusal moved to another draft, as a reply held above, are no longer that
  // box's, so nothing calls the user back to it. Nor does anything while a reload onto
  // an updated Leaf is owed, which the user back in a box would hold up
  // (transport/server-client.js).
  const reopened = new Set<string>();
  if (!reloading)
    for (const sent of refused)
      if (sent && activeDraftRecord(sent.ctx)?.attempt === sent.words.attempt)
        if (sent.back?.()) reopened.add(sent.ctx);
  // The drafts holding the words now, which leaves out a reply box the held replies
  // above emptied.
  const returned = gaveBack.filter((ctx) => activeDraftRecord(ctx));
  return whereRefusedWordsStand(returned, held, reopened);
}
// Where the words a refusal gave back stand (`keepRefusedWords`): what the refusal's
// error says of them, the draft a box holds that it is about, what it adds where no box
// on screen shows that draft (`away`), and the press it offers where it is about none.
// The draft the error is about is a Resume writing destination too, since its box may
// be one the user can't see, as a reply's whose view they closed while it sent.
// A box holds the words where an editor is registered for their draft: a box that
// stands, though a view may draw it a moment later, or a place Resume writing opens a
// box at, whose owner opens one for words that come back, as a draft at rest reopens
// its editor; or where the user went back to one (`reopened`), as a rewrite's.
function whereRefusedWordsStand(
  returned: readonly string[],
  held: number,
  reopened: ReadonlySet<string>,
) {
  const boxed = (ctx: string) => reopened.has(ctx) || hasEditorsForContext(ctx);
  const hidden = returned.filter((ctx) => !boxed(ctx));
  // Words back where Resume writing already goes are resumed where the user left the
  // caret in them too, or at their end, not at the start of the box the send emptied.
  const place = currentWritingPlace();
  const resumes = returned.find((ctx) => ctx === place?.context);
  if (resumes !== undefined && place)
    keepWritingPlace({ ...place, selection: writingCaret(resumes) });
  // The gesture delivery was sending comes first, so it is the place Resume writing
  // reaches first, and the others stand behind it.
  const draft = returned.find(boxed) ?? null;
  for (const ctx of [...(draft === null ? [] : [draft]), ...hidden].toReversed())
    if (currentWritingPlace()?.context !== ctx)
      keepWritingPlace({
        context: ctx,
        selection: writingCaret(ctx),
        generation: randomId(),
      });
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

/** Key identifying a widget's draft: its element `id`, its `verb`, and optional `unit`
 *  for a verb that keeps one draft per unit. */
export type DraftKey = Readonly<{
  id: string;
  verb: string;
  unit?: string | undefined;
}>;

/** A write to a widget's draft through `Draft.set` (or `AtomRegistry.set`): plain text,
 *  text with a payload, `null` to clear without undo, or `{ discard: true }` to discard
 *  with undo (`Draft.discard`). */
export type DraftWrite =
  | string
  | Readonly<{ readonly text: string; readonly payload?: DraftPayload | undefined }>
  | Readonly<{ readonly discard: true }>
  | null;

const draftByCtx = Atom.family((ctx: string) =>
  Atom.writable(
    (get): DraftReading | null => activeDraft(get, ctx),
    (_ctx, write: DraftWrite) => {
      if (write === null) clearDraft(ctx);
      else if (typeof write === "string") saveDraft(ctx, write);
      else if ("discard" in write) discardDraft(ctx);
      else saveDraft(ctx, write.text, write.payload);
    },
  ),
);

const widgetDraftAtom = ({
  id,
  verb,
  unit,
}: DraftKey): Atom.Writable<DraftReading | null, DraftWrite> =>
  draftByCtx(widgetDraft(id, verb, unit));

const DraftFamily = UiAtom.family(widgetDraftAtom, { name: "leaf/Draft" });

/** Reactive `UiAtom.family` for a widget's draft (`DraftKey`), matching `Kept`:
 *  - Read reactively in a component via `reads: { words: { provider: Draft, select } }`
 *    or inside a derived atom via `get(Draft.family(key))`.
 *  - Save via `$.run(Draft.set(key, text))` or `$.run(Draft.set(key, { text, payload }))`,
 *    clear without undo via `$.run(Draft.set(key, null))`, and discard to Undo via
 *    `$.run(Draft.discard(key))`.
 *  - Inside a `Mount`, register a custom text field (`input`) or Resume-writing target
 *    (`resume`) with `yield* Draft.register(key, options)`, scoped to the Mount's life.
 *
 *  The widget sends a generation by recording the verb with its `attempt`
 *  (host/leaf-services.js, `RecordAction`), and taking that action back gives the words
 *  the verb declares back here (records/undo.js). */
export const Draft = Object.assign(DraftFamily, {
  discard: (key: DraftKey) => DraftFamily.set(key, { discard: true }),
  register: (
    key: DraftKey,
    options: {
      readonly input?: DraftField | null;
      readonly resume?: (() => EditorDestination | null) | null;
      readonly box?: () => Element | null;
    },
  ): Effect.Effect<void, never, Scope.Scope> =>
    registered(() =>
      registerDraftEditor(widgetDraft(key.id, key.verb, key.unit), options),
    ),
});
