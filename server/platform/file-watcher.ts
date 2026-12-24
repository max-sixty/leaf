/**
 * Directory file watching trialing Effect 4.2.1's `FileSystem.watch`.
 *
 * Mirrors the invariants of `src/leaf/log/file_changes.py`:
 * - **Install-before-observe:** `watchDirectory` awaits `WatchOptions.onReady`
 *   before returning, so writes after subscription construction are retained.
 * - **Writes during observation retained:** `mark()` captures a monotonic
 *   generation counter; `wait(generation, timeout)` returns immediately if any
 *   accepted write arrived after `mark()`, even while the caller was observing.
 * - **Directory inode verification:** pins an open `O_RDONLY | O_DIRECTORY |
 *   O_CLOEXEC` descriptor for the subscription's `Scope` (preventing inode
 *   reuse on Linux) and compares `fstat` vs `stat` `(dev, ino)` in `isIntact`.
 * - **Canonical vs collecting modes:** canonical watchers track only a
 *   generation counter; collecting watchers (`collect: true`) retain accepted
 *   resolved paths for `batch(timeout)`.
 * - **Watch-limit resilience:** catches `EMFILE` / `ENOSPC` (both typed
 *   `PlatformError` and synchronous defects from `NodeFileSystem.watchNode`)
 *   and degrades to bounded wake intervals (`refusedLookInterval`).
 *
 * Observed Gate 0B platform gaps (documented and tested in `file-watcher.test.ts`):
 * 1. **Bun 1.3.5 macOS `fseventsd` silent failure:** When macOS's system-wide
 *    `fseventsd` client stream limit is exhausted, Node.js emits `EMFILE` and
 *    Python `watchdog` raises `SystemError`, whereas Bun 1.3.5's `fs.watch(dir)`
 *    silently succeeds with no error and delivers zero directory events (while
 *    `fs.watch(file)` uses kqueue and continues working).
 * 2. **`NodeFileSystem.watchNode` synchronous throws are defects:** `NFS.watch`
 *    runs in `Effect.sync` rather than `Effect.try`, so synchronous `EMFILE`,
 *    `ENOSPC`, or `ENOENT` throws surface as defects instead of `PlatformError`.
 * 3. **`NodeFileSystem.watchNode` async `"error"` maps to `Unknown`:** errno
 *    classification is lost in `_tag` and must be inspected on `.reason.cause`.
 * 4. **`NodeFileSystem.watchNode` rename race & relative paths:** `"rename"`
 *    forks an untracked `Effect.runFork(stat(...))` and emits relative names.
 */
import {
  Cause,
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Option,
  Path,
  Ref,
  Schema,
  Scope,
  Stream,
} from "effect";
import * as fs from "node:fs";

export const DEFAULT_REFUSED_LOOK: Duration.Input = "1 second";

export class FileWatcherError extends Schema.TaggedError<
  FileWatcherError,
  { readonly brand: unique symbol }
