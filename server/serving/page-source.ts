/**
 * Transport-neutral `PageSource` unifying live page directories (`makeLivePageSource`)
 * and frozen preview/publication snapshots (`makeSnapshotPageSource`).
 *
 * `makeLivePageSource` holds a scoped `HeldActivation` ref, `RevisionCache`,
 * bounded package-stamped execution `Cache`, `TailStore`, and `PubSub` +
 * `Stream.share` watchers combining `FileSystem.watch`, a lightweight 20 ms
 * stat-poll on hot files (`events.jsonl`, `drafts@73.json`, `index.html`), and
 * a 1.5 s slow tick for external inputs.
 */
import {
  Cache,
  Clock,
  type Context,
  Data,
  Duration,
  Effect,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Predicate,
  PubSub,
  Ref,
  type Scope,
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
import { pageReading as foldPageReading } from "../records/projection";
import {
  type DuplicateEventIdError,
  withPageTransaction,
} from "../records/transaction";
import { type StoredData, readData } from "../source/data";
import { grantedFiles } from "../source/file-bindings";
import {
  type PayloadProvenance,
  packageStamp,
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
import { DRAFTS_FILE, EVENTS_FILE, canonicalPath, fileStamp } from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import { StateHome } from "../storage/state-home";
import { type LiveFacts, Presence, presenceFingerprint } from "../agents/presence";
import { threadCounts } from "../records/activity";
import {
  DRAFTS_RECORD,
  DraftsHost,
  type DraftsHostError,
  type DraftsReading,
  readDrafts,
} from "./drafts";
import { PageServices, type PreviewRecord } from "./service-record";
import {
  type PageListingPayload,
  compactActivity,
  questionRows,
  unreadThreadHeaders,
} from "./listing-publisher";
import { joinReading, unleasedPageReading } from "./page-inputs";
import {
  type ExecutingArtifact,
  type ServingResource,
  ServingRuntime,
} from "./runtime";
import { browserDocument, buildServedReading, neededRevisions } from "./served-page";
import { makeTailStore } from "./tail";

const HOT_POLL_MS = 20;
const SLOW_POLL_MS = 1_500;
const LISTINGS_POLL_MS = 1_000;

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
  ) => Effect.Effect<ExecutingArtifact, PageSourceError>;
  readonly executingByIdentity: (
    identity: string,
  ) => Effect.Effect<ExecutingArtifact | undefined, PageSourceError>;
  readonly layerFor: (
    revision: number | null,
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
  /** Publish an immediate change notification to all connected SSE subscribers (0 ms). */
  readonly notifyChanged: Effect.Effect<void>;
  /** Subscribe to change notifications (returns a scoped Stream; empty for static snapshots). */
  readonly watchChanges: (
    includePages: boolean,
  ) => Effect.Effect<Stream.Stream<void>, never, Scope.Scope>;
}

class ExecCacheKey extends Data.Class<{
  readonly revision: number;
  readonly digest: string;
  readonly pkgStamp: string;
}> {}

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

/** Stream polling `readStamp` every `intervalMs` and emitting only when the stamp changes. */
const pollOnChange = (
  intervalMs: number,
  readStamp: Effect.Effect<string>,
): Stream.Stream<void> =>
  Stream.unwrap(
    readStamp.pipe(
      Effect.map((initial) => {
        let last = initial;
        return Stream.tick(Duration.millis(intervalMs)).pipe(
          Stream.mapEffect(() => readStamp),
          Stream.filter((next) => {
            if (next === last) return false;
            last = next;
            return true;
          }),
          Stream.as(undefined),
        );
      }),
    ),
  );

export interface LivePageSourceOptions {
  readonly preview?: PreviewRecord | undefined;
  readonly publication?: ServedReading["publication"] | undefined;
  readonly producer?: PayloadProvenance | undefined;
  readonly release?: string | undefined;
}

/**
 * Construct a scoped live `PageSource` for `pageDir` with warm `HeldActivation`,
 * `RevisionCache`, package-stamped execution `Cache`, `TailStore`, and `PubSub`
 * + `Stream.share` watchers.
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
  const fs = yield* FileSystem.FileSystem;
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
  const draftsHost = yield* Effect.serviceOption(DraftsHost);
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
  ): Effect.Effect<A, E> => {
    const provided = Effect.provideContext(eff, deps);
    return Option.isSome(draftsHost)
      ? Effect.provideService(provided, DraftsHost, draftsHost.value)
      : provided;
  };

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
  const changeBus = yield* PubSub.sliding<void>(16);

  // Bounded execution cache keyed by (revision, artifactDigest, packageStamp)
  // so `leaf package install` / stylesheet edits invalidate cleanly.
  const artifactForKey = new Map<string, RevisionArtifact>();
  const execCache = yield* Cache.make({
    capacity: 32,
    lookup: (key: ExecCacheKey) => {
      const artifact = artifactForKey.get(key.digest);
      if (artifact !== undefined) {
        return runtime.executing(artifact, canonicalDir);
      }
      return provideAll(
        Effect.gen(function* () {
          const events = yield* readEvents(canonicalDir);
          const loaded = yield* revisionCache.load(canonicalDir, key.revision, events);
          return yield* runtime.executing(loaded.artifact, canonicalDir);
        }),
      );
    },
  });

  // Hot 20 ms poll checks ONLY events.jsonl, drafts, and index.html;
  // recursive fs.watch + 1.5 s slow tick cover data/, page/, and external inputs.
  const eventsPath = pathService.join(canonicalDir, EVENTS_FILE);
  const draftsPath = DRAFTS_RECORD.file(
    pathService.join(canonicalDir, DRAFTS_FILE),
    pathService,
  );
  const indexPath = pathService.join(canonicalDir, "index.html");
  const hotStamp = provideAll(
    Effect.all([
      fileStamp(eventsPath),
      fileStamp(draftsPath),
      fileStamp(indexPath),
    ]).pipe(Effect.map((parts) => parts.join("|"))),
  );

  const rawPageWatch: Stream.Stream<void> = Stream.merge(
    Stream.merge(
      fs.watch(canonicalDir, { recursive: true }).pipe(
        Stream.catch(() => fs.watch(canonicalDir)),
        Stream.as(undefined),
        Stream.catch(() => Stream.empty),
      ),
      pollOnChange(HOT_POLL_MS, hotStamp),
    ),
    Stream.tick(Duration.millis(SLOW_POLL_MS)).pipe(Stream.as(undefined)),
  );
  const sharedPageWatch = yield* Stream.share(rawPageWatch, { capacity: 16 });

  const listingsDir = stateHome.pageListingsDir;
  const listingsStamp = provideAll(
    Effect.gen(function* () {
      const entries = yield* fs
        .readDirectory(listingsDir)
        .pipe(Effect.orElseSucceed(() => [] as Array<string>));
      entries.sort();
      const stamps: Array<string> = [];
      for (const name of entries) {
        stamps.push(
          `${name}:${(yield* fileStamp(pathService.join(listingsDir, name))) ?? "-"}`,
        );
      }
      return stamps.join(",");
    }),
  );
  const rawListingsWatch: Stream.Stream<void> = Stream.merge(
    fs.watch(listingsDir).pipe(
      Stream.as(undefined),
      Stream.catch(() => Stream.empty),
    ),
    pollOnChange(LISTINGS_POLL_MS, listingsStamp),
  );
  const sharedListingsWatch = yield* Stream.share(rawListingsWatch, {
    capacity: 16,
  });

  const executingForArtifact = (
    revision: number,
    artifact: RevisionArtifact,
  ): Effect.Effect<ExecutingArtifact, RefusedError | PlatformError.PlatformError> =>
    provideAll(
      Effect.gen(function* () {
        const pkgStamp = yield* packageStamp(artifact.packages, canonicalDir);
        const key = new ExecCacheKey({
          revision,
          digest: artifact.digest,
          pkgStamp,
        });
        artifactForKey.set(artifact.digest, artifact);
        return yield* Cache.get(execCache, key).pipe(
          Effect.tapError(() => Cache.invalidate(execCache, key)),
          Effect.ensuring(
            Effect.sync(() => {
              if (artifactForKey.size > 64) artifactForKey.clear();
            }),
          ),
        );
      }),
    );

  const executingFor = (
    revision: number,
  ): Effect.Effect<ExecutingArtifact, PageSourceError> =>
    provideAll(
      Effect.gen(function* () {
        const events = yield* readEvents(canonicalDir);
        const loaded = yield* revisionCache.load(canonicalDir, revision, events);
        return yield* executingForArtifact(revision, loaded.artifact);
      }),
    );

  const executingByIdentity = (
    identity: string,
  ): Effect.Effect<ExecutingArtifact | undefined, PageSourceError> =>
    provideAll(
      Effect.gen(function* () {
        for (const cached of yield* Cache.values(execCache)) {
          if (cached.identity === identity) return cached;
        }
        const events = yield* readEvents(canonicalDir);
        const revs = [...listRevisions(events)].sort((a, b) => b - a);
        for (const rev of revs) {
          const exec = yield* executingFor(rev).pipe(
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
  ): Effect.Effect<PageLayerInfo, PageSourceError> =>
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

  const withHeld = <A, E extends PageSourceError>(
    use: (
      ctx: ActivatedPageContext,
    ) => Effect.Effect<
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
  ): Effect.Effect<A, PageSourceError> =>
    provideAll(
      Effect.gen(function* () {
        const held = yield* Ref.get(heldRef);
        const { value, nextHeld } = yield* withActivatedPage(
          canonicalDir,
          (ctx) =>
            use(ctx).pipe(Effect.map((value) => ({ value, nextHeld: ctx.held }))),
          { held: held ?? undefined },
        );
        yield* Ref.set(heldRef, nextHeld);
        return value;
      }),
    );

  /** Shared base reading assembly reused by `stateFor` and `pageListing`. */
  const readBaseReading = (
    ctx: ActivatedPageContext,
    viewRevision: number | undefined,
  ) =>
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
    withHeld((ctx) =>
      Effect.gen(function* () {
        const base = yield* readBaseReading(ctx, viewRevision);
        let sourceError: string | null = null;
        if (ctx.activation.error !== null) {
          const savedNs = yield* revisionWritten(canonicalDir);
          if (sourceHandedOver(base.present, base.work.turn, savedNs)) {
            sourceError = ctx.activation.error;
          }
        }
        const shownExec =
          base.shown !== null
            ? yield* executingForArtifact(
                base.shown,
                base.loadedRevs.get(base.shown)!.artifact,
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
            ? (yield* executingForArtifact(
                base.activeLoaded.revision,
                base.activeLoaded.artifact,
              )).registry
            : EMPTY_COMPOSED_REGISTRY;
        const data = yield* readData(canonicalDir, activeRegistry);
        const filesMap = yield* grantedFiles(canonicalDir);
        // Wall-clock epoch seconds so browser freshness checks advance monotonically.
        const taken = (yield* Clock.currentTimeMillis) / 1000;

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
        return {
          layer: { ...layerInfo, producer },
          ...reading,
          reading: joinReading(base.files, presenceFingerprint(base.present)),
          ...(options.release !== undefined ? { release: options.release } : {}),
        };
      }),
    );

  const viewComparison = (
    revision: number,
    throughSeq: number,
  ): Effect.Effect<ServedViewResponse, PageSourceError> =>
    withHeld((ctx) =>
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
        const loaded = yield* revisionCache.load(canonicalDir, revision, events);
        const filteredEvents = events.filter((e) => e.seq <= throughSeq);
        const folded = foldPageReading(loaded.reading, filteredEvents, revision);
        return { document: browserDocument(folded) };
      }),
    );

  const pageListing = withHeld((ctx) =>
    Effect.gen(function* () {
      const base = yield* readBaseReading(ctx, undefined);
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
          const exec = yield* executingForArtifact(revision, loaded.artifact);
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
    newsToken: provideAll(
      Effect.gen(function* () {
        const files = yield* unleasedPageReading(canonicalDir);
        const pres = yield* presence.presenceReading(canonicalDir, files);
        return joinReading(files, pres);
      }),
    ),
    stateFor,
    formatStateDelivery: (state, opts) =>
      tailStore.formatDelivery(state, { ...opts, remember: true }),
    viewComparison,
    pageListing,
    sampleInputs,
    notifyChanged: PubSub.publish(changeBus, undefined).pipe(Effect.asVoid),
    watchChanges: (includePages) =>
      Effect.gen(function* () {
        const sub = yield* PubSub.subscribe(changeBus);
        const base = Stream.merge(Stream.fromSubscription(sub), sharedPageWatch);
        return includePages ? Stream.merge(base, sharedListingsWatch) : base;
      }),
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
  watchChanges: () => Effect.succeed(Stream.empty),
});
