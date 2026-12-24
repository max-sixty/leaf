/**
 * Disposable page-listing publication and neighbor discovery.
 *
 * Each live server publishes its own compact activity/questions/threads summary
 * to `<state-home>/page-listings/<page-key>.json` on change, at activity/wake
 * deadlines, or on immediate nudge from a local mutation. Neighbor pages read
 * these small files + verify `server.lock` without ever folding another page.
 */
import {
  Clock,
  Duration,
  Effect,
  Equal,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Queue,
  Scope,
  Stream,
} from "effect";
import type {
  ServedActivity,
  ServedCompactActivity,
  ServedThread,
  ServedView,
} from "../../browser/types/contract";
import { Claims } from "../agents/claims";
import { type LiveFacts, PRESENCE_CACHE_TTL, Presence } from "../agents/presence";
import type { ResolvedClaim } from "../agents/schemas";
import { FileLock } from "../platform/file-lock";
import { retryDelaySeconds } from "../platform/util";
import { unreadOpenThreads } from "../records/activity";
import { collapse } from "../source/passages";
import { atomicReplaceFiles, canonicalPath, statIfExists } from "../storage/files";
import { StateHome, sha256Hex } from "../storage/state-home";
import { noteServerFault } from "./lifetime";
import { pageReading } from "./page-inputs";
import { WakeNotifier } from "./services";

const textEncoder = new TextEncoder();
const PRESENCE_CACHE_MS = Duration.toMillis(PRESENCE_CACHE_TTL);

export type CompactActivity = ServedCompactActivity;

export interface PageListingQuestionRow {
  readonly id: string;
  readonly kind: string;
  readonly title: string | null;
  readonly target: string | null;
  readonly thread: string | null;
}

export interface PageListingUnreadThread {
  readonly id: string;
  readonly title: string | null;
  readonly last_unread: string;
}

export interface PageListingPayload {
  readonly title: string;
  readonly claim_session: string | null;
  readonly session_name: string | null;
  readonly session_cwd: string | null;
  readonly agent: string;
  readonly activity: CompactActivity;
  readonly questions: ReadonlyArray<PageListingQuestionRow>;
  readonly threads: { readonly open: number; readonly unread: number };
  readonly unread_threads: ReadonlyArray<PageListingUnreadThread>;
}

/** Compact activity subset published to `page-listings/*.json`. */
export const compactActivity = (activity: ServedActivity): CompactActivity => {
  const { detail_source: _detailSource, answers: _answers, ...compact } = activity;
  return compact;
};

/** Questions rows in panel order. */
export const questionRows = (
  view: ServedView,
): ReadonlyArray<PageListingQuestionRow> => {
  const records = new Map<
    string,
    {
      readonly id: string;
      readonly thread: string | null;
      readonly source: { readonly kind: string };
      readonly prompt: { readonly text: string | null; readonly target: string | null };
    }
  >();
  for (const item of view.questions) records.set(item.id, item);
  for (const item of view.tasks) records.set(item.id, item);

  const titles = new Map<string, string | null>();
  for (const thread of view.thread.threads) titles.set(thread.id, thread.title);

  const out: Array<PageListingQuestionRow> = [];
  for (const row of view.work_lists.questions) {
    const rec = records.get(row.id);
    if (rec === undefined) continue;
    const rawName =
      rec.thread === null ? rec.prompt.text : (titles.get(rec.thread) ?? null);
    out.push({
      id: rec.id,
      kind: rec.source.kind,
      title: rawName !== null && rawName.length > 0 ? collapse(rawName) : null,
      target: rec.prompt.target,
      thread: rec.thread,
    });
  }
  return out;
};

