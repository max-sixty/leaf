/**
 * Transport-neutral `PageSource` unifying live page directories (`makeLivePageSource`)
 * and frozen preview/publication snapshots (`makeSnapshotPageSource`).
 *
 * `makeLivePageSource` holds a scoped `HeldActivation` ref, `RevisionCache`,
 * bounded package-stamped execution `Cache`, `TailStore`, and `PubSub`-backed
 * change feeds fed by `openWatchFeed`.
 */
import {
  Clock,
  type Context,
  Effect,
  Equal,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  PubSub,
  Queue,
  Ref,
  Scope,
  Semaphore,
  Stream,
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
  /** The token of what the listing says alone (`listingReading`, page-inputs.ts). */
  readonly listed: string;
}

export interface DraftsSummary {
  readonly store: string;
  readonly version: number;
}

export type NewsPushEvent =
  | {
      readonly _tag: "frame";
      readonly event: "news" | "pages";
      readonly data: string;
    }
  | {
      readonly _tag: "error";
      readonly error: PageSourceError;
    };

interface NewsSubscription {
  readonly initial: Readonly<Record<string, string>>;
  readonly updates: Stream.Stream<NewsPushEvent>;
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

export interface LivePageSourceOptions {
  readonly preview?: PreviewRecord | undefined;
  readonly publication?: ServedReading["publication"] | undefined;
  readonly producer?: PayloadProvenance | undefined;
  readonly release?: string | undefined;
}

/**
 * Construct a scoped live `PageSource` for `pageDir` with warm `HeldActivation`,
 * `RevisionCache`, package-stamped execution `Cache`, `TailStore`, and scoped
 * `openWatchFeed` + `PubSub` change feeds.
 */
export const makeLivePageSource = Effect.fn("pageSource.makeLivePageSource")(function* (
  pageDir: string,
  options: LivePageSourceOptions = {},
): Effect.fn.Return<
  PageSource,
  RefusedError | PlatformError.PlatformError,
  | Scope.Scope
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | StateHome
  | PageServices
  | ServingRuntime
  | RevisionCache
  | Presence
> {
  const scope = yield* Scope.Scope;
  const pathService = yield* Path.Path;
  const stateHome = yield* StateHome;
  const pageServices = yield* PageServices;
  const runtime = yield* ServingRuntime;
  const revisionCache = yield* RevisionCache;
  const presence = yield* Presence;
  const deps = yield* Effect.context<
    | FileSystem.FileSystem
    | Path.Path
    | FileLock
    | StateHome
    | PageServices
    | ServingRuntime
    | RevisionCache
    | Presence
  >();
  const provideAll = <A, E>(
    eff: Effect.Effect<
      A,
      E,
      | FileSystem.FileSystem
      | Path.Path
      | FileLock
      | StateHome
      | PageServices
      | ServingRuntime
      | RevisionCache
      | Presence
    >,
  ): Effect.Effect<A, E> => Effect.provideContext(eff, deps);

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
  const dataTurn = yield* Semaphore.make(1);

  // Shared single-reading SSE broadcaster (zero disk I/O while `newsSubs === 0`).
  const newsBus = yield* PubSub.sliding<NewsPushEvent>(8);
  const pagesBus = yield* PubSub.sliding<NewsPushEvent>(4);
  const pageTriggerQueue = yield* Queue.sliding<void>(1);
  const draftsTriggerQueue = yield* Queue.sliding<void>(1);
  const listingsTriggerQueue = yield* Queue.sliding<void>(1);
  const draftsPath = pathService.join(canonicalDir, DRAFTS_FILE);

  let newsSubs = 0;
  let pagesSubs = 0;
  let lastFilesToken: string | null = null;
  let watchedFiles: ReadonlyArray<string> = [];
  let lastReading: string | null = null;
  let lastDrafts: DraftsSummary | null = null;
  let lastNewsJson: string | null = null;
  let lastPagesJson: string | null = null;

  const watched = {
    pageDirs: [canonicalDir],
    extraDirs: [stateHome.claimsHome, stateHome.sessionsDir],
  };

  const filesMeta = unleasedPageReadingMeta(canonicalDir, { canonical: true });

  /** Keep a reading's file token, and watch the files the page binds. */
  const keepFiles = (meta: Effect.Success<typeof filesMeta>) =>
    Effect.gen(function* () {
      if (!Equal.equals(meta.boundFiles, watchedFiles)) {
        watchedFiles = meta.boundFiles;
        yield* pageFeed.sync({ ...watched, files: watchedFiles });
      }
      lastFilesToken = meta.reading;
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
      if (lastFilesToken === null || watchedFiles.length > 0) {
        return yield* newsToken;
      }
      const pres = yield* presence.presenceReading(canonicalDir, lastFilesToken);
      return joinReading(lastFilesToken, pres);
    }),
  );

  const publishNewsIfChanged = (
    reading: string,
    drafts: DraftsSummary,
  ): Effect.Effect<void> => {
    const data = JSON.stringify({ reading, drafts });
    if (data === lastNewsJson) return Effect.void;
    lastNewsJson = data;
    return PubSub.publish(newsBus, {
      _tag: "frame",
      event: "news",
      data,
    }).pipe(Effect.asVoid);
  };

  const publishPagesIfChanged = (
    listed: ReadonlyArray<Readonly<Record<string, unknown>>>,
  ): Effect.Effect<void> => {
    const data = JSON.stringify({ reading: pagesReading(listed), pages: listed });
    if (data === lastPagesJson) return Effect.void;
    lastPagesJson = data;
    return PubSub.publish(pagesBus, {
      _tag: "frame",
      event: "pages",
      data,
    }).pipe(Effect.asVoid);
  };

  const broadcastNewsError = (error: PageSourceError): Effect.Effect<void> => {
    lastNewsJson = null;
    return PubSub.publish(newsBus, { _tag: "error", error }).pipe(Effect.asVoid);
  };

  const broadcastPagesError = (error: PageSourceError): Effect.Effect<void> => {
    lastPagesJson = null;
    return PubSub.publish(pagesBus, { _tag: "error", error }).pipe(Effect.asVoid);
  };

  const notifyDrafts = (drafts: DraftsSummary): Effect.Effect<void> =>
    Effect.suspend(() => {
      const summary: DraftsSummary = { store: drafts.store, version: drafts.version };
      lastDrafts = summary;
      if (newsSubs > 0 && lastReading !== null) {
        return publishNewsIfChanged(lastReading, summary);
      }
      return Effect.void;
    });

  const refreshPageNews = Effect.gen(function* () {
    const [reading, drafts] = yield* Effect.all([
      newsToken,
      provideAll(readDrafts(canonicalDir)),
    ]);
    const summary: DraftsSummary = { store: drafts.store, version: drafts.version };
    lastReading = reading;
    lastDrafts = summary;
    yield* publishNewsIfChanged(reading, summary);
  }).pipe(Effect.catch(broadcastNewsError));

  const refreshDraftsFromWatch = Effect.gen(function* () {
    const existing = yield* provideAll(DRAFTS_RECORD.read(draftsPath));
    if (
      existing !== undefined &&
      lastDrafts !== null &&
      existing.store === lastDrafts.store &&
      existing.version === lastDrafts.version
    ) {
      return;
    }
    const drafts = yield* provideAll(readDrafts(canonicalDir));
    const summary: DraftsSummary = { store: drafts.store, version: drafts.version };
    lastDrafts = summary;
    const reading = lastReading ?? (yield* newsToken);
    lastReading = reading;
    yield* publishNewsIfChanged(reading, summary);
  }).pipe(Effect.catch(broadcastNewsError));

  const refreshListings = Effect.gen(function* () {
    const listed = yield* provideAll(presence.otherPages(canonicalDir));
    yield* publishPagesIfChanged(listed);
  }).pipe(Effect.catch(broadcastPagesError));

  const pageFeed = yield* openWatchFeed({
    ...watched,
    onDrafts: Queue.offer(draftsTriggerQueue, undefined).pipe(Effect.asVoid),
  });
  yield* Effect.forever(
    pageFeed
      .awaitChange()
      .pipe(
        Effect.andThen(PubSub.publish(pageChangeBus, undefined)),
        Effect.andThen(Queue.offer(pageTriggerQueue, undefined)),
      ),
  ).pipe(Effect.forkIn(scope));

  const listingsFeed = yield* openWatchFeed({
    extraDirs: [stateHome.pageListingsDir],
  });
  yield* Effect.forever(
    listingsFeed
      .awaitChange()
      .pipe(Effect.andThen(Queue.offer(listingsTriggerQueue, undefined))),
  ).pipe(Effect.forkIn(scope));

  yield* Effect.forever(
    Queue.take(pageTriggerQueue).pipe(
      Effect.andThen(
        Effect.suspend(() => (newsSubs > 0 ? refreshPageNews : Effect.void)),
      ),
    ),
  ).pipe(Effect.forkIn(scope));

  yield* Effect.forever(
    Queue.take(draftsTriggerQueue).pipe(
      Effect.andThen(
        Effect.suspend(() => (newsSubs > 0 ? refreshDraftsFromWatch : Effect.void)),
      ),
    ),
  ).pipe(Effect.forkIn(scope));

  yield* Effect.forever(
    Queue.take(listingsTriggerQueue).pipe(
      Effect.andThen(
        Effect.suspend(() => (pagesSubs > 0 ? refreshListings : Effect.void)),
      ),
    ),
  ).pipe(Effect.forkIn(scope));

  yield* Effect.forever(
    Effect.sleep(PRESENCE_CACHE_TTL).pipe(
      Effect.andThen(
        Effect.suspend(() =>
          Effect.gen(function* () {
            if (newsSubs > 0) {
              const reading = yield* heartbeatNewsToken.pipe(
                Effect.tapError(broadcastNewsError),
                Effect.option,
              );
              if (reading._tag === "Some") {
                lastReading = reading.value;
                const drafts =
                  lastDrafts ??
                  (yield* provideAll(readDrafts(canonicalDir)).pipe(
                    Effect.map((d): DraftsSummary => ({
                      store: d.store,
                      version: d.version,
                    })),
                    Effect.tapError(broadcastNewsError),
                    Effect.option,
                    Effect.map((opt) => (opt._tag === "Some" ? opt.value : null)),
                  ));
                if (drafts !== null) {
                  lastDrafts = drafts;
                  yield* publishNewsIfChanged(reading.value, drafts);
                }
              }
            }
            if (pagesSubs > 0) {
              yield* refreshListings;
            }
          }),
        ),
      ),
    ),
  ).pipe(Effect.forkIn(scope));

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
    ) => Effect.Effect<
      A,
      E,
      | FileSystem.FileSystem
      | Path.Path
      | StateHome
      | PageServices
      | ServingRuntime
      | RevisionCache
      | Presence
    >,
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
        const { listed } = files;
        return yield* use({ ...moment, files: yield* keepFiles(files), listed });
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
      return { listing, reading: moment.listed, live };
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
    activeRevision: provideAll(
      readEvents(canonicalDir).pipe(Effect.map(latestRevision)),
    ),
    revisionNames: provideAll(
      readEvents(canonicalDir).pipe(Effect.map(revisionNamesMap)),
    ),
    versionRevisionsMap: provideAll(
      readEvents(canonicalDir).pipe(Effect.map(versionRevisions)),
    ),
    stampedVersionFor: (rev) =>
      provideAll(
        readEvents(canonicalDir).pipe(
          Effect.map((events) => stampedVersion(events, rev)),
        ),
      ),
    executingFor,
    executingByIdentity,
    layerFor,
    events: provideAll(readEvents(canonicalDir)),
    drafts: provideAll(readDrafts(canonicalDir)),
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
    // summary itself moved so unchanged sends never broadcast a stale `lastReading`.
    notifyChanged: Effect.suspend(() =>
      newsSubs > 0
        ? provideAll(readDrafts(canonicalDir)).pipe(
            Effect.flatMap((drafts) =>
              lastDrafts !== null &&
              drafts.store === lastDrafts.store &&
              drafts.version === lastDrafts.version
                ? Effect.void
                : notifyDrafts(drafts),
            ),
            Effect.catch(broadcastNewsError),
          )
        : Effect.void,
    ).pipe(
      Effect.andThen(PubSub.publish(pageChangeBus, undefined)),
      Effect.andThen(Queue.offer(pageTriggerQueue, undefined)),
      Effect.asVoid,
    ),
    notifyDrafts,
    subscribeNews: ({ includePages, isSample }) =>
      Effect.gen(function* () {
        const wantPages = includePages && !isSample;
        const newsSub = yield* PubSub.subscribe(newsBus);
        const pagesSub = wantPages ? yield* PubSub.subscribe(pagesBus) : undefined;
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            newsSubs += 1;
            if (wantPages) pagesSubs += 1;
          }),
          () =>
            Effect.sync(() => {
              newsSubs = Math.max(0, newsSubs - 1);
              if (newsSubs === 0) {
                lastNewsJson = null;
                lastReading = null;
                lastDrafts = null;
              }
              if (wantPages) {
                pagesSubs = Math.max(0, pagesSubs - 1);
                if (pagesSubs === 0) lastPagesJson = null;
              }
            }),
        );
        const [reading, drafts] = yield* Effect.all([
          newsToken,
          provideAll(readDrafts(canonicalDir)),
        ]);
        const summary: DraftsSummary = { store: drafts.store, version: drafts.version };
        // Seed baseline only when uninitialized; never mutate broadcaster dedupe
        // state (`lastNewsJson` / `lastPagesJson`) from a new subscriber's read
        // so updates owed to earlier subscribers are never suppressed.
        if (lastReading === null) lastReading = reading;
        if (lastDrafts === null) lastDrafts = summary;
        const newsData = JSON.stringify({ reading, drafts: summary });
        const initial: Record<string, string> = { news: newsData };
        if (includePages) {
          const listed = isSample
            ? []
            : yield* provideAll(presence.otherPages(canonicalDir));
          const pagesData = JSON.stringify({
            reading: pagesReading(listed),
            pages: listed,
          });
          initial["pages"] = pagesData;
        }
        const updates =
          pagesSub !== undefined
            ? Stream.merge(
                Stream.fromSubscription(newsSub),
                Stream.fromSubscription(pagesSub),
              )
            : Stream.fromSubscription(newsSub);
        return { initial, updates };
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
        news: JSON.stringify({
          reading: snapshot.reading,
          drafts: { store: snapshot.drafts.store, version: snapshot.drafts.version },
        }),
        ...(includePages
          ? { pages: JSON.stringify({ reading: pagesReading([]), pages: [] }) }
          : {}),
      },
      updates: Stream.empty,
    }),
  watchChanges: Effect.succeed(Stream.empty),
});
