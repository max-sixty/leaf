import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  Duration,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Path,
  Schema,
  Scope,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import {
  DETACHED_ANSWER_FD,
  DETACHED_LOCK_FD,
  DetachedStartError,
  retryDelay,
  startDetached,
  StillStartingError,
  withAnswering,
} from "./detached";
import { FileLock } from "./file-lock";

const TestLayer = Layer.mergeAll(FileLock.layer, BunServices.layer);

const detachedModulePath = (pathService: Path.Path) =>
  pathService.resolve(import.meta.dirname, "detached.ts");
const effectEntryPath = (pathService: Path.Path) =>
  pathService.resolve(import.meta.dirname, "../../node_modules/effect/dist/index.js");
const platformBunEntryPath = (pathService: Path.Path) =>
  pathService.resolve(
    import.meta.dirname,
    "../../node_modules/@effect/platform-bun/dist/index.js",
  );

const waitUntil = (
  predicate: Effect.Effect<boolean>,
  description: string,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    while (!(yield* predicate)) {
      yield* Effect.sleep("20 millis");
    }
  }).pipe(
    Effect.timeoutOrElse({
      duration: "10 seconds",
      orElse: () => Effect.die(`timed out waiting for ${description}`),
    }),
  );

describe("platform/detached", () => {
  it("computes exponential retry delays capped at 30 seconds", () => {
    assert.strictEqual(DETACHED_ANSWER_FD, 3);
    assert.strictEqual(DETACHED_LOCK_FD, 4);
    assert.isFunction(withAnswering);
    assert.strictEqual(Duration.toSeconds(retryDelay(1)), 1);
    assert.strictEqual(Duration.toSeconds(retryDelay(2)), 2);
    assert.strictEqual(Duration.toSeconds(retryDelay(3)), 4);
    assert.strictEqual(Duration.toSeconds(retryDelay(4)), 8);
    assert.strictEqual(Duration.toSeconds(retryDelay(5)), 16);
    assert.strictEqual(Duration.toSeconds(retryDelay(6)), 30);
    assert.strictEqual(Duration.toSeconds(retryDelay(99)), 30);
  });

  it.live(
    "startDetached + withAnswering hands off FD 3 answer, FD 4 StartLock, and log file cleanly",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const locks = yield* FileLock;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-det-ok-" });
        const lockPath = pathService.join(dir, "serving.lock");
        const logPath = pathService.join(dir, "child.log");
        const detMod = detachedModulePath(pathService);
        const effectMod = effectEntryPath(pathService);
        const childPath = pathService.join(dir, "child-ok.ts");
        yield* fs.writeFileString(
          childPath,
          `
import { Effect } from ${JSON.stringify(effectMod)};
import { withAnswering } from ${JSON.stringify(detMod)};
const starterIdx = process.argv.indexOf("--starter");
const answerFd = Number(process.argv[starterIdx + 1]);
const lockFd = Number(process.argv[starterIdx + 2]);
console.log("child stdout log");
console.error("child stderr log");
await Effect.runPromise(
  withAnswering(answerFd, lockFd, (ready) =>
    ready({ url: "http://127.0.0.1:43210", pid: process.pid }),
  ),
);
`,
        );

        const AnswerSchema = Schema.Struct({
          url: Schema.String,
          pid: Schema.Int,
        });

        const lockScope = yield* Scope.make();
        const startLock = yield* locks
          .acquireForStart(lockPath)
          .pipe(Scope.provide(lockScope));

        const answer = yield* startDetached({
          command: process.execPath,
          args: ["--no-install", childPath],
          what: "test server",
          lock: startLock,
          cwd: dir,
          logPath,
          answerSchema: AnswerSchema,
        });

        assert.strictEqual(answer.url, "http://127.0.0.1:43210");
        assert.isTrue(answer.pid > 0);
        // Closing parent's StartLock releases the lock once the child also closed FD 4.
        yield* Scope.close(lockScope, Exit.void);
        assert.isFalse(yield* locks.probeHeld(lockPath));

        const logText = yield* fs.readFileString(logPath);
        assert.include(logText, "child stdout log");
        assert.include(logText, "child stderr log");
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live(
    "surfaces child refusal via withAnswering and child crash before answering as DetachedStartError",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const locks = yield* FileLock;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-det-err-" });
        const lockPath = pathService.join(dir, "serving.lock");
        const detMod = detachedModulePath(pathService);
        const effectMod = effectEntryPath(pathService);
        const refusingPath = pathService.join(dir, "refuse-child.ts");

        // 1. Child fails inside withAnswering before calling ready().
        yield* fs.writeFileString(
          refusingPath,
          `
import { Effect } from ${JSON.stringify(effectMod)};
import { withAnswering } from ${JSON.stringify(detMod)};
const starterIdx = process.argv.indexOf("--starter");
const answerFd = Number(process.argv[starterIdx + 1]);
const lockFd = Number(process.argv[starterIdx + 2]);
await Effect.runPromiseExit(
  withAnswering(answerFd, lockFd, () =>
    Effect.fail(new Error("port already bound")),
  ),
);
process.exit(1);
`,
        );
        const refused = yield* Effect.scoped(
          Effect.gen(function* () {
            const startLock = yield* locks.acquireForStart(lockPath);
            return yield* startDetached({
              command: process.execPath,
              args: ["--no-install", refusingPath],
              what: "refusing server",
              lock: startLock,
              cwd: dir,
            }).pipe(Effect.flip);
          }),
        );
        assert.instanceOf(refused, DetachedStartError);
        assert.strictEqual(refused.reason, "port already bound");
        yield* waitUntil(
          locks.probeHeld(lockPath).pipe(Effect.map((held) => !held)),
          "refusing child lock release",
        );

        // 2. Child exits immediately without writing to FD 3.
        const crashed = yield* Effect.scoped(
          Effect.gen(function* () {
            const startLock = yield* locks.acquireForStart(lockPath);
            return yield* startDetached({
              command: process.execPath,
              args: ["--no-install", "-e", "process.exit(1)"],
              what: "crashing server",
              lock: startLock,
              cwd: dir,
            }).pipe(Effect.flip);
          }),
        );
        assert.instanceOf(crashed, DetachedStartError);
        assert.strictEqual(crashed.reason, "crashing server did not start");
        yield* waitUntil(
          locks.probeHeld(lockPath).pipe(Effect.map((held) => !held)),
          "crashing child lock release",
        );
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live(
    "StillStartingError lets a real starter process exit promptly while the detached child keeps StartLock until ready",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const locks = yield* FileLock;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-det-still-" });
        const lockPath = pathService.join(dir, "serving.lock");
        const gatePath = pathService.join(dir, "release.gate");
        const donePath = pathService.join(dir, "child.done");
        const detMod = detachedModulePath(pathService);
        const effectMod = effectEntryPath(pathService);
        const platformBunMod = platformBunEntryPath(pathService);
        const lockMod = pathService.resolve(import.meta.dirname, "file-lock.ts");
        const runMainMod = pathService.resolve(import.meta.dirname, "run-main.ts");

        // Slow child waits for `gatePath`, calls ready() (ignoring EPIPE on FD 3), writes `donePath`, then exits.
        const slowChildPath = pathService.join(dir, "slow-child.ts");
        yield* fs.writeFileString(
          slowChildPath,
          `
import * as fs from "node:fs";
import { Effect } from ${JSON.stringify(effectMod)};
import { withAnswering } from ${JSON.stringify(detMod)};
const starterIdx = process.argv.indexOf("--starter");
const answerFd = Number(process.argv[starterIdx + 1]);
const lockFd = Number(process.argv[starterIdx + 2]);
await Effect.runPromise(
  withAnswering(answerFd, lockFd, (ready) =>
    Effect.gen(function* () {
      while (!fs.existsSync(${JSON.stringify(gatePath)})) {
        yield* Effect.sleep("20 millis");
      }
      yield* ready({ status: "ok" });
      fs.writeFileSync(${JSON.stringify(donePath)}, String(process.pid));
    }),
  ),
);
`,
        );

        // Real parent starter process runs startDetached with a short 80ms deadline under `runMain`.
        const starterPath = pathService.join(dir, "starter.ts");
        yield* fs.writeFileString(
          starterPath,
          `
import { BunServices } from ${JSON.stringify(platformBunMod)};
import { Effect, Layer } from ${JSON.stringify(effectMod)};
import { startDetached } from ${JSON.stringify(detMod)};
import { FileLock } from ${JSON.stringify(lockMod)};
import { runMain } from ${JSON.stringify(runMainMod)};

const program = Effect.scoped(
  Effect.gen(function* () {
    const locks = yield* FileLock;
    const lock = yield* locks.acquireForStart(${JSON.stringify(lockPath)});
    const outcome = yield* startDetached({
      command: process.execPath,
      args: ["--no-install", ${JSON.stringify(slowChildPath)}],
      what: "slow server",
      lock,
      cwd: ${JSON.stringify(dir)},
      deadline: "80 millis",
    }).pipe(Effect.flip);
    process.stdout.write(outcome._tag + "\\n");
  }),
).pipe(Effect.provide(Layer.mergeAll(FileLock.layer, BunServices.layer)));

runMain(program);
`,
        );

        const starterOut = yield* spawner.string(
          ChildProcess.make(process.execPath, ["--no-install", starterPath], {
            cwd: dir,
          }),
        );
        // Starter exited promptly on StillStartingError without hanging!
        assert.strictEqual(starterOut.trim(), "StillStartingError");

        // Detached child MUST still hold StartLock after the starter exited!
        assert.isTrue(yield* locks.probeHeld(lockPath));
        assert.isFalse(yield* fs.exists(donePath));

        const inProcessStill = yield* Effect.scoped(
          Effect.gen(function* () {
            const tmpLock = yield* locks.acquireForStart(
              pathService.join(dir, "inproc.lock"),
            );
            return yield* startDetached({
              command: process.execPath,
              args: ["--no-install", "-e", "await Bun.sleep(5000);"],
              what: "slow inproc server",
              lock: tmpLock,
              cwd: dir,
              deadline: "40 millis",
            }).pipe(Effect.flip);
          }),
        );
        assert.instanceOf(inProcessStill, StillStartingError);

        // Open the gate so the detached child finishes, writes donePath, and releases StartLock.
        yield* fs.writeFileString(gatePath, "go");
        yield* waitUntil(
          fs.exists(donePath).pipe(Effect.orElseSucceed(() => false)),
          "detached child completion",
        );
        yield* waitUntil(
          locks.probeHeld(lockPath).pipe(Effect.map((held) => !held)),
          "detached child StartLock release",
        );
        assert.isFalse(yield* locks.probeHeld(lockPath));
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );
});
