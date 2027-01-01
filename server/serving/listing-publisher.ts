/**
 * Disposable page-listing publication and neighbor discovery.
 *
 * Each live server publishes its own compact activity/questions/threads summary
 * to `<state-home>/page-listings/<page-key>.json` on change, at activity/wake
 * deadlines, or on immediate nudge from a local mutation. Neighbor pages read
 * these small files + verify `server.lock` without ever folding another page.
 */
import {
  Cause,
  Clock,
  DateTime,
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
  OfferSchema,
  ServedActivity,
  ServedCompactActivity,
} from "../records/served-readings";
import { isNews } from "../../browser/runtime/shared/thread-readings";
import { askedAs, offerOf } from "../records/choices";
import { viewedAt } from "../records/reader";
import type { WorkReading } from "../records/workflows";
import { Claims } from "../agents/claims";
import { type LiveFacts, PRESENCE_CACHE_TTL, Presence } from "../agents/presence";
import type { ResolvedClaim } from "../agents/schemas";
import { isTurnOpen } from "../agents/sessions";
import { FileLock } from "../platform/file-lock";
import { retryDelaySeconds } from "../platform/util";
import { collapse } from "../source/passages";
import { atomicReplaceFiles, canonicalPath, statIfExists } from "../storage/files";
import { StateHome, sha256Hex } from "../storage/state-home";
import { noteServerFault } from "./lifetime";
import {
  IDLE_LOOK_INTERVAL,
  pageFingerprint,
  unleasedPageFingerprintMeta,
} from "./page-inputs";
import type { PageSourceError } from "./page-source";
import type { ServedThread, ServedView } from "./served-state";
import { WakeNotifier } from "./services";

const textEncoder = new TextEncoder();
const PRESENCE_CACHE_MS = Duration.toMillis(PRESENCE_CACHE_TTL);
const IDLE_LOOK_MS = Duration.toMillis(IDLE_LOOK_INTERVAL);

export type CompactActivity = ServedCompactActivity;

export interface PageListingQuestionRow {
  readonly id: string;
  readonly kind: string;
  readonly title: string | null;
  readonly target: string | null;
  readonly thread: string | null;
  readonly offer: typeof OfferSchema.Type | null;
}

export interface PageListingUnreadThread {
  readonly id: string;
  readonly title: string | null;
  readonly last_unread: string;
}

export interface ReadListingResult {
  readonly listing: PageListingPayload;
  readonly reading?: string | undefined;
  readonly claim?: ResolvedClaim | null | undefined;
  readonly live?: LiveFacts | undefined;
}

export interface PageListingPayload {
  readonly title: string;
  readonly claim_session: string | null;
  readonly session_name: string | null;
  readonly session_cwd: string | null;
  readonly turn: string | null;
  readonly agent: string;
  readonly opened: boolean;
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
  work: WorkReading,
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

  const asked = new Map(work.questions.all.map((item) => [item.id, item]));

  const out: Array<PageListingQuestionRow> = [];
  for (const row of view.work_lists.questions) {
    const rec = records.get(row.id);
    if (rec === undefined) continue;
    const question = asked.get(row.id);
    const rawName =
      rec.thread === null
        ? rec.prompt.text
        : ((question && askedAs(work, question)) ?? titles.get(rec.thread) ?? null);
    out.push({
      id: rec.id,
      kind: rec.source.kind,
      title: rawName !== null && rawName.length > 0 ? collapse(rawName) : null,
      target: rec.prompt.target,
      thread: rec.thread,
      offer: question ? offerOf(work, question) : null,
    });
  }
  return out;
};

