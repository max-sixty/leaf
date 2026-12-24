/**
 * Kernel `flock(2)` serialization and process-backed leases for Leaf.
 *
 * Mirrors `src/leaf/base/state.py` (`flocked`, `flocked_descriptor`,
 * `flocked_for_start`, `still_named`) and `src/leaf/base/leases.py`
 * (`lock_is_held`, `take_lease`, `supersede_lease`, `release_lease`).
 *
 * Contention waits use non-blocking `LOCK_EX | LOCK_NB` with an interruptible
 * `Schedule` inside `Effect.uninterruptibleMask` so the Bun event loop never
 * blocks and waiting fibers cancel immediately without leaking descriptors.
 * Only descriptor open, `stillNamed` verification, and `Scope` finalizer
 * registration run uninterruptibly.
 *
 * Two distinct lock types enforce release contracts in the type system:
 * - `HeldLock` (`acquire`, `withLock`, `takeLease`, `supersede`): calls
 *   `flock(LOCK_UN)` before `close(fd)` so concurrently forked children cannot
 *   keep a released lock held until `exec`.
 * - `StartLock` (`acquireForStart`): calls `close(fd)` in the parent WITHOUT
 *   `flock(LOCK_UN)` so a detached child's inherited open-file description
 *   keeps the lock held until the child answers or exits.
 */
import {
  Clock,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Schedule,
  Schema,
  Scope,
} from "effect";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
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

/** Ordinary exclusive lock or lease: released with `flock(LOCK_UN)` before `close(fd)`. */
export interface HeldLock {
  readonly _tag: "HeldLock";
  readonly fd: number;
  readonly path: string;
  readonly stillNamed: Effect.Effect<boolean, FileLockError>;
}

/**
 * Start-handoff lock passed to a detached child: parent release calls ONLY
 * `close(fd)` so the child's inherited descriptor keeps the kernel lock held.
 */
export interface StartLock {
  readonly _tag: "StartLock";
  readonly fd: number;
  readonly path: string;
  readonly stillNamed: Effect.Effect<boolean, FileLockError>;
}

export interface AcquireOptions {
  /**
   * When `true`, opens with `O_RDWR` only (never `O_CREAT`), preventing lock
   * acquisition from recreating a deleted `events.jsonl` file.
   */
  readonly openExisting?: boolean | undefined;
  /**
   * When `true`, opens an existing directory with `O_RDONLY | O_DIRECTORY`
   * (mirrors `leases.page_locked`).
   */
  readonly directory?: boolean | undefined;
  /** Maximum duration to wait on contention before failing with `LockTimeoutError`. */
  readonly deadline?: Duration.Input | undefined;
  /** Interval between non-blocking `LOCK_EX | LOCK_NB` retries (default `10 millis`). */
  readonly pollInterval?: Duration.Input | undefined;
}

export interface TakeLeaseOptions {
  /**
   * Runs under a momentary shared lock before promotion to `LOCK_EX`, so
   * concurrent `probeHeld` checks see preparation as unheld and never pair old
   * metadata with a new holder.
   */
  readonly prepare?: ((fd: number) => Effect.Effect<void, FileLockError>) | undefined;
  /** Interval between non-blocking promotion retries when `prepare` is supplied. */
  readonly pollInterval?: Duration.Input | undefined;
}

const DEFAULT_POLL_INTERVAL: Duration.Input = "10 millis";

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
    // Descriptor may already be closed during error unwind.
  }
};

const fsyncDirectory = (dirPath: string): void => {
  const flags = fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY ?? 0);
  const dirFd = fs.openSync(dirPath, flags);
  try {
    fs.fsyncSync(dirFd);
  } finally {
    closeFdQuiet(dirFd);
  }
};

