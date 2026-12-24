/**
 * Kernel `flock(2)` serialization and process-backed leases.
 *
 * Each acquisition attempt opens its descriptor inside a child `Scope` via
 * `Effect.acquireRelease`, waits interruptibly on non-blocking `LOCK_EX |
 * LOCK_NB` contention using `Schedule.spaced`, verifies `stillNamed`, and
 * transfers the winning child scope to the caller's `Scope`. A failed or
 * replaced attempt closes its child scope immediately, so retries run outside
 * any uninterruptible mask and cancel cleanly.
 *
 * Two lock types enforce release semantics:
 * - `HeldLock` (`acquire`, `withLock`, `takeLease`, `supersede`): calls
 *   `flock(LOCK_UN)` before `close(fd)` so concurrently forked children cannot
 *   keep a released lock held until `exec`.
 * - `StartLock` (`acquireForStart`): calls `close(fd)` in the parent without
 *   `flock(LOCK_UN)` so a detached child's inherited open-file description
 *   keeps the lock held until the child answers or exits.
 */
import {
  Context,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Schedule,
  Schema,
  Scope,
} from "effect";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { LOCK_EX, LOCK_NB, LOCK_SH, LOCK_UN, Posix, type PosixError } from "./posix";

export class LockTimeoutError extends Schema.TaggedError<
  LockTimeoutError,
  { readonly brand: unique symbol }
>()("LockTimeoutError", {
  path: Schema.String,
  message: Schema.String,
}) {}

export class FileLockError extends Schema.TaggedError<
  FileLockError,
  { readonly brand: unique symbol }
