/**
 * Disposable child sample pages built from authored `<template data-sample>`
 * elements or generated HTML source.
 *
 * One unified creation path serves live, preview, and publication parents:
 * each sample allocates a scoped temporary directory holding the parent
 * revision's frozen resources, layer selection, local package copies, media,
 * and data snapshot, activates it, and constructs its child `PageSource` and
 * nested `SampleRegistry` inside the sample's own `Scope`. Releasing the
 * sample or closing the server scope finalizes the child source and deletes
 * the directory atomically.
 */
import { Effect, Exit, FileSystem, Path, type PlatformError, Ref, Scope } from "effect";
import { jsonlLine } from "../platform/command-result";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { RefusedError } from "../platform/refusals";
import { randomHex } from "../platform/util";
import { activateSource } from "../records/activation";
import type { EventRecord } from "../records/events";
import { initialSampleEvents } from "../records/source-checks";
import { threadStructure } from "../records/threads";
import { type StoredData, writeData } from "../source/data";
import type { SourceDocument } from "../source/html";
import { writeLayerRecord } from "../source/layer";
import type { RevisionCache } from "../source/revisions";
import { MEDIA_DIR } from "../source/urls";
import {
  canonicalPath,
  startLog,
  statIfExists,
  walkDirectoryFiles,
} from "../storage/files";
import type { PageSource } from "./page-source";
import type { ExecutingArtifact } from "./runtime";

const textEncoder = new TextEncoder();

export interface LiveSampleEntry {
  readonly id: string;
  readonly directory: string;
  readonly assetRoot: string | null;
  readonly source: PageSource;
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

export type MakeChildSource = (
  childDir: string,
) => Effect.Effect<PageSource, RefusedError | PlatformError.PlatformError, Scope.Scope>;

export interface SampleRegistry {
  readonly create: (
    input: CreateLiveSampleInput,
  ) => Effect.Effect<
    LiveSampleEntry,
    RefusedError | FileLockError | LockTimeoutError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
  >;
  readonly get: (identity: string) => Effect.Effect<LiveSampleEntry | undefined>;
  readonly release: (identity: string) => Effect.Effect<boolean>;
  readonly releaseAll: Effect.Effect<void>;
}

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
 * Create an Effect-scoped registry of child samples whose `PageSource` and
 * temporary directory are owned by each sample's own `Scope`.
 */
export const makeSampleRegistry = Effect.fn("samples.makeSampleRegistry")(function* (
  makeChildSource: MakeChildSource,
): Effect.fn.Return<SampleRegistry, never, Scope.Scope | FileSystem.FileSystem> {
  const scope = yield* Scope.Scope;
  const fs = yield* FileSystem.FileSystem;
  const mapRef = yield* Ref.make(new Map<string, LiveSampleEntry>());

  const releaseAll: Effect.Effect<void> = Effect.gen(function* () {
    const entries = yield* Ref.getAndSet(mapRef, new Map<string, LiveSampleEntry>());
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
          const { seq: _seq, ...withoutSeq } = ev;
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

      const childScope = yield* Scope.make();
      const closeChild = Effect.gen(function* () {
        yield* Scope.close(childScope, Exit.void).pipe(Effect.ignore);
        yield* cleanupDir;
      });

      const { childSource, children } = yield* Effect.gen(function* () {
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

        const builtSource = yield* makeChildSource(canonicalChild).pipe(
          Effect.provideService(Scope.Scope, childScope),
        );
        const nested = yield* makeSampleRegistry(makeChildSource).pipe(
          Effect.provideService(Scope.Scope, childScope),
        );
        return { childSource: builtSource, children: nested };
      }).pipe(Effect.onError(() => closeChild));

      const identity = randomHex(16);
      const entry: LiveSampleEntry = {
        id: identity,
        directory: canonicalChild,
        assetRoot,
        source: childSource,
        children,
        close: closeChild,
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

  const release: SampleRegistry["release"] = Effect.fn("SampleRegistry.release")(
    function* (identity) {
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
    },
  );

  return { create, get, release, releaseAll };
});
