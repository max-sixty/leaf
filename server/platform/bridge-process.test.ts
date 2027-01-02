/**
 * End-to-end process tests for Claude Code's sandbox bridge through `bin/leaf`:
 * macOS `sandbox-exec` Seatbelt isolation, stdin/stdout/stderr separation,
 * the user's yes, dropped proxy connections executing at most once, stdin that never ends, and another
 * version's bridge already running.
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, type Path, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { type AddressInfo, connect, createServer, type Server } from "node:net";
import { Claims } from "../agents/claims";
import { collectStreamText } from "../commands/cli-test-helpers";
import { readEvents } from "../records/events";
import {
  activatedPage,
  agentsLayer,
  inDirectory,
} from "../serving/serving-test-helpers";
import { launcher } from "../storage/files";
import { FileLock } from "./file-lock";
import { runScrubbed, SCRUBBED_ENV } from "./launcher-test-helpers";
import { readLeaseRecord } from "./leases";

/**
 * A sandboxed Claude Code session, on a machine whose user has allowed the bridge, whose
 * hook before a `leaf` command left one running, which ends with the test.
 */
const bridged = Effect.fn("test.bridged")(function* (given: {
  readonly XDG_STATE_HOME: string;
}) {
  const state = {
    ...given,
    XDG_CONFIG_HOME: `${given.XDG_STATE_HOME}/config`,
    CLAUDE_CONFIG_DIR: `${given.XDG_STATE_HOME}/claude`,
  };
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const leafHome = `${state.XDG_STATE_HOME}/leaf`;
  yield* fs.makeDirectory(leafHome, { recursive: true });
  const leaf = yield* launcher();
  const allowed = yield* runScrubbed(leaf, ["sandbox", "allow"], { env: state });
  assert.strictEqual(allowed.exitCode, 0, allowed.stderr);
  const session = {
    ...state,
    CLAUDE_CODE_SESSION_ID: "bridged",
    CLAUDE_PID: String(process.pid),
    HTTP_PROXY: undefined,
    http_proxy: undefined,
  };
  const started = yield* runScrubbed(leaf, ["hook", "--harness", "claude-code"], {
    env: session,
    stdin: JSON.stringify({
      hook_event_name: "PreToolUse",
      session_id: "bridged",
      tool_name: "Bash",
      tool_input: { command: "leaf page claim page" },
    }),
  });
  assert.strictEqual(started.exitCode, 0, started.stderr);
  const bridge = yield* readLeaseRecord(`${leafHome}/bridge/claude-code.lease`);
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      if (typeof bridge?.["pid"] === "number") process.kill(bridge["pid"], "SIGTERM");
    }),
  );

  const env = { ...session, SANDBOX_RUNTIME: "1" };
  /** Run a command on a stdin that never ends: a socket, as Claude Code's is. */
  const runHeldOpen = Effect.fnUntraced(function* (args: ReadonlyArray<string>) {
    const child = yield* spawner.spawn(
      ChildProcess.make(leaf, args, {
        env: { ...SCRUBBED_ENV, ...env },
        extendEnv: true,
        stdin: Stream.never,
      }),
    );
    const stdout = yield* collectStreamText(child.stdout);
    return { exitCode: Number(yield* child.exitCode), stdout };
  }, Effect.timeout("15 seconds"));
  return { env, leaf, port: Number(bridge?.["port"]), runHeldOpen };
});

