/**
 * Process-backed leases and page/serving lock helpers built on `FileLock`
 * (`src/leaf/base/leases.py`).
 *
 * Lease files are stable coordination points whose liveness is proved solely by
 * the kernel's exclusive `flock(2)` lease. Wait, fork-lane, and follower leases
 * store the page protocol spoken by their holder so a newer Leaf never trusts a
 * watcher that cannot read its pages (`leaseSpeaksHere`).
 */
import {
  Context,
  type Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Predicate,
  Schema,
  type Scope,
} from "effect";
import * as fs from "node:fs";
import kernelRegistry from "../../browser/runtime/kernel-registry.json";
import {
  FileLock,
  FileLockError,
  type HeldLock,
  type LockTimeoutError,
  type StartLock,
  type TakeLeaseOptions,
  writeAllSync,
} from "./file-lock";
import type { PosixError } from "./posix";

export const SERVER_LOCK = "server.lock";
export const SERVING_LOCK = "serving.lock";
export const WAITER_LOCK = "waiter.lock";

const KERNEL_PROTOCOL = kernelRegistry.$events.protocol;
const textEncoder = new TextEncoder();

export class ServerChangingError extends Schema.TaggedError<
  ServerChangingError,
  { readonly brand: unique symbol }
>()("ServerChangingError", {
  pageDir: Schema.String,
  reason: Schema.String,
}) {
  override get message(): string {
    return this.reason;
  }
}

const decodeJsonObject = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

const writeLeaseMetadata = (
  fd: number,
  leasePath: string,
  bytes: Uint8Array,
): Effect.Effect<void, FileLockError> =>
  Effect.try({
    try: () => {
      fs.ftruncateSync(fd, 0);
      writeAllSync(fd, bytes);
      fs.fsyncSync(fd);
    },
    catch: (cause) =>
      new FileLockError({
        path: leasePath,
        operation: "prepare",
        message: `Failed writing lease metadata to ${leasePath}: ${String(cause)}`,
        cause,
      }),
  });

