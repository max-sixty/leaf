/* The user's unsent words: one copy of each draft, which the page's server keeps for
   every tab and device, plus context naming, server sync, conflict adoption,
   unload/reload persistence, writing-place state, held-keystroke ingestion, the news
   of each draft its views hear (`tellDraft`), and the reactive `draftsReading` list.

   Every unsent composition persists:

   - the general comment box;
   - each thread reply;
   - the selection composer, including its anchor, mode and drawing;
   - a thread's first message and replies;
   - an `lf-draft` edit.

   Companion single-owner modules:

   - `draft-editors.ts`: live editor subscriptions (`watchDraft`, `mirrorDraft`),
     `DraftHost` registry, input/caret listeners, and revision editing continuity;
   - `draft-delivery.ts`: sending drafts and messages (`sendDraft`, `sendMessage`),
     provisional masking (`standGesture`), refusal and undo word return, discard-to-undo,
     and the package `draft()` factory;
   - `draft-resume.ts`: Resume writing (`g i`, `resumeDraft`, `showDraft`) and
     orphaned-draft relocation (`moveToPage`).

   The page's server keeps each draft (`src/leaf/serving/drafts.py`), because the words must
   survive reload, version navigation, closing the tab where they were typed, and the
   user moving to another tab or device. This document holds its copy of each
   (`draftCache`), which every box here reads and writes at once, and the copy goes on
   to the server behind the keystroke (`writeDraft`); a page going away sends what is
   still waiting, and a reload of its tab starts from its copy of it. Words typed while
   the server is out of reach stay in the tab until a look reaches it again, and
   leaving the page before then asks first (`beforeunload`), as it does over a
   comment's drawing. The server's store names itself, and within
   one store nothing this document heard goes back (`drafts.py`). A store that
   replaced the one this document heard from, as a new leaf.page release starts one,
   gets this document's words: alone where it holds nothing for their draft, and
   beside the words it holds there otherwise (`hearReading`).
   On leaf.page the first write starts the visitor's private page. An exported page
   has no server, so its drafts last as long as its tab. No failed write disables the
   live Send or Save action.

   Another tab or device hears a draft change through the look that tells it of the
   log: the look's `drafts` version moves, and the tab reads `/api/drafts`
   (`hearDrafts`). A served document arrives with the drafts it was served with
   (`lf-drafts`), so a box opens on its words before any look.

   A draft generation is `{attempt, text, payload?, held?}` while active and
   `{attempt, settled: true}` after settlement. Its attempt is minted when an edit
   creates the generation, not on Send, and is reused by every tab that sends it.
   A refusal does not mint a new attempt. Pressing Send again re-evaluates the same
   attempt against current server state. A new edit, including replacing text with the
   same characters, creates a new attempt. A successful send settles only the exact
   active generation it sent, so text typed while the request is in flight survives its
   response.

   An active record and a settled one are different records. An empty active `text`
   means the user intentionally cleared the box. A settled record means Send or Cancel
   settled that generation.

   Each write names the generation it replaces: the one this document last knew the
   server held (`stored`), or none, and a page going away also names its own writes
   still unanswered, which its reload counts as its own. The server takes it only over
   one it names or over none, and answers with what it holds (`drafts.py`), so words
   another tab or device wrote in the meantime come back in its place. Nothing says
   the user no longer wants this document's words since then (SOUL.md, "Leaf drops
   words the user typed only when it knows they no longer want them"), so the draft
   becomes both, in one generation written over the other's (`adopt`). Words written
   apart are rare, and the maintainer asked for the simplest rule that loses none: a
   three-way merge would need every copy to keep the text it started from, and still
   leave conflicting edits for the user to sort. The joined draft is a new generation,
   which the log knows nothing of: where another tab sends or cancels its words while
   the answer carrying them is on its way here, they come back in the joined draft
   beside this document's, for the user to delete. Recognizing them would need each
   joined generation to record which generations it drew from. Words written over a generation another tab
   sent start the draft again, since they are newer than anything sent. The
   log answers which generations were sent, so the server settles one at its first
   reading after the event, which every tab hears at its next look, and turns a write
   of it that arrives later into its settlement (`drafts.py`).

   Settlement is generation-specific. `activeDraftRecord` filters settled records and
   the generation this document is sending. The server never hands this document a
   generation the log admitted (`drafts.py`), so nothing here asks the log whether
   words were sent.

   The selection composer keys drafts by anchor, not by one global composer slot. Its
   record carries the anchor, mode, and last-touch time; startup reopens the most
   recently touched draft. Different passages may therefore hold independent
   unfinished comments.

   An `lf-draft` editor is a live gesture. Its words are the editor's and this store's,
   never the widget's reading: remote edits and refusal correction draw the saved body
   under the open editor and leave its field alone.

   The comment over the store below says where it came from. */

import { offlineInteractive, pageUrl } from "../state/context.js";
import {
  admitResponse,
  layerHeaders,
  takeLeafUnload,
} from "../transport/layer-client.js";
import { writingStore } from "../state/storage.js";
import { tabStore } from "../state/tab-store.js";
import { randomId } from "../base/ids.js";
import { anchorKey } from "../base/anchor-coordinate.js";
import { DRAFT_FORMAT } from "../state/kernel-facts.js";
import { readNavigationKind } from "./document-arrival.js";
import { notice } from "../transport/notifications.js";
import { createStateAtom } from "../base/state-atom.js";
import type {
  EventMap,
  ServedDraft,
  ServedDraftWriteAnswer,
  ServedDraftsAnswer,
  ServedNewsAnswer,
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
  settled?: never;
};
type SettledDraft = {
  attempt: string;
  settled: true;
  text?: never;
  payload?: never;
  held?: never;
};
type DraftRecord = ActiveDraft | SettledDraft;
type DraftsReading = ServedDraftsAnswer;
type DraftWriteAnswer = ServedDraftWriteAnswer;
type DraftsNews = ServedNewsAnswer["drafts"];
type DraftCopy = {
  record: DraftRecord;
  stored: string | null;
  store: string | null;
  version: number;
  durable: boolean;
  ours: ReadonlySet<string>;
};
type WaitingDraft = {
  attempts: string[];
  copy: Pick<DraftCopy, "record" | "stored" | "store" | "version" | "durable"> | null;
  moves?: { from: string; attempt: string }[];
};
export type WritingPlace = {
  context: string;
  selection: Caret | null;
  generation: string;
};

