/**
 * Transport-neutral `PageSource` unifying live page directories (`makeLivePageSource`)
 * and frozen preview/export snapshots (`makeSnapshotPageSource`)
 *.
 *
 * `LivePageSource` holds a scoped `HeldActivation` ref, `RevisionCache`,
 * `TailStore`, per-execution artifact cache, and a `PubSub` change bus backed by
 * subscriber-gated `FileSystem.watch` + fast 20 ms stat-polling so in-process
 * mutations fan out in 0 ms and cross-process CLI appends wake SSE tabs in
 * `< 50 ms` even if Bun FSEvents exhausts on macOS.
 */
import {
  Clock,
  type Context,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  PubSub,
  Ref,
  Scope,
  Stream,
} from "effect";
import type {
  ServedReading,
  ServedState,
  ServedViewResponse,
} from "../../browser/types/contract";
import { FileLock } from "../platform/file-lock";
import { RefusedError, localNowIso } from "../platform/refusals";
import {
  type HeldActivation,
  withActivatedPage,
} from "../records/activation";
import { sourceHandedOver, workState } from "../records/activity";
import {
  type EventRecord,
  readEvents,
} from "../records/events";
import { pageReading as foldPageReading } from "../records/projection";
import { withPageTransaction } from "../records/transaction";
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
  type RevisionArtifact,
  latestRevision,
  listRevisions,
  revisionEvents,
  revisionWritten,
  stampedVersion,
  versionRevisions,
} from "../source/revisions";
import { canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { type DraftsReading, readDrafts } from "./drafts";
import { type PreviewMetadata, readPreviewMetadata } from "./lifetime";
import {
  type PageListingPayload,
  compactActivity,
  otherPages as readOtherPages,
  questionRows,
  threadCounts,
  unreadThreadHeaders,
} from "./listing-publisher";
import {
  joinReading,
  unleasedPageReading,
} from "./page-inputs";
import {
  type ExecutingArtifact,
  type ServingResource,
  ServingRuntime,
} from "./runtime";
import {
  browserDocument,
  buildServedReading,
  neededRevisions,
} from "./served-page";
import {
  type LivePresenceFacts,
  PresenceProvider,
  presenceFingerprint,
} from "./services";
import { makeTailStore } from "./tail";

const STAT_POLL_MS = 20;

interface PageLayerInfo {
  readonly packages: ReadonlyArray<string>;
  readonly identity: string;
}

export interface PageSource {
  readonly pageDir: string;
  readonly writable: boolean;
  readonly dataResources: ReadonlyMap<string, ServingResource>;
  readonly boundFilePaths: ReadonlyMap<string, string>;
  readonly activeRevision: Effect.Effect<number | null, unknown>;
  readonly revisionNames: Effect.Effect<ReadonlyMap<number, string>, unknown>;
  readonly versionRevisionsMap: Effect.Effect<
    ReadonlyMap<number, number>,
    unknown
  >;
  readonly stampedVersionFor: (
    revision: number,
  ) => Effect.Effect<number | null, unknown>;
  readonly executingFor: (
    revision: number,
  ) => Effect.Effect<ExecutingArtifact, unknown>;
  readonly executingByIdentity: (
    identity: string,
  ) => Effect.Effect<ExecutingArtifact | undefined, unknown>;
  readonly layerFor: (
    revision: number | null,
  ) => Effect.Effect<PageLayerInfo, unknown>;
  readonly events: Effect.Effect<ReadonlyArray<EventRecord>, unknown>;
  readonly drafts: Effect.Effect<DraftsReading, unknown>;
  readonly dataSnapshot: Effect.Effect<StoredData, unknown>;
  readonly otherPages: Effect.Effect<
    ReadonlyArray<Readonly<Record<string, unknown>>>,
    unknown
  >;
  readonly newsToken: Effect.Effect<string, unknown>;
  readonly stateFor: (
    viewRevision: number | undefined,
  ) => Effect.Effect<ServedState, unknown>;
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
  ) => Effect.Effect<ServedViewResponse, unknown>;
  readonly pageListing: Effect.Effect<
    {
      readonly listing: PageListingPayload;
      readonly reading: string;
      readonly live: LivePresenceFacts;
    },
    unknown
  >;
  readonly sampleInputs: (revision: number) => Effect.Effect<
    {
      readonly executing: ExecutingArtifact;
      readonly events: ReadonlyArray<EventRecord>;
      readonly data: StoredData;
    },
    unknown
  >;
  /** Publish an immediate change notification to all connected SSE subscribers (0 ms). */
  readonly notifyChanged: Effect.Effect<void>;
  /** Subscribe to change notifications (returns a scoped Stream; empty for static snapshots). */
  readonly watchChanges: (
    includePages: boolean,
  ) => Effect.Effect<Stream.Stream<void>, never, Scope.Scope>;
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
  readonly preview?: PreviewMetadata | undefined;
  readonly publication?: ServedReading["publication"] | undefined;
  readonly producer?: PayloadProvenance | undefined;
}

