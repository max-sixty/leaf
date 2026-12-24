/**
 * Disposable child sample pages built from authored `<template data-lf-sample>`
 * elements or generated HTML source.
 *
 * Live samples allocate scoped temporary directories holding the parent
 * revision's frozen resources, layer selection, local package copies, media,
 * and data snapshot, seeded via `initialSampleEvents` and activated with
 * `activateSource`. Effect `Scope` finalizers guarantee cleanup on release or
 * server shutdown with zero leaked directories.
 */
import {
  Effect,
  Exit,
  FileSystem,
  Path,
  type PlatformError,
  Ref,
  Scope,
} from "effect";
import { jsonlLine } from "../platform/command-result";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { RefusedError } from "../platform/refusals";
import { activateSource } from "../records/activation";
import type { EventRecord } from "../records/events";
import { initialSampleEvents } from "../records/source-checks";
import { threadStructure } from "../records/threads";
import { type StoredData, writeData } from "../source/data";
import {
  isHtmlElement,
  parseSourceDocument,
  type SourceDocument,
} from "../source/html";
import { writeLayerRecord } from "../source/layer";
import type { RevisionArtifact, RevisionCache } from "../source/revisions";
import { MEDIA_DIR } from "../source/urls";
import {
  canonicalPath,
  startLog,
  statIfExists,
  walkDirectoryFiles,
} from "../storage/files";
import {
  captureSampleCandidate,
  type ExecutingArtifact,
  type ServingRuntimeService,
} from "./runtime";
import { randomHex } from "./security";

const textEncoder = new TextEncoder();

export interface LiveSampleEntry {
  readonly id: string;
  readonly directory: string;
  readonly assetRoot: string | null;
  readonly children: SampleRegistry;
  readonly close: Effect.Effect<void>;
}

interface CreateLiveSampleInput {
  readonly parentDir: string;
  readonly executing: ExecutingArtifact;
  readonly events: ReadonlyArray<EventRecord>;
  readonly data: StoredData;
  readonly templateId?: string | undefined;
  readonly messageId?: string | undefined;
  readonly source?: string | undefined;
  readonly assetRoot: string | null;
}

export interface SampleRegistry {
  readonly create: (
    input: CreateLiveSampleInput,
  ) => Effect.Effect<
    LiveSampleEntry,
    | RefusedError
    | FileLockError
    | LockTimeoutError
    | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
  >;
  readonly get: (identity: string) => Effect.Effect<LiveSampleEntry | undefined>;
  readonly release: (identity: string) => Effect.Effect<boolean>;
  readonly releaseAll: Effect.Effect<void>;
}

const hasExplicitHeadAndBody = (document: SourceDocument): boolean => {
  let hasHead = false;
  let hasBody = false;
  const walk = (
    nodes: ReadonlyArray<(typeof document.tree.childNodes)[number]>,
  ): void => {
    for (const node of nodes) {
      if (!isHtmlElement(node)) continue;
      if (node.sourceCodeLocation?.startTag !== undefined) {
        if (node.tagName === "head") hasHead = true;
        if (node.tagName === "body") hasBody = true;
      }
      walk(node.childNodes);
    }
  };
  walk(document.tree.childNodes);
  return hasHead && hasBody;
};

const copyDirectoryTree = Effect.fnUntraced(function* (
  sourceDir: string,
  targetDir: string,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const info = yield* statIfExists(sourceDir);
  if (info?.type !== "Directory") return;
  const files = yield* walkDirectoryFiles(sourceDir, {
    includeDotfiles: false,
    regularFilesOnly: true,
  });
  for (const file of files) {
    const dest = pathService.join(targetDir, file.relPath);
    yield* fs.makeDirectory(pathService.dirname(dest), { recursive: true });
    yield* fs.writeFile(dest, yield* fs.readFile(file.fullPath));
  }
});

/**
 * Create an Effect-scoped registry of live child samples whose temporary
 * directories are cleaned up automatically on `release` or scope exit.
 */
