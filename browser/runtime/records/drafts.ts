/* The words the user hasn't sent: message boxes' and widgets' (`widgetDraft`) alike.
   `draft-editors.ts` ties a draft to the box showing it, `draft-delivery.ts` sends one
   and gives its words back, and `draft-resume.ts` takes the user to one.

   Atoms hold them for as long as the document lives: this document's copy of each draft
   (`copyAtom`) and what it is sending (`sending`). Every view reads them
   (`draftAtom`, `draftsAtom`), and an edit only sets one. The `Drafts` layer follows
   them, and writes each new generation of a draft to the page's server
   (`server/serving/drafts.ts`), which keeps it for every tab and device. A change that
   sets more than once, such as a send's acceptance, does it in one `Atom.batch`, and a
   view hears only what the whole change leaves.

   Words a write didn't land go again whenever the page's news arrives and at each tick
   of its clock (`catchUp`), and leaving the page before they land asks first, as it does
   over a comment's drawing and a gesture the log has yet to answer. Once a write fails,
   the user writes on from a message still unanswered, or the page goes or is hidden,
   this browser also keeps what the server may not hold: an entry for each generation, so
   two tabs never write over each other's (`keepUnsent`). The page's next opening takes
   an entry in as an unsent copy (`takeLeft`), and the server's answer removes it. An entry
   for a message or a rewrite the user pressed Send on holds its event, which that page
   sends under the same attempt (draft-delivery.ts, `resendLayer`), as its tab would have
   had it stayed open. Words a widget sent stay unsent, as any lost answer does
   (records/undo.js, `Unsent`), and an error says so (`tellUnsent`).

   A generation is an attempt, its text and any payload. An edit makes a new one, even
   where the text is the same, and every tab sends it under its attempt, except that an
   action takes an attempt of the browser it is sent from (`actionAttempt`). A send,
   Cancel or widget action settles only the generation it names, so words typed while it
   is out survive. A refusal leaves the attempt as it was, and pressing Send again asks
   the server about the same one. Active words that are empty are words the user cleared.

   Each write names the generations it may replace: the one this document last knew the
   server held, and its own writes still unanswered. It also names those the server
   refuses if they arrive later (`writtenOver`). The server answers with what it holds, so
   words another tab or device wrote in the meantime come back, and the draft becomes
   both (`adopt`). The maintainer asked for the simplest rule that loses no words: a join
   never judges by the text whether one copy already holds the other's words, so some can
   stand twice, for the user to delete. It goes by the generations each copy holds or was
   written over, which the joined one lists as its parts (`shared/draft-parts.ts`). Once the
   log holds a part, however late, the server takes its words out of the draft, whose
   attempt stays, and leaves those typed since. A part knows nothing of a Cancel, so words
   another tab discards while they are on their way here come back beside this document's.

   The server's store names itself, and nothing this document heard from one store goes
   back. A store that replaced it, as a new leaf.page release starts one, gets this
   document's words (`applyDraftsSnapshot`). On leaf.page the first write starts the visitor's
   private page. An exported page has no server, so its drafts last as long as its tab. */

import {
  Atom,
  AtomRegistry,
  Context,
  Effect,
  Equal,
  FetchHttpClient,
  FiberHandle,
  FiberMap,
  FiberSet,
  HttpClientRequest,
  HttpClientResponse,
  KeyValueStore,
  Layer,
  Option,
  Schema,
} from "/vendor/effect-ui.js";
import {
  documentRuntime,
  unhandledKeyedRunner,
  unhandledRunner,
} from "../base/effect-runtime.js";
import { DocumentConfig } from "../state/context.js";
import { ServerClient } from "../transport/server-client.js";
import { Errors } from "../transport/errors.js";
import { afterPresentation } from "../readings/presentation.js";
import { newAttempt, ownAttempt, pageEntry, unsentStore } from "../state/storage.js";
import { randomId } from "../base/ids.js";
import { withoutParts, type JoinedPart, type Parted } from "../shared/draft-parts.js";
import { deriveEventId } from "../shared/event-id.js";
import { differing } from "../shared/text-alignment.js";
import { alike, sameFields } from "../base/snapshot.js";
import { anchorKey } from "../base/anchor-coordinate.js";
import { DRAFT_FORMAT } from "../state/kernel-facts.js";
import { applicationState, selectPart, sendingAtom } from "../state/semantic-state.js";
import { descriptorsAtom } from "../state/widget-reading.js";
import { readAtom, stateOf, type AtomRead } from "../base/state-atom.js";
import { registered } from "../lib/effect-helpers.js";
import type {
  EventMap,
  ServedDraft,
  ServedDraftWriteResponse,
  ServedDraftsResponse,
  ServedFreshnessEvent,
} from "../../types/contract.js";
import { CaretSchema, type Caret } from "../base/saved-position.js";
import type { Anchor, DraftDrawing, PendingCommand } from "../../types/domain.js";
import type { NoticePress, NotificationsService } from "../transport/notifications.js";

export type DraftPayload = object;
export type ActiveDraft = {
  attempt: string;
  text: string;
  parts?: readonly JoinedPart[];
  payload?: DraftPayload;
  held?: string;
  heldAttempt?: string;
  settled?: never;
};
type SettledDraft = {
  attempt: string;
  settled: true;
  held?: never;
  heldAttempt?: string;
  text?: never;
  payload?: never;
};
type DraftRecord = ActiveDraft | SettledDraft;
type DraftsReading = ServedDraftsResponse;
type DraftWriteResponse = ServedDraftWriteResponse;
type DraftsFreshness = ServedFreshnessEvent["drafts"];
type DraftCopy = {
  record: DraftRecord;
  pending: { attempt: string | null; payload?: DraftPayload | undefined } | null;
  store: string | null;
  version: number;
  ours: ReadonlySet<string>;
  ahead?: { attempt: string; words: string };
};
// An entry this browser keeps of words the server may not hold (`keepUnsent`). It can
// outlast the Leaf that wrote it, so one that no longer reads this way is passed over.
const UnsentEntrySchema = Schema.Struct({
  ctx: Schema.String,
  record: Schema.Union([
    Schema.Struct({
      attempt: Schema.String,
      settled: Schema.Literal(true),
      heldAttempt: Schema.optionalKey(Schema.String),
    }),
    Schema.Struct({
      attempt: Schema.String,
      text: Schema.String,
      parts: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({
            attempt: Schema.String,
            start: Schema.Number,
            end: Schema.Number,
          }),
        ),
      ),
      payload: Schema.optionalKey(Schema.ObjectKeyword),
      held: Schema.optionalKey(Schema.String),
      heldAttempt: Schema.optionalKey(Schema.String),
    }),
  ]),
  pending: Schema.NullOr(
    Schema.Struct({
      attempt: Schema.NullOr(Schema.String),
      payload: Schema.optional(Schema.ObjectKeyword),
    }),
  ),
  store: Schema.NullOr(Schema.String),
  version: Schema.Number,
  // The event the user pressed Send to send, empty once the log refused it, and null for
  // words they hadn't sent.
  sent: Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown)),
  ours: Schema.Array(Schema.String),
  at: Schema.Number,
});
type UnsentEntry = typeof UnsentEntrySchema.Type;

// The page's own draft: the floating panel's field, the one place a page thread
// starts.
export const PAGE_DRAFT = "general";

// The least time between the saves of words being typed, and so about the most typing
// that a browser crash can lose.
const SAVE_GAP = "1 second";

// This document's copy of each draft: the generation it shows (`record`); the one it will
// replace, with the payload it started from (`pending`), null once the server holds this
// copy; the server's store and its version when this document last heard of the draft; the
// attempts of its writes still unanswered (`ours`); and the words the change that made
// generation `attempt` put ahead of what the draft held (`ahead`). Each draft has an atom of
// its own, so a letter in one has no view of another read again.
const copyAtom = Atom.family((_ctx: string) =>
  Atom.make<DraftCopy | null>(null).pipe(Atom.keepAlive),
);
const contexts = Atom.make<readonly string[]>([]).pipe(Atom.keepAlive);
const copies = Atom.make(
  (get): ReadonlyMap<string, DraftCopy> =>
    new Map(get(contexts).map((ctx) => [ctx, get(copyAtom(ctx))!])),
);
const copyOf = (ctx: string) => readAtom(copyAtom(ctx));
const setCopy = (ctx: string, copy: DraftCopy) =>
  Atom.batch(() => {
    const { registry } = documentRuntime;
    const first = !copyOf(ctx);
    registry.set(copyAtom(ctx), copy);
    if (first) registry.update(contexts, (held) => [...held, ctx]);
  });
