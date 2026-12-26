/**
 * Frozen page snapshot capture for browser validation, read-only previews, and
 * offline/static exports.
 *
 * Returns a read-only `PageSource` for Leaf's ONE `PageServer` (`mode: "preview"`), the
 * publication worker and `server/pages/exporting.ts`, freezing events, data,
 * data-referenced `/media/*` attachments, and presence under one page transaction.
 */
import {
  Bytes,
  Clock,
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Result,
  Stream,
} from "effect";
import type { ServedReading, ServedState } from "../../browser/types/contract";
import type { FileLock, FileLockError, LockTimeoutError } from "../platform/file-lock";
import { RefusedError, localNowIso, asRefusal } from "../platform/refusals";
import { type EventRecord, readEvents } from "../records/events";
import {
  type PageTransactionHandle,
  withPageTransaction,
} from "../records/transaction";
import { type DraftsReading, noDrafts } from "../serving/drafts";
import { joinReading } from "../serving/page-inputs";
import {
  type PageSource,
  frozenNews,
  readBase,
  revisionNamesMap,
} from "../serving/page-source";
import {
  type ExecutingArtifact,
  ServingRuntime,
  type ServingResource,
} from "../serving/runtime";
import { buildServedReading, servedView } from "../serving/served-page";
import { withoutHeldData } from "../serving/tail";
import { Presence, presenceFingerprint } from "../agents/presence";
import { type StoredData, readData, resourceUrls } from "../source/data";
import type { GrantedFileEntry } from "../source/file-bindings";
import type { SourceDocument } from "../source/html";
import {
  type PayloadProvenance,
  payloadProvenance,
  readPageCandidate,
} from "../source/layer";
import { composeLayerFiles, readPublicModules } from "../source/layer-sheets";
import { createSourceReading } from "../source/reading";
import {
  type LoadedRevision,
  RevisionCache,
  type RevisionArtifact,
  artifactName,
  captureCandidateArtifact,
  captureLocalResource,
  listRevisions,
  loadRevision,
  revisionEvents,
  stampedVersion,
  versionRevisions,
} from "../source/revisions";
import { canonicalPath } from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import { sha256Hex } from "../storage/state-home";

const textEncoder = new TextEncoder();

export interface CapturePageSnapshotOptions {
  readonly url: string;
  readonly artifact?: RevisionArtifact | undefined;
  readonly executing?: ExecutingArtifact | undefined;
  readonly process?: boolean | undefined;
  readonly log?: ReadonlyArray<EventRecord> | undefined;
  readonly data?: StoredData | undefined;
  readonly events?: ReadonlyArray<EventRecord> | undefined;
  readonly producer?: PayloadProvenance | undefined;
  readonly tx?: PageTransactionHandle | undefined;
  readonly publication?: ServedReading["publication"] | undefined;
  readonly preview?: ServedReading["preview"] | undefined;
  readonly release?: string | undefined;
  readonly drafts?: DraftsReading | undefined;
  readonly files?: Readonly<Record<string, GrantedFileEntry>> | undefined;
  readonly sourceError?: string | null | undefined;
}

export interface CapturedPageSnapshot {
  readonly source: PageSource;
  readonly data: StoredData;
  readonly candidate: ExecutingArtifact;
  readonly state: ServedState;
  readonly dataResources: ReadonlyMap<string, ServingResource>;
}

const resolveArtifact = Effect.fnUntraced(function* (
  pageDir: string,
  document: SourceDocument,
  revision: number,
  events: ReadonlyArray<EventRecord>,
): Effect.fn.Return<
  RevisionArtifact,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | RevisionCache
> {
  if (listRevisions(events).includes(revision)) {
    const loaded = yield* loadRevision(pageDir, revision, events);
    const htmlBytes = textEncoder.encode(document.html);
    if (Bytes.Equivalence(loaded.artifact.html, htmlBytes)) {
      return loaded.artifact;
    }
  }
  const candidate = yield* readPageCandidate(pageDir);
  if (candidate === null) {
    return yield* new RefusedError({
      reason: `no layer.json in ${pageDir}; run \`leaf page init\` first`,
    });
  }
  const layerFiles = yield* composeLayerFiles(candidate.packages);
  const publicModules = yield* readPublicModules();
  return yield* captureCandidateArtifact(
    pageDir,
    document,
    candidate.registry,
    layerFiles,
    publicModules,
  );
});