/** Open unread thread headers. */
export const unreadThreadHeaders = (
  threads: ReadonlyArray<ServedThread>,
): ReadonlyArray<PageListingUnreadThread> =>
  unreadOpenThreads(threads).map((thread) => {
    const unreadIds = Object.keys(thread.unread);
    return {
      id: thread.id,
      title:
        thread.title !== null && thread.title.length > 0
          ? collapse(thread.title)
          : null,
      last_unread: unreadIds[unreadIds.length - 1]!,
    };
  });

export const pageListingPath = Effect.fnUntraced(function* (
  pageDir: string,
): Effect.fn.Return<
  string,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | StateHome
> {
  const home = yield* StateHome;
  const canonicalDir = yield* canonicalPath(pageDir);
  return home.pageListingPath(canonicalDir);
});

/** Content hash of the `otherPages` list. */
export const pagesReading = (
  pages: ReadonlyArray<Readonly<Record<string, unknown>>>,
): string => sha256Hex(JSON.stringify(pages)).slice(0, 16);

export interface ListingPublisherHandle {
  /** Wake the publisher loop immediately after a local mutation. */
  readonly nudge: Effect.Effect<void>;
  /** Run one publication pass immediately (used in tests and startup). */
  readonly refresh: Effect.Effect<void, unknown>;
}

/**
 * Start a scoped background Effect fiber that keeps `<state-home>/page-listings/<key>.json`
 * current, wakes interrupted turns, triggers untitled-thread naming, and signals
 * `onMoved` whenever inputs or live presence change (`PageListingPublisher`).
 */