// What this document has sent and not heard back on, by attempt: each generation's words
// and the draft it was sent from. Its box reads empty while the draft is still on it, and
// a refusal finds the words here whatever the draft holds by then. `apart` says whether
// words written in the draft after the send are composed apart from these, as in a
// message's box, which the send empties, or on another device that never had them
// (`adopt`), rather than written over them, as a rewrite of a message is. `back` takes
// the user to the box the words come back to.
type Sending = {
  ctx: string;
  words: ActiveDraft;
  apart: boolean;
  back?: () => boolean;
};
const sending = Atom.make<ReadonlyMap<string, Sending>>(new Map()).pipe(Atom.keepAlive);
const setSending = (sent: Iterable<readonly [string, Sending]>) =>
  documentRuntime.registry.set(sending, new Map(sent));
export const startSending = (sent: Sending) =>
  setSending([...readAtom(sending), [sent.words.attempt, sent]]);
// What this document is still sending under `attempt`, if anything.
export const sendingOf = (attempt: string): Readonly<Sending> | null =>
  readAtom(sending).get(attempt) ?? null;
export const takeSending = (attempt: string) => {
  const sent = sendingOf(attempt);
  if (sent) setSending([...readAtom(sending)].filter(([each]) => each !== attempt));
  return sent;
};
/** Whether the gesture being sent under `attempt` was made from a draft. */
export const fromDraft = (attempt: string) => sendingOf(attempt) !== null;
// Whether a send has gone unanswered since something began waiting to be sent. Its tab
// may then end with no `pagehide`, as when it crashes or the machine sleeps, so the
// words it was sending are kept as a closing page keeps them (`keepUnsent`).
const missedAtom = selectPart((root) => root.missed).atom;
// Whether a copy goes over the generation the server holds rather than joining it: the
// one it replaces, its own, or one of this document's writes still unanswered.
const replaces = (copy: DraftCopy, attempt: string) =>
  attempt === copy.pending?.attempt ||
  attempt === copy.record.attempt ||
  copy.ours.has(attempt);
// ---------- the reading of each draft ----------
/** A draft as every view of it in this document reads it, or null where it holds no
 *  generation unsettled: the generation's attempt, words and payload; whether this
 *  document is sending it (`sending`), so its box shows nothing while its words stand
 *  as the message, though a refusal still owes them to that box; and the words the
 *  change that made it put ahead of what the draft held (`ahead`), as a refusal or an
 *  undo gives words back (draft-delivery.js, `giveBackWords`), so a box the user is
 *  writing in takes them in ahead of its own words rather than in their place. */
export type DraftReading = Readonly<{
  attempt: string;
  text: string;
  payload?: DraftPayload;
  sending: boolean;
  ahead?: string;
}>;
/** The reading of the draft at `ctx` (`DraftReading`). A change that leaves every field
 *  of it as it was, as the server's answer to a write does, notifies no view. */
export const draftAtom = Atom.family((ctx: string) =>
  Atom.make((get): DraftReading | null => {
    const copy = get(copyAtom(ctx));
    if (!copy || copy.record.settled) return null;
    const { attempt, text, payload } = copy.record;
    return {
      attempt,
      text,
      ...(payload && { payload }),
      sending: get(sending).has(attempt),
      ...(copy.ahead?.attempt === attempt && { ahead: copy.ahead.words }),
    };
  }).pipe(Atom.withEquality(Equal.equals)),
);
/** The draft at `ctx` as `loadDraft` finds it, read through `get`: its reading, or null
 *  where it holds no active generation or this document is sending the one it holds. */
export const activeDraft = (get: AtomRead, ctx: string) => {
  const reading = get(draftAtom(ctx));
  return reading && !reading.sending ? reading : null;
};
// The server's record as this document keeps it, less the version it carries apart.
const recordOf = (
  record: ServedDraft | DraftWriteResponse["record"],
): ActiveDraft | null => {
  if (record === null) return null;
  const { version: _, ...rest } = record;
  return rest as ActiveDraft;
};
// Two texts as one, theirs first: this document's alone where they differ only in the
// space around them, as after a space just typed.
const bothWords = (theirs: string = "", mine: string = "") =>
  theirs.trim() === mine.trim()
    ? mine
    : [theirs, mine].filter((words) => words.trim()).join("\n\n");
// The parts of `was` that stand unchanged in `text`, a later writing of the same draft.
const partsIn = (text: string, { text: was, parts }: Parted): JoinedPart[] => {
  if (!parts?.length) return [];
  const by = text.length - was.length;
  const { from, to, insert } = differing(was, text);
  // Words written over others can begin or end by chance as a part beside them does. Any
  // other edit leaves the part whole, though it can share the part's first letters.
  const over = insert !== "" && to > from;
  return parts.flatMap((part) => {
    if (over ? part.end < from : part.end <= from) return [part];
    const after = over ? part.start > to : text.endsWith(was.slice(part.start));
    return after ? [{ ...part, start: part.start + by, end: part.end + by }] : [];
  });
};
// A generation with its own words as one more part, over any it was joined from.
const asPart = ({ attempt, text, parts = [] }: ActiveDraft) => ({
  text,
  parts: [...parts, { attempt, start: 0, end: text.length }],
});
// The words of the two copies of a draft that meet, theirs first, less those a copy went
// over: the parts of theirs that `copy`, which holds mine, holds too or replaces, and the
// part this document last knew the server held, where theirs no longer holds it.
const joinedWords = (
  theirs: ActiveDraft,
  mine: ActiveDraft,
  copy: DraftCopy,
): Parted => {
  const [other, own] = [asPart(theirs), asPart(mine)];
  const holds = ({ parts }: typeof own, attempt: string) =>
    parts.some((part) => part.attempt === attempt);
  const before = withoutParts(
    other,
    (attempt) => replaces(copy, attempt) || holds(own, attempt),
  );
  const after = withoutParts(
    own,
    (attempt) => attempt === copy.pending?.attempt && !holds(other, attempt),
  );
  if (!before.text.trim()) return after;
  if (!after.text.trim()) return before;
  const text = bothWords(before.text, after.text);
  const at = text.length - after.text.length;
  // Alike, they stand once, for whichever copy the log doesn't take.
  if (at === 0) return { text };
  const moved = ({ attempt, start, end }: JoinedPart) => ({
    attempt,
    start: start + at,
    end: end + at,
  });
  return { text, parts: [...before.parts, ...after.parts.map(moved)] };
};
export const draftDrawing = (payload?: DraftPayload) =>
  isAnchoredCommentBoxDraft(payload) ? payload.drawing : null;
const replacing = (record?: DraftRecord | null) => ({
  attempt: record && !record.settled ? record.attempt : null,
  payload: record?.payload,
});

// What a draft keeps beside its words is its widget's or box's to name, so the joined
// draft is the other copy's with each field this document changed since `before`: the
// words a letter's edit began from, or the words of a file that each device keeps in a
// field of its own. A comment keeps the local passage and mode. Undo and a refused send
// bring back independent work, so neither copy started from the other. Competing saves
// can also erase the shared drawing when the other copy left it alone.
export function joinedDraftPayload(
  mine: DraftPayload | undefined,
  theirs: DraftPayload | undefined,
  before?: DraftPayload,
): DraftPayload | undefined {
  if (!mine) return theirs;
  if (!isAnchoredCommentBoxDraft(mine)) {
    const was: Record<string, unknown> = { ...before };
    const changed = ([key, value]: [string, unknown]) => !alike(value, was[key]);
    return Object.fromEntries([
      ...Object.entries(theirs ?? {}).filter(
        (field) => field[0] in mine || changed(field),
      ),
      ...Object.entries(mine).filter(changed),
    ]);
  }
  const other = draftDrawing(theirs);
  const started = draftDrawing(before);
  const takeOther =
    alike(mine.drawing, started) || (!mine.drawing && !alike(other, started));
  return takeOther ? { ...mine, drawing: other } : mine;
}

