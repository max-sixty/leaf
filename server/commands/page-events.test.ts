import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, FileSystem, Path, Queue, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { canonicalPath, EVENTS_FILE } from "../storage/files";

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

const spawnFollower = (args: ReadonlyArray<string>) =>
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
    const lineQueue = yield* Queue.unbounded<string>();
    yield* handle.stdout.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.filter((line) => line.length > 0),
      Stream.runForEach((line) => Queue.offer(lineQueue, line).pipe(Effect.asVoid)),
      Effect.forkScoped,
    );
    const stderrFiber = yield* Effect.forkScoped(collectStreamText(handle.stderr));
    return {
      pid: Number(handle.pid),
      nextEvent: Queue.take(lineQueue).pipe(
        Effect.timeoutOrElse({
          duration: "10 seconds",
          orElse: () => Effect.die("timed out waiting for follower event line"),
        }),
        Effect.map((line) => JSON.parse(line) as Record<string, unknown>),
      ),
      waitExit: Effect.gen(function* () {
        const status = yield* handle.exitStatus;
        const stderr = yield* Fiber.await(stderrFiber).pipe(
          Effect.map((exit) => (exit._tag === "Success" ? exit.value : "")),
        );
        return {
          exitCode: status._tag === "Exited" ? Number(status.code) : -1,
          stderr,
        };
      }),
    };
  });

const appendFromPython = (
  logPath: string,
  records: ReadonlyArray<Record<string, unknown>>,
) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const script = `
import fcntl, json, os, sys
log_path = sys.argv[1]
records = json.loads(sys.argv[2])
fd = os.open(log_path, os.O_RDWR)
try:
    fcntl.flock(fd, fcntl.LOCK_EX)
    try:
        end = os.lseek(fd, 0, os.SEEK_END)
        lines = []
        for rec in records:
            line = json.dumps(rec, ensure_ascii=False)
            for ch in "\\u2028\\u2029\\u0085":
                line = line.replace(ch, f"\\\\u{ord(ch):04x}")
            lines.append(line + "\\n")
        data = "".join(lines).encode("utf-8")
        written = 0
        while written < len(data):
            written += os.pwrite(fd, data[written:], end + written)
        os.fsync(fd)
    finally:
        fcntl.flock(fd, fcntl.LOCK_UN)
finally:
    os.close(fd)
`;
    const handle = yield* spawner.spawn(
      ChildProcess.make("python3", ["-c", script, logPath, JSON.stringify(records)], {
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      }),
    );
    const status = yield* handle.exitStatus;
    assert.strictEqual(status._tag, "Exited");
    if (status._tag === "Exited") {
      assert.strictEqual(Number(status.code), 0);
    }
  });