// ---------- draft persistence ----------
// Text the user typed but hasn't sent must survive navigation, reload, version switches
// and the tab itself. That last one needs a store outside the tab: each
// round's reply hands the URL over again and the user opens the page from the turn in
// front of them, so a page's tabs accumulate and the one holding a half-written sentence
// is as likely to be closed as any other. Tab-local storage carries a draft through
// everything but the one gesture nobody thinks of as destructive. Browser storage
// carries it through that, but not to the user's other browser or device, which the
// page's server does, at the cost of words typed while the server
// can't be reached.
//
// So the draft is the user's, and one draft has one copy: every box showing it, in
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

// What a draft holds changes only where this document's copy of it or its sending
// mask (`sentAttempts`) changes, so each of those maps tells the drafts list of every
// change it records (`listDraft`).
class ListingMap<V> extends Map<string, V> {
  set(ctx: string, value: V) {
    super.set(ctx, value);
    listDraft(ctx);
    return this;
  }
  delete(ctx: string) {
    const had = super.delete(ctx);
    listDraft(ctx);
    return had;
  }
}
// This document's copy of each draft: the generation it shows (`record`); the one it
// last knew the server held (`stored`), or null where it holds none, as once a send or
// Cancel settled it; the server's store and its version when this document last heard
// of the draft (`store`, `version`), a version saying nothing of another store's;
// whether the server holds `record` itself (`durable`); and the attempts of this
// document's writes the server hasn't answered, whose arrival in a reading is this
// document's own words (`ours`).
const draftCache: ListingMap<DraftCopy> = new ListingMap();
// The generations the writes of the pages this tab reloaded carry or name, by context
// (`takeWaitingDrafts`). Any of those writes may still land, but only over a
// generation in its context's set, or where the server holds none, as any late write
// can (`drafts.py`). So once this document hears the server take a write of a
// generation outside the set, the set goes (`heardWrite`).
const inherited = new Map<string, ReadonlySet<string>>();
// Whether the words still waiting here go over a generation the server holds rather
// than join it. They go over this document's writes still unanswered, and over
// the generations the pages this tab reloaded wrote or wrote over, since the user went
// on from those pages to this one.
const superseded = (ctx: string, copy: DraftCopy, attempt: string) =>
  copy.ours.has(attempt) || Boolean(inherited.get(ctx)?.has(attempt));
// Whether a copy goes over the generation the server holds: the one it replaces, its
// own, or one it supersedes.
const replaces = (ctx: string, copy: DraftCopy, attempt: string) =>
  attempt === copy.stored ||
  attempt === copy.record.attempt ||
  superseded(ctx, copy, attempt);
// Who hears a draft's news: each view of the draft, by its context. News of a draft
// reaches its own views alone, so an edit wakes as many listeners as its draft has
// views, however many drafts the page holds. A view of every draft, such as the page's
// ink or the drafts list, follows the drafts list (`draftsReading`) instead. The views
// standing as news is told hear it, so one that comes meanwhile hears the next news and
// one that leaves before its turn hears none; one that throws is reported and keeps
// the news from none of the others.
type DraftListener = (value: string | null, payload?: DraftPayload) => void;
const draftListeners = new Map<string, Set<DraftListener>>();
export function listenToDraft(ctx: string, listener: DraftListener) {
  // Each listening is one member, though a caller gives the same function twice.
  const hear: DraftListener = (value, payload) => listener(value, payload);
  const listeners = draftListeners.get(ctx) ?? new Set();
  draftListeners.set(ctx, listeners.add(hear));
  return () => {
    listeners.delete(hear);
    if (!listeners.size && draftListeners.get(ctx) === listeners)
      draftListeners.delete(ctx);
  };
}
export function tellDraft(
  ctx: string,
  value: string | null,
  payload: DraftPayload | undefined = undefined,
) {
  const listeners = draftListeners.get(ctx);
  for (const listener of [...(listeners ?? [])])
    if (listeners?.has(listener))
      try {
        listener(value, payload);
      } catch (error) {
        reportError(error);
      }
}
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
    alike(left.payload, right.payload));
// Tell a draft's views the draft as its boxes read it (`loadDraft`). Hearing the
// server tells the views of each draft it changes once it has written them all, so a
// view that reads another draft as it hears its own finds the change whole, and a
// view that writes or sends another draft as it hears leaves that draft's views to
// hear what it wrote. It tells them before its stretch ends, as the drafts list
// publishes in that stretch (`listDraft`), so a presenter following both, as the
// threads do with a comment box open on the draft, paints the change once.
const tellRecord = (ctx: string) => {
  const record = activeDraftRecord(ctx);
  tellDraft(ctx, record ? record.text : null, record?.payload);
};