>()("FileWatcherError", {
  path: Schema.String,
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

export type WatchLimitKind = "EMFILE" | "ENOSPC";

export interface WatchDirectoryOptions {
  readonly recursive?: boolean | undefined;
  /** Filter over resolved absolute event paths (defaults to accepting all). */
  readonly accepts?: ((resolvedPath: string) => boolean) | undefined;
  /** Retain accepted resolved paths for `batch()` (preview / collecting mode). */
  readonly collect?: boolean | undefined;
  /** Fallback look interval when the OS refuses a native watch (`EMFILE`/`ENOSPC`). */
  readonly refusedLookInterval?: Duration.Input | undefined;
}

export interface DirectoryWatch {
  readonly root: string;
  readonly recursive: boolean;
  /** Current monotonic generation; fails if the watch stream hit a non-limit error. */
  readonly mark: Effect.Effect<number, FileWatcherError>;
  /**
   * Wait until an accepted event advances generation past `sinceGeneration`,
   * the subscription closes, a watch limit forces a degraded look, or `timeout`
   * expires. Returns `true` if the owner should re-read, `false` on quiet timeout.
   */
  readonly wait: (
    sinceGeneration: number,
    timeout?: Duration.Input,
  ) => Effect.Effect<boolean, FileWatcherError>;
  /**
   * Drain retained resolved paths for a collecting watch (`collect: true`),
   * waiting up to `timeout` if none are queued yet.
   */
  readonly batch: (
    timeout: Duration.Input,
  ) => Effect.Effect<ReadonlySet<string>, FileWatcherError>;
  /**
   * Whether the pinned directory descriptor still matches `(dev, ino)` at
   * `root` and the watch fiber has not died. Detects directory replacement at
   * the same path even when `fs.watch` reports nothing.
   */
  readonly isIntact: Effect.Effect<boolean>;
  /** Non-`None` when the OS refused a native watch due to `EMFILE` or `ENOSPC`. */
  readonly limitHit: Effect.Effect<Option.Option<WatchLimitKind>>;
}

const errorCode = (cause: unknown): string | undefined => {
  if (typeof cause !== "object" || cause === null) return undefined;
  if ("code" in cause && typeof (cause as { code?: unknown }).code === "string") {
    return (cause as { code: string }).code;
  }
  if ("reason" in cause) {
    const nested = errorCode((cause as { reason?: unknown }).reason);
    if (nested !== undefined) return nested;
  }
  if ("cause" in cause) {
    return errorCode((cause as { cause?: unknown }).cause);
  }
  return undefined;
};

const extractWatchLimit = (cause: Cause.Cause<unknown>): WatchLimitKind | undefined => {
  const squashed = Cause.squash(cause);
  const code = errorCode(squashed);
  if (code === "EMFILE" || code === "ENOSPC") return code;
  return undefined;
};

const closeFdQuiet = (fd: number): void => {
  try {
    fs.closeSync(fd);
  } catch {
    // Already closed.
  }
};

export class FileWatcher extends Context.Service<
  FileWatcher,
  {
    watchDirectory(
      root: string,
      options?: WatchDirectoryOptions,
    ): Effect.Effect<DirectoryWatch, FileWatcherError, Scope.Scope>;
  }
>()("leaf/server/platform/FileWatcher") {
  static readonly layer: Layer.Layer<
    FileWatcher,
    never,
    FileSystem.FileSystem | Path.Path
  > = Layer.effect(
    FileWatcher,
    Effect.gen(function* () {
      const efs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;

      const watchDirectory = Effect.fn("FileWatcher.watchDirectory")(function* (
        root: string,
        options?: WatchDirectoryOptions,
      ): Effect.fn.Return<DirectoryWatch, FileWatcherError, Scope.Scope> {
        const scope = yield* Effect.scope;
        const recursive = options?.recursive ?? false;
        const accepts = options?.accepts ?? (() => true);
        const collect = options?.collect ?? false;
        const refusedLook = options?.refusedLookInterval ?? DEFAULT_REFUSED_LOOK;
        const resolvedRoot = pathService.resolve(root);

        // Pin the watched directory's inode for the lifetime of this Scope.
        const dirFd = yield* Effect.acquireRelease(
          Effect.try({
            try: () =>
              fs.openSync(
                resolvedRoot,
                fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY ?? 0),
              ),
            catch: (cause) =>
              new FileWatcherError({
                path: resolvedRoot,
                message: `Failed to open directory ${resolvedRoot}: ${String(cause)}`,
                cause,
              }),
          }),
          (fd) => Effect.sync(() => closeFdQuiet(fd)),
        );

        const generationRef = yield* Ref.make(0);
        const closedRef = yield* Ref.make(false);
        const errorRef = yield* Ref.make<Option.Option<FileWatcherError>>(
          Option.none(),
        );
        const limitRef = yield* Ref.make<Option.Option<WatchLimitKind>>(Option.none());
        const pendingRef = yield* Ref.make<ReadonlySet<string>>(new Set());
        const initialWaiter = yield* Deferred.make<void>();
        const waiterRef = yield* Ref.make(initialWaiter);
        const ready = yield* Deferred.make<void, FileWatcherError>();

        const wakeWaiters = Effect.gen(function* () {
          const next = yield* Deferred.make<void>();
          const prev = yield* Ref.getAndSet(waiterRef, next);
          yield* Deferred.succeed(prev, undefined);
        });

        yield* Scope.addFinalizer(
          scope,
          Ref.set(closedRef, true).pipe(Effect.andThen(wakeWaiters)),
        );

        const handleEvent = Effect.fnUntraced(function* (event: FileSystem.WatchEvent) {
          const eventPath = pathService.resolve(resolvedRoot, event.path);
          const checked = yield* Effect.try({
            try: () => accepts(eventPath),
            catch: (cause) =>
              new FileWatcherError({
                path: resolvedRoot,
                message: `Watch filter threw for ${eventPath}: ${String(cause)}`,
                cause,
              }),
          }).pipe(Effect.result);
          if (checked._tag === "Failure") {
            yield* Ref.set(errorRef, Option.some(checked.failure));
            yield* wakeWaiters;
            return;
          }
          if (!checked.success) return;
          yield* Ref.update(generationRef, (n) => n + 1);
          if (collect) {
            yield* Ref.update(pendingRef, (set) => {
              const next = new Set(set);
              next.add(eventPath);
              return next;
            });
          }
          yield* wakeWaiters;
        });

        const watchFiber = yield* efs
          .watch(resolvedRoot, {
            recursive,
            onReady: () => {
              Deferred.doneUnsafe(ready, Exit.void);
            },
          })
          .pipe(
            Stream.runForEach(handleEvent),
            Effect.catchCause((cause) =>
              Effect.gen(function* () {
                if (Cause.hasInterruptsOnly(cause)) return;
                const limit = extractWatchLimit(cause);
                if (limit !== undefined) {
                  yield* Ref.set(limitRef, Option.some(limit));
                  yield* Deferred.succeed(ready, undefined);
                  yield* wakeWaiters;
                  return;
                }
                const err = new FileWatcherError({
                  path: resolvedRoot,
                  message: `Directory watch failed on ${resolvedRoot}: ${Cause.pretty(cause)}`,
                  cause: Cause.squash(cause),
                });
                yield* Ref.set(errorRef, Option.some(err));
                yield* Deferred.fail(ready, err);
                yield* wakeWaiters;
              }),
            ),
            Effect.forkScoped,
          );

        // Install-before-observe: do not return until `onReady` (or watch-limit
        // fallback / startup error) has settled.
        yield* Deferred.await(ready);

        const checkFatalError: Effect.Effect<void, FileWatcherError> = Effect.gen(
          function* () {
            const err = yield* Ref.get(errorRef);
            if (Option.isSome(err)) return yield* err.value;
          },
        );

        const mark: Effect.Effect<number, FileWatcherError> = checkFatalError.pipe(
          Effect.andThen(Ref.get(generationRef)),
        );

        const wait = Effect.fn("FileWatcher.wait")(function* (
          sinceGeneration: number,
          timeout?: Duration.Input,
        ): Effect.fn.Return<boolean, FileWatcherError> {
          yield* checkFatalError;
          const limit = yield* Ref.get(limitRef);
          const effectiveTimeout =
            Option.isSome(limit) &&
            (timeout === undefined ||
              Duration.toMillis(timeout) > Duration.toMillis(refusedLook))
              ? refusedLook
              : timeout;
          const deadlineMs =
            effectiveTimeout !== undefined
              ? (yield* Clock.currentTimeMillis) + Duration.toMillis(effectiveTimeout)
              : undefined;

          while (true) {
            yield* checkFatalError;
            const gen = yield* Ref.get(generationRef);
            const closed = yield* Ref.get(closedRef);
            if (gen !== sinceGeneration || closed) return true;

            const currentLimit = yield* Ref.get(limitRef);
            const waiter = yield* Ref.get(waiterRef);
            // Re-check after capturing `waiter` so a wake between read and wait is never lost.
            if (
              (yield* Ref.get(generationRef)) !== sinceGeneration ||
              (yield* Ref.get(closedRef))
            ) {
              return true;
            }

            if (deadlineMs === undefined) {
              yield* Deferred.await(waiter);
              continue;
            }

            const remaining = deadlineMs - (yield* Clock.currentTimeMillis);
            if (remaining <= 0) {
              return Option.isSome(currentLimit);
            }
            const woken = yield* Deferred.await(waiter).pipe(
              Effect.timeoutOption(Duration.millis(remaining)),
            );
            if (Option.isNone(woken)) {
              yield* checkFatalError;
              const finalGen = yield* Ref.get(generationRef);
              const finalClosed = yield* Ref.get(closedRef);
              const finalLimit = yield* Ref.get(limitRef);
              return (
                finalGen !== sinceGeneration || finalClosed || Option.isSome(finalLimit)
              );
            }
          }
        });

        const batch = Effect.fn("FileWatcher.batch")(function* (
          timeout: Duration.Input,
        ): Effect.fn.Return<ReadonlySet<string>, FileWatcherError> {
          if (!collect) {
            return yield* new FileWatcherError({
              path: resolvedRoot,
              message: "batch() requires a collecting watch ({ collect: true })",
            });
          }
          yield* checkFatalError;
          const deadlineMs =
            (yield* Clock.currentTimeMillis) + Duration.toMillis(timeout);

          while (true) {
            yield* checkFatalError;
            const current = yield* Ref.get(pendingRef);
            if (current.size > 0) {
              return yield* Ref.getAndSet(pendingRef, new Set());
            }
            if (yield* Ref.get(closedRef)) {
              return new Set();
            }
            const waiter = yield* Ref.get(waiterRef);
            if ((yield* Ref.get(pendingRef)).size > 0) {
              return yield* Ref.getAndSet(pendingRef, new Set());
            }
            const remaining = deadlineMs - (yield* Clock.currentTimeMillis);
            if (remaining <= 0) return new Set();
            const woken = yield* Deferred.await(waiter).pipe(
              Effect.timeoutOption(Duration.millis(remaining)),
            );
            if (Option.isNone(woken)) {
              return yield* Ref.getAndSet(pendingRef, new Set());
            }
          }
        });

        const isIntact: Effect.Effect<boolean> = Effect.gen(function* () {
          if (yield* Ref.get(closedRef)) return false;
          const limit = yield* Ref.get(limitRef);
          if (Option.isNone(limit) && watchFiber.pollUnsafe() !== undefined) {
            return false;
          }
          return yield* Effect.sync(() => {
            try {
              const held = fs.fstatSync(dirFd, { bigint: true });
              const current = fs.statSync(resolvedRoot, { bigint: true });
              return held.dev === current.dev && held.ino === current.ino;
            } catch {
              return false;
            }
          });
        });

        const limitHit = Ref.get(limitRef);

        return {
          root: resolvedRoot,
          recursive,
          mark,
          wait,
          batch,
          isIntact,
          limitHit,
        } satisfies DirectoryWatch;
      });

      return FileWatcher.of({ watchDirectory });
    }),
  );
}
