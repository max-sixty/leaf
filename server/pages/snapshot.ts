/**
 * Frozen page snapshot capture for browser validation, read-only previews, and
 * offline/static exports.
 *
 * Returns a `SnapshotSourceInput` directly consumable by Leaf's ONE `PageServer`
 * (`mode: "preview"`) and `server/pages/exporting.ts`, freezing events, data,
 * data-referenced `/media/*` attachments, and presence under one page transaction.
 */
import {
  Clock,
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Result,
} from "effect";
import type { ServedState, ServedViewResponse } from "../../browser/types/contract";
import type {
  FileLock,
  FileLockError,
  LockTimeoutError,
} from "../platform/file-lock";
import { RefusedError, localNowIso } from "../platform/refusals";
import { workState } from "../records/activity";
import type { EventRecord } from "../records/events";
import { pageReading as foldPageReading } from "../records/projection";
import { withPageTransaction } from "../records/transaction";
import { noDrafts } from "../serving/drafts";
import { joinReading } from "../serving/page-inputs";
import type { SnapshotSourceInput } from "../serving/page-source";
import {
  type ExecutingArtifact,
  ServingRuntime,
  type ServingResource,
} from "../serving/runtime";
import {
  browserDocument,
  buildServedReading,
  neededRevisions,
} from "../serving/served-page";
import { PresenceProvider, presenceFingerprint } from "../serving/services";
import { type StoredData, readData, resourceUrls } from "../source/data";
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
}

export interface CapturedPageSnapshot {
  readonly sourceInput: SnapshotSourceInput;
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
    if (
      loaded.artifact.html.byteLength === htmlBytes.byteLength &&
      loaded.artifact.html.every((b, idx) => b === htmlBytes[idx])
    ) {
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
export const capturePageSnapshot = Effect.fn("snapshot.capturePageSnapshot")(
  function* (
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
    | PresenceProvider
  > {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const revisionCache = yield* RevisionCache;
    const runtime = yield* ServingRuntime;
    const presenceProvider = yield* PresenceProvider;
    const canonicalDir = yield* canonicalPath(pageDir);
    const useProcess = options.process ?? true;

    const producer =
      options.producer ??
      (yield* payloadProvenance().pipe(Effect.orElseSucceed(() => ({}))));

    const {
      events,
      allEventRevisions,
      revisionNamesMap,
      data,
      present,
      observedAt,
      taken,
      selected,
    } = yield* withPageTransaction(canonicalDir, {}, (tx) =>
      Effect.gen(function* () {
        const rawEvents = options.events ?? tx.events;
        let exec = options.executing;
        if (exec === undefined) {
          const artifact =
            options.artifact ??
            (yield* resolveArtifact(canonicalDir, document, revision, rawEvents));
          exec = yield* runtime.executing(artifact, canonicalDir);
        }
        const frozenEvents = options.log !== undefined ? [...options.log] : [...rawEvents];
        const frozenData =
          options.data ?? (yield* readData(canonicalDir, exec.registry));
        const frozenPresence = yield* presenceProvider.readPresence(
          canonicalDir,
          frozenEvents,
          { process: useProcess },
        );
        const now = yield* localNowIso;
        const nowMs = yield* Clock.currentTimeMillis;

        const names = new Map<number, string>();
        for (const [rev, ev] of revisionEvents(rawEvents)) {
          if (ev.activation !== undefined) names.set(rev, `${ev.activation}.html`);
        }
        names.set(revision, `${artifactName(revision, exec.artifact)}.html`);

        return {
          events: frozenEvents,
          allEventRevisions: new Set([...listRevisions(rawEvents), revision]),
          revisionNamesMap: names,
          data: frozenData,
          present: frozenPresence,
          observedAt: now,
          taken: nowMs / 1000,
          selected: exec,
        };
      }),
    );

    // Freeze media referenced by current data values.
    const dataMediaUrls = new Set<string>();
    const contracts = selected.registry.$data.contracts;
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
        });
      }
      dataResources.set(url, {
        data: capturedRes.success.data,
        mime: capturedRes.success.mime,
      });
    }

    const activeReading = createSourceReading(document, selected.registry);
    const activeLoaded: LoadedRevision = {
      revision,
      name: artifactName(revision, selected.artifact),
      activatedAt: observedAt,
      htmlRelPath: `revisions/${document.digest.slice("sha256:".length)}.html`,
      executable: selected.executable,
      artifact: selected.artifact,
      reading: activeReading,
    };