describe("commands/page-events (subprocess)", () => {
  it.live(
    "prints stored events in seq order, respects --after, accepts PAGE/index.html, and preserves unknown kinds/fields",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-ev-cli-" });
        const logPath = pathService.join(dir, EVENTS_FILE);
        yield* fs.writeFileString(
          logPath,
          [
            JSON.stringify({
              id: "e1",
              kind: "comment",
              author: "user",
              text: "first",
              context: { harness: "claude-code" },
            }),
            JSON.stringify({
              id: "e2",
              kind: "unknown-future-kind",
              author: "agent",
              extra_nested: { ok: true },
            }),
            JSON.stringify({
              id: "e3",
              kind: "reply",
              author: "agent",
              parent: "e1",
              text: "third",
            }),
          ].join("\n") + "\n",
        );

        // Full log via PAGE directory.
        const all = yield* runMainCli(["page", "events", dir]);
        assert.strictEqual(all.exitCode, 0);
        assert.strictEqual(all.stderr, "");
        const parsedAll = all.stdout
          .trim()
          .split("\n")
          .map((l) => JSON.parse(l) as Record<string, unknown>);
        assert.deepStrictEqual(
          parsedAll.map((e) => [e.seq, e.id]),
          [
            [1, "e1"],
            [2, "e2"],
            [3, "e3"],
          ],
        );
        assert.isFalse("context" in parsedAll[0]!);
        assert.strictEqual(parsedAll[1]!.kind, "unknown-future-kind");
        assert.deepStrictEqual(parsedAll[1]!.extra_nested, { ok: true });

        // --after 1 via PAGE/index.html.
        const after = yield* runMainCli([
          "page",
          "events",
          pathService.join(dir, "index.html"),
          "--after",
          "1",
        ]);
        assert.strictEqual(after.exitCode, 0);
        assert.strictEqual(after.stderr, "");
        const parsedAfter = after.stdout
          .trim()
          .split("\n")
          .map((l) => JSON.parse(l) as Record<string, unknown>);
        assert.deepStrictEqual(
          parsedAfter.map((e) => [e.seq, e.id]),
          [
            [2, "e2"],
            [3, "e3"],
          ],
        );

        // Invalid --after -1 prints JSON refusal to stderr (printsItself) and exits 2.
        const badAfter = yield* runMainCli(["page", "events", dir, "--after", "-1"]);
        assert.strictEqual(badAfter.exitCode, 2);
        assert.strictEqual(badAfter.stdout, "");
        const badRefusal = JSON.parse(badAfter.stderr.trim()) as Record<
          string,
          unknown
        >;
        assert.isString(badRefusal.error);
        assert.deepStrictEqual(badRefusal.findings, []);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "refuses uninitialized directories and stray symlinks on stderr with exit 1",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-ev-ref-" });

        const uninit = yield* runMainCli(["page", "events", dir]);
        assert.strictEqual(uninit.exitCode, 1);
        assert.strictEqual(uninit.stdout, "");
        const uninitJson = JSON.parse(uninit.stderr.trim()) as Record<string, unknown>;
        assert.include(String(uninitJson.error), "is not an initialized page");
        assert.deepStrictEqual(uninitJson.findings, []);

        // Stray symlink at events.jsonl is refused.
        const outside = pathService.join(dir, "outside.jsonl");
        yield* fs.writeFileString(outside, "");
        const pageWithLink = pathService.join(dir, "linked-page");
        yield* fs.makeDirectory(pageWithLink);
        yield* fs.symlink(outside, pathService.join(pageWithLink, EVENTS_FILE));

        const stray = yield* runMainCli(["page", "events", pageWithLink]);
        assert.strictEqual(stray.exitCode, 1);
        assert.strictEqual(stray.stdout, "");
        const strayJson = JSON.parse(stray.stderr.trim()) as Record<string, unknown>;
        assert.include(String(strayJson.error), "is a symbolic link");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "reports non-refusal failures (unreadable events.jsonl) to stderr and exits non-zero",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-ev-perm-" });
        const logPath = pathService.join(dir, EVENTS_FILE);
        yield* fs.writeFileString(
          logPath,
          `${JSON.stringify({ id: "e1", kind: "comment", text: "secret" })}\n`,
        );
        yield* fs.chmod(logPath, 0o000);

        const result = yield* runMainCli(["page", "events", dir]).pipe(
          Effect.ensuring(fs.chmod(logPath, 0o600).pipe(Effect.ignore)),
        );
        assert.notStrictEqual(result.exitCode, 0);
        assert.strictEqual(result.stdout, "");
        assert.isTrue(result.stderr.trim().length > 0);
        assert.include(result.stderr, "PermissionDenied");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "--follow streams live appends written by Python and exits 0 cleanly on SIGTERM and SIGINT",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-ev-follow-" });
        const logPath = pathService.join(dir, EVENTS_FILE);
        yield* fs.writeFileString(
          logPath,
          `${JSON.stringify({ id: "e1", kind: "comment", author: "user", text: "init" })}\n`,
        );

        // Start follower and read initial event.
        const follower = yield* spawnFollower(["page", "events", dir, "--follow"]);
        const ev1 = yield* follower.nextEvent;
        assert.strictEqual(ev1.seq, 1);
        assert.strictEqual(ev1.id, "e1");

        // Python appends two live events (including unknown kind + U+2028 line separator).
        yield* appendFromPython(logPath, [
          {
            id: "py1",
            kind: "comment",
            author: "user",
            text: "hello\u2028world",
          },
          {
            id: "py2",
            kind: "future-custom-kind",
            author: "agent",
            extra: 42,
          },
        ]);

        const ev2 = yield* follower.nextEvent;
        const ev3 = yield* follower.nextEvent;
        assert.strictEqual(ev2.seq, 2);
        assert.strictEqual(ev2.id, "py1");
        assert.strictEqual(ev2.text, "hello\u2028world");
        assert.strictEqual(ev3.seq, 3);
        assert.strictEqual(ev3.id, "py2");
        assert.strictEqual(ev3.kind, "future-custom-kind");
        assert.strictEqual(ev3.extra, 42);

        // SIGTERM exits 0 cleanly with empty stderr.
        process.kill(follower.pid, "SIGTERM");
        const termExit = yield* follower.waitExit;
        assert.strictEqual(termExit.exitCode, 0);
        assert.strictEqual(termExit.stderr, "");

        // Restart with --after 3, verify live event seq 4, and stop with SIGINT -> exit 0.
        const resumed = yield* spawnFollower([
          "page",
          "events",
          dir,
          "--follow",
          "--after",
          "3",
        ]);
        yield* appendFromPython(logPath, [
          { id: "py3", kind: "comment", author: "user", text: "after resume" },
        ]);
        const ev4 = yield* resumed.nextEvent;
        assert.strictEqual(ev4.seq, 4);
        assert.strictEqual(ev4.id, "py3");

        process.kill(resumed.pid, "SIGINT");
        const intExit = yield* resumed.waitExit;
        assert.strictEqual(intExit.exitCode, 0);
        assert.strictEqual(intExit.stderr, "");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "exits 0 quietly when stdout pipe closes (EPIPE) for both non-follow and --follow",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const mainTs = yield* getMainTs;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-ev-pipe-" });
        const logPath = pathService.join(dir, EVENTS_FILE);
        // Write 2,000 events (> pipe buffer) so writing after `head -1` hits EPIPE.
        const pad = "x".repeat(200);
        const lines =
          Array.from({ length: 2000 }, (_, i) =>
            JSON.stringify({ id: `e${i}`, kind: "comment", author: "user", text: pad }),
          ).join("\n") + "\n";
        yield* fs.writeFileString(logPath, lines);

        for (const followFlag of ["", "--follow"]) {
          const cmd = `set -o pipefail; ${JSON.stringify(process.execPath)} --no-install ${JSON.stringify(mainTs)} page events ${JSON.stringify(dir)} ${followFlag} | head -1`;
          const handle = yield* spawner.spawn(
            ChildProcess.make("bash", ["-c", cmd], {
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
          const first = JSON.parse(stdout.trim()) as Record<string, unknown>;
          assert.strictEqual(first.seq, 1);
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "--follow exits 1 with `<log> is gone` on removal, replacement, and truncation",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;

        for (const scenario of ["removed", "replaced", "truncated"] as const) {
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: `leaf-ev-${scenario}-`,
          });
          const canonicalDir = yield* canonicalPath(dir);
          const logPath = pathService.join(canonicalDir, EVENTS_FILE);
          const initialBytes =
            `${JSON.stringify({ id: "e1", kind: "comment", author: "user", text: "one" })}\n` +
            `${JSON.stringify({ id: "e2", kind: "comment", author: "user", text: "two" })}\n`;
          yield* fs.writeFileString(logPath, initialBytes);

          const follower = yield* spawnFollower(["page", "events", dir, "--follow"]);
          assert.strictEqual((yield* follower.nextEvent).seq, 1);
          assert.strictEqual((yield* follower.nextEvent).seq, 2);

          if (scenario === "removed") {
            yield* fs.remove(logPath);
          } else if (scenario === "replaced") {
            // Even a LARGER replacement file at a new inode must terminate the follower.
            const tmpReplacement = pathService.join(canonicalDir, "events.jsonl.new");
            yield* fs.writeFileString(tmpReplacement, initialBytes + initialBytes);
            yield* fs.rename(tmpReplacement, logPath);
          } else {
            // Truncate the same inode below what was already read.
            yield* fs.truncate(logPath, 5);
          }

          const result = yield* follower.waitExit;
          assert.strictEqual(result.exitCode, 1);
          const parsed = JSON.parse(result.stderr.trim()) as Record<string, unknown>;
          assert.deepStrictEqual(parsed, {
            error: `${logPath} is gone`,
            findings: [],
          });
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
