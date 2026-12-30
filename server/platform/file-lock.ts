/**
 * Kernel `flock(2)` serialization and process-backed leases.
 *
 * Each acquisition attempt opens its descriptor inside a forked child `Scope`
 * via `Effect.acquireRelease`, waits interruptibly while another holds the lock
 * (in the kernel's queue, or by asking again where it has a deadline), verifies
 * `stillNamed`, and keeps the winning child scope attached to the caller's
 * `Scope`. A failed or replaced attempt closes (and detaches) its child scope
 * immediately, so retries run outside any uninterruptible mask and cancel cleanly.
 *
 * Every lock (`HeldLock`) calls `flock(LOCK_UN)` before `close(fd)` on scope
 * exit so concurrently forked children cannot keep a released lock held until
 * `exec`.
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
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { errorMessage } from "./refusals";
import { closeFdQuiet, errorCode, writeAllSync, writeLeaseFd } from "./fs-ops";
import { LOCK_EX, LOCK_NB, LOCK_SH, LOCK_UN } from "./flock";
import { Posix } from "./posix";
import { randomHex } from "./util";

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
  readonly fd: number;
  readonly path: string;
  readonly stillNamed: Effect.Effect<boolean, FileLockError>;
}

export interface AcquireOptions {
  /** Opens with `O_RDWR` only (never `O_CREAT`), preventing recreation of deleted `events.jsonl`. */
  readonly openExisting?: boolean | undefined;
  /** Opens an existing directory with `O_RDONLY | O_DIRECTORY`. */
  readonly directory?: boolean | undefined;
  /** Maximum duration to wait on contention before failing with `LockTimeoutError`. */
  readonly deadline?: Duration.Input | undefined;
}

const RETRY_INTERVAL: Duration.Input = "10 millis";
const CONTENDED_ERRNOS = new Set([
  os.constants.errno.EWOULDBLOCK,
  os.constants.errno.EAGAIN,
]);

const errorErrno = (cause: unknown): number | undefined => {
  if (typeof cause === "object" && cause !== null && "errno" in cause) {
    const raw = (cause as { errno?: unknown }).errno;
    if (typeof raw === "number" && Number.isInteger(raw)) {
      return Math.abs(raw);
    }
  }
  return undefined;
};

