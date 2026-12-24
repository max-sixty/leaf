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
  Fiber,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Queue,
  Schema,
  Scope,
} from "effect";
import type {
  ServedActivity,
  ServedCompactActivity,
  ServedThread,
  ServedView,
} from "../../browser/types/contract";
import { Claims } from "../agents/claims";
import { FileLock } from "../platform/file-lock";
import { SERVER_LOCK, SERVING_LOCK } from "../platform/leases";
import { retryDelaySeconds } from "../platform/util";
import { threadCounts, unreadOpenThreads } from "../records/activity";
import { collapse } from "../source/passages";
import {
  atomicReplaceFiles,
  canonicalPath,
  isAbsentError,
  statIfExists,
} from "../storage/files";
import { StateHome, pageKeyOfCanonical, sha256Hex } from "../storage/state-home";
import { noteServerFault } from "./lifetime";
import { pageReading } from "./page-inputs";
import {
  type LivePresenceFacts,
  PRESENCE_CACHE_MS,
  PresenceProvider,
  WakeNotifier,
} from "./services";

const textEncoder = new TextEncoder();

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

export { threadCounts };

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

const RawNeighborListingSchema = Schema.fromJsonString(
  Schema.StructWithRest(
    Schema.Struct({
      page: Schema.NonEmptyString,
      server_id: Schema.String,
      url: Schema.NonEmptyString,
      title: Schema.optional(Schema.String),
    }),
    [Schema.Record(Schema.String, Schema.Unknown)],
  ),
);

/**
 * Scan `<state-home>/page-listings/*.json`, verify each neighbor's `server.lock`
 * matches `server_id`, clean up stale listings whose lock is unheld, and return
 * every other live page sorted by title.
 */
export const otherPages = Effect.fn("listingPublisher.otherPages")(function* (
  ownPageDir: string,
): Effect.fn.Return<
  ReadonlyArray<Readonly<Record<string, unknown>>>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | StateHome
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const home = yield* StateHome;

  const ownCanonical = yield* canonicalPath(ownPageDir);
  const listingsDir = home.pageListingsDir;
  const entries = yield* fs
    .readDirectory(listingsDir)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as Array<string>)));

  const results: Array<Readonly<Record<string, unknown>>> = [];
  for (const name of entries) {
    if (!name.endsWith(".json")) continue;
    const filePath = pathService.join(listingsDir, name);
    const text = yield* fs
      .readFileString(filePath)
      .pipe(Effect.orElseSucceed(() => undefined));
    if (text === undefined) continue;
    const parsed = Schema.decodeOption(RawNeighborListingSchema)(text);
    if (parsed._tag === "None") continue;
    const stored = parsed.value;
    const candidateCanonical = yield* canonicalPath(stored.page).pipe(
      Effect.orElseSucceed(() => undefined),
    );
    if (candidateCanonical === undefined) continue;

    const lockPath = pathService.join(candidateCanonical, SERVER_LOCK);
    const lockHeld = yield* fileLock
      .probeHeld(lockPath)
      .pipe(Effect.orElseSucceed(() => false));

    if (lockHeld) {
      const heldId = yield* fs
        .readFileString(lockPath)
        .pipe(Effect.orElseSucceed(() => ""));
      if (heldId === stored.server_id && candidateCanonical !== ownCanonical) {
        const { server_id: _sid, ...publicEntry } = stored;
        results.push({
          ...publicEntry,
          page_key: pageKeyOfCanonical(candidateCanonical),
          title:
            Predicate.isString(stored.title) && stored.title.length > 0
              ? stored.title
              : pathService.basename(candidateCanonical),
        });
      }
    } else {
      const servingHeld = yield* fileLock
        .probeHeld(pathService.join(candidateCanonical, SERVING_LOCK))
        .pipe(Effect.orElseSucceed(() => false));
      if (!servingHeld) {
        yield* fs.remove(filePath, { force: true }).pipe(Effect.ignore);
      }
    }
  }

  results.sort((a, b) => {
    const ta = String(a["title"] ?? "").toLowerCase();
    const tb = String(b["title"] ?? "").toLowerCase();
    return ta < tb ? -1 : ta > tb ? 1 : 0;
  });
  return results;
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
      readonly live: LivePresenceFacts;
    },
    unknown
  >;
  readonly onMoved?: Effect.Effect<void> | undefined;
}): Effect.fn.Return<
  ListingPublisherHandle,
  PlatformError.PlatformError,
  | Scope.Scope
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | StateHome
  | Claims
  | PresenceProvider
  | WakeNotifier
