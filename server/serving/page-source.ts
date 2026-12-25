/**
 * Transport-neutral `PageSource` unifying live page directories (`makeLivePageSource`)
 * and frozen preview/publication snapshots (`makeSnapshotPageSource`).
 *
 * `makeLivePageSource` holds a scoped `HeldActivation` ref, `RevisionCache`,
 * `TailStore`, `openWatchFeed`-driven change buses, and `RcRef`-managed
 * `SubscriptionRef` SSE broadcasters that run only while tabs are connected.
 */
import {
  Clock,
  type Context,
  Effect,
  Equal,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Predicate,
  PubSub,
  RcRef,
  Ref,
  Result,
  Scope,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";
import type {
  ServedReading,
  ServedState,
  ServedViewResponse,
} from "../../browser/types/contract";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { RefusedError, localNowIso } from "../platform/refusals";
import {
  type ActivatedPageContext,
  type HeldActivation,
  withActivatedPage,
} from "../records/activation";
import { sourceHandedOver, workState } from "../records/activity";
import { type EventRecord, readEvents } from "../records/events";
import type { EventRefusedError } from "../records/findings";
import {
  type DuplicateEventIdError,
  withPageTransaction,
} from "../records/transaction";
import { type StoredData, readData } from "../source/data";
import { grantedFiles } from "../source/file-bindings";
import {
  type PayloadProvenance,
  payloadProvenance,
  readLayerRecord,
} from "../source/layer";
import { EMPTY_COMPOSED_REGISTRY } from "../source/registry";
import {
  type LoadedRevision,
  RevisionCache,
  latestRevision,
  listRevisions,
  revisionEvents,
  revisionWritten,
  stampedVersion,
  versionRevisions,
} from "../source/revisions";
import { DRAFTS_FILE, canonicalPath } from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import { StateHome } from "../storage/state-home";
import {
  type LiveFacts,
  PRESENCE_CACHE_TTL,
  Presence,
  presenceFingerprint,
} from "../agents/presence";
import { threadCounts } from "../records/activity";
import {
  DRAFTS_RECORD,
  type DraftsHostError,
  type DraftsReading,
  readDrafts,
} from "./drafts";
import { PageServices, type PreviewRecord } from "./service-record";
import {
  type PageListingPayload,
  compactActivity,
  pagesReading,
  questionRows,
  unreadThreadHeaders,
} from "./listing-publisher";
import { browserWords } from "./context";
import { joinReading, openWatchFeed, unleasedPageReadingMeta } from "./page-inputs";
import {
  type ExecutingArtifact,
  type ServingResource,
  ServingRuntime,
} from "./runtime";
import { buildServedReading, neededRevisions, servedView } from "./served-page";
import { makeTailStore } from "./tail";

export type PageSourceError =
  | RefusedError
  | DraftsHostError
  | RecordCorruptError
  | EventRefusedError
  | DuplicateEventIdError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError;

interface PageLayerInfo {
  readonly packages: ReadonlyArray<string>;
  readonly identity: string;
}

/** What one reading of the page starts from (`withMoment`). */
interface PageMoment extends Pick<
  ActivatedPageContext,
  "activation" | "activeReading"
> {
  readonly events: ReadonlyArray<EventRecord>;
  readonly files: string;
}

export interface DraftsSummary {
  readonly store: string;
  readonly version: number;
}

export interface NewsFrame {
  readonly event: "news" | "pages";
  readonly data: string;
}

interface NewsSubscription {
  readonly initial: Readonly<Record<string, string>>;
  readonly updates: Stream.Stream<NewsFrame, PageSourceError>;
}

export interface PageSource {
  readonly pageDir: string;
  readonly writable: boolean;
  readonly producer: PayloadProvenance;
  readonly dataResources: ReadonlyMap<string, ServingResource>;
  readonly boundFilePaths: ReadonlyMap<string, string>;
  readonly activeRevision: Effect.Effect<number | null, PageSourceError>;
  readonly revisionNames: Effect.Effect<ReadonlyMap<number, string>, PageSourceError>;
  readonly versionRevisionsMap: Effect.Effect<
    ReadonlyMap<number, number>,
    PageSourceError
  >;
  readonly stampedVersionFor: (
    revision: number,
  ) => Effect.Effect<number | null, PageSourceError>;
  readonly executingFor: (
    revision: number,
    preloadedEvents?: ReadonlyArray<EventRecord>,
  ) => Effect.Effect<ExecutingArtifact, PageSourceError>;
  readonly executingByIdentity: (
    identity: string,
  ) => Effect.Effect<ExecutingArtifact | undefined, PageSourceError>;
  readonly layerFor: (
    revision: number | null,
    preloadedEvents?: ReadonlyArray<EventRecord>,
  ) => Effect.Effect<PageLayerInfo, PageSourceError>;
  readonly events: Effect.Effect<ReadonlyArray<EventRecord>, PageSourceError>;
  readonly drafts: Effect.Effect<DraftsReading, PageSourceError>;
  readonly otherPages: Effect.Effect<
    ReadonlyArray<Readonly<Record<string, unknown>>>,
    PageSourceError
  >;
  readonly newsToken: Effect.Effect<string, PageSourceError>;
  readonly stateFor: (
    viewRevision: number | undefined,
  ) => Effect.Effect<ServedState, PageSourceError>;
  readonly formatStateDelivery: (
    state: Readonly<Record<string, unknown>>,
    options?: {
      readonly heldBasis?: string | undefined;
      readonly heldDataVersion?: string | undefined;
    },
  ) => Effect.Effect<Readonly<Record<string, unknown>>>;
  readonly viewComparison: (
    revision: number,
    throughSeq: number,
  ) => Effect.Effect<ServedViewResponse, PageSourceError>;
  readonly pageListing: Effect.Effect<
    {
      readonly listing: PageListingPayload;
      readonly reading: string;
      readonly live: LiveFacts;
    },
    PageSourceError
  >;
  readonly sampleInputs: (revision: number) => Effect.Effect<
    {
      readonly executing: ExecutingArtifact;
      readonly events: ReadonlyArray<EventRecord>;
      readonly data: StoredData;
    },
    PageSourceError
  >;
  /** Publish an immediate page/event change notification to all connected SSE subscribers (0 ms). */
  readonly notifyChanged: Effect.Effect<void>;
  /** Push a drafts update directly to all open SSE tabs with zero extra file reads. */
  readonly notifyDrafts: (drafts: DraftsSummary) => Effect.Effect<void>;
  /** Subscribe to the shared single-reading SSE news/pages broadcaster. */
  readonly subscribeNews: (options: {
    readonly includePages: boolean;
    readonly isSample: boolean;
  }) => Effect.Effect<NewsSubscription, PageSourceError, Scope.Scope>;
  /** Subscribe to page-directory change notifications (empty for static snapshots). */
  readonly watchChanges: Effect.Effect<Stream.Stream<void>, never, Scope.Scope>;
}

const revisionNamesMap = (
  events: ReadonlyArray<EventRecord>,
): ReadonlyMap<number, string> => {
  const out = new Map<number, string>();
  for (const [rev, ev] of revisionEvents(events)) {
    if (ev.activation !== undefined) out.set(rev, `${ev.activation}.html`);
  }
  return out;
};

const loadNeededRevisions = Effect.fnUntraced(function* (
  pageDir: string,
  cache: Context.Service.Shape<typeof RevisionCache>,
  events: ReadonlyArray<EventRecord>,
  revisionsToLoad: ReadonlyArray<number>,
  activeReading: LoadedRevision | null,
): Effect.fn.Return<
  Map<number, LoadedRevision>,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const loaded = new Map<number, LoadedRevision>();
  if (activeReading !== null) {
    loaded.set(activeReading.revision, activeReading);
  }
  for (const rev of revisionsToLoad) {
    if (loaded.has(rev)) continue;
    loaded.set(rev, yield* cache.load(pageDir, rev, events));
  }
  return loaded;
});