// The server's record as this document keeps it, less the version it carries apart.
const recordOf = (
  record: ServedDraft | DraftWriteAnswer["record"],
): DraftRecord | null => {
  if (record === null) return null;
  const { version: _, ...rest } = record;
  return rest as DraftRecord;
};
// Two copies of a draft's words as one: the longer, where one holds the other once
// both are trimmed, else the server's, a blank line, then this document's.
const bothWords = (theirs: string = "", mine: string = "") =>
  theirs.trim().includes(mine.trim())
    ? theirs
    : mine.trim().includes(theirs.trim())
      ? mine
      : `${theirs}\n\n${mine}`;
// Take the server's generation of a draft: a record, or none where the reading holds
// none, as it holds none of a generation sent or put away. Words this document holds
// that the store never took may still be wanted, unless this document is sending them,
// which the log may already hold. So where the server's words don't already hold
// them, the draft becomes both (`bothWords`), with this document's payload if it has
// one, else the server's: a new generation written over the server's, which every tab
// then hears. Words alone decide whether to write one. A payload such as the selection
// composer's, which records when it was last touched, differs between tabs whatever
// they hold, so letting it decide would have two tabs write over each other without
// end. Answers whether the draft's views have news, which the caller tells them
// (`tellRecord`).
function adopt(
  ctx: string,
  record: DraftRecord | null,
  store: string,
  version: number,
) {
  const copy = draftCache.get(ctx);
  const mine =
    copy &&
    !(copy.durable && copy.store === store) &&
    !copy.record.settled &&
    sentAttempts.get(ctx) !== copy.record.attempt &&
    movedAttempts.get(ctx) !== copy.record.attempt
      ? copy.record
      : null;
  if (copy && mine && record && !record.settled) {
    const text = bothWords(record.text, mine.text);
    const held = bothWords(record.held, mine.held);
    if (text !== record.text || held !== (record.held ?? "")) {
      draftCache.set(ctx, { ...copy, stored: record.attempt, store, version });
      saveDraft(ctx, text, mine.payload ?? record.payload, held || null);
      if (writingPlace?.context === ctx)
        keepWritingPlace({ ...writingPlace, selection: atEnd(ctx) });
      return true;
    }
  }
  const shown = copy?.record ?? null;
  const next =
    record ??
    (shown && !shown.settled ? { attempt: shown.attempt, settled: true } : shown);
  if (next === null) return false;
  dropMoves(ctx);
  draftCache.set(ctx, {
    record: next as DraftRecord,
    stored: next.settled ? null : next.attempt,
    store,
    version,
    durable: true,
    ours: new Set(),
  });
  return !sameDraftRecord(shown, next);
}

// The store this document last heard and its version then, from a reading or from a
// write that was the only change since one. A document served without its drafts has
// heard none until its first look.
let heard: { store: string | null; version: number } = { store: null, version: 0 };
let reading: Promise<void> | null = null;
// Take a reading of the server's drafts. A draft this document heard of from the same
// store at the reading's version or later keeps what it has, as the reading may have
// been taken before a write this document's answer already told it of. A draft whose
// words still wait to reach the server keeps them over the generation they replace,
// none, or one they supersede (`superseded`), and anything else, which another tab or
// device wrote later, takes them in (`adopt`).
//
// A copy heard from another store, as a reload's from before a new leaf.page release
// started a store of its own, has a version that orders nothing here. Its words, or
// its settlement, go into this store where it holds nothing for their draft or a
// generation they replace (`replaces`), whether the earlier store held them or not.
// Any other generation it holds takes in those words, which this store never took,
// and stands over the settlement.
function hearReading({ store, version, drafts }: DraftsReading) {
  if (store !== heard.store || version > heard.version) heard = { store, version };
  const news: string[] = [];
  for (const ctx of new Set([...draftCache.keys(), ...Object.keys(drafts)])) {
    const incoming = drafts[ctx] ?? null;
    const movedAttempt = movedAttempts.get(ctx);
    if (movedAttempt !== undefined) {
      if (incoming && incoming.attempt === movedAttempt) {
        draftCache.set(ctx, {
          record: recordOf(incoming)!,
          stored: incoming.attempt,
          store,
          version: incoming.version,
          durable: true,
          ours: new Set(),
        });
        continue;
      }
      cancelMovedSource(ctx, movedAttempt);
    }
    const copy = draftCache.get(ctx);
    if (copy && copy.store !== store) {
      if (incoming && !replaces(ctx, copy, incoming.attempt)) {
        if (adopt(ctx, recordOf(incoming), store, incoming.version)) news.push(ctx);
      } else {
        const nextCopy: DraftCopy = {
          ...copy,
          stored: incoming?.attempt ?? null,
          store,
          version: incoming?.version ?? version,
          durable: incoming
            ? sameDraftRecord(recordOf(incoming), copy.record)
            : Boolean(copy.record.settled),
        };
        draftCache.set(ctx, nextCopy);
        if (nextCopy.durable && incoming)
          completeMoves(ctx, (move) => move.carrying.has(nextCopy.record));
      }
      continue;
    }
    if (copy && (incoming ? incoming.version <= copy.version : version < copy.version))
      continue;
    if (copy && !copy.durable) {
      if (incoming === null || incoming.attempt === copy.stored) continue;
      if (
        incoming.attempt === copy.record.attempt &&
        sameDraftRecord(recordOf(incoming), copy.record)
      ) {
        draftCache.set(ctx, {
          ...copy,
          stored: incoming.attempt,
          store,
          version: incoming.version,
          durable: true,
        });
        completeMoves(ctx, (move) => move.carrying.has(copy.record));
        continue;
      }
      if (superseded(ctx, copy, incoming.attempt)) {
        draftCache.set(ctx, { ...copy, stored: incoming.attempt });
        continue;
      }
    }
    if (adopt(ctx, recordOf(incoming), store, incoming?.version ?? version))
      news.push(ctx);
  }
  writeWaiting();
  for (const ctx of news) tellRecord(ctx);
}
// What a look at the server heard of the drafts: their store and its version, which
// moves with every write. Another store, or a later version of this one, is read
// again, though a store at version 0 holds no drafts to read. A look that reaches the
// server also sends on the words waiting for it.
export function hearDrafts({ store, version }: DraftsNews) {
  writeWaiting();
  if (reading || (store === heard.store && version <= heard.version)) return;
  if (version === 0) return hearReading({ store, version, drafts: {} });
  reading = fetch(pageUrl("api/drafts"), { headers: layerHeaders() })
    .then(async (response) => {
      if (!admitResponse(response))
        throw new Error("drafts belong to another delivery");
      if (!response.ok) throw new Error(`drafts returned HTTP ${response.status}`);
      hearReading((await response.json()) as DraftsReading);
    })
    .catch(() => {})
    .finally(() => (reading = null));
}

