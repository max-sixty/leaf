import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  Deferred,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Path,
  Scope,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";
import { FileLock } from "./file-lock";
import {
  KERNEL_PROTOCOL,
  LIFECYCLE_WAIT_TIMEOUT,
  Leases,
  SERVING_LOCK,
  ServerChangingError,
  WAITER_LOCK,
  readAdapterLeaf,
} from "./leases";

const TestLayer = Leases.layer.pipe(
  Layer.provideMerge(FileLock.layer),
  Layer.provideMerge(BunServices.layer),
);

describe("platform/leases", () => {
  it.live(
    "takeLease, leaseSpeaksHere, supersede, and cross-process lease contention work cleanly",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const locks = yield* FileLock;
        const leases = yield* Leases;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-leases-" });
        const leasePath = pathService.join(dir, "nested", WAITER_LOCK);

        assert.isFalse(yield* locks.probeHeld(leasePath));

        // Spawn a separate Bun process that holds the wait lease until stdin closes.
        const releaseChild = yield* Deferred.make<void>();
        const leasesModule = pathService.resolve(import.meta.dirname, "leases.ts");
        const child = yield* spawner.spawn(
          ChildProcess.make(
            process.execPath,
            [
              "--no-install",
              "-e",
              `
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer, Option } from "effect";
import { Leases } from ${JSON.stringify(leasesModule)};
await Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const leases = yield* Leases;
      const held = yield* leases.takeLease(${JSON.stringify(leasePath)});
      if (Option.isNone(held)) process.exit(2);
      process.stdout.write("HELD\\n");
      yield* Effect.promise(() => new Response(Bun.stdin.stream()).text());
    }),
  ).pipe(Effect.provide(Leases.layer.pipe(Layer.provide(BunServices.layer)))),
);
`,
            ],
            {
              stdin: {
                stream: Stream.fromEffect(
                  Deferred.await(releaseChild).pipe(
                    Effect.as(new TextEncoder().encode("done\n")),
                  ),
                ),
              },
              stdout: "pipe",
              stderr: "pipe",
            },
          ),
        );

        const readyLine = yield* child.stdout.pipe(
          Stream.decodeText(),
          Stream.splitLines,
          Stream.runHead,
        );
        if (Option.isNone(readyLine)) assert.fail("expected HELD line");
        assert.strictEqual(readyLine.value.trim(), "HELD");

        // While child holds the wait lease, parent sees it held, speaking current protocol, and cannot takeLease.
        assert.isTrue(yield* locks.probeHeld(leasePath));
        assert.isTrue(yield* leases.leaseSpeaksHere(leasePath));
        const contended = yield* leases.takeLease(leasePath).pipe(Effect.scoped);
        assert.isTrue(Option.isNone(contended));

        // Supersede replaces the lease atomically with a new inode & protocol.
        // Exact protocol match: neither a lower nor a higher protocol speaks KERNEL_PROTOCOL.
        for (const foreign of [KERNEL_PROTOCOL - 1, KERNEL_PROTOCOL + 1]) {
          const foreignScope = yield* Scope.make();
          const superseded = yield* leases
            .supersede(leasePath, String(foreign))
            .pipe(Scope.provide(foreignScope));
          assert.isTrue(yield* superseded.stillNamed);
          assert.isFalse(yield* leases.leaseSpeaksHere(leasePath));
          yield* Scope.close(foreignScope, Exit.void);
        }

        const superScope = yield* Scope.make();
        const superseded = yield* leases
          .supersede(leasePath, String(KERNEL_PROTOCOL))
          .pipe(Scope.provide(superScope));
        assert.isTrue(yield* superseded.stillNamed);
        assert.isTrue(yield* leases.leaseSpeaksHere(leasePath));
        assert.isUndefined(yield* readAdapterLeaf(leasePath));

        // Let old holder exit cleanly; superseded lease remains held until its scope closes.
        yield* Deferred.succeed(releaseChild, undefined);
        const exitCode = yield* child.exitCode;
        assert.strictEqual(Number(exitCode), 0);
        assert.isTrue(yield* locks.probeHeld(leasePath));

        yield* Scope.close(superScope, Exit.void);
        assert.isFalse(yield* locks.probeHeld(leasePath));
        assert.isFalse(yield* leases.leaseSpeaksHere(leasePath));
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live(
    "supports acquireServing (with ServerChangingError) and adapter lease provenance",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const leases = yield* Leases;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-lease-ops-" });
        const pageDir = pathService.join(dir, "page");
        yield* fs.makeDirectory(pageDir);

        // acquireServing holds serving.lock as a StartLock and maps timeout to ServerChangingError.
        const serveScope = yield* Scope.make();
        const startLock = yield* leases
          .acquireServing(pageDir)
          .pipe(Scope.provide(serveScope));
        assert.strictEqual(startLock._tag, "StartLock");
        const err = yield* leases
          .acquireServing(pageDir, { deadline: "30 millis" })
          .pipe(Effect.scoped, Effect.flip);
        assert.instanceOf(err, ServerChangingError);
        assert.include(err.message, pageDir);
        assert.include(err.message, SERVING_LOCK);
        assert.include(err.message, "lsof");
        yield* Scope.close(serveScope, Exit.void);

        // Adapter provenance stored on the `.wait` lease speaks KERNEL_PROTOCOL and exposes provenance;
        // a foreign protocol keeps provenance readable while failing `leaseSpeaksHere`.
        const waitPath = pathService.join(dir, "sess.wait");
        const adapterScope = yield* Scope.make();
        yield* leases
          .supersede(waitPath, {
            commit: "abc123",
            root: "/leaf",
            protocol: KERNEL_PROTOCOL,
          })
          .pipe(Scope.provide(adapterScope));
        assert.isTrue(yield* leases.leaseSpeaksHere(waitPath));
        assert.deepStrictEqual(yield* readAdapterLeaf(waitPath), {
          commit: "abc123",
          root: "/leaf",
          protocol: KERNEL_PROTOCOL,
        });
        yield* Scope.close(adapterScope, Exit.void);
        assert.isFalse(yield* leases.leaseSpeaksHere(waitPath));
        assert.isUndefined(yield* readAdapterLeaf(waitPath));

        const foreignScope = yield* Scope.make();
        yield* leases
          .supersede(waitPath, {
            commit: "old123",
            root: "/old",
            protocol: KERNEL_PROTOCOL - 1,
          })
          .pipe(Scope.provide(foreignScope));
        assert.isFalse(yield* leases.leaseSpeaksHere(waitPath));
        assert.deepStrictEqual(yield* readAdapterLeaf(waitPath), {
          commit: "old123",
          root: "/old",
          protocol: KERNEL_PROTOCOL - 1,
        });
        yield* Scope.close(foreignScope, Exit.void);
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.effect(
    "acquireServing refuses with ServerChangingError after the default LIFECYCLE_WAIT_TIMEOUT",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const leases = yield* Leases;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-lease-def-" });
        const pageDir = pathService.join(dir, "page");
        yield* fs.makeDirectory(pageDir);

        const heldScope = yield* Scope.make();
        yield* leases.acquireServing(pageDir).pipe(Scope.provide(heldScope));
        const waiting = yield* leases
          .acquireServing(pageDir)
          .pipe(Effect.scoped, Effect.flip, Effect.forkChild);
        yield* Effect.yieldNow;
        yield* TestClock.adjust(LIFECYCLE_WAIT_TIMEOUT);
        const err = yield* Fiber.join(waiting);
        assert.instanceOf(err, ServerChangingError);
        assert.include(err.message, SERVING_LOCK);
        assert.include(err.message, "lsof");
        yield* Scope.close(heldScope, Exit.void);
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );
});
