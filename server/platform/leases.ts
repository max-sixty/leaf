/**
 * Process-backed lease conventions built on `FileLock`.
 *
 * Thin `FileLock` pass-throughs (`probeHeld`, `withLock`, `takeLease`,
 * `supersede`) live on `FileLock` directly. This module owns the Leaf-specific
 * semantics layered on top: writing protocol or adapter provenance metadata
 * into a lease (`takeLease`, `supersede`), verifying protocol currency
 * (`leaseSpeaksHere`), and reading the JSON a holder wrote (`readLeaseRecord`).
 */
import {
  Context,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Schema,
  type Scope,
} from "effect";
import { errorMessage } from "./refusals";
import kernelRegistry from "../../browser/runtime/kernel-registry.json";
import { FileLock, FileLockError, type HeldLock } from "./file-lock";

export const SERVER_LOCK = "server.lock";
export const WAITER_LOCK = "waiter.lock";
export const VIEWER_LOCK = "viewer.lock";

/** Default budget for cross-process lifecycle waits (detached startup answers). */
export const LIFECYCLE_WAIT_TIMEOUT = Duration.seconds(30);

export const KERNEL_PROTOCOL: number = kernelRegistry.$events.protocol;

export type AdapterLeaseContent = {
  readonly protocol: number;
  readonly [key: string]: unknown;
};

export type LeaseContent = string | AdapterLeaseContent;

const decodeJsonObject = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

const readHeldText = Effect.fnUntraced(function* (
  locks: FileLock["Service"],
  fsService: FileSystem.FileSystem,
  leasePath: string,
): Effect.fn.Return<string | undefined> {
  if (!(yield* locks.probeHeld(leasePath))) return undefined;
  const text = yield* fsService
    .readFileString(leasePath)
    .pipe(Effect.orElseSucceed(() => undefined));
  const trimmed = text?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined;
});

/**
 * Read the JSON object the holder of a lease wrote in it, such as a Codex adapter's
 * provenance, which tells its `.wait` lease from a plain protocol watcher's.
 */
export const readLeaseRecord = Effect.fn("leases.readLeaseRecord")(function* (
  leasePath: string,
): Effect.fn.Return<
  Readonly<Record<string, unknown>> | undefined,
  never,
  FileLock | FileSystem.FileSystem
> {
  const text = yield* readHeldText(
    yield* FileLock,
    yield* FileSystem.FileSystem,
    leasePath,
  );
  return text === undefined ? undefined : Option.getOrUndefined(decodeJsonObject(text));
});

const encodeContent = (content: LeaseContent | undefined): string => {
  if (content === undefined) return String(KERNEL_PROTOCOL);
  return typeof content === "string" ? content : JSON.stringify(content);
};

export interface LeasesService {
  /**
   * Acquire a metadata-bearing lease (wait or fork-lane) when unheld, ensuring
   * its parent directory exists. Defaults to writing `KERNEL_PROTOCOL`.
   */
  readonly takeLease: (
    leasePath: string,
    content?: LeaseContent,
  ) => Effect.Effect<Option.Option<HeldLock>, FileLockError, Scope.Scope>;
  /**
   * Atomically supersede a metadata-bearing lease (wait or fork-lane), ensuring
   * its parent directory exists. Defaults to writing `KERNEL_PROTOCOL`.
   */
  readonly supersede: (
    leasePath: string,
    content?: LeaseContent,
  ) => Effect.Effect<HeldLock, FileLockError, Scope.Scope>;
  readonly leaseSpeaksHere: (leasePath: string | undefined) => Effect.Effect<boolean>;
}

export class Leases extends Context.Service<Leases, LeasesService>()(
  "leaf/server/platform/Leases",
) {
  static readonly layerNoDeps: Layer.Layer<
    Leases,
    never,
    FileLock | FileSystem.FileSystem | Path.Path
  > = Layer.effect(
    Leases,
    Effect.gen(function* () {
      const locks = yield* FileLock;
      const fsService = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;

      const ensureParentDir = (
        targetPath: string,
      ): Effect.Effect<void, FileLockError> =>
        fsService
          .makeDirectory(pathService.dirname(targetPath), { recursive: true })
          .pipe(
            Effect.mapError(
              (cause) =>
                new FileLockError({
                  path: targetPath,
                  operation: "mkdir",
                  message: `Failed creating lease parent directory for ${targetPath}: ${errorMessage(cause)}`,
                  cause,
                }),
            ),
          );

      const takeLease = Effect.fn("Leases.takeLease")(function* (
        leasePath: string,
        content?: LeaseContent,
      ): Effect.fn.Return<Option.Option<HeldLock>, FileLockError, Scope.Scope> {
        yield* ensureParentDir(leasePath);
        return yield* locks.takeLease(leasePath, encodeContent(content));
      });

      const supersede = Effect.fn("Leases.supersede")(function* (
        leasePath: string,
        content?: LeaseContent,
      ): Effect.fn.Return<HeldLock, FileLockError, Scope.Scope> {
        yield* ensureParentDir(leasePath);
        return yield* locks.supersede(leasePath, encodeContent(content));
      });

      const leaseSpeaksHere = Effect.fn("Leases.leaseSpeaksHere")(function* (
        leasePath: string | undefined,
      ): Effect.fn.Return<boolean> {
        if (leasePath === undefined || leasePath.length === 0) return false;
        const trimmed = yield* readHeldText(locks, fsService, leasePath);
        if (trimmed === undefined) return false;
        if (trimmed === String(KERNEL_PROTOCOL)) return true;
        const decoded = decodeJsonObject(trimmed);
        return Option.isSome(decoded) && decoded.value["protocol"] === KERNEL_PROTOCOL;
      });

      return Leases.of({
        takeLease,
        supersede,
        leaseSpeaksHere,
      });
    }),
  );

  static readonly layer: Layer.Layer<Leases, never, FileSystem.FileSystem | Path.Path> =
    Leases.layerNoDeps.pipe(Layer.provide(FileLock.layer));
}