export class FileLock extends Context.Service<
  FileLock,
  {
    /**
     * Acquire an exclusive `HeldLock` bound to the current `Scope`. Releases
     * with `flock(LOCK_UN)` before `close(fd)`.
     */
    acquire(
      filePath: string,
      options?: AcquireOptions,
    ): Effect.Effect<HeldLock, LockTimeoutError | FileLockError, Scope.Scope>;

    /** Run `use` while holding an exclusive `HeldLock`, releasing on exit. */
    withLock<A, E, R>(
      filePath: string,
      use: (lock: HeldLock) => Effect.Effect<A, E, R>,
      options?: AcquireOptions,
    ): Effect.Effect<A, E | LockTimeoutError | FileLockError, R>;

    /**
     * Acquire an exclusive `StartLock` for detached child handoff. Parent scope
     * exit closes the descriptor WITHOUT `LOCK_UN` so the child stays locked.
     */
    acquireForStart(
      filePath: string,
      options?: Omit<AcquireOptions, "openExisting" | "directory">,
    ): Effect.Effect<StartLock, LockTimeoutError | FileLockError, Scope.Scope>;

    /**
     * Non-blocking lease acquisition (`leases.take_lease`). Returns `None` when
     * another holder owns an exclusive lease; distinguishes live leases from
     * momentary `probeHeld` shared probes.
     */
    takeLease(
      filePath: string,
      options?: TakeLeaseOptions,
    ): Effect.Effect<Option.Option<HeldLock>, FileLockError, Scope.Scope>;

    /**
     * Non-blocking probe (`leases.lock_is_held`) using `LOCK_SH | LOCK_NB` +
     * `stillNamed` on a read-only descriptor.
     */
    probeHeld(filePath: string): Effect.Effect<boolean>;

    /**
     * Displace any live lease holder (`leases.supersede_lease`): opens a unique
     * staged file, acquires `LOCK_EX`, writes `content`, `fsync`s, atomically
     * renames into `filePath`, and `fsync`s the parent directory.
     */
    supersede(
      filePath: string,
      content?: Uint8Array | string,
    ): Effect.Effect<HeldLock, FileLockError, Scope.Scope>;

    /** Whether `lock.path` still resolves to the inode of `lock.fd`. */
    stillNamed(lock: HeldLock | StartLock): Effect.Effect<boolean, FileLockError>;
  }