    const lastSeq = events.length > 0 ? events[events.length - 1]!.seq : 0;
    const filesToken = sha256Hex(
      JSON.stringify([document.digest, lastSeq, data.version, selected.identity]),
    ).slice(0, 16);
    const readingToken = joinReading(filesToken, presenceFingerprint(present));

    const versionRevs = versionRevisions(events);
    const stampedVersions = new Map<number, number>();
    for (const rev of allEventRevisions) {
      const v = stampedVersion(events, rev);
      if (v !== null) stampedVersions.set(rev, v);
    }

    const provideFs = <A, E>(
      eff: Effect.Effect<
        A,
        E,
        FileSystem.FileSystem | Path.Path | RevisionCache
      >,
    ): Effect.Effect<A, E> =>
      eff.pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, pathService),
        Effect.provideService(RevisionCache, revisionCache),
      );

    const loadRev = (rev: number): Effect.Effect<LoadedRevision, RefusedError> =>
      rev === revision
        ? Effect.succeed(activeLoaded)
        : provideFs(loadRevision(canonicalDir, rev, events)).pipe(
            Effect.mapError((err) =>
              err._tag === "RefusedError"
                ? err
                : new RefusedError({ reason: err.message }),
            ),
          );

    const artifactFor = (
      rev: number,
    ): Effect.Effect<ExecutingArtifact, RefusedError> =>
      rev === revision
        ? Effect.succeed(selected)
        : loadRev(rev).pipe(
            Effect.flatMap((loaded) =>
              runtime.executing(loaded.artifact, canonicalDir).pipe(
                Effect.mapError((err) =>
                  err._tag === "RefusedError"
                    ? err
                    : new RefusedError({ reason: err.message }),
                ),
              ),
            ),
          );

    const buildState = (
      viewRevision: number | undefined,
    ): Effect.Effect<ServedState, RefusedError> =>
      Effect.gen(function* () {
        const shown =
          viewRevision !== undefined && allEventRevisions.has(viewRevision)
            ? viewRevision
            : revision;
        const wanted = neededRevisions(events, revision, { viewRevision: shown });
        const loadedRevs = new Map<number, LoadedRevision>();
        loadedRevs.set(revision, activeLoaded);
        for (const rev of wanted) {
          if (!loadedRevs.has(rev)) {
            loadedRevs.set(rev, yield* loadRev(rev));
          }
        }
        const work = workState(
          canonicalDir,
          events,
          activeReading,
          revision,
          present,
          observedAt,
        );
        const served = buildServedReading({
          now: observedAt,
          taken,
          activeRevision: revision,
          events,
          allRevisions: allEventRevisions,
          revisions: loadedRevs,
          work,
          data,
          files: {},
          presence: present,
          viewRevision: shown,
        });
        const shownExec = yield* artifactFor(shown);
        return {
          layer: {
            packages: shownExec.artifact.packages,
            identity: shownExec.layerIdentity,
            producer,
          },
         ...served,
          activity: {
           ...served.activity,
            next_transition_at: null,
          },
          reading: readingToken,
        };
      });

    const viewComparison = (
      rev: number,
      throughSeq: number,
    ): Effect.Effect<ServedViewResponse, RefusedError> =>
      Effect.gen(function* () {
        if (!allEventRevisions.has(rev)) {
          return yield* new RefusedError({
            reason: `unknown view revision r${rev}`,
          });
        }
        const loaded = yield* loadRev(rev);
        const filtered = events.filter((e) => e.seq <= throughSeq);
        return { document: browserDocument(foldPageReading(loaded.reading, filtered, rev)) };
      });

    const initialState = yield* buildState(revision);

    const sourceInput: SnapshotSourceInput = {
      pageDir: canonicalDir,
      activeRevision: revision,
      revisionNames: revisionNamesMap,
      versionRevisions: versionRevs,
      stampedVersions,
      reading: readingToken,
      candidate: selected,
      drafts: {
        store: noDrafts().store,
        version: 0,
        drafts: {},
      },
      events,
      data,
      dataResources,
      boundFilePaths: new Map(),
      artifactFor,
      stateFor: buildState,
      viewComparison,
    };

    return {
      sourceInput,
      candidate: selected,
      state: initialState,
      dataResources,
    };
  },
);