export interface LeasesService {
  readonly tryAcquire: (
    leasePath: string,
    options?: TakeLeaseOptions,
  ) => Effect.Effect<Option.Option<HeldLock>, FileLockError, Scope.Scope>;
  readonly isHeld: (leasePath: string) => Effect.Effect<boolean>;
  readonly supersede: (
    leasePath: string,
    content?: Uint8Array | string,
  ) => Effect.Effect<HeldLock, FileLockError, Scope.Scope>;
  readonly pageLocked: <A, E, R>(
    pageDir: string,
    use: (lock: HeldLock) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | FileLockError | LockTimeoutError, R>;
  readonly acquireServing: (
    pageDir: string,
    options?: { readonly deadline?: Duration.Input | undefined },
  ) => Effect.Effect<StartLock, ServerChangingError | FileLockError, Scope.Scope>;
  readonly takeWaitLease: (
    leasePath: string,
    options?: {
      readonly supersede?: boolean | undefined;
      readonly protocol?: number | undefined;
    },
  ) => Effect.Effect<Option.Option<HeldLock>, FileLockError, Scope.Scope>;
  readonly leaseSpeaksHere: (
    leasePath: string | undefined,
    minProtocol?: number,
  ) => Effect.Effect<boolean>;
  readonly takeAdapterLease: (
    leasePath: string,
    runningProvenance: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<Option.Option<HeldLock>, FileLockError, Scope.Scope>;
  readonly readAdapterLeaf: (
    leasePath: string,
  ) => Effect.Effect<Readonly<Record<string, unknown>> | undefined>;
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
                  message: `Failed creating lease parent directory for ${targetPath}: ${cause.message}`,
                  cause,
                }),
            ),
          );

      const tryAcquire = Effect.fn("Leases.tryAcquire")(function* (
        leasePath: string,
        options?: TakeLeaseOptions,
      ): Effect.fn.Return<Option.Option<HeldLock>, FileLockError, Scope.Scope> {
        yield* ensureParentDir(leasePath);
        return yield* locks.takeLease(leasePath, options);
      });

      const isHeld = Effect.fn("Leases.isHeld")(function* (
        leasePath: string,
      ): Effect.fn.Return<boolean> {
        return yield* locks.probeHeld(leasePath);
      });

      const supersede = Effect.fn("Leases.supersede")(function* (
        leasePath: string,
        content?: Uint8Array | string,
      ): Effect.fn.Return<HeldLock, FileLockError, Scope.Scope> {
        yield* ensureParentDir(leasePath);
        return yield* locks.supersede(leasePath, content);
      });

      const pageLocked = <A, E, R>(
        pageDir: string,
        use: (lock: HeldLock) => Effect.Effect<A, E, R>,
      ): Effect.Effect<A, E | FileLockError | LockTimeoutError, R> =>
        locks.withLock(pageDir, use, { directory: true });

      const acquireServing = Effect.fn("Leases.acquireServing")(function* (
        pageDir: string,
        options?: { readonly deadline?: Duration.Input | undefined },
      ): Effect.fn.Return<
        StartLock,
        ServerChangingError | FileLockError,
        Scope.Scope
      > {
        const lockPath = pathService.join(pageDir, SERVING_LOCK);
        return yield* locks
          .acquireForStart(lockPath, options)
          .pipe(
            Effect.catchTag(
              "LockTimeoutError",
              () =>
                new ServerChangingError({
                  pageDir,
                  reason: `another change to ${pageDir}'s server is still under way`,
                }),
            ),
          );
      });

      const takeWaitLease = Effect.fn("Leases.takeWaitLease")(function* (
        leasePath: string,
        options?: {
          readonly supersede?: boolean | undefined;
          readonly protocol?: number | undefined;
        },
      ): Effect.fn.Return<Option.Option<HeldLock>, FileLockError, Scope.Scope> {
        const speaks = textEncoder.encode(
          String(options?.protocol ?? KERNEL_PROTOCOL),
        );
        if (options?.supersede) {
          const held = yield* supersede(leasePath, speaks);
          return Option.some(held);
        }
        return yield* tryAcquire(leasePath, {
          prepare: (fd) => writeLeaseMetadata(fd, leasePath, speaks),
        });
      });

      const leaseSpeaksHere = Effect.fn("Leases.leaseSpeaksHere")(function* (
        leasePath: string | undefined,
        minProtocol: number = KERNEL_PROTOCOL,
      ): Effect.fn.Return<boolean> {
        if (leasePath === undefined || leasePath.length === 0) return false;
        if (!(yield* isHeld(leasePath))) return false;
        const text = yield* fsService
          .readFileString(leasePath)
          .pipe(Effect.orElseSucceed(() => undefined));
        if (text === undefined) return false;
        const trimmed = text.trim();
        if (!/^[0-9]+$/.test(trimmed)) return false;
        return Number.parseInt(trimmed, 10) >= minProtocol;
      });

      const takeAdapterLease = Effect.fn("Leases.takeAdapterLease")(function* (
        leasePath: string,
        runningProvenance: Readonly<Record<string, unknown>>,
      ): Effect.fn.Return<Option.Option<HeldLock>, FileLockError, Scope.Scope> {
        const encoded = textEncoder.encode(JSON.stringify(runningProvenance));
        return yield* tryAcquire(leasePath, {
          prepare: (fd) => writeLeaseMetadata(fd, leasePath, encoded),
        });
      });

      const readAdapterLeaf = Effect.fn("Leases.readAdapterLeaf")(function* (
        leasePath: string,
      ): Effect.fn.Return<Readonly<Record<string, unknown>> | undefined> {
        if (!(yield* isHeld(leasePath))) return undefined;
        const text = yield* fsService
          .readFileString(leasePath)
          .pipe(Effect.orElseSucceed(() => undefined));
        if (text === undefined || text.trim().length === 0) return undefined;
        const decoded = decodeJsonObject(text);
        return Option.isSome(decoded) && Predicate.isObject(decoded.value)
          ? decoded.value
          : undefined;
      });

      return Leases.of({
        tryAcquire,
        isHeld,
        supersede,
        pageLocked,
        acquireServing,
        takeWaitLease,
        leaseSpeaksHere,
        takeAdapterLease,
        readAdapterLeaf,
      });
    }),
  );

  static readonly layer: Layer.Layer<
    Leases,
    PosixError,
    FileSystem.FileSystem | Path.Path
  > = Leases.layerNoDeps.pipe(Layer.provide(FileLock.layer));
}
