/**
 * Each harness's registration of Leaf's hooks: harness naming, Codex trust
 * statusMessage bounds, carrying-hook timeouts, Claude Code background watch
 * (`background-watch.ts`), SessionStart compact/resume/clear/fork wiring, Codex
 * async SessionEnd, `--if-claimed`, and Codex startup claiming without prompt.
 */
import { assert, it } from "@effect/vitest";
import {
  DateTime,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Path,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import antigravityManifest from "../../.antigravity-plugin/plugin.json";
import codexManifest from "../../.codex-plugin/plugin.json";
import { collectStreamText, runMainCliWithStdin } from "../commands/cli-test-helpers";
import { FileLock } from "../platform/file-lock";
import { writeFile } from "../platform/fs-test-helpers";
import {
  copyLauncher,
  type RegisteredHarness,
  registeredHook,
  REGISTRATIONS,
  runScrubbed,
  SCRUBBED_ENV,
  writeBunStub,
  writeStub,
} from "../platform/launcher-test-helpers";
import { SERVER_LOCK } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import { readEnv } from "../platform/util";
import { withPageTransaction } from "../records/transaction";
import { SERVICE, SERVICE_FILE } from "../serving/service-record";
import { launcher, pluginRoot } from "../storage/files";
import { Leases } from "../platform/leases";
import { StateHome } from "../storage/state-home";
import { Claims } from "./claims";
import { Harnesses } from "./harnesses/index";
import { HOOK_TIMEOUT_SECONDS } from "./harnesses/types";
import { Hooks } from "./hooks";
import { ANTIGRAVITY_ENDPOINT } from "./schemas";
import { Sessions } from "./sessions";
import {
  agentWorkspaceLayer,
  claimFromEnv,
  createPage,
  hookContext,
  makeAgentTestLayer,
  withEnv,
  Workspace,
} from "./test-helpers";
import { Wake } from "./wake";

/** The `leaf` arguments the synchronous registration for this event passes. */
const registeredArguments = (harness: RegisteredHarness, event: string) =>
  registeredHook(harness, event).command.split(" || ")[0]!.split(" ").slice(1);

/** Claude Code's one registration for a session's start from `source`, or its watch. */
const startHook = (source: string, watch = false) => {
  const hooks = REGISTRATIONS["claude-code"]
    ["SessionStart"]!.filter((group) => group.matcher === source)
    .flatMap((group) => group.hooks)
    .filter((hook) => Boolean(hook.asyncRewake) === watch);
  assert.strictEqual(hooks.length, 1, source);
  return hooks[0]!;
};

/** A page `session` holds inside the test's `Workspace`, plus env for child hooks. */
const heldPage = Effect.fn(function* (session: string, extra?: Record<string, string>) {
  const { dir, stateHome } = yield* Workspace;
  const page = yield* createPage(dir);
  const env = {
    XDG_STATE_HOME: stateHome,
    CLAUDE_CODE_SESSION_ID: session,
    CLAUDE_PID: String(process.pid),
    ...extra,
  };
  yield* claimFromEnv(page).pipe(withEnv(env));
  return { dir, page, env };
});

/** Have this test stand as the server that holds `page`. */
const serverHolds = Effect.fn(function* (page: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const lock = pathService.join(page, SERVER_LOCK);
  const serverId = "test-incarnation-1";
  yield* SERVICE.write(pathService.join(page, SERVICE_FILE), {
    page,
    host: "127.0.0.1",
    bind: "127.0.0.1",
    port: 1,
    enabled: true,
    lifetime: "persistent",
    runtime: {},
    serverId,
  });
  yield* fs.writeFileString(lock, serverId);
  yield* (yield* FileLock).acquire(lock);
});

const comment = (page: string, text: string) =>
  withPageTransaction(page, {}, (txn) =>
    txn.appendAdmitted({ kind: "comment", author: "user", revision: 1, text }),
  );

const holdsPage = (page: string) =>
  Claims.use((claims) => claims.read(page).pipe(Effect.flatMap(claims.isActive)));

const until = <E, R>(what: string, ready: Effect.Effect<boolean, E, R>) =>
  Effect.gen(function* () {
    while (!(yield* ready)) yield* Effect.sleep("20 millis");
  }).pipe(
    Effect.timeoutOrElse({
      duration: "30 seconds",
      orElse: () => Effect.die(`timed out waiting for ${what}`),
    }),
  );

const withHooks = it.layer(agentWorkspaceLayer({ prefix: "leaf-hook-registration-" }), {
  excludeTestServices: true,
  buildPerTest: true,
});

withHooks("agents/hook-registration", (it) => {
  // Codex shows the name after "Working (4s • esc to interrupt) · "; a longer one wraps in
  // an 80-column terminal once a turn has run ten minutes.
  it("Codex names each hook it asks the user to trust within 38 characters", () => {
    for (const [event, groups] of Object.entries(REGISTRATIONS.codex)) {
      for (const hook of groups.flatMap((group) => group.hooks)) {
        assert.match(hook.statusMessage ?? "", /^Leaf: .{0,32}$/, event);
      }
    }
  });

  it.effect("each harness registration names its harness", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      assert.strictEqual(codexManifest.hooks, "./hooks/codex.json");
      assert.strictEqual(antigravityManifest.name, "leaf");

      for (const [harness, events] of Object.entries(REGISTRATIONS)) {
        const hooks = Object.values(events).flatMap((groups) =>
          groups.flatMap((group) => group.hooks),
        );
        const named = hooks
          .map((hook) => hook.command.split(" "))
          .filter((words) => words.includes("hook"))
          .map((words) => words[words.indexOf("--harness") + 1]);
        assert.deepStrictEqual([...new Set(named)], [harness]);
        // Codex ignores `asyncRewake` and would wait on the background watch.
        assert.strictEqual(
          hooks.some((hook) => hook.asyncRewake),
          harness === "claude-code",
        );
      }

      const module = yield* fs.readFileString(
        `${yield* pluginRoot()}/hooks/claude-code.ts`,
      );
      const named = [...module.matchAll(/"--harness",\s*"([\w-]+)"/g)].map((m) => m[1]);
      assert.deepStrictEqual([...new Set(named)], ["claude-code"]);
    }),
  );

  it.effect("every carrying hook has the timeout Leaf counts on", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      for (const [harness, event] of [
        ["codex", "UserPromptSubmit"],
        ["codex", "Stop"],
        ["antigravity", "PreInvocation"],
        ["antigravity", "Stop"],
      ] as const) {
        assert.strictEqual(
          registeredHook(harness, event).timeout,
          HOOK_TIMEOUT_SECONDS,
        );
      }
      // Pi's extension and Claude Code's module run the hook themselves, and bound it with
      // their own copy.
      for (const runner of ["pi.ts", "claude-code.ts"]) {
        const text = yield* fs.readFileString(`${yield* pluginRoot()}/hooks/${runner}`);
        const bounds = [...text.matchAll(/^const HOOK_TIMEOUT_MS = ([\d_]+);?$/gm)];
        assert.deepStrictEqual(
          bounds.map((m) => Number(m[1]!.replaceAll("_", ""))),
          [HOOK_TIMEOUT_SECONDS * 1000],
          runner,
        );
      }
    }),
  );

  it.effect("the registered watch hook wakes the session", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const root = yield* pluginRoot();
      const { dir, env, page } = yield* heldPage("s1", {
        LEAF_DELIVERS: String(process.pid),
      });
      const watches = REGISTRATIONS["claude-code"]
        ["Stop"]!.flatMap((group) => group.hooks)
        .filter((hook) => hook.asyncRewake);
      assert.strictEqual(watches.length, 1);
      const watch = (extra?: Record<string, string>) =>
        runScrubbed("sh", ["-c", watches[0]!.command], {
          env: { ...env, CLAUDE_PLUGIN_ROOT: root, ...extra },
          stdin: JSON.stringify({ hook_event_name: "Stop", session_id: "s1" }),
        });
      const quiet = { exitCode: 0, stdout: "", stderr: "" };

      const sessions = yield* Sessions;
      yield* sessions.recordHookSeen("s1"); // Its harness runs Leaf's hooks.
      yield* serverHolds(page);
      yield* sessions.closeTurn("s1");

      yield* comment(page, "hi");
      const woke = yield* watch();
      assert.deepStrictEqual([woke.exitCode, woke.stdout], [2, ""], woke.stderr);
      assert.isTrue(woke.stderr.startsWith(`${page} has new input`), woke.stderr);

      // The turn that wake opened ends. The next quotes the user whole, past what a
      // pipe holds at once.
      yield* sessions.promptTurn("s1");
      yield* sessions.closeTurn("s1");
      const pasted = `${"seed ".repeat(40_000)}but not on Sunday`;
      yield* comment(page, pasted);
      const large = yield* watch();
      assert.strictEqual(large.exitCode, 2);
      assert.include(large.stderr, pasted);

      // Where Claude Code didn't load the module, or the module paused its launches,
      // nothing says that it delivers, and the watch stands down, as it does in a session
      // started inside one whose module does.
      for (const delivers of ["", "another process"]) {
        assert.deepStrictEqual(yield* watch({ LEAF_DELIVERS: delivers }), quiet);
      }

      // A failure in Leaf, even one that exits 2, is no wake.
      const broken = pathService.join(dir, "broken-plugin");
      yield* copyLauncher(broken, 'console.error("broken leaf"); process.exit(2);\n');
      for (const file of [
        "server/vendor/tsconfig.json",
        "hooks/scripts/background-watch.ts",
        "hooks/scripts/session-client.ts",
        "server/platform/detached-start.ts",
        "server/platform/env.ts",
        "server/platform/session-paths.ts",
      ]) {
        yield* writeFile(
          pathService.join(broken, file),
          yield* fs.readFileString(pathService.join(root, file)),
        );
      }
      const failed = yield* watch({ CLAUDE_PLUGIN_ROOT: broken });
      assert.deepStrictEqual([failed.exitCode, failed.stdout], [1, ""]);
      assert.match(failed.stderr, /^Leaf watch failed.*did not start/);

      // An install Claude Code deleted under a running session wakes nothing.
      assert.deepStrictEqual(
        yield* watch({ CLAUDE_PLUGIN_ROOT: pathService.join(dir, "deleted") }),
        quiet,
      );
    }),
  );

  it.effect(
    "the message that wakes a session says where nothing hands it its input",
    () =>
      Effect.gen(function* () {
        const { env, page } = yield* heldPage("cc-silent");
        const { record } = yield* comment(page, "hi");
        const line = withPageTransaction(page, {}, (txn) =>
          Wake.use((wake) => wake.inputLine(txn.pageDir, txn.events, [record])),
        );
        const compacted = Hooks.use((hooks) =>
          hooks.cmdHook(
            "claude-code",
            {
              hook_event_name: "SessionStart",
              source: "compact",
              session_id: "cc-silent",
            },
            { emit: () => Effect.void },
          ),
        );
        const waits = `\`leaf wait ${page}\` hands you`;
        assert.include(yield* line.pipe(withEnv(env)), waits);
        // A compaction's command hook runs without the module, and hands over nothing.
        yield* compacted.pipe(withEnv(env));
        assert.include(yield* line.pipe(withEnv(env)), waits);

        assert.include(
          yield* compacted.pipe(
            Effect.andThen(line),
            withEnv({ ...env, LEAF_DELIVERS: String(process.pid) }),
          ),
          "arrives with this message",
        );
      }),
  );

  // A message that Leaf sent the session in the watch's place would wait on a prompt in
  // a session that bypasses permissions, which may have no terminal to show it in.
  it.effect(
    "a resume takes the session up without holding its first reply, and hears the next comment",
    () =>
      Effect.gen(function* () {
        const { env, page } = yield* heldPage("s1");
        yield* serverHolds(page);
        yield* Sessions.use((sessions) => sessions.endSession("s1"));
        const root = yield* pluginRoot();
        const start = (hook: ReturnType<typeof startHook>) =>
          runScrubbed("sh", ["-c", hook.command], {
            env: {
              ...env,
              CLAUDE_CODE_SESSION_ID: undefined,
              CLAUDE_PLUGIN_ROOT: root,
            },
            stdin: JSON.stringify({
              hook_event_name: "SessionStart",
              source: "resume",
              session_id: "s1",
            }),
          });
        const watch = yield* start(startHook("resume", true)).pipe(Effect.forkChild);
        // The watch may look before the page is the session's again.
        const lease = (yield* StateHome).sessionLeasePath("s1", "wait");
        yield* until("the watch", (yield* Leases).leaseSpeaksHere(lease));
        const hook = startHook("resume");
        assert.isTrue(hook.async);
        const ran = yield* start(hook);
        assert.deepStrictEqual([ran.exitCode, ran.stdout], [0, ""], ran.stderr);
        assert.isTrue(yield* holdsPage(page));
        yield* comment(page, "hi");
        const woke = yield* Fiber.join(watch);
        assert.deepStrictEqual([woke.exitCode, woke.stdout], [2, ""], woke.stderr);
        assert.isTrue(woke.stderr.startsWith(`${page} has new input`), woke.stderr);
      }),
  );

  it.effect("a permission dialog waits for Leaf's answer, and takes it", () =>
    Effect.gen(function* () {
      const { env } = yield* heldPage("s1");
      const [hook, ...others] = REGISTRATIONS["claude-code"]
        ["PermissionRequest"]!.filter(({ matcher }) =>
          new RegExp(matcher!).test("Bash"),
        )
        .flatMap(({ hooks }) => hooks);
      assert.deepStrictEqual(others, []);
      assert.isNotTrue(hook!.async);
      const ran = yield* runScrubbed("sh", ["-c", hook!.command], {
        env: { ...env, CLAUDE_PLUGIN_ROOT: yield* pluginRoot() },
        stdin: JSON.stringify({
          hook_event_name: "PermissionRequest",
          session_id: "s1",
          permission_mode: "default",
          permission_suggestions: [{ type: "addRules" }],
          tool_name: "Bash",
          tool_input: { command: "leaf page list" },
        }),
      });
      assert.strictEqual(ran.exitCode, 0, ran.stderr);
      const { decision } = JSON.parse(ran.stdout).hookSpecificOutput;
      assert.strictEqual(decision.behavior, "allow");
      assert.include(JSON.stringify(decision.updatedPermissions), "leaf thread:*");
    }),
  );

  // Claude Code holds every fork's first reply until this hook returns, and its job's record
  // names the session a conversation was moved from only until then.
  it.effect(
    "a fork or a clear launches Leaf only where it leaves another session",
    () =>
      Effect.gen(function* () {
        const { dir, at } = yield* Workspace;
        const hook = startHook("clear|fork");
        assert.isNotTrue(hook.async);
        yield* writeStub(at("bin/leaf"), "echo ran");
        for (const [cleared, record, stdout] of [
          [undefined, undefined, ""],
          ["s1", undefined, "ran\n"],
          [undefined, { sessionId: "s2" }, ""],
          [undefined, { sessionId: "s2", movedFromSessionId: "s1" }, "ran\n"],
        ] as const) {
          if (record !== undefined) {
            yield* writeFile(at("state.json"), JSON.stringify(record, null, 2));
          }
          const ran = yield* runScrubbed("sh", ["-c", hook.command], {
            env: {
              CLAUDE_PLUGIN_ROOT: dir,
              CLAUDE_JOB_DIR: record === undefined ? undefined : dir,
              LEAF_CLEARED: cleared,
            },
            stdin: "{}",
          });
          assert.deepStrictEqual([ran.exitCode, ran.stdout], [0, stdout], ran.stderr);
        }
      }),
  );

  it.effect("a compaction tells the agent what to reread", () =>
    Effect.gen(function* () {
      const { env, page } = yield* heldPage("s1");
      const ran = yield* runScrubbed("sh", ["-c", startHook("compact").command], {
        env: {
          ...env,
          CLAUDE_CODE_SESSION_ID: undefined,
          CLAUDE_PLUGIN_ROOT: yield* pluginRoot(),
        },
        stdin: JSON.stringify({
          hook_event_name: "SessionStart",
          source: "compact",
          session_id: "s1",
        }),
      });
      assert.strictEqual(ran.exitCode, 0, ran.stderr);
      const told = hookContext(ran.stdout);
      assert.include(told, page);
      assert.include(told, "reread");
    }),
  );

  it.effect("cancelling the background registration never wakes the session", () =>
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const home = yield* StateHome;
      const { env } = yield* heldPage("s1", { LEAF_DELIVERS: String(process.pid) });
      const watching = yield* spawner.spawn(
        ChildProcess.make(
          yield* launcher(),
          ["_watch-rewake", "hook", "--harness", "claude-code", "--watch"],
          {
            env: { ...SCRUBBED_ENV, ...env },
            extendEnv: true,
            stdin: Stream.make('{"hook_event_name": "Stop", "session_id": "s1"}').pipe(
              Stream.encodeText,
            ),
          },
        ),
      );
      const watched = (yield* Leases).leaseSpeaksHere(
        home.sessionLeasePath("s1", "wait"),
      );
      yield* until("the watch", watched);
      process.kill(Number(watching.pid), "SIGTERM");
      assert.deepStrictEqual(
        [
          Number(yield* watching.exitCode),
          yield* collectStreamText(watching.stdout),
          yield* collectStreamText(watching.stderr),
        ],
        [0, "", ""],
      );
      yield* until(
        "the watch to end with its client",
        Effect.map(watched, (held) => !held),
      );
    }),
  );

  it.effect("registered hook failures remain nonblocking and visible", () =>
    Effect.gen(function* () {
      const { stateHome, fs } = yield* Workspace;
      const root = yield* pluginRoot();
      yield* fs.makeDirectory(`${stateHome}/leaf`, { recursive: true });
      for (const harness of ["codex", "antigravity"] as const) {
        const command = registeredHook(harness, "Stop").command;
        const crashed = yield* runScrubbed("/bin/sh", ["-c", command], {
          cwd: root,
          env: { XDG_STATE_HOME: stateHome, PLUGIN_ROOT: root },
          stdin: "not a hook payload",
        });
        assert.deepStrictEqual([crashed.exitCode, crashed.stdout], [1, ""], harness);
        assert.include(crashed.stderr, "hook expects", harness);
      }
    }),
  );

  it.effect("every registered hook runs through Bun without Python or uv", () =>
    Effect.gen(function* () {
      const { at, fs } = yield* Workspace;
      const project = at("plugin");
      yield* copyLauncher(project);
      yield* fs.makeDirectory(at("state/leaf"), { recursive: true });
      yield* writeBunStub(
        at("tools/bun"),
        `printf '%s\\n' "$@" > "${at("arguments")}"\n/bin/cat > "${at("input")}"`,
      );
      for (const other of ["python3", "uv"]) {
        yield* writeStub(at(`tools/${other}`), `touch "${at("other-ran")}"\nexit 99`);
      }

      for (const [harness, event] of [
        ["codex", "SessionStart"],
        ["codex", "Stop"],
        ["codex", "UserPromptSubmit"],
        ["codex", "PostToolUse"],
        ["codex", "Interrupt"],
        ["antigravity", "PreInvocation"],
        ["antigravity", "Stop"],
      ] as const) {
        const which = `${harness}:${event}`;
        const payload = JSON.stringify({
          hook_event_name: event,
          session_id: which,
        });
        assert.deepStrictEqual(
          yield* runScrubbed(
            "/bin/sh",
            ["-c", registeredHook(harness, event).command],
            {
              cwd: project,
              env: {
                PATH: `${at("tools")}:/usr/bin:/bin`,
                XDG_STATE_HOME: at("state"),
                PLUGIN_ROOT: project,
              },
              stdin: payload,
            },
          ),
          { exitCode: 0, stdout: "", stderr: "" },
          which,
        );
        assert.deepStrictEqual(
          (yield* fs.readFileString(at("arguments"))).trimEnd().split("\n"),
          [
            "--no-install",
            "--no-env-file",
            "--config=/dev/null",
            `--tsconfig-override=${project}/server/vendor/tsconfig.json`,
            `${project}/server/platform/start.js`,
            ...registeredArguments(harness, event),
          ],
          which,
        );
        assert.strictEqual(yield* fs.readFileString(at("input")), payload);
      }
      assert.isFalse(yield* fs.exists(at("other-ran")));
    }),
  );

  // Codex stops a session's end hook after 3 seconds, and a busy machine can take longer to
  // start Leaf. Here a slow bun holds Leaf back until the hook has returned and closed its
  // output, which Codex waits for too.
  it.effect("a Codex session ends however slowly Leaf starts", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const { dir, env, page } = yield* heldPage("s1");
      const returned = pathService.join(dir, "returned");
      yield* writeStub(
        pathService.join(dir, "slow/bun"),
        `case "$*" in --version | *"--print Bun.version") ;; *)\n` +
          `while [ ! -e "${returned}" ]; do sleep 0.05; done ;; esac\n` +
          `exec "${process.execPath}" "$@"`,
      );
      assert.isTrue(yield* holdsPage(page));
      const command = registeredHook("codex", "SessionEnd").command;
      assert.deepStrictEqual(
        yield* runScrubbed("/bin/sh", ["-c", command], {
          env: {
            XDG_STATE_HOME: env.XDG_STATE_HOME,
            PATH: `${pathService.join(dir, "slow")}:${yield* readEnv("PATH")}`,
            PLUGIN_ROOT: yield* pluginRoot(),
          },
          stdin: JSON.stringify({
            hook_event_name: "SessionEnd",
            session_id: "s1",
          }),
        }),
        { exitCode: 0, stdout: "", stderr: "" },
      );
      yield* fs.writeFileString(returned, "");
      yield* until(
        "the Codex session to end",
        holdsPage(page).pipe(Effect.map((holds) => !holds)),
      );
    }),
  );

  it.effect("Codex's tool hook leaves a session that holds no page untouched", () =>
    Effect.gen(function* () {
      const { env } = yield* heldPage("holder");
      /** Whether Codex's hook for `event`, which says nothing, ran in full. */
      const ranInFull = Effect.fn(function* (event: string, session: string) {
        const ran = yield* runMainCliWithStdin(
          registeredArguments("codex", event),
          JSON.stringify({ hook_event_name: event, session_id: session }),
          { env: { ...SCRUBBED_ENV, XDG_STATE_HOME: env.XDG_STATE_HOME } },
        );
        assert.deepStrictEqual([ran.exitCode, ran.stdout], [0, ""], ran.stderr);
        const state = yield* (yield* Sessions).readState(session);
        return state?.hooksRan === true;
      });
      assert.isFalse(yield* ranInFull("PostToolUse", "another-session"));
      assert.isTrue(yield* ranInFull("PostToolUse", "holder"));
      assert.isTrue(yield* ranInFull("Stop", "another-session"));
    }),
  );

  it.effect.each(["codex", "pi"] as const)(
    "%s's hooks keep the turn of a session that holds no page, and whether it was cut short",
    (harness) =>
      Effect.gen(function* () {
        const session = "holds-nothing";
        const hooks = yield* Hooks;
        const sessions = yield* Sessions;
        for (const [event, turn, kind, cut] of [
          ["UserPromptSubmit", "turn-1", "open"],
          ["PostToolUse", "turn-1", "open"],
          ["Stop", "turn-1", "closed"],
          ["UserPromptSubmit", "turn-2", "open"],
          ["Interrupt", "turn-2", "closed", true],
        ] as const) {
          yield* hooks.cmdHook(harness, {
            hook_event_name: event,
            session_id: session,
            turn_id: turn,
          });
          const { turn: kept } = (yield* sessions.readLifecycle(session))!;
          assert.deepInclude(kept, { kind, id: turn }, event);
          assert.strictEqual("cut" in kept, cut === true, event);
        }
      }),
  );

  // A dispatched desktop chat begins with tool input, not a user prompt. Only a native
  // transcript naming this chat can establish the first page's owner.
  it.effect("Codex startup can claim its first page without a prompt", () =>
    Effect.gen(function* () {
      const { at, path: pathService } = yield* Workspace;
      const sid = "dispatched-chat";
      const codex = { name: "codex", session: sid, agent: "Codex" } as const;
      const openedAt = "2026-11-30T12:00:00.000Z";
      const appServer = Layer.mock(ProcessInfo)({
        pidAlive: () => Effect.succeed(true),
        processInfo: () => Effect.succeed({ ppid: 1, name: "codex" }),
        ancestry: () => Effect.succeed([{ pid: 123, name: "codex" }]),
        processArgv: () => Effect.succeed(["codex", "app-server"]),
      });

      for (const [index, [native, started]] of (
        [
          [sid, true],
          [sid, false],
          ["another-chat", true],
        ] as const
      ).entries()) {
        const dir = at(`case-${index}`);
        const page = yield* createPage(dir);
        const transcript = pathService.join(dir, "native.jsonl");
        const lines = [
          { type: "session_meta", payload: { id: native } },
          {
            type: "event_msg",
            timestamp: openedAt,
            payload: { type: "task_started", turn_id: "first-turn" },
          },
        ].slice(0, started ? 2 : 1);
        yield* writeFile(
          transcript,
          lines.map((line) => `${JSON.stringify(line)}\n`).join(""),
        );

        yield* Effect.gen(function* () {
          const sessions = yield* Sessions;
          const claims = yield* Claims;
          assert.isNull(yield* sessions.readLifecycle(sid));
          for (const group of REGISTRATIONS.codex["SessionStart"]!) {
            if (!new RegExp(group.matcher ?? "").test("startup")) continue;
            yield* (yield* Hooks).cmdHook(
              "codex",
              {
                hook_event_name: "SessionStart",
                source: "startup",
                session_id: sid,
                transcript_path: transcript,
              },
              { emit: () => Effect.void },
            );
          }

          if (native !== sid) {
            assert.isNull(yield* sessions.readLifecycle(sid));
            const refused = yield* Effect.flip((yield* Harnesses).owner(codex));
            assert.strictEqual(refused._tag, "RefusedError");
            assert.include(refused.message, "validated native transcript");
            return;
          }
          yield* claims.publish(page, yield* claims.prepare(codex, page, dir));
          assert.isTrue(yield* holdsPage(page));
          const { transcriptPath, turn } = (yield* sessions.readLifecycle(sid))!;
          assert.strictEqual(transcriptPath, transcript);
          if (started) {
            assert.deepInclude(turn, {
              kind: "open",
              id: "first-turn",
              openedAt: DateTime.makeUnsafe(openedAt),
            });
          } else {
            assert.strictEqual(turn.kind, "unstarted");
          }
        }).pipe(
          Effect.provide(
            Layer.fresh(
              makeAgentTestLayer(
                {
                  XDG_STATE_HOME: pathService.join(dir, "state"),
                  CODEX_HOME: pathService.join(dir, "codex"),
                },
                { proc: appServer },
              ),
            ),
          ),
        );
      }
    }),
  );

  it.effect("a pages follower follows until its harness ends it", () =>
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const { env } = yield* heldPage("s1");
      const follower = yield* spawner.spawn(
        ChildProcess.make(
          yield* launcher(),
          ["hook", "--harness", "claude-code", "--if-claimed", "--pages"],
          {
            env: { ...SCRUBBED_ENV, ...env },
            extendEnv: true,
            stdin: Stream.make('{"hook_event_name": "Pages", "session_id": "s1"}').pipe(
              Stream.encodeText,
            ),
          },
        ),
      );
      // The claimed page has no server, so the follower lists nothing and goes on following.
      const listed = yield* follower.stdout.pipe(
        Stream.decodeText(),
        Stream.splitLines,
        Stream.runHead,
        Effect.timeout("15 seconds"),
      );
      assert.deepStrictEqual(JSON.parse(Option.getOrThrow(listed)).pages, []);
      assert.isTrue(yield* follower.isRunning);
      process.kill(Number(follower.pid), "SIGTERM");
      assert.deepStrictEqual(yield* follower.exitStatus, {
        _tag: "Signaled",
        signal: "SIGTERM",
      });
    }),
  );

  it.effect("Antigravity's hooks say nothing and write no state until a claim", () =>
    Effect.gen(function* () {
      const { dir, stateHome, fs } = yield* Workspace;
      const page = yield* createPage(dir);
      const env = { XDG_STATE_HOME: stateHome };
      // The launcher runs no hook on a machine with no state home.
      yield* fs.makeDirectory(`${stateHome}/leaf`, { recursive: true });
      const leaf = yield* launcher();
      const says = Effect.fnUntraced(function* (event: string, session: string) {
        const ran = yield* runScrubbed(
          leaf,
          ["hook", "--harness", "antigravity", "--if-claimed"],
          {
            env,
            stdin: JSON.stringify({ hookEventName: event, conversationId: session }),
          },
        );
        assert.deepStrictEqual(ran, { exitCode: 0, stdout: "", stderr: "" });
      });
      yield* says("PreInvocation", "unclaimed");
      yield* says("Stop", "unclaimed");

      const sessions = yield* Sessions;
      const home = yield* StateHome;
      assert.isNull(yield* sessions.readState("unclaimed"));
      assert.isNull(yield* sessions.readLifecycle("unclaimed"));

      yield* sessions.ensure("claimed", { kind: "antigravity", pid: process.pid });
      yield* ANTIGRAVITY_ENDPOINT.write(home.antigravityEndpointPath(process.pid), {
        pid: process.pid,
        address: "127.0.0.1:1",
        token: "",
      });
      yield* claimFromEnv(page).pipe(
        withEnv({
          ...env,
          ANTIGRAVITY_CONVERSATION_ID: "claimed",
          ANTIGRAVITY_LS_ADDRESS: "127.0.0.1:1",
        }),
      );
      assert.isUndefined((yield* sessions.readState("claimed"))?.hooksRan);
      yield* says("PreInvocation", "claimed");
      assert.isTrue((yield* sessions.readState("claimed"))?.hooksRan);
    }),
  );
});