export const makeSampleRegistry = Effect.fn("samples.makeSampleRegistry")(
  function* (): Effect.fn.Return<
    SampleRegistry,
    never,
    Scope.Scope | FileSystem.FileSystem
  > {
    const scope = yield* Scope.Scope;
    const fs = yield* FileSystem.FileSystem;
    const mapRef = yield* Ref.make(new Map<string, LiveSampleEntry>());

    const releaseAll: Effect.Effect<void> = Effect.gen(function* () {
      const entries = yield* Ref.getAndSet(
        mapRef,
        new Map<string, LiveSampleEntry>(),
      );
      for (const entry of entries.values()) {
        yield* entry.close;
      }
    });

    yield* Scope.addFinalizer(scope, releaseAll);

    const create: SampleRegistry["create"] = Effect.fn("SampleRegistry.create")(
      function* (input) {
        const fsSvc = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const {
          parentDir,
          executing,
          events,
          data,
          templateId,
          messageId,
          source,
          assetRoot,
        } = input;

        let htmlBytes: Uint8Array;
        let seeded: ReadonlyArray<string> = [];

        if (source !== undefined) {
          htmlBytes = textEncoder.encode(source);
        } else {
          let holder: SourceDocument | undefined;
          if (messageId === undefined) {
            holder = executing.document;
          } else {
            const folded = threadStructure(events);
            holder = folded.fragments.get(messageId);
          }
          if (holder === undefined) {
            return yield* new RefusedError({
              reason: `no message ${JSON.stringify(messageId)} holds HTML`,
            });
          }
          const matched = holder.samples.find(
            (sample) => sample.attrs["id"] === templateId,
          );
          if (matched === undefined) {
            return yield* new RefusedError({
              reason:
                `unknown sample template ${JSON.stringify(templateId)}` +
                (messageId !== undefined
                  ? ` in message ${JSON.stringify(messageId)}`
                  : ""),
            });
          }
          const contracts = new Map<string, string>();
          for (const [name, entry] of Object.entries(data.sources)) {
            if (typeof entry.contract === "string") {
              contracts.set(name, entry.contract);
            }
          }
          const seedResult = yield* initialSampleEvents({
            pageDir: parentDir,
            parent: executing.document,
            parentEvents: events,
            holder,
            template: matched,
            registry: executing.registry,
            contracts,
          }).pipe(
            Effect.catchTag("CheckRejectedError", (err) =>
              Effect.fail(
                new RefusedError({
                  reason: err.findings.map((f) => f.text).join("; "),
                }),
              ),
            ),
          );
          htmlBytes = textEncoder.encode(matched.document.html);
          seeded = seedResult.events.map((ev) => {
            const { seq: _seq,...withoutSeq } = ev;
            return jsonlLine(withoutSeq);
          });
        }

        const tempDir = yield* fsSvc.makeTempDirectory({
          prefix: "leaf-sample-",
        });
        const canonicalChild = yield* canonicalPath(tempDir);

        const cleanupDir = fs
         .remove(canonicalChild, { recursive: true, force: true })
         .pipe(Effect.ignore);

        yield* Effect.gen(function* () {
          for (const [logical, resource] of executing.artifact.resources) {
            const rel = logical.replace(/^\/+/, "");
            const target = pathService.join(canonicalChild, rel);
            yield* fsSvc.makeDirectory(pathService.dirname(target), {
              recursive: true,
            });
            yield* fsSvc.writeFile(target, resource.data);
          }

          yield* writeLayerRecord(canonicalChild, {
            packages: executing.artifact.packages,
          });

          for (const [relDir, files] of executing.packageCopies) {
            for (const [relFile, bytes] of files) {
              const target = pathService.join(canonicalChild, relDir, relFile);
              yield* fsSvc.makeDirectory(pathService.dirname(target), {
                recursive: true,
              });
              yield* fsSvc.writeFile(target, bytes);
            }
          }

          yield* copyDirectoryTree(
            pathService.join(parentDir, MEDIA_DIR),
            pathService.join(canonicalChild, MEDIA_DIR),
          );

          const dataToWrite: Record<
            string,
            {
              readonly contract: string;
              readonly run: string;
              readonly updated: string;
              readonly value: unknown;
            }
          > = {};
          for (const [name, entry] of Object.entries(data.sources)) {
            if (
              "value" in entry &&
              typeof entry.contract === "string" &&
              typeof entry.run === "string" &&
              typeof entry.updated === "string"
            ) {
              dataToWrite[name] = {
                contract: entry.contract,
                run: entry.run,
                updated: entry.updated,
                value: entry.value,
              };
            }
          }
          yield* writeData(canonicalChild, dataToWrite);

          yield* fsSvc.writeFile(
            pathService.join(canonicalChild, "index.html"),
            htmlBytes,
          );
          yield* startLog(canonicalChild, seeded);

          const activated = yield* activateSource(canonicalChild).pipe(
            Effect.catchTags({
              EventRefusedError: (err) =>
                Effect.fail(new RefusedError({ reason: err.message })),
              DuplicateEventIdError: (err) =>
                Effect.fail(new RefusedError({ reason: err.message })),
            }),
          );
          if (activated.error !== null) {
            return yield* new RefusedError({
              reason: `invalid sample: ${activated.error}`,
            });
          }
        }).pipe(Effect.onError(() => cleanupDir));
        const childScope = yield* Scope.make();
        const children = yield* makeSampleRegistry().pipe(
          Effect.provideService(Scope.Scope, childScope),
        );
        const close = Effect.gen(function* () {
          yield* Scope.close(childScope, Exit.void).pipe(Effect.ignore);
          yield* cleanupDir;
        });

        const identity = randomHex(16);
        const entry: LiveSampleEntry = {
          id: identity,
          directory: canonicalChild,
          assetRoot,
          children,
          close,
        };
        yield* Ref.update(mapRef, (current) => {
          const next = new Map(current);
          next.set(identity, entry);
          return next;
        });
        return entry;
      },
    );

    const get: SampleRegistry["get"] = (identity) =>
      Ref.get(mapRef).pipe(Effect.map((m) => m.get(identity)));

    const release: SampleRegistry["release"] = Effect.fn(
      "SampleRegistry.release",
    )(function* (identity) {
      const removed = yield* Ref.modify(mapRef, (current) => {
        const existing = current.get(identity);
        if (existing === undefined) return [undefined, current] as const;
        const next = new Map(current);
        next.delete(identity);
        return [existing, next] as const;
      });
      if (removed === undefined) return false;
      yield* removed.close;
      return true;
    });

    return { create, get, release, releaseAll };
  },
);