> {
  const scope = yield* Scope.Scope;
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const stateHome = yield* StateHome;
  const claims = yield* Claims;
  const presenceProvider = yield* PresenceProvider;
  const wakeNotifier = yield* WakeNotifier;

  const canonicalDir = yield* canonicalPath(options.pageDir);
  const outPath = yield* pageListingPath(canonicalDir);
  yield* fs.makeDirectory(pathService.dirname(outPath), { recursive: true });

  const wakeQueue = yield* Queue.sliding<void>(1);

  let lastReading: string | null = null;
  let lastLive: LivePresenceFacts | null = null;
  let liveUntilMs = 0;
  let transitionMs: number | null = null;
  let lastListing: PageListingPayload | null = null;
  let titledFor: readonly [string, string] | null = null;

  const refresh: Effect.Effect<void, unknown> = Effect.gen(function* () {
    const reading = yield* pageReading(canonicalDir);
    const claim = yield* claims.read(canonicalDir);
    const claimId = claim?.claim.id ?? null;
    if (
      claimId !== null &&
      (titledFor === null || titledFor[0] !== reading || titledFor[1] !== claimId)
    ) {
      const titled = yield* wakeNotifier.titleUntitledThreads(canonicalDir);
      if (titled) titledFor = [reading, claimId];
    }

    const nowMs = yield* Clock.currentTimeMillis;
    let live = lastLive;
    if (reading !== lastReading || nowMs >= liveUntilMs || live === null) {
      live = yield* presenceProvider.liveFacts(canonicalDir);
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
    if (options.onMoved !== undefined) yield* options.onMoved;

    const deadlines: Array<number> = [];
    const nextIso = folded.listing.activity.next_transition_at;
    if (nextIso !== null) {
      const parsed = Date.parse(nextIso);
      if (Number.isFinite(parsed) && parsed > nowMs) deadlines.push(parsed);
    }
    const retryDueMs = yield* wakeNotifier.wakeRetryAt(canonicalDir);
    if (retryDueMs !== null && retryDueMs > nowMs) deadlines.push(retryDueMs);
    transitionMs = deadlines.length > 0 ? Math.min(...deadlines) : null;

    if (lastListing === null || !Equal.equals(folded.listing, lastListing) || !exists) {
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
    Effect.provideService(PresenceProvider, presenceProvider),
    Effect.provideService(WakeNotifier, wakeNotifier),
  );

  const loop = Effect.gen(function* () {
    let failures = 0;
    let lastError: string | null = null;
    while (true) {
      const result = yield* refresh.pipe(Effect.result);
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
        continue;
      }
      failures = 0;
      lastError = null;
      const nowMs = yield* Clock.currentTimeMillis;
      let delayMs = PRESENCE_CACHE_MS;
      if (transitionMs !== null) {
        delayMs = Math.min(delayMs, Math.max(0, transitionMs - nowMs));
      }
      yield* Queue.take(wakeQueue).pipe(Effect.timeoutOption(Duration.millis(delayMs)));
    }
  }).pipe(
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, pathService),
    Effect.provideService(FileLock, fileLock),
  );

  const fiber = yield* Effect.forkIn(loop, scope);
  yield* Scope.addFinalizer(scope, Fiber.interrupt(fiber));

  return {
    nudge: Queue.offer(wakeQueue, undefined).pipe(Effect.asVoid),
    refresh,
  };
});
