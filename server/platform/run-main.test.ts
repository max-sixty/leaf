import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Option, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as fs from "node:fs";
import * as path from "node:path";
import { FileLock } from "./file-lock";
import { runMain, signalExitCode, type TerminationSignal } from "./run-main";

const TestLayer = Layer.mergeAll(FileLock.layer, BunServices.layer);

const runMainPath = path.resolve(import.meta.dirname, "run-main.ts");
const fileLockPath = path.resolve(import.meta.dirname, "file-lock.ts");
const effectEntryPath = path.resolve(
  import.meta.dirname,
  "../../node_modules/effect/dist/index.js",
);
const effectProcessEntryPath = path.resolve(
  import.meta.dirname,
  "../../node_modules/effect/dist/process/index.js",
);
const platformBunEntryPath = path.resolve(
  import.meta.dirname,
  "../../node_modules/@effect/platform-bun/dist/index.js",
);

const makeSignalChildScript = (finalizerDelayMs: number, failFinalizer: boolean) => `
import { Effect } from ${JSON.stringify(effectEntryPath)};
import * as fs from "node:fs";
import { FileLock } from ${JSON.stringify(fileLockPath)};
import { runMain } from ${JSON.stringify(runMainPath)};

const lockPath = process.argv[2]!;
const sentinelPath = process.argv[3]!;

const program = Effect.scoped(
  Effect.gen(function*() {
    const locks = yield* FileLock;
    yield* locks.acquire(lockPath);
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        process.stdout.write("READY\\n");
      }),
      () =>
        Effect.gen(function*() {
          if (${finalizerDelayMs} > 0) {
            yield* Effect.sleep("${finalizerDelayMs} millis");
          }
          fs.writeFileSync(sentinelPath, "cleaned-up");
          if (${failFinalizer}) {
            return yield* Effect.die(new Error("simulated finalizer failure"));
          }
        })
    );
    yield* Effect.never;
  })
).pipe(Effect.provide(FileLock.layer));

runMain(program, { disableErrorReporting: true });
`;

const runSignalScenario = (
  signal: TerminationSignal,
  options?: {
    readonly sendDuplicate?: boolean;
    readonly finalizerDelayMs?: number;
    readonly failFinalizer?: boolean;
  },
) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const locks = yield* FileLock;
    const efs = yield* FileSystem.FileSystem;
    const dir = yield* efs.makeTempDirectoryScoped({ prefix: `leaf-sig-${signal}-` });
    const scriptPath = path.join(dir, "child.ts");
    const lockPath = path.join(dir, "lease.lock");
    const sentinelPath = path.join(dir, "finalized.txt");
    fs.writeFileSync(
      scriptPath,
      makeSignalChildScript(
        options?.finalizerDelayMs ?? 0,
        options?.failFinalizer ?? false,
      ),
    );

    const handle = yield* spawner.spawn(
      ChildProcess.make(
        process.execPath,
        ["--no-install", scriptPath, lockPath, sentinelPath],
        {
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
        },
      ),
    );

    const ready = yield* handle.stdout.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.runHead,
    );
    if (Option.isNone(ready)) assert.fail("expected READY from signal child");
    assert.strictEqual(ready.value.trim(), "READY");
    assert.isTrue(yield* locks.probeHeld(lockPath));

    process.kill(Number(handle.pid), signal);
    if (options?.sendDuplicate === true) {
      yield* Effect.sleep("20 millis");
      yield* Effect.ignore(
        Effect.try(() => {
          process.kill(Number(handle.pid), signal);
        }),
      );
    }

    const status = yield* handle.exitStatus;
    assert.strictEqual(status._tag, "Exited");
    if (status._tag === "Exited") {
      assert.strictEqual(Number(status.code), signalExitCode(signal));
    }

    assert.isTrue(fs.existsSync(sentinelPath));
    assert.strictEqual(fs.readFileSync(sentinelPath, "utf8"), "cleaned-up");
    assert.isFalse(yield* locks.probeHeld(lockPath));
  }).pipe(Effect.scoped, Effect.provide(TestLayer));

describe("runMain (SIGINT / SIGTERM / SIGHUP)", () => {
  it.live("unwinds Scope finalizers and exits 128 + SIGHUP (129) on SIGHUP", () => {
    assert.isFunction(runMain);
    return runSignalScenario("SIGHUP");
  });

  it.live(
    "unwinds Scope finalizers and ignores duplicate SIGTERM during async cleanup (exit 143)",
    () => runSignalScenario("SIGTERM", { sendDuplicate: true, finalizerDelayMs: 60 }),
  );

  it.live("unwinds Scope finalizers and exits 128 + SIGINT (130) on SIGINT", () =>
    runSignalScenario("SIGINT"),
  );

  it.live("exits 143 on SIGTERM even when a finalizer fails during cleanup", () =>
    runSignalScenario("SIGTERM", { failFinalizer: true }),
  );

  it.live(
    "exits 0 after scope cleanup even when a detached child keeps an inherited pipe fd open",
    () =>
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const efs = yield* FileSystem.FileSystem;
        const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-exit0-fd3-" });
        const scriptPath = path.join(dir, "starter.ts");
        const sentinelPath = path.join(dir, "finalized.txt");

        fs.writeFileSync(
          scriptPath,
          `
import { BunServices } from ${JSON.stringify(platformBunEntryPath)};
import { Effect, Option, Stream } from ${JSON.stringify(effectEntryPath)};
import { ChildProcess, ChildProcessSpawner } from ${JSON.stringify(effectProcessEntryPath)};
import * as fs from "node:fs";
import { runMain } from ${JSON.stringify(runMainPath)};

const sentinelPath = process.argv[2]!;

const program = Effect.scoped(
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        fs.writeFileSync(sentinelPath, "scope-closed");
      }),
    );
    const child = yield* spawner.spawn(
      ChildProcess.make("/bin/sh", ["-c", "echo CHILD_UP >&3 && exec sleep 12"], {
        detached: true,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
        additionalFds: { fd3: { type: "output" } },
      }),
    );
    const ready = yield* child
      .getOutputFd(3)
      .pipe(Stream.decodeText(), Stream.splitLines, Stream.runHead);
    if (Option.isNone(ready) || ready.value.trim() !== "CHILD_UP") {
      return yield* Effect.die(new Error("expected CHILD_UP on fd 3"));
    }
    yield* child.unref;
  }),
).pipe(Effect.provide(BunServices.layer));

runMain(program, { disableErrorReporting: true });
`,
        );

        const handle = yield* spawner.spawn(
          ChildProcess.make(
            process.execPath,
            ["--no-install", scriptPath, sentinelPath],
            { stdin: "ignore", stdout: "pipe", stderr: "pipe" },
          ),
        );

        const status = yield* handle.exitStatus.pipe(
          Effect.timeoutOrElse({
            duration: "10 seconds",
            orElse: () =>
              Effect.die(
                "starter hung waiting on detached child's open inherited fd 3",
              ),
          }),
        );
        assert.strictEqual(status._tag, "Exited");
        if (status._tag === "Exited") {
          assert.strictEqual(Number(status.code), 0);
        }
        assert.strictEqual(fs.readFileSync(sentinelPath, "utf8"), "scope-closed");
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );
});