interface NewsSnapshot {
  readonly reading: string;
  readonly drafts: DraftsSummary;
  readonly data: string;
}

type FeedState<A> = Result.Result<A, PageSourceError> | null;

const makeNews = (reading: string, drafts: DraftsSummary): NewsSnapshot => {
  const summary = { store: drafts.store, version: drafts.version };
  return {
    reading,
    drafts: summary,
    data: JSON.stringify({ reading, drafts: summary }),
  };
};

const pagesJson = (listed: ReadonlyArray<Readonly<Record<string, unknown>>>): string =>
  JSON.stringify({ reading: pagesReading(listed), pages: listed });

const EMPTY_PAGES_JSON = pagesJson([]);

const setFeedIfChanged = <A>(
  ref: SubscriptionRef.SubscriptionRef<FeedState<A>>,
  next: A,
  dataOf: (a: A) => string,
): Effect.Effect<string> => {
  const nextData = dataOf(next);
  return SubscriptionRef.modifySome(ref, (cur) => [
    nextData,
    cur !== null && Result.isSuccess(cur) && dataOf(cur.success) === nextData
      ? Option.none()
      : Option.some(Result.succeed(next)),
  ]);
};

const updatesAfter = <A>(
  ref: SubscriptionRef.SubscriptionRef<FeedState<A>>,
  initialData: string,
  event: "news" | "pages",
  dataOf: (a: A) => string,
): Stream.Stream<NewsFrame, PageSourceError> =>
  Stream.concat(
    Stream.succeed(initialData),
    SubscriptionRef.changes(ref).pipe(
      Stream.filter((entry) => entry !== null),
      Stream.mapEffect((entry) =>
        Result.isFailure(entry)
          ? Effect.fail(entry.failure)
          : Effect.succeed(dataOf(entry.success)),
      ),
    ),
  ).pipe(
    Stream.changes,
    Stream.drop(1),
    Stream.map((data): NewsFrame => ({ event, data })),
  );