const flockFailed = (filePath: string, errno: number) =>
  new FileLockError({
    path: filePath,
    operation: "flock",
    errno,
    message: `flock(${filePath}) failed with errno ${errno}`,
  });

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
    takeLease(
      filePath: string,
      content?: Uint8Array | string,
    ): Effect.Effect<Option.Option<HeldLock>, FileLockError, Scope.Scope>;
    probeHeld(filePath: string): Effect.Effect<boolean>;
    supersede(
      filePath: string,
      content?: Uint8Array | string,
    ): Effect.Effect<HeldLock, FileLockError, Scope.Scope>;
    unlinkIfUnheld(filePath: string): Effect.Effect<boolean>;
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

      const openScoped = (filePath: string, flags: number, mode = 0o600) =>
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
              posix.flock(fd, LOCK_UN);
              closeFdQuiet(fd);
            }),
        );

      const tryLock = (fd: number, filePath: string, operation: number) =>
        Effect.suspend((): Effect.Effect<void, Contended | FileLockError> => {
          const err = posix.flock(fd, operation);
          if (err === 0) return Effect.void;
          if (CONTENDED_ERRNOS.has(err)) return Effect.fail(new Contended());
          return Effect.fail(flockFailed(filePath, err));
        });

      const retryExclusive = (
        fd: number,
        filePath: string,
      ): Effect.Effect<void, FileLockError> =>
        tryLock(fd, filePath, LOCK_EX | LOCK_NB).pipe(
          Effect.retry({
            while: (error) => error._tag === "Contended",
            schedule: Schedule.spaced(RETRY_INTERVAL),
          }),
          Effect.catchTag("Contended", () =>
            Effect.die("unreachable contended error after unbounded retry"),
          ),
        );

      // A person's send waits here while Claude's commands and hooks take the page's log in
      // turn. The kernel hands a freed lock to a caller that blocks for it, so one that only
      // asks again and again rarely finds it free. A thread therefore blocks here, on a second
      // descriptor for the same lock.
      const queueExclusive = (fd: number, filePath: string) =>
        Effect.callback<void, FileLockError>((resume) => {
          const waiting = posix.dup(fd);
          const worker = new Worker(`${import.meta.dirname}/flock-worker.ts`);
          let interrupted = false;
          worker.onmessage = ({ data: errno }: MessageEvent<number>) => {
            if (interrupted) posix.flock(waiting, LOCK_UN);
            closeFdQuiet(waiting);
            worker.terminate();
            resume(
              errno === 0 ? Effect.void : Effect.fail(flockFailed(filePath, errno)),
            );
          };
          // The thread can't start once this copy of Leaf has been removed.
          worker.onerror = () => {
            closeFdQuiet(waiting);
            resume(retryExclusive(fd, filePath));
          };
          worker.postMessage(waiting);
          return Effect.sync(() => {
            interrupted = true;
            (worker as Worker & { unref(): void }).unref();
          });
        });

      const acquireLoop = (
        filePath: string,
        flags: number,
        options?: AcquireOptions,
      ): Effect.Effect<HeldLock, LockTimeoutError | FileLockError, Scope.Scope> =>
        Effect.gen(function* () {
          const callerScope = yield* Scope.Scope;

          const singleAttempt = Effect.gen(function* () {
            const attemptScope = yield* Scope.fork(callerScope);
            return yield* Effect.gen(function* () {
              const fd = yield* openScoped(filePath, flags).pipe(
                Scope.provide(attemptScope),
              );
              // Nothing can call back a thread that blocks for a lock, so a wait with a
              // deadline, which may give up, asks again and again instead.
              yield* options?.deadline === undefined
                ? tryLock(fd, filePath, LOCK_EX | LOCK_NB).pipe(
                    Effect.catchTag("Contended", () => queueExclusive(fd, filePath)),
                  )
                : retryExclusive(fd, filePath);
              const named = yield* checkStillNamed(fd, filePath);
              if (!named) {
                yield* Scope.close(attemptScope, Exit.void);
                return Option.none<HeldLock>();
              }
              return Option.some<HeldLock>({
                fd,
                path: filePath,
                stillNamed: checkStillNamed(fd, filePath),
              });
            }).pipe(Effect.onError(() => Scope.close(attemptScope, Exit.void)));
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
        return yield* acquireLoop(filePath, flags, options);
      });

      const withLock = <A, E, R>(
        filePath: string,
        use: (lock: HeldLock) => Effect.Effect<A, E, R>,
        options?: AcquireOptions,
      ): Effect.Effect<A, E | LockTimeoutError | FileLockError, R> =>
        Effect.scoped(acquire(filePath, options).pipe(Effect.flatMap(use)));

      const takeLease = Effect.fn("FileLock.takeLease")(function* (
        filePath: string,
        content?: Uint8Array | string,
      ): Effect.fn.Return<Option.Option<HeldLock>, FileLockError, Scope.Scope> {
        const callerScope = yield* Scope.Scope;
        const flags =
          fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_APPEND;

        while (true) {
          const attemptScope = yield* Scope.fork(callerScope);
          const outcome = yield* Effect.gen(function* () {
            const fd = yield* openScoped(filePath, flags).pipe(
              Scope.provide(attemptScope),
            );
            const gotEx = yield* tryLock(fd, filePath, LOCK_EX | LOCK_NB).pipe(
              Effect.as(true),
              Effect.catchTag("Contended", () => Effect.succeed(false)),
            );
            if (gotEx) {
              if (!(yield* checkStillNamed(fd, filePath))) return "retry" as const;
              if (content !== undefined) {
                yield* writeLeaseFd(fd, content).pipe(
                  Effect.mapError(
                    (cause) =>
                      new FileLockError({
                        path: filePath,
                        operation: "writeLease",
                        errno: errorErrno(cause.reason.cause),
                        message: `Failed writing lease content to ${filePath}: ${errorMessage(cause)}`,
                        cause,
                      }),
                  ),
                );
                if (!(yield* checkStillNamed(fd, filePath))) return "retry" as const;
              }
              return fd;
            }
            // Distinguish a live exclusive lease from a momentary probeHeld shared lock.
            const gotSh = yield* tryLock(fd, filePath, LOCK_SH | LOCK_NB).pipe(
              Effect.as(true),
              Effect.catchTag("Contended", () => Effect.succeed(false)),
            );
            return gotSh ? ("retry" as const) : ("busy" as const);
          }).pipe(Effect.onError(() => Scope.close(attemptScope, Exit.void)));

          if (typeof outcome === "number") {
            return Option.some<HeldLock>({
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
              const fd = yield* Effect.acquireRelease(
                Effect.try(() => fs.openSync(filePath, fs.constants.O_RDONLY)),
                (opened) => Effect.sync(() => closeFdQuiet(opened)),
              );
              const err = posix.flock(fd, LOCK_SH | LOCK_NB);
              if (err !== 0 && !CONTENDED_ERRNOS.has(err)) {
                return Option.some(false);
              }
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
          `${path.basename(filePath)}.${process.pid}.${randomHex(6)}`,
        );
        const bytes =
          typeof content === "string" ? new TextEncoder().encode(content) : content;

        const attemptScope = yield* Scope.fork(callerScope);
        let renamed = false;
        const toSupersedeError = (cause: unknown) =>
          new FileLockError({
            path: filePath,
            operation: "supersede",
            errno: errorErrno(cause),
            message: `Failed to supersede lease ${filePath}: ${errorMessage(cause)}`,
            cause,
          });
        const fd = yield* Effect.gen(function* () {
          const opened = yield* openScoped(
            stagedPath,
            fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_EXCL,
          ).pipe(Scope.provide(attemptScope));
          yield* retryExclusive(opened, stagedPath);
          yield* Effect.try({
            try: () => {
              if (bytes.byteLength > 0) {
                writeAllSync(opened, bytes);
              }
            },
            catch: toSupersedeError,
          });
          yield* Effect.try({
            try: () => {
              fs.renameSync(stagedPath, filePath);
              renamed = true;
            },
            catch: toSupersedeError,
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
        );

        return {
          fd,
          path: filePath,
          stillNamed: checkStillNamed(fd, filePath),
        };
      });

      const unlinkIfUnheld = Effect.fn("FileLock.unlinkIfUnheld")(function* (
        filePath: string,
      ): Effect.fn.Return<boolean> {
        return yield* Effect.sync(() => {
          let fd: number;
          try {
            fd = fs.openSync(filePath, fs.constants.O_RDONLY);
          } catch {
            return false;
          }
          try {
            if (posix.flock(fd, LOCK_EX | LOCK_NB) !== 0) {
              return false;
            }
            const held = fs.fstatSync(fd, { bigint: true });
            let current: fs.BigIntStats;
            try {
              current = fs.statSync(filePath, { bigint: true });
            } catch {
              return false;
            }
            if (held.dev !== current.dev || held.ino !== current.ino) {
              return false;
            }
            try {
              fs.unlinkSync(filePath);
            } catch (cause) {
              if (errorCode(cause) !== "ENOENT") return false;
            }
            return true;
          } catch {
            return false;
          } finally {
            posix.flock(fd, LOCK_UN);
            closeFdQuiet(fd);
          }
        });
      });

      return FileLock.of({
        acquire,
        withLock,
        takeLease,
        probeHeld,
        supersede,
        unlinkIfUnheld,
      });
    }),
  );

  static readonly layer: Layer.Layer<FileLock> = FileLock.layerNoDeps.pipe(
    Layer.provide(Posix.layer),
  );
}