class DraftTransferError extends Schema.TaggedError<
  DraftTransferError,
  { readonly brand: unique symbol }
>()("DraftTransferError", { message: Schema.String }) {}

export type DraftsService = Readonly<{
  syncDrafts: (freshness: DraftsFreshness) => void;
  catchUp: () => void;
  /** Hands `post` each message and rewrite the user pressed Send on in a page before
   *  this one and no answer came for, in the order they sent them. */
  resend: (post: (event: PendingCommand) => unknown) => void;
}>;

export class Drafts extends Context.Service<Drafts, DraftsService>()("leaf/Drafts") {
  static readonly layer = Layer.effect(
    Drafts,
    Effect.gen(function* () {
      const config = yield* DocumentConfig;
      const serverClient = yield* ServerClient;
      const errors = yield* Errors;
      const registry = yield* AtomRegistry.AtomRegistry;
      const browserStore = KeyValueStore.toSchemaStore(
        yield* KeyValueStore.KeyValueStore,
        UnsentEntrySchema,
      );
      const runRead = yield* FiberHandle.makeRuntime<never, never, void>().pipe(
        Effect.map(unhandledRunner),
      );
      const writeMap = yield* FiberMap.make<string>();
      const runWrite = yield* FiberMap.runtime(writeMap)().pipe(
        Effect.map(unhandledKeyedRunner),
      );
      const runBeside = yield* FiberSet.makeRuntime().pipe(Effect.map(unhandledRunner));
      const runSaves = yield* FiberHandle.makeRuntime<never, never, void>().pipe(
        Effect.map(unhandledRunner),
      );

      // The store this document last heard and its version then, from a reading or from a
      // write that was the only change since one. A document served without its drafts
      // has heard none until its news first arrives.
      let applied: { store: string | null; version: number } = {
        store: null,
        version: 0,
      };
      // The generations the user pressed Send on here, and those they pressed it on in a
      // page before this one, with their events, until this page sends them (`resend`) or
      // tells the user it won't (`tellUnsent`).
      const pressed = new Set<string>();
      const cameBack = new Map<string, NonNullable<UnsentEntry["sent"]>>();

      // Two copies of a draft meet: this document's and the server's `record`. Unsaved
      // work stays, joined with the other's, unless this document is sending it, when the
      // log may already hold it. The other words never held it, so a refusal gives it back
      // beside them (`Sending`'s `apart`). Only words, ink and a widget's field warrant a
      // new generation. A comment's metadata, such as the time each tab touched the draft,
      // must never start another write.
      const adopt = (
        ctx: string,
        record: ActiveDraft | null,
        store: string,
        version: number,
        putAway = false,
      ) => {
        const copy = copyOf(ctx);
        const mine = copy?.record ?? null;
        const unsaved = copy && !putAway && (copy.pending || copy.store !== store);
        const sent = mine && sendingOf(mine.attempt);
        if (unsaved && record && sent) startSending({ ...sent, apart: true });
        else if (unsaved && record && mine && !mine.settled) {
          const words = joinedWords(record, mine, copy);
          const { text } = words;
          const held = bothWords(record.held, mine.held);
          const payload = joinedDraftPayload(
            mine.payload,
            record.payload,
            copy.pending?.payload,
          );
          if (
            text !== record.text ||
            held !== (record.held ?? "") ||
            !alike(draftDrawing(payload), draftDrawing(record.payload)) ||
            (!isAnchoredCommentBoxDraft(payload) && !alike(payload, record.payload))
          ) {
            const joined = createDraftRecord(ctx, words, payload, held || null);
            if ([mine, record].some(({ attempt }) => cameBack.has(attempt)))
              cameBack.set(joined.attempt, {});
            setCopy(ctx, {
              ...copy,
              record: joined,
              pending: replacing(record),
              store,
              version,
            });
            const current = currentWritingPlace();
            if (current?.context === ctx)
              keepWritingPlace({
                ...current,
                selection: text === mine.text ? current.selection : atEnd(ctx),
              });
            return;
          }
        }
        const next: DraftRecord | null =
          record ??
          (mine && !mine.settled ? { attempt: mine.attempt, settled: true } : mine);
        if (next === null) return;
        setCopy(ctx, {
          ...copy,
          record: next,
          pending: null,
          store,
          version,
          ours: new Set(),
        });
        // A generation this document is sending that the store has settled, as another
        // tab's send of it or a Cancel there settles it, is no longer this document's to
        // give back on a refusal (draft-delivery.js, `giveBackRefused`).
        if (next.settled) {
          takeSending(next.attempt);
          dropWritingPlace(ctx, next.attempt);
        }
      };

      // Take a reading of the server's drafts. A draft this document heard of from the
      // same store at the reading's version or later keeps what it has, as the reading may
      // have been taken before a write this document's answer already told it of. Pending
      // words go to the store before merging with another tab's draft. Only the write
      // answer says whether the pending generation was put away in the meantime.
      //
      // A copy heard from another store, as a reload's from before a new leaf.page release
      // started a store of its own, has a version that orders nothing here. Its words, or
      // its settlement, go to this store, with permission to replace a generation this
      // document knows (`replaces`). On a conflict the answer carries the newer draft.
      const applyDraftsSnapshot = ({ store, version, drafts }: DraftsReading) => {
        if (store !== applied.store || version > applied.version)
          applied = { store, version };
        Atom.batch(() => {
          const known = new Set([
            ...registry.get(copies).keys(),
            ...Object.keys(drafts),
          ]);
          for (const ctx of known) {
            const incoming = drafts[ctx] ?? null;
            const record = recordOf(incoming);
            const at = incoming?.version ?? version;
            const copy = copyOf(ctx);
            if (copy && copy.store !== store) {
              const over = record && replaces(copy, record.attempt) ? record : null;
              setCopy(ctx, {
                ...copy,
                pending: replacing(over),
                store,
                version: at,
              });
            } else if (copy && at <= copy.version) continue;
            else if (!copy?.pending) adopt(ctx, record, store, at);
          }
        });
        flushWaiting();
      };

      // Tells the user, once, of words they sent from a page before this one that are a
      // draft again. The server's answer comes first, since the log may hold them, and a
      // document the browser kept on disk may carry an old one.
      const tellUnsent = () => {
        for (const [ctx, { pending }] of registry.get(copies)) {
          const record = activeDraftRecord(ctx);
          if (!record || pending || sendingOf(record.attempt)) continue;
          if (!cameBack.delete(record.attempt)) continue;
          void afterPresentation(() => {
            if (activeDraft((atom) => registry.get(atom), ctx))
              errors.raiseError("Not sent. Kept as a draft", {
                draft: ctx,
                away: { words: null, press: currentWritingPlace() && RESUME_WRITING },
              });
          });
        }
      };

      // The server's answer to a write: the draft as it now holds it. A generation this
      // document's words go over (`replaces`) leaves them standing; any other is another
      // tab's or device's, which takes in the words this document has yet to send
      // (`adopt`).
      const applyDraftWriteResponse = (
        ctx: string,
        sent: DraftRecord,
        { written, settled, store, version, record }: DraftWriteResponse,
      ) => {
        const acknowledged = written || settled === true;
        const copy = copyOf(ctx);
        // A reading of this store taken since may already have said more than this answer
        // does; a copy heard from another store orders nothing against it.
        if (!copy || (copy.store === store && copy.version > version)) return;
        // A newer read may have skipped this context while its write was pending; start a
        // fresh read that supersedes any older read still in flight.
        if (store === applied.store && applied.version > version)
          runRead(readDraftsOnce);
        const held = recordOf(record);
        const own =
          written || (settled && !held) || (held && replaces(copy, held.attempt));
        const takesNewReply =
          held?.heldAttempt && held.heldAttempt !== copy.record.heldAttempt;
        if (!own || (settled && held && (copy.record === sent || takesNewReply)))
          return adopt(
            ctx,
            held,
            store,
            record?.version ?? version,
            settled === true && copy.record === sent,
          );
        // A write that was the only change since the reading this document took leaves it
        // holding the next one, which its news need not have it read again.
        if (written && store === applied.store && version === applied.version + 1)
          applied = { store, version };
        const landed = acknowledged && copy.record === sent;
        // The server has settled some or all of the words this wrote, as sent or discarded.
        if (landed && !sent.settled && held?.text !== sent.text)
          return adopt(ctx, held, store, version, true);
        setCopy(ctx, {
          ...copy,
          pending: copy.pending && !landed ? replacing(held) : null,
          store,
          version,
          ours: acknowledged ? new Set() : copy.ours,
        });
      };

      // Latest freshness metadata seen for drafts (`syncDraftsInLayer`).
      let latestFreshness: DraftsFreshness | null = null;
      const behind = ({ store, version }: DraftsFreshness) =>
        store !== applied.store || version > applied.version;
      // A read that lands behind the freshness event, which named a later version of the same store
      // while it was out, reads again. A read that fails stops, and the clock's tick
      // tries again (`catchUp`).
      const readDraftsOnce: Effect.Effect<void> = Effect.gen(function* () {
        const payload = yield* serverClient
          .requestJson("GET /api/drafts", { what: "drafts" })
          .pipe(serverClient.whileAnswering);
        applyDraftsSnapshot(payload);
        tellUnsent();
      }).pipe(
        Effect.repeat({
          while: () =>
            latestFreshness?.store === applied.store && behind(latestFreshness),
        }),
        Effect.ignore,
      );

      const readDraftsInLayer = () => runRead(readDraftsOnce, { onlyIfMissing: true });

      // The generations of `ctx` whose words are done with, which the server refuses from
      // then on: this document's unanswered writes, and the one a settlement goes over.
      // Not one it is sending, nor one a page before it kept and it has yet to take in.
      const writtenOver = (ctx: string, { ours, record, pending }: DraftCopy) => {
        const standing = new Set([
          record.attempt,
          ...registry.get(sending).keys(),
          ...(left.get(ctx) ?? []).map((entry) => entry.record.attempt),
        ]);
        const over = record.settled ? pending?.attempt : null;
        return [...ours, ...(over ? [over] : [])].filter(
          (attempt) => !standing.has(attempt),
        );
      };

      /** @param expect the generations the write may replace, null for none
       *  @param unanswered those it replaces and the server refuses from then on */
      const postDraft = (
        context: string,
        expect: (string | null)[],
        unanswered: string[],
        record: DraftRecord,
        keepalive: boolean = false,
      ) =>
        Effect.scoped(
          serverClient.pageHttp
            .execute(
              HttpClientRequest.post(config.pageUrl("api/draft")).pipe(
                HttpClientRequest.bodyJsonUnsafe({
                  context,
                  expect: expect.filter((attempt) => attempt !== null),
                  ...(unanswered.length > 0 && { unanswered }),
                  record,
                }),
              ),
            )
            .pipe(
              Effect.provideService(FetchHttpClient.RequestInit, { keepalive }),
              Effect.flatMap((response) =>
                Effect.gen(function* () {
                  const readable = serverClient.admitResponse(response);
                  yield* HttpClientResponse.filterStatusOk(response);
                  const answer = (yield* response.json) as DraftWriteResponse | null;
                  if (!answer || typeof answer !== "object") {
                    return yield* new DraftTransferError({
                      message: "draft write returned no JSON object",
                    });
                  }
                  // Another delivery's answer still says that this document's words landed,
                  // these or an earlier write's. Unread, it would leave every later write
                  // naming a generation the server no longer holds, and refused.
                  const landed =
                    answer.written ||
                    copyOf(context)?.ours.has(answer.record?.attempt ?? "");
                  if (!readable && !landed) {
                    return yield* new DraftTransferError({
                      message: "draft answer belongs to another delivery",
                    });
                  }
                  return answer;
                }),
              ),
            ),
        ).pipe(serverClient.whileAnswering);

      // The entries this document has in the browser's store, by attempt, and those it
      // found there on opening and has yet to take in, by draft.
      const kept = new Map<string, Pick<UnsentEntry, "ctx" | "at">>();
      const left = new Map<string, UnsentEntry[]>();
      // The messages sent from `ctx` and unanswered that its draft has moved on from.
      const wroteOnFrom = (ctx: string) =>
        [...registry.get(sending).values()]
          .filter((sent) => sent.ctx === ctx && sent.apart)
          .map(({ words }) => words)
          .filter(({ attempt }) => attempt !== copyOf(ctx)?.record.attempt);

      // Keeps an entry for each generation of `ctx` the server may not hold, oldest
      // first: messages sent and unanswered, then the draft's own. Removes this
      // document's other entries for `ctx`. A page `going` or hidden, or one whose send
      // has missed, also keeps saved words, in case a new store replaces the one that took
      // them or a reload was served before they landed, and so does one that hasn't heard
      // from that store, as leaf.page's published page, which a user comes back to as
      // another visitor once their browser has quit.
      const keepUnsent = (ctx: string, going = false) =>
        Effect.gen(function* () {
          const copy = copyOf(ctx);
          if (!copy) return;
          const { record, pending, store, version } = copy;
          const records: DraftRecord[] = wroteOnFrom(ctx);
          const apart = new Set(records.map(({ attempt }) => attempt));
          const keepsSaved =
            going ||
            document.visibilityState === "hidden" ||
            registry.get(missedAtom) ||
            store !== applied.store;
          if (pending || (keepsSaved && draftHoldsWork(ctx))) records.push(record);
          const now = yield* Effect.clockWith((clock) => clock.currentTimeMillis);
          for (const [i, each] of records.entries()) {
            const entry: UnsentEntry = {
              ctx,
              record: each,
              pending:
                each === record && !apart.has(pending?.attempt ?? "")
                  ? pending
                  : replacing(null),
              sent:
                applicationState.entry(each.attempt)?.event ??
                cameBack.get(each.attempt) ??
                (pressed.has(each.attempt) ? {} : null),
              ours: [
                ...copy.ours,
                ...(pending?.attempt ? [pending.attempt] : []),
              ].filter((attempt) => !apart.has(attempt)),
              store,
              version,
              at: kept.get(each.attempt)?.at ?? now + i,
            };
            // Another tab may have kept what became of the same saved words since.
            const stale = !entry.pending && !entry.sent && !kept.has(each.attempt);
            if (stale && (yield* browserStore.has(each.attempt))) continue;
            // The schema takes no field that holds `undefined`, which JSON leaves out.
            yield* browserStore.set(
              each.attempt,
              JSON.parse(JSON.stringify(entry)) as UnsentEntry,
            );
            kept.set(each.attempt, entry);
          }
          for (const [attempt, { ctx: from }] of kept) {
            if (from !== ctx || records.some((each) => each.attempt === attempt))
              continue;
            yield* browserStore.remove(attempt);
            kept.delete(attempt);
          }
        }).pipe(Effect.ignore);

      // Takes in the next words the browser kept for `ctx`, and says whether there were
      // any. Those written after the generation this document now holds, as a second
      // comment begun on one passage, join it, unless they were written over it. The
      // server answers for each before the next joins it, so words the log holds stay out.
      const takeLeft = (ctx: string) => {
        const entry = left.get(ctx)?.shift();
        if (!entry) return false;
        kept.set(entry.record.attempt, entry);
        const next: DraftCopy = {
          record: entry.record,
          pending: entry.pending,
          store: entry.store,
          version: entry.version,
          ours: new Set(entry.ours),
        };
        const held = copyOf(ctx);
        if (!held) setCopy(ctx, next);
        else if (next.pending || next.store !== held.store)
          Atom.batch(() => {
            const { store, version } = held;
            const record = activeDraftRecord(ctx);
            const joins =
              record && !replaces(next, record.attempt) && !sendingOf(record.attempt)
                ? record
                : null;
            const pending = replacing(joins ? null : held.record);
            setCopy(ctx, { ...next, pending, store, version });
            if (joins) adopt(ctx, joins, store ?? "", version);
          });
        return true;
      };

      // Brings what the browser keeps for `ctx` up to date, where it keeps anything, the
      // user has written on from a message, which their next save replaces on the server,
      // a widget saves words as the page is hidden, since no answer may reach it, or a
      // send has missed.
      const keepUnsentInLayer = (ctx: string) => {
        if (
          document.visibilityState === "hidden" ||
          registry.get(missedAtom) ||
          wroteOnFrom(ctx).length > 0 ||
          [...kept.values()].some((entry) => entry.ctx === ctx)
        )
          runBeside(keepUnsent(ctx));
      };

      // The copy of `ctx` still to write, once what the browser kept of it is taken in.
      const nextWaiting = (ctx: string) => {
        while (!copyOf(ctx)?.pending && takeLeft(ctx));
        keepUnsentInLayer(ctx);
        const copy = copyOf(ctx);
        return copy?.pending ? { ...copy, pending: copy.pending } : null;
      };

      // A write costs the server a locked rewrite of the page's drafts, and each tab on the
      // page a reading of them. So the drafts that changed (`due`) are written together,
      // once every write before them is answered, and then none for `SAVE_GAP`, unless a
      // draft is sent or ends, or a generation changes only what it keeps beside its words
      // (`now`). The gap is for typing; a page opened in it takes up the generation before,
      // such as a widget's field of words a save has since put in a file. Together, since
      // one gesture can change several, as a move puts one draft's words in another, and
      // the server should never hold the end of the first without the words in the second.
      const due = new Set<string>();
      const save = (changed: Iterable<string>, now = false) => {
        for (const ctx of changed) due.add(ctx);
        if (due.size) runSaves(saves, { onlyIfMissing: !now });
      };
      const saves = Effect.gen(function* () {
        // The rest of the gesture's changes come first.
        yield* Effect.promise(() => Promise.resolve());
        while (due.size) {
          yield* FiberMap.awaitEmpty(writeMap);
          const drafts = [...due];
          due.clear();
          if (drafts.filter(writeDraftInLayer).length) yield* Effect.sleep(SAVE_GAP);
        }
      });

      // Words typed while a draft's write is out wait behind it, the latest in place of any
      // that waited before them. An exported page has no server, so its drafts last as long
      // as its tab.
      const writeDraftInLayer = (ctx: string) => {
        if (config.offlineInteractive || !nextWaiting(ctx)) return false;
        runWrite(
          ctx,
          Effect.gen(function* () {
            let copy = nextWaiting(ctx);
            while (copy) {
              const sent = copy.record;
              setCopy(ctx, {
                ...copy,
                ours: new Set([...copy.ours, sent.attempt]),
              });
              const over = copy.pending.attempt;
              const answer = yield* postDraft(
                ctx,
                [over, ...copy.ours],
                writtenOver(ctx, copy),
                sent,
                false,
              ).pipe(Effect.orElseSucceed(() => null));
              if (!answer) return yield* keepUnsent(ctx);
              // Words written over are done with, whichever tab kept them.
              if (answer.written && over && over !== sent.attempt && !sendingOf(over))
                yield* Effect.ignore(browserStore.remove(over));
              // An answer that settles a generation this document is sending lifts
              // its mask too, and views hear both as one change.
              Atom.batch(() => applyDraftWriteResponse(ctx, sent, answer));
              // What changed since waits its turn in `saves`. Words that met another tab's,
              // or that the browser kept, go on now.
              const waits = answer.written && due.has(ctx);
              copy = nextWaiting(ctx);
              if (waits) return;
            }
          }),
        );
        return true;
      };

      const flushWaiting = () =>
        save(
          [...registry.get(copies).keys()].filter(
            (ctx) => !FiberMap.hasUnsafe(writeMap, ctx),
          ),
        );

      // What the news says of the drafts: their store and its version, which moves with
      // every write. Another store, or a later version of this one, is read again,
      // though a store at version 0 holds no drafts to read. News that reaches the page
      // also sends on the words waiting for the server.
      const syncDraftsInLayer = (freshness: DraftsFreshness) => {
        latestFreshness = freshness;
        flushWaiting();
        if (!behind(freshness)) return tellUnsent();
        if (freshness.version === 0)
          return applyDraftsSnapshot({ ...freshness, drafts: {} });
        readDraftsInLayer();
      };
      // The clock's tick sends the words still waiting, and reads the drafts the freshness
      // event named where no read brought them.
      const catchUp = () => {
        flushWaiting();
        if (latestFreshness && latestFreshness.version !== 0 && behind(latestFreshness))
          readDraftsInLayer();
      };

      // Leaving asks while the log has yet to answer for a gesture, which only this
      // document holds, and over words that no write will land. A write still out may
      // land them.
      const onBeforeUnload = (event: BeforeUnloadEvent) => {
        if (serverClient.takeLeafUnload()) return;
        if (registry.get(sendingAtom).length) return event.preventDefault();
        const stranded = [...registry.get(copies)].some(
          ([ctx, { pending, ours }]) =>
            pending &&
            (!due.has(ctx) || ours.size > 0) &&
            !FiberMap.hasUnsafe(writeMap, ctx) &&
            draftHoldsWork(ctx),
        );
        if (stranded) event.preventDefault();
      };

      const onPageHide = () => {
        if (config.offlineInteractive) return;
        for (const [ctx, copy] of registry.get(copies)) {
          const { record, pending, ours } = copy;
          if (pending) {
            setCopy(ctx, { ...copy, ours: new Set([...ours, record.attempt]) });
            const expect = [pending.attempt, ...ours];
            runBeside(
              postDraft(ctx, expect, writtenOver(ctx, copy), record, true).pipe(
                Effect.ignore,
              ),
            );
          }
          runBeside(keepUnsent(ctx, true));
        }
      };

      // A phone can end a hidden page with no `pagehide`.
      const onVisibilityChange = () => {
        if (config.offlineInteractive || document.visibilityState !== "hidden") return;
        for (const ctx of registry.get(copies).keys()) runBeside(keepUnsent(ctx));
        save([], true);
      };

      addEventListener("beforeunload", onBeforeUnload);
      addEventListener("pagehide", onPageHide);
      document.addEventListener("visibilitychange", onVisibilityChange);

      // The drafts start from the words the browser kept, then those the document was
      // served with (`lf-drafts`), heard as any reading is (`applyDraftsSnapshot`). A document
      // served without them, as a release's or an export's, hears them in its first
      // news, or has none.
      const entries = config.offlineInteractive
        ? []
        : (yield* Effect.forEach(
            yield* browserStore.keys.pipe(Effect.orElseSucceed(() => [])),
            (attempt) =>
              browserStore.get(attempt).pipe(Effect.orElseSucceed(() => Option.none())),
          ))
            .flatMap(Option.toArray)
            .sort((a, b) => a.at - b.at);
      for (const entry of entries) {
        left.set(entry.ctx, [...(left.get(entry.ctx) ?? []), entry]);
        const { ctx, record, sent } = entry;
        if (!sent || "settled" in record) continue;
        cameBack.set(record.attempt, sent);
        // Sent again as soon as the page can (`resend`), so its box shows nothing meanwhile.
        const kind = String(sent["kind"]);
        if (["comment", "reply", "edit"].includes(kind))
          startSending({ ctx, words: record, apart: kind !== "edit" });
      }
      for (const ctx of left.keys()) takeLeft(ctx);
      const served = document.getElementById("lf-drafts")?.textContent;
      if (served) applyDraftsSnapshot(JSON.parse(served) as DraftsReading);
      else flushWaiting();
      // Each new generation of a draft goes to the server, and each send, and each send's
      // first miss, brings what the browser keeps of its draft up to date. Only the draft
      // that changed is written, so a letter in one never sends another's lost write again.
      const held = Atom.make((get) => ({
        copies: get(copies),
        sending: get(sending),
        missed: get(missedAtom),
      }));
      let followed = registry.get(held);
      yield* registered(() =>
        registry.subscribe(held, (now) => {
          const was = followed;
          followed = now;
          for (const [attempt, { ctx }] of now.sending)
            if (!was.sending.has(attempt)) {
              pressed.add(attempt);
              keepUnsentInLayer(ctx);
              // The server ends a draft as it logs the words it holds.
              save([ctx], true);
            }
          if (now.missed && !was.missed && !config.offlineInteractive)
            for (const ctx of new Set([...now.sending.values()].map((s) => s.ctx)))
              runBeside(keepUnsent(ctx));
          for (const [ctx, { record }] of now.copies) {
            const before = was.copies.get(ctx)?.record;
            if (before !== record) {
              // Any settlement — local or adopted from another tab — ends the draft,
              // moving errors that stood over its box to the Errors list (transport/errors.js).
              if (record.settled) errors.passErrorsAt(ctx);
              if (!config.offlineInteractive) keepUnsentInLayer(ctx);
              // A generation that leaves the words as they were isn't typing.
              const untyped =
                before?.attempt !== record.attempt && before?.text === record.text;
              save([ctx], record.settled || untyped);
            }
          }
        }),
      );

      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          window.removeEventListener("beforeunload", onBeforeUnload);
          window.removeEventListener("pagehide", onPageHide);
          document.removeEventListener("visibilitychange", onVisibilityChange);
        }),
      );

