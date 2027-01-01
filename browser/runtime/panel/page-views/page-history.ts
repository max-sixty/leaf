/* The page's history as its views read it: every passage of every revision up to the one
 * shown, from the page's own server (`GET /api/history`, server/source/page-history.ts,
 * whose header says what a passage is and when two revisions' are the same one).
 *
 * The server sends each revision as it reads it, and a long history takes seconds, so the
 * reading grows from the oldest revision on, and `whole` says when it has reached the
 * last. A view draws what has come and says how far that is. Once it is whole, a new
 * revision leaves it standing until the history with that revision in it is whole too.
 *
 * What happened around each revision is in the page's log (`pageLogAtom`), which is read
 * again each time it grows. Both are read while a view draws them and for a minute after,
 * so the views share one reading, as does the window opened again. */
import {
  AsyncResult,
  Atom,
  Effect,
  HttpClientResponse,
  Option,
  Stream,
} from "/vendor/effect-ui.js";
import { pageUrl, runtimeAtoms } from "../../state/context.js";
import type { ServerClientService } from "../../transport/server-client.js";
import { pageServerAtom } from "./dialog.js";
import { readPageLog } from "./page-log.js";
import type {
  ServedHistoryPassage,
  ServedHistoryRevision,
} from "../../../types/contract.js";

/** What one revision did to one passage: `was` is null where it is new, and `is` where
 *  it is gone. One that only moved reads the same in both. */
type PassageChange = Readonly<{
  passage: number;
  was: ServedHistoryPassage | null;
  is: ServedHistoryPassage | null;
}>;
export type PastRevision = Readonly<{
  revision: number;
  activation: string;
  /** When it went live, in ms. */
  at: number;
  /** All its passages, in reading order. */
  passages: readonly ServedHistoryPassage[];
  /** What it changed in the revision before, the first against none. */
  changes: readonly PassageChange[];
}>;
export type PageHistory = Readonly<{
  /** Oldest first. */
  revisions: readonly PastRevision[];
  whole: boolean;
}>;

/** The revision `line` makes of the passages `before` it. */
export function nextRevision(
  before: readonly ServedHistoryPassage[],
  { splices, ts, ...named }: ServedHistoryRevision,
): PastRevision {
  const passages = [...before];
  const was = new Map<number, ServedHistoryPassage>();
  const is = new Map<number, ServedHistoryPassage>();
  for (const { at, drop, add } of splices) {
    for (const gone of passages.splice(at, drop, ...add)) was.set(gone.passage, gone);
    for (const come of add) is.set(come.passage, come);
  }
  const changes = [...new Set([...was.keys(), ...is.keys()])].map((passage) => ({
    passage,
    was: was.get(passage) ?? null,
    is: is.get(passage) ?? null,
  }));
  return { ...named, at: Date.parse(ts), passages, changes };
}

// How often a reading still growing is drawn.
const DRAWN_EVERY = "250 millis";

const readHistory = (
  { pageHttp }: ServerClientService,
  shown: number | null,
): Stream.Stream<PageHistory, unknown> =>
  Stream.unwrap(
    pageHttp.get(pageUrl("api/history")).pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.map(({ stream }) => stream),
    ),
  ).pipe(
    Stream.decodeText,
    Stream.splitLines,
    Stream.map((line) => JSON.parse(line) as ServedHistoryRevision),
    Stream.takeWhile(({ revision }) => shown === null || revision <= shown),
    Stream.groupedWithin(Number.MAX_SAFE_INTEGER, DRAWN_EVERY),
    Stream.concat(Stream.make("whole" as const)),
    Stream.scan(
      (): PageHistory => ({ revisions: [], whole: false }),
      ({ revisions }, come) => {
        if (come === "whole") return { revisions, whole: true };
        const read = [...revisions];
        for (const line of come)
          read.push(nextRevision(read.at(-1)?.passages ?? [], line));
        return { revisions: read, whole: false };
      },
    ),
    Stream.drop(1),
  );

export const historyAtom: Atom.Atom<AsyncResult.AsyncResult<PageHistory, unknown>> =
  Atom.make((get) => {
    const standing = get.self<AsyncResult.AsyncResult<PageHistory, unknown>>();
    const stands = Option.exists(
      Option.flatMap(standing, AsyncResult.value),
      ({ whole }) => whole,
    );
    return readHistory(get(pageServerAtom)!, get(runtimeAtoms.revision)).pipe(
      Stream.filter(({ whole }) => whole || !stands),
    );
  }).pipe(Atom.setIdleTTL("1 minute"));

/** What the page's whole log says happened (page-log.ts), with the server's reading of its
 *  turns. */
export const pageLogAtom = Atom.make((get) => {
  get(runtimeAtoms.seq);
  const { requestJson } = get(pageServerAtom)!;
  const what = "the page’s log";
  return Effect.all(
    {
      events: requestJson("GET /api/events", { what }),
      turns: requestJson("GET /api/turns", { what }),
    },
    { concurrency: 2 },
  ).pipe(Effect.map(readPageLog));
}).pipe(Atom.setIdleTTL("1 minute"));