// The writes of each draft go to the server one at a time: words typed while one is
// out wait behind it, the latest in place of any that waited before them, so a
// keystroke costs this document a map write and the server a request for each answer
// it gives. An exported page has no server, so its drafts last as long as its tab.
const writing = new Map<string, DraftRecord>();
/** @param expect the generations the write may replace, null for none */
async function postDraft(
  context: string,
  expect: (string | null)[],
  record: DraftRecord,
  keepalive: boolean = false,
) {
  const response = await fetch(pageUrl("api/draft"), {
    method: "POST",
    // The runtime it names keeps a tab from before an update from writing a shape a
    // newer runtime reads (`http_routes.runtime_gate`).
    headers: layerHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({
      context,
      expect: expect.filter((attempt) => attempt !== null),
      record,
    }),
    keepalive,
  });
  if (!admitResponse(response))
    throw new Error("draft answer belongs to another delivery");
  if (!response.ok) throw new Error(`draft write returned HTTP ${response.status}`);
  return (await response.json()) as DraftWriteAnswer;
}
function writeDraft(ctx: string) {
  const copy = draftCache.get(ctx);
  if (!copy || copy.durable || writing.has(ctx) || offlineInteractive) return;
  const sent = copy.record;
  writing.set(ctx, sent);
  draftCache.set(ctx, { ...copy, ours: new Set([...copy.ours, sent.attempt]) });
  void postDraft(ctx, [copy.stored], sent).then(
    (answer) => {
      writing.delete(ctx);
      heardWrite(ctx, sent, answer);
      writeDraft(ctx);
    },
    () => writing.delete(ctx),
  );
}
const writeWaiting = () => {
  for (const ctx of draftCache.keys()) writeDraft(ctx);
};
// A page going away sends the words still waiting again, in requests the browser
// finishes after it (`keepalive`, which carries only a small body), since leaving may
// cancel a write already out, often before this listener runs. The server may have
// taken that write all the same, or another whose answer never came back, so each
// resend names every generation this document wrote since it last heard an answer
// (`ours`) beside the one it knew the server held: whichever the server holds, the
// newest words replace it.
//
// A reload can be served its drafts before those writes land, and the words typed on
// arrival would then go over an older generation than the resend's and lose to it. It
// can also be served them before a write this page then heard the server take, since
// the reload asks for its document before this page goes away. So the page also
// leaves in the tab, for each draft, the generations its writes that may still land
// carry or name (`inherited` included), and its copy of the draft, taken or still
// waiting (`WAITING_DRAFTS`), and its reload starts from them (`takeWaitingDrafts`).
// The reload shows the newest words at once, a served generation older than the copy
// gives way to it by version, a store that replaced the copy's takes its words
// (`hearReading`), and the words it has yet to send go over any of those writes,
// whichever lands and when (`superseded`), so the words typed after the reload stand. A generation this document is sending leaves its
// generations but not its copy, since only the server's answer says whether the log
// took those words.
//
// Words or a drawing no write is carrying (`holdsWork`), as after one failed while the
// server was out of reach, or on an exported page, which has no server, go with the
// document. So leaving asks first, through the browser's own prompt, and the user says
// whether they still want them (SOUL.md, "Leaf drops words the user typed only when it
// knows they no longer want them"). Keeping them in the browser past the tab instead
// would need the store to know every write it ever took, or a late replay brings back
// words sent, cancelled or written over elsewhere. Work a write is carrying needs no
// prompt, since the resend above takes it on. A reload the user asks for asks too,
// though its tab keeps the work for it, since the prompt can't tell a reload from a
// close. The prompt a reload Leaf asks for raises asks nothing (transport/layer-client.js,
// `takeLeafUnload`): it is no close, and after a server restarted under another Leaf,
// which refuses this document's writes, every word typed since would otherwise put the
// prompt in front of a reload the user never asked for.
addEventListener("beforeunload", (event) => {
  if (takeLeafUnload()) return;
  const stranded = [...draftCache].some(
    ([ctx, { durable }]) =>
      !durable && !writing.has(ctx) && holdsWork(activeDraftRecord(ctx)),
  );
  if (stranded) event.preventDefault();
});
const WAITING_DRAFTS = "lf-drafts-waiting";
addEventListener("pagehide", () => {
  if (offlineInteractive) return;
  const waiting: [string, WaitingDraft][] = [];
  for (const ctx of new Set([...draftCache.keys(), ...inherited.keys()])) {
    const copy = draftCache.get(ctx);
    const earlier = [...(inherited.get(ctx) ?? [])];
    if (!copy) {
      if (earlier.length) waiting.push([ctx, { attempts: earlier, copy: null }]);
      continue;
    }
    const { record, stored, store, version, durable } = copy;
    const sending = sentAttempts.get(ctx) === record.attempt;
    const movedOut = movedAttempts.get(ctx) === record.attempt;
    const left =
      sending || movedOut ? null : { record, stored, store, version, durable };
    if (movedOut && !record.settled) {
      const unanswered = [...copy.ours, ...earlier];
      waiting.push([
        ctx,
        {
          attempts: [...unanswered, record.attempt, ...(stored ? [stored] : [])],
          copy: null,
        },
      ]);
      continue;
    }
    const moves = left
      ? moving.get(ctx)?.map(({ from, attempt }) => ({ from, attempt }))
      : undefined;
    const entry = (attempts: string[]): WaitingDraft => ({
      attempts,
      copy: left,
      ...(moves?.length ? { moves } : {}),
    });
    if (durable) {
      waiting.push([ctx, entry(earlier)]);
      continue;
    }
    draftCache.set(ctx, { ...copy, ours: new Set([...copy.ours, record.attempt]) });
    const unanswered = [...copy.ours, ...earlier];
    void postDraft(ctx, [stored, ...unanswered], record, true).catch(() => {});
    waiting.push([
      ctx,
      entry([...unanswered, record.attempt, ...(stored ? [stored] : [])]),
    ]);
  }
  tabStore.set(WAITING_DRAFTS, waiting.length ? JSON.stringify(waiting) : null);
});
// What the page this tab reloaded left waiting, taken once. Any other arrival in the
// tab, such as a return through history, can come long after its writes landed, and
// the server keeps no record of words put away since, so a replay then would stand
// them up again.
function takeWaitingDrafts() {
  const left = tabStore.get(WAITING_DRAFTS);
  tabStore.set(WAITING_DRAFTS, null);
  const reloaded = readNavigationKind() === "reload";
  if (!left || !reloaded) return;
  try {
    for (const [ctx, { attempts, copy, moves }] of JSON.parse(left) as [
      string,
      WaitingDraft,
    ][]) {
      inherited.set(ctx, new Set(attempts));
      if (copy) draftCache.set(ctx, { ...copy, ours: new Set() });
      if (copy && moves)
        for (const { from, attempt } of moves)
          queueMoveEntry(from, attempt, ctx, copy.record);
    }
  } catch {
    // Unreadable copies leave the drafts the document was served with.
  }
}
// How many drafts hold words the server hasn't taken yet, for a check that reads what
// another tab or device would find.
export const draftsWaiting = () =>
  [...draftCache.values()].filter(({ durable }) => !durable).length;
