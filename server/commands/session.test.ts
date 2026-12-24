import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  ConfigProvider,
  Console,
  DateTime,
  Effect,
  FileSystem,
  Layer,
  Path,
  Stdio,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { CLAIM } from "../agents/claims";
import { CHANGES, CHANGES_SUFFIX } from "../agents/session-changes";
import {
  endHarnessInstance,
  ensureSession,
  openedSince,
  RUNTIME_SUFFIX,
  SESSION,
  SESSION_LOCK_SUFFIX,
  SESSION_RUNTIME,
  SESSION_SUFFIX,
  sessionLive,
  sessionRecord,
} from "../agents/sessions";
import { leafCommand } from "../main";
import { runLeafCommand } from "../platform/cli-presenter";
import { FileLock } from "../platform/file-lock";
import { ProcessInfo } from "../platform/process-info";
import { SignalExit } from "../platform/run-main";
import { canonicalPath, pluginRoot, recordName } from "../storage/files";
import { sessionKey, StateHome } from "../storage/state-home";

const SCRUBBED_HARNESS_ENV: Readonly<Record<string, undefined>> = {
  CLAUDE_CODE_SESSION_ID: undefined,
  CLAUDE_PID: undefined,
  CLAUDE_JOB_DIR: undefined,
  CLAUDE_CODE_HOST_SESSION_ID: undefined,
  CODEX_THREAD_ID: undefined,
  LEAF_SESSION_ID: undefined,
  PI_SESSION_ID: undefined,
  LEAF_PI_PID: undefined,
  ANTIGRAVITY_CONVERSATION_ID: undefined,
  ANTIGRAVITY_AGENT: undefined,
  ANTIGRAVITY_LS_ADDRESS: undefined,
  ANTIGRAVITY_CSRF_TOKEN: undefined,
  ANTIGRAVITY_AGENTAPI_EXE: undefined,
  ANTIGRAVITY_APP_DATA_DIR: undefined,
  LEAF_AGENT: undefined,
  SANDBOX_RUNTIME: undefined,
  CODEX_SANDBOX: undefined,
  CODEX_SANDBOX_NETWORK_DISABLED: undefined,
};

const makeUnitLayer = (env: Record<string, string | undefined>) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const stateLayer = StateHome.layer.pipe(Layer.provide(envLayer));
  return Layer.mergeAll(stateLayer, FileLock.layer, ProcessInfo.layer, envLayer);
};

const captureConsole = () => {
  const lines: Array<string> = [];
  const testConsole: Console.Console = Object.assign(Object.create(console), {
    log: (...args: ReadonlyArray<unknown>) => {
      lines.push(args.map(String).join(" "));
    },
  });
  return { lines, testConsole };
};

const collectText = (stream: Stream.Stream<Uint8Array, unknown>) =>
  stream.pipe(Stream.decodeText(), Stream.mkString);

const runSubprocess = (
  command: string,
  args: ReadonlyArray<string>,
  options: {
    readonly cwd?: string;
    readonly env?: Record<string, string | undefined>;
    readonly stdin?: string;
  } = {},
) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(command, args, {
        ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
        env: { ...SCRUBBED_HARNESS_ENV, ...options.env },
        extendEnv: true,
        stdin:
          options.stdin === undefined
            ? "ignore"
            : options.stdin.length === 0
              ? Stream.empty
              : Stream.make(new TextEncoder().encode(options.stdin)),
        stdout: "pipe",
        stderr: "pipe",
      }),
    );
    const [stdout, stderr, status] = yield* Effect.all(
      [collectText(handle.stdout), collectText(handle.stderr), handle.exitStatus],
      { concurrency: "unbounded" },
    );
    const exitCode = status._tag === "Exited" ? Number(status.code) : -1;
    return { exitCode, stdout, stderr };
  }).pipe(Effect.scoped);

const sessionRuntime = Effect.fnUntraced(function* (sessionId: string) {
  const home = yield* StateHome;
  return yield* SESSION_RUNTIME.read(home.sessionFile(sessionId, RUNTIME_SUFFIX));
});

const initGitRepo = (dir: string) =>
  Effect.gen(function* () {
    const res = yield* runSubprocess("git", ["init", "-q", dir]);
    assert.strictEqual(res.exitCode, 0, res.stderr);
  });

const sessionSuffixes = Effect.fnUntraced(function* (sessionId: string) {
  const fs = yield* FileSystem.FileSystem;
  const home = yield* StateHome;
  const key = sessionKey(sessionId);
  const names = yield* fs
    .readDirectory(home.sessionsHome)
    .pipe(Effect.orElseSucceed(() => [] as Array<string>));
  return names
    .filter((name) => {
      if (!name.startsWith(key)) return false;
      const sep = name[key.length];
      return sep === "." || sep === "@";
    })
    .map((name) => recordName(name).slice(key.length + 1))
    .sort();
});

