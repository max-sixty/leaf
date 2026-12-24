import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { OBSERVATIONS_ARCHIVE_DIR, OBSERVATIONS_FILE } from "../records/observations";
import { EVENTS_FILE } from "../storage/files";

const encoder = new TextEncoder();

const getMainTs = Path.Path.useSync((pathService) =>
  pathService.resolve(import.meta.dirname, "../main.ts"),
);

const collectStreamText = (stream: Stream.Stream<Uint8Array, unknown>) =>
  stream.pipe(
    Stream.decodeText(),
    Stream.runFold(
      () => "",
      (acc, chunk) => acc + chunk,
    ),
  );

const runMainCli = (args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const mainTs = yield* getMainTs;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(process.execPath, ["--no-install", mainTs, ...args], {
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
    const exitCode = status._tag === "Exited" ? Number(status.code) : -1;
    return { exitCode, stdout, stderr };
  });

const jsonl = (rows: ReadonlyArray<Record<string, unknown>>): string =>
  rows.map((row) => JSON.stringify(row)).join("\n") + "\n";

describe("commands/page-observations (subprocess)", () => {
  it.live(
    "prints merged gzip archives, live trace, and events.jsonl with context; filters by --tab, --since, --until, repeatable --type; accepts PAGE/index.html",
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

        // Gzipped archive holding an earlier client row (later retried in live file).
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
            // Retry of archived client click must be deduplicated.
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

        // Full query: merged chronologically, U+2028 escaped on wire, context preserved on event wrapper.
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

        // Filter by --tab, --since, --until (offset form), and PAGE/index.html.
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

        // Repeatable --type merges multiple requested types in chronological order.
        const repeated = yield* runMainCli([
          "page",
          "observations",
          dir,
          "--type",
          "event",
          "--type",
          "run_context",
        ]);
        assert.strictEqual(repeated.exitCode, 0);
        assert.strictEqual(repeated.stderr, "");
        const repeatedRows = repeated.stdout
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as Record<string, unknown>);
        assert.deepStrictEqual(
          repeatedRows.map((row) => row.type),
          ["event", "run_context", "event"],
        );

        // Unknown --type is not refused and prints empty stdout.
        const unknown = yield* runMainCli([
          "page",
          "observations",
          dir,
          "--type",
          "never_heard_of_it",
        ]);
        assert.strictEqual(unknown.exitCode, 0);
        assert.strictEqual(unknown.stdout, "");
        assert.strictEqual(unknown.stderr, "");

        // Freshly initialized page with only empty events.jsonl succeeds quietly.
        const emptyDir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-obs-empty-",
        });
        yield* fs.writeFileString(pathService.join(emptyDir, EVENTS_FILE), "");
        const empty = yield* runMainCli(["page", "observations", emptyDir]);
        assert.strictEqual(empty.exitCode, 0);
        assert.strictEqual(empty.stdout, "");
        assert.strictEqual(empty.stderr, "");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "refuses bad timestamps, --since >= --until, uninitialized pages, stray symlinks, and unknown flags on stderr",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-obs-ref-" });

        // Uninitialized directory -> exit 1 on stderr.
        const uninit = yield* runMainCli(["page", "observations", dir]);
        assert.strictEqual(uninit.exitCode, 1);
        assert.strictEqual(uninit.stdout, "");
        assert.include(
          String((JSON.parse(uninit.stderr.trim()) as Record<string, unknown>).error),
          "is not an initialized page",
        );

        // Initialize page.
        yield* fs.writeFileString(pathService.join(dir, EVENTS_FILE), "");

        // Missing timezone offset on --since -> exit 1 on stderr.
        const badSince = yield* runMainCli([
          "page",
          "observations",
          dir,
          "--since",
          "2026-10-09T06:08:42",
        ]);
        assert.strictEqual(badSince.exitCode, 1);
        assert.strictEqual(badSince.stdout, "");
        const badSinceJson = JSON.parse(badSince.stderr.trim()) as Record<
          string,
          unknown
        >;
        assert.include(String(badSinceJson.error), "timezone offset");
        assert.deepStrictEqual(badSinceJson.findings, []);

        // Impossible calendar date on --until -> exit 1 on stderr.
        const badUntil = yield* runMainCli([
          "page",
          "observations",
          dir,
          "--until",
          "2026-02-29T00:00:00Z",
        ]);
        assert.strictEqual(badUntil.exitCode, 1);
        assert.strictEqual(badUntil.stdout, "");
        assert.include(
          String((JSON.parse(badUntil.stderr.trim()) as Record<string, unknown>).error),
          "timezone offset",
        );

        // --since == --until (across timezone offsets) and --since > --until -> exit 1 on stderr.
        for (const [sinceArg, untilArg] of [
          ["2026-10-09T06:08:45Z", "2026-10-08T23:08:45-07:00"],
          ["2026-10-09T06:08:46Z", "2026-10-09T06:08:45Z"],
        ] as const) {
          const inverted = yield* runMainCli([
            "page",
            "observations",
            dir,
            "--since",
            sinceArg,
            "--until",
            untilArg,
          ]);
          assert.strictEqual(inverted.exitCode, 1);
          assert.strictEqual(inverted.stdout, "");
          assert.deepStrictEqual(JSON.parse(inverted.stderr.trim()), {
            error: "--since must precede --until",
            findings: [],
          });
        }

        // Unknown CLI flag -> exit 2 with usage on stderr (printsItself).
        const bogus = yield* runMainCli(["page", "observations", dir, "--bogus"]);
        assert.strictEqual(bogus.exitCode, 2);
        assert.strictEqual(bogus.stdout, "");
        const bogusJson = JSON.parse(bogus.stderr.trim()) as Record<string, unknown>;
        assert.include(String(bogusJson.error), "--bogus");
        assert.isString(bogusJson.usage);
        assert.deepStrictEqual(bogusJson.findings, []);

        // Stray symlink at observations.jsonl -> exit 1 on stderr.
        const outside = pathService.join(dir, "outside.jsonl");
        yield* fs.writeFileString(outside, "");
        const linkedPage = pathService.join(dir, "linked-page");
        yield* fs.makeDirectory(linkedPage);
        yield* fs.writeFileString(pathService.join(linkedPage, EVENTS_FILE), "");
        yield* fs.symlink(outside, pathService.join(linkedPage, OBSERVATIONS_FILE));

        const stray = yield* runMainCli(["page", "observations", linkedPage]);
        assert.strictEqual(stray.exitCode, 1);
        assert.strictEqual(stray.stdout, "");
        assert.include(
          String((JSON.parse(stray.stderr.trim()) as Record<string, unknown>).error),
          "is a symbolic link",
        );

        // Non-refusal I/O error (unreadable observations.jsonl) exits non-zero on stderr.
        const obsPath = pathService.join(dir, OBSERVATIONS_FILE);
        yield* fs.writeFileString(
          obsPath,
          jsonl([{ ts: "2026-10-09T06:08:42Z", source: "cli", type: "leaf_command" }]),
        );
        yield* fs.chmod(obsPath, 0o000);
        const perm = yield* runMainCli(["page", "observations", dir]).pipe(
          Effect.ensuring(fs.chmod(obsPath, 0o600).pipe(Effect.ignore)),
        );
        assert.notStrictEqual(perm.exitCode, 0);
        assert.strictEqual(perm.stdout, "");
        assert.include(perm.stderr, "PermissionDenied");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "exits 0 quietly on closed stdout (EPIPE) and exits 0 cleanly on SIGTERM and SIGINT",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const mainTs = yield* getMainTs;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-obs-sig-" });
        yield* fs.writeFileString(pathService.join(dir, EVENTS_FILE), "");

        // 5,000 rows (~1.2 MB) exceeds OS pipe buffers on macOS and Linux so both
        // EPIPE (`head -1`) and backpressured signal interruption trigger deterministically.
        const pad = "x".repeat(200);
        const rows =
          Array.from({ length: 5000 }, (_, i) =>
            JSON.stringify({
              ts: "2026-10-09T06:08:42Z",
              source: "server",
              type: "request",
              sequence: i + 1,
              pad,
            }),
          ).join("\n") + "\n";
        yield* fs.writeFileString(pathService.join(dir, OBSERVATIONS_FILE), rows);

        // EPIPE via `| head -1` under `set -o pipefail` exits 0 with empty stderr.
        const pipeCmd = `set -o pipefail; ${JSON.stringify(process.execPath)} --no-install ${JSON.stringify(mainTs)} page observations ${JSON.stringify(dir)} | head -1`;
        const pipeHandle = yield* spawner.spawn(
          ChildProcess.make("bash", ["-c", pipeCmd], {
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
          }),
        );
        const [pipeOut, pipeErr, pipeStatus] = yield* Effect.all(
          [
            collectStreamText(pipeHandle.stdout),
            collectStreamText(pipeHandle.stderr),
            pipeHandle.exitStatus,
          ],
          { concurrency: "unbounded" },
        );
        assert.strictEqual(pipeStatus._tag, "Exited");
        if (pipeStatus._tag === "Exited") {
          assert.strictEqual(Number(pipeStatus.code), 0);
        }
        assert.strictEqual(pipeErr, "");
        assert.strictEqual(
          (JSON.parse(pipeOut.trim()) as Record<string, unknown>).sequence,
          1,
        );

        // SIGTERM and SIGINT exit 0 with empty stderr while streaming backpressured stdout;
        // SIGHUP is not overridden and exits 128 + SIGHUP (129), proving the child is
        // genuinely stalled mid-stream when the signal arrives.
        for (const [sig, expectedCode] of [
          ["SIGTERM", 0],
          ["SIGINT", 0],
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
              // Pull only the first chunk and leave the pipe open so output backpressures
              // deterministically after SignalExit is registered and streaming begins.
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
