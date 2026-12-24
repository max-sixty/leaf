import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, FileSystem, Layer, Scope } from "effect";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  answering,
  DetachedRefusedError,
  DetachedStarter,
  StillStartingError,
} from "./detached";
import { FileLock } from "./file-lock";
import { Posix } from "./posix";
import { ProcessInfo } from "./process-info";

const TestLayer = Layer.mergeAll(
  DetachedStarter.layer,
  FileLock.layer,
  ProcessInfo.layer,
  Posix.layer,
).pipe(Layer.provideMerge(BunServices.layer));

const detachedModulePath = path.resolve(import.meta.dirname, "detached.ts");
const effectEntryPath = path.resolve(
  import.meta.dirname,
  "../../node_modules/effect/dist/index.js",
);

/** Helper script invoked as a detached child with `--starter ANSWER LOCK`. */
const makeChildScript = (
  mode: "ready" | "refuse" | "crash" | "slow" | "check-cloexec",
) => `
import { Effect } from ${JSON.stringify(effectEntryPath)};
import * as fs from "node:fs";
import { answering } from ${JSON.stringify(detachedModulePath)};

const argv = process.argv.slice(2);
const starterIdx = argv.indexOf("--starter");
const answerFd = Number(argv[starterIdx + 1]);
const lockFd = Number(argv[starterIdx + 2]);
const mode = ${JSON.stringify(mode)};
const sentinel = process.env.LEAF_TEST_SENTINEL;
const extraFd = process.env.LEAF_TEST_EXTRA_FD ? Number(process.env.LEAF_TEST_EXTRA_FD) : undefined;

if (mode === "crash") {
  process.exit(1);
}

const program = answering(answerFd, lockFd, (ready) =>
  Effect.gen(function*() {
    if (mode === "refuse") {
      return yield* Effect.fail(new Error("port already bound"));
    }
    if (mode === "check-cloexec") {
      let inherited = true;
      try { fs.fstatSync(extraFd!); } catch { inherited = false; }
      yield* ready({ pid: process.pid, inherited });
      return;
    }
    if (mode === "slow") {
      yield* Effect.sleep("220 millis");
      if (sentinel) fs.writeFileSync(sentinel, "finished");
      yield* ready({ pid: process.pid, ok: true });
      return;
    }
    // mode === "ready": answer, release lock, and keep running like a server.
    yield* ready({ pid: process.pid, url: "http://127.0.0.1:41234" });
    yield* Effect.sleep("30 seconds");
  })
);

Effect.runPromise(program).catch(() => process.exit(1));
`;