// Words whose box is gone move into the page's draft (`moveDraft`), and leave the
// draft they came from once the server holds them there: once it takes the generation
// carrying them, or a later one this document wrote over it (`carrying`). Words
// another tab or device wrote there meanwhile take them in (`adopt`), and the
// generation holding both carries them; where those words already hold them, the move
// ends and they stay where they were too.
type PendingMove = {
  from: string;
  attempt: string;
  carrying: WeakSet<DraftRecord>;
};
const moving: Map<string, PendingMove[]> = new Map();
function queueMoveEntry(
  from: string,
  attempt: string,
  to: string,
  moved: DraftRecord,
) {
  const entry: PendingMove = { from, attempt, carrying: new WeakSet([moved]) };
  const entries = moving.get(to);
  if (entries) entries.push(entry);
  else moving.set(to, [entry]);
  movedAttempts.set(from, attempt);
}
function completeMoves(to: string, isCarrying: (move: PendingMove) => boolean) {
  const entries = moving.get(to);
  if (!entries?.length) return [];
  const settledSources: string[] = [];
  const remaining: PendingMove[] = [];
  for (const move of entries) {
    if (!isCarrying(move)) {
      remaining.push(move);
      continue;
    }
    if (movedAttempts.get(move.from) === move.attempt) movedAttempts.delete(move.from);
    if (settleDraft(move.from, move.attempt)) settledSources.push(move.from);
  }
  if (remaining.length) moving.set(to, remaining);
  else moving.delete(to);
  return settledSources;
}
function dropMoves(to: string) {
  const entries = moving.get(to);
  if (!entries) return;
  for (const { from, attempt } of entries) {
    if (movedAttempts.get(from) === attempt) movedAttempts.delete(from);
  }
  moving.delete(to);
}
function cancelMovedSource(from: string, attempt: string) {
  if (movedAttempts.get(from) === attempt) movedAttempts.delete(from);
  for (const [to, entries] of moving) {
    const remaining = entries.filter(
      (move) => !(move.from === from && move.attempt === attempt),
    );
    if (remaining.length) moving.set(to, remaining);
    else moving.delete(to);
  }
}
// The server's answer to a write: the draft as it now holds it. A generation this
// document's words go over (`replaces`) leaves them standing; any other is another
// tab's or device's, which takes in the words this document has yet to send
// (`adopt`).
function heardWrite(
  ctx: string,
  sent: DraftRecord,
  { written, store, version, record }: DraftWriteAnswer,
) {
  if (written && !inherited.get(ctx)?.has(sent.attempt)) inherited.delete(ctx);
  const copy = draftCache.get(ctx);
  // A reading of this store taken since may already have said more than this answer
  // does; a copy heard from another store orders nothing against it.
  if (!copy || (copy.store === store && copy.version > version)) return;
  const held = recordOf(record);
  const own = written || Boolean(held && replaces(ctx, copy, held.attempt));
  if (!own) {
    if (adopt(ctx, held, store, record?.version ?? version)) tellRecord(ctx);
    return;
  }
  // A write that was the only change since the reading this document took leaves it
  // holding the next one, which a look need not read again.
  if (written && store === heard.store && version === heard.version + 1)
    heard = { store, version };
  // Words the log already took, whose write reached the server after their event, are
  // settled there (`drafts.py`, `sent`), and here too unless typed over since.
  const spoken = written && !held && !sent.settled && copy.record === sent;
  draftCache.set(ctx, {
    ...copy,
    record: spoken ? { attempt: sent.attempt, settled: true } : copy.record,
    stored: held && !held.settled ? held.attempt : null,
    store,
    version: copy.store === store ? Math.max(copy.version, version) : version,
    durable: copy.durable || (written && copy.record === sent),
    ours: new Set(),
  });
  const settledSources = written
    ? completeMoves(ctx, (move) => move.carrying.has(sent))
    : [];
  if (spoken) tellRecord(ctx);
  for (const left of settledSources) tellRecord(left);
}