      return {
        syncDrafts: syncDraftsInLayer,
        catchUp,
        resend: (post) => {
          for (const [attempt, event] of cameBack)
            if (sendingOf(attempt)) {
              cameBack.delete(attempt);
              pressed.add(attempt);
              post(event as PendingCommand);
            }
        },
      };
    }),
  ).pipe(Layer.provide(unsentStore));
}
// The words of each draft the server hasn't taken yet, null where the user is done with
// them, for a check that reads what another tab or device would find.
export const draftsWaiting = () =>
  [...readAtom(copies).values()]
    .filter(({ pending }) => pending)
    .map(({ record }) => record.text ?? null);
type DraftPart = "page" | "comment" | "reply" | "rewrite" | "widget";

// A message draft is kept under what it is written about, and it stays there until it
// is sent or put away. The contexts below, named only here, say which subject each
// draft is about. Threads lists the drafts under Drafts (`draftsAtom`;
// panel/threads.ts, `draftsListing`), and a press on a row or Resume writing brings the
// user back to one (`makeWritingResume`). Opening another box opens that box's own
// draft and moves no words into it. Rejected: an explicit Comment on
// another target, or `c` into a thread, moving the unsent words there. Words move when
// their box is gone (`moveToPage`), or when parked from or restored into the page's
// draft (`moveDraft`).
// - `page`: the page's own comment (`PAGE_DRAFT`, unlisted) or a saved page comment
//   (`pageDraftContext`, listed under Drafts);
// - `comment`: a comment on a passage or element, under its key
//   (`anchoredCommentBoxCtx`), its record holding the anchor (`AnchoredCommentBoxDraft`);
// - `reply`: a thread's reply box, under the thread's id;
// - `rewrite`: a rewrite of a message, under that message's id (thread/message-edit.js).
// - `widget`: the words a widget's verb will record (`widgetDraft`), a value rather than
//   a message, listed only while the page shown lacks the widget whose box holds them.
const PREFIX: Record<DraftPart, string> = {
  page: "page:",
  comment: "comment:",
  reply: "reply:",
  rewrite: "rewrite:",
  widget: "widget:",
};
export const pageDraftContext = (id: string) => PREFIX.page + id;
export const isSavedPageDraft = (ctx: string) => ctx.startsWith(PREFIX.page);
export const commentContext = (key: string) => PREFIX.comment + key;
export const replyContext = (key: string) => PREFIX.reply + key;
export const rewriteContext = (id: string) => PREFIX.rewrite + id;
// The words a widget's verb will record, while the user writes them, are kept under
// the widget's id, the verb and, for a verb that keeps a state for each unit, the unit,
// named here rather than by the widget, so taking the action back can give its words
// back to the box they were written in (records/undo.js, `writtenIn`). The prefix keeps
// a verb named like a message part, such as `reply`, out of the message drafts; a verb
// name holds no colon and an id no space, so the context names one box.
//
// A verb that gathers the question's answer in steps, naming the same `record` and taking
// `words` beside it, shares the question's draft, so words half typed stay in their field
// as a revision has the widget record by the other, as a question that comes to take
// several answers does.
const descriptorOf = (widget: string) => readAtom(descriptorsAtom).get(widget);
export const widgetDraft = (widget: string, verb: string, unit?: string) => {
  const { question = verb, verbs } = descriptorOf(widget)?.declaration ?? {};
  const kept = (each: string) => (verbs?.[each]?.words && verbs[each].record) || null;
  const shared = kept(verb) && sameFields(kept(verb), kept(question));
  return `${PREFIX.widget}${shared ? question : verb}:${widget}${unit === undefined ? "" : ` ${unit}`}`;
};
// Words an undo took back from a widget's record wait in a draft for each act, so no box
// opens on them and no typing replaces them, until Resume writing moves them to the box's
// (draft-resume.js). No verb's name holds a space.
const UNDONE = /^widget:undone \S+ /;
export const undoneDraft = (ctx: string, act: { attempt?: string; id: string }) =>
  ctx.replace(PREFIX.widget, `widget:undone ${act.attempt ?? act.id} `);