/**
 * Construct a scoped live `PageSource` for `pageDir` with warm `HeldActivation`,
 * `RevisionCache`, execution-identity memoization, `TailStore`, and hybrid
 * `PubSub` + `FileSystem.watch` + fast 20 ms stat-polling for cross-process wakes.
 */
export const makeLivePageSource = Effect.fn("pageSource.makeLivePageSource")(
  function* (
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
    | ServingRuntime
    | RevisionCache
    | PresenceProvider
  > {
    const scope = yield* Scope.Scope;
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const fileLock = yield* FileLock;
    const stateHome = yield* StateHome;
    const runtime = yield* ServingRuntime;
    const revisionCache = yield* RevisionCache;
    const presenceProvider = yield* PresenceProvider;

    const canonicalDir = yield* canonicalPath(pageDir);
    const preview =
      options.preview ??
      (yield* readPreviewMetadata(canonicalDir).pipe(
        Effect.orElseSucceed(() => undefined),
      ));
    const producer =
      options.producer ??
      (yield* payloadProvenance().pipe(Effect.orElseSucceed(() => ({}))));

    const heldRef = yield* Ref.make<HeldActivation | null>(null);
    const execByKeyRef = yield* Ref.make(new Map<string, ExecutingArtifact>());
    const execByIdRef = yield* Ref.make(new Map<string, ExecutingArtifact>());
    const tailStore = yield* makeTailStore();

    // PubSub for immediate in-process change notifications (0 ms fanout) +
    // subscriber-gated watcher/stat-poll for cross-process mutations (< 50 ms).
    const changeBus = yield* PubSub.sliding<void>(16);
    const subscriberCountRef = yield* Ref.make(0);
    const pagesWatchCountRef = yield* Ref.make(0);
    const watcherFiberRef = yield* Ref.make<Fiber.Fiber<void, never> | null>(
      null,
    );

    const provideAll = <A, E>(
      eff: Effect.Effect<
        A,
        E,
        | FileSystem.FileSystem
        | Path.Path
        | FileLock
        | StateHome
        | ServingRuntime
        | RevisionCache
        | PresenceProvider
      >,
    ): Effect.Effect<A, E> =>
      eff.pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, pathService),
        Effect.provideService(FileLock, fileLock),
        Effect.provideService(StateHome, stateHome),
        Effect.provideService(ServingRuntime, runtime),
        Effect.provideService(RevisionCache, revisionCache),
        Effect.provideService(PresenceProvider, presenceProvider),
      );

    const computeChangeFingerprint = (includePages: boolean) =>
      provideAll(
        Effect.gen(function* () {
          const files = yield* unleasedPageReading(canonicalDir).pipe(
            Effect.orElseSucceed(() => ""),
          );
          const drafts = yield* readDrafts(canonicalDir).pipe(
            Effect.map((d) => `${d.store}:${d.version}`),
            Effect.orElseSucceed(() => ""),
          );
          if (!includePages) return `${files}|${drafts}`;
          const listingsDir = stateHome.pageListingsDir;
          const entries = yield* fs
           .readDirectory(listingsDir)
           .pipe(Effect.orElseSucceed(() => [] as Array<string>));
          entries.sort();
          const mtimes: Array<string> = [];
          for (const name of entries) {
            const st = yield* fs
             .stat(pathService.join(listingsDir, name))
             .pipe(Effect.orElseSucceed(() => undefined));
            mtimes.push(
              `${name}:${st?.size ?? 0}:${st?.mtime._tag === "Some" ? st.mtime.value.getTime() : 0}`,
            );
          }
          return `${files}|${drafts}|${mtimes.join(",")}`;
        }),
      );

    const startWatcherLoop = Effect.gen(function* () {
      const watchScope = yield* Scope.make();
      // Best-effort native FS watch (never fails the server if macOS FSEvents exhausts).
      const nativeWatch = Stream.runForEach(
        fs.watch(canonicalDir),
        () => PubSub.publish(changeBus, undefined).pipe(Effect.asVoid),
      ).pipe(Effect.ignore);
      yield* Effect.forkIn(nativeWatch, watchScope);

      const pollLoop = Effect.gen(function* () {
        let lastFp = yield* computeChangeFingerprint(
          (yield* Ref.get(pagesWatchCountRef)) > 0,
        );
        while (true) {
          yield* Effect.sleep(Duration.millis(STAT_POLL_MS));
          const watchPages = (yield* Ref.get(pagesWatchCountRef)) > 0;
          const nextFp = yield* computeChangeFingerprint(watchPages);
          if (nextFp !== lastFp) {
            lastFp = nextFp;
            yield* PubSub.publish(changeBus, undefined);
          }
        }
      });

      const pollFiber = yield* Effect.forkIn(pollLoop, watchScope);
      return yield* Effect.forkIn(
        Fiber.await(pollFiber).pipe(
          Effect.ensuring(
            Scope.close(watchScope, Exit.void).pipe(Effect.ignore),
          ),
          Effect.asVoid,
        ),
        scope,
      );
    });

    const ensureWatcher = Effect.gen(function* () {
      const count = yield* Ref.updateAndGet(subscriberCountRef, (n) => n + 1);
      if (count === 1) {
        const existing = yield* Ref.get(watcherFiberRef);
        if (existing === null) {
          const fiber = yield* startWatcherLoop;
          yield* Ref.set(watcherFiberRef, fiber);
        }
      }
    });

    const releaseWatcher = Effect.gen(function* () {
      const count = yield* Ref.updateAndGet(subscriberCountRef, (n) =>
        Math.max(0, n - 1),
      );
      if (count === 0) {
        const fiber = yield* Ref.getAndSet(watcherFiberRef, null);
        if (fiber !== null) {
          yield* Fiber.interrupt(fiber).pipe(Effect.ignore);
        }
      }
    });

    yield* Scope.addFinalizer(
      scope,
      Effect.gen(function* () {
        const fiber = yield* Ref.getAndSet(watcherFiberRef, null);
        if (fiber !== null) yield* Fiber.interrupt(fiber).pipe(Effect.ignore);
      }),
    );

    const executingForArtifact = (
      revision: number,
      artifact: RevisionArtifact,
      doc?: LoadedRevision["reading"]["document"],
    ): Effect.Effect<ExecutingArtifact, RefusedError | PlatformError.PlatformError> =>
      provideAll(
        Effect.gen(function* () {
          const cacheKey = `${revision}:${artifact.digest}`;
          const cached = (yield* Ref.get(execByKeyRef)).get(cacheKey);
          if (cached !== undefined) return cached;
          const exec = yield* runtime.executing(
            artifact,
            canonicalDir,
            doc !== undefined ? undefined : undefined,
          );
          yield* Ref.update(execByKeyRef, (m) => {
            const next = new Map(m);
            next.set(cacheKey, exec);
            return next;
          });
          yield* Ref.update(execByIdRef, (m) => {
            const next = new Map(m);
            next.set(exec.identity, exec);
            return next;
          });
          return exec;
        }),
      );

    const executingFor = (revision: number) =>
      provideAll(
        Effect.gen(function* () {
          const events = yield* readEvents(canonicalDir);
          const loaded = yield* revisionCache.load(canonicalDir, revision, events);
          return yield* executingForArtifact(
            revision,
            loaded.artifact,
            loaded.reading.document,
          );
        }),
      );

    const executingByIdentity = (identity: string) =>
      provideAll(
        Effect.gen(function* () {
          const cached = (yield* Ref.get(execByIdRef)).get(identity);
          if (cached !== undefined) return cached;
          const events = yield* readEvents(canonicalDir);
          const revs = [...listRevisions(events)].sort((a, b) => b - a);
          for (const rev of revs) {
            const exec = yield* executingFor(rev).pipe(
              Effect.orElseSucceed(() => undefined),
            );
            if (exec !== undefined && exec.identity === identity) {
              return exec;
            }
          }
          return undefined;
        }),
      );

    const layerFor = (revision: number | null) =>
      provideAll(
        Effect.gen(function* () {
          if (revision !== null) {
            const exec = yield* executingFor(revision);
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

    const stateFor = (viewRevision: number | undefined) =>
      provideAll(
        Effect.gen(function* () {
          const held = yield* Ref.get(heldRef);
          const startedMs = yield* Clock.currentTimeMillis;

          const { state, nextHeld } = yield* withActivatedPage(
            canonicalDir,
            (ctx) =>
              Effect.gen(function* () {
                const files = yield* unleasedPageReading(canonicalDir);
                const events = ctx.tx.events;
                const allRevs = new Set(listRevisions(events));
                const activeRev = ctx.activation.revision;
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
                  ctx.activeReading,
                );

                const activeLoaded =
                  activeRev !== null ? (loadedRevs.get(activeRev) ?? null) : null;
                const activeReading = activeLoaded?.reading ?? null;

                const now = yield* localNowIso;
                const present = yield* presenceProvider.readPresence(
                  canonicalDir,
                  events,
                );
                const work = workState(
                  canonicalDir,
                  events,
                  activeReading,
                  activeRev,
                  present,
                  now,
                );

                let sourceError: string | null = null;
                if (ctx.activation.error !== null) {
                  const savedNs = yield* revisionWritten(canonicalDir);
                  if (sourceHandedOver(present, work.turn, savedNs)) {
                    sourceError = ctx.activation.error;
                  }
                }

                const shownExec =
                  shown !== null
                    ? yield* executingForArtifact(
                        shown,
                        loadedRevs.get(shown)!.artifact,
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
                  activeLoaded !== null
                    ? (yield* executingForArtifact(
                        activeLoaded.revision,
                        activeLoaded.artifact,
                      )).registry
                    : EMPTY_COMPOSED_REGISTRY;
                const data = yield* readData(canonicalDir, activeRegistry);
                const filesMap = yield* grantedFiles(canonicalDir);
                const taken = Math.max(
                  0,
                  (yield* Clock.currentTimeMillis) - startedMs,
                );

                const reading = buildServedReading({
                  now,
                  taken,
                  activeRevision: activeRev,
                  events,
                  allRevisions: allRevs,
                  revisions: loadedRevs,
                  work,
                  data,
                  files: filesMap,
                  presence: present,
                  preview,
                  publication: options.publication,
                  sourceError,
                  viewRevision: shown,
                });

                const servedState: ServedState = {
                  layer: {...layerInfo, producer },
                 ...reading,
                  reading: joinReading(files, presenceFingerprint(present)),
                };
                return {
                  state: servedState,
                  nextHeld: ctx.held,
                };
              }),
            { held: held ?? undefined },
          );

          yield* Ref.set(heldRef, nextHeld);
          return state;
        }),
      );

    const viewComparison = (revision: number, throughSeq: number) =>
      provideAll(
        Effect.gen(function* () {
          const held = yield* Ref.get(heldRef);
          const { response, nextHeld } = yield* withActivatedPage(
            canonicalDir,
            (ctx) =>
              Effect.gen(function* () {
                const events = ctx.tx.events;
                const allRevs = new Set(listRevisions(events));
                if (ctx.activation.revision === null) {
                  return yield* new RefusedError({
                    reason: `no active revision in ${canonicalDir}`,
                  });
                }
                if (!allRevs.has(revision)) {
                  return yield* new RefusedError({
                    reason: `unknown view revision r${revision}`,
                  });
                }
                const loaded = yield* revisionCache.load(
                  canonicalDir,
                  revision,
                  events,
                );
                const filteredEvents = events.filter((e) => e.seq <= throughSeq);
                const folded = foldPageReading(
                  loaded.reading,
                  filteredEvents,
                  revision,
                );
                return {
                  response: { document: browserDocument(folded) },
                  nextHeld: ctx.held,
                };
              }),
            { held: held ?? undefined },
          );
          yield* Ref.set(heldRef, nextHeld);
          return response;
        }),
      );

    const pageListing = provideAll(
      Effect.gen(function* () {
        const held = yield* Ref.get(heldRef);
        const { result, nextHeld } = yield* withActivatedPage(
          canonicalDir,
          (ctx) =>
            Effect.gen(function* () {
              const files = yield* unleasedPageReading(canonicalDir);
              const events = ctx.tx.events;
              const activeRev = ctx.activation.revision;
              const allRevs = new Set(listRevisions(events));
              const wanted = neededRevisions(events, activeRev, {
                publication: options.publication,
              });
              const loadedRevs = yield* loadNeededRevisions(
                canonicalDir,
                revisionCache,
                events,
                wanted,
                ctx.activeReading,
              );
              const activeLoaded =
                activeRev !== null ? (loadedRevs.get(activeRev) ?? null) : null;
              const now = yield* localNowIso;
              const present = yield* presenceProvider.readPresence(
                canonicalDir,
                events,
              );
              const work = workState(
                canonicalDir,
                events,
                activeLoaded?.reading ?? null,
                activeRev,
                present,
                now,
              );
              const served = buildServedReading({
                now,
                taken: 0,
                activeRevision: activeRev,
                events,
                allRevisions: allRevs,
                revisions: loadedRevs,
                work,
                data: { version: "", sources: {} },
                files: {},
                presence: present,
                preview,
                publication: options.publication,
              });
              const view =
                served.browser !== null && activeRev !== null
                  ? served.browser.views[String(activeRev)]
                  : undefined;
              const threads = view?.thread.threads ?? [];
              const title =
                activeLoaded?.reading.document.title ||
                pathService.basename(canonicalDir);
              const listing: PageListingPayload = {
                title,
                claim_session: present.claim_session,
                session_name: present.session_name,
                session_cwd: present.session_cwd,
                agent: present.agent,
                activity: compactActivity(served.activity),
                questions:
                  preview === undefined && view !== undefined
                    ? questionRows(view)
                    : [],
                threads: threadCounts(threads),
                unread_threads: unreadThreadHeaders(threads),
              };
              const live: LivePresenceFacts = {
                listening: present.listening,
                unanswered_wake: present.unanswered_wake,
                session_alive: present.session_alive,
                live_turn: present.live_turn,
                session_name: present.session_name,
                input_wakes: present.input_wakes,
              };
              return {
                result: { listing, reading: files, live },
                nextHeld: ctx.held,
              };
            }),
          { held: held ?? undefined },
        );
        yield* Ref.set(heldRef, nextHeld);
        return result;
      }),
    );

    const sampleInputs = (revision: number) =>
      provideAll(
        withPageTransaction(canonicalDir, {}, (tx) =>
          Effect.gen(function* () {
            const loaded = yield* revisionCache.load(
              canonicalDir,
              revision,
              tx.events,
            );
            const exec = yield* executingForArtifact(
              revision,
              loaded.artifact,
              loaded.reading.document,
            );
            const data = yield* readData(canonicalDir, exec.registry);
            return { executing: exec, events: tx.events, data };
          }),
        ),
      );

    return {
      pageDir: canonicalDir,
      writable: true,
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
      dataSnapshot: provideAll(
        Effect.gen(function* () {
          const events = yield* readEvents(canonicalDir);
          const rev = latestRevision(events);
          const registry =
            rev !== null
              ? (yield* executingFor(rev)).registry
              : EMPTY_COMPOSED_REGISTRY;
          return yield* readData(canonicalDir, registry);
        }),
      ),
      otherPages: provideAll(readOtherPages(canonicalDir)),
      newsToken: provideAll(
        Effect.gen(function* () {
          const files = yield* unleasedPageReading(canonicalDir);
          const pres = yield* presenceProvider.presenceReading(
            canonicalDir,
            files,
          );
          return joinReading(files, pres);
        }),
      ),
      stateFor,
      formatStateDelivery: (state, opts) =>
        tailStore.formatDelivery(state, {...opts, remember: true }),
      viewComparison,
      pageListing,
      sampleInputs,
      notifyChanged: PubSub.publish(changeBus, undefined).pipe(Effect.asVoid),
      watchChanges: (includePages) =>
        Effect.gen(function* () {
          const subScope = yield* Scope.Scope;
          yield* ensureWatcher;
          if (includePages) {
            yield* Ref.update(pagesWatchCountRef, (n) => n + 1);
          }
          yield* Scope.addFinalizer(
            subScope,
            Effect.gen(function* () {
              if (includePages) {
                yield* Ref.update(pagesWatchCountRef, (n) => Math.max(0, n - 1));
              }
              yield* releaseWatcher;
            }),
          );
          const sub = yield* PubSub.subscribe(changeBus);
          return Stream.fromSubscription(sub);
        }),
    };
  },
);

export interface SnapshotSourceInput {
  readonly pageDir: string;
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
 * (used by `mode: "preview"` and render-check / export snapshots).
 */
export const makeSnapshotPageSource = (
  snapshot: SnapshotSourceInput,
): PageSource => ({
  pageDir: snapshot.pageDir,
  writable: false,
  dataResources: snapshot.dataResources,
  boundFilePaths: snapshot.boundFilePaths,
  activeRevision: Effect.succeed(snapshot.activeRevision),
  revisionNames: Effect.succeed(snapshot.revisionNames),
  versionRevisionsMap: Effect.succeed(snapshot.versionRevisions),
  stampedVersionFor: (rev) =>
    Effect.succeed(snapshot.stampedVersions.get(rev) ?? null),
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
  dataSnapshot: Effect.succeed(snapshot.data),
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
      return Effect.succeed({...state, data: { version: heldDataVersion } });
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
  watchChanges: () => Effect.succeed(Stream.empty),
});
