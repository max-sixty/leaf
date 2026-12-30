import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Path, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import {
  DETACHED_ANSWER_FD,
  DetachedStartError,
  startDetached,
  StillStartingError,
  withAnswering,
} from "./detached";
import { ProcessInfo } from "./process-info";

const TestLayer = ProcessInfo.layer.pipe(Layer.provideMerge(BunServices.layer));

const detachedModulePath = (pathService: Path.Path) =>
  pathService.resolve(import.meta.dirname, "detached.ts");
const effectEntryPath = (pathService: Path.Path) =>
  pathService.resolve(import.meta.dirname, "../../node_modules/effect/dist/index.js");
const platformBunEntryPath = (pathService: Path.Path) =>
  pathService.resolve(
    import.meta.dirname,
    "../../node_modules/@effect/platform-bun/dist/index.js",
  );

const AnswerSchema = Schema.Struct({
  url: Schema.String,
  pid: Schema.Int,
  hasPath: Schema.Boolean,
  custom: Schema.String,
});

const StatusAnswerSchema = Schema.Struct({
  status: Schema.String,
});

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
  it.live(
    "startDetached + withAnswering hands off FD 3 answer and log file cleanly",
    () =>
      Effect.gen(function* () {
        assert.strictEqual(DETACHED_ANSWER_FD, 3);
        assert.isFunction(withAnswering);

        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-det-ok-" });
        const logPath = pathService.join(dir, "child.log");
        const detMod = detachedModulePath(pathService);
        const effectMod = effectEntryPath(pathService);
        const childPath = pathService.join(dir, "child-ok.ts");
        yield* fs.writeFileString(
          childPath,
          `
import { Effect } from ${JSON.stringify(effectMod)};
import { withAnswering } from ${JSON.stringify(detMod)};
const idx = process.argv.indexOf("--starter");
const answerFd = Number(process.argv[idx + 1]);
console.log("child stdout log");
console.error("child stderr log");
await Effect.runPromise(
  withAnswering(answerFd, (ready) =>
    ready({
      url: "http://127.0.0.1:43210",
      pid: process.pid,
      hasPath: Boolean(process.env.PATH && process.env.PATH.length > 0),
      custom: process.env.LEAF_DETACHED_CUSTOM ?? "",
    }),
  ),
);
`,
        );

        const answer = yield* startDetached({
          command: process.execPath,
          args: ["--no-install", childPath],
          what: "test server",
          cwd: dir,
          env: { LEAF_DETACHED_CUSTOM: "merged-ok" },
          logPath,
          answerSchema: AnswerSchema,
        });

        assert.strictEqual(answer.url, "http://127.0.0.1:43210");
        assert.isTrue(answer.pid > 0);
        assert.isTrue(answer.hasPath, "startDetached with env overlay must extendEnv");
        assert.strictEqual(answer.custom, "merged-ok");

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
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-det-err-" });
        const detMod = detachedModulePath(pathService);
        const effectMod = effectEntryPath(pathService);
        const refusingPath = pathService.join(dir, "refuse-child.ts");

        // 1. Child fails inside withAnswering before calling ready().
        yield* fs.writeFileString(
          refusingPath,
          `
import { BunServices } from ${JSON.stringify(Bun.resolveSync("@effect/platform-bun", import.meta.dirname))};
import { Effect } from ${JSON.stringify(effectMod)};
import { withAnswering } from ${JSON.stringify(detMod)};
const idx = process.argv.indexOf("--starter");
const answerFd = Number(process.argv[idx + 1]);
await Effect.runPromiseExit(
  withAnswering(answerFd, () =>
    Effect.fail(new Error("cannot write", { cause: new Error("no space left") })),
  ).pipe(Effect.provide(BunServices.layer)),
);
process.exit(1);
`,
        );
        const refused = yield* startDetached({
          command: process.execPath,
          args: ["--no-install", refusingPath],
          what: "refusing server",
          cwd: dir,
          answerSchema: StatusAnswerSchema,
        }).pipe(Effect.flip);
        assert.instanceOf(refused, DetachedStartError);
        assert.strictEqual(refused.reason, "cannot write: no space left");

        // 2. Child exits immediately without writing to FD 3.
        const crashed = yield* startDetached({
          command: process.execPath,
          args: ["--no-install", "-e", "process.exit(1)"],
          what: "crashing server",
          cwd: dir,
          answerSchema: StatusAnswerSchema,
        }).pipe(Effect.flip);
        assert.instanceOf(crashed, DetachedStartError);
        assert.strictEqual(crashed.reason, "crashing server did not start");
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live(
    "StillStartingError lets a real starter process exit promptly while the detached child finishes independently",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-det-still-" });
        const gatePath = pathService.join(dir, "release.gate");
        const donePath = pathService.join(dir, "child.done");
        const detMod = detachedModulePath(pathService);
        const effectMod = effectEntryPath(pathService);
        const platformBunMod = platformBunEntryPath(pathService);
        const runMainMod = pathService.resolve(import.meta.dirname, "run-main.ts");

        // Slow child waits for `gatePath`, calls ready() (ignoring EPIPE on FD 3), writes `donePath`, then exits.
        const slowChildPath = pathService.join(dir, "slow-child.ts");
        yield* fs.writeFileString(
          slowChildPath,
          `
import * as fs from "node:fs";
import { Effect } from ${JSON.stringify(effectMod)};
import { withAnswering } from ${JSON.stringify(detMod)};
const idx = process.argv.indexOf("--starter");
const answerFd = Number(process.argv[idx + 1]);
await Effect.runPromise(
  withAnswering(answerFd, (ready) =>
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
import { Effect, Schema } from ${JSON.stringify(effectMod)};
import { startDetached } from ${JSON.stringify(detMod)};
import { runMain } from ${JSON.stringify(runMainMod)};

const program = Effect.gen(function* () {
  const outcome = yield* startDetached({
    command: process.execPath,
    args: ["--no-install", ${JSON.stringify(slowChildPath)}],
    what: "slow server",
    cwd: ${JSON.stringify(dir)},
    deadline: "80 millis",
    answerSchema: Schema.Struct({ status: Schema.String }),
  }).pipe(Effect.flip);
  process.stdout.write(outcome._tag + "\\n");
}).pipe(Effect.provide(BunServices.layer));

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
        assert.isFalse(yield* fs.exists(donePath));

        const inProcessStill = yield* startDetached({
          command: process.execPath,
          args: ["--no-install", "-e", "await Bun.sleep(5000);"],
          what: "slow inproc server",
          cwd: dir,
          deadline: "40 millis",
          answerSchema: StatusAnswerSchema,
        }).pipe(Effect.flip);
        assert.instanceOf(inProcessStill, StillStartingError);

        // Open the gate so the detached child finishes and writes donePath.
        yield* fs.writeFileString(gatePath, "go");
        yield* waitUntil(
          fs.exists(donePath).pipe(Effect.orElseSucceed(() => false)),
          "detached child completion",
        );
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live(
    "leaves a child that is nobody's descendant once its starter has its answer",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const processInfo = yield* ProcessInfo;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-det-apart-" });
        const { pid } = yield* Effect.acquireRelease(
          startDetached({
            command: "/bin/sh",
            args: ["-c", 'echo "{\\"pid\\": $$}" >&"$1"; exec sleep 600'],
            what: "long-lived server",
            cwd: dir,
            answerSchema: Schema.Struct({ pid: Schema.Int }),
          }),
          (child) => Effect.sync(() => process.kill(child.pid, "SIGKILL")),
        );
        const above = (yield* processInfo.ancestry(pid)).map((each) => each.pid);
        assert.include(above, pid);
        assert.notInclude(above, process.pid);
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );
});