/** The box's draft that the words waiting at `ctx` go to, or null where none wait there. */
export const undoneFrom = (ctx: string) =>
  UNDONE.test(ctx) ? ctx.replace(UNDONE, PREFIX.widget) : null;
export const undoneDrafts = (ctx: string) =>
  readAtom(contexts).filter((each) => undoneFrom(each) === ctx);
const widgetIn = (name: string) => name.slice(name.indexOf(":") + 1).split(" ", 1)[0]!;

type CommentAnchor = NonNullable<EventMap["comment"]["anchor"]>;
export type AnchoredCommentBoxDraft = {
  format: typeof DRAFT_FORMAT;
  anchor: CommentAnchor | null;
  revision: number | null;
  suggest: boolean;
  about: "design" | null;
  drawing: DraftDrawing | null;
  touched: number;
};

// A passage comment's draft, as the anchored comment box (annotations/composing/box.js)
// keeps it. `anchoredCommentBoxCtx` is the key the draft is kept under, the anchor's and,
// where the quote holds more than the user selected, as of a formula, that selection's
// words. `anchoredCommentBoxPayload` is the record kept beside the words, touched now. `DRAFT_FORMAT` marks the payload apart from a widget's own payload, which
// `isAnchoredCommentBoxDraft` checks before its box is restored.
export const anchoredCommentBoxCtx = (anchor: CommentAnchor | null) =>
  commentContext(
    anchorKey(anchor?.quote ? { ...anchor, excerpt: anchor.shown?.excerpt } : anchor),
  );
