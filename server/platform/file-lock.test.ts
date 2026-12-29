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
  Scope,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { FileLock, LockTimeoutError } from "./file-lock";
import { writeAllSync } from "./fs-ops";
import { LOCK_EX, LOCK_NB } from "./flock";
import { Posix } from "./posix";

const TestLayer = Layer.mergeAll(FileLock.layer, BunServices.layer);
const CONTENDED = new Set([os.constants.errno.EWOULDBLOCK, os.constants.errno.EAGAIN]);

const layerWithFlockSpy = (onFlock: (fd: number, op: number, err: number) => void) =>
  FileLock.layerNoDeps.pipe(
    Layer.provide(
      Layer.effect(
        Posix,
        Effect.gen(function* () {
          const base = yield* Posix;
          return Posix.of({
            ...base,
            flock: (fd, op) => {
              const err = base.flock(fd, op);
              onFlock(fd, op, err);
              return err;
            },
          });
        }),
      ).pipe(Layer.provide(Posix.layer)),
    ),
    Layer.merge(BunServices.layer),
  );

describe("FileLock", () => {
  it.live(
    "serializes concurrent fibers via kernel flock without an in-process Semaphore",
    () =>
      Effect.gen(function* () {
        const waiterContended = yield* Deferred.make<void>();
        const spyLayer = layerWithFlockSpy((_fd, op, err) => {
          if (op === (LOCK_EX | LOCK_NB) && CONTENDED.has(err)) {
            Deferred.doneUnsafe(waiterContended, Exit.void);
          }
        });

        yield* Effect.gen(function* () {
          const locks = yield* FileLock;
          const efs = yield* FileSystem.FileSystem;
          const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-lock-" });
          const lockPath = path.join(dir, "purpose.lock");

          const holderAcquired = yield* Deferred.make<void>();
          const releaseHolder = yield* Deferred.make<void>();
          const trace: Array<string> = [];

          const holder = yield* Effect.forkChild(
            locks.withLock(lockPath, () =>
              Effect.gen(function* () {
                trace.push("holder:enter");
                yield* Deferred.succeed(holderAcquired, undefined);
                yield* Deferred.await(releaseHolder);
                trace.push("holder:exit");
              }),
            ),
          );

          yield* Deferred.await(holderAcquired);
          assert.isTrue(yield* locks.probeHeld(lockPath));

          const waiter = yield* Effect.forkChild(
            locks.withLock(lockPath, () =>
              Effect.sync(() => {
                trace.push("waiter:enter");
              }),
            ),
          );

          // Wait deterministically for waiter to observe EWOULDBLOCK contention.
          yield* Deferred.await(waiterContended);
          assert.deepStrictEqual(trace, ["holder:enter"]);

          yield* Deferred.succeed(releaseHolder, undefined);
          yield* Fiber.join(holder);
          yield* Fiber.join(waiter);

          assert.deepStrictEqual(trace, [
            "holder:enter",
            "holder:exit",
            "waiter:enter",
          ]);
          assert.isFalse(yield* locks.probeHeld(lockPath));
        }).pipe(Effect.scoped, Effect.provide(spyLayer));
      }),
  );

  it.live(
    "interrupts immediately while waiting on a contended lock without releasing holder",
    () =>
      Effect.gen(function* () {
        const waiterContended = yield* Deferred.make<void>();
        const spyLayer = layerWithFlockSpy((_fd, op, err) => {
          if (op === (LOCK_EX | LOCK_NB) && CONTENDED.has(err)) {
            Deferred.doneUnsafe(waiterContended, Exit.void);
          }
        });

        yield* Effect.gen(function* () {
          const locks = yield* FileLock;
          const efs = yield* FileSystem.FileSystem;
          const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-lock-int-" });
          const lockPath = path.join(dir, "contended.lock");

          const holderReady = yield* Deferred.make<void>();
          const releaseHolder = yield* Deferred.make<void>();

          const holder = yield* Effect.forkChild(
            locks.withLock(lockPath, () =>
              Effect.gen(function* () {
                yield* Deferred.succeed(holderReady, undefined);
                yield* Deferred.await(releaseHolder);
              }),
            ),
          );

          yield* Deferred.await(holderReady);

          const waiterEntered = yield* Deferred.make<void>();
          const waiter = yield* Effect.forkChild(
            locks.withLock(lockPath, () => Deferred.succeed(waiterEntered, undefined)),
          );

          yield* Deferred.await(waiterContended);
          yield* Fiber.interrupt(waiter);
          const interruptExit = yield* Fiber.await(waiter);
          assert.isTrue(Exit.isFailure(interruptExit));
          // Holder must still own the lock, and waiter never entered.
          assert.isTrue(yield* locks.probeHeld(lockPath));
          assert.isFalse(yield* Deferred.isDone(waiterEntered));

          yield* Deferred.succeed(releaseHolder, undefined);
          yield* Fiber.join(holder);
          // The interrupted wait keeps its place in the kernel's queue and gives it up in turn.
          yield* locks.withLock(lockPath, () => Effect.void);
          assert.isFalse(yield* locks.probeHeld(lockPath));
          assert.isFalse(yield* Deferred.isDone(waiterEntered));
        }).pipe(Effect.scoped, Effect.provide(spyLayer));
      }),
  );

  it.live(
    "cancels immediately after an inode replacement followed by contention on the replacement",
    () =>
      Effect.gen(function* () {
        const firstContention = yield* Deferred.make<number>();
        const secondContention = yield* Deferred.make<void>();
        let firstWaiterIno: bigint | undefined;

        const spyLayer = layerWithFlockSpy((fd, op, err) => {
          if (op !== (LOCK_EX | LOCK_NB) || !CONTENDED.has(err)) return;
          const ino = fs.fstatSync(fd, { bigint: true }).ino;
          if (firstWaiterIno === undefined) {
            firstWaiterIno = ino;
            Deferred.doneUnsafe(firstContention, Exit.succeed(fd));
          } else if (ino !== firstWaiterIno) {
            Deferred.doneUnsafe(secondContention, Exit.void);
          }
        });

        yield* Effect.gen(function* () {
          const locks = yield* FileLock;
          const efs = yield* FileSystem.FileSystem;
          const dir = yield* efs.makeTempDirectoryScoped({
            prefix: "leaf-lock-repl-int-",
          });
          const lockPath = path.join(dir, "replaced.lock");

          const firstReady = yield* Deferred.make<void>();
          const releaseFirst = yield* Deferred.make<void>();
          const firstHolder = yield* Effect.forkChild(
            locks.withLock(lockPath, () =>
              Effect.gen(function* () {
                yield* Deferred.succeed(firstReady, undefined);
                yield* Deferred.await(releaseFirst);
              }),
            ),
          );
          yield* Deferred.await(firstReady);

          // Start a waiter on the original inode and wait for EWOULDBLOCK on it.
          const waiterEntered = yield* Deferred.make<void>();
          const waiter = yield* Effect.forkChild(
            locks.withLock(lockPath, () => Deferred.succeed(waiterEntered, undefined)),
          );
          yield* Deferred.await(firstContention);

          // Replace lockPath with a newly locked inode (supersede), then release
          // the original holder so waiter sees stillNamed=false and retries onto the new inode.
          const supReady = yield* Deferred.make<void>();
          const releaseSup = yield* Deferred.make<void>();
          const superseder = yield* Effect.forkChild(
            Effect.scoped(
              Effect.gen(function* () {
                yield* locks.supersede(lockPath, "v2");
                yield* Deferred.succeed(supReady, undefined);
                yield* Deferred.await(releaseSup);
              }),
            ),
          );
          yield* Deferred.await(supReady);
          yield* Deferred.succeed(releaseFirst, undefined);
          yield* Fiber.join(firstHolder);

          // Wait deterministically for waiter to contend on the replacement inode.
          yield* Deferred.await(secondContention);

          // Interrupting waiter must complete cleanly without blocking inside an outer mask.
          yield* Fiber.interrupt(waiter);
          const interruptExit = yield* Fiber.await(waiter);
          assert.isTrue(Exit.isFailure(interruptExit));
          assert.isFalse(yield* Deferred.isDone(waiterEntered));

          yield* Deferred.succeed(releaseSup, undefined);
          yield* Fiber.join(superseder);
        }).pipe(Effect.scoped, Effect.provide(spyLayer));
      }),
  );

  it.live(
    "enforces deadlines on contention and still acquires a free lock at zero deadline",
    () =>
      Effect.gen(function* () {
        const locks = yield* FileLock;
        const efs = yield* FileSystem.FileSystem;
        const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-lock-dl-" });
        const lockPath = path.join(dir, "deadline.lock");

        // Free lock succeeds even with a 0 ms deadline.
        const freeAcquired = yield* locks.withLock(
          lockPath,
          () => Effect.succeed(true),
          { deadline: "0 millis" },
        );
        assert.isTrue(freeAcquired);

        // Contended lock fails with LockTimeoutError once deadline elapses.
        const err = yield* locks.withLock(lockPath, () =>
          locks
            .withLock(lockPath, () => Effect.succeed("unexpected"), {
              deadline: "40 millis",
            })
            .pipe(Effect.flip),
        );
        assert.instanceOf(err, LockTimeoutError);
        assert.strictEqual(err.path, lockPath);
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live(
    "never creates missing file when openExisting is true (events.jsonl invariant)",
    () =>
      Effect.gen(function* () {
        const locks = yield* FileLock;
        const efs = yield* FileSystem.FileSystem;
        const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-lock-ex-" });
        const eventsPath = path.join(dir, "events.jsonl");

        const err = yield* locks
          .withLock(eventsPath, () => Effect.void, { openExisting: true })
          .pipe(Effect.flip);
        assert.strictEqual(err._tag, "FileLockError");
        assert.isFalse(fs.existsSync(eventsPath));

        // Once created, openExisting acquires it cleanly.
        fs.writeFileSync(eventsPath, "");
        const ok = yield* locks.withLock(eventsPath, (lock) => lock.stillNamed, {
          openExisting: true,
        });
        assert.isTrue(ok);
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live(
    "locks a directory itself without writing lockfiles inside it (page_locked semantics)",
    () =>
      Effect.gen(function* () {
        const locks = yield* FileLock;
        const efs = yield* FileSystem.FileSystem;
        const parent = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-lock-dir-" });
        const pageDir = path.join(parent, "page");
        fs.mkdirSync(pageDir);

        const dirScope = yield* Scope.make();
        const held = yield* locks
          .acquire(pageDir, { directory: true })
          .pipe(Scope.provide(dirScope));

        assert.isTrue(yield* held.stillNamed);
        assert.isTrue(yield* locks.probeHeld(pageDir));
        assert.deepStrictEqual(fs.readdirSync(pageDir), []);

        // Replacing the directory makes stillNamed false on the old handle.
        fs.rmSync(pageDir, { recursive: true, force: true });
        fs.mkdirSync(pageDir);
        assert.isFalse(yield* held.stillNamed);

        yield* Scope.close(dirScope, Exit.void);
        assert.isFalse(yield* locks.probeHeld(pageDir));
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live.each(["removed", "replaced"] as const)(
    "follows a %s path so waiters always enter on the currently named inode",
    (mode) =>
      Effect.gen(function* () {
        const waiterContended = yield* Deferred.make<void>();
        const spyLayer = layerWithFlockSpy((_fd, op, err) => {
          if (op === (LOCK_EX | LOCK_NB) && CONTENDED.has(err)) {
            Deferred.doneUnsafe(waiterContended, Exit.void);
          }
        });

        yield* Effect.gen(function* () {
          const locks = yield* FileLock;
          const efs = yield* FileSystem.FileSystem;
          const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-lock-ren-" });
          const lockPath = path.join(dir, "shared.lock");

          const holderReady = yield* Deferred.make<void>();
          const releaseHolder = yield* Deferred.make<void>();

          const holder = yield* Effect.forkChild(
            locks.withLock(lockPath, () =>
              Effect.gen(function* () {
                yield* Deferred.succeed(holderReady, undefined);
                yield* Deferred.await(releaseHolder);
              }),
            ),
          );
          yield* Deferred.await(holderReady);

          const waiter = yield* Effect.forkChild(
            locks.withLock(lockPath, (lock) =>
              Effect.gen(function* () {
                const named = yield* lock.stillNamed;
                const contended = yield* locks.takeLease(lockPath).pipe(Effect.scoped);
                return { named, contendedIsNone: Option.isNone(contended) };
              }),
            ),
          );

          // Wait deterministically for waiter to contend on the prior holder's inode.
          yield* Deferred.await(waiterContended);
          // Remove or replace the path while the prior holder still holds the old inode.
          if (mode === "removed") {
            fs.unlinkSync(lockPath);
          } else {
            fs.renameSync(lockPath, path.join(dir, "former.lock"));
            fs.writeFileSync(lockPath, "");
          }
          yield* Deferred.succeed(releaseHolder, undefined);

          yield* Fiber.join(holder);
          const result = yield* Fiber.join(waiter);
          assert.isTrue(result.named);
          assert.isTrue(result.contendedIsNone);
          assert.isTrue(fs.existsSync(lockPath));
          assert.isFalse(yield* locks.probeHeld(lockPath));
        }).pipe(Effect.scoped, Effect.provide(spyLayer));
      }),
  );

  it.live("takeLease follows a path replaced before it checks the name", () => {
    let leasePath = "";
    let replaced = false;
    const spyLayer = layerWithFlockSpy((_fd, op) => {
      if (replaced || op !== (LOCK_EX | LOCK_NB)) return;
      replaced = true;
      fs.renameSync(leasePath, `${leasePath}.former`);
      fs.writeFileSync(leasePath, "");
    });
    return Effect.gen(function* () {
      const locks = yield* FileLock;
      const efs = yield* FileSystem.FileSystem;
      const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-lease-ren-" });
      leasePath = path.join(dir, "lease");
      const lease = yield* locks.takeLease(leasePath);
      if (Option.isNone(lease)) assert.fail("expected lease after retry");
      assert.isTrue(replaced);
      assert.isTrue(yield* lease.value.stillNamed);
      assert.isTrue(Option.isNone(yield* locks.takeLease(leasePath)));
    }).pipe(Effect.scoped, Effect.provide(spyLayer));
  });

  it.effect("writeAllSync loops until all bytes are written across short writes", () =>
    Effect.sync(() => {
      const payload = new TextEncoder().encode("protocol-42");
      const out = new Uint8Array(payload.byteLength);
      let calls = 0;
      writeAllSync(99, payload, (_fd, buf, offset, length, position) => {
        calls++;
        const chunk = Math.min(2, length);
        out.set(buf.subarray(offset, offset + chunk), position);
        return chunk;
      });
      assert.strictEqual(new TextDecoder().decode(out), "protocol-42");
      assert.strictEqual(calls, 6);
    }),
  );

  it.live("supersede displaces a live holder atomically with durable content", () =>
    Effect.gen(function* () {
      const locks = yield* FileLock;
      const efs = yield* FileSystem.FileSystem;
      const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-lock-sup-" });
      const leasePath = path.join(dir, "lane");

      const firstScope = yield* Scope.make();
      const firstOpt = yield* locks
        .takeLease(leasePath)
        .pipe(Scope.provide(firstScope));
      if (Option.isNone(firstOpt)) assert.fail("expected initial lease");
      const first = firstOpt.value;
      assert.isTrue(yield* first.stillNamed);

      const secondScope = yield* Scope.make();
      const second = yield* locks
        .supersede(leasePath, "protocol-42")
        .pipe(Scope.provide(secondScope));

      assert.isFalse(yield* first.stillNamed);
      assert.isTrue(yield* second.stillNamed);
      assert.isTrue(yield* locks.probeHeld(leasePath));
      assert.strictEqual(fs.readFileSync(leasePath, "utf8"), "protocol-42");

      // Releasing displaced holder must not disturb the superseding lease.
      yield* Scope.close(firstScope, Exit.void);
      assert.isTrue(yield* locks.probeHeld(leasePath));
      assert.isTrue(yield* second.stillNamed);

      yield* Scope.close(secondScope, Exit.void);
      assert.isFalse(yield* locks.probeHeld(leasePath));
    }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live(
    "takeLease with prepare keeps probeHeld false during preparation and true after promotion",
    () =>
      Effect.gen(function* () {
        const locks = yield* FileLock;
        const efs = yield* FileSystem.FileSystem;
        const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-lock-prep-" });
        const leasePath = path.join(dir, "adapter");

        let seenDuringPrepare = true;
        const leaseScope = yield* Scope.make();
        const maybeLease = yield* locks
          .takeLease(leasePath, {
            prepare: (fd) =>
              Effect.gen(function* () {
                seenDuringPrepare = yield* locks.probeHeld(leasePath);
                fs.ftruncateSync(fd, 0);
                fs.writeSync(fd, new TextEncoder().encode("ready"));
              }),
          })
          .pipe(Scope.provide(leaseScope));

        assert.isTrue(Option.isSome(maybeLease));
        assert.isFalse(seenDuringPrepare);
        assert.isTrue(yield* locks.probeHeld(leasePath));
        assert.strictEqual(fs.readFileSync(leasePath, "utf8"), "ready");

        yield* Scope.close(leaseScope, Exit.void);
        assert.isFalse(yield* locks.probeHeld(leasePath));
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live(
    "HeldLock calls LOCK_UN before close so a child holding a copy does not keep the lock held",
    () =>
      Effect.gen(function* () {
        const locks = yield* FileLock;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const efs = yield* FileSystem.FileSystem;
        const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-lock-un-" });
        const leasePath = path.join(dir, "lease");

        const leaseScope = yield* Scope.make();
        const lock = yield* locks
          .acquire(path.join(dir, "lock"))
          .pipe(Scope.provide(leaseScope));
        const lease = Option.getOrThrow(
          yield* locks.takeLease(leasePath).pipe(Scope.provide(leaseScope)),
        );

        // Spawn a child inheriting both on fd3 and fd4 that stays alive until killed.
        const child = yield* spawner.spawn(
          ChildProcess.make(process.execPath, ["-e", "await Bun.sleep(60000);"], {
            stdin: "ignore",
            stdout: "ignore",
            stderr: "ignore",
            additionalFds: { fd3: lock.fd, fd4: lease.fd },
          }),
        );

        // Closing HeldLock calls flock(LOCK_UN) before close(fd): lock reads free
        // immediately even while the child is still running with both open!
        yield* Scope.close(leaseScope, Exit.void);
        assert.isFalse(yield* locks.probeHeld(lock.path));
        assert.isFalse(yield* locks.probeHeld(leasePath));
        assert.isTrue(yield* child.isRunning);
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live(
    "StartLock closes parent fd WITHOUT LOCK_UN so inherited child keeps lock held until exit",
    () =>
      Effect.gen(function* () {
        const locks = yield* FileLock;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const efs = yield* FileSystem.FileSystem;
        const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-lock-st-" });
        const startPath = path.join(dir, "serving.lock");

        const startScope = yield* Scope.make();
        const startLock = yield* locks
          .acquireForStart(startPath)
          .pipe(Scope.provide(startScope));

        const childScope = yield* Scope.make();
        const child = yield* spawner
          .spawn(
            ChildProcess.make(process.execPath, ["-e", "await Bun.sleep(60000);"], {
              stdin: "ignore",
              stdout: "ignore",
              stderr: "ignore",
              additionalFds: { fd3: startLock.fd },
            }),
          )
          .pipe(Scope.provide(childScope));

        // Parent closes its StartLock scope: must NOT unlock! Child still holds it.
        yield* Scope.close(startScope, Exit.void);
        assert.isTrue(yield* locks.probeHeld(startPath));
        assert.isTrue(Option.isNone(yield* locks.takeLease(startPath)));

        // Once child exits, kernel releases the open-file description lock.
        yield* Scope.close(childScope, Exit.void);
        assert.isFalse(yield* locks.probeHeld(startPath));
        assert.isFalse(yield* child.isRunning);
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live("interoperates bidirectionally across processes with kernel flock(2)", () =>
    Effect.gen(function* () {
      const locks = yield* FileLock;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const efs = yield* FileSystem.FileSystem;
      const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-lock-xproc-" });
      const lockPath = path.join(dir, "cross.lock");
      const flockModule = path.resolve(import.meta.dirname, "flock.ts");

      // Direction 1: child holds flock(LOCK_EX); parent probes, times out, then acquires on release.
      const holderCode = [
        'import * as fs from "node:fs";',
        `import { LOCK_EX, LOCK_UN, openFlock } from ${JSON.stringify(flockModule)};`,
        'const { flock } = openFlock(process.platform === "darwin" ? "darwin" : "linux");',
        `const fd = fs.openSync(${JSON.stringify(lockPath)}, "a+");`,
        "if (flock(fd, LOCK_EX) !== 0) process.exit(2);",
        'process.stdout.write("LOCKED\\n");',
        "for await (const _ of Bun.stdin.stream()) break;",
        "flock(fd, LOCK_UN);",
        "fs.closeSync(fd);",
      ].join("\n");

      const releaseChild = yield* Deferred.make<void>();
      const holderChild = yield* spawner.spawn(
        ChildProcess.make(process.execPath, ["--no-install", "-e", holderCode], {
          stdin: {
            stream: Stream.fromEffect(
              Deferred.await(releaseChild).pipe(
                Effect.as(new TextEncoder().encode("go\n")),
              ),
            ),
          },
        }),
      );

      const firstLine = yield* holderChild.stdout.pipe(
        Stream.decodeText(),
        Stream.splitLines,
        Stream.runHead,
      );
      if (Option.isNone(firstLine)) assert.fail("expected LOCKED line from child");
      assert.strictEqual(firstLine.value.trim(), "LOCKED");

      assert.isTrue(yield* locks.probeHeld(lockPath));
      assert.isTrue(Option.isNone(yield* locks.takeLease(lockPath)));
      const timeoutErr = yield* locks
        .withLock(lockPath, () => Effect.void, {
          deadline: "40 millis",
        })
        .pipe(Effect.flip);
      assert.instanceOf(timeoutErr, LockTimeoutError);

      // Tell child to unlock and exit; parent must acquire immediately.
      yield* Deferred.succeed(releaseChild, undefined);
      yield* holderChild.exitCode;
      const bunAcquired = yield* locks.withLock(lockPath, () =>
        Effect.succeed("acquired"),
      );
      assert.strictEqual(bunAcquired, "acquired");

      // Direction 2: parent holds FileLock; child flock(LOCK_EX | LOCK_NB) gets EWOULDBLOCK/EAGAIN.
      const probeCode = [
        'import * as fs from "node:fs";',
        'import * as os from "node:os";',
        `import { LOCK_EX, LOCK_NB, LOCK_UN, openFlock } from ${JSON.stringify(flockModule)};`,
        'const { flock } = openFlock(process.platform === "darwin" ? "darwin" : "linux");',
        `const fd = fs.openSync(${JSON.stringify(lockPath)}, "a+");`,
        "const err = flock(fd, LOCK_EX | LOCK_NB);",
        'if (err === 0) { console.log("FREE"); flock(fd, LOCK_UN); }',
        'else if (err === os.constants.errno.EWOULDBLOCK || err === os.constants.errno.EAGAIN) { console.log("BLOCKED"); }',
        "else { process.exit(2); }",
        "fs.closeSync(fd);",
      ].join("\n");

      const whileLocked = yield* locks.withLock(lockPath, () =>
        spawner.string(
          ChildProcess.make(process.execPath, ["--no-install", "-e", probeCode]),
        ),
      );
      assert.strictEqual(whileLocked.trim(), "BLOCKED");

      const afterUnlock = yield* spawner.string(
        ChildProcess.make(process.execPath, ["--no-install", "-e", probeCode]),
      );
      assert.strictEqual(afterUnlock.trim(), "FREE");
    }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live("waits for a held lock once its copy of Leaf is gone", () => {
    const RealWorker = globalThis.Worker;
    return Effect.gen(function* () {
      const locks = yield* FileLock;
      const efs = yield* FileSystem.FileSystem;
      const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-lock-gone-" });
      const lockPath = path.join(dir, "gone.lock");
      const held = yield* Scope.make();
      yield* locks.acquire(lockPath).pipe(Scope.provide(held));
      const asked = yield* Deferred.make<void>();
      globalThis.Worker = class extends RealWorker {
        constructor() {
          super(new URL("./gone.ts", import.meta.url).href);
          Deferred.doneUnsafe(asked, Exit.void);
        }
      };
      const waiter = yield* Effect.forkChild(
        locks.withLock(lockPath, () => Effect.succeed("entered")),
      );
      yield* Deferred.await(asked);
      yield* Scope.close(held, Exit.void);
      assert.strictEqual(yield* Fiber.join(waiter), "entered");
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          globalThis.Worker = RealWorker;
        }),
      ),
      Effect.scoped,
      Effect.provide(TestLayer),
    );
  });

  it.live("gets its turn among programs that hand the lock to one another", () =>
    Effect.gen(function* () {
      const locks = yield* FileLock;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const efs = yield* FileSystem.FileSystem;
      const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-lock-turn-" });
      const lockPath = path.join(dir, "busy.lock");
      const flockModule = path.resolve(import.meta.dirname, "flock.ts");
      const taker = [
        'import * as fs from "node:fs";',
        `import { LOCK_EX, LOCK_UN, openFlock } from ${JSON.stringify(flockModule)};`,
        'const { flock } = openFlock(process.platform === "darwin" ? "darwin" : "linux");',
        `const fd = fs.openSync(${JSON.stringify(lockPath)}, "a+");`,
        "for (let turn = 0; turn < 20; turn++) {",
        "  if (flock(fd, LOCK_EX) !== 0) process.exit(2);",
        '  if (turn === 2) console.log("BUSY");',
        "  await Bun.sleep(50);",
        "  flock(fd, LOCK_UN);",
        "  await Bun.sleep(5);",
        "}",
        "fs.closeSync(fd);",
      ].join("\n");
      const takers = yield* Effect.forEach([0, 1, 2], () =>
        spawner.spawn(
          ChildProcess.make(process.execPath, ["--no-install", "-e", taker]),
        ),
      );
      for (const child of takers) {
        yield* child.stdout.pipe(
          Stream.decodeText(),
          Stream.splitLines,
          Stream.runHead,
        );
      }

      for (let turn = 0; turn < 5; turn++) {
        yield* locks.withLock(lockPath, () => Effect.void);
      }
      for (const child of takers) assert.isTrue(yield* child.isRunning);
    }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );
});