type LivePageSourceDeps =
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | StateHome
  | PageServices
  | ServingRuntime
  | RevisionCache
  | Presence;

export interface LivePageSourceOptions {
  readonly preview?: PreviewRecord | undefined;
  readonly publication?: ServedReading["publication"] | undefined;
  readonly producer?: PayloadProvenance | undefined;
  readonly release?: string | undefined;
}

/**
 * Construct a scoped live `PageSource` for `pageDir` with warm `HeldActivation`,
 * `RevisionCache`, `TailStore`, `openWatchFeed` change buses, and `RcRef`-managed
 * `SubscriptionRef` SSE broadcasters.
 */
export const makeLivePageSource = Effect.fn("pageSource.makeLivePageSource")(function* (
  pageDir: string,
  options: LivePageSourceOptions = {},
): Effect.fn.Return<
  PageSource,
  RefusedError | PlatformError.PlatformError,
  Scope.Scope | LivePageSourceDeps
> {
  const scope = yield* Scope.Scope;
  const pathService = yield* Path.Path;
  const stateHome = yield* StateHome;
  const pageServices = yield* PageServices;
  const runtime = yield* ServingRuntime;
  const revisionCache = yield* RevisionCache;
  const presence = yield* Presence;
  const provideAll = Effect.provideContext(yield* Effect.context<LivePageSourceDeps>());

  const canonicalDir = yield* canonicalPath(pageDir);
  const preview =
    options.preview ??
    (yield* pageServices
      .readPreview(canonicalDir)
      .pipe(Effect.orElseSucceed(() => undefined)));
  const producer =
    options.producer ??
    (yield* payloadProvenance().pipe(Effect.orElseSucceed(() => ({}))));

  const heldRef = yield* Ref.make<HeldActivation | null>(null);
  const tailStore = yield* makeTailStore();
  const pageChangeBus = yield* PubSub.sliding<void>(1);
  const draftsBus = yield* PubSub.sliding<void>(1);
  const dataTurn = yield* Semaphore.make(1);
  const draftsPath = pathService.join(canonicalDir, DRAFTS_FILE);

  const loadEvents = provideAll(readEvents(canonicalDir));
  const loadDrafts = provideAll(readDrafts(canonicalDir));
  const filesMeta = unleasedPageReadingMeta(canonicalDir, { canonical: true });
  type FilesMeta = Effect.Success<typeof filesMeta>;
  const lastFilesRef = yield* Ref.make<FilesMeta | null>(null);
  const activeNewsRef = yield* Ref.make<SubscriptionRef.SubscriptionRef<
    FeedState<NewsSnapshot>
  > | null>(null);

  const pageMoved = PubSub.publish(pageChangeBus, undefined).pipe(Effect.asVoid);

  const pageFeed = yield* openWatchFeed({
    pageDirs: [canonicalDir],
    onDrafts: PubSub.publish(draftsBus, undefined).pipe(Effect.asVoid),
  });
  yield* pageFeed
    .awaitChange()
    .pipe(Effect.andThen(pageMoved), Effect.forever, Effect.forkIn(scope));

  /**
   * Keep a reading's file token, and watch the files outside the page that it covers.
   * One can change between the reading and its watch, so a new watch calls for a look.
   */
  const keepFiles = (meta: FilesMeta) =>
    Effect.gen(function* () {
      const prev = yield* Ref.getAndSet(lastFilesRef, meta);
      if (!Equal.equals(meta.files, prev?.files ?? [])) {
        const current = yield* Ref.get(lastFilesRef);
        yield* pageFeed.sync({
          pageDirs: [canonicalDir],
          files: current?.files ?? meta.files,
        });
        yield* pageMoved;
      }
      return meta.reading;
    });

  const newsToken: Effect.Effect<string, PageSourceError> = provideAll(
    Effect.gen(function* () {
      const files = yield* keepFiles(yield* filesMeta);
      const pres = yield* presence.presenceReading(canonicalDir, files);
      return joinReading(files, pres);
    }),
  );

  // Presence-only refresh for quiet 2s heartbeats when no page file changed. Bound files
  // are read again, since the watch misses an edit made before it is set, and every one
  // after the file's folder is replaced, as by a branch switch.
  const heartbeatNewsToken: Effect.Effect<string, PageSourceError> = provideAll(
    Effect.gen(function* () {
      const last = yield* Ref.get(lastFilesRef);
      if (last === null || last.binds) return yield* newsToken;
      const pres = yield* presence.presenceReading(canonicalDir, last.reading);
      return joinReading(last.reading, pres);
    }),
  );

  const updateNews = (
    ref: SubscriptionRef.SubscriptionRef<FeedState<NewsSnapshot>>,
    update: (cur: NewsSnapshot) => NewsSnapshot | null,
  ): Effect.Effect<void> =>
    SubscriptionRef.updateSome(ref, (cur) => {
      if (cur === null || Result.isFailure(cur)) return Option.none();
      const next = update(cur.success);
      return next === null || next.data === cur.success.data
        ? Option.none()
        : Option.some(Result.succeed(next));
    });

  const pushDrafts = (
    ref: SubscriptionRef.SubscriptionRef<FeedState<NewsSnapshot>>,
    drafts: DraftsSummary,
  ) =>
    updateNews(ref, (cur) =>
      cur.drafts.store === drafts.store && cur.drafts.version === drafts.version
        ? null
        : makeNews(cur.reading, drafts),
    );

  const notifyDrafts = (drafts: DraftsSummary): Effect.Effect<void> =>
    Ref.get(activeNewsRef).pipe(
      Effect.flatMap((ref) => (ref !== null ? pushDrafts(ref, drafts) : Effect.void)),
    );

  // Shared single-reading SSE broadcasters: lazily started on first subscriber and
  // torn down by `RcRef` when the last disconnects (zero idle I/O or listings watch).
  const newsBroadcaster = yield* RcRef.make({
    acquire: Effect.gen(function* () {
      const pageSub = yield* PubSub.subscribe(pageChangeBus);
      const draftsSub = yield* PubSub.subscribe(draftsBus);
      const ref = yield* SubscriptionRef.make<FeedState<NewsSnapshot>>(null);
      yield* Effect.acquireRelease(Ref.set(activeNewsRef, ref), () =>
        Ref.set(activeNewsRef, null),
      );

      const lock = yield* Semaphore.make(1);
      const refreshPage = Effect.all([newsToken, loadDrafts]).pipe(
        Effect.flatMap(([reading, drafts]) =>
          setFeedIfChanged(ref, makeNews(reading, drafts), (s) => s.data),
        ),
      );
      const refresh = lock.withPermits(1)(refreshPage);

      const handleTrigger = (trigger: "page" | "drafts" | "heartbeat") =>
        lock
          .withPermits(1)(
            trigger === "page"
              ? refreshPage.pipe(Effect.asVoid)
              : trigger === "drafts"
                ? Effect.gen(function* () {
                    const cur = yield* SubscriptionRef.get(ref);
                    const existing = yield* provideAll(DRAFTS_RECORD.read(draftsPath));
                    if (
                      existing !== undefined &&
                      cur !== null &&
                      Result.isSuccess(cur) &&
                      existing.store === cur.success.drafts.store &&
                      existing.version === cur.success.drafts.version
                    ) {
                      return;
                    }
                    if (cur === null || Result.isFailure(cur)) {
                      yield* refreshPage;
                    } else {
                      yield* pushDrafts(ref, yield* loadDrafts);
                    }
                  })
                : Effect.gen(function* () {
                    const cur = yield* SubscriptionRef.get(ref);
                    if (cur === null || Result.isFailure(cur)) {
                      yield* refreshPage;
                      return;
                    }
                    const reading = yield* heartbeatNewsToken;
                    yield* updateNews(ref, (latest) =>
                      makeNews(reading, latest.drafts),
                    );
                  }),
          )
          .pipe(Effect.catch((error) => SubscriptionRef.set(ref, Result.fail(error))));

      const triggers = Stream.merge(
        Stream.merge(
          Stream.fromSubscription(pageSub).pipe(Stream.as("page" as const)),
          Stream.fromSubscription(draftsSub).pipe(Stream.as("drafts" as const)),
        ),
        Stream.tick(PRESENCE_CACHE_TTL).pipe(
          Stream.drop(1),
          Stream.as("heartbeat" as const),
        ),
      );
      yield* triggers.pipe(Stream.runForEach(handleTrigger), Effect.forkScoped);

      return { ref, refresh };
    }),
  });

  const pagesBroadcaster = yield* RcRef.make({
    acquire: Effect.gen(function* () {
      const listingsFeed = yield* openWatchFeed({
        extraDirs: [stateHome.pageListingsDir],
      });
      const ref = yield* SubscriptionRef.make<FeedState<string>>(null);
      const lock = yield* Semaphore.make(1);
      const refresh = lock.withPermits(1)(
        provideAll(presence.otherPages(canonicalDir)).pipe(
          Effect.map(pagesJson),
          Effect.tap((data) => setFeedIfChanged(ref, data, (s) => s)),
        ),
      );
      yield* listingsFeed.awaitChange(PRESENCE_CACHE_TTL).pipe(
        Effect.andThen(
          refresh.pipe(
            Effect.asVoid,
            Effect.catch((error) => SubscriptionRef.set(ref, Result.fail(error))),
          ),
        ),
        Effect.forever,
        Effect.forkScoped,
      );
      return { ref, refresh };
    }),
  });

  const executingFor = (
    revision: number,
    preloadedEvents?: ReadonlyArray<EventRecord>,
  ): Effect.Effect<ExecutingArtifact, PageSourceError> =>
    provideAll(
      Effect.gen(function* () {
        const events = preloadedEvents ?? (yield* readEvents(canonicalDir));
        const loaded = yield* revisionCache.load(canonicalDir, revision, events);
        return yield* runtime.executing(loaded.artifact, canonicalDir);
      }),
    );

  const executingByIdentity = (
    identity: string,
  ): Effect.Effect<ExecutingArtifact | undefined, PageSourceError> =>
    provideAll(
      Effect.gen(function* () {
        const cached = yield* runtime.executingByIdentity(canonicalDir, identity);
        if (cached !== undefined) return cached;
        const events = yield* readEvents(canonicalDir);
        const revs = [...listRevisions(events)].sort((a, b) => b - a);
        for (const rev of revs) {
          const exec = yield* executingFor(rev, events).pipe(
            Effect.catchTag("RefusedError", () => Effect.undefined),
          );
          if (exec !== undefined && exec.identity === identity) {
            return exec;
          }
        }
        return undefined;
      }),
    );

  const layerFor = (
    revision: number | null,
    preloadedEvents?: ReadonlyArray<EventRecord>,
  ): Effect.Effect<PageLayerInfo, PageSourceError> =>
    provideAll(
      Effect.gen(function* () {
        if (revision !== null) {
          const exec = yield* executingFor(revision, preloadedEvents);
          return {
            packages: exec.artifact.packages,
            identity: exec.layerIdentity,
          };
        }
        const layerRec = yield* readLayerRecord(canonicalDir);
        const packages = layerRec?.packages ?? [];
        return yield* runtime.layerMetadata(canonicalDir, packages);
      }),
    );

  /**
   * Activate the saved source, then take the reading's token and the log together under
   * the log's lock, and read the rest of the page once it is free, so that a send never
   * waits on a reading. What moves after the token was taken moves the next one, and the
   * tab reads the page again.
   */
  const withMoment = <A, E extends PageSourceError>(
    use: (
      moment: PageMoment,
    ) => Effect.Effect<A, E, Exclude<LivePageSourceDeps, FileLock>>,
  ): Effect.Effect<A, PageSourceError> =>
    provideAll(
      Effect.gen(function* () {
        const held = yield* Ref.get(heldRef);
        const { nextHeld, files, moment } = yield* withActivatedPage(
          canonicalDir,
          (ctx) =>
            Effect.map(filesMeta, (files) => ({
              nextHeld: ctx.held,
              files,
              moment: {
                events: ctx.tx.events,
                activation: ctx.activation,
                activeReading: ctx.activeReading,
              },
            })),
          { held: held ?? undefined },
        );
        yield* Ref.set(heldRef, nextHeld);
        return yield* use({ ...moment, files: yield* keepFiles(files) });
      }),
    );

  /** Shared base reading assembly reused by `stateFor` and `pageListing`. */
  const readBaseReading = (
    { events, activation, activeReading, files }: PageMoment,
    viewRevision: number | undefined,
  ) =>
    Effect.gen(function* () {
      const allRevs = new Set(listRevisions(events));
      const activeRev = activation.revision;
      const shown =
        activeRev === null
          ? null
          : viewRevision !== undefined && allRevs.has(viewRevision)
            ? viewRevision
            : activeRev;
      const wanted = neededRevisions(events, activeRev, {
        viewRevision: shown,
        publication: options.publication,
      });
      const loadedRevs = yield* loadNeededRevisions(
        canonicalDir,
        revisionCache,
        events,
        wanted,
        activeReading,
      );
      const activeLoaded =
        activeRev !== null ? (loadedRevs.get(activeRev) ?? null) : null;
      const now = yield* localNowIso;
      const present = yield* presence.presence(canonicalDir, events);
      const work = workState(
        canonicalDir,
        events,
        activeLoaded?.reading ?? null,
        activeRev,
        present,
        now,
      );
      return {
        files,
        events,
        allRevs,
        activeRev,
        shown,
        loadedRevs,
        activeLoaded,
        now,
        present,
        work,
      };
    });

  const stateFor = (
    viewRevision: number | undefined,
  ): Effect.Effect<ServedState, PageSourceError> =>
    withMoment((moment) =>
      Effect.gen(function* () {
        const base = yield* readBaseReading(moment, viewRevision);
        let sourceError: string | null = null;
        if (moment.activation.error !== null) {
          const savedNs = yield* revisionWritten(canonicalDir);
          if (sourceHandedOver(base.present, base.work.turn, savedNs)) {
            sourceError = browserWords(moment.activation.error, canonicalDir);
          }
        }
        const shownExec =
          base.shown !== null
            ? yield* runtime.executing(
                base.loadedRevs.get(base.shown)!.artifact,
                canonicalDir,
              )
            : null;
        const layerInfo =
          shownExec !== null
            ? {
                packages: shownExec.artifact.packages,
                identity: shownExec.layerIdentity,
              }
            : yield* layerFor(null);
        const activeRegistry =
          base.activeLoaded !== null
            ? base.shown === base.activeRev && shownExec !== null
              ? shownExec.registry
              : (yield* runtime.executing(base.activeLoaded.artifact, canonicalDir))
                  .registry
            : EMPTY_COMPOSED_REGISTRY;
        // A tab orders its data by `taken` (`acceptData`), so readings of it take turns.
        const { data, filesMap, taken } = yield* dataTurn.withPermits(1)(
          Effect.gen(function* () {
            return {
              data: yield* readData(canonicalDir, activeRegistry),
              filesMap: yield* grantedFiles(canonicalDir),
              taken: (yield* Clock.currentTimeMillis) / 1000,
            };
          }),
        );

        const reading = buildServedReading({
          now: base.now,
          taken,
          activeRevision: base.activeRev,
          events: base.events,
          allRevisions: base.allRevs,
          revisions: base.loadedRevs,
          work: base.work,
          data,
          files: filesMap,
          presence: base.present,
          preview,
          publication: options.publication,
          sourceError,
          viewRevision: base.shown,
        });
        const stateReading = joinReading(base.files, presenceFingerprint(base.present));
        return {
          layer: { ...layerInfo, producer },
          ...reading,
          reading: stateReading,
          ...(options.release !== undefined ? { release: options.release } : {}),
        };
      }),
    );

  const viewComparison = (
    revision: number,
    throughSeq: number,
  ): Effect.Effect<ServedViewResponse, PageSourceError> =>
    withMoment(({ events, activation }) =>
      Effect.gen(function* () {
        const allRevs = new Set(listRevisions(events));
        if (activation.revision === null) {
          return yield* new RefusedError({
            reason: `no active revision in ${canonicalDir}`,
          });
        }
        if (!allRevs.has(revision)) {
          return yield* new RefusedError({
            reason: `unknown view revision r${revision}`,
          });
        }
        const loaded = yield* revisionCache.load(canonicalDir, revision, events);
        return yield* servedView(loaded.reading, events, revision, throughSeq);
      }),
    );

  const pageListing = withMoment((moment) =>
    Effect.gen(function* () {
      const base = yield* readBaseReading(moment, undefined);
      const served = buildServedReading({
        now: base.now,
        taken: 0,
        activeRevision: base.activeRev,
        events: base.events,
        allRevisions: base.allRevs,
        revisions: base.loadedRevs,
        work: base.work,
        data: { version: "", sources: {} },
        files: {},
        presence: base.present,
        preview,
        publication: options.publication,
      });
      const view =
        served.browser !== null && base.activeRev !== null
          ? served.browser.views[String(base.activeRev)]
          : undefined;
      const threads = view?.thread.threads ?? [];
      const title =
        base.activeLoaded?.reading.document.title || pathService.basename(canonicalDir);
      const listing: PageListingPayload = {
        title,
        claim_session: base.present.claim_session,
        session_name: base.present.session_name,
        session_cwd: base.present.session_cwd,
        agent: base.present.agent,
        activity: compactActivity(served.activity),
        questions:
          preview === undefined && view !== undefined ? questionRows(view) : [],
        threads: threadCounts(threads),
        unread_threads: unreadThreadHeaders(threads),
      };
      const live: LiveFacts = {
        listening: base.present.listening,
        unanswered_wake: base.present.unanswered_wake,
        session_alive: base.present.session_alive,
        live_turn: base.present.live_turn,
        session_name: base.present.session_name,
        input_wakes: base.present.input_wakes,
      };
      return { listing, reading: base.files, live };
    }),
  );

  const sampleInputs = (revision: number) =>
    provideAll(
      withPageTransaction(canonicalDir, {}, (tx) =>
        Effect.gen(function* () {
          const loaded = yield* revisionCache.load(canonicalDir, revision, tx.events);
          const exec = yield* runtime.executing(loaded.artifact, canonicalDir);
          const data = yield* readData(canonicalDir, exec.registry);
          return { executing: exec, events: tx.events, data };
        }),
      ),
    );

  return {
    pageDir: canonicalDir,
    writable: true,
    producer,
    dataResources: new Map(),
    boundFilePaths: new Map(),
    activeRevision: loadEvents.pipe(Effect.map(latestRevision)),
    revisionNames: loadEvents.pipe(Effect.map(revisionNamesMap)),
    versionRevisionsMap: loadEvents.pipe(Effect.map(versionRevisions)),
    stampedVersionFor: (rev) =>
      loadEvents.pipe(Effect.map((events) => stampedVersion(events, rev))),
    executingFor,
    executingByIdentity,
    layerFor,
    events: loadEvents,
    drafts: loadDrafts,
    otherPages: provideAll(presence.otherPages(canonicalDir)),
    newsToken,
    stateFor,
    formatStateDelivery: (state, opts) =>
      tailStore.formatDelivery(state, { ...opts, remember: true }),
    viewComparison,
    pageListing,
    sampleInputs,
    // Until another tab hears that a draft was sent, typing there goes into it, so
    // that news doesn't wait on the page's reading. Only push early when the drafts
    // summary itself moved so unchanged sends never broadcast a stale reading.
    notifyChanged: Ref.get(activeNewsRef).pipe(
      Effect.flatMap((ref) =>
        ref === null
          ? Effect.void
          : loadDrafts.pipe(
              Effect.flatMap((drafts) => pushDrafts(ref, drafts)),
              Effect.catch((error) => SubscriptionRef.set(ref, Result.fail(error))),
            ),
      ),
      Effect.andThen(pageMoved),
    ),
    notifyDrafts,
    subscribeNews: ({ includePages, isSample }) =>
      Effect.gen(function* () {
        const wantPages = includePages && !isSample;
        const [news, pages] = yield* Effect.all(
          [
            RcRef.get(newsBroadcaster).pipe(
              Effect.flatMap((b) =>
                b.refresh.pipe(Effect.map((data) => ({ ref: b.ref, data }))),
              ),
            ),
            wantPages
              ? RcRef.get(pagesBroadcaster).pipe(
                  Effect.flatMap((b) =>
                    b.refresh.pipe(Effect.map((data) => ({ ref: b.ref, data }))),
                  ),
                )
              : Effect.undefined,
          ],
          { concurrency: "unbounded" },
        );
        const initial: Record<string, string> = { news: news.data };
        const newsUpdates = updatesAfter(news.ref, news.data, "news", (s) => s.data);
        if (includePages) initial["pages"] = pages?.data ?? EMPTY_PAGES_JSON;
        return {
          initial,
          updates:
            pages !== undefined
              ? Stream.merge(
                  newsUpdates,
                  updatesAfter(pages.ref, pages.data, "pages", (s) => s),
                )
              : newsUpdates,
        };
      }),
    watchChanges: PubSub.subscribe(pageChangeBus).pipe(
      Effect.map((pageSub) => Stream.fromSubscription(pageSub)),
    ),
  };
});

