import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Option, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as fs from "node:fs";
import * as path from "node:path";
import { getMainTs } from "../commands/cli-test-helpers";
import { withPageTransaction } from "../records/transaction";
import { KERNEL_PROTOCOL } from "../storage/files";
import { RevisionCache } from "../source/revisions";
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

  it.live(
    "indents JSON for a person at a terminal, keeps agent JSON on one line, and keeps page events JSONL",
    () =>
      Effect.gen(function* () {
        const efs = yield* FileSystem.FileSystem;
        const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-pty-json-" });
        const pageDir = path.join(dir, "page");
        const stateHome = path.join(dir, "state");
        fs.mkdirSync(pageDir, { recursive: true });
        fs.mkdirSync(stateHome, { recursive: true });
        fs.writeFileSync(path.join(pageDir, "events.jsonl"), "");
        fs.writeFileSync(
          path.join(pageDir, "layer.json"),
          JSON.stringify({
            format: `leaf-layer/${KERNEL_PROTOCOL}`,
            packages: ["default"],
          }),
        );
        fs.writeFileSync(
          path.join(pageDir, "index.html"),
          '<!doctype html><html lang="en"><head><title>TTY</title></head><body><main><p id="p1">Hi.</p></main></body></html>',
        );

        const mainTs = yield* getMainTs;
        const runAtPty = (
          args: ReadonlyArray<string>,
          extraEnv: Readonly<Record<string, string | undefined>> = {},
        ) =>
          Effect.promise(async () => {
            const chunks: Array<Uint8Array> = [];
            const baseEnv: Record<string, string | undefined> = {
              ...process.env,
              XDG_STATE_HOME: stateHome,
              CLAUDE_CODE_SESSION_ID: undefined,
              CODEX_THREAD_ID: undefined,
              PI_SESSION_ID: undefined,
              ANTIGRAVITY_CONVERSATION_ID: undefined,
              LEAF_AGENT: undefined,
              ...extraEnv,
            };
            const env: Record<string, string> = {};
            for (const [k, v] of Object.entries(baseEnv)) {
              if (v !== undefined) env[k] = v;
            }
            const proc = Bun.spawn(
              [process.execPath, "--no-install", mainTs, ...args],
              {
                env,
                terminal: {
                  cols: 200,
                  rows: 40,
                  data(_term, chunk) {
                    chunks.push(new Uint8Array(chunk));
                  },
                },
              },
            );
            const exitCode = await proc.exited;
            const total = chunks.reduce((n, c) => n + c.length, 0);
            const merged = new Uint8Array(total);
            let offset = 0;
            for (const chunk of chunks) {
              merged.set(chunk, offset);
              offset += chunk.length;
            }
            return {
              exitCode,
              text: new TextDecoder().decode(merged).replace(/\r\n/g, "\n"),
            };
          });

        const person = yield* runAtPty(["page", "state", pageDir]);
        assert.strictEqual(person.exitCode, 0, person.text);
        const reading = JSON.parse(person.text) as Record<string, unknown>;
        assert.strictEqual(person.text, `${JSON.stringify(reading, null, 2)}\n`);

        const agent = yield* runAtPty(["page", "state", pageDir], {
          ANTIGRAVITY_CONVERSATION_ID: "agent",
        });
        assert.strictEqual(agent.exitCode, 0, agent.text);
        assert.strictEqual(agent.text.split("\n").length - 1, 1);
        assert.deepStrictEqual(
          Object.keys(JSON.parse(agent.text) as Record<string, unknown>),
          Object.keys(reading),
        );

        yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendAdmitted({
            kind: "comment",
            author: "user",
            revision: 1,
            text: "one",
          }),
        ).pipe(Effect.provide(RevisionCache.layer));

        const stream = yield* runAtPty(["page", "events", pageDir]);
        assert.strictEqual(stream.exitCode, 0, stream.text);
        const lines = stream.text.trimEnd().split("\n");
        assert.deepStrictEqual(
          lines.map((line) => (JSON.parse(line) as { seq: number }).seq),
          [1, 2],
        );
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );
});