export interface SnapshotSampleSeed {
  readonly executing: ExecutingArtifact;
  readonly artifact: RevisionArtifact;
  readonly holder?: SourceDocument | undefined;
  readonly templateAttrs?: Readonly<Record<string, string>> | undefined;
}

/**
 * Validate and capture an in-memory child sample for read-only snapshot/preview
 * mode (reuses `captureSampleCandidate` and `runtime.executingChild`).
 */
export const buildSnapshotSampleSeed = Effect.fn(
  "samples.buildSnapshotSampleSeed",
)(function* (options: {
  readonly parentArtifact: ExecutingArtifact;
  readonly parentEvents: ReadonlyArray<EventRecord>;
  readonly runtime: ServingRuntimeService;
  readonly template?: string | undefined;
  readonly source?: string | undefined;
  readonly message?: string | undefined;
}): Effect.fn.Return<
  SnapshotSampleSeed,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const { parentArtifact, parentEvents, runtime, template, source, message } =
    options;

  if (source !== undefined) {
    const childDocument = parseSourceDocument(source);
    if (!hasExplicitHeadAndBody(childDocument)) {
      return yield* new RefusedError({
        reason: "invalid sample: document must have explicit <head> and <body>",
      });
    }
    const childArtifact = yield* captureSampleCandidate(
      parentArtifact,
      childDocument,
      runtime.publicModules,
    );
    return {
      executing: runtime.executingChild(
        parentArtifact,
        childArtifact,
        childDocument,
      ),
      artifact: childArtifact,
    };
  }

  let holder: SourceDocument | undefined;
  if (message !== undefined) {
    holder = threadStructure(parentEvents).fragments.get(message);
    if (holder === undefined) {
      return yield* new RefusedError({
        reason: `no message ${JSON.stringify(message)} holds HTML`,
      });
    }
  } else {
    holder = parentArtifact.document;
  }

  const matched = holder.samples.find(
    (sample) => sample.attrs["id"] === template,
  );
  if (matched === undefined) {
    return yield* new RefusedError({
      reason:
        `unknown sample template ${JSON.stringify(template)}` +
        (message !== undefined ? ` in message ${JSON.stringify(message)}` : ""),
    });
  }

  const childArtifact = yield* captureSampleCandidate(
    parentArtifact,
    matched.document,
    runtime.publicModules,
  );
  return {
    executing: runtime.executingChild(
      parentArtifact,
      childArtifact,
      matched.document,
    ),
    artifact: childArtifact,
    holder,
    templateAttrs: matched.attrs,
  };
});