>()("leaf/server/platform/FileLock") {
  static readonly layerNoDeps: Layer.Layer<FileLock, never, Posix> = Layer.effect(
    FileLock,
    Effect.gen(function* () {
      const posix = yield* Posix;

      const isContended = (err: number): boolean =>
        err === posix.errno.EWOULDBLOCK || err === posix.errno.EAGAIN;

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

      const openFd = Effect.fnUntraced(function* (
        filePath: string,
        flags: number,
        mode = 0o666,
      ): Effect.fn.Return<number, FileLockError> {
        return yield* Effect.try({
          try: () => fs.openSync(filePath, flags, mode),
          catch: (cause) =>
            new FileLockError({
              path: filePath,
              operation: "open",
              errno: errorErrno(cause),
              message: `Failed to open ${filePath}: ${String(cause)}`,
              cause,
            }),
        });
      });

      const waitForExclusive = Effect.fnUntraced(function* (
        fd: number,
        filePath: string,
        pollInterval: Duration.Input,
        deadlineAtMs: number | undefined,
      ): Effect.fn.Return<void, LockTimeoutError | FileLockError> {
        const tryOnce = Effect.gen(function* () {
          const err = posix.flock(fd, LOCK_EX | LOCK_NB);
          if (err === 0) return;
          if (!isContended(err)) {
            return yield* new FileLockError({
              path: filePath,
              operation: "flock(LOCK_EX|LOCK_NB)",
              errno: err,
              message: `flock(LOCK_EX | LOCK_NB) failed on ${filePath} with errno ${err}`,
            });
          }
          if (deadlineAtMs !== undefined) {
            const now = yield* Clock.currentTimeMillis;
            if (now >= deadlineAtMs) {
              return yield* new LockTimeoutError({
                path: filePath,
                message: `${filePath} could not be acquired before the deadline`,
              });
            }
          }
          return yield* Effect.fail("Contended" as const);
        });

        return yield* tryOnce.pipe(
          Effect.retry(($) =>
            $(Schedule.spaced(pollInterval)).pipe(
              Schedule.while(({ input }) => input === "Contended"),
            ),
          ),
          Effect.catchIf(
            (err): err is "Contended" => err === "Contended",
            () =>
              Effect.fail(
                new LockTimeoutError({
                  path: filePath,
                  message: `${filePath} could not be acquired before the deadline`,
                }),
              ),
          ),
        );
      });

      const openFlagsFor = (options?: AcquireOptions): number => {
        if (options?.directory === true) {
          return fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY ?? 0);
        }
        if (options?.openExisting === true) {
          return fs.constants.O_RDWR;
        }
        return fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_APPEND;
      };

      const acquireInternal = <Tag extends "HeldLock" | "StartLock">(
        tag: Tag,
        filePath: string,
        flags: number,
        deadline: Duration.Input | undefined,
        pollInterval: Duration.Input,
      ): Effect.Effect<
        Tag extends "HeldLock" ? HeldLock : StartLock,
        LockTimeoutError | FileLockError,
        Scope.Scope
      > =>
        Effect.gen(function* () {
          const scope = yield* Effect.scope;
          const deadlineAtMs =
            deadline !== undefined
              ? (yield* Clock.currentTimeMillis) + Duration.toMillis(deadline)
              : undefined;

          const attempt: Effect.Effect<
            Tag extends "HeldLock" ? HeldLock : StartLock,
            LockTimeoutError | FileLockError
          > = Effect.uninterruptibleMask((restore) =>
            Effect.gen(function* () {
              const fd = yield* openFd(filePath, flags);

              // Wait interruptibly on contention; close unheld fd on failure or interruption.
              yield* restore(
                waitForExclusive(fd, filePath, pollInterval, deadlineAtMs),
              ).pipe(Effect.onError(() => Effect.sync(() => closeFdQuiet(fd))));

              // Back inside uninterruptibleMask: we hold LOCK_EX on `fd`.
              const named = yield* checkStillNamed(fd, filePath).pipe(
                Effect.onError(() =>
                  Effect.sync(() => {
                    posix.flock(fd, LOCK_UN);
                    closeFdQuiet(fd);
                  }),
                ),
              );

              if (!named) {
                posix.flock(fd, LOCK_UN);
                closeFdQuiet(fd);
                return yield* restore(Effect.yieldNow).pipe(Effect.andThen(attempt));
              }

              // Transfer ownership into the caller's Scope uninterruptibly.
              yield* Scope.addFinalizer(
                scope,
                Effect.sync(() => {
                  if (tag === "HeldLock") {
                    posix.flock(fd, LOCK_UN);
                  }
                  closeFdQuiet(fd);
                }),
              );

              return {
                _tag: tag,
                fd,
                path: filePath,
                stillNamed: checkStillNamed(fd, filePath),
              } as Tag extends "HeldLock" ? HeldLock : StartLock;
            }),
          );

          return yield* attempt;
        });

      const acquire = Effect.fn("FileLock.acquire")(function* (
        filePath: string,
        options?: AcquireOptions,
      ) {
        return yield* acquireInternal(
          "HeldLock",
          filePath,
          openFlagsFor(options),
          options?.deadline,
          options?.pollInterval ?? DEFAULT_POLL_INTERVAL,
        );
      });

      const withLock = <A, E, R>(
        filePath: string,
        use: (lock: HeldLock) => Effect.Effect<A, E, R>,
        options?: AcquireOptions,
      ): Effect.Effect<A, E | LockTimeoutError | FileLockError, R> =>
        Effect.scoped(Effect.flatMap(acquire(filePath, options), use));

      const acquireForStart = Effect.fn("FileLock.acquireForStart")(function* (
        filePath: string,
        options?: Omit<AcquireOptions, "openExisting" | "directory">,
      ) {
        return yield* acquireInternal(
          "StartLock",
          filePath,
          fs.constants.O_RDWR | fs.constants.O_CREAT,
          options?.deadline,
          options?.pollInterval ?? DEFAULT_POLL_INTERVAL,
        );
      });

      const takeLease = Effect.fn("FileLock.takeLease")(function* (
        filePath: string,
        options?: TakeLeaseOptions,
      ): Effect.fn.Return<Option.Option<HeldLock>, FileLockError, Scope.Scope> {
        const scope = yield* Effect.scope;
        const flags =
          fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_APPEND;
        const pollInterval = options?.pollInterval ?? DEFAULT_POLL_INTERVAL;

        const attempt: Effect.Effect<
          Option.Option<HeldLock>,
          FileLockError
        > = Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            const fd = yield* openFd(filePath, flags);

            if (options?.prepare !== undefined) {
              const shErr = posix.flock(fd, LOCK_SH | LOCK_NB);
              if (shErr !== 0) {
                closeFdQuiet(fd);
                if (isContended(shErr)) return Option.none();
                return yield* new FileLockError({
                  path: filePath,
                  operation: "flock(LOCK_SH|LOCK_NB)",
                  errno: shErr,
                  message: `flock(LOCK_SH | LOCK_NB) failed on ${filePath} with errno ${shErr}`,
                });
              }

              const namedBefore = yield* checkStillNamed(fd, filePath).pipe(
                Effect.onError(() =>
                  Effect.sync(() => {
                    posix.flock(fd, LOCK_UN);
                    closeFdQuiet(fd);
                  }),
                ),
              );
              if (!namedBefore) {
                posix.flock(fd, LOCK_UN);
                closeFdQuiet(fd);
                return yield* restore(Effect.yieldNow).pipe(Effect.andThen(attempt));
              }

              // Prepare metadata while holding LOCK_SH, then promote interruptibly to LOCK_EX.
              yield* restore(
                options
                  .prepare(fd)
                  .pipe(
                    Effect.andThen(
                      waitForExclusive(fd, filePath, pollInterval, undefined).pipe(
                        Effect.catchTag("LockTimeoutError", () =>
                          Effect.die("Unbounded promotion timed out"),
                        ),
                      ),
                    ),
                  ),
              ).pipe(
                Effect.onError(() =>
                  Effect.sync(() => {
                    posix.flock(fd, LOCK_UN);
                    closeFdQuiet(fd);
                  }),
                ),
              );

              const namedAfter = yield* checkStillNamed(fd, filePath).pipe(
                Effect.onError(() =>
                  Effect.sync(() => {
                    posix.flock(fd, LOCK_UN);
                    closeFdQuiet(fd);
                  }),
                ),
              );
              if (!namedAfter) {
                posix.flock(fd, LOCK_UN);
                closeFdQuiet(fd);
                return yield* restore(Effect.yieldNow).pipe(Effect.andThen(attempt));
              }

              yield* Scope.addFinalizer(
                scope,
                Effect.sync(() => {
                  posix.flock(fd, LOCK_UN);
                  closeFdQuiet(fd);
                }),
              );
              return Option.some<HeldLock>({
                _tag: "HeldLock",
                fd,
                path: filePath,
                stillNamed: checkStillNamed(fd, filePath),
              });
            }

            const exErr = posix.flock(fd, LOCK_EX | LOCK_NB);
            if (exErr !== 0) {
              if (!isContended(exErr)) {
                closeFdQuiet(fd);
                return yield* new FileLockError({
                  path: filePath,
                  operation: "flock(LOCK_EX|LOCK_NB)",
                  errno: exErr,
                  message: `flock(LOCK_EX | LOCK_NB) failed on ${filePath} with errno ${exErr}`,
                });
              }
              // Distinguish a live exclusive lease from a momentary `probeHeld` shared lock.
              const shErr = posix.flock(fd, LOCK_SH | LOCK_NB);
              if (shErr !== 0) {
                closeFdQuiet(fd);
                if (isContended(shErr)) return Option.none();
                return yield* new FileLockError({
                  path: filePath,
                  operation: "flock(LOCK_SH|LOCK_NB)",
                  errno: shErr,
                  message: `flock(LOCK_SH | LOCK_NB) failed on ${filePath} with errno ${shErr}`,
                });
              }
              posix.flock(fd, LOCK_UN);
              closeFdQuiet(fd);
              return yield* restore(Effect.yieldNow).pipe(Effect.andThen(attempt));
            }

            const named = yield* checkStillNamed(fd, filePath).pipe(
              Effect.onError(() =>
                Effect.sync(() => {
                  posix.flock(fd, LOCK_UN);
                  closeFdQuiet(fd);
                }),
              ),
            );
            if (!named) {
              posix.flock(fd, LOCK_UN);
              closeFdQuiet(fd);
              return yield* restore(Effect.yieldNow).pipe(Effect.andThen(attempt));
            }

            yield* Scope.addFinalizer(
              scope,
              Effect.sync(() => {
                posix.flock(fd, LOCK_UN);
                closeFdQuiet(fd);
              }),
            );

            return Option.some<HeldLock>({
              _tag: "HeldLock",
              fd,
              path: filePath,
              stillNamed: checkStillNamed(fd, filePath),
            });
          }),
        );

        return yield* attempt;
      });

      const probeOnce = (filePath: string): "Held" | "Free" | "Retry" => {
        let fd: number;
        try {
          fd = fs.openSync(filePath, fs.constants.O_RDONLY);
        } catch {
          return "Free";
        }

        try {
          const err = posix.flock(fd, LOCK_SH | LOCK_NB);
          let held: boolean;
          if (err === 0) {
            held = false;
            posix.flock(fd, LOCK_UN);
          } else if (isContended(err)) {
            held = true;
          } else {
            return "Free";
          }

          const stFd = fs.fstatSync(fd, { bigint: true });
          const stPath = fs.statSync(filePath, { bigint: true });
          if (stFd.dev === stPath.dev && stFd.ino === stPath.ino) {
            return held ? "Held" : "Free";
          }
          return "Retry";
        } catch {
          return "Free";
        } finally {
          closeFdQuiet(fd);
        }
      };

      const probeHeld = Effect.fn("FileLock.probeHeld")(function* (
        filePath: string,
      ): Effect.fn.Return<boolean> {
        while (true) {
          const outcome = probeOnce(filePath);
          if (outcome === "Held") return true;
          if (outcome === "Free") return false;
          yield* Effect.yieldNow;
        }
      });

      const supersede = Effect.fn("FileLock.supersede")(function* (
        filePath: string,
        content: Uint8Array | string = new Uint8Array(0),
      ): Effect.fn.Return<HeldLock, FileLockError, Scope.Scope> {
        const scope = yield* Effect.scope;
        const dir = path.dirname(filePath);
        const base = path.basename(filePath);
        const bytes =
          typeof content === "string" ? new TextEncoder().encode(content) : content;

        return yield* Effect.uninterruptible(
          Effect.gen(function* () {
            const staged = path.join(
              dir,
              `${base}.${process.pid}.${crypto.randomBytes(6).toString("hex")}`,
            );
            const fd = yield* openFd(
              staged,
              fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_EXCL,
              0o666,
            );

            const cleanupStaged = () => {
              posix.flock(fd, LOCK_UN);
              closeFdQuiet(fd);
              try {
                fs.unlinkSync(staged);
              } catch {
                // Already renamed or removed.
              }
            };

            const err = posix.flock(fd, LOCK_EX | LOCK_NB);
            if (err !== 0) {
              cleanupStaged();
              return yield* new FileLockError({
                path: filePath,
                operation: "supersede.flock",
                errno: err,
                message: `Failed to lock staged lease ${staged}: errno ${err}`,
              });
            }

            yield* Effect.try({
              try: () => {
                if (bytes.byteLength > 0) {
                  let offset = 0;
                  while (offset < bytes.byteLength) {
                    offset += fs.writeSync(
                      fd,
                      bytes,
                      offset,
                      bytes.byteLength - offset,
                    );
                  }
                }
                fs.fsyncSync(fd);
                fs.renameSync(staged, filePath);
                fsyncDirectory(dir);
              },
              catch: (cause) =>
                new FileLockError({
                  path: filePath,
                  operation: "supersede",
                  errno: errorErrno(cause),
                  message: `Failed to supersede lease at ${filePath}: ${String(cause)}`,
                  cause,
                }),
            }).pipe(Effect.onError(() => Effect.sync(cleanupStaged)));

            yield* Scope.addFinalizer(
              scope,
              Effect.sync(() => {
                posix.flock(fd, LOCK_UN);
                closeFdQuiet(fd);
              }),
            );

            return {
              _tag: "HeldLock",
              fd,
              path: filePath,
              stillNamed: checkStillNamed(fd, filePath),
            } satisfies HeldLock;
          }),
        );
      });

      const stillNamed = (lock: HeldLock | StartLock) =>
        checkStillNamed(lock.fd, lock.path);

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

  static readonly layer: Layer.Layer<FileLock, PosixError> = this.layerNoDeps.pipe(
    Layer.provide(Posix.layer),
  );
}
