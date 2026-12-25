import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Path, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { runLeafCommand } from "../platform/cli-presenter";
import { RevisionCache } from "../source/revisions";
import { SignalExit } from "../platform/run-main";
import {
  EVENTS_FILE,
  OBSERVATIONS_ARCHIVE_DIR,
  OBSERVATIONS_FILE,
} from "../storage/files";
import { collectStreamText, getMainTs, runMainCli } from "./cli-test-helpers";
import { pageCommand } from "./page-events";

const encoder = new TextEncoder();

const jsonl = (rows: ReadonlyArray<Record<string, unknown>>): string =>
  rows.map((row) => JSON.stringify(row)).join("\n") + "\n";

const InProcessCliLayer = Layer.mergeAll(
  BunServices.layer,
  RevisionCache.layer,
  Layer.succeed(
    SignalExit,
    SignalExit.of({
      setExitCode: () => Effect.void,
      receivedSignal: Effect.undefined,
    }),
  ),
);

const runInProcess = (args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const stdout: Array<string> = [];
    const stderr: Array<string> = [];
    const result = yield* runLeafCommand(pageCommand, args, {
      version: "0.1.0-test",
      writeStdout: (line) => Effect.sync(() => void stdout.push(line)),
      writeStderr: (line) => Effect.sync(() => void stderr.push(line)),
    });
    return {
      exitCode: result.exitCode,
      stdout: stdout.join("\n"),
      stderr: stderr.join("\n"),
    };
  });

