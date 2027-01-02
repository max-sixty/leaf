/**
 * Transport-neutral `PageSource`, which a live page directory (`makeLivePageSource`) and
 * a frozen preview or publication (`capturePageSnapshot`) both provide.
 *
 * `makeLivePageSource` holds a scoped `HeldActivation` ref, `RevisionCache`,
 * `DeltaStore`, `openWatchFeed`-driven change buses, and `RcRef`-managed
 * `SubscriptionRef` SSE broadcasters that run only while tabs are connected.
 */
import {
  Clock,
  Context,
  Effect,
  Equal,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  PubSub,
  RcRef,
  Ref,
  Result,
  Scope,
  Semaphore,
  Stream,
  SubscriptionRef,
  SynchronizedRef,
  Tracer,
} from "effect";
import { threadCounts } from "../../browser/runtime/shared/thread-readings";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import {
  RefusedError,
  localNowIso,
  type RecordCorruptError,
} from "../platform/refusals";
import {
  type ActivatedPageContext,
  type HeldActivation,
  sourceStamp,
  withActivatedPage,
} from "../records/activation";
import { sourceHandedOff, workState } from "../records/activity";
import { type EventRecord, readEvents } from "../records/events";
import { valuesAt } from "../records/page-data";
import { viewedAt } from "../records/reader";
import { withPageTransaction } from "../records/transaction";
import { type StoredData, readData } from "../source/data";
import { grantedFiles } from "../source/file-bindings";
import { readLayerRecord } from "../source/layer";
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
import { canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";
import {
  type LiveFacts,
  PRESENCE_CACHE_TTL,
  Presence,
  presenceFingerprint,
} from "../agents/presence";
import type { ResolvedClaim } from "../agents/schemas";
import { type DraftsHostError, type DraftsReading, readDrafts } from "./drafts";
import type { ServedReading, ServedState, ServedViewResponse } from "./served-state";
import { PageServices, type PreviewRecord } from "./service-record";
import {
  type PageListingPayload,
  compactActivity,
  pagesFingerprint,
  questionRows,
  unreadThreadHeaders,
} from "./listing-publisher";
import { browserWords } from "./context";
import {
  IDLE_LOOK_INTERVAL,
  joinFingerprint,
  openWatchFeed,
  unleasedPageFingerprintMeta,
} from "./page-inputs";
import {
  type ExecutingArtifact,
  type ServingResource,
  ServingRuntime,
} from "./runtime";
import {
  buildServedReading,
  neededRevisions,
  servedView,
  valuesMoment,
} from "./served-page";
import { makeDeltaStore } from "./delta";

export type PageSourceError =
  | RefusedError
  | DraftsHostError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError;

interface PageLayerInfo {
  readonly packages: ReadonlyArray<string>;
  readonly identity: string;
}

/** What one reading of the page starts from (`withMoment`). */
interface PageMoment extends Pick<ActivatedPageContext, "activation"> {
  readonly events: ReadonlyArray<EventRecord>;
  readonly files: string;
}

export interface DraftsSummary {
  readonly store: string;
  readonly version: number;
}

export interface StreamFrame {
  readonly event: "freshness" | "pages";
  readonly data: string;
}

export interface PageSource {
  readonly pageDir: string;
  readonly writable: boolean;
  /** Whether the page's requests may read the files bound to it. */
  readonly readsFiles: boolean;
  readonly dataResources: ReadonlyMap<string, ServingResource>;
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
  readonly otherPage: (
    pageKey: string,
  ) => Effect.Effect<Readonly<Record<string, unknown>> | undefined, PageSourceError>;
  readonly freshnessToken: Effect.Effect<string, PageSourceError>;
  readonly stateFor: (
    viewRevision: number | undefined,
  ) => Effect.Effect<ServedState, PageSourceError>;
  readonly formatStateDelivery: (
    state: Readonly<Record<string, unknown>>,
    options?: {
      readonly stateKey?: string | undefined;
      readonly heldDataVersion?: string | undefined;
    },
  ) => Effect.Effect<Readonly<Record<string, unknown>>>;
  readonly viewComparison: (
    revision: number,
    throughSeq?: number,
  ) => Effect.Effect<ServedViewResponse, PageSourceError>;
  readonly pageListing: Effect.Effect<
    {
      readonly listing: PageListingPayload;
      readonly active: LoadedRevision | null;
      readonly reading?: string | undefined;
      readonly claim?: ResolvedClaim | null | undefined;
      readonly live?: LiveFacts | undefined;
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
  /** Subscribe to the shared single-reading SSE freshness/pages broadcaster. */
  readonly subscribeStream: (options: {
    readonly includePages: boolean;
    readonly isSample: boolean;
  }) => Stream.Stream<StreamFrame, PageSourceError>;
  /** Subscribe to page-directory change notifications (empty for static snapshots). */
  readonly watchChanges: Effect.Effect<Stream.Stream<void>, never, Scope.Scope>;
}

export const revisionNamesMap = (
  events: ReadonlyArray<EventRecord>,
): ReadonlyMap<number, string> => {
  const out = new Map<number, string>();
  for (const [rev, ev] of revisionEvents(events)) {
    if (ev.activation !== undefined) out.set(rev, `${ev.activation}.html`);
  }
  return out;
};

/** The revisions and work that a state of the page is built from. */
export const readBase = Effect.fnUntraced(function* <E, R>(from: {
  readonly pageDir: string;
  readonly events: ReadonlyArray<EventRecord>;
  readonly allRevs: ReadonlySet<number>;
  readonly activeRev: number | null;
  readonly viewRevision: number | undefined;
  readonly publication: ServedReading["publication"] | undefined;
  readonly present: Effect.Success<ReturnType<Presence["Service"]["presence"]>>;
  readonly now: string;
  readonly load: (revision: number) => Effect.Effect<LoadedRevision, E, R>;
}) {
  const { allRevs, activeRev, viewRevision, events } = from;
  const shown =
    activeRev !== null && viewRevision !== undefined && allRevs.has(viewRevision)
      ? viewRevision
      : activeRev;
  const wanted = neededRevisions(events, activeRev, {
    viewRevision: shown,
    publication: from.publication,
  });
  const loadedRevs = new Map<number, LoadedRevision>();
  for (const rev of wanted) loadedRevs.set(rev, yield* from.load(rev));
  const activeLoaded = activeRev !== null ? (loadedRevs.get(activeRev) ?? null) : null;
  const work = workState(
    from.pageDir,
    events,
    activeLoaded?.reading ?? null,
    activeRev,
    from.present,
    from.now,
  );
  return { shown, loadedRevs, activeLoaded, work };
});

interface FreshnessSnapshot {
  readonly reading: string;
  readonly drafts: DraftsSummary;
}

type FeedState<A> = Result.Result<A, PageSourceError> | null;

const draftsSummary = (drafts: DraftsSummary): DraftsSummary => ({
  store: drafts.store,
  version: drafts.version,
});

const freshnessJson = (reading: string, drafts: DraftsSummary): string =>
  JSON.stringify({ reading, drafts: draftsSummary(drafts) });

/** The one reading of a frozen page's stream. */
export const frozenStream =
  (reading: string, drafts: DraftsSummary): PageSource["subscribeStream"] =>
  ({ includePages }) =>
    Stream.fromIterable<StreamFrame>([
      { event: "freshness", data: freshnessJson(reading, drafts) },
      ...(includePages ? [{ event: "pages" as const, data: EMPTY_PAGES_JSON }] : []),
    ]);

const pagesJson = (listed: ReadonlyArray<Readonly<Record<string, unknown>>>): string =>
  JSON.stringify({ reading: pagesFingerprint(listed), pages: listed });

const EMPTY_PAGES_JSON = pagesJson([]);

const feedStream = <A>(
  ref: SubscriptionRef.SubscriptionRef<FeedState<A>>,
  toFrame: (value: A) => StreamFrame,
): Stream.Stream<StreamFrame, PageSourceError> =>
  SubscriptionRef.changes(ref).pipe(
    Stream.filter((entry) => entry !== null),
    Stream.changes,
    Stream.mapEffect((entry) =>
      Result.isFailure(entry)
        ? Effect.fail(entry.failure)
        : Effect.succeed(toFrame(entry.success)),
    ),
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
}

/** Construct a scoped live `PageSource` for `pageDir`. */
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
  const provideAll = Effect.provideContext(
    Context.omit(
      Scope.Scope,
      Tracer.ParentSpan,
    )(yield* Effect.context<LivePageSourceDeps>()),
  );

  const canonicalDir = yield* canonicalPath(pageDir);
  const preview =
    options.preview ??
    (yield* pageServices
      .readPreview(canonicalDir)
      .pipe(Effect.orElseSucceed(() => undefined)));
  const producer = yield* runtime.producer;

  const heldRef = yield* SynchronizedRef.make<HeldActivation | null>(null);
  const tailStore = makeDeltaStore();
  const pageChangeBus = yield* PubSub.sliding<void>(1);
  const draftsBus = yield* PubSub.sliding<void>(1);
  const dataTurn = yield* Semaphore.make(1);
  let last = 0; // when the last answer was taken, in ms

  const loadEvents = provideAll(readEvents(canonicalDir));
  const loadDrafts = provideAll(readDrafts(canonicalDir));
  const filesMeta = unleasedPageFingerprintMeta(canonicalDir, {
    canonical: true,
  });
  type FilesMeta = Effect.Success<typeof filesMeta>;
  const lastFilesRef = yield* Ref.make<FilesMeta | null>(null);

  const pageMoved = PubSub.publish(pageChangeBus, undefined).pipe(Effect.asVoid);

  const pageFeed = yield* openWatchFeed({
    pageDirs: [canonicalDir],
    onDrafts: PubSub.publish(draftsBus, undefined).pipe(Effect.asVoid),
    lookEvery: IDLE_LOOK_INTERVAL,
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
        yield* pageFeed.sync({ pageDirs: [canonicalDir], files: meta.files });
        yield* pageMoved;
      }
      return meta.reading;
    });

  const freshnessToken: Effect.Effect<string, PageSourceError> = provideAll(
    Effect.gen(function* () {
      const files = yield* keepFiles(yield* filesMeta);
      const pres = yield* presence.presenceReading(canonicalDir, files);
      return joinFingerprint(files, pres);
    }),
  );

  // Presence-only refresh for quiet 2s heartbeats when no page file changed. Bound files
  // are read again, since the watch misses an edit made before it is set, and every one
  // after the file's folder is replaced, as by a branch switch.
  const heartbeatFreshnessToken: Effect.Effect<string, PageSourceError> = provideAll(
    Effect.gen(function* () {
      const last = yield* Ref.get(lastFilesRef);
      if (last === null || last.binds) return yield* freshnessToken;
      const pres = yield* presence.presenceReading(canonicalDir, last.reading);
      return joinFingerprint(last.reading, pres);
    }),
  );

  const freshnessRef = yield* SubscriptionRef.make<FeedState<FreshnessSnapshot>>(null);
  const pagesRef = yield* SubscriptionRef.make<FeedState<string>>(null);
  const freshnessLock = yield* Semaphore.make(1);

  const readFreshness = Effect.all([freshnessToken, loadDrafts]).pipe(
    Effect.flatMap(([reading, drafts]) =>
      SubscriptionRef.set(
        freshnessRef,
        Result.succeed({ reading, drafts: draftsSummary(drafts) }),
      ),
    ),
  );
  const refreshFreshness = freshnessLock.withPermits(1)(readFreshness);

  const refreshPages = provideAll(presence.otherPages(canonicalDir)).pipe(
    Effect.flatMap((listed) =>
      SubscriptionRef.set(pagesRef, Result.succeed(pagesJson(listed))),
    ),
  );

  const updateFreshness = (
    update: (cur: FreshnessSnapshot) => FreshnessSnapshot,
  ): Effect.Effect<void> =>
    SubscriptionRef.updateSome(freshnessRef, (cur) =>
      cur !== null && Result.isSuccess(cur)
        ? Option.some(Result.succeed(update(cur.success)))
        : Option.none(),
    );

  const notifyDrafts = (drafts: DraftsSummary): Effect.Effect<void> =>
    updateFreshness((cur) => ({
      reading: cur.reading,
      drafts: draftsSummary(drafts),
    }));

  // Shared single-reading SSE pumps: lazily started on first subscriber and torn down
  // by `RcRef` when the last disconnects (zero idle I/O or `page-listings` watch).
  const freshnessPump = yield* RcRef.make({
    acquire: Effect.gen(function* () {
      const pageSub = yield* PubSub.subscribe(pageChangeBus);
      const draftsSub = yield* PubSub.subscribe(draftsBus);

      const handleTrigger = (trigger: "page" | "drafts" | "heartbeat") =>
        freshnessLock
          .withPermits(1)(
            trigger === "page"
              ? readFreshness
              : trigger === "drafts"
                ? loadDrafts.pipe(Effect.flatMap(notifyDrafts))
                : heartbeatFreshnessToken.pipe(
                    Effect.flatMap((reading) =>
                      updateFreshness((cur) => ({
                        reading,
                        drafts: cur.drafts,
                      })),
                    ),
                  ),
          )
          .pipe(
            Effect.catch((error) =>
              SubscriptionRef.set(freshnessRef, Result.fail(error)),
            ),
          );

      yield* Stream.merge(
        Stream.merge(
          Stream.fromSubscription(pageSub).pipe(Stream.as("page" as const)),
          Stream.fromSubscription(draftsSub).pipe(Stream.as("drafts" as const)),
        ),
        Stream.tick(PRESENCE_CACHE_TTL).pipe(
          Stream.drop(1),
          // A tab is open, so an event the watch missed is looked for as often.
          Stream.tap(() => pageFeed.look),
          Stream.as("heartbeat" as const),
        ),
      ).pipe(Stream.runForEach(handleTrigger), Effect.forkScoped);
    }),
  });

  const pagesPump = yield* RcRef.make({
    acquire: Effect.gen(function* () {
      const listingsFeed = yield* openWatchFeed({
        extraDirs: [stateHome.pageListingsDir],
      });
      yield* listingsFeed
        .awaitChange(PRESENCE_CACHE_TTL)
        .pipe(
          Effect.andThen(
            refreshPages.pipe(
              Effect.catch((error) =>
                SubscriptionRef.set(pagesRef, Result.fail(error)),
              ),
            ),
          ),
          Effect.forever,
          Effect.forkScoped,
        );
    }),
  });

  const executingFor = Effect.fnUntraced(function* (
    revision: number,
    preloadedEvents?: ReadonlyArray<EventRecord>,
  ) {
    const events = preloadedEvents ?? (yield* readEvents(canonicalDir));
    const loaded = yield* revisionCache.load(canonicalDir, revision, events);
    return yield* runtime.executing(loaded.artifact, canonicalDir);
  }, provideAll);

  const executingByIdentity = Effect.fnUntraced(function* (identity: string) {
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
  }, provideAll);

  const layerFor = Effect.fnUntraced(function* (
    revision: number | null,
    preloadedEvents?: ReadonlyArray<EventRecord>,
  ): Effect.fn.Return<PageLayerInfo, PageSourceError, LivePageSourceDeps> {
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
  }, provideAll);

  /**
   * Activate the saved source, then take the reading's token and the log together under
   * the log's lock, and read the rest of the page once it is free, so that a send never
   * waits on a reading. What moves after the token was taken moves the next one, and the
   * tab reads the page again. The token can cover a source saved after the activation,
   * which would tell the tab that it has that save. So the answer then goes under a token
   * the stream never names, and the tab reads again.
   */
  const withMoment = <A, E extends PageSourceError>(
    use: (
      moment: PageMoment,
    ) => Effect.Effect<A, E, Exclude<LivePageSourceDeps, FileLock>>,
  ): Effect.Effect<A, PageSourceError> =>
    provideAll(
      Effect.gen(function* () {
        const { files, activated, moment } = yield* SynchronizedRef.modifyEffect(
          heldRef,
          (held) =>
            withActivatedPage(
              canonicalDir,
              ({ activation, held, stamp, tx: { events } }) =>
                Effect.gen(function* () {
                  const files = yield* filesMeta;
                  const activated = (yield* sourceStamp(canonicalDir)) === stamp;
                  return [{ files, activated, moment: { events, activation } }, held];
                }),
              { held: held ?? undefined },
            ),
        );
        const token = yield* keepFiles(files);
        return yield* use({
          ...moment,
          files: activated ? token : `${token}-unread`,
        });
      }),
    );

  /** Shared base reading assembly reused by `stateFor` and `pageListing`. */
  const readBaseReading = (
    { events, activation, files }: PageMoment,
    viewRevision: number | undefined,
  ) =>
    Effect.gen(function* () {
      const allRevs = new Set(listRevisions(events));
      const activeRev = activation.revision;
      const now = yield* localNowIso;
      const {
        presence: present,
        claim,
        live,
      } = yield* presence.presenceFacts(canonicalDir, events);
      const base = yield* readBase({
        pageDir: canonicalDir,
        events,
        allRevs,
        activeRev,
        viewRevision,
        publication: options.publication,
        present,
        now,
        load: (rev) => revisionCache.load(canonicalDir, rev, events),
      });
      return {
        files,
        events,
        allRevs,
        activeRev,
        now,
        present,
        claim,
        live,
        ...base,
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
          if (sourceHandedOff(base.present, base.work.turn, savedNs)) {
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
        const taking = yield* dataTurn.withPermits(1)(
          Effect.gen(function* () {
            return {
              data: yield* readData(canonicalDir, activeRegistry),
              files: yield* grantedFiles(canonicalDir),
              taken: (last = Math.max(last + 1, yield* Clock.currentTimeMillis)) / 1000,
            };
          }),
        );

        const reading = buildServedReading({
          ...taking,
          now: base.now,
          activeRevision: base.activeRev,
          events: base.events,
          allRevisions: base.allRevs,
          revisions: base.loadedRevs,
          work: base.work,
          presence: base.present,
          preview,
          publication: options.publication,
          sourceError,
          viewRevision: base.shown,
        });
        const stateReading = joinFingerprint(
          base.files,
          presenceFingerprint(base.present),
        );
        return {
          layer: { ...layerInfo, producer },
          ...reading,
          reading: stateReading,
        };
      }),
    );

  const viewComparison = (
    revision: number,
    throughSeq?: number,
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
        const moment = valuesMoment(events, revision, throughSeq);
        return {
          ...servedView(loaded.reading, events, revision, throughSeq),
          ...(moment ? { values: yield* valuesAt(canonicalDir, moment) } : {}),
        };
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
        turn: base.present.turn,
        agent: base.present.agent,
        opened: (yield* viewedAt(canonicalDir)) !== null,
        activity: compactActivity(served.activity),
        questions:
          preview === undefined && view !== undefined
            ? questionRows(view, base.work.durable)
            : [],
        threads: threadCounts(threads),
        unread_threads: unreadThreadHeaders(threads),
      };
      return {
        listing,
        active: base.activeLoaded,
        reading: moment.files,
        claim: base.claim,
        live: base.live,
      };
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
    readsFiles: true,
    dataResources: new Map(),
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
    otherPage: (pageKey) => provideAll(presence.otherPage(canonicalDir, pageKey)),
    freshnessToken,
    stateFor,
    formatStateDelivery: (state, opts) =>
      Effect.sync(() => tailStore.formatDelivery(state, opts)),
    viewComparison,
    pageListing,
    sampleInputs,
    // Until another tab hears that a draft was sent, typing there goes into it, so
    // that draft freshness doesn't wait on the page's reading. Only push early when the drafts
    // summary itself moved so unchanged sends never broadcast a stale reading.
    notifyChanged: SubscriptionRef.get(freshnessRef).pipe(
      Effect.flatMap((cur) =>
        cur !== null && Result.isSuccess(cur)
          ? loadDrafts.pipe(
              Effect.flatMap(notifyDrafts),
              Effect.catch((error) =>
                SubscriptionRef.set(freshnessRef, Result.fail(error)),
              ),
            )
          : Effect.void,
      ),
      Effect.andThen(pageMoved),
    ),
    notifyDrafts,
    subscribeStream: ({ includePages, isSample }) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const wantPages = includePages && !isSample;
          yield* Effect.all(
            [
              RcRef.get(freshnessPump).pipe(Effect.andThen(refreshFreshness)),
              wantPages
                ? RcRef.get(pagesPump).pipe(Effect.andThen(refreshPages))
                : Effect.void,
            ],
            { concurrency: "unbounded" },
          );
          const freshnessStream = feedStream(freshnessRef, (s) => ({
            event: "freshness",
            data: freshnessJson(s.reading, s.drafts),
          }));
          if (!includePages) return freshnessStream;
          const pagesStream: Stream.Stream<StreamFrame, PageSourceError> = isSample
            ? Stream.succeed({ event: "pages", data: EMPTY_PAGES_JSON })
            : feedStream(pagesRef, (data) => ({ event: "pages", data }));
          return Stream.merge(freshnessStream, pagesStream);
        }),
      ),
    watchChanges: PubSub.subscribe(pageChangeBus).pipe(
      Effect.map((pageSub) => Stream.fromSubscription(pageSub)),
    ),
  };
});
