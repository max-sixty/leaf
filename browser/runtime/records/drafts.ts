/* The user's unsent words: one copy of each draft, which the page's server keeps for
   every tab and device, plus context naming, server sync, conflict adoption, the
   entries this browser keeps where the server doesn't answer, writing-place state, held-keystroke ingestion, the
   reading of each draft its views follow (`draftAtom`), and the reactive `draftsAtom`
   list.

   Every unsent composition persists:

   - the box that writes a page comment;
   - each thread reply;
   - the anchored comment box, including its anchor, mode and drawing;
   - a thread's first message and replies;
   - the words a widget's verb will record, such as an `lf-draft` edit or an answer
     typed under `lf-options` (`widgetDraft`).

   Companion single-owner modules:

   - `draft-editors.ts`: live editor subscriptions (`watchDraft`, `registerDraftEditor`),
     `DraftHost` registry, input/caret listeners, and revision editing continuity;
   - `draft-delivery.ts`: sending drafts and messages (`sendDraft`, `sendMessage`),
     provisional masking (`standGesture`), refusal and undo word return, discard-to-undo,
     and the package `draft()` factory;
   - `draft-resume.ts`: Resume writing (`g i`, `resumeDraft`, `showDraft`) and
     orphaned-draft relocation (`moveToPage`).

   The page's server keeps each draft (`server/serving/drafts.ts`), because the words
   must survive reload, revision navigation, closing the tab where they were typed, and
   the user moving to another tab or device. This document holds its copy of each
   (`draftCache`), which every box here reads and writes at once, and the copy goes on
   to the server behind the keystroke (`writeDraft`). Words a write didn't land, as
   while the server is out of reach, go again whenever the page's news arrives and at
   each tick of its clock (`catchUp`, host/state-feed.js), and leaving the page before
   they land asks first (`beforeunload`), as it does over a comment's drawing, and over a
   gesture the log has yet to answer for.

   Once a write fails, the user writes on in the box of a message still unanswered, or
   the page goes or is hidden, this browser keeps the words the server may not hold, with
   those of a send still unanswered: an entry for each generation, so two tabs never
   write over each other's (`keepUnsent`). An entry is only what the page's next opening
   takes into `draftCache`, unsent (`takeLeft`), from where it goes to the server as any
   draft does. The server's answer takes the entry away, and says whether the log already
   holds the words. Where it doesn't and the user had sent them, a notice says they
   weren't sent (`tellUnsent`).

   The server's store names itself, and within one store nothing this document heard
   goes back (server/serving/drafts.ts). A store that replaced the one this document
   heard from, as a new leaf.page release starts one, gets this document's words: alone
   where it holds nothing for their draft, and beside the words it holds there otherwise
   (`hearReading`).
   On leaf.page the first write starts the visitor's private page. An exported page
   has no server, so its drafts last as long as its tab. No failed write disables the
   live Send or Save action.

   Another tab or device hears a draft change through the news that tells it of the
   log: the news's `drafts` version moves, and the tab reads `/api/drafts`
   (`hearDrafts`). The news names each change once, so a read that lands behind news
   heard while it was out reads again, and one that didn't land goes again at the
   clock's next tick (`catchUp`). A served document arrives with the drafts it was
   served with (`lf-drafts`), so a box opens on its words before any news.

   A draft generation has an attempt, its text and any payload. A reply the draft
   holds carries its own attempt (`heldAttempt`), which a settlement carries with
   the draft's attempt. An edit mints the draft's attempt, which every tab that
   sends that generation reuses, except that an action takes one of the browser it is
   sent from (`actionAttempt`).
   A refusal does not mint a new attempt. Pressing Send again re-evaluates the same
   attempt against current server state. A new edit, including replacing text with the
   same characters, creates a new attempt. A successful send settles only the exact
   active generation it sent, so text typed while the request is in flight survives its
   response.

   An active record and a settled one are different records. An empty active `text`
   means the user intentionally cleared the box. A settled record means Send or Cancel
   settled that generation.

   Each write names the generations it replaces: the one this document last knew the
   server held, or none (`expect`), and its own writes still unanswered, since the server
   may have taken one whose answer was lost. Those whose words are done with
   (`unanswered`) the server then refuses if they reach it later, as after its computer
   slept. The server takes the write only over one it names or over none, and answers with
   what it holds (server/serving/drafts.ts), so words another tab or device wrote in the
   meantime come back in its place. Nothing says the user no longer wants this
   document's words since then (SOUL.md, "Leaf drops words the user typed only when it
   knows they no longer want them"), so the draft becomes both, in one generation
   written over the other's (`adopt`). Words written apart are rare, and the maintainer
   asked for the simplest rule that loses none: a three-way text merge would need every
   copy to keep the text it started from, and still leave conflicting edits for the user
   to sort.

   What stands beside the words can change without a word changing: a comment's drawing,
   or a field a widget keeps there. A pending edit remembers the payload it started from,
   so each copy's changes stand, and typing beside a drawing neither restores an erased
   one nor drops a new one. Where both copies change a field, this document's stands. A
   drawing belongs to one capture of the passage. When both copies change it, keep a
   drawing over none and this document's over another's.

   The log knows nothing of the joined generation. Where another tab sends or
   cancels its words while the answer carrying them is on its way here, they come
   back in the joined draft beside this document's, for the user to delete.
   Recognizing them would need each joined generation to record which generations
   it drew from. Words written over a generation another tab sent start the draft
   again, since they are newer than anything sent. The
   log answers which generations were sent, so the server settles one at its first
   reading after the event, which every tab hears in its news, and turns a write
   of it that arrives later into its settlement (server/serving/drafts.ts).

   Settlement is generation-specific. `activeDraftRecord` filters settled records and
   the generation this document is sending. The server never hands this document a
   generation the log admitted (server/serving/drafts.ts), so nothing here asks the log
   whether words were sent.

   The anchored comment box keys drafts by anchor, not by one global slot. Its
   record carries the anchor, mode, drawing and last-touch time. Different passages may
   therefore hold independent unfinished comments.

   An `lf-draft` editor is a live gesture. Its words are the editor's and this store's,
   never the widget's reading: remote edits and refusal correction draw the saved body
   under the open editor and leave its field alone.

   Every view of a draft follows its reading (`draftAtom`), which this module writes
   whenever its copy of the draft or the generations it is sending change, including
   for each keystroke in the box the user is typing in. So a box compares each reading
   with the words it already holds. A change that writes more than once, such as a
   send's acceptance, which lifts its mask and settles its generation, or a reading of
   the server's drafts, makes its writes in one `Atom.batch`, and a view hears each
   draft only as the whole change leaves it. */