type DraftPart = "page" | "comment" | "reply" | "rewrite";

// A message draft is kept under what it is written about, and it stays there until it
// is sent or put away. The contexts below, named only here, say which subject each
// draft is about. Threads lists the drafts under Drafts (`draftsReading`;
// panel/threads-controller.ts, `draftsListing`), and a press on a row or Resume writing brings the
// user back to one (`createWritingResume`). Opening another box opens that box's own
// draft and moves no words into it. Rejected: an explicit Comment on
// another target, or `c` into a thread, moving the unsent words there. Words move only
// when their box is gone (`moveToPage`) or when the user parks or resumes a panel
// comment (`moveDraft`).
// - `page`: the page's live comment in the floating panel's field (`PAGE_DRAFT`), or a
//   saved panel comment parked under an id (`pageDraftContext`, listed under Drafts);
// - `comment`: a comment on a passage or element, under its anchor's key
//   (`composerCtx`), its record holding the anchor (`ComposerDraft`);
// - `reply`: a thread's reply box, under the thread's key (`threadKey`, a first
//   message's attempt until the log names the thread);
// - `rewrite`: a rewrite of a message, under that message's id (thread/message-edit.js).
// Any other draft, such as a widget's edit, is a value rather than a message.
const PREFIX: Record<DraftPart, string> = {
  page: "page:",
  comment: "composer:",
  reply: "reply:",
  rewrite: "rewrite:",
};
export const pageDraftContext = (id: string) => PREFIX.page + id;
export const isSavedPageDraft = (ctx: string) => ctx.startsWith(PREFIX.page);
export const commentContext = (key: string) => PREFIX.comment + key;
export const replyContext = (key: string) => PREFIX.reply + key;
export const rewriteContext = (id: string) => PREFIX.rewrite + id;

type CommentAnchor = NonNullable<EventMap["comment"]["anchor"]>;
export type ComposerDraft = {
  format: typeof DRAFT_FORMAT;
  anchor: CommentAnchor | null;
  revision: number | null;
  suggest: boolean;
  about: "design" | null;
  drawing: DraftDrawing | null;
  touched: number;
};

// A passage comment's draft, as the selection composer (annotations/composing/selection.js)
// keeps it. `composerCtx` is the key the draft is kept under, which
// `createSelectionComposer` explains, and `composerPayload` is the record kept beside the
// words, touched now. DRAFT_FORMAT identifies the record's complete current shape, which
// `composerRecord` checks before restoring its box.
export const composerCtx = (anchor: CommentAnchor | null) =>
  commentContext(anchorKey(anchor));