/** Open unread thread headers. */
export const unreadThreadHeaders = (
  threads: ReadonlyArray<ServedThread>,
): ReadonlyArray<PageListingUnreadThread> =>
  threads.filter(isNews).map((thread) => ({
    id: thread.id,
    title:
      thread.title !== null && thread.title.length > 0 ? collapse(thread.title) : null,
    last_unread: thread.msgs.findLast(({ id }) => Object.hasOwn(thread.unread, id))!.id,
  }));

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
export const pagesFingerprint = (
  pages: ReadonlyArray<Readonly<Record<string, unknown>>>,
): string => sha256Hex(JSON.stringify(pages)).slice(0, 16);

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
  readonly readListing: Effect.Effect<ReadListingResult, PageSourceError>;
  readonly onMoved?: Effect.Effect<void> | undefined;
  readonly onFileChange?:
    | Effect.Effect<Stream.Stream<void>, never, Scope.Scope>
    | undefined;
}): Effect.fn.Return<
  void,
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
  /** Whether the last look read the session afresh and found it at rest. */
  let resting = false;
  let transitionMs: number | null = null;
  let lastListing: PageListingPayload | null = null;
  let titledFor: readonly [string, string] | null = null;

  const runRefresh = (fileChanged: boolean): Effect.Effect<void, PageSourceError> =>
    Effect.gen(function* () {
      resting = false;
      const nowMs = yield* Clock.currentTimeMillis;
      const needScan =
        fileChanged ||
        options.onFileChange === undefined ||
        lastReading === null ||
        lastClaim === undefined;
      const quickReading =
        needScan && lastReading !== null
          ? (yield* unleasedPageFingerprintMeta(canonicalDir, { canonical: true }))
              .reading
          : lastReading;
      // The record of the browser showing the page moves no reading of it, so that a
      // look at the page doesn't have every tab read it again.
      const justOpened =
        lastListing?.opened === false && (yield* viewedAt(canonicalDir)) !== null;
      const foldNow =
        lastReading === null ||
        lastClaim === undefined ||
        justOpened ||
        (needScan && quickReading !== lastReading);

      let folded: ReadListingResult | undefined;
      let reading: string;
      let claim: ResolvedClaim | null;
      let live: LiveFacts;
      let exists: boolean | undefined;

      if (foldNow) {
        folded = yield* options.readListing;
        reading = folded.reading ?? (yield* pageFingerprint(canonicalDir));
        claim =
          folded.claim !== undefined ? folded.claim : yield* claims.read(canonicalDir);
        live = folded.live ?? (yield* presence.liveFacts(canonicalDir, claim));
        liveUntilMs = nowMs + PRESENCE_CACHE_MS;
      } else {
        reading = lastReading!;
        claim = lastClaim!;
        if (lastLive === null || nowMs >= liveUntilMs) {
          live = yield* presence.liveFacts(canonicalDir, claim);
          liveUntilMs = nowMs + PRESENCE_CACHE_MS;
        } else {
          live = lastLive;
        }
      }

      const claimId = claim?.claim.id ?? null;
      if (
        claimId !== null &&
        (titledFor === null || titledFor[0] !== reading || titledFor[1] !== claimId)
      ) {
        const titled = yield* wakeNotifier.titleUntitledThreads(canonicalDir);
        if (titled) titledFor = [reading, claimId];
      }

      if (folded === undefined) {
        // A wake's failure is learned after the wake, and its retry falls due by the clock.
        // While a waiter listens there is no wake to send again.
        const retryMs = live.listening
          ? null
          : yield* wakeNotifier.wakeRetryAt(canonicalDir, claim);
        const due = [transitionMs, retryMs].some((at) => at !== null && nowMs >= at);
        exists = (yield* statIfExists(outPath))?.type === "File";
        if (lastLive !== null && Equal.equals(live, lastLive) && !due && exists) {
          // No file says when an open turn is interrupted, a wake goes unanswered or the
          // harness's own status moves. A session at rest writes a watched one when its
          // next turn, wake or wait begins.
          resting =
            live !== lastLive &&
            retryMs === null &&
            !isTurnOpen(claim?.session) &&
            live.unanswered_wake === null &&
            (live.live_turn === null || live.live_turn.state === "idle");
          return;
        }
        folded = yield* options.readListing;
      }

      // Write the disposable listing before secondary handover/wake work so neighbors
      // observe updates immediately; commit cached state and transition deadline only
      // after every step succeeds so a transient error retries cleanly.
      const same = lastListing !== null && Equal.equals(folded.listing, lastListing);
      const listingExists =
        !same || (exists ?? (yield* statIfExists(outPath))?.type === "File");
      if (!same || !listingExists) {
        const payload = {
          page: canonicalDir,
          server_id: options.serverId,
          url: options.url,
          ...folded.listing,
        };
        // Listings are disposable caches; skip fsync while keeping atomic rename.
        yield* atomicReplaceFiles(
          [
            {
              path: outPath,
              data: textEncoder.encode(`${JSON.stringify(payload)}\n`),
            },
          ],
          Effect.void,
          { durable: false },
        );
      }

      if (options.onMoved !== undefined) yield* options.onMoved;
      yield* wakeNotifier.wakeInterrupted(canonicalDir, live);

      const nextIso = folded.listing.activity.next_transition_at;
      const parsed =
        nextIso === null ? null : DateTime.makeUnsafe(nextIso).epochMilliseconds;
      lastListing = folded.listing;
      transitionMs = parsed !== null && parsed > nowMs ? parsed : null;
      // What the wake was judged by, so whatever moved while the listing was read is
      // judged at the next look.
      lastReading = folded.reading ?? reading;
      lastLive = live;
      lastClaim = foldNow ? claim : yield* claims.read(canonicalDir);
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, pathService),
      Effect.provideService(FileLock, fileLock),
      Effect.provideService(StateHome, stateHome),
      Effect.provideService(Claims, claims),
      Effect.provideService(Presence, presence),
      Effect.provideService(WakeNotifier, wakeNotifier),
    );

  const loop = Effect.gen(function* () {
    let failures = 0;
    let lastError: string | null = null;
    let fileChanged = true;
    while (true) {
      const result = yield* runRefresh(fileChanged).pipe(
        Effect.sandbox, // a defect too leaves the listing running
        Effect.result,
      );
      if (result._tag === "Failure") {
        failures += 1;
        lastError = yield* noteServerFault(
          canonicalDir,
          "page_listing_publication_failed",
          Cause.squash(result.failure),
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
      let delayMs = resting ? IDLE_LOOK_MS : PRESENCE_CACHE_MS;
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
});