import {
  Atom,
  AtomRegistry,
  Context,
  Effect,
  Equal,
  FiberHandle,
  FiberMap,
  FiberSet,
  HttpClient,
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
import { executeHttp } from "../transport/http.js";
import { getService } from "../base/document-context.js";
import { Errors } from "../transport/errors.js";
import { Notifications } from "../transport/notifications.js";
import { afterPresentation } from "../readings/presentation.js";
import { newAttempt, ownAttempt, pageEntry, unsentStore } from "../state/storage.js";
import { randomId } from "../base/ids.js";
import { sameFields } from "../base/snapshot.js";
import { anchorKey } from "../base/anchor-coordinate.js";
import { DRAFT_FORMAT } from "../state/kernel-facts.js";
import { selectPart, sendingAtom } from "../state/semantic-state.js";
import {
  createStateAtom,
  readAtom,
  stateOf,
  type AtomRead,
} from "../base/state-atom.js";
import type {
  EventMap,
  ServedDraft,
  ServedDraftWriteResponse,
  ServedDraftsResponse,
  ServedNewsEvent,
} from "../../types/contract.js";
import type { Caret } from "../base/held-place.js";
import type { Anchor, DraftDrawing } from "../../types/domain.js";
import type { NoticePress } from "../transport/notifications.js";

export type DraftPayload = object;
export type ActiveDraft = {
  attempt: string;
  text: string;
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
type DraftsNews = ServedNewsEvent["drafts"];
type DraftCopy = {
  record: DraftRecord;
  pending: { attempt: string | null; payload?: DraftPayload | undefined } | null;
  store: string | null;
  version: number;
  ours: ReadonlySet<string>;
  ahead?: string;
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
  sent: Schema.Boolean,
  ours: Schema.Array(Schema.String),
  at: Schema.Number,
});
type UnsentEntry = typeof UnsentEntrySchema.Type;

// ---------- draft persistence ----------
// One draft has one copy: every box showing it, in
// every tab, is a view of the server's record, and a keystroke reaches the rest through
// it. A copy per tab was the alternative and it fails in the direction that loses
// words — two tabs each holding a different half of one thought, and whichever is
// closed takes its half.
//
// A new attempt is minted even when its words equal an earlier message, and the
// attempt is what lets the log recognize the same gesture after the tab that sent it
// has died, and the server settles every generation whose attempt the log holds.

// The page's own draft: the floating panel's field, the one place a page thread
// starts.
export const PAGE_DRAFT = "general";

// What a draft holds changes only where this document's copy of it or the generations it
// is sending (`sending`) change, so each of those publishes every change it records: the
// draft's reading and the drafts list (`publish`).
class PublishingMap<V> extends Map<string, V> {
  set(ctx: string, value: V) {
    super.set(ctx, value);
    publish(ctx);
    return this;
  }
  delete(ctx: string) {
    const had = super.delete(ctx);
    publish(ctx);
    return had;
  }
}
// This document's copy of each draft: the generation it shows (`record`), the
// generation it will replace (`pending`, null once the server holds this copy),
// the server's store and its version when this document last heard of the draft
// (`store`, `version`), a version saying nothing of another store's, the attempts of this
// document's writes the server hasn't answered, whose arrival in a reading is this
// document's own words (`ours`); and the words the change that made `record` put ahead
// of what the draft held, which its reading names (`ahead`).
const draftCache: PublishingMap<DraftCopy> = new PublishingMap();
// Whether a copy goes over the generation the server holds rather than joining it: the
// one it replaces, its own, or one of this document's writes still unanswered.
const replaces = (copy: DraftCopy, attempt: string) =>
  attempt === copy.pending?.attempt ||
  attempt === copy.record.attempt ||
  copy.ours.has(attempt);
// The generations the user pressed Send on here, and those they pressed it on in a page
// before this one that came back unsent, until the user is told (`tellUnsent`).
const pressed = new Set<string>();
const cameBack = new Set<string>();
/** Whether the gesture sent under `attempt` was made from a draft. */
export const fromDraft = (attempt: string) => pressed.has(attempt);
const rawDraftRecord = (ctx: string) => draftCache.get(ctx)?.record ?? null;
/** Whether two readings of a draft's value, such as its anchor or drawing, say the same,
 *  as the store would hold them: another tab's write arrives as new objects alike in
 *  content, their members in the order the same code gave them, which JSON keeps. */
export const alike = (a: unknown, b: unknown) =>
  a === b || JSON.stringify(a) === JSON.stringify(b);
const sameDraftRecord = (left: DraftRecord | null, right: DraftRecord | null) =>
  left === right ||
  (left !== null &&
    right !== null &&
    left.attempt === right.attempt &&
    left.settled === right.settled &&
    left.text === right.text &&
    left.held === right.held &&
    left.heldAttempt === right.heldAttempt &&
    alike(left.payload, right.payload));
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
// Each reading stays in the registry for the document's life (`Atom.keepAlive`): this
// module writes it whether or not a view follows it, and a view that opens later reads
// the draft as it stands. A write that leaves every field of a reading as it was, as
// the server's answer to a write does, notifies no view.
const readings = Atom.family((_ctx: string) =>
  Atom.make<DraftReading | null>(null).pipe(
    Atom.keepAlive,
    Atom.withEquality(Equal.equals),
  ),
);
/** The reading of the draft at `ctx` (`DraftReading`), which a view follows through
 *  `get` and this module alone writes. */
export const draftAtom: (ctx: string) => Atom.Atom<DraftReading | null> = readings;
/** The draft at `ctx` as `loadDraft` finds it, read through `get`: its reading, or null
 *  where it holds no active generation or this document is sending the one it holds. */
export const activeDraft = (get: AtomRead, ctx: string) => {
  const reading = get(draftAtom(ctx));
  return reading && !reading.sending ? reading : null;
};
function publish(ctx: string) {
  const copy = draftCache.get(ctx);
  const record = copy?.record;
  documentRuntime.registry.set(
    readings(ctx),
    copy && record && !record.settled
      ? {
          attempt: record.attempt,
          text: record.text,
          ...(record.payload && { payload: record.payload }),
          sending: sending.has(record.attempt),
          ...(copy.ahead !== undefined && { ahead: copy.ahead }),
        }
      : null,
  );
  listDraft(ctx);
}

// The server's record as this document keeps it, less the version it carries apart.
const recordOf = (
  record: ServedDraft | DraftWriteResponse["record"],
): DraftRecord | null => {
  if (record === null) return null;
  const { version: _, ...rest } = record;
  return rest as DraftRecord;
};
// Two copies of a draft's words as one: the longer, where one holds the other once
// both are trimmed, or this document's where only the space around them differs, as after
// a space just typed; else the paragraphs of the server's that this document's lacks, a
// blank line, then this document's.
const bothWords = (theirs: string = "", mine: string = "") => {
  if (mine.trim().includes(theirs.trim())) return mine;
  if (theirs.trim().includes(mine.trim())) return theirs;
  const own = mine.split("\n\n");
  const lacks = (part: string) => !own.some((each) => each.startsWith(part.trim()));
  return [...theirs.split("\n\n").filter(lacks), mine].join("\n\n");
};
export const draftDrawing = (payload?: DraftPayload) =>
  isAnchoredCommentBoxDraft(payload) ? payload.drawing : null;
const replacing = (record?: DraftRecord | null) => ({
  attempt: record && !record.settled ? record.attempt : null,
  payload: record?.payload,
});

// What a draft keeps beside its words is its widget's or box's to name, so the joined
// draft is the other copy's with each field this document changed since `before`: a
// letter's mark that the user typed its words, a launch's repository, or the words of a
// file that each device keeps in a field of its own. A comment keeps the local
// passage and mode. Undo and a refused send bring back independent work, so neither
// copy started from the other. Competing saves can also erase the shared drawing when
// the other copy left it alone.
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

// Keep unsaved work unless this document is sending it, in which case the log
// may already hold it. The other words never held it, so a refusal gives it back beside
// them (`Sending`'s `apart`). Only words, ink and a widget's field warrant a new
// generation. A comment's metadata, such as the time each tab touched the draft, must
// never start another write.
function adopt(
  ctx: string,
  record: DraftRecord | null,
  store: string,
  version: number,
  putAway?: DraftRecord,
) {
  const copy = draftCache.get(ctx);
  const sent =
    copy?.pending && copy.record !== putAway && sending.get(copy.record.attempt);
  if (sent && record && !record.settled)
    sending.set(sent.words.attempt, { ...sent, apart: true });
  if (
    copy &&
    (copy.pending || copy.store !== store) &&
    copy.record !== putAway &&
    !copy.record.settled &&
    !sending.has(copy.record.attempt) &&
    record &&
    !record.settled
  ) {
    const mine = copy.record;
    const retiredOpening = record.attempt === putAway?.attempt;
    const text = retiredOpening ? mine.text : bothWords(record.text, mine.text);
    const held = bothWords(record.held, mine.held);
    const payload = retiredOpening
      ? mine.payload
      : joinedDraftPayload(mine.payload, record.payload, copy.pending?.payload);
    if (
      text !== record.text ||
      held !== (record.held ?? "") ||
      !alike(draftDrawing(payload), draftDrawing(record.payload)) ||
      (!isAnchoredCommentBoxDraft(payload) && !alike(payload, record.payload))
    ) {
      const joined = createDraftRecord(ctx, text, payload, held || null);
      if ([mine, record].some(({ attempt }) => cameBack.has(attempt)))
        cameBack.add(joined.attempt);
      draftCache.set(ctx, {
        record: joined,
        pending: replacing(record),
        store,
        version,
        ours: copy.ours,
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
  const shown = copy?.record ?? null;
  const next =
    record ??
    (shown && !shown.settled ? { attempt: shown.attempt, settled: true } : shown);
  if (next === null) return;
  draftCache.set(ctx, {
    record: next as DraftRecord,
    pending: null,
    store,
    version,
    ours: new Set(),
    // Where the server holds the generation this document already shows, the reading
    // keeps the words that generation put ahead of the user's.
    ...(copy?.ahead !== undefined &&
      sameDraftRecord(shown, next) && { ahead: copy.ahead }),
  });
  // A generation this document is sending that the store has settled, as another tab's
  // send of it or a Cancel there settles it, is no longer this document's to give back
  // on a refusal (draft-delivery.js, `giveBackRefused`).
  if (next.settled) {
    takeSending(next.attempt);
    dropWritingPlace(ctx, next.attempt);
  }
}

class DraftTransferError extends Schema.TaggedError<
  DraftTransferError,
  { readonly brand: unique symbol }
>()("DraftTransferError", { message: Schema.String }) {}

export type DraftsService = Readonly<{
  readDrafts: () => void;
  hearDrafts: (news: DraftsNews) => void;
  catchUp: () => void;
  writeDraft: (ctx: string) => void;
  keepUnsent: (ctx: string) => void;
}>;

// The store this document last heard and its version then, from a reading or from a
// write that was the only change since one. A document served without its drafts has
// heard none until its news first arrives.
let heard: { store: string | null; version: number } = { store: null, version: 0 };
// Take a reading of the server's drafts. A draft this document heard of from the same
// store at the reading's version or later keeps what it has, as the reading may have
// been taken before a write this document's answer already told it of. Pending words
// go to the store before merging with another tab's draft. Only the write answer
// says whether the pending generation was put away in the meantime.
//
// A copy heard from another store, as a reload's from before a new leaf.page release
// started a store of its own, has a version that orders nothing here. Its words, or
// its settlement, go to this store, with permission to replace a generation this
// document knows (`replaces`). On a conflict the answer carries the newer draft.
//
// The views of each draft the reading changes hear it once it has written them all, so
// a view that reads another draft as it hears its own finds the change whole, and a
// presenter following the drafts list as well, as the threads do with a comment box
// open on the draft, paints the change once.
function hearReading(
  { store, version, drafts }: DraftsReading,
  flushWrites: () => void,
) {
  Atom.batch(() => {
    if (store !== heard.store || version > heard.version) heard = { store, version };
    for (const ctx of new Set([...draftCache.keys(), ...Object.keys(drafts)])) {
      const incoming = drafts[ctx] ?? null;
      const copy = draftCache.get(ctx);
      if (copy && copy.store !== store) {
        const same = incoming
          ? sameDraftRecord(recordOf(incoming), copy.record)
          : copy.record.settled;
        const known = incoming && replaces(copy, incoming.attempt);
        draftCache.set(ctx, {
          ...copy,
          pending: same ? null : replacing(known ? incoming : null),
          store,
          version: incoming?.version ?? version,
        });
        continue;
      }
      if (
        copy &&
        (incoming ? incoming.version <= copy.version : version < copy.version)
      )
        continue;
      if (copy?.pending) {
        if (
          incoming &&
          incoming.attempt !== copy.pending.attempt &&
          copy.ours.has(incoming.attempt)
        )
          draftCache.set(ctx, { ...copy, pending: replacing(incoming) });
        continue;
      }
      adopt(ctx, recordOf(incoming), store, incoming?.version ?? version);
    }
    flushWrites();
  });
}

export class Drafts extends Context.Service<Drafts, DraftsService>()("leaf/Drafts") {
  static readonly layer = Layer.effect(
    Drafts,
    Effect.gen(function* () {
      const config = yield* DocumentConfig;
      const serverClient = yield* ServerClient;
      const registry = yield* AtomRegistry.AtomRegistry;
      const browserStore = KeyValueStore.toSchemaStore(
        yield* KeyValueStore.KeyValueStore,
        UnsentEntrySchema,
      );
      const runRead = yield* FiberHandle.makeRuntime<
        HttpClient.HttpClient,
        never,
        void
      >().pipe(Effect.map(unhandledRunner));
      const writeMap = yield* FiberMap.make<string>();
      const runWrite = yield* FiberMap.runtime(writeMap)<HttpClient.HttpClient>().pipe(
        Effect.map(unhandledKeyedRunner),
      );
      const runBeside = yield* FiberSet.makeRuntime<HttpClient.HttpClient>().pipe(
        Effect.map(unhandledRunner),
      );

      // What the news last said of the drafts (`hearDraftsInLayer`).
      let news: DraftsNews | null = null;
      const behind = ({ store, version }: DraftsNews) =>
        store !== heard.store || version > heard.version;
      // A read that lands behind the news, which named a later version of the same store
      // while it was out, reads again. A read that fails stops, and the clock's tick
      // tries again (`catchUp`).
      const readDraftsOnce: Effect.Effect<void, never, HttpClient.HttpClient> =
        Effect.gen(function* () {
          const payload = yield* executeHttp(
            config.pageUrl("api/drafts"),
            { headers: serverClient.documentHeaders() },
            (response) =>
              Effect.gen(function* () {
                if (!serverClient.admitResponse(response)) {
                  return yield* new DraftTransferError({
                    message: "drafts belong to another delivery",
                  });
                }
                if (!response.ok) {
                  return yield* new DraftTransferError({
                    message: `drafts returned HTTP ${response.status}`,
                  });
                }
                return (yield* Effect.tryPromise(() =>
                  response.json(),
                )) as DraftsReading;
              }),
          ).pipe(serverClient.whileAnswering);
          yield* Effect.sync(() => hearReading(payload, flushWaiting));
          tellAllUnsent();
        }).pipe(
          Effect.repeat({
            while: () => news?.store === heard.store && behind(news),
          }),
          Effect.ignore,
        );

      const readDraftsInLayer = () => runRead(readDraftsOnce, { onlyIfMissing: true });
      const readDraftsFresh = () => runRead(readDraftsOnce);

      // This document's unanswered writes of `ctx` whose words are done with: not one it
      // is sending, nor one a page before it kept and it has yet to take in.
      const writtenOver = (ctx: string, { ours, record }: DraftCopy) => {
        const standing = new Set([
          record.attempt,
          ...sending.keys(),
          ...(left.get(ctx) ?? []).map((entry) => entry.record.attempt),
        ]);
        return [...ours].filter((attempt) => !standing.has(attempt));
      };

      /** @param expect the generations the write may replace, null for none
       *  @param unanswered those it replaces and the server refuses from then on */
      const postDraft = (
        context: string,
        expect: (string | null)[],
        unanswered: string[],
        record: DraftRecord,
        keepalive: boolean = false,
      ): Effect.Effect<DraftWriteResponse, unknown, HttpClient.HttpClient> =>
        executeHttp(
          config.pageUrl("api/draft"),
          {
            method: "POST",
            headers: serverClient.documentHeaders({
              "Content-Type": "application/json",
            }),
            body: JSON.stringify({
              context,
              expect: expect.filter((attempt) => attempt !== null),
              unanswered: unanswered.length > 0 ? unanswered : undefined,
              record,
            }),
            keepalive,
          },
          (response) =>
            Effect.gen(function* () {
              const readable = serverClient.admitResponse(response);
              if (!response.ok) {
                return yield* new DraftTransferError({
                  message: `draft write returned HTTP ${response.status}`,
                });
              }
              const answer = (yield* Effect.tryPromise(() =>
                response.json(),
              )) as DraftWriteResponse;
              // Another delivery's answer still says that this document's words landed,
              // these or an earlier write's. Unread, it would leave every later write
              // naming a generation the server no longer holds, and refused.
              const landed =
                answer.written ||
                draftCache.get(context)?.ours.has(answer.record?.attempt ?? "");
              if (!readable && !landed) {
                return yield* new DraftTransferError({
                  message: "draft answer belongs to another delivery",
                });
              }
              return answer;
            }),
        ).pipe(serverClient.whileAnswering);

      // The entries this document has in the browser's store, by attempt, and those it
      // found there on opening and has yet to take in, by draft.
      const kept = new Map<string, Pick<UnsentEntry, "ctx" | "at">>();
      const left = new Map<string, UnsentEntry[]>();
      // The messages sent from `ctx` and unanswered that its draft has moved on from.
      const wroteOnFrom = (ctx: string) =>
        [...sending.values()]
          .filter((sent) => sent.ctx === ctx && sent.apart)
          .map(({ words }) => words)
          .filter(({ attempt }) => attempt !== rawDraftRecord(ctx)?.attempt);

      // Keeps an entry for each generation of `ctx` the server may not hold, oldest
      // first: messages sent and unanswered, then the draft's own. Removes this
      // document's other entries for `ctx`. A page `going` also keeps saved words, in
      // case a new store replaces the one that took them, and so does one that hasn't
      // heard from that store, as leaf.page's published page, which a user comes back to
      // as another visitor once their browser has quit.
      const keepUnsent = (ctx: string, going = false) =>
        Effect.gen(function* () {
          const copy = draftCache.get(ctx);
          if (!copy) return;
          const { record, pending, store, version } = copy;
          const records: DraftRecord[] = wroteOnFrom(ctx);
          const apart = new Set(records.map(({ attempt }) => attempt));
          if (pending || ((going || store !== heard.store) && draftHoldsWork(ctx)))
            records.push(record);
          for (const [i, each] of records.entries()) {
            const entry: UnsentEntry = {
              ctx,
              record: each,
              pending:
                each === record && !apart.has(pending?.attempt ?? "")
                  ? pending
                  : replacing(null),
              sent: pressed.has(each.attempt) || cameBack.has(each.attempt),
              ours: [
                ...copy.ours,
                ...(pending?.attempt ? [pending.attempt] : []),
              ].filter((attempt) => !apart.has(attempt)),
              store,
              version,
              at: kept.get(each.attempt)?.at ?? Date.now() + i,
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
        const held = draftCache.get(ctx);
        if (!held) draftCache.set(ctx, next);
        else if (next.pending || next.store !== held.store)
          Atom.batch(() => {
            const { record, store, version } = held;
            const joins = activeDraftRecord(ctx) && !replaces(next, record.attempt);
            const pending = replacing(joins ? null : record);
            draftCache.set(ctx, { ...next, pending, store, version });
            if (joins) adopt(ctx, record, store ?? "", version);
          });
        return true;
      };

      // Brings what the browser keeps for `ctx` up to date, where it keeps anything, the
      // user has written on from a message, which their next save replaces on the server,
      // or a widget saves words as the page is hidden, since no answer may reach it.
      const keepUnsentInLayer = (ctx: string) => {
        if (
          document.visibilityState === "hidden" ||
          wroteOnFrom(ctx).length > 0 ||
          [...kept.values()].some((entry) => entry.ctx === ctx)
        )
          runBeside(keepUnsent(ctx));
      };

      // The copy of `ctx` still to write, once what the browser kept of it is taken in.
      const nextWaiting = (ctx: string) => {
        while (!draftCache.get(ctx)?.pending && takeLeft(ctx));
        keepUnsentInLayer(ctx);
        const copy = draftCache.get(ctx);
        return copy?.pending ? { ...copy, pending: copy.pending } : null;
      };

      // The writes of each draft go to the server one at a time: words typed while one is
      // out wait behind it, the latest in place of any that waited before them, so a
      // keystroke costs this document a map write and the server a request for each answer
      // it gives. An exported page has no server, so its drafts last as long as its tab.
      const writeDraftInLayer = (ctx: string) => {
        if (config.offlineInteractive || !nextWaiting(ctx)) return;
        runWrite(
          ctx,
          Effect.gen(function* () {
            for (;;) {
              const copy = nextWaiting(ctx);
              if (!copy) return;
              const sent = copy.record;
              draftCache.set(ctx, {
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
              if (answer.written && over && over !== sent.attempt && !sending.has(over))
                yield* Effect.ignore(browserStore.remove(over));
              // An answer that settles a generation this document is sending lifts
              // its mask too, and views hear both as one change.
              Atom.batch(() =>
                heardWrite(ctx, sent, answer, readDraftsFresh, flushWaiting),
              );
            }
          }),
          { onlyIfMissing: true },
        );
      };

      function flushWaiting() {
        for (const ctx of draftCache.keys()) writeDraftInLayer(ctx);
      }

      // What the news says of the drafts: their store and its version, which moves with
      // every write. Another store, or a later version of this one, is read again,
      // though a store at version 0 holds no drafts to read. News that reaches the page
      // also sends on the words waiting for the server.
      const hearDraftsInLayer = (heardNews: DraftsNews) => {
        news = heardNews;
        flushWaiting();
        if (!behind(heardNews)) return tellAllUnsent();
        if (heardNews.version === 0)
          return hearReading({ ...heardNews, drafts: {} }, flushWaiting);
        readDraftsInLayer();
      };
      // The clock's tick sends the words still waiting, and reads the drafts the news
      // named where no read brought them.
      const catchUp = () => {
        flushWaiting();
        if (news && news.version !== 0 && behind(news)) readDraftsInLayer();
      };

      // Leaving asks while the log has yet to answer for a gesture, which only this
      // document holds, and over words that no write will land. A write still out may
      // land them.
      const onBeforeUnload = (event: BeforeUnloadEvent) => {
        if (serverClient.takeLeafUnload()) return;
        if (registry.get(sendingAtom).length) return event.preventDefault();
        const stranded = [...draftCache].some(
          ([ctx, { pending }]) =>
            pending && !FiberMap.hasUnsafe(writeMap, ctx) && draftHoldsWork(ctx),
        );
        if (stranded) event.preventDefault();
      };

      const onPageHide = () => {
        if (config.offlineInteractive) return;
        for (const [ctx, copy] of draftCache) {
          const { record, pending, ours } = copy;
          if (pending) {
            draftCache.set(ctx, { ...copy, ours: new Set([...ours, record.attempt]) });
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
        for (const ctx of draftCache.keys()) runBeside(keepUnsent(ctx, true));
      };

      addEventListener("beforeunload", onBeforeUnload);
      addEventListener("pagehide", onPageHide);
      document.addEventListener("visibilitychange", onVisibilityChange);

      // The drafts start from the words the browser kept, then those the document was
      // served with (`lf-drafts`), heard as any reading is (`hearReading`). A document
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
        if (entry.sent) cameBack.add(entry.record.attempt);
      }
      for (const ctx of left.keys()) takeLeft(ctx);
      const served = document.getElementById("lf-drafts")?.textContent;
      if (served) hearReading(JSON.parse(served) as DraftsReading, flushWaiting);
      else flushWaiting();
      // Sending a comment moves Resume writing to the thread it opens, which no page
      // holds once the comment is unsent again.
      const records: DraftRecord[] = [...draftCache.values(), ...entries].map(
        ({ record }) => record,
      );
      for (const record of records) {
        const under = replyContext(record.attempt);
        if (!record.settled && !draftHoldsWork(under)) dropWritingPlace(under);
      }

      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          window.removeEventListener("beforeunload", onBeforeUnload);
          window.removeEventListener("pagehide", onPageHide);
          document.removeEventListener("visibilitychange", onVisibilityChange);
        }),
      );

      return {
        readDrafts: readDraftsInLayer,
        hearDrafts: hearDraftsInLayer,
        catchUp,
        writeDraft: writeDraftInLayer,
        keepUnsent: keepUnsentInLayer,
      };
    }),
  ).pipe(Layer.provide(unsentStore));
}
// Tells the user, once, of words they sent from a page before this one that are a draft
// again. The server's answer comes first, since the log may hold them, and a document
// the browser kept on disk may carry an old one.
function tellUnsent(ctx: string) {
  const record = activeDraftRecord(ctx);
  if (!record || draftCache.get(ctx)?.pending || !cameBack.delete(record.attempt))
    return;
  void afterPresentation(() =>
    getService(Notifications).notice("Not sent. Kept as a draft", {
      press: currentWritingPlace() && RESUME_WRITING,
      stands: (get) => activeDraft(get, ctx) !== null,
    }),
  );
}
const tellAllUnsent = () => draftCache.forEach((_, ctx) => tellUnsent(ctx));
// The words of each draft the server hasn't taken yet, null where the user is done with
// them, for a check that reads what another tab or device would find.
export const draftsWaiting = () =>
  [...draftCache.values()]
    .filter(({ pending }) => pending)
    .map(({ record }) => record.text ?? null);
// The server's answer to a write: the draft as it now holds it. A generation this
// document's words go over (`replaces`) leaves them standing; any other is another
// tab's or device's, which takes in the words this document has yet to send
// (`adopt`).
function heardWrite(
  ctx: string,
  sent: DraftRecord,
  { written, settled, store, version, record }: DraftWriteResponse,
  onReadNeeded: () => void,
  flushWrites: () => void,
) {
  const acknowledged = written || settled === true;
  const copy = draftCache.get(ctx);
  // A reading of this store taken since may already have said more than this answer
  // does; a copy heard from another store orders nothing against it.
  if (!copy || (copy.store === store && copy.version > version)) return;
  // A newer read may have skipped this context while its write was pending; start a
  // fresh read that supersedes any older read still in flight.
  if (store === heard.store && heard.version > version) onReadNeeded();
  const held = recordOf(record);
  const own =
    written || (settled && !held) || Boolean(held && replaces(copy, held.attempt));
  const takesNewReply =
    held?.heldAttempt && held.heldAttempt !== copy.record.heldAttempt;
  if (!own || (settled && held && (copy.record === sent || takesNewReply))) {
    adopt(ctx, held, store, record?.version ?? version, settled ? sent : undefined);
    return;
  }
  // A write that was the only change since the reading this document took leaves it
  // holding the next one, which its news need not have it read again.
  if (written && store === heard.store && version === heard.version + 1)
    heard = { store, version };
  // A late write of sent or discarded words settles this copy unless it was edited
  // while the answer was out, and the store's settling of a generation this document is
  // sending takes it from those it would give back (`sending`).
  const putAway = acknowledged && !held && !sent.settled && copy.record === sent;
  if (putAway) takeSending(sent.attempt);
  draftCache.set(ctx, {
    ...copy,
    record: putAway ? { attempt: sent.attempt, settled: true } : copy.record,
    pending:
      !copy.pending || (acknowledged && copy.record === sent) ? null : replacing(held),
    store,
    version: copy.store === store ? Math.max(copy.version, version) : version,
    ours: acknowledged ? new Set() : copy.ours,
  });
  if (putAway) dropWritingPlace(ctx, sent.attempt);
  tellUnsent(ctx);
  flushWrites();
}

type DraftPart = "page" | "comment" | "reply" | "rewrite" | "widget";

// A message draft is kept under what it is written about, and it stays there until it
// is sent or put away. The contexts below, named only here, say which subject each
// draft is about. Threads lists the drafts under Drafts (`draftsAtom`;
// panel/threads.ts, `draftsListing`), and a press on a row or Resume writing brings the
// user back to one (`createWritingResume`). Opening another box opens that box's own
// draft and moves no words into it. Rejected: an explicit Comment on
// another target, or `c` into a thread, moving the unsent words there. Words move when
// their box is gone (`moveToPage`), or when parked from or restored into the page's
// draft (`moveDraft`).
// - `page`: the page's own comment (`PAGE_DRAFT`, unlisted) or a saved page comment
//   (`pageDraftContext`, listed under Drafts);
// - `comment`: a comment on a passage or element, under its anchor's key
//   (`anchoredCommentBoxCtx`), its record holding the anchor (`AnchoredCommentBoxDraft`);
// - `reply`: a thread's reply box, under the thread's key (`threadKey`, a first
//   message's attempt until the log names the thread);
// - `rewrite`: a rewrite of a message, under that message's id (thread/message-edit.js).
// - `widget`: the words a widget's verb will record (`widgetDraft`), a value rather than
//   a message, listed only while the page shown lacks the widget and verb they are for.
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
export const widgetDraft = (widget: string, verb: string, unit?: string) =>
  `${PREFIX.widget}${verb}:${widget}${unit === undefined ? "" : ` ${unit}`}`;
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
// keeps it. `anchoredCommentBoxCtx` is the key the draft is kept under, one for each
// passage, and `anchoredCommentBoxPayload` is the record kept beside the words, touched
// now. DRAFT_FORMAT identifies the record's complete current shape, which
// `isAnchoredCommentBoxDraft` checks before its box is restored.
export const anchoredCommentBoxCtx = (anchor: CommentAnchor | null) =>
  commentContext(anchorKey(anchor));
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

// The generations this document has sent and not heard back on, by attempt, each with
// its words and the draft it was sent from (draft-delivery.js, `standGesture`). The
// words are shown wherever the gesture drew them, so the box they were written in reads
// empty while its draft is still on that generation. They stand here apart from
// whatever the draft holds after, as the user writes on in the box the send emptied or
// sends again from it, so a refusal finds them whatever the draft holds by then. What a
// box shows is about this document, while settlement is a claim over every tab, which
// lets a second tab still show and send the same generation. The store settling a
// generation, as another tab's send of it or a Cancel there does, takes it from here
// (`adopt`, `heardWrite`). `apart` says whether words written in the draft after the
// send are composed apart from these, as in a message's box, which the send empties,
// or on another device that never had them (`adopt`), rather than written over them, as
// a rewrite of a message is.
type Sending = { ctx: string; words: ActiveDraft; apart: boolean };
const sending = new Map<string, Sending>();
export const startSending = (sent: Sending) => {
  pressed.add(sent.words.attempt);
  sending.set(sent.words.attempt, sent);
  publish(sent.ctx);
  getService(Drafts).keepUnsent(sent.ctx);
};
// What this document is still sending under `attempt`, if anything.
export const sendingOf = (attempt: string): Readonly<Sending> | null =>
  sending.get(attempt) ?? null;
export const takeSending = (attempt: string) => {
  const sent = sending.get(attempt);
  if (!sent) return null;
  sending.delete(attempt);
  publish(sent.ctx);
  return sent;
};

const unsettledDraftRecord = (ctx: string) => {
  const record = rawDraftRecord(ctx);
  return record && !record.settled ? record : null;
};
export const activeDraftRecord = (ctx: string) => {
  const record = unsettledDraftRecord(ctx);
  return record && sending.has(record.attempt) ? null : record;
};
// Sending hides a generation's words while its result stands on screen, but does
// not end its editor's lifetime: refusal still owes those words that same editor.
export const draftHasContent = (ctx: string) =>
  Boolean(unsettledDraftRecord(ctx)?.text);
// A generation written again under its own attempt, as `holdReply` writes one, keeps
// the words it put ahead of the user's (`ahead`).
const keepDraft = (
  ctx: string,
  record: DraftRecord,
  ahead = draftCache.get(ctx)?.record.attempt === record.attempt
    ? draftCache.get(ctx)?.ahead
    : undefined,
) => {
  const copy = draftCache.get(ctx);
  draftCache.set(ctx, {
    record,
    pending: copy?.pending ?? replacing(copy?.record),
    store: copy?.store ?? heard.store,
    version: copy?.version ?? 0,
    ours: copy?.ours ?? new Set(),
    ...(ahead !== undefined && { ahead }),
  });
  getService(Drafts).writeDraft(ctx);
};
// Every settlement is an ownership claim, whether it follows Send, Cancel or a widget
// action. It settles only the generation it names, and the server takes it only over
// the generation this document last knew it held, so a view that missed a newer edit
// elsewhere hears that edit back rather than settling it.
export const settleDraft = (ctx: string, attempt: string) => {
  const current = rawDraftRecord(ctx);
  if (!current || current.settled || current.attempt !== attempt) return null;
  const record: SettledDraft = {
    attempt,
    settled: true,
    ...(current.heldAttempt ? { heldAttempt: current.heldAttempt } : {}),
  };
  keepDraft(ctx, record);
  dropWritingPlace(ctx, attempt);
  getService(Errors).passErrorsAt(ctx);
  return record;
};
const createDraftRecord = (
  ctx: string,
  text: string,
  payload?: DraftPayload,
  held?: string | null,
): ActiveDraft => {
  const previous = rawDraftRecord(ctx);
  const heldAttempt = held === previous?.held ? previous?.heldAttempt : undefined;
  return {
    attempt: newAttempt(),
    text,
    ...(payload === undefined ? {} : { payload }),
    ...(held ? { held, heldAttempt: heldAttempt ?? randomId() } : {}),
  };
};
// `ahead` names words the new generation puts ahead of what the draft held, as words
// given back do (draft-delivery.js, `giveBackWords`).
export const saveDraft = (
  ctx: string,
  text: string,
  payload?: DraftPayload,
  {
    held = carriedHeld(ctx),
    ahead,
  }: { held?: string | null | undefined; ahead?: string | undefined } = {},
) => {
  const previous = activeDraftRecord(ctx)?.attempt ?? null;
  const record = createDraftRecord(ctx, text, payload, held);
  keepDraft(ctx, record, ahead);
  advanceWritingAttempt(ctx, previous, record.attempt);
};
// The attempt an action sends `ctx`'s words under. The server tells whose change an action
// is by its attempt, so words written on another device first become this browser's.
export const actionAttempt = (ctx: string) => {
  const record = activeDraftRecord(ctx);
  if (record && !ownAttempt(record.attempt))
    saveDraft(ctx, record.text, record.payload);
  return activeDraftRecord(ctx)?.attempt;
};
// A reply a refusal handed back to the draft whose message opened its thread
// (`keepRefusedWords`) is part of that draft: every edit of it keeps the reply, and
// whatever moves the draft moves the reply with it (`moveDraft`). A generation in
// flight has already put its reply in the thread its send opened (`sendMessage`), so an
// edit made meanwhile starts without it.
const carriedHeld = (ctx: string) => {
  const previous = rawDraftRecord(ctx);
  return previous && !previous.settled && !sending.has(previous.attempt)
    ? previous.held
    : undefined;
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
  const current = rawDraftRecord(ctx);
  if (!current || current.settled) return false;
  return settleDraft(ctx, current.attempt);
};
// Words whose box is gone move into another draft (`moveToPage`), joining any held
// reply already there. `moveDraft` writes the destination and settles the source
// immediately: the destination's non-durable copy stays carried by normal writes,
// `adopt` (which merges another tab's concurrent generation via `bothWords`), and
// `keepUnsent`.
export function moveDraft(from: string, to: string, text: string): string | null {
  const source = activeDraftRecord(from);
  if (!source || from === to) return null;
  // A destination already holding a reply keeps it, with the source's after it.
  const held =
    [carriedHeld(to), carriedHeld(from)].filter(Boolean).join("\n\n") || null;
  saveDraft(to, text, undefined, { held });
  settleDraft(from, source.attempt);
  return activeDraftRecord(to)?.text ?? text;
}
export const loadDraft = (ctx: string) => activeDraftRecord(ctx);
export type ListedDraft =
  | {
      part: "comment";
      name: string;
      context: string;
      payload: Partial<AnchoredCommentBoxDraft> | undefined;
    }
  | {
      part: "page" | "reply" | "rewrite" | "widget";
      name: string;
      context: string;
    };

// ---------- the drafts list ----------
// Every message draft holding words or a drawing, and the words of a widget the page
// shown lacks, as this document shows them, in no order: a generation it is sending
// stands on screen as the message, not as a draft.
// The page's own draft isn't listed: the floating panel's field shows it and no view of
// drafts does, so listing it would repaint every view of drafts as the field's words
// start and end. It is the one list every view of drafts reads: Threads' Drafts band and the
// icon's dot (panel/icon-press.js, `marks`), and each draft's margin entry. It publishes when
// a draft starts or stops holding something or what it is about changes, so a
// keystroke in a draft already listed costs one comparison and repaints nothing; a
// view reads the draft's words where it draws them (`draftAtom`).
const listing = new Map<string, ListedDraft>();
const listed = createStateAtom<readonly ListedDraft[]>(Object.freeze([]));
const widgets = selectPart((root) => root.authoritative && root.document.authored);
/** The id of the widget the draft `ctx` is written in, while the document shown has it
 *  with the draft's verb, and before the server's first answer. */
export const draftWidget = (ctx: string, get: AtomRead = readAtom) => {
  const { part, name } = draftSubject(ctx) ?? {};
  if (part !== "widget" || !name) return null;
  const id = widgetIn(name);
  const authored = get(widgets.atom);
  return !authored || authored.get(id)?.specs.has(name.split(":", 1)[0]!) ? id : null;
};
export const draftsAtom = Atom.make((get) => {
  const drafts = get(listed.atom);
  if (!drafts.some(({ part }) => part === "widget")) return drafts;
  return drafts.filter(
    ({ part, context }) => part !== "widget" || !draftWidget(context, get),
  );
}).pipe(Atom.withEquality(sameFields));
/** The contexts of the drafts holding words the user wrote in widget `id`. */
export const draftsOfWidget = (get: AtomRead, id: string) =>
  get(listed.atom)
    .filter(({ part, name }) => part === "widget" && widgetIn(name) === id)
    .map(({ context }) => context);
// What a listing shows of a draft's payload: where it is, whether it suggests, what it
// is about and its drawing.
const LISTED = ["anchor", "suggest", "about", "drawing"];
const field = (payload: DraftPayload | undefined, key: string) =>
  (payload as Record<string, unknown> | undefined)?.[key];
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
// Whether a draft holds the user's work: words, or a comment's drawing, which an
// anchored comment box can hold with no words. Leaving asks over it and the drafts list
// shows it. Words given back test more widely (`giveBackWords`).
const holdsWork = (record: ActiveDraft | null) =>
  !isQuoteAlone(record) &&
  Boolean(record?.text.trim() || draftDrawing(record?.payload));
export const draftHoldsWork = (ctx: string) => holdsWork(unsettledDraftRecord(ctx));
const listsAlike = (was: DraftPayload | undefined, now: DraftPayload | undefined) =>
  LISTED.every((key) => alike(field(was, key), field(now, key)));
function listDraft(ctx: string) {
  const subject = draftSubject(ctx);
  if (!subject || (subject.part === "page" && subject.name === null)) return;
  const record = activeDraftRecord(ctx);
  const holds = holdsWork(record);
  const was = listing.get(ctx);
  if (!holds && !was) return;
  if (
    holds &&
    was &&
    (was.part !== "comment" || listsAlike(was.payload, record?.payload))
  )
    return;
  if (holds)
    listing.set(
      ctx,
      subject.part === "comment"
        ? {
            part: "comment",
            name: subject.name,
            context: ctx,
            payload: record?.payload as Partial<AnchoredCommentBoxDraft> | undefined,
          }
        : {
            part: subject.part,
            name: subject.name,
            context: ctx,
          },
    );
  else listing.delete(ctx);
  listed.set(Object.freeze([...listing.values()]));
}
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
// in another browser becomes it as the page names it (panel/left-drafts.ts). Each entry pairs its context
// and caret with the active draft attempt so a stored selection applies only to that
// generation, and settling a draft clears its matching entry. No editor node is stored
// as identity. The stack holds the current place first followed by up to eight earlier
// places, one per context. The entry lives in `pageEntry` (state/storage.js), so every
// tab in this browser reads and updates one live stack across `storage` events, though
// the words are every device's.
const CaretDirectionSchema = Schema.Literals(["forward", "backward", "none"]);
const CaretSchema = Schema.Tuple([
  Schema.Int,
  Schema.Int,
  Schema.optionalKey(CaretDirectionSchema),
]);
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
export function latestSavedPageDraft(): string | null {
  for (const place of writingPlaces.peek())
    if (
      isSavedPageDraft(place.context) &&
      activeDraftRecord(place.context)?.text.trim()
    )
      return place.context;
  const list = readAtom(draftsAtom);
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const entry = list[i];
    if (entry && entry.part === "page" && activeDraftRecord(entry.context)?.text.trim())
      return entry.context;
  }
  return null;
}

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
export function noticeDraftKept(ctx: string) {
  getService(Notifications).notice("Draft kept", {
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