const writeClaimWithLocator = Effect.fnUntraced(function* (
  pageDir: string,
  sessionId: string,
  generation: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const home = yield* StateHome;
  const canonical = yield* canonicalPath(pageDir);
  const payloadPath = home.claimPath(canonical);
  yield* CLAIM.write(payloadPath, {
    page: canonical,
    id: sessionId,
    generation,
    acquisition: `acq-${sessionId}`,
    harness: "claude-code",
    cwd: canonical,
  });
  const partition = home.sessionClaimsDir(sessionId);
  yield* fs.makeDirectory(partition, { recursive: true });
  const locator = pathService.join(
    partition,
    pathService.basename(CLAIM.file(payloadPath, pathService)),
  );
  yield* fs.remove(locator, { force: true });
  yield* fs.symlink(canonical, locator);
});

describe("sessions lifecycle, session-changes, session-end, and --root", () => {
  it.live(
    "ensureSession creates, reuses, enriches empty owner, rotates on owner change/end, and preserves chat transcript_path",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-sess-" });

        yield* Effect.gen(function* () {
          const home = yield* StateHome;

          const first = yield* ensureSession("s1", { pid: process.pid });
          assert.strictEqual(first.id, "s1");
          assert.strictEqual(first.revision, 1);
          assert.isNotNull(first.turn);
          assert.isNull(first.ended);
          assert.isNull(first.turn_closed);
          assert.isNotNull(first.turn_opened);
          assert.isFalse(first.provider);
          assert.deepStrictEqual(first.owner, { pid: process.pid });
          assert.isTrue(sessionLive(first));

          // Same live owner returns without rewriting.
          const same = yield* ensureSession("s1", { pid: process.pid });
          assert.deepStrictEqual(same, first);

          // Empty owner gets enriched in place on the same generation.
          const emptyPath = home.sessionFile("s-empty", SESSION_SUFFIX);
          yield* SESSION.write(emptyPath, {
            ...first,
            id: "s-empty",
            owner: {},
            revision: 1,
          });
          const enriched = yield* ensureSession("s-empty", { pid: process.pid });
          assert.strictEqual(enriched.generation, first.generation);
          assert.strictEqual(enriched.revision, 2);
          assert.deepStrictEqual(enriched.owner, { pid: process.pid });

          // Ended session rotates to a fresh generation.
          yield* endHarnessInstance("s1");
          const renewed = yield* ensureSession("s1", { pid: process.pid });
          assert.notStrictEqual(renewed.generation, first.generation);
          assert.strictEqual(renewed.revision, 1);

          // Desktop chat owner preserves transcript_path across new generations.
          yield* SESSION.write(home.sessionFile("cx-chat", SESSION_SUFFIX), {
            ...first,
            id: "cx-chat",
            ended: first.began,
            owner: { chat: true },
            transcript_path: "/codex/rollout-cx-chat.jsonl",
          });
          const chatNext = yield* ensureSession("cx-chat", { chat: true });
          assert.strictEqual(chatNext.transcript_path, "/codex/rollout-cx-chat.jsonl");
          assert.notStrictEqual(chatNext.generation, first.generation);
        }).pipe(Effect.provide(makeUnitLayer({ XDG_STATE_HOME: dir })));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "endHarnessInstance handles never-used, pid (held vs unheld + wait lease), non-pid suspension, app_server no-op, and endedAt resume guard",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-end-" });
        const pageDir = pathService.join(dir, "page-1");
        yield* fs.makeDirectory(pageDir);

        yield* Effect.gen(function* () {
          const home = yield* StateHome;
          const fileLock = yield* FileLock;

          // 1. Never-used session leaves no files and no lock.
          yield* endHarnessInstance("never-used");
          assert.deepStrictEqual(yield* sessionSuffixes("never-used"), []);

          // 2. Unheld pid session with an active wait lease keeps only the held lease, then drops all files once released.
          yield* ensureSession("released", { pid: process.pid });
          yield* SESSION_RUNTIME.write(home.sessionFile("released", RUNTIME_SUFFIX), {
            hooks: true,
            root: "/leaf/root",
          });
          yield* CHANGES.write(home.sessionFile("released", CHANGES_SUFFIX), {
            session: "released",
            worktrees: [],
            branches: [],
            seen: null,
          });
          const waitPath = home.sessionFile("released", "wait");
          yield* fileLock.withLock(waitPath, () =>
            Effect.gen(function* () {
              yield* endHarnessInstance("released");
              assert.deepStrictEqual(yield* sessionSuffixes("released"), ["wait"]);
            }),
          );
          yield* endHarnessInstance("released");
          assert.deepStrictEqual(yield* sessionSuffixes("released"), []);

          // 3. Held pid session keeps lifecycle + delivery.lock, drops runtime, marks ended & turn_closed.
          const holder = yield* ensureSession("holder", { pid: process.pid });
          yield* writeClaimWithLocator(pageDir, "holder", holder.generation);
          yield* SESSION_RUNTIME.write(home.sessionFile("holder", RUNTIME_SUFFIX), {
            hooks: true,
            root: "/leaf/root",
          });
          yield* endHarnessInstance("holder");
          assert.deepStrictEqual(yield* sessionSuffixes("holder"), [
            SESSION_LOCK_SUFFIX,
            SESSION_SUFFIX,
          ]);
          const endedHolder = yield* sessionRecord("holder");
          assert.isDefined(endedHolder);
          assert.isNotNull(endedHolder!.ended);
          assert.isNotNull(endedHolder!.turn_closed);
          assert.isUndefined(yield* sessionRuntime("holder"));

          // 4. Non-pid owner (job) suspends: closes turn, keeps lifecycle live, preserves runtime `root`, drops `hooks`.
          const suspended = yield* ensureSession("suspended", { job: "/tmp/job-1" });
          yield* SESSION_RUNTIME.write(home.sessionFile("suspended", RUNTIME_SUFFIX), {
            hooks: true,
            root: "/leaf/root",
          });
          yield* endHarnessInstance("suspended");
          const afterSuspend = yield* sessionRecord("suspended");
          assert.isDefined(afterSuspend);
          assert.strictEqual(afterSuspend!.generation, suspended.generation);
          assert.isNull(afterSuspend!.ended);
          assert.isNotNull(afterSuspend!.turn_closed);
          assert.deepStrictEqual(yield* sessionRuntime("suspended"), {
            root: "/leaf/root",
          });

          // Non-pid owner with runtime lacking `root` removes runtime file.
          yield* ensureSession("suspended-noroot", { chat: true });
          yield* SESSION_RUNTIME.write(
            home.sessionFile("suspended-noroot", RUNTIME_SUFFIX),
            { hooks: true },
          );
          yield* endHarnessInstance("suspended-noroot");
          assert.isUndefined(yield* sessionRuntime("suspended-noroot"));

          // 5. app_server owner is a total no-op.
          const hosted = yield* ensureSession("hosted", { app_server: process.pid });
          yield* SESSION_RUNTIME.write(home.sessionFile("hosted", RUNTIME_SUFFIX), {
            hooks: true,
            root: "/leaf/root",
          });
          yield* endHarnessInstance("hosted");
          assert.deepStrictEqual(yield* sessionRecord("hosted"), hosted);
          assert.deepStrictEqual(yield* sessionRuntime("hosted"), {
            hooks: true,
            root: "/leaf/root",
          });

          // 6. endedAt resume guard spares a session whose turn_opened > endedAt, ends when <= endedAt.
          const guarded = yield* ensureSession("guarded", { pid: process.pid });
          yield* writeClaimWithLocator(pageDir, "guarded", guarded.generation);
          const openedSec = Math.floor(
            DateTime.makeUnsafe(guarded.turn_opened!).epochMilliseconds / 1000,
          );
          assert.isTrue(openedSince(guarded, openedSec - 1));
          assert.isFalse(openedSince(guarded, openedSec + 1));

          yield* endHarnessInstance("guarded", openedSec - 1);
          assert.isTrue(sessionLive(yield* sessionRecord("guarded")));

          yield* endHarnessInstance("guarded", openedSec + 1);
          assert.isFalse(sessionLive(yield* sessionRecord("guarded")));
        }).pipe(Effect.provide(makeUnitLayer({ XDG_STATE_HOME: dir })));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "CLI layer: leaf --root, bare leaf help, session set path checks, and unlisted printsItself session-end",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-cli-sess-" });
        const envLayer = Layer.mergeAll(
          ConfigProvider.layer(ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: dir })),
          Layer.succeed(SignalExit, SignalExit.of({ setExitCode: () => Effect.void })),
        );

        const runCli = (args: ReadonlyArray<string>, stdinText?: string) =>
          Effect.gen(function* () {
            const out = captureConsole();
            const presenterStdout: Array<string> = [];
            const stderr: Array<string> = [];
            const base = runLeafCommand(leafCommand, args, {
              version: "0.0.0-test",
              writeStdout: (line) => Effect.sync(() => void presenterStdout.push(line)),
              writeStderr: (line) => Effect.sync(() => void stderr.push(line)),
            }).pipe(
              Effect.provideService(Console.Console, out.testConsole),
              Effect.provide(envLayer),
            );
            const result =
              stdinText !== undefined
                ? yield* base.pipe(
                    Effect.provide(
                      Stdio.layerTest({
                        stdin:
                          stdinText.length === 0
                            ? Stream.empty
                            : Stream.make(new TextEncoder().encode(stdinText)),
                      }),
                    ),
                  )
                : yield* base;
            return { result, stdout: [...presenterStdout, ...out.lines], stderr };
          });

        // leaf --root prints canonical pluginRoot; bare leaf prints help without listing session-end.
        const expectedRoot = yield* pluginRoot();
        const rootRun = yield* runCli(["--root"]);
        assert.strictEqual(rootRun.result.exitCode, 0);
        assert.deepStrictEqual(rootRun.stdout, [expectedRoot]);
        assert.deepStrictEqual(rootRun.stderr, []);

        const bareRun = yield* runCli([]);
        assert.strictEqual(bareRun.result.exitCode, 0);
        assert.include(bareRun.stdout.join("\n"), "session");
        assert.include(bareRun.stdout.join("\n"), "--root");
        assert.notInclude(bareRun.stdout.join("\n"), "session-end");

        // `leaf session set --help` explains replacement semantics (H2).
        const setHelp = yield* runCli(["session", "set", "--help"]);
        assert.strictEqual(setHelp.result.exitCode, 0);
        assert.include(
          setHelp.stdout.join("\n"),
          "The list is complete each time, and empty with no option.",
        );

        // Subcommand rejects --root.
        const badRoot = yield* runCli(["session", "list", "--root"]);
        assert.strictEqual(badRoot.result.exitCode, 2);
        assert.strictEqual(badRoot.stdout.length, 1);

        // session set rejects missing path and regular file with exit 2 JSON refusal on stdout.
        const missingWt = yield* runCli([
          "session",
          "set",
          "--worktree",
          pathService.join(dir, "no-such-dir"),
        ]);
        assert.strictEqual(missingWt.result.exitCode, 2);
        assert.include(
          String(
            (JSON.parse(missingWt.stdout[0]!) as Record<string, unknown>)["error"],
          ),
          "does not exist",
        );

        const regularFile = pathService.join(dir, "file.txt");
        yield* fs.writeFileString(regularFile, "hi");
        const fileWt = yield* runCli(["session", "set", "--worktree", regularFile]);
        assert.strictEqual(fileWt.result.exitCode, 2);
        assert.include(
          String((JSON.parse(fileWt.stdout[0]!) as Record<string, unknown>)["error"]),
          "not a directory",
        );

        // session-end: usage error routes to stderr, exit 2.
        const extraArg = yield* runCli(["session-end", "now"], "{}");
        assert.strictEqual(extraArg.result.exitCode, 2);
        assert.deepStrictEqual(extraArg.stdout, []);
        assert.strictEqual(extraArg.stderr.length, 1);
        assert.isString(
          (JSON.parse(extraArg.stderr[0]!) as Record<string, unknown>)["error"],
        );

        // session-end: malformed JSON and non-object JSON refuse cleanly on stderr with exit 1.
        for (const bad of ["{bad", "", "[]", "null", "42"]) {
          const res = yield* runCli(["session-end"], bad);
          assert.strictEqual(res.result.exitCode, 1, `input=${bad}`);
          assert.deepStrictEqual(res.stdout, []);
          assert.strictEqual(res.stderr.length, 1);
          const refusal = JSON.parse(res.stderr[0]!) as Record<string, unknown>;
          assert.include(
            String(refusal["error"]),
            "hook expects the harness's JSON payload on stdin",
          );
          assert.deepStrictEqual(refusal["findings"], []);
        }

        // session-end: non-SessionEnd payload and null session_id exit 0 silently.
        yield* ensureSession("keep-me", { pid: process.pid }).pipe(
          Effect.provide(makeUnitLayer({ XDG_STATE_HOME: dir })),
        );
        for (const payload of [
          { hook_event_name: "Stop", session_id: "keep-me" },
          { hook_event_name: "SessionEnd", session_id: null },
          {},
        ]) {
          const silentRes = yield* runCli(["session-end"], JSON.stringify(payload));
          assert.strictEqual(silentRes.result.exitCode, 0);
          assert.deepStrictEqual(silentRes.stdout, []);
          assert.deepStrictEqual(silentRes.stderr, []);
        }
        assert.isTrue(
          sessionLive(
            yield* sessionRecord("keep-me").pipe(
              Effect.provide(makeUnitLayer({ XDG_STATE_HOME: dir })),
            ),
          ),
        );

        // session-end: SessionEnd with --ended-at adds +1 second before resume guard.
        const pageDir = pathService.join(dir, "p1");
        yield* fs.makeDirectory(pageDir);
        const rec = yield* ensureSession("end-me", { pid: process.pid }).pipe(
          Effect.provide(makeUnitLayer({ XDG_STATE_HOME: dir })),
        );
        yield* writeClaimWithLocator(pageDir, "end-me", rec.generation).pipe(
          Effect.provide(makeUnitLayer({ XDG_STATE_HOME: dir })),
        );
        const openedSec = Math.floor(
          DateTime.makeUnsafe(rec.turn_opened!).epochMilliseconds / 1000,
        );

        const spared = yield* runCli(
          ["session-end", "--ended-at", String(openedSec - 2)],
          JSON.stringify({ hook_event_name: "SessionEnd", session_id: "end-me" }),
        );
        assert.strictEqual(spared.result.exitCode, 0);
        assert.isTrue(
          sessionLive(
            yield* sessionRecord("end-me").pipe(
              Effect.provide(makeUnitLayer({ XDG_STATE_HOME: dir })),
            ),
          ),
        );

        const ended = yield* runCli(
          ["session-end", "--ended-at", String(openedSec)],
          JSON.stringify({ hook_event_name: "SessionEnd", session_id: "end-me" }),
        );
        assert.strictEqual(ended.result.exitCode, 0);
        assert.isFalse(
          sessionLive(
            yield* sessionRecord("end-me").pipe(
              Effect.provide(makeUnitLayer({ XDG_STATE_HOME: dir })),
            ),
          ),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "differential parity: bun server/main.ts matches Python -m leaf on --root, session set/list, and session-end",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* pluginRoot();
        const pyBin = pathService.join(root, ".venv", "bin", "python");
        const mainTs = pathService.join(root, "server", "main.ts");

        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-diff-1e-" });
        const bunState = pathService.join(dir, "state-bun");
        const pyState = pathService.join(dir, "state-py");
        const sharedState = pathService.join(dir, "state-shared");
        const repo = yield* canonicalPath(pathService.join(dir, "repo"));
        const sub = pathService.join(repo, "sub");
        const other = yield* canonicalPath(pathService.join(dir, "other"));
        const outside = yield* canonicalPath(pathService.join(dir, "outside"));
        yield* fs.makeDirectory(outside);
        yield* initGitRepo(repo);
        yield* fs.makeDirectory(sub);
        yield* initGitRepo(other);

        // Create a linked git worktree (`.git` is a regular file, not a directory).
        const linked = yield* canonicalPath(pathService.join(dir, "linked-wt"));
        const commitRes = yield* runSubprocess(
          "git",
          [
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.com",
            "commit",
            "--allow-empty",
            "-m",
            "init",
          ],
          { cwd: repo },
        );
        assert.strictEqual(commitRes.exitCode, 0, commitRes.stderr);
        const wtRes = yield* runSubprocess(
          "git",
          ["worktree", "add", "-q", "-b", "feat", linked],
          { cwd: repo },
        );
        assert.strictEqual(wtRes.exitCode, 0, wtRes.stderr);

        const runBun = (
          args: ReadonlyArray<string>,
          opts: {
            readonly cwd?: string;
            readonly env?: Record<string, string | undefined>;
            readonly stdin?: string;
          } = {},
        ) => runSubprocess(process.execPath, ["--no-install", mainTs, ...args], opts);

        const runPy = (
          args: ReadonlyArray<string>,
          opts: {
            readonly cwd?: string;
            readonly env?: Record<string, string | undefined>;
            readonly stdin?: string;
          } = {},
        ) => runSubprocess(pyBin, ["-P", "-m", "leaf", ...args], opts);

        // 1. --root exact parity.
        const [bunRoot, pyRoot] = yield* Effect.all(
          [runBun(["--root"], { cwd: outside }), runPy(["--root"], { cwd: outside })],
          { concurrency: "unbounded" },
        );
        assert.strictEqual(bunRoot.exitCode, 0, bunRoot.stderr);
        assert.strictEqual(pyRoot.exitCode, 0, pyRoot.stderr);
        assert.strictEqual(bunRoot.stdout, pyRoot.stdout);
        assert.strictEqual(bunRoot.stdout.trim(), root);

        // 2. session set + session list exact parity (success, refusals, empty list).
        const harnessEnv = (state: string, session: string) => ({
          XDG_STATE_HOME: state,
          CLAUDE_CODE_SESSION_ID: session,
          CLAUDE_PID: String(process.pid),
        });

        const setArgs = [
          "session",
          "set",
          "--worktree",
          ".",
          "--worktree",
          other,
          "--worktree",
          repo,
          "--worktree",
          linked,
          "--branch",
          "cloud",
          "--branch",
          "cloud",
        ];
        const [bunSet, pySet] = yield* Effect.all(
          [
            runBun(setArgs, { cwd: sub, env: harnessEnv(bunState, "s1") }),
            runPy(setArgs, { cwd: sub, env: harnessEnv(pyState, "s1") }),
          ],
          { concurrency: "unbounded" },
        );
        assert.strictEqual(bunSet.exitCode, 0, bunSet.stderr + bunSet.stdout);
        assert.strictEqual(pySet.exitCode, 0, pySet.stderr + pySet.stdout);
        assert.deepStrictEqual(JSON.parse(bunSet.stdout), JSON.parse(pySet.stdout));
        assert.deepStrictEqual(JSON.parse(bunSet.stdout), {
          session: "s1",
          worktrees: [repo, other, linked],
          branches: [{ repository: pathService.join(repo, ".git"), branch: "cloud" }],
        });

        // Verify on-disk CHANGES@1 `seen` and unclaimed SESSION@69 lifecycle creation.
        yield* Effect.gen(function* () {
          const home = yield* StateHome;
          const stored = yield* CHANGES.read(home.sessionFile("s1", CHANGES_SUFFIX));
          assert.strictEqual(stored?.seen, repo);
          const lifecycle = yield* sessionRecord("s1");
          assert.isDefined(lifecycle);
          assert.deepStrictEqual(lifecycle!.owner, { pid: process.pid });
        }).pipe(Effect.provide(makeUnitLayer({ XDG_STATE_HOME: bunState })));

        // Held claim skips owner lookup (`CLAUDE_PID` omitted).
        const claimedPage = pathService.join(dir, "claimed-page");
        yield* fs.makeDirectory(claimedPage);
        yield* writeClaimWithLocator(claimedPage, "s-claimed", "gen-claimed").pipe(
          Effect.provide(makeUnitLayer({ XDG_STATE_HOME: bunState })),
        );
        const claimedSet = yield* runBun(["session", "set", "--worktree", other], {
          cwd: outside,
          env: {
            XDG_STATE_HOME: bunState,
            CLAUDE_CODE_SESSION_ID: "s-claimed",
          },
        });
        assert.strictEqual(
          claimedSet.exitCode,
          0,
          claimedSet.stderr + claimedSet.stdout,
        );
        assert.deepStrictEqual(JSON.parse(claimedSet.stdout), {
          session: "s-claimed",
          worktrees: [other],
          branches: [],
        });

        // Empty `leaf session set` clears the list while keeping the session's record.
        const [bunEmpty, pyEmpty] = yield* Effect.all(
          [
            runBun(["session", "set"], {
              cwd: outside,
              env: harnessEnv(bunState, "s1"),
            }),
            runPy(["session", "set"], {
              cwd: outside,
              env: harnessEnv(pyState, "s1"),
            }),
          ],
          { concurrency: "unbounded" },
        );
        assert.strictEqual(bunEmpty.exitCode, 0, bunEmpty.stderr);
        assert.strictEqual(pyEmpty.exitCode, 0, pyEmpty.stderr);
        assert.deepStrictEqual(JSON.parse(bunEmpty.stdout), {
          session: "s1",
          worktrees: [],
          branches: [],
        });
        assert.deepStrictEqual(JSON.parse(bunEmpty.stdout), JSON.parse(pyEmpty.stdout));

        const [bunList, pyList] = yield* Effect.all(
          [
            runBun(["session", "list"], { env: { XDG_STATE_HOME: bunState } }),
            runPy(["session", "list"], { env: { XDG_STATE_HOME: pyState } }),
          ],
          { concurrency: "unbounded" },
        );
        assert.strictEqual(bunList.exitCode, 0);
        assert.strictEqual(pyList.exitCode, 0);
        const bunListed = (
          JSON.parse(bunList.stdout) as {
            sessions: Array<{
              session: string;
              worktrees: Array<string>;
              branches: Array<unknown>;
            }>;
          }
        ).sessions.sort((a, b) => a.session.localeCompare(b.session));
        assert.deepStrictEqual(bunListed, [
          { session: "s-claimed", worktrees: [other], branches: [] },
          { session: "s1", worktrees: [], branches: [] },
        ]);
        assert.deepStrictEqual(JSON.parse(pyList.stdout), {
          sessions: [{ session: "s1", worktrees: [], branches: [] }],
        });

        // Refusal parity: outside harness, non-git worktree, and --branch outside git.
        const [bunNoHarness, pyNoHarness] = yield* Effect.all(
          [
            runBun(["session", "set"], { env: { XDG_STATE_HOME: bunState } }),
            runPy(["session", "set"], { env: { XDG_STATE_HOME: pyState } }),
          ],
          { concurrency: "unbounded" },
        );
        assert.strictEqual(bunNoHarness.exitCode, pyNoHarness.exitCode);
        assert.deepStrictEqual(
          JSON.parse(bunNoHarness.stdout),
          JSON.parse(pyNoHarness.stdout),
        );

        const [bunStray, pyStray] = yield* Effect.all(
          [
            runBun(["session", "set", "--worktree", outside], {
              env: harnessEnv(bunState, "s1"),
            }),
            runPy(["session", "set", "--worktree", outside], {
              env: harnessEnv(pyState, "s1"),
            }),
          ],
          { concurrency: "unbounded" },
        );
        assert.strictEqual(bunStray.exitCode, pyStray.exitCode);
        assert.deepStrictEqual(JSON.parse(bunStray.stdout), JSON.parse(pyStray.stdout));

        const [bunBranchOutside, pyBranchOutside] = yield* Effect.all(
          [
            runBun(["session", "set", "--branch", "main"], {
              cwd: outside,
              env: harnessEnv(bunState, "s1"),
            }),
            runPy(["session", "set", "--branch", "main"], {
              cwd: outside,
              env: harnessEnv(pyState, "s1"),
            }),
          ],
          { concurrency: "unbounded" },
        );
        assert.strictEqual(bunBranchOutside.exitCode, pyBranchOutside.exitCode);
        assert.strictEqual(bunBranchOutside.exitCode, 1);
        assert.deepStrictEqual(
          JSON.parse(bunBranchOutside.stdout),
          JSON.parse(pyBranchOutside.stdout),
        );

        // 3. Cross-runtime on-disk interoperability in one shared XDG_STATE_HOME:
        //    Bun writes s-bun, Python writes s-py, both read identical lists,
        //    then Bun session-end retires Python's session and Python session-end retires Bun's.
        const sharedBunSet = yield* runBun(["session", "set", "--worktree", repo], {
          cwd: repo,
          env: harnessEnv(sharedState, "s-bun"),
        });
        assert.strictEqual(sharedBunSet.exitCode, 0, sharedBunSet.stderr);
        const sharedPySet = yield* runPy(["session", "set", "--worktree", other], {
          cwd: other,
          env: harnessEnv(sharedState, "s-py"),
        });
        assert.strictEqual(sharedPySet.exitCode, 0, sharedPySet.stderr);

        const [sharedBunList, sharedPyList] = yield* Effect.all(
          [
            runBun(["session", "list"], { env: { XDG_STATE_HOME: sharedState } }),
            runPy(["session", "list"], { env: { XDG_STATE_HOME: sharedState } }),
          ],
          { concurrency: "unbounded" },
        );
        const sortSessions = (raw: string) =>
          (JSON.parse(raw) as { sessions: Array<{ session: string }> }).sessions.sort(
            (a, b) => a.session.localeCompare(b.session),
          );
        assert.deepStrictEqual(
          sortSessions(sharedBunList.stdout),
          sortSessions(sharedPyList.stdout),
        );
        assert.strictEqual(sortSessions(sharedBunList.stdout).length, 2);

        // Bun ends Python's unheld session -> removes Python's changes + lifecycle files.
        const bunEndPy = yield* runBun(["session-end"], {
          env: { XDG_STATE_HOME: sharedState },
          stdin: JSON.stringify({
            hook_event_name: "SessionEnd",
            session_id: "s-py",
          }),
        });
        assert.strictEqual(bunEndPy.exitCode, 0, bunEndPy.stderr);
        assert.strictEqual(bunEndPy.stdout, "");
        assert.strictEqual(bunEndPy.stderr, "");

        const afterBunEnd = yield* runPy(["session", "list"], {
          env: { XDG_STATE_HOME: sharedState },
        });
        assert.deepStrictEqual(JSON.parse(afterBunEnd.stdout), {
          sessions: [{ session: "s-bun", worktrees: [repo], branches: [] }],
        });

        // Python ends Bun's unheld session -> removes Bun's changes + lifecycle files.
        const pyEndBun = yield* runPy(["session-end"], {
          env: { XDG_STATE_HOME: sharedState },
          stdin: JSON.stringify({
            hook_event_name: "SessionEnd",
            session_id: "s-bun",
          }),
        });
        assert.strictEqual(pyEndBun.exitCode, 0, pyEndBun.stderr);

        const afterPyEnd = yield* runBun(["session", "list"], {
          env: { XDG_STATE_HOME: sharedState },
        });
        assert.deepStrictEqual(JSON.parse(afterPyEnd.stdout), { sessions: [] });

        // 4. session-end parity on non-pid job suspension, app_server no-op, held-claim pid end, and --ended-at resume guard.
        const pageDir = pathService.join(dir, "parity-page");
        yield* fs.makeDirectory(pageDir);
        const setupSessions = (stateDir: string) =>
          Effect.gen(function* () {
            const home = yield* StateHome;
            const job = yield* ensureSession("s-job", { job: "/tmp/job-parity" });
            yield* SESSION_RUNTIME.write(home.sessionFile("s-job", RUNTIME_SUFFIX), {
              hooks: true,
              root,
            });
            const hosted = yield* ensureSession("s-hosted", {
              app_server: process.pid,
            });
            yield* SESSION_RUNTIME.write(home.sessionFile("s-hosted", RUNTIME_SUFFIX), {
              hooks: true,
              root,
            });
            const held = yield* ensureSession("s-held", { pid: process.pid });
            yield* writeClaimWithLocator(pageDir, "s-held", held.generation);
            yield* SESSION_RUNTIME.write(home.sessionFile("s-held", RUNTIME_SUFFIX), {
              hooks: true,
              root,
            });
            return { job, hosted, held };
          }).pipe(Effect.provide(makeUnitLayer({ XDG_STATE_HOME: stateDir })));

        const [bunSeed, pySeed] = yield* Effect.all(
          [setupSessions(bunState), setupSessions(pyState)],
          { concurrency: "unbounded" },
        );
        const bunHeldSec = Math.floor(
          DateTime.makeUnsafe(bunSeed.held.turn_opened!).epochMilliseconds / 1000,
        );
        const pyHeldSec = Math.floor(
          DateTime.makeUnsafe(pySeed.held.turn_opened!).epochMilliseconds / 1000,
        );

        const endJobPayload = JSON.stringify({
          hook_event_name: "SessionEnd",
          session_id: "s-job",
        });
        const endHostedPayload = JSON.stringify({
          hook_event_name: "SessionEnd",
          session_id: "s-hosted",
        });
        const endHeldPayload = JSON.stringify({
          hook_event_name: "SessionEnd",
          session_id: "s-held",
        });

        const parityRuns = yield* Effect.all(
          [
            runBun(["session-end"], {
              env: { XDG_STATE_HOME: bunState },
              stdin: endJobPayload,
            }),
            runPy(["session-end"], {
              env: { XDG_STATE_HOME: pyState },
              stdin: endJobPayload,
            }),
            runBun(["session-end"], {
              env: { XDG_STATE_HOME: bunState },
              stdin: endHostedPayload,
            }),
            runPy(["session-end"], {
              env: { XDG_STATE_HOME: pyState },
              stdin: endHostedPayload,
            }),
            runBun(["session-end", "--ended-at", String(bunHeldSec - 2)], {
              env: { XDG_STATE_HOME: bunState },
              stdin: endHeldPayload,
            }),
            runPy(["session-end", "--ended-at", String(pyHeldSec - 2)], {
              env: { XDG_STATE_HOME: pyState },
              stdin: endHeldPayload,
            }),
          ],
          { concurrency: "unbounded" },
        );
        for (const run of parityRuns) {
          assert.strictEqual(run.exitCode, 0, run.stderr);
          assert.strictEqual(run.stdout, "");
          assert.strictEqual(run.stderr, "");
        }

        const inspectState = (stateDir: string) =>
          Effect.gen(function* () {
            const jobRec = yield* sessionRecord("s-job");
            const jobRt = yield* sessionRuntime("s-job");
            const hostedRec = yield* sessionRecord("s-hosted");
            const hostedRt = yield* sessionRuntime("s-hosted");
            const heldRec = yield* sessionRecord("s-held");
            return {
              jobLive: sessionLive(jobRec),
              jobTurnClosed: jobRec?.turn_closed !== null,
              jobRt,
              hostedLive: sessionLive(hostedRec),
              hostedTurnClosed: hostedRec?.turn_closed !== null,
              hostedRt,
              heldLive: sessionLive(heldRec),
            };
          }).pipe(Effect.provide(makeUnitLayer({ XDG_STATE_HOME: stateDir })));

        assert.deepStrictEqual(
          yield* inspectState(bunState),
          yield* inspectState(pyState),
        );
        const bunSummary = yield* inspectState(bunState);
        assert.isTrue(bunSummary.jobLive);
        assert.isTrue(bunSummary.jobTurnClosed);
        assert.deepStrictEqual(bunSummary.jobRt, { root });
        assert.isTrue(bunSummary.hostedLive);
        assert.isFalse(bunSummary.hostedTurnClosed);
        assert.deepStrictEqual(bunSummary.hostedRt, { hooks: true, root });
        assert.isTrue(bunSummary.heldLive);

        // Now end s-held at its opened second -> both Bun and Python mark ended, keep lifecycle, drop runtime.
        const [bunEndHeld, pyEndHeld] = yield* Effect.all(
          [
            runBun(["session-end", "--ended-at", String(bunHeldSec)], {
              env: { XDG_STATE_HOME: bunState },
              stdin: endHeldPayload,
            }),
            runPy(["session-end", "--ended-at", String(pyHeldSec)], {
              env: { XDG_STATE_HOME: pyState },
              stdin: endHeldPayload,
            }),
          ],
          { concurrency: "unbounded" },
        );
        assert.strictEqual(bunEndHeld.exitCode, 0);
        assert.strictEqual(pyEndHeld.exitCode, 0);

        const inspectHeldEnded = (stateDir: string) =>
          Effect.gen(function* () {
            const rec = yield* sessionRecord("s-held");
            const rt = yield* sessionRuntime("s-held");
            const suffixes = yield* sessionSuffixes("s-held");
            return {
              live: sessionLive(rec),
              turnClosed: rec?.turn_closed !== null,
              rt,
              suffixes,
            };
          }).pipe(Effect.provide(makeUnitLayer({ XDG_STATE_HOME: stateDir })));

        assert.deepStrictEqual(
          yield* inspectHeldEnded(bunState),
          yield* inspectHeldEnded(pyState),
        );
        assert.deepStrictEqual(yield* inspectHeldEnded(bunState), {
          live: false,
          turnClosed: true,
          rt: undefined,
          suffixes: [SESSION_LOCK_SUFFIX, SESSION_SUFFIX],
        });

        // 5. session-end malformed stdin refusal parity (exit 1, empty stdout, JSON on stderr).
        const [bunBadStdin, pyBadStdin] = yield* Effect.all(
          [
            runBun(["session-end"], {
              env: { XDG_STATE_HOME: bunState },
              stdin: "{bad",
            }),
            runPy(["session-end"], {
              env: { XDG_STATE_HOME: pyState },
              stdin: "{bad",
            }),
          ],
          { concurrency: "unbounded" },
        );
        assert.strictEqual(bunBadStdin.exitCode, pyBadStdin.exitCode);
        assert.strictEqual(bunBadStdin.stdout, "");
        assert.strictEqual(pyBadStdin.stdout, "");
        assert.include(
          String((JSON.parse(bunBadStdin.stderr) as Record<string, unknown>)["error"]),
          "hook expects the harness's JSON payload on stdin",
        );
        assert.include(
          String((JSON.parse(pyBadStdin.stderr) as Record<string, unknown>)["error"]),
          "hook expects the harness's JSON payload on stdin",
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    120_000,
  );
});
