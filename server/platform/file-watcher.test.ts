import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Option,
  PlatformError,
  Queue,
  Scope,
  Stream,
} from "effect";
import * as fs from "node:fs";
import * as path from "node:path";
import { FileWatcher } from "./file-watcher";

const LiveLayer = FileWatcher.layer.pipe(Layer.provideMerge(BunServices.layer));

/**
 * Controllable `FileSystem.WatchBackend` for deterministic verification of
 * install-before-observe, writes-during-observation, filtering, collecting
 * batches, `EMFILE`/`ENOSPC` watch-limit handling, and clean `Scope` close.
 */
const makeMockWatchBackend = () => {
  let installed = false;
  let closed = false;
  let triggerReady: (() => void) | undefined;
  let emit: ((event: FileSystem.WatchEvent) => void) | undefined;
  let failStream: ((error: PlatformError.PlatformError) => void) | undefined;

  const backend = FileSystem.WatchBackend.of({
    register: (_watchPath, _stat, options) =>
      Option.some(
        Stream.callback<FileSystem.WatchEvent, PlatformError.PlatformError>((queue) =>
          Effect.acquireRelease(
            Effect.sync(() => {
              installed = true;
              emit = (event) => {
                Queue.offerUnsafe(queue, event);
              };
              failStream = (error) => {
                Queue.failCauseUnsafe(queue, Cause.fail(error));
              };
              triggerReady = () => {
                options?.onReady?.();
              };
            }),
            () =>
              Effect.sync(() => {
                closed = true;
              }),
          ),
        ),
      ),
  });

  return {
    layer: Layer.succeed(FileSystem.WatchBackend, backend),
    isInstalled: () => installed,
    isClosed: () => closed,
    fireReady: () => triggerReady?.(),
    emit: (event: FileSystem.WatchEvent) => emit?.(event),
    failStream: (error: PlatformError.PlatformError) => failStream?.(error),
  };
};