export const composerPayload = (
  fields: Omit<ComposerDraft, "format" | "touched">,
): ComposerDraft => ({
  format: DRAFT_FORMAT,
  ...fields,
  touched: Date.now(),
});
export function isComposerDraft(
  payload: object | null | undefined,
): payload is ComposerDraft {
  return payload != null && "format" in payload && payload.format === DRAFT_FORMAT;
}
// The draft a comment the log holds on a passage was written in, as the composer keeps
// it, which taking the comment back puts its words back in (records/undo.js).
export const commentDraft = (comment: {
  anchor: CommentAnchor;
  revision?: number | undefined;
  suggestion?: boolean | undefined;
  about?: "design" | undefined;
  drawing?: DraftDrawing | undefined;
}) => ({
  ctx: composerCtx(comment.anchor),
  payload: composerPayload({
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

// A generation this document has sent and not heard back on. Its words are shown
// wherever the gesture drew them, so the box they were written in reads empty, while
// the record itself stands, unsettled, until the log accepts it. The two are different
// facts: what a box shows is about this document, and settlement is a claim over every
// tab. That is what lets a second tab still show and send the same generation, and what
// brings the words back here on a refusal with nothing to restore them from.
const sentAttempts: ListingMap<string> = new ListingMap(); // ctx -> attempt
// Generations moved into another draft (`moveDraft`): read empty locally and in Drafts
// right away while the source stays unsettled on the server until the destination lands.
const movedAttempts: ListingMap<string> = new ListingMap(); // ctx -> attempt
export const maskSentAttempt = (ctx: string, attempt: string) => {
  sentAttempts.set(ctx, attempt);
};
export const unmaskSentAttempt = (ctx: string, attempt: string) => {
  if (sentAttempts.get(ctx) === attempt) sentAttempts.delete(ctx);
};

const unsettledDraftRecord = (ctx: string) => {
  const record = rawDraftRecord(ctx);
  return record && !record.settled ? record : null;
};
export const activeDraftRecord = (ctx: string) => {
  const record = unsettledDraftRecord(ctx);
  if (!record) return null;
  return sentAttempts.get(ctx) === record.attempt ||
    movedAttempts.get(ctx) === record.attempt
    ? null
    : record;
};
// Sending hides a generation's words while its result stands on screen, but does
// not end its editor's lifetime: refusal still owes those words that same editor.
export const draftHasContent = (ctx: string) => {
  const record = unsettledDraftRecord(ctx);
  return Boolean(record?.text && movedAttempts.get(ctx) !== record.attempt);
};
const keepDraft = (ctx: string, record: DraftRecord) => {
  const moved = movedAttempts.get(ctx);
  if (moved && (moved !== record.attempt || record.settled)) movedAttempts.delete(ctx);
  const copy = draftCache.get(ctx);
  const moves = moving.get(ctx);
  if (moves && copy)
    for (const move of moves) if (move.carrying.has(copy.record)) move.carrying.add(record);
  draftCache.set(ctx, {
    record,
    stored: copy?.stored ?? null,
    store: copy?.store ?? heard.store,
    version: copy?.version ?? 0,
    durable: false,
    ours: copy?.ours ?? new Set(),
  });
  writeDraft(ctx);
};
// Every settlement is an ownership claim, whether it follows Send, Cancel or a widget
// action. It settles only the generation it names, and the server takes it only over
// the generation this document last knew it held, so a view that missed a newer edit
// elsewhere hears that edit back rather than settling it.
export const settleDraft = (ctx: string, attempt: string) => {
  const current = rawDraftRecord(ctx);
  if (!current || current.settled || current.attempt !== attempt) return null;
  const record: SettledDraft = { attempt, settled: true };
  keepDraft(ctx, record);
  return record;
};
export const saveDraft = (
  ctx: string,
  text: string,
  payload?: DraftPayload,
  held: string | null | undefined = carriedHeld(ctx),
) =>
  keepDraft(ctx, {
    attempt: randomId(),
    text,
    ...(payload === undefined ? {} : { payload }),
    ...(held ? { held } : {}),
  });
// A reply a refusal handed back to the draft whose message opened its thread
// (`keepRefusedWords`) is part of that draft: every edit of it keeps the reply, and
// whatever moves the draft moves the reply with it (`moveDraft`). A generation in
// flight has already put its reply in the thread its send opened (`sendMessage`), so an
// edit made meanwhile starts without it.
const carriedHeld = (ctx: string) => {
  const previous = rawDraftRecord(ctx);
  return previous &&
    !previous.settled &&
    sentAttempts.get(ctx) !== previous.attempt &&
    movedAttempts.get(ctx) !== previous.attempt
    ? previous.held
    : undefined;
};
// Set the held reply on the draft's current generation without minting another: the
// refused attempt stays the one a resend re-evaluates.
export const holdReply = (ctx: string, held: string) => {
  const current = activeDraftRecord(ctx);
  if (!current) return false;
  const { held: _, ...rest } = current;
  keepDraft(ctx, held ? { ...rest, held } : rest);
  return true;
};
export const clearDraft = (ctx: string) => {
  const current = rawDraftRecord(ctx);
  if (!current || current.settled) return false;
  return settleDraft(ctx, current.attempt);
};
function queueMove(from: string, attempt: string, to: string, moved: DraftRecord | null) {
  if (offlineInteractive || !moved) {
    const settled = settleDraft(from, attempt);
    if (settled) tellRecord(from);
  } else {
    queueMoveEntry(from, attempt, to, moved);
    tellRecord(from);
  }
}
// Words whose box is gone move into another draft (`moveToPage`), the one move a
// draft makes. The source settles once the server holds the words in the destination
// (`moving`), so a destination write it turns away never discards them. Moves any held
// reply with the draft and returns the moved text for callers to announce.
export function moveDraft(from: string, to: string, text: string): string | null {
  const source = activeDraftRecord(from);
  if (!source || from === to) return null;
  // A destination already holding a reply keeps it, with the source's after it.
  const held =
    [carriedHeld(to), carriedHeld(from)].filter(Boolean).join("\n\n") || null;
  saveDraft(to, text, undefined, held);
  queueMove(from, source.attempt, to, rawDraftRecord(to));
  return activeDraftRecord(to)?.text ?? text;
}
// Swap a saved draft (`from`) into `to` while optionally parking `to`'s current words
// into `parkTo` in one local update so `to` neither flashes empty nor merges `to`'s
// previous refused reply onto `from`.
export function swapMovedDraft(
  from: string,
  to: string,
  parkTo: string | null = null,
): { text: string; parked: boolean } | null {
  const source = activeDraftRecord(from);
  if (!source || from === to) return null;
  const current = activeDraftRecord(to);
  const parked = Boolean(parkTo && current?.text.trim());
  if (parked && parkTo && current)
    saveDraft(parkTo, current.text, undefined, current.held ?? null);
  saveDraft(to, source.text, undefined, source.held ?? null);
  queueMove(from, source.attempt, to, rawDraftRecord(to));
  const text = activeDraftRecord(to)?.text ?? source.text;
  tellDraft(to, text);
  return { text, parked };
}
export const loadDraft = (ctx: string) => activeDraftRecord(ctx);
export const draftContexts = () => [...draftCache.keys()];
export type ListedDraft =
  | {
      part: "comment";
      name: string;
      context: string;
      payload: Partial<ComposerDraft> | undefined;
    }
  | {
      part: "page" | "reply" | "rewrite";
      name: string;
      context: string;
    };

// ---------- the drafts list ----------
// Every message draft holding words or a drawing, as this document shows it, in no
// order: a generation it is sending stands on screen as the message, not as a draft.
// The page's own draft isn't listed: the floating panel's field shows it and no view of
// drafts does, so listing it would repaint every view of drafts as the field's words
// start and end. It is the one list every view of drafts reads: Threads' Drafts band and the
// leaf's dot (panel/floating-panel.js), and each draft's margin entry. It publishes when
// a draft starts or stops holding something or what it is about changes, so a
// keystroke in a draft already listed costs one comparison and repaints nothing; a
// view reads the draft's words where it draws them (`loadDraft`).
const listing = new Map<string, ListedDraft>();
const listed = createStateAtom<readonly ListedDraft[]>(Object.freeze([]));
export const draftsAtom = listed.atom;
export const draftsReading = listed.read;
// What a listing shows of a draft's payload: where it is, whether it suggests, what it
// is about and its drawing.
const LISTED = ["anchor", "suggest", "about", "drawing"];
export const field = (payload: DraftPayload | undefined, key: string) =>
  (payload as Record<string, unknown> | undefined)?.[key];
// Whether a draft holds the user's work: words, or a comment's drawing, which a
// selection composer can hold with no words. Leaving asks over it and the drafts list
// shows it. Words given back test more widely (`giveBackWords`).
const holdsWork = (record: ActiveDraft | null) =>
  Boolean(record?.text.trim() || field(record?.payload, "drawing"));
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
            payload: record?.payload as Partial<ComposerDraft> | undefined,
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
        : "Edit";

// ---------- writing place ----------
// Resume writing is mechanical page state: only a content edit changes its destination;
// focus, draft mirroring and automatic recovery do not. The one context and caret survive
// reload with the words. No editor node is stored as identity.
// The places written in before the current one stand behind it, newest last, one for
// each context, so a place whose words are put away hands Resume writing back to the
// latest earlier one still holding words; they survive reload with it. Where the user
// was writing is this browser's (`writingStore`), though the words are every device's.
const WRITING_PLACE = "lf-writing-place";
const isPlace = (place: unknown): place is WritingPlace => {
  if (
    place === null ||
    typeof place !== "object" ||
    !("context" in place) ||
    typeof place.context !== "string" ||
    !("generation" in place) ||
    typeof place.generation !== "string" ||
    !("selection" in place) ||
    !Array.isArray(place.selection)
  )
    return false;
  const [start, end, direction] = place.selection;
  return (
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    (direction === undefined ||
      direction === "forward" ||
      direction === "backward" ||
      direction === "none")
  );
};
const savedWritingPlaces = (): [WritingPlace | null, WritingPlace[]] => {
  try {
    const value = writingStore.get(WRITING_PLACE);
    if (value === null) return [null, []];
    const stored = JSON.parse(value);
    if (!isPlace(stored)) return [null, []];
    const earlier =
      "earlier" in stored && Array.isArray(stored.earlier)
        ? stored.earlier.filter(isPlace)
        : [];
    const { context, selection, generation } = stored;
    return [{ context, selection, generation }, earlier];
  } catch {
    return [null, []];
  }
};
let [writingPlace, earlierPlaces] = savedWritingPlaces();
// Reactive presence alone — every keystroke and caret move updates `writingPlace`'s
// selection, while `RESUME_WRITING` only cares whether a writing place stands.
const hasWritingPlace = createStateAtom(writingPlace !== null);
export const currentWritingPlace = () => writingPlace;
export const findWritingPlace = (ctx: string) =>
  [writingPlace, ...earlierPlaces].find((place) => place?.context === ctx) ?? null;
export function latestSavedPageDraft(): string | null {
  for (const place of [writingPlace, ...earlierPlaces.slice().reverse()])
    if (
      place &&
      isSavedPageDraft(place.context) &&
      activeDraftRecord(place.context)?.text.trim()
    )
      return place.context;
  const list = draftsReading();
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
// refusal's error offers the same press (`keepRefusedWords`).
export const RESUME_WRITING: NoticePress = {
  action: "resume-writing",
  command: "writing.resume",
  stands: (get) => get(hasWritingPlace.atom),
};
export function noticeDraftKept() {
  notice("Draft kept", { press: writingPlace && RESUME_WRITING });
}

const storeWritingPlace = () =>
  writingStore.set(
    WRITING_PLACE,
    writingPlace && JSON.stringify({ ...writingPlace, earlier: earlierPlaces }),
  );
export const keepWritingPlace = (place: WritingPlace | null) => {
  const previous = writingPlace;
  if (previous && place && previous.context !== place.context)
    earlierPlaces = [
      ...earlierPlaces.filter(
        ({ context }) => context !== previous.context && context !== place.context,
      ),
      previous,
    ].slice(-8);
  writingPlace = place;
  storeWritingPlace();
  hasWritingPlace.set(writingPlace !== null);
};
// Remove `ctx` from the writing-place stack, falling back to the latest earlier place
// that still holds draft words or owner-reported content (`holdsContent`).
export function dropWritingPlace(
  ctx: string,
  holdsContent: (context: string) => boolean,
) {
  earlierPlaces = earlierPlaces.filter(({ context }) => context !== ctx);
  if (writingPlace?.context !== ctx) return storeWritingPlace();
  writingPlace = null;
  let place;
  while (!writingPlace && (place = earlierPlaces.pop())) {
    if (draftHasContent(place.context) || holdsContent(place.context))
      writingPlace = place;
  }
  storeWritingPlace();
  hasWritingPlace.set(writingPlace !== null);
}
// The end of a draft's words: its length, which the editor clamps to the end of its
// words, since any attached images follow them.
export const atEnd = (ctx: string): Caret => {
  const end = (activeDraftRecord(ctx)?.text ?? "").length;
  return [end, end];
};

// The drafts start from the copies the page this tab reloaded left waiting
// (`takeWaitingDrafts`), then those the document was served with (`lf-drafts`), heard
// as any reading is (`hearReading`); every later change reaches the list through the
// maps. A document served without them, as a release's or an export's, hears them at
// its first look, or has none.
takeWaitingDrafts();
const served = document.getElementById("lf-drafts")?.textContent;
if (served) hearReading(JSON.parse(served) as DraftsReading);