export const anchoredCommentBoxPayload = (
  fields: Omit<AnchoredCommentBoxDraft, "format" | "touched">,
): AnchoredCommentBoxDraft => ({
  format: DRAFT_FORMAT,
  ...fields,
  touched: Date.now(),
});
export function isAnchoredCommentBoxDraft(
  payload: object | null | undefined,
): payload is AnchoredCommentBoxDraft {
  return payload != null && "format" in payload && payload.format === DRAFT_FORMAT;
}
// The draft a comment the log holds on a passage was written in, as the anchored comment box keeps
// it, which taking the comment back puts its words back in (records/undo.js).
export const commentDraft = (comment: {
  anchor: CommentAnchor;
  revision?: number | undefined;
  suggestion?: boolean | undefined;
  about?: "design" | undefined;
  drawing?: DraftDrawing | undefined;
}) => ({
  ctx: anchoredCommentBoxCtx(comment.anchor),
  payload: anchoredCommentBoxPayload({
    anchor: comment.anchor,
    revision: comment.revision ?? null,
    suggest: Boolean(comment.suggestion),
    about: comment.about ?? null,
    drawing: comment.drawing ?? null,
  }),
});

// Which message draft `ctx` is, with the key or id it is under; null for any other.
function draftSubject(
  ctx: string,
): { part: DraftPart; name: string } | { part: "page"; name: null } | null {
  if (ctx === PAGE_DRAFT) return { part: "page", name: null };
  for (const [part, prefix] of Object.entries(PREFIX) as [DraftPart, string][])
    if (ctx.startsWith(prefix)) return { part, name: ctx.slice(prefix.length) };
  return null;
}
// The drafts a thread holds: its reply box and a rewrite of one of its messages.
export function threadDraft(
  ctx: string,
): { part: "reply" | "rewrite"; name: string } | null {
  const subject = draftSubject(ctx);
  return subject?.part === "reply" || subject?.part === "rewrite"
    ? { part: subject.part, name: subject.name }
    : null;
}
export const isReply = (ctx: string) => threadDraft(ctx)?.part === "reply";
export const isRewrite = (ctx: string) => threadDraft(ctx)?.part === "rewrite";