describe("FileWatcher (trialing Effect FileSystem.watch)", () => {
  it.live(
    "enforces install-before-observe via onReady and retains writes arriving during observation",
    () =>
      Effect.gen(function* () {
        const mock = makeMockWatchBackend();
        const layer = FileWatcher.layer.pipe(
          Layer.provideMerge(mock.layer),
          Layer.provideMerge(BunServices.layer),
        );

        yield* Effect.scoped(
          Effect.gen(function* () {
            const watcher = yield* FileWatcher;
            const efs = yield* FileSystem.FileSystem;
            const dir = yield* efs.makeTempDirectoryScoped({
              prefix: "leaf-fw-ready-",
            });

            const watchScope = yield* Scope.make();
            const starting = yield* Effect.forkChild(
              watcher
                .watchDirectory(dir, {
                  accepts: (p) => !p.endsWith("reader.json"),
                })
                .pipe(Scope.provide(watchScope)),
            );

            // Wait until backend registered; watchDirectory MUST NOT return before onReady fires!
            for (let i = 0; i < 40 && !mock.isInstalled(); i++) {
              yield* Effect.sleep("5 millis");
            }
            assert.isTrue(mock.isInstalled());
            assert.isUndefined(starting.pollUnsafe());

            mock.fireReady();
            const handle = yield* Fiber.join(starting);

            // Mark BEFORE observing; write arrives DURING observation (before wait()).
            const genBeforeRead = yield* handle.mark;
            // Ignored diagnostic file must not advance generation.
            mock.emit({ _tag: "Update", path: "reader.json" });
            yield* Effect.sleep("15 millis");
            assert.strictEqual(yield* handle.mark, genBeforeRead);

            // Accepted write arrives while caller is observing.
            mock.emit({ _tag: "Update", path: "events.jsonl" });
            yield* Effect.sleep("15 millis");

            // wait() returns true immediately without losing the write that arrived during observation.
            assert.isTrue(yield* handle.wait(genBeforeRead, "10 millis"));

            // Subsequent quiet wait expires with false.
            const genQuiet = yield* handle.mark;
            assert.isFalse(yield* handle.wait(genQuiet, "25 millis"));

            // Clean Scope close closes underlying watch stream.
            assert.isFalse(mock.isClosed());
            yield* Scope.close(watchScope, Exit.void);
            assert.isTrue(mock.isClosed());
            assert.isFalse(yield* handle.isIntact);
          }),
        ).pipe(Effect.provide(layer));
      }),
  );

  it.live("separates canonical watchers from collecting batch watchers", () =>
    Effect.gen(function* () {
      const mock = makeMockWatchBackend();
      const layer = FileWatcher.layer.pipe(
        Layer.provideMerge(mock.layer),
        Layer.provideMerge(BunServices.layer),
      );

      yield* Effect.scoped(
        Effect.gen(function* () {
          const watcher = yield* FileWatcher;
          const efs = yield* FileSystem.FileSystem;
          const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-fw-batch-" });

          // Canonical mode refuses batch().
          const canonicalStart = yield* Effect.forkChild(
            watcher.watchDirectory(dir, { collect: false }),
          );
          for (let i = 0; i < 40 && !mock.isInstalled(); i++) {
            yield* Effect.sleep("5 millis");
          }
          mock.fireReady();
          const canonical = yield* Fiber.join(canonicalStart);
          const batchErr = yield* canonical.batch("10 millis").pipe(Effect.flip);
          assert.strictEqual(batchErr._tag, "FileWatcherError");

          // Collecting mode retains resolved paths for batch().
          const collectingStart = yield* Effect.forkChild(
            watcher.watchDirectory(dir, { collect: true }),
          );
          yield* Effect.sleep("10 millis");
          mock.fireReady();
          const collecting = yield* Fiber.join(collectingStart);

          mock.emit({ _tag: "Create", path: "index.html" });
          mock.emit({ _tag: "Update", path: "page/app.js" });
          yield* Effect.sleep("15 millis");

          const drained = yield* collecting.batch("50 millis");
          assert.isTrue(drained.has(path.resolve(dir, "index.html")));
          assert.isTrue(drained.has(path.resolve(dir, "page/app.js")));

          // Second batch with no new writes returns empty set after timeout.
          const empty = yield* collecting.batch("20 millis");
          assert.strictEqual(empty.size, 0);
        }),
      ).pipe(Effect.provide(layer));
    }),
  );

  it.live(
    "degrades cleanly on EMFILE and ENOSPC watch limits (both typed PlatformError and sync defect)",
    () =>
      Effect.gen(function* () {
        const efs = yield* FileSystem.FileSystem;
        const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-fw-lim-" });

        // Case 1: Typed PlatformError carrying EMFILE cause (async watcher error).
        const emfileErr = Object.assign(new Error("EMFILE: too many open files"), {
          code: "EMFILE",
        });
        const typedLimitBackend = Layer.succeed(
          FileSystem.WatchBackend,
          FileSystem.WatchBackend.of({
            register: () =>
              Option.some(
                Stream.fail(
                  PlatformError.systemError({
                    _tag: "Unknown",
                    module: "FileSystem",
                    method: "watch",
                    cause: emfileErr,
                  }),
                ),
              ),
          }),
        );

        const layer1 = FileWatcher.layer.pipe(
          Layer.provideMerge(typedLimitBackend),
          Layer.provideMerge(BunServices.layer),
        );
        yield* Effect.scoped(
          Effect.gen(function* () {
            const watcher = yield* FileWatcher;
            const handle = yield* watcher.watchDirectory(dir, {
              refusedLookInterval: "25 millis",
            });
            assert.deepStrictEqual(yield* handle.limitHit, Option.some("EMFILE"));
            // Degraded wait wakes after refusedLookInterval returning true so caller re-reads.
            const gen = yield* handle.mark;
            assert.isTrue(yield* handle.wait(gen, "500 millis"));
          }),
        ).pipe(Effect.provide(layer1));

        // Case 2: Synchronous throw defect carrying ENOSPC (mirrors NodeFileSystem.watchNode bug).
        const enospcErr = Object.assign(
          new Error("ENOSPC: System limit for number of file watchers reached"),
          {
            code: "ENOSPC",
          },
        );
        const defectLimitBackend = Layer.succeed(
          FileSystem.WatchBackend,
          FileSystem.WatchBackend.of({
            register: () => Option.some(Stream.die(enospcErr)),
          }),
        );

        const layer2 = FileWatcher.layer.pipe(
          Layer.provideMerge(defectLimitBackend),
          Layer.provideMerge(BunServices.layer),
        );
        yield* Effect.scoped(
          Effect.gen(function* () {
            const watcher = yield* FileWatcher;
            const handle = yield* watcher.watchDirectory(dir, {
              refusedLookInterval: "25 millis",
            });
            assert.deepStrictEqual(yield* handle.limitHit, Option.some("ENOSPC"));
            assert.isTrue(yield* handle.isIntact);
          }),
        ).pipe(Effect.provide(layer2));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "detects directory replacement at the same path via pinned directory descriptor (fstat vs stat)",
    () =>
      Effect.gen(function* () {
        const watcher = yield* FileWatcher;
        const efs = yield* FileSystem.FileSystem;
        const parent = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-fw-rep-" });
        const pageDir = path.join(parent, "page");
        fs.mkdirSync(pageDir);

        const watchScope = yield* Scope.make();
        const handle = yield* watcher
          .watchDirectory(pageDir)
          .pipe(Scope.provide(watchScope));

        assert.isTrue(yield* handle.isIntact);
        const originalIno = fs.statSync(pageDir, { bigint: true }).ino;

        // Replace the directory at the exact same path. Because the watch holds an
        // open directory descriptor, the kernel cannot alias the old inode number.
        fs.rmSync(pageDir, { recursive: true, force: true });
        fs.mkdirSync(pageDir);
        const replacementIno = fs.statSync(pageDir, { bigint: true }).ino;
        assert.notStrictEqual(replacementIno, originalIno);

        // Even if fs.watch emitted nothing (Linux inotify or saturated macOS fseventsd),
        // isIntact immediately detects the inode mismatch.
        assert.isFalse(yield* handle.isIntact);

        yield* Scope.close(watchScope, Exit.void);
      }).pipe(Effect.scoped, Effect.provide(LiveLayer)),
  );

  it.live(
    "delivers real OS events through BunFileSystem FileSystem.watch on a watched file (kqueue/inotify)",
    () =>
      Effect.gen(function* () {
        const efs = yield* FileSystem.FileSystem;
        const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-fw-live-" });
        const file = path.join(dir, "events.jsonl");
        fs.writeFileSync(file, "line1\n");

        const ready = yield* Deferred.make<void>();
        const sawEvent = yield* Deferred.make<FileSystem.WatchEvent>();

        yield* efs
          .watch(file, {
            onReady: () => {
              Deferred.doneUnsafe(ready, Exit.void);
            },
          })
          .pipe(
            Stream.runForEach((event) =>
              Deferred.succeed(sawEvent, event).pipe(Effect.asVoid),
            ),
            Effect.forkScoped,
          );

        yield* Deferred.await(ready);
        fs.appendFileSync(file, "line2\n");

        const received = yield* Deferred.await(sawEvent).pipe(
          Effect.timeoutOption("2 seconds"),
        );
        if (Option.isNone(received)) assert.fail("expected watch event on file append");
        assert.strictEqual(received.value._tag, "Update");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