>()("FileLockError", {
  path: Schema.String,
  operation: Schema.String,
  errno: Schema.optional(Schema.Int),
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

export interface HeldLock {
  readonly _tag: "HeldLock";
  readonly fd: number;
  readonly path: string;
  readonly stillNamed: Effect.Effect<boolean, FileLockError>;
}

export interface StartLock {
  readonly _tag: "StartLock";
  readonly fd: number;
  readonly path: string;
  readonly stillNamed: Effect.Effect<boolean, FileLockError>;
}

export interface AcquireOptions {
  /** Opens with `O_RDWR` only (never `O_CREAT`), preventing recreation of deleted `events.jsonl`. */
  readonly openExisting?: boolean | undefined;
  /** Opens an existing directory with `O_RDONLY | O_DIRECTORY` (`leases.page_locked`). */
  readonly directory?: boolean | undefined;
  /** Maximum duration to wait on contention before failing with `LockTimeoutError`. */
  readonly deadline?: Duration.Input | undefined;
  /** Interval between non-blocking `LOCK_EX | LOCK_NB` retries (default `10 millis`). */
  readonly pollInterval?: Duration.Input | undefined;
}

export interface TakeLeaseOptions {
  /** Runs under a momentary shared lock before promotion to `LOCK_EX`. */
  readonly prepare?: ((fd: number) => Effect.Effect<void, FileLockError>) | undefined;
  readonly pollInterval?: Duration.Input | undefined;
}

const DEFAULT_POLL_INTERVAL: Duration.Input = "10 millis";
const CONTENDED_ERRNOS = new Set([
  os.constants.errno.EWOULDBLOCK,
  os.constants.errno.EAGAIN,
]);

const errorCode = (cause: unknown): string | undefined =>
  typeof cause === "object" && cause !== null && "code" in cause
    ? String((cause as { code?: unknown }).code)
    : undefined;

const errorErrno = (cause: unknown): number | undefined => {
  if (typeof cause === "object" && cause !== null && "errno" in cause) {
    const raw = (cause as { errno?: unknown }).errno;
    if (typeof raw === "number" && Number.isInteger(raw)) {
      return Math.abs(raw);
    }
  }
  return undefined;
};

const closeFdQuiet = (fd: number): void => {
  try {
    fs.closeSync(fd);
  } catch {
    // Descriptor already closed during unwind.
  }
};

const fsyncDirectory = (dirPath: string): void => {
  const dirFd = fs.openSync(
    dirPath,
    fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY ?? 0),
  );
  try {
    fs.fsyncSync(dirFd);
  } finally {
    closeFdQuiet(dirFd);
  }
};

class Contended extends Schema.TaggedError<
  Contended,
  { readonly brand: unique symbol }
>()("Contended", {}) {}

export class FileLock extends Context.Service<
  FileLock,
  {
    acquire(
      filePath: string,
      options?: AcquireOptions,
    ): Effect.Effect<HeldLock, LockTimeoutError | FileLockError, Scope.Scope>;
    withLock<A, E, R>(
      filePath: string,
      use: (lock: HeldLock) => Effect.Effect<A, E, R>,
      options?: AcquireOptions,
    ): Effect.Effect<A, E | LockTimeoutError | FileLockError, R>;
    acquireForStart(
      filePath: string,
      options?: Omit<AcquireOptions, "openExisting" | "directory">,
    ): Effect.Effect<StartLock, LockTimeoutError | FileLockError, Scope.Scope>;
    takeLease(
      filePath: string,
      options?: TakeLeaseOptions,
    ): Effect.Effect<Option.Option<HeldLock>, FileLockError, Scope.Scope>;
    probeHeld(filePath: string): Effect.Effect<boolean>;
    supersede(
      filePath: string,
      content?: Uint8Array | string,
    ): Effect.Effect<HeldLock, FileLockError, Scope.Scope>;
    stillNamed(lock: HeldLock | StartLock): Effect.Effect<boolean, FileLockError>;
  }
>()("leaf/server/platform/FileLock") {
  static readonly layerNoDeps: Layer.Layer<FileLock, never, Posix> = Layer.effect(
    FileLock,
    Effect.gen(function* () {
      const posix = yield* Posix;

      const checkStillNamed = Effect.fnUntraced(function* (
        fd: number,
        filePath: string,
      ): Effect.fn.Return<boolean, FileLockError> {
        return yield* Effect.try({
          try: () => {
            const held = fs.fstatSync(fd, { bigint: true });
            let current: fs.BigIntStats;
            try {
              current = fs.statSync(filePath, { bigint: true });
            } catch (cause) {
              if (errorCode(cause) === "ENOENT") return false;
              throw cause;
            }
            return held.dev === current.dev && held.ino === current.ino;
          },
          catch: (cause) =>
            new FileLockError({
              path: filePath,
              operation: "stillNamed",
              errno: errorErrno(cause),
              message: `Failed to verify inode identity for ${filePath}`,
              cause,
            }),
        });
      });

      const openScoped = (
        filePath: string,
        flags: number,
        unlockOnRelease: boolean,
        mode = 0o666,
      ) =>
        Effect.acquireRelease(
          Effect.try({
            try: () => fs.openSync(filePath, flags, mode),
            catch: (cause) =>
              new FileLockError({
                path: filePath,
                operation: "open",
                errno: errorErrno(cause),
                message: `Failed to open ${filePath}: ${String(cause)}`,
                cause,
              }),
          }),
          (fd) =>
            Effect.sync(() => {
              if (unlockOnRelease) {
                posix.flock(fd, LOCK_UN);
              }
              closeFdQuiet(fd);
            }),
        );

      const tryLock = (fd: number, filePath: string, operation: number) =>
        Effect.suspend((): Effect.Effect<void, Contended | FileLockError> => {
          const err = posix.flock(fd, operation);
          if (err === 0) return Effect.void;
          if (CONTENDED_ERRNOS.has(err)) return Effect.fail(new Contended());
          return Effect.fail(
            new FileLockError({
              path: filePath,
              operation: "flock",
              errno: err,
              message: `flock(${filePath}) failed with errno ${err}`,
            }),
          );
        });

      const waitExclusive = (
        fd: number,
        filePath: string,
        poll: Duration.Input,
      ): Effect.Effect<void, FileLockError> =>
        tryLock(fd, filePath, LOCK_EX | LOCK_NB).pipe(
          Effect.retry({
            while: (error) => error._tag === "Contended",
            schedule: Schedule.spaced(poll),
          }),
          Effect.catchTag("Contended", () =>
            Effect.die("unreachable contended error after unbounded retry"),
          ),
        );

      const acquireLoop = <Tag extends "HeldLock" | "StartLock">(
        filePath: string,
        flags: number,
        tag: Tag,
        options?: AcquireOptions,
      ): Effect.Effect<
        Tag extends "HeldLock" ? HeldLock : StartLock,
        LockTimeoutError | FileLockError,
        Scope.Scope
      > =>
        Effect.gen(function* () {
          const callerScope = yield* Scope.Scope;
          const poll = options?.pollInterval ?? DEFAULT_POLL_INTERVAL;
          const unlockOnRelease = tag === "HeldLock";

          const singleAttempt = Effect.gen(function* () {
            const attemptScope = yield* Scope.make();
            return yield* Effect.gen(function* () {
              const fd = yield* openScoped(filePath, flags, unlockOnRelease).pipe(
                Scope.provide(attemptScope),
              );
              yield* waitExclusive(fd, filePath, poll);
              const named = yield* checkStillNamed(fd, filePath);
              if (!named) {
                yield* Scope.close(attemptScope, Exit.void);
                return Option.none<Tag extends "HeldLock" ? HeldLock : StartLock>();
              }
              yield* Scope.addFinalizer(
                callerScope,
                Scope.close(attemptScope, Exit.void),
              );
              const lock = {
                _tag: tag,
                fd,
                path: filePath,
                stillNamed: checkStillNamed(fd, filePath),
              } as Tag extends "HeldLock" ? HeldLock : StartLock;
              return Option.some(lock);
            }).pipe(
              Effect.onError(() => Scope.close(attemptScope, Exit.void)),
              Effect.onInterrupt(() => Scope.close(attemptScope, Exit.void)),
            );
          });

          const loop = Effect.gen(function* () {
            while (true) {
              const maybe = yield* singleAttempt;
              if (Option.isSome(maybe)) return maybe.value;
            }
          });

          if (options?.deadline === undefined) {
            return yield* loop;
          }
          // Try once before applying a zero/expired deadline so a free lock still succeeds.
          const immediate = yield* Effect.gen(function* () {
            const attemptScope = yield* Scope.make();
            return yield* Effect.gen(function* () {
              const fd = yield* openScoped(filePath, flags, unlockOnRelease).pipe(
                Scope.provide(attemptScope),
              );
              const locked = yield* tryLock(fd, filePath, LOCK_EX | LOCK_NB).pipe(
                Effect.as(true),
                Effect.catchTag("Contended", () => Effect.succeed(false)),
              );
              if (!locked || !(yield* checkStillNamed(fd, filePath))) {
                yield* Scope.close(attemptScope, Exit.void);
                return Option.none<Tag extends "HeldLock" ? HeldLock : StartLock>();
              }
              yield* Scope.addFinalizer(
                callerScope,
                Scope.close(attemptScope, Exit.void),
              );
              return Option.some({
                _tag: tag,
                fd,
                path: filePath,
                stillNamed: checkStillNamed(fd, filePath),
              } as Tag extends "HeldLock" ? HeldLock : StartLock);
            }).pipe(
              Effect.onError(() => Scope.close(attemptScope, Exit.void)),
              Effect.onInterrupt(() => Scope.close(attemptScope, Exit.void)),
            );
          });
          if (Option.isSome(immediate)) return immediate.value;

          return yield* loop.pipe(
            Effect.timeoutOrElse({
              duration: options.deadline,
              orElse: () =>
                Effect.fail(
                  new LockTimeoutError({
                    path: filePath,
                    message: `${filePath} could not be acquired before the deadline`,
                  }),
                ),
            }),
          );
        });

      const acquire = Effect.fn("FileLock.acquire")(function* (
        filePath: string,
        options?: AcquireOptions,
      ) {
        const flags = options?.directory
          ? fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY ?? 0)
          : options?.openExisting
            ? fs.constants.O_RDWR
            : fs.constants.O_RDWR | fs.constants.O_CREAT;
        return yield* acquireLoop(filePath, flags, "HeldLock", options);
      });

      const withLock = <A, E, R>(
        filePath: string,
        use: (lock: HeldLock) => Effect.Effect<A, E, R>,
        options?: AcquireOptions,
      ): Effect.Effect<A, E | LockTimeoutError | FileLockError, R> =>
        Effect.scoped(acquire(filePath, options).pipe(Effect.flatMap(use)));

      const acquireForStart = Effect.fn("FileLock.acquireForStart")(function* (
        filePath: string,
        options?: Omit<AcquireOptions, "openExisting" | "directory">,
      ) {
        return yield* acquireLoop(
          filePath,
          fs.constants.O_RDWR | fs.constants.O_CREAT,
          "StartLock",
          options,
        );
      });

      const takeLease = Effect.fn("FileLock.takeLease")(function* (
        filePath: string,
        options?: TakeLeaseOptions,
      ): Effect.fn.Return<Option.Option<HeldLock>, FileLockError, Scope.Scope> {
        const callerScope = yield* Scope.Scope;
        const flags =
          fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_APPEND;
        const poll = options?.pollInterval ?? DEFAULT_POLL_INTERVAL;

        while (true) {
          const attemptScope = yield* Scope.make();
          const outcome = yield* Effect.gen(function* () {
            const fd = yield* openScoped(filePath, flags, true).pipe(
              Scope.provide(attemptScope),
            );
            if (options?.prepare !== undefined) {
              const gotShared = yield* tryLock(fd, filePath, LOCK_SH | LOCK_NB).pipe(
                Effect.as(true),
                Effect.catchTag("Contended", () => Effect.succeed(false)),
              );
              if (!gotShared) return "busy" as const;
              if (!(yield* checkStillNamed(fd, filePath))) return "retry" as const;
              yield* options.prepare(fd);
              yield* waitExclusive(fd, filePath, poll);
              if (!(yield* checkStillNamed(fd, filePath))) return "retry" as const;
              return fd;
            }
            const gotEx = yield* tryLock(fd, filePath, LOCK_EX | LOCK_NB).pipe(
              Effect.as(true),
              Effect.catchTag("Contended", () => Effect.succeed(false)),
            );
            if (gotEx) {
              return (yield* checkStillNamed(fd, filePath)) ? fd : ("retry" as const);
            }
            // Distinguish a live exclusive lease from a momentary probeHeld shared lock.
            const gotSh = yield* tryLock(fd, filePath, LOCK_SH | LOCK_NB).pipe(
              Effect.as(true),
              Effect.catchTag("Contended", () => Effect.succeed(false)),
            );
            return gotSh ? ("retry" as const) : ("busy" as const);
          }).pipe(
            Effect.onError(() => Scope.close(attemptScope, Exit.void)),
            Effect.onInterrupt(() => Scope.close(attemptScope, Exit.void)),
          );

          if (typeof outcome === "number") {
            yield* Scope.addFinalizer(
              callerScope,
              Scope.close(attemptScope, Exit.void),
            );
            return Option.some<HeldLock>({
              _tag: "HeldLock",
              fd: outcome,
              path: filePath,
              stillNamed: checkStillNamed(outcome, filePath),
            });
          }
          yield* Scope.close(attemptScope, Exit.void);
          if (outcome === "busy") return Option.none();
        }
      });

      const probeHeld = Effect.fn("FileLock.probeHeld")(function* (
        filePath: string,
      ): Effect.fn.Return<boolean> {
        while (true) {
          const outcome = yield* Effect.scoped(
            Effect.gen(function* () {
              const fd = yield* openScoped(filePath, fs.constants.O_RDONLY, false);
              const err = posix.flock(fd, LOCK_SH | LOCK_NB);
              const held = err !== 0;
              if (!held) posix.flock(fd, LOCK_UN);
              const named = yield* checkStillNamed(fd, filePath);
              return named ? Option.some(held) : Option.none<boolean>();
            }),
          ).pipe(Effect.orElseSucceed(() => Option.some(false)));
          if (Option.isSome(outcome)) return outcome.value;
        }
      });

      const supersede = Effect.fn("FileLock.supersede")(function* (
        filePath: string,
        content: Uint8Array | string = "",
      ): Effect.fn.Return<HeldLock, FileLockError, Scope.Scope> {
        const callerScope = yield* Scope.Scope;
        const dir = path.dirname(filePath);
        const stagedPath = path.join(
          dir,
          `${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(6).toString("hex")}`,
        );
        const bytes =
          typeof content === "string" ? new TextEncoder().encode(content) : content;

        const attemptScope = yield* Scope.make();
        let renamed = false;
        const fd = yield* Effect.gen(function* () {
          const opened = yield* openScoped(
            stagedPath,
            fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_TRUNC,
            true,
          ).pipe(Scope.provide(attemptScope));
          yield* waitExclusive(opened, stagedPath, DEFAULT_POLL_INTERVAL);
          yield* Effect.try({
            try: () => {
              if (bytes.byteLength > 0) {
                fs.writeSync(opened, bytes, 0, bytes.byteLength, 0);
              }
              fs.fsyncSync(opened);
              fs.renameSync(stagedPath, filePath);
              renamed = true;
              fsyncDirectory(dir);
            },
            catch: (cause) =>
              new FileLockError({
                path: filePath,
                operation: "supersede",
                errno: errorErrno(cause),
                message: `Failed to supersede lease ${filePath}: ${String(cause)}`,
                cause,
              }),
          });
          return opened;
        }).pipe(
          Effect.onError(() =>
            Scope.close(attemptScope, Exit.void).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  if (!renamed) {
                    try {
                      fs.unlinkSync(stagedPath);
                    } catch {
                      // Best-effort cleanup of staged file.
                    }
                  }
                }),
              ),
            ),
          ),
          Effect.onInterrupt(() =>
            Scope.close(attemptScope, Exit.void).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  if (!renamed) {
                    try {
                      fs.unlinkSync(stagedPath);
                    } catch {
                      // Best-effort cleanup of staged file.
                    }
                  }
                }),
              ),
            ),
          ),
        );

        yield* Scope.addFinalizer(callerScope, Scope.close(attemptScope, Exit.void));
        return {
          _tag: "HeldLock",
          fd,
          path: filePath,
          stillNamed: checkStillNamed(fd, filePath),
        };
      });

      const stillNamed = Effect.fn("FileLock.stillNamed")(function* (
        lock: HeldLock | StartLock,
      ) {
        return yield* checkStillNamed(lock.fd, lock.path);
      });

      return FileLock.of({
        acquire,
        withLock,
        acquireForStart,
        takeLease,
        probeHeld,
        supersede,
        stillNamed,
      });
    }),
  );

  static readonly layer: Layer.Layer<FileLock, PosixError> = FileLock.layerNoDeps.pipe(
    Layer.provide(Posix.layer),
  );
}