const unsettledDraftRecord = (ctx: string) => {
  const record = copyOf(ctx)?.record;
  return record && !record.settled ? record : null;
};
export const activeDraftRecord = (ctx: string) => {
  const record = unsettledDraftRecord(ctx);
  return record && sendingOf(record.attempt) ? null : record;
};
// Sending hides a generation's words while its result stands on screen, but does
// not end its editor's lifetime: refusal still owes those words that same editor.
export const draftHasContent = (ctx: string) =>
  Boolean(unsettledDraftRecord(ctx)?.text);
const keepDraft = (ctx: string, record: DraftRecord, ahead?: string) => {
  const copy = copyOf(ctx);
  setCopy(ctx, {
    store: null,
    version: 0,
    ours: new Set(),
    ...copy,
    record,
    pending: copy?.pending ?? replacing(copy?.record),
    ...(ahead !== undefined && { ahead: { attempt: record.attempt, words: ahead } }),
  });
};
// Every settlement is an ownership claim, whether it follows Send, Cancel or a widget
// action. It settles only the generation it names, and the server takes it only over
// the generation this document last knew it held, so a view that missed a newer edit
// elsewhere hears that edit back rather than settling it.
export const settleDraft = (ctx: string, attempt: string) => {
  const current = copyOf(ctx)?.record;
  if (!current || current.settled || current.attempt !== attempt) return null;
  const record: SettledDraft = {
    attempt,
    settled: true,
    ...(current.heldAttempt ? { heldAttempt: current.heldAttempt } : {}),
  };
  keepDraft(ctx, record);
  dropWritingPlace(ctx, attempt);
  return record;
};
const createDraftRecord = (
  ctx: string,
  { text, parts }: Parted,
  payload?: DraftPayload,
  held?: string | null,
): ActiveDraft => {
  const previous = copyOf(ctx)?.record;
  const heldAttempt = held === previous?.held ? previous?.heldAttempt : undefined;
  return {
    attempt: newAttempt(),
    text,
    ...(parts?.length ? { parts } : {}),
    ...(payload === undefined ? {} : { payload }),
    ...(held ? { held, heldAttempt: heldAttempt ?? randomId() } : {}),
  };
};
// `ahead` names words the new generation puts ahead of what the draft held, as words
// given back do (draft-delivery.js, `giveBackWords`), and `from` a generation whose words
// it takes in as a part, from another draft or device. A reply a refusal handed back to
// the draft whose message opened its thread (`keepRefusedWords`) is part of that draft:
// every edit of it keeps the reply, and whatever moves the draft moves the reply with it
// (`moveDraft`). A generation in flight has already put its reply in the thread its send
// opened (`sendMessage`), so an edit made meanwhile starts without it.
export const saveDraft = (
  ctx: string,
  text: string,
  payload?: DraftPayload,
  {
    held = activeDraftRecord(ctx)?.held,
    ahead,
    from,
  }: { held?: string | null; ahead?: string | undefined; from?: ActiveDraft } = {},
) => {
  const previous = activeDraftRecord(ctx);
  const parts = [
    ...(previous && previous !== from ? partsIn(text, previous) : []),
    ...(from ? partsIn(text, asPart(from)) : []),
  ];
  const record = createDraftRecord(ctx, { text, parts }, payload, held);
  keepDraft(ctx, record, ahead);
  advanceWritingAttempt(ctx, previous?.attempt ?? null, record.attempt);
};
// The attempt an action sends `ctx`'s words under. The server tells whose change an action
// is by its attempt, so words written on another device first become this browser's, with
// that device's as their part.
export const actionAttempt = (ctx: string) => {
  const record = activeDraftRecord(ctx);
  if (record && !ownAttempt(record.attempt))
    saveDraft(ctx, record.text, record.payload, { from: record });
  return activeDraftRecord(ctx)?.attempt;
};
// Hold a reply on the draft's current generation without minting another: the refused
// attempt stays the one a resend re-evaluates. The reply takes the place of one the
// draft held, which the reply box began with as its message was sent; where the draft
// holds a reply that came from another of its messages refused with this one (`beside`),
// that keeps its words, with these after them, under an attempt of their own.
export const holdReply = (
  ctx: string,
  held: string,
  heldAttempt: string,
  beside: boolean,
) => {
  const current = activeDraftRecord(ctx);
  if (!current) return false;
  // Beside a reply another message left, an empty one adds nothing to it.
  if (beside && !held) return true;
  const { held: was, heldAttempt: _attempt, ...rest } = current;
  const joined = beside && was;
  const words = joined ? `${was}\n\n${held}` : held;
  keepDraft(
    ctx,
    words
      ? { ...rest, held: words, heldAttempt: joined ? randomId() : heldAttempt }
      : rest,
  );
  return true;
};
export const clearDraft = (ctx: string) => {
  const current = copyOf(ctx)?.record;
  if (!current || current.settled) return false;
  return settleDraft(ctx, current.attempt);
};
// Words whose box is gone move into another draft (`moveToPage`), joining any held
// reply already there. `moveDraft` writes the destination and settles the source
// immediately: the destination's non-durable copy stays carried by normal writes,
// `adopt` (which joins another tab's concurrent generation), and `keepUnsent`.
export function moveDraft(from: string, to: string, text: string): string | null {
  const source = activeDraftRecord(from);
  if (!source || from === to) return null;
  // A destination already holding a reply keeps it, with the source's after it.
  const held =
    [activeDraftRecord(to)?.held, source.held].filter(Boolean).join("\n\n") || null;
  saveDraft(to, text, undefined, { held, from: source });
  settleDraft(from, source.attempt);
  return activeDraftRecord(to)?.text ?? text;
}
export const loadDraft = (ctx: string) => activeDraftRecord(ctx);
export type ListedDraft = { name: string; context: string; held?: string } & (
  | { part: "comment"; payload: Partial<AnchoredCommentBoxDraft> | undefined }
  | { part: "page" | "reply" | "rewrite" | "widget" }
);

// ---------- the drafts list ----------
// Every draft holding the user's work but the page's own, which the floating panel's field
// shows and no view of drafts does, and those being sent, which stand as messages. A view
// reads a draft's words where it draws them (`draftAtom`), so a keystroke in a draft
// already listed notifies none.
const LISTED = new Set(["anchor", "suggest", "about", "drawing"]);
const listedAtom = Atom.family((ctx: string) =>
  Atom.make((get): ListedDraft | null => {
    const subject = draftSubject(ctx);
    const record = get(copyAtom(ctx))?.record;
    if (!subject || subject.name === null || !record || record.settled) return null;
    if (get(sending).has(record.attempt) || !holdsWork(record)) return null;
    const { part, name } = subject;
    const listed = { name, context: ctx, ...(record.held && { held: record.held }) };
    if (part !== "comment") return { part, ...listed };
    const about = Object.entries(record.payload ?? {}).filter(([key]) =>
      LISTED.has(key),
    );
    return { part, ...listed, payload: Object.fromEntries(about) };
  }).pipe(Atom.withEquality(Equal.equals)),
);
const listed = Atom.make((get) =>
  get(contexts).flatMap((ctx) => get(listedAtom(ctx)) ?? []),
).pipe(Atom.withEquality(sameFields));
const widgets = selectPart((root) => root.authoritative && root.document.authored);
export const draftsAtom = Atom.make((get) => {
  const drafts = get(listed);
  if (!drafts.some(({ part }) => part === "widget")) return drafts;
  const standing = get(widgets.atom);
  return drafts.filter(
    ({ part, name }) =>
      part !== "widget" || (standing && !standing.has(widgetIn(name))),
  );
}).pipe(Atom.withEquality(sameFields));
/** Whether the document shown has the widget the draft `ctx` is written in, with its verb. */
export const standsInWidget = (ctx: string) => {
  const { part, name } = draftSubject(undoneFrom(ctx) ?? ctx) ?? {};
  if (part !== "widget" || !name) return false;
  const widget = descriptorOf(widgetIn(name));
  return (
    widget?.document.kind === "page" &&
    Boolean(widget.declaration.verbs?.[name.split(":", 1)[0]!])
  );
};
/** The contexts of the drafts holding words the user wrote in widget `id`. */
export const draftsOfWidget = (get: AtomRead, id: string) =>
  get(listed)
    .filter(({ part, name }) => part === "widget" && widgetIn(name) === id)
    .map(({ context }) => context);
/** Whether a draft is only the passage's own words, as Suggest starts it, with nothing
 *  of the user's in it. */