describe("platform/bridge-process (end-to-end bin/leaf through SandboxBridge)", () => {
  it.live.skipIf(process.platform !== "darwin")(
    "a sandboxed command runs outside the sandbox through the bridge",
    () =>
      inDirectory(agentsLayer, (dir, state) =>
        Effect.gen(function* () {
          const pageDir = yield* activatedPage(dir);
          const { env, leaf } = yield* bridged(state);
          const profile = `(version 1)(allow default)(deny file-write* (subpath "${state.XDG_STATE_HOME}"))`;
          const claimed = yield* runScrubbed(
            "sandbox-exec",
            ["-p", profile, leaf, "page", "claim", pageDir],
            { env },
          );
          assert.strictEqual(claimed.exitCode, 0, claimed.stderr || claimed.stdout);
          const holder = yield* Claims.use((claims) => claims.read(pageDir));
          assert.strictEqual(holder?.claim.id, "bridged");
        }),
      ),
  );

  it.live(
    "a sandboxed command names the line that allows it until the user types it",
    () =>
      inDirectory(agentsLayer, (_dir, state) =>
        Effect.gen(function* () {
          const { env, leaf } = yield* bridged(state);
          const version = runScrubbed(leaf, ["--version"], { env });
          assert.strictEqual((yield* version).exitCode, 0);
          const takenBack = yield* runScrubbed(leaf, ["sandbox", "disallow"], { env });
          assert.strictEqual(takenBack.exitCode, 0, takenBack.stderr);
          const refused = yield* version;
          assert.deepStrictEqual([refused.exitCode, refused.stdout], [1, ""]);
          assert.include(refused.stderr, "\n  ! leaf sandbox allow\n");
          // The bridge carries out no yes sent from inside the sandbox.
          const forged = yield* runScrubbed(leaf, ["sandbox", "allow"], { env });
          assert.strictEqual(forged.exitCode, 1);
          assert.strictEqual((yield* version).exitCode, 1);
        }),
      ),
  );

  it.live("the yes is enough on a machine where Leaf has never run", () =>
    inDirectory(agentsLayer, (dir) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const env = {
          XDG_STATE_HOME: `${dir}/unmade/state`,
          XDG_CONFIG_HOME: `${dir}/unmade/config`,
          CLAUDE_CONFIG_DIR: `${dir}/unmade/claude`,
        };
        const leaf = yield* launcher();
        const refused = yield* runScrubbed(leaf, ["--version"], {
          env: { ...env, SANDBOX_RUNTIME: "1" },
        });
        assert.include(refused.stderr, "! leaf sandbox allow");
        assert.isFalse(yield* fs.exists(`${dir}/unmade`));
        const allowed = yield* runScrubbed(leaf, ["sandbox", "allow"], { env });
        assert.strictEqual(allowed.exitCode, 0, allowed.stderr);
        assert.isTrue(yield* fs.exists(`${env.XDG_STATE_HOME}/leaf`));
      }),
    ),
  );

  it.live("a bridged command keeps its stdin, streams, and exit status", () =>
    inDirectory(agentsLayer, (_dir, state) =>
      Effect.gen(function* () {
        const { env, leaf } = yield* bridged(state);
        const refused = yield* runScrubbed(leaf, ["hook", "--harness", "claude-code"], {
          env,
          stdin: "{",
        });
        assert.deepStrictEqual([refused.exitCode, refused.stdout], [1, ""]);
        assert.include(
          JSON.parse(refused.stderr).error,
          "hook expects the harness's JSON payload on stdin",
        );
      }),
    ),
  );

  it.live("a bridge whose address this Leaf can't read gives way to a new one", () =>
    inDirectory(agentsLayer, (_dir, state) =>
      Effect.gen(function* () {
        const bridgeDir = `${state.XDG_STATE_HOME}/leaf/bridge`;
        yield* FileSystem.FileSystem.use((fs) =>
          fs.makeDirectory(bridgeDir, { recursive: true }),
        );
        const older = yield* FileLock.use((locks) =>
          locks.supersede(`${bridgeDir}/claude-code.lease`, '{"socket": "elsewhere"}'),
        );
        const { env, leaf } = yield* bridged(state);
        assert.isFalse(yield* older.stillNamed);
        const version = yield* runScrubbed(leaf, ["--version"], { env });
        assert.strictEqual(version.exitCode, 0, version.stderr);
      }),
    ),
  );

  it.live("a command whose proxy connection drops after acceptance runs once", () =>
    inDirectory(agentsLayer, (dir, state) =>
      Effect.gen(function* () {
        const pageDir = yield* activatedPage(dir);
        const { env, leaf, port } = yield* bridged(state);
        const posted = readEvents(pageDir).pipe(
          Effect.map(
            (all) => all.filter((event) => event["text"] === "Said once").length,
          ),
        );
        const inPage = Effect.runPromiseWith(
          yield* Effect.context<FileSystem.FileSystem | Path.Path>(),
        );
        let requests = 0;
        let answers = true;
        const proxy = yield* Effect.acquireRelease(
          Effect.callback<Server>((resume) => {
            const server = createServer((caller) => {
              requests += 1;
              const bridge = connect(port, "127.0.0.1");
              caller.on("error", () => {}).pipe(bridge);
              bridge.once("data", async (answer) => {
                if (answers) caller.write(answer);
                while ((await inPage(posted)) < requests) await Bun.sleep(5);
                caller.destroy();
              });
            }).listen(0, "127.0.0.1", () => resume(Effect.succeed(server)));
          }),
          (server) => Effect.sync(() => server.close()),
        );
        const HTTP_PROXY = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
        for (const runs of [1, 2]) {
          const ran = yield* runScrubbed(
            leaf,
            [
              ...["thread", "create", pageDir, "--element", "p1"],
              ...["--title", "Once", "--text", "Said once"],
            ],
            { env: { ...env, HTTP_PROXY, http_proxy: HTTP_PROXY } },
          );
          assert.strictEqual(ran.exitCode, 1);
          assert.include(ran.stderr, "bridge closed before the command finished");
          assert.deepStrictEqual([requests, yield* posted], [runs, runs]);
          // The next drops before the client hears any of the bridge's answer.
          answers = false;
        }
      }),
    ),
  );

  it.live("a bridged refusal reads whether the caller's streams are apart", () =>
    inDirectory(agentsLayer, (dir, state) =>
      Effect.gen(function* () {
        const { env, leaf } = yield* bridged(state);
        for (const [redirect, apart] of [
          ["", true],
          ["2>&1", false],
        ] as const) {
          const refused = yield* runScrubbed(
            "sh",
            ["-c", `"$0" page state "$1" ${redirect}`, leaf, `${dir}/missing`],
            { env },
          );
          assert.strictEqual(refused.exitCode, 1, refused.stderr);
          assert.include(JSON.parse(refused.stdout).error, "no page at");
          assert.strictEqual(refused.stderr.includes("no page at"), apart);
        }
      }),
    ),
  );

  it.live("a bridged command doesn't wait on a stdin that never ends", () =>
    inDirectory(agentsLayer, (dir, state) =>
      Effect.gen(function* () {
        const pageDir = yield* activatedPage(dir);
        const { env, leaf, runHeldOpen } = yield* bridged(state);
        const version = yield* runHeldOpen(["--version"]);
        assert.strictEqual(version.exitCode, 0);
        assert.match(version.stdout, /^leaf /);

        const set = ["data", "set", pageDir, "source"];
        const refused = yield* runHeldOpen(set);
        assert.strictEqual(refused.exitCode, 1);
        assert.include(refused.stdout, "no JSON given");
        // A command that names stdin itself reads it.
        const read = yield* runScrubbed(leaf, [...set, "--file", "-"], {
          env,
          stdin: "{",
        });
        assert.strictEqual(read.exitCode, 1);
        assert.include(read.stdout, "invalid JSON (");
      }),
    ),
  );
});