export interface SnapshotSourceInput {
  readonly pageDir: string;
  readonly producer?: PayloadProvenance | undefined;
  readonly activeRevision: number | null;
  readonly revisionNames: ReadonlyMap<number, string>;
  readonly versionRevisions: ReadonlyMap<number, number>;
  readonly stampedVersions: ReadonlyMap<number, number>;
  readonly reading: string;
  readonly candidate: ExecutingArtifact;
  readonly drafts: DraftsReading;
  readonly events: ReadonlyArray<EventRecord>;
  readonly data: StoredData;
  readonly dataResources: ReadonlyMap<string, ServingResource>;
  readonly boundFilePaths: ReadonlyMap<string, string>;
  readonly artifactFor: (
    revision: number,
  ) => Effect.Effect<ExecutingArtifact, RefusedError>;
  readonly stateFor: (
    viewRevision: number | undefined,
  ) => Effect.Effect<ServedState, RefusedError>;
  readonly viewComparison: (
    revision: number,
    throughSeq: number,
  ) => Effect.Effect<ServedViewResponse, RefusedError>;
}

/**
 * Construct a read-only `PageSource` from a frozen `SnapshotSourceInput`
 * (used by `mode: "preview"`, `mode: "publication"`, and export snapshots).
 */
export const makeSnapshotPageSource = (snapshot: SnapshotSourceInput): PageSource => ({
  pageDir: snapshot.pageDir,
  writable: false,
  producer: snapshot.producer ?? {},
  dataResources: snapshot.dataResources,
  boundFilePaths: snapshot.boundFilePaths,
  activeRevision: Effect.succeed(snapshot.activeRevision),
  revisionNames: Effect.succeed(snapshot.revisionNames),
  versionRevisionsMap: Effect.succeed(snapshot.versionRevisions),
  stampedVersionFor: (rev) => Effect.succeed(snapshot.stampedVersions.get(rev) ?? null),
  executingFor: (rev) => snapshot.artifactFor(rev),
  executingByIdentity: (identity) =>
    Effect.gen(function* () {
      if (snapshot.candidate.identity === identity) return snapshot.candidate;
      const revs = [...snapshot.revisionNames.keys()].sort((a, b) => b - a);
      for (const rev of revs) {
        const res = yield* snapshot.artifactFor(rev).pipe(Effect.result);
        if (res._tag === "Success" && res.success.identity === identity) {
          return res.success;
        }
      }
      return undefined;
    }),
  layerFor: (rev) =>
    rev !== null
      ? snapshot.artifactFor(rev).pipe(
          Effect.map((exec) => ({
            packages: exec.artifact.packages,
            identity: exec.layerIdentity,
          })),
        )
      : Effect.succeed({
          packages: snapshot.candidate.artifact.packages,
          identity: snapshot.candidate.layerIdentity,
        }),
  events: Effect.succeed(snapshot.events),
  drafts: Effect.succeed(snapshot.drafts),
  otherPages: Effect.succeed([]),
  newsToken: Effect.succeed(snapshot.reading),
  stateFor: (viewRevision) => snapshot.stateFor(viewRevision),
  formatStateDelivery: (state, opts) => {
    const heldDataVersion = opts?.heldDataVersion;
    if (
      heldDataVersion !== undefined &&
      Predicate.isObject(state["data"]) &&
      state["data"]["version"] === heldDataVersion
    ) {
      return Effect.succeed({ ...state, data: { version: heldDataVersion } });
    }
    return Effect.succeed(state);
  },
  viewComparison: (rev, throughSeq) => snapshot.viewComparison(rev, throughSeq),
  pageListing: Effect.fail(
    new RefusedError({ reason: "snapshots do not publish page listings" }),
  ),
  sampleInputs: (rev) =>
    snapshot.artifactFor(rev).pipe(
      Effect.map((exec) => ({
        executing: exec,
        events: snapshot.events,
        data: snapshot.data,
      })),
    ),
  notifyChanged: Effect.void,
  notifyDrafts: () => Effect.void,
  subscribeNews: ({ includePages }) =>
    Effect.succeed({
      initial: {
        news: makeNews(snapshot.reading, snapshot.drafts).data,
        ...(includePages ? { pages: EMPTY_PAGES_JSON } : {}),
      },
      updates: Stream.empty,
    }),
  watchChanges: Effect.succeed(Stream.empty),
});