/**
 * Freeze one candidate revision and its page authorities.
 */
export const capturePageSnapshot = Effect.fn("snapshot.capturePageSnapshot")(function* (
  pageDir: string,
  document: SourceDocument,
  revision: number,
  options: CapturePageSnapshotOptions,
): Effect.fn.Return<
  CapturedPageSnapshot,
  | RefusedError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | RevisionCache
  | ServingRuntime
  | Presence
> {
  const runtime = yield* ServingRuntime;
  const presence = yield* Presence;
  const canonicalDir = yield* canonicalPath(pageDir);
  const useProcess = options.process ?? true;

  const producer =
    options.producer ??
    (yield* payloadProvenance().pipe(Effect.orElseSucceed(() => ({}))));

  // Built before the log is taken, since a send waits for as long as it is held.
  const exec =
    options.executing ??
    (yield* runtime.executing(
      options.artifact ??
        (yield* resolveArtifact(
          canonicalDir,
          document,
          revision,
          options.events ?? options.tx?.events ?? (yield* readEvents(canonicalDir)),
        )),
      canonicalDir,
    ));

  const readInTx = (tx: PageTransactionHandle) =>
    Effect.gen(function* () {
      const rawEvents = options.events ?? tx.events;
      const frozenEvents =
        options.log !== undefined ? [...options.log] : [...rawEvents];
      const frozenData = options.data ?? (yield* readData(canonicalDir, exec.registry));
      const frozenPresence = yield* presence.presence(canonicalDir, frozenEvents, {
        process: useProcess,
      });
      const now = yield* localNowIso;
      const nowMs = yield* Clock.currentTimeMillis;

      const names = new Map(revisionNamesMap(rawEvents));
      names.set(revision, `${artifactName(revision, exec.artifact)}.html`);

      return {
        events: frozenEvents,
        allEventRevisions: new Set([...listRevisions(rawEvents), revision]),
        revisionNames: names,
        data: frozenData,
        present: frozenPresence,
        observedAt: now,
        taken: nowMs / 1000,
      };
    });

  const { events, allEventRevisions, revisionNames, data, present, observedAt, taken } =
    options.tx !== undefined
      ? yield* readInTx(options.tx)
      : yield* withPageTransaction(canonicalDir, {}, readInTx);

  // Freeze media referenced by current data values.
  const dataMediaUrls = new Set<string>();
  const contracts = exec.registry.$data.contracts;
  for (const source of Object.values(data.sources)) {
    if (!("value" in source) || typeof source.contract !== "string") continue;
    const spec = contracts[source.contract];
    if (spec === undefined || !Predicate.isObject(spec)) continue;
    const urlsResult = resourceUrls(source.value, spec);
    if (Result.isSuccess(urlsResult)) {
      for (const url of urlsResult.success) {
        if (url.startsWith("/media/")) dataMediaUrls.add(url);
      }
    }
  }
  const dataResources = new Map<string, ServingResource>();
  for (const url of [...dataMediaUrls].sort()) {
    const capturedRes = yield* captureLocalResource(canonicalDir, url);
    if (Result.isFailure(capturedRes)) {
      return yield* new RefusedError({
        reason: capturedRes.failure.map((f) => f.text).join("; "),
        findings: capturedRes.failure,
      });
    }
    dataResources.set(url, {
      data: capturedRes.success.data,
      mime: capturedRes.success.mime,
    });
  }

  const storedRevEvent = revisionEvents(events).get(revision);
  const activeReading = createSourceReading(document, exec.registry);
  const activeLoaded: LoadedRevision = {
    revision,
    name: storedRevEvent?.activation ?? artifactName(revision, exec.artifact),
    activatedAt: storedRevEvent?.ts ?? observedAt,
    htmlRelPath: `revisions/${document.digest.slice("sha256:".length)}.html`,
    executable: exec.executable,
    artifact: exec.artifact,
    reading: activeReading,
  };

  const lastSeq = events.length > 0 ? events[events.length - 1]!.seq : 0;
  const filesToken = sha256Hex(
    JSON.stringify([document.digest, lastSeq, data.version, exec.identity]),
  ).slice(0, 16);
  const readingToken = joinReading(filesToken, presenceFingerprint(present));

  const ctx = yield* Effect.context<
    FileSystem.FileSystem | Path.Path | RevisionCache
  >();

  const loadRev = (rev: number): Effect.Effect<LoadedRevision, RefusedError> =>
    rev === revision
      ? Effect.succeed(activeLoaded)
      : loadRevision(canonicalDir, rev, events).pipe(
          Effect.provideContext(ctx),
          Effect.mapError((err) => asRefusal(err)),
        );

  const executingFor = (rev: number): Effect.Effect<ExecutingArtifact, RefusedError> =>
    rev === revision
      ? Effect.succeed(exec)
      : loadRev(rev).pipe(
          Effect.flatMap((loaded) =>
            runtime
              .executing(loaded.artifact, canonicalDir)
              .pipe(Effect.mapError((err) => asRefusal(err))),
          ),
        );

  const layerFor = (rev: number | null) =>
    executingFor(rev ?? revision).pipe(
      Effect.map((shown) => ({
        packages: shown.artifact.packages,
        identity: shown.layerIdentity,
      })),
    );

  const stateFor = (
    viewRevision: number | undefined,
  ): Effect.Effect<ServedState, RefusedError> =>
    Effect.gen(function* () {
      const base = yield* readBase({
        pageDir: canonicalDir,
        events,
        allRevs: allEventRevisions,
        activeRev: revision,
        viewRevision,
        publication: options.publication,
        present,
        now: observedAt,
        load: loadRev,
      });
      const served = buildServedReading({
        now: observedAt,
        taken,
        activeRevision: revision,
        events,
        allRevisions: allEventRevisions,
        revisions: base.loadedRevs,
        work: base.work,
        data,
        files: options.files ?? {},
        presence: present,
        preview: options.preview,
        publication: options.publication,
        sourceError: options.sourceError ?? null,
        viewRevision: base.shown,
      });
      return {
        layer: { ...(yield* layerFor(base.shown)), producer },
        ...served,
        activity: {
          ...served.activity,
          next_transition_at: null,
        },
        reading: readingToken,
        ...(options.release !== undefined ? { release: options.release } : {}),
      };
    });

  const drafts = options.drafts ?? { store: noDrafts().store, version: 0, drafts: {} };

  const source: PageSource = {
    pageDir: canonicalDir,
    writable: false,
    producer,
    dataResources,
    activeRevision: Effect.succeed(revision),
    revisionNames: Effect.succeed(revisionNames),
    versionRevisionsMap: Effect.succeed(versionRevisions(events)),
    stampedVersionFor: (rev) => Effect.succeed(stampedVersion(events, rev)),
    executingFor,
    executingByIdentity: (identity) =>
      Effect.gen(function* () {
        for (const rev of [...revisionNames.keys()].sort((a, b) => b - a)) {
          const found = yield* executingFor(rev).pipe(
            Effect.orElseSucceed(() => undefined),
          );
          if (found?.identity === identity) return found;
        }
        return undefined;
      }),
    layerFor,
    events: Effect.succeed(events),
    drafts: Effect.succeed(drafts),
    otherPages: Effect.succeed([]),
    newsToken: Effect.succeed(readingToken),
    stateFor,
    formatStateDelivery: (state, held) =>
      Effect.succeed(withoutHeldData(state, held?.heldDataVersion)),
    viewComparison: (rev, throughSeq) =>
      Effect.gen(function* () {
        if (!allEventRevisions.has(rev)) {
          return yield* new RefusedError({ reason: `unknown view revision r${rev}` });
        }
        const loaded = yield* loadRev(rev);
        return yield* servedView(loaded.reading, events, rev, throughSeq);
      }),
    pageListing: Effect.fail(
      new RefusedError({ reason: "snapshots do not publish page listings" }),
    ),
    sampleInputs: (rev) =>
      Effect.map(executingFor(rev), (executing) => ({ executing, events, data })),
    notifyChanged: Effect.void,
    notifyDrafts: () => Effect.void,
    subscribeNews: frozenNews(readingToken, drafts),
    watchChanges: Effect.succeed(Stream.empty),
  };

  return {
    source,
    candidate: exec,
    state: yield* stateFor(revision),
    data,
    dataResources,
  };
});