export const isQuoteAlone = (
  draft: Pick<ActiveDraft, "text" | "payload" | "held"> | null,
) =>
  isAnchoredCommentBoxDraft(draft?.payload) &&
  draft.payload.suggest &&
  draft.text === draft.payload.anchor?.quote &&
  !draft.payload.drawing &&
  !draft.held;
// Whether a draft holds the user's work: words, a comment's drawing, which an anchored
// comment box can hold with no words, or a reply that waits for the comment to be saved
// (`holdReply`), whatever becomes of the comment's own words. Leaving asks over it and the
// drafts list shows it. Words given back test more widely (`giveBackWords`).
const holdsWork = (record: ActiveDraft | null) =>
  !isQuoteAlone(record) &&
  Boolean(record?.text.trim() || draftDrawing(record?.payload) || record?.held);
export const draftHoldsWork = (ctx: string) => holdsWork(unsettledDraftRecord(ctx));
/** Whether an unsettled draft (or any joined part of one) holds the attempt whose derived
 *  event id is `id`, such as a comment that came back unsent on reload (`address.ts`). */
export const hasDraftForEvent = (id: string): boolean => {
  for (const { record } of readAtom(copies).values()) {
    if (record.settled) continue;
    if (deriveEventId(record.attempt) === id) return true;
    if (record.parts?.some(({ attempt }) => deriveEventId(attempt) === id)) return true;
  }
  return false;
};
// Where on the page a listed draft is about, as an anchor: a comment's. A page comment,
// reply, or rewrite has none of its own.
export const draftAnchor = (draft: ListedDraft): Anchor | null =>
  draft.part === "comment" ? (draft.payload?.anchor ?? null) : null;
// What Send makes of a listed draft, the word every view of it ends on.
export const draftSends = (draft: ListedDraft) =>
  draft.part === "comment"
    ? draft.payload?.suggest
      ? "Suggestion"
      : "Comment"
    : draft.part === "page"
      ? "Comment"
      : draft.part === "reply"
        ? "Reply"
        : draft.part === "rewrite"
          ? "Edit"
          : "Draft";

// ---------- writing place ----------
// Resume writing goes to the newest writing place that holds unsent words or a drawing,
// and to the newest of all only when none does (`resumeWritingPlace`). It is mechanical
// page state: only a content edit, a send or words given back changes its destination;
// focus, draft mirroring and automatic recovery do not. Where there is none, a draft left
// in another browser becomes it as the page names it (panel/saved-drafts.ts). Each entry
// pairs its context and caret with the active draft attempt so a stored selection applies
// only to that generation, and settling a draft clears its matching entry. No editor node
// is stored as identity. The stack holds the current place first followed by up to eight
// earlier places, one per context. The entry lives in `pageEntry` (state/storage.js), so
// every tab in this browser reads and updates one live stack across `storage` events,
// though the words are every device's.
const WritingPlaceSchema = Schema.Struct({
  context: Schema.String,
  selection: Schema.NullOr(CaretSchema),
  attempt: Schema.NullOr(Schema.String),
  generation: Schema.String,
});
type WritingPlace = typeof WritingPlaceSchema.Type;
const writingPlaces = stateOf(
  pageEntry({
    key: "lf-writing-place",
    schema: Schema.Array(WritingPlaceSchema),
    defaultValue: () => [],
  }),
);
// Reactive presence alone — every keystroke and caret move updates the stored
// selection, while `RESUME_WRITING` only cares whether a writing place stands.
export const hasWritingPlaceAtom = Atom.make(
  (get) => get(writingPlaces.atom).length > 0,
);
export const currentWritingPlace = () => writingPlaces.peek()[0] ?? null;
const findWritingPlace = (found: (ctx: string) => boolean) =>
  writingPlaces.peek().find(({ context }) => found(context)) ?? null;
/** Where Resume writing goes. Words being sent count as none (`activeDraftRecord`). */
export const resumeWritingPlace = () =>
  findWritingPlace((ctx) => holdsWork(activeDraftRecord(ctx))) ?? currentWritingPlace();
/** Return the saved caret for `ctx` only while it matches the active draft attempt. */
export const savedWritingSelection = (ctx: string): Caret | null => {
  const attempt = activeDraftRecord(ctx)?.attempt;
  if (!attempt) return null;
  const place = findWritingPlace((held) => held === ctx);
  return place?.attempt === attempt ? place.selection : null;
};
const editWritingPlace = (
  ctx: string,
  update: (place: WritingPlace) => WritingPlace | null,
) => {
  const places = writingPlaces.peek();
  const index = places.findIndex(({ context }) => context === ctx);
  const entry = index === -1 ? undefined : places[index];
  const next = entry && update(entry);
  if (next) writingPlaces.set(places.with(index, next));
};
/** Update the stored caret for an existing writing place without reordering the stack. */
export const updateWritingSelection = (ctx: string, selection: Caret | null) => {
  const attempt = activeDraftRecord(ctx)?.attempt ?? null;
  editWritingPlace(ctx, (place) =>
    (attempt === null && place.selection === null) ||
    (place.attempt === attempt && alike(place.selection, selection))
      ? null
      : { ...place, selection, attempt },
  );
};
// Keep a writing place bound when this document saves a new draft generation directly
// over the one recorded, including when an `input` listener records before an async
// editor event calls `saveDraft`.
const advanceWritingAttempt = (ctx: string, previous: string | null, attempt: string) =>
  editWritingPlace(ctx, (place) =>
    place.attempt === previous ? { ...place, attempt } : null,
  );
export const latestSavedPageDraft = (): string | null =>
  findWritingPlace((ctx) => isSavedPageDraft(ctx) && holdsWork(activeDraftRecord(ctx)))
    ?.context ??
  readAtom(draftsAtom).findLast(({ part }) => part === "page")?.context ??
  null;

// What a box that stops showing the user's words says, once: that they are kept, with
// Resume writing, the press that brings them back, at the panel field's end, where the
// user looks for a moment's next press and its key (transport/notifications.js, `press`). A
// refusal's error offers the same press (`keepRefusedWords`). The notice stands only
// while the draft at `ctx` does: once its words are sent it would be false, though a
// writing place, such as the new thread's reply box, still stands.
export const RESUME_WRITING: NoticePress = {
  action: "resume-writing",
  command: "writing.resume",
  stands: (get) => get(hasWritingPlaceAtom),
};
export function noticeDraftKept(ctx: string, notifications: NotificationsService) {
  notifications.notice("Draft kept", {
    stands: (get) => activeDraft(get, ctx) !== null,
    press: currentWritingPlace() && RESUME_WRITING,
  });
}

export const keepWritingPlace = (place: Omit<WritingPlace, "attempt">) => {
  const next: WritingPlace = {
    context: place.context,
    selection: place.selection,
    attempt: activeDraftRecord(place.context)?.attempt ?? null,
    generation: place.generation,
  };
  writingPlaces.set(
    [
      next,
      ...writingPlaces.peek().filter(({ context }) => context !== next.context),
    ].slice(0, 9),
  );
};
// Remove `ctx` from the writing-place stack (when `attempt` is given, only an entry
// bound to that attempt), falling back to the latest earlier place whose draft still
// holds the user's work (`draftHoldsWork`).
export function dropWritingPlace(ctx: string, attempt?: string) {
  const places = writingPlaces.peek();
  const matches = (place: WritingPlace) =>
    place.context === ctx && (attempt === undefined || place.attempt === attempt);
  const kept = places.filter((place) => !matches(place));
  if (kept.length === places.length) return;
  if (places[0] && matches(places[0])) {
    const fallback = kept.findIndex(({ context }) => draftHoldsWork(context));
    writingPlaces.set(fallback === -1 ? [] : kept.slice(fallback));
    return;
  }
  writingPlaces.set(kept);
}
// The end of a draft's words: its length, which the editor clamps to the end of its
// words, since any attached images follow them.
export const atEnd = (ctx: string): Caret => {
  const end = (activeDraftRecord(ctx)?.text ?? "").length;
  return [end, end];
};
/** Where the caret goes back to in a draft's words: where the user left it, else their
 *  end. */
export const writingCaret = (ctx: string): Caret =>
  savedWritingSelection(ctx) ?? atEnd(ctx);