describe("commands/page-observations", () => {
  it.live(
    "refuses bad timestamps, --since >= --until, uninitialized pages, stray symlinks, and unknown flags on stderr",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-obs-ref-" });

        const uninit = yield* runInProcess(["observations", dir]);
        assert.strictEqual(uninit.exitCode, 1);
        assert.strictEqual(uninit.stdout, "");
        assert.include(
          String((JSON.parse(uninit.stderr) as Record<string, unknown>).error),
          "is not an initialized page",
        );

        yield* fs.writeFileString(pathService.join(dir, EVENTS_FILE), "");

        for (const badArgs of [
          ["observations", dir, "--since", "2026-10-09T06:08:42"],
          ["observations", dir, "--until", "2026-02-29T00:00:00Z"],
        ]) {
          const res = yield* runInProcess(badArgs);
          assert.strictEqual(res.exitCode, 1);
          assert.strictEqual(res.stdout, "");
          const parsed = JSON.parse(res.stderr) as Record<string, unknown>;
          assert.include(String(parsed.error), "timezone offset");
          assert.deepStrictEqual(parsed.findings, []);
        }

        for (const [sinceArg, untilArg] of [
          ["2026-10-09T06:08:45Z", "2026-10-08T23:08:45-07:00"],
          ["2026-10-09T06:08:46Z", "2026-10-09T06:08:45Z"],
        ] as const) {
          const inverted = yield* runInProcess([
            "observations",
            dir,
            "--since",
            sinceArg,
            "--until",
            untilArg,
          ]);
          assert.strictEqual(inverted.exitCode, 1);
          assert.strictEqual(inverted.stdout, "");
          assert.deepStrictEqual(JSON.parse(inverted.stderr), {
            error: "--since must precede --until",
            findings: [],
          });
        }

        const bogus = yield* runInProcess(["observations", dir, "--bogus"]);
        assert.strictEqual(bogus.exitCode, 2);
        assert.strictEqual(bogus.stdout, "");
        const bogusJson = JSON.parse(bogus.stderr) as Record<string, unknown>;
        assert.include(String(bogusJson.error), "--bogus");
        assert.isString(bogusJson.usage);
        assert.deepStrictEqual(bogusJson.findings, []);

        const outside = pathService.join(dir, "outside.jsonl");
        yield* fs.writeFileString(outside, "");
        const linkedPage = pathService.join(dir, "linked-page");
        yield* fs.makeDirectory(linkedPage);
        yield* fs.writeFileString(pathService.join(linkedPage, EVENTS_FILE), "");
        yield* fs.symlink(outside, pathService.join(linkedPage, OBSERVATIONS_FILE));

        const stray = yield* runInProcess(["observations", linkedPage]);
        assert.strictEqual(stray.exitCode, 1);
        assert.strictEqual(stray.stdout, "");
        assert.include(
          String((JSON.parse(stray.stderr) as Record<string, unknown>).error),
          "is a symbolic link",
        );
      }).pipe(Effect.scoped, Effect.provide(InProcessCliLayer)),
  );

  it.live(
    "subprocess prints merged gzip archive, live trace, and events.jsonl with context and honors flags and PAGE/index.html",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-obs-cli-" });
        const archiveDir = pathService.join(dir, OBSERVATIONS_ARCHIVE_DIR);
        yield* fs.makeDirectory(archiveDir);

        const sessionCtx = { harness: "claude-code", turn: "t1", cwd: "/work" };
        yield* fs.writeFileString(
          pathService.join(dir, EVENTS_FILE),
          jsonl([
            {
              id: "e1",
              kind: "comment",
              author: "user",
              text: "line1\u2028line2",
              ts: "2026-10-09T06:08:41Z",
              context: sessionCtx,
            },
            {
              id: "e2",
              kind: "reply",
              author: "agent",
              parent: "e1",
              text: "second",
              ts: "2026-10-09T06:08:48Z",
            },
          ]),
        );

        const archivedClick = {
          ts: "2026-10-09T06:08:40Z",
          source: "client",
          tab: "tab-a",
          page: "/",
          observed_at: "2099-01-01T00:00:00.000Z",
          sequence: 1,
          monotonic_ms: 100,
          visibility: "visible",
          type: "click",
        };
        yield* fs.writeFile(
          pathService.join(archiveDir, "20261009T060840Z-aaaaaaaa.jsonl.gz"),
          Bun.gzipSync(encoder.encode(jsonl([archivedClick]))),
        );

        yield* fs.writeFileString(
          pathService.join(dir, OBSERVATIONS_FILE),
          jsonl([
            { ...archivedClick, ts: "2026-10-09T06:08:43Z", retried: true },
            {
              ts: "2026-10-09T06:08:45Z",
              source: "client",
              tab: "tab-a",
              page: "/",
              observed_at: "2099-01-01T00:00:01.000Z",
              sequence: 2,
              monotonic_ms: 200,
              visibility: "visible",
              type: "command",
              id: "text.leave",
              binding: "Échap",
            },
            {
              ts: "2026-10-09T06:08:46Z",
              source: "client",
              tab: "tab-b",
              page: "/",
              observed_at: "2099-01-01T00:00:02.000Z",
              sequence: 1,
              monotonic_ms: 100,
              visibility: "visible",
              type: "command",
            },
            {
              ts: "2026-10-09T06:08:47Z",
              source: "developer",
              type: "run_context",
              purpose: "test",
            },
          ]),
        );

        const all = yield* runMainCli(["page", "observations", dir]);
        assert.strictEqual(all.exitCode, 0);
        assert.strictEqual(all.stderr, "");
        assert.notInclude(all.stdout, "\u2028");
        const allRows = all.stdout
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as Record<string, unknown>);
        assert.deepStrictEqual(
          allRows.map((row) => [row.source, row.type, row.ts]),
          [
            ["client", "click", "2026-10-09T06:08:40Z"],
            ["semantic", "event", "2026-10-09T06:08:41Z"],
            ["client", "command", "2026-10-09T06:08:45Z"],
            ["client", "command", "2026-10-09T06:08:46Z"],
            ["developer", "run_context", "2026-10-09T06:08:47Z"],
            ["semantic", "event", "2026-10-09T06:08:48Z"],
          ],
        );
        assert.deepStrictEqual(allRows[1]!.context, sessionCtx);
        assert.strictEqual(
          (allRows[1]!.event as Record<string, unknown>).text,
          "line1\u2028line2",
        );
        assert.isFalse("context" in (allRows[1]!.event as Record<string, unknown>));
        assert.strictEqual(allRows[5]!.context, null);

        // Exercises PAGE/index.html, --tab, offset --since/--until, and repeatable --type.
        const filtered = yield* runMainCli([
          "page",
          "observations",
          pathService.join(dir, "index.html"),
          "--tab",
          "tab-a",
          "--since",
          "2026-10-08T23:08:42-07:00",
          "--until",
          "2026-10-08T23:08:46-07:00",
          "--type",
          "command",
          "--type",
          "click",
        ]);
        assert.strictEqual(filtered.exitCode, 0);
        assert.strictEqual(filtered.stderr, "");
        const filteredRows = filtered.stdout
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as Record<string, unknown>);
        assert.strictEqual(filteredRows.length, 1);
        assert.strictEqual(filteredRows[0]!.id, "text.leave");
        assert.strictEqual(filteredRows[0]!.binding, "Échap");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "subprocess routes refusals and non-refusal I/O errors to stderr with empty stdout",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-obs-err-" });
        const obsPath = pathService.join(dir, OBSERVATIONS_FILE);
        yield* fs.writeFileString(pathService.join(dir, EVENTS_FILE), "");
        yield* fs.writeFileString(
          obsPath,
          jsonl([{ ts: "2026-10-09T06:08:42Z", source: "cli", type: "leaf_command" }]),
        );

        const inverted = yield* runMainCli([
          "page",
          "observations",
          dir,
          "--since",
          "2026-10-09T06:08:45Z",
          "--until",
          "2026-10-09T06:08:45Z",
        ]);
        assert.strictEqual(inverted.exitCode, 1);
        assert.strictEqual(inverted.stdout, "");
        assert.deepStrictEqual(JSON.parse(inverted.stderr.trim()), {
          error: "--since must precede --until",
          findings: [],
        });

        yield* fs.chmod(obsPath, 0o000);
        const perm = yield* runMainCli(["page", "observations", dir]).pipe(
          Effect.ensuring(fs.chmod(obsPath, 0o600).pipe(Effect.ignore)),
        );
        assert.notStrictEqual(perm.exitCode, 0);
        assert.strictEqual(perm.stdout, "");
        assert.include(perm.stderr, "Permission denied");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("subprocess exits 0 quietly when stdout pipe closes (EPIPE)", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const mainTs = yield* getMainTs;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-obs-pipe-" });
      yield* fs.writeFileString(pathService.join(dir, EVENTS_FILE), "");
      const pad = "x".repeat(200);
      yield* fs.writeFileString(
        pathService.join(dir, OBSERVATIONS_FILE),
        Array.from({ length: 2000 }, (_, i) =>
          JSON.stringify({
            ts: "2026-10-09T06:08:42Z",
            source: "server",
            type: "request",
            sequence: i + 1,
            pad,
          }),
        ).join("\n") + "\n",
      );

      const pipeCmd = `set -o pipefail; ${JSON.stringify(process.execPath)} --no-install ${JSON.stringify(mainTs)} page observations ${JSON.stringify(dir)} | head -1`;
      const handle = yield* spawner.spawn(
        ChildProcess.make("bash", ["-c", pipeCmd], {
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
        }),
      );
      const [stdout, stderr, status] = yield* Effect.all(
        [
          collectStreamText(handle.stdout),
          collectStreamText(handle.stderr),
          handle.exitStatus,
        ],
        { concurrency: "unbounded" },
      );
      assert.strictEqual(status._tag, "Exited");
      if (status._tag === "Exited") {
        assert.strictEqual(Number(status.code), 0);
      }
      assert.strictEqual(stderr, "");
      assert.strictEqual(
        (JSON.parse(stdout.trim()) as Record<string, unknown>).sequence,
        1,
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "subprocess exits with signal status on SIGTERM, SIGINT, and SIGHUP while streaming backpressured stdout",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const mainTs = yield* getMainTs;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-obs-sig-" });
        yield* fs.writeFileString(pathService.join(dir, EVENTS_FILE), "");
        const pad = "x".repeat(200);
        yield* fs.writeFileString(
          pathService.join(dir, OBSERVATIONS_FILE),
          Array.from({ length: 5000 }, (_, i) =>
            JSON.stringify({
              ts: "2026-10-09T06:08:42Z",
              source: "server",
              type: "request",
              sequence: i + 1,
              pad,
            }),
          ).join("\n") + "\n",
        );

        for (const [sig, expectedCode] of [
          ["SIGTERM", 143],
          ["SIGINT", 130],
          ["SIGHUP", 129],
        ] as const) {
          const result = yield* Effect.scoped(
            Effect.gen(function* () {
              const handle = yield* spawner.spawn(
                ChildProcess.make(
                  process.execPath,
                  ["--no-install", mainTs, "page", "observations", dir],
                  { stdin: "ignore", stdout: "pipe", stderr: "pipe" },
                ),
              );
              const pull = yield* Stream.toPull(handle.stdout);
              yield* pull.pipe(
                Effect.timeoutOrElse({
                  duration: "10 seconds",
                  orElse: () =>
                    Effect.die(`timed out waiting for stdout before ${sig}`),
                }),
              );
              process.kill(Number(handle.pid), sig);
              const [stderr, status] = yield* Effect.all(
                [collectStreamText(handle.stderr), handle.exitStatus],
                { concurrency: "unbounded" },
              );
              return {
                exitCode: status._tag === "Exited" ? Number(status.code) : -1,
                stderr,
              };
            }),
          );
          assert.strictEqual(result.exitCode, expectedCode);
          assert.strictEqual(result.stderr, "");
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