export const startListingPublisher = Effect.fn(
  "listingPublisher.startListingPublisher",
)(function* (options: {
  readonly pageDir: string;
  readonly serverId: string;
  readonly url: string;
  readonly readListing: Effect.Effect<
    {
      readonly listing: PageListingPayload;
      readonly reading: string;
      readonly live: LiveFacts;
    },
    unknown
  >;
  readonly onMoved?: Effect.Effect<void> | undefined;
  readonly onFileChange?:
    | Effect.Effect<Stream.Stream<void>, never, Scope.Scope>
    | undefined;
}): Effect.fn.Return<
  ListingPublisherHandle,
  PlatformError.PlatformError,
  | Scope.Scope
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | StateHome
  | Claims
  | Presence
  | WakeNotifier
> {
  const scope = yield* Scope.Scope;
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const stateHome = yield* StateHome;
  const claims = yield* Claims;
  const presence = yield* Presence;
  const wakeNotifier = yield* WakeNotifier;

  const canonicalDir = yield* canonicalPath(options.pageDir);
  const outPath = yield* pageListingPath(canonicalDir);
  yield* fs.makeDirectory(pathService.dirname(outPath), { recursive: true });

  const wakeQueue = yield* Queue.sliding<void>(1);
  if (options.onFileChange !== undefined) {
    const changes = yield* options.onFileChange;
    yield* Stream.runForEach(changes, () =>
      Queue.offer(wakeQueue, undefined).pipe(Effect.asVoid),
    ).pipe(Effect.forkIn(scope));
  }

  let lastReading: string | null = null;
  let lastClaim: ResolvedClaim | null | undefined = undefined;
  let lastLive: LiveFacts | null = null;
  let liveUntilMs = 0;
  let transitionMs: number | null = null;
  let lastListing: PageListingPayload | null = null;
  let titledFor: readonly [string, string] | null = null;

  const runRefresh = (fileChanged: boolean): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      const scanFiles =
        fileChanged ||
        options.onFileChange === undefined ||
        lastReading === null ||
        lastClaim === undefined;

      let reading: string;
      let claim: ResolvedClaim | null;
      if (scanFiles) {
        reading = yield* pageReading(canonicalDir);
        claim = yield* claims.read(canonicalDir);
        lastClaim = claim;
        const claimId = claim?.claim.id ?? null;
        if (
          claimId !== null &&
          (titledFor === null || titledFor[0] !== reading || titledFor[1] !== claimId)
        ) {
          const titled = yield* wakeNotifier.titleUntitledThreads(canonicalDir);
          if (titled) titledFor = [reading, claimId];
        }
      } else {
        reading = lastReading!;
        claim = lastClaim!;
      }

      const nowMs = yield* Clock.currentTimeMillis;
      let live = lastLive;
      if (reading !== lastReading || nowMs >= liveUntilMs || live === null) {
        live = yield* presence.liveFacts(canonicalDir, claim);
        liveUntilMs = nowMs + PRESENCE_CACHE_MS;
      }

      const due = transitionMs !== null && nowMs >= transitionMs;
      const exists = (yield* statIfExists(outPath))?.type === "File";
      if (
        reading === lastReading &&
        lastLive !== null &&
        Equal.equals(live, lastLive) &&
        !due &&
        exists
      ) {
        return;
      }

      yield* wakeNotifier.wakeInterrupted(canonicalDir, live);
      const folded = yield* options.readListing;
      lastReading = folded.reading;
      lastLive = folded.live;
      if (!scanFiles) {
        lastClaim = yield* claims.read(canonicalDir);
      }
      if (options.onMoved !== undefined) yield* options.onMoved;

      const deadlines: Array<number> = [];
      const nextIso = folded.listing.activity.next_transition_at;
      if (nextIso !== null) {
        const parsed = Date.parse(nextIso);
        if (Number.isFinite(parsed) && parsed > nowMs) deadlines.push(parsed);
      }
      const retryDueMs = yield* wakeNotifier.wakeRetryAt(
        canonicalDir,
        lastClaim ?? null,
      );
      if (retryDueMs !== null && retryDueMs > nowMs) deadlines.push(retryDueMs);
      transitionMs = deadlines.length > 0 ? Math.min(...deadlines) : null;

      if (
        lastListing === null ||
        !Equal.equals(folded.listing, lastListing) ||
        !exists
      ) {
        const payload = {
          page: canonicalDir,
          server_id: options.serverId,
          url: options.url,
          ...folded.listing,
        };
        yield* atomicReplaceFiles([
          {
            path: outPath,
            data: textEncoder.encode(`${JSON.stringify(payload)}\n`),
          },
        ]);
        lastListing = folded.listing;
      }
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, pathService),
      Effect.provideService(FileLock, fileLock),
      Effect.provideService(StateHome, stateHome),
      Effect.provideService(Claims, claims),
      Effect.provideService(Presence, presence),
      Effect.provideService(WakeNotifier, wakeNotifier),
    );

  const refresh = runRefresh(true);

  const loop = Effect.gen(function* () {
    let failures = 0;
    let lastError: string | null = null;
    let fileChanged = true;
    while (true) {
      const result = yield* runRefresh(fileChanged).pipe(Effect.result);
      if (result._tag === "Failure") {
        failures += 1;
        lastError = yield* noteServerFault(
          canonicalDir,
          "page_listing_publication_failed",
          result.failure,
          lastError,
          { failures },
        );
        yield* Queue.take(wakeQueue).pipe(
          Effect.timeoutOption(Duration.seconds(retryDelaySeconds(failures))),
        );
        fileChanged = true;
        continue;
      }
      failures = 0;
      lastError = null;
      const nowMs = yield* Clock.currentTimeMillis;
      let delayMs = PRESENCE_CACHE_MS;
      if (transitionMs !== null) {
        delayMs = Math.min(delayMs, Math.max(0, transitionMs - nowMs));
      }
      const woken = yield* Queue.take(wakeQueue).pipe(
        Effect.timeoutOption(Duration.millis(delayMs)),
      );
      fileChanged = Option.isSome(woken);
    }
  }).pipe(
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, pathService),
    Effect.provideService(FileLock, fileLock),
  );

  yield* Effect.forkIn(loop, scope);

  return {
    nudge: Queue.offer(wakeQueue, undefined).pipe(Effect.asVoid),
    refresh,
  };
});