describe("DetachedStarter (#11232 contract)", () => {
  it.live(
    "(a) child answers JSON, releases inherited lock, and stays alive detached",
    () =>
      Effect.gen(function* () {
        const starter = yield* DetachedStarter;
        const locks = yield* FileLock;
        const proc = yield* ProcessInfo;
        const efs = yield* FileSystem.FileSystem;
        const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-det-a-" });
        const lockPath = path.join(dir, "serving.lock");
        const scriptPath = path.join(dir, "child.ts");
        fs.writeFileSync(scriptPath, makeChildScript("ready"));

        let childPid = 0;
        yield* Effect.gen(function* () {
          const startScope = yield* Scope.make();
          const startLock = yield* locks
            .acquireForStart(lockPath)
            .pipe(Scope.provide(startScope));

          const answer = yield* starter.start({
            command: process.execPath,
            args: ["--no-install", scriptPath],
            what: "test server",
            lock: startLock,
            cwd: dir,
          });

          yield* Scope.close(startScope, Exit.void);

          assert.strictEqual(answer.url, "http://127.0.0.1:41234");
          childPid = Number(answer.pid);
          assert.isTrue(childPid > 0);
          // Child closed lock fd inside ready(), parent closed its copy: lock is free.
          assert.isFalse(yield* locks.probeHeld(lockPath));
          // Detached child keeps running independently of starter's scope.
          assert.isTrue(yield* proc.pidAlive(childPid));
        }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              if (childPid > 0) {
                try {
                  process.kill(childPid, "SIGTERM");
                } catch {
                  // Already exited.
                }
              }
            }),
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live('(b) child writes {"error": ...} refusal and releases lock', () =>
    Effect.gen(function* () {
      const starter = yield* DetachedStarter;
      const locks = yield* FileLock;
      const efs = yield* FileSystem.FileSystem;
      const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-det-b-" });
      const lockPath = path.join(dir, "serving.lock");
      const scriptPath = path.join(dir, "child.ts");
      fs.writeFileSync(scriptPath, makeChildScript("refuse"));

      const startScope = yield* Scope.make();
      const startLock = yield* locks
        .acquireForStart(lockPath)
        .pipe(Scope.provide(startScope));

      const err = yield* starter
        .start({
          command: process.execPath,
          args: ["--no-install", scriptPath],
          what: "test server",
          lock: startLock,
          cwd: dir,
        })
        .pipe(Effect.flip);

      yield* Scope.close(startScope, Exit.void);

      assert.instanceOf(err, DetachedRefusedError);
      assert.strictEqual(err.reason, "port already bound");
      // Poll briefly for child exit after refusal write.
      yield* Effect.sleep("30 millis");
      assert.isFalse(yield* locks.probeHeld(lockPath));
    }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live(
    "(c) child crashes before answering -> immediate EOF refusal and lock released",
    () =>
      Effect.gen(function* () {
        const starter = yield* DetachedStarter;
        const locks = yield* FileLock;
        const efs = yield* FileSystem.FileSystem;
        const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-det-c-" });
        const lockPath = path.join(dir, "serving.lock");
        const scriptPath = path.join(dir, "child.ts");
        fs.writeFileSync(scriptPath, makeChildScript("crash"));

        const startScope = yield* Scope.make();
        const startLock = yield* locks
          .acquireForStart(lockPath)
          .pipe(Scope.provide(startScope));

        const err = yield* starter
          .start({
            command: process.execPath,
            args: ["--no-install", scriptPath],
            what: "test server",
            lock: startLock,
            cwd: dir,
          })
          .pipe(Effect.flip);

        yield* Scope.close(startScope, Exit.void);

        assert.instanceOf(err, DetachedRefusedError);
        assert.strictEqual(err.reason, "test server did not start");
        assert.isFalse(yield* locks.probeHeld(lockPath));
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live(
    "(d) starter deadline expires with StillStartingError while child keeps lock, finishes, and releases it",
    () =>
      Effect.gen(function* () {
        const starter = yield* DetachedStarter;
        const locks = yield* FileLock;
        const efs = yield* FileSystem.FileSystem;
        const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-det-d-" });
        const lockPath = path.join(dir, "serving.lock");
        const sentinel = path.join(dir, "finished.txt");
        const scriptPath = path.join(dir, "child.ts");
        fs.writeFileSync(scriptPath, makeChildScript("slow"));

        const startScope = yield* Scope.make();
        const startLock = yield* locks
          .acquireForStart(lockPath)
          .pipe(Scope.provide(startScope));

        const err = yield* starter
          .start({
            command: process.execPath,
            args: ["--no-install", scriptPath],
            what: "slow server",
            lock: startLock,
            cwd: dir,
            env: { LEAF_TEST_SENTINEL: sentinel },
            extendEnv: true,
            deadline: "60 millis",
          })
          .pipe(Effect.flip);

        // Parent closes its StartLock scope on StillStartingError without LOCK_UN.
        yield* Scope.close(startScope, Exit.void);

        assert.instanceOf(err, StillStartingError);
        // Child is still finishing in the background and STILL holds the lock!
        assert.isTrue(yield* locks.probeHeld(lockPath));

        // Wait for child to finish and release the inherited lock.
        let finished = false;
        for (let i = 0; i < 40; i++) {
          if (fs.existsSync(sentinel) && !(yield* locks.probeHeld(lockPath))) {
            finished = true;
            break;
          }
          yield* Effect.sleep("25 millis");
        }
        assert.isTrue(finished);
        assert.strictEqual(fs.readFileSync(sentinel, "utf8"), "finished");
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live(
    "does not leak unrelated FD_CLOEXEC parent descriptors into detached children",
    () =>
      Effect.gen(function* () {
        const starter = yield* DetachedStarter;
        const locks = yield* FileLock;
        const posix = yield* Posix;
        const efs = yield* FileSystem.FileSystem;
        const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-det-clo-" });
        const lockPath = path.join(dir, "serving.lock");
        const scriptPath = path.join(dir, "child.ts");
        fs.writeFileSync(scriptPath, makeChildScript("check-cloexec"));

        const [rFd, wFd] = yield* posix.pipeCloexec;
        yield* Effect.gen(function* () {
          const startScope = yield* Scope.make();
          const startLock = yield* locks
            .acquireForStart(lockPath)
            .pipe(Scope.provide(startScope));

          const answer = yield* starter.start({
            command: process.execPath,
            args: ["--no-install", scriptPath],
            what: "cloexec check",
            lock: startLock,
            cwd: dir,
            env: { LEAF_TEST_EXTRA_FD: String(rFd) },
            extendEnv: true,
          });

          yield* Scope.close(startScope, Exit.void);
          assert.strictEqual(answer.inherited, false);
        }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              for (const fd of [rFd, wFd]) {
                try {
                  fs.closeSync(fd);
                } catch {
                  // Already closed.
                }
              }
            }),
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live("(f) answering writes JSON to answer fd and closes lock fd", () =>
    Effect.gen(function* () {
      const posix = yield* Posix;
      const [answerRead, answerWrite] = yield* posix.pipeCloexec;
      const [lockRead, lockWrite] = yield* posix.pipeCloexec;
      yield* Effect.gen(function* () {
        yield* answering(answerWrite, lockWrite, (ready) => ready({ ok: true }));
        const buf = Buffer.alloc(64);
        const bytesRead = fs.readSync(answerRead, buf, 0, buf.length, null);
        assert.deepStrictEqual(
          JSON.parse(buf.subarray(0, bytesRead).toString("utf8").trim()),
          { ok: true },
        );
        // `lockWrite` was closed by `ready`, so `lockRead` sees immediate EOF.
        assert.strictEqual(fs.readSync(lockRead, buf, 0, buf.length, null), 0);
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            for (const fd of [answerRead, lockRead]) {
              try {
                fs.closeSync(fd);
              } catch {
                // Already closed.
              }
            }
          }),
        ),
      );
    }).pipe(Effect.provide(TestLayer)),
  );
});
