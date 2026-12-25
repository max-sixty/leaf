/**
 * Launcher (`bin/leaf`) contract tests: missing-project refusal, native Windows
 * refusal, Bun discovery/floor/shim/WSL/signal handling, no-Bun hook reporting,
 * state-home fast exit, sandbox `_bridge-run` routing, `git archive HEAD`
 * install execution, and harness-cache-only bytecode bundling.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { spawn as nodeSpawn, spawnSync as nodeSpawnSync } from "node:child_process";
import * as fsSync from "node:fs";
import * as pathSync from "node:path";
import kernelRegistry from "../../browser/runtime/kernel-registry.json";
import { HARNESS_IDENTITY_ENV_VARS, SANDBOX_ENV_VARS } from "./env";
import { findExecutable, readEnv } from "./util";

const PLUGIN_ROOT = pathSync.resolve(import.meta.dirname, "../..");
const LAUNCHER = pathSync.join(PLUGIN_ROOT, "bin/leaf");
const INSTALL_BUN = "curl -fsSL https://bun.sh/install | bash";

const utf8Encoder = new TextEncoder();

const SCRUBBED_SUBPROCESS_ENV: Readonly<Record<string, undefined>> = Object.fromEntries(
  [
    ...HARNESS_IDENTITY_ENV_VARS,
    ...SANDBOX_ENV_VARS,
    "CLAUDE_PLUGIN_ROOT",
    "PLUGIN_ROOT",
    "LEAF_DELIVERS",
    "LEAF_PI_WATCH",
    "WSL_DISTRO_NAME",
    "WSL_INTEROP",
    "OS",
    "NO_PROXY",
    "no_proxy",
    "UV",
  ].map((name) => [name, undefined]),
);

const collectStreamText = (stream: Stream.Stream<Uint8Array, unknown>) =>
  stream.pipe(Stream.decodeText(), Stream.mkString);

const runProcess = (
  command: string,
  args: ReadonlyArray<string>,
  options?: {
    readonly cwd?: string | undefined;
    readonly env?: Readonly<Record<string, string | undefined>> | undefined;
    readonly stdin?: string | undefined;
  },
) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(command, [...args], {
        ...(options?.cwd !== undefined ? { cwd: options.cwd } : {}),
        env: { ...SCRUBBED_SUBPROCESS_ENV, ...options?.env },
        extendEnv: true,
        stdin:
          options?.stdin !== undefined
            ? { stream: Stream.make(utf8Encoder.encode(options.stdin)) }
            : "ignore",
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

const writeStub = (filePath: string, body: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    yield* fs.makeDirectory(pathService.dirname(filePath), { recursive: true });
    yield* fs.writeFileString(filePath, `#!/bin/sh\n${body}\n`);
    yield* fs.chmod(filePath, 0o755);
    return filePath;
  });

const writeBunStub = (
  filePath: string,
  options?: { readonly version?: string; readonly body?: string },
) => {
  const version = options?.version ?? "1.4.5";
  const body = options?.body ?? 'echo "bun:$*"';
  return writeStub(
    filePath,
    `case "$*" in --version | *"--print Bun.version") echo "${version}"; exit 0 ;; esac\n${body}`,
  );
};

/** Environment of a host without `bun` or `uv`: PATH holds only `cat` and `dirname`. */
const makeWithoutToolsEnv = (tmpDir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const tools = pathService.join(tmpDir, "no-tools");
    const home = pathService.join(tmpDir, "home");
    yield* fs.makeDirectory(tools, { recursive: true });
    yield* fs.makeDirectory(home, { recursive: true });
    for (const tool of ["cat", "dirname"]) {
      const target = yield* findExecutable(tool);
      assert.isDefined(target, `expected ${tool} on PATH`);
      yield* fs.symlink(target!, pathService.join(tools, tool));
    }
    return {
      tools,
      home,
      env: {
        PATH: tools,
        HOME: home,
        PLUGIN_ROOT,
      } as Readonly<Record<string, string | undefined>>,
    };
  });

interface HookEntry {
  readonly command: string;
  readonly asyncRewake?: boolean;
}

interface HookGroup {
  readonly hooks: ReadonlyArray<HookEntry>;
}

const loadRegistrations = (harness: "codex" | "antigravity") => {
  const filePath = pathSync.join(
    PLUGIN_ROOT,
    harness === "codex" ? "hooks/codex.json" : "hooks.json",
  );
  const raw = JSON.parse(fsSync.readFileSync(filePath, "utf8")) as Record<
    string,
    unknown
  >;
  if (harness === "antigravity") {
    const leaf = raw["leaf"] as Record<string, ReadonlyArray<Record<string, unknown>>>;
    const normalized: Record<string, ReadonlyArray<HookGroup>> = {};
    for (const [event, entries] of Object.entries(leaf)) {
      normalized[event] = entries.map((entry) =>
        "hooks" in entry
          ? (entry as unknown as HookGroup)
          : { hooks: [entry as unknown as HookEntry] },
      );
    }
    return normalized;
  }
  return raw["hooks"] as Record<string, ReadonlyArray<HookGroup>>;
};

const registeredHookCommand = (
  harness: "codex" | "antigravity",
  event: string,
): string => {
  const hooks = (loadRegistrations(harness)[event] ?? []).flatMap((reg) =>
    reg.hooks.filter((hook) => !hook.asyncRewake),
  );
  assert.strictEqual(hooks.length, 1, `expected one sync hook for ${harness}:${event}`);
  return hooks[0]!.command;
};

describe("platform/launcher (bin/leaf)", () => {
  it.live("an orphaned copy that lost its project refuses naming /reload-plugins", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-orphan-" });
      const plugins = pathService.join(dir, "plugins");
      const newer = pathService.join(plugins, "cache/leaf/leaf/1b1b1b1b1b1b");
      yield* writeStub(pathService.join(newer, "bin/leaf"), "echo ran");
      yield* fs.writeFileString(
        pathService.join(plugins, "installed_plugins.json"),
        JSON.stringify({ plugins: { "leaf@leaf": [{ installPath: newer }] } }),
      );

      const loaded = pathService.join(plugins, "cache/leaf/leaf/0a0a0a0a0a0a");
      const orphan = pathService.join(loaded, "bin/leaf");
      yield* fs.makeDirectory(pathService.dirname(orphan), { recursive: true });
      yield* fs.copyFile(LAUNCHER, orphan);
      yield* fs.chmod(orphan, 0o755);

      const refused = yield* runProcess(orphan, ["page", "state", "a page"]);
      assert.strictEqual(refused.exitCode, 1, refused.stderr);
      assert.strictEqual(refused.stdout, "", refused.stderr);
      assert.include(refused.stderr, "has lost its files; run /reload-plugins");
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("native Windows is told that Leaf cannot run there", () =>
    Effect.gen(function* () {
      const refused = yield* runProcess(LAUNCHER, ["--version"], {
        env: { OS: "Windows_NT" },
      });
      assert.strictEqual(refused.exitCode, 1, refused.stderr);
      assert.strictEqual(refused.stdout, "", refused.stderr);
      assert.include(refused.stderr, "native Windows can't run it");
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a host without bun is told how to install or upgrade it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-nobun-" });
      const { home, env } = yield* makeWithoutToolsEnv(dir);
      const bunPath = pathService.join(home, ".bun/bin/bun");

      const runLeaf = (...args: ReadonlyArray<string>) =>
        runProcess(LAUNCHER, args, { env, stdin: "{}" });

      const hook = ["hook", "--harness", "claude-code", "--if-claimed"];
      // 1. Missing bun (no uv either): refuses naming only Bun.
      for (const args of [["--version"], hook, [...hook, "--pages"]]) {
        const refused = yield* runLeaf(...args);
        assert.strictEqual(refused.exitCode, 127, refused.stderr);
        assert.strictEqual(refused.stdout, "");
        assert.strictEqual(refused.stderr.split("\n").length - 1, 1);
        assert.include(refused.stderr, INSTALL_BUN);
        assert.include(refused.stderr, "~/.bun/bin");
        assert.notInclude(refused.stderr, "uv");
      }

      // 2. Old bun (1.3.5): refuses with `bun upgrade`.
      yield* writeBunStub(bunPath, { version: "1.3.5" });
      const oldBun = yield* runLeaf("--version");
      assert.strictEqual(oldBun.exitCode, 127, oldBun.stderr);
      assert.strictEqual(oldBun.stdout, "");
      assert.strictEqual(oldBun.stderr.split("\n").length - 1, 1);
      assert.include(oldBun.stderr, "1.4.5");
      assert.include(oldBun.stderr, "1.3.5");
      assert.include(oldBun.stderr, "bun upgrade");

      // 3. Once bun >= 1.4.5 exists in ~/.bun/bin, retry starts without PATH change or uv.
      yield* writeBunStub(bunPath, { version: "1.4.5", body: "echo started" });
      const started = yield* runLeaf("--version");
      assert.strictEqual(started.exitCode, 0, started.stderr);
      assert.strictEqual(started.stdout, "started\n");
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "bin/leaf scans PATH past an older bun to find one at or above floor (including WSL)",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-scanbun-" });
        const { home, tools, env: baseEnv } = yield* makeWithoutToolsEnv(dir);

        const oldFirst = pathService.join(dir, "old-first");
        const oldSecond = pathService.join(dir, "old-second");
        const goodLater = pathService.join(dir, "good-later");
        yield* writeBunStub(pathService.join(oldFirst, "bun"), {
          version: "1.3.5",
          body: 'echo "old-first"',
        });
        yield* writeBunStub(pathService.join(oldSecond, "bun"), {
          version: "1.2.0",
          body: 'echo "old-second"',
        });
        yield* writeBunStub(pathService.join(goodLater, "bun"), {
          version: "1.4.5",
          body: 'echo "good-later"',
        });

        const runWithPath = (
          dirs: ReadonlyArray<string>,
          extraEnv?: Readonly<Record<string, string | undefined>>,
        ) =>
          runProcess(LAUNCHER, ["page", "events", "/tmp/demo"], {
            env: {
              ...baseEnv,
              PATH: [...dirs, tools].join(pathService.sep === "\\" ? ";" : ":"),
              ...extraEnv,
            },
          });

        // Older bun first on PATH, qualifying bun later on PATH -> uses later bun.
        const pickedLater = yield* runWithPath([oldFirst, goodLater]);
        assert.deepStrictEqual(pickedLater, {
          exitCode: 0,
          stdout: "good-later\n",
          stderr: "",
        });

        // A bun that can't run here, as Windows's in WSL -> uses later bun, and
        // without one under WSL says that none is installed.
        const windows = pathService.join(dir, "windows");
        yield* writeStub(
          pathService.join(windows, "bun"),
          '[ "$1" = --version ] && echo 1.4.5 || exit 1',
        );
        const wsl = { WSL_DISTRO_NAME: "Ubuntu" };
        assert.strictEqual(
          (yield* runWithPath([windows, goodLater], wsl)).stdout,
          "good-later\n",
        );
        const onlyWindows = yield* runWithPath([windows], wsl);
        assert.strictEqual(onlyWindows.exitCode, 127);
        assert.strictEqual(onlyWindows.stdout, "");
        assert.include(onlyWindows.stderr, INSTALL_BUN);

        // Only older buns on PATH -> refuses naming the first older version seen.
        const onlyOld = yield* runWithPath([oldFirst, oldSecond]);
        assert.strictEqual(onlyOld.exitCode, 127);
        assert.strictEqual(onlyOld.stdout, "");
        assert.include(onlyOld.stderr, "found 1.3.5");
        assert.include(onlyOld.stderr, "bun upgrade");

        // Older bun on PATH, qualifying bun in ~/.bun/bin -> falls through to ~/.bun/bin.
        yield* writeBunStub(pathService.join(home, ".bun/bin/bun"), {
          version: "1.4.5",
          body: 'echo "home-bun"',
        });
        const pickedHome = yield* runWithPath([oldFirst]);
        assert.deepStrictEqual(pickedHome, {
          exitCode: 0,
          stdout: "home-bun\n",
          stderr: "",
        });
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "a command runs whichever qualifying bun comes first past old/shim buns",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const cases = [
          {
            id: "old",
            body: 'cat; [ "$1" = --version ] && echo 1.1.20; exit 0',
          },
          {
            id: "shim",
            body: 'echo "No version is set for command bun" >&2; exit 126',
          },
        ] as const;

        for (const testCase of cases) {
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: `leaf-first-${testCase.id}-`,
          });
          const { home, tools, env: baseEnv } = yield* makeWithoutToolsEnv(dir);
          const firstDir = pathService.join(dir, "first");
          yield* writeStub(pathService.join(firstDir, "bun"), testCase.body);
          yield* writeBunStub(pathService.join(home, ".bun/bin/bun"), { body: "cat" });

          const ran = yield* runProcess(LAUNCHER, ["thread", "reply"], {
            env: {
              ...baseEnv,
              PATH: `${firstDir}:${tools}`,
            },
            stdin: "replied\n",
          });
          assert.deepStrictEqual(
            ran,
            { exitCode: 0, stdout: "replied\n", stderr: "" },
            testCase.id,
          );
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a signal to the launcher reaches Leaf past an older bun", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-signal-pid-" });
      const { tools, env: baseEnv } = yield* makeWithoutToolsEnv(dir);

      const goodDir = pathService.join(dir, "good");
      const oldDir = pathService.join(dir, "old");
      const good = yield* writeBunStub(pathService.join(goodDir, "bun"), {
        body: "echo $$",
      });
      yield* writeBunStub(pathService.join(oldDir, "bun"), {
        version: "1.3.5",
        body: `"${good}" "$@"`,
      });

      const handle = yield* spawner.spawn(
        ChildProcess.make(LAUNCHER, ["wait"], {
          env: {
            ...SCRUBBED_SUBPROCESS_ENV,
            ...baseEnv,
            PATH: `${oldDir}:${goodDir}:${tools}`,
          },
          extendEnv: true,
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
        }),
      );
      const pid = Number(handle.pid);
      const [stdout, status] = yield* Effect.all(
        [collectStreamText(handle.stdout), handle.exitStatus],
        { concurrency: "unbounded" },
      );
      assert.strictEqual(status._tag, "Exited");
      assert.strictEqual(stdout, `${pid}\n`);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("without bun a harness hears why from its hooks", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-hook-nobun-" });
      const { home, env: baseEnv } = yield* makeWithoutToolsEnv(dir);
      const stateHome = pathService.join(dir, "state");
      yield* fs.makeDirectory(pathService.join(stateHome, "leaf"), { recursive: true });

      const env = { ...baseEnv, XDG_STATE_HOME: stateHome };
      const runHook = (harness: "codex" | "antigravity", event: string) =>
        runProcess("/bin/sh", ["-c", registeredHookCommand(harness, event)], {
          cwd: PLUGIN_ROOT,
          env,
          stdin: JSON.stringify({ hook_event_name: event, session_id: "s" }),
        });

      const said = new Map<
        string,
        { exitCode: number; stdout: string; stderr: string }
      >();
      for (const harness of ["codex", "antigravity"] as const) {
        for (const event of Object.keys(loadRegistrations(harness))) {
          if (event === "SessionEnd") continue;
          said.set(`${harness}:${event}`, yield* runHook(harness, event));
        }
      }

      const codexStart = said.get("codex:SessionStart")!;
      said.delete("codex:SessionStart");
      const entries = Object.entries(
        JSON.parse(codexStart.stdout) as Record<string, string>,
      );
      assert.strictEqual(entries.length, 1);
      assert.strictEqual(codexStart.exitCode, 0);
      assert.strictEqual(codexStart.stderr, "");
      assert.strictEqual(entries[0]![0], "systemMessage");
      assert.include(entries[0]![1], INSTALL_BUN);
      assert.notInclude(entries[0]![1], "uv");

      for (const event of Object.keys(loadRegistrations("antigravity"))) {
        const res = said.get(`antigravity:${event}`)!;
        said.delete(`antigravity:${event}`);
        assert.strictEqual(res.exitCode, 1);
        assert.strictEqual(res.stdout, "");
        assert.include(res.stderr, INSTALL_BUN);
        assert.notInclude(res.stderr, "uv");
      }

      assert.strictEqual(said.size, 4);
      for (const [key, res] of said) {
        assert.deepStrictEqual(
          res,
          { exitCode: 0, stdout: "", stderr: "" },
          `expected silent exit 0 for ${key}`,
        );
      }

      // With old bun (1.3.5), Codex SessionStart names `bun upgrade`.
      yield* writeBunStub(pathService.join(home, ".bun/bin/bun"), { version: "1.3.5" });
      const oldBun = yield* runHook("codex", "SessionStart");
      assert.strictEqual(oldBun.exitCode, 0);
      assert.strictEqual(oldBun.stderr, "");
      assert.include(
        (JSON.parse(oldBun.stdout) as { systemMessage: string }).systemMessage,
        "bun upgrade",
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("hooks exit immediately before Leaf has a state home", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const ambientPath = (yield* readEnv("PATH")) ?? "/usr/bin:/bin";
      const cases: ReadonlyArray<{
        readonly args: ReadonlyArray<string>;
        readonly waits: boolean;
      }> = [
        { args: ["hook", "--harness", "claude-code", "--if-claimed"], waits: false },
        { args: ["hook", "--harness", "claude-code"], waits: false },
        { args: ["hook", "--harness", "codex"], waits: false },
        { args: ["hook", "--harness", "antigravity", "--if-claimed"], waits: false },
        {
          args: ["hook", "--harness", "claude-code", "--if-claimed", "--watch"],
          waits: false,
        },
        {
          args: ["hook", "--harness", "claude-code", "--if-claimed", "--pages"],
          waits: true,
        },
        { args: ["page", "check", "demo"], waits: true },
      ];

      for (const testCase of cases) {
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-state-gate-" });
        const stateHome = pathService.join(dir, "state");
        const tools = pathService.join(dir, "tools");
        yield* writeBunStub(pathService.join(tools, "bun"), {
          version: "1.4.5",
          body: "echo launched",
        });

        const launched = () =>
          runProcess(LAUNCHER, testCase.args, {
            env: {
              XDG_STATE_HOME: stateHome,
              PATH: `${tools}:${ambientPath}`,
            },
            stdin: "{}",
          }).pipe(
            Effect.map((ran) => {
              assert.strictEqual(ran.exitCode, 0, ran.stderr);
              assert.strictEqual(ran.stderr, "");
              return ran.stdout === "launched\n";
            }),
          );

        assert.strictEqual(yield* launched(), testCase.waits, testCase.args.join(" "));
        yield* fs.makeDirectory(pathService.join(stateHome, "leaf"), {
          recursive: true,
        });
        assert.strictEqual(yield* launched(), true, testCase.args.join(" "));
      }
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "bin/leaf dispatches all commands to Bun and routes sandbox through _bridge-run",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-dispatch-" });
        const project = pathService.join(dir, "plugin");
        const launcherPath = pathService.join(project, "bin/leaf");
        yield* fs.makeDirectory(pathService.dirname(launcherPath), { recursive: true });
        yield* fs.copyFile(LAUNCHER, launcherPath);
        yield* fs.chmod(launcherPath, 0o755);
        yield* fs.makeDirectory(pathService.join(project, "server/platform"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(project, "server/platform/start.js"),
          "// Leaf\n",
        );

        const tools = pathService.join(dir, "tools");
        yield* writeBunStub(pathService.join(tools, "bun"), {
          version: "1.4.5",
          body:
            'printf "NO_PROXY=%s|no_proxy=%s|UV=%s\\n" "${NO_PROXY-unset}" "${no_proxy-unset}" "${UV-unset}"\n' +
            'printf "%s\\n" "$@"',
        });

        const run = (
          args: ReadonlyArray<string>,
          extraEnv?: Readonly<Record<string, string | undefined>>,
        ) =>
          runProcess(launcherPath, args, {
            env: {
              PATH: `${tools}:/usr/bin:/bin`,
              HOME: pathService.join(dir, "empty-home"),
              ...extraEnv,
            },
          });

        const expectedPrefix = [
          "--no-install",
          "--no-env-file",
          "--config=/dev/null",
          `--tsconfig-override=${project}/server/vendor/tsconfig.json`,
          `${project}/server/platform/start.js`,
        ];

        // 1. `--root` and `mcp` bypass SANDBOX_RUNTIME directly on Bun.
        for (const cmd of [["--root"], ["mcp"]]) {
          const res = yield* run(cmd, {
            SANDBOX_RUNTIME: "1",
            NO_PROXY: "localhost",
          });
          assert.strictEqual(res.exitCode, 0, res.stderr);
          assert.strictEqual(res.stderr, "");
          const lines = res.stdout.trimEnd().split("\n");
          assert.strictEqual(lines[0], "NO_PROXY=localhost|no_proxy=unset|UV=unset");
          assert.deepStrictEqual(lines.slice(1), [...expectedPrefix, ...cmd]);
        }

        // 2. All other commands dispatch via `_bridge-run` under SANDBOX_RUNTIME=1
        //    (unsetting NO_PROXY/no_proxy) and directly on Bun outside the sandbox.
        const commands: ReadonlyArray<ReadonlyArray<string>> = [
          ["page", "events", "/tmp/demo", "--follow", "--after", "3"],
          ["page", "inspect", "/tmp/demo", "--revision", "1"],
          ["page", "_lint-packages", "/tmp/demo"],
          ["page", "observations", "/tmp/demo", "--type", "event"],
          ["page", "reference", "/tmp/demo"],
          ["page", "list"],
          ["page", "claim", "/tmp/demo"],
          ["package", "list"],
          ["package", "check", "/tmp/kit"],
          ["package", "init", "/tmp/kit", "--widget", "lf-demo"],
          ["package", "install", "/tmp/kit"],
          ["package", "run", "playwright", "import_trace.py", "--help"],
          ["package", "check", "--render", "/tmp/kit"],
          ["package", "check", "/tmp/kit", "--render"],
        ];
        for (const cmd of commands) {
          const bridged = yield* run(cmd, {
            SANDBOX_RUNTIME: "1",
            NO_PROXY: "127.0.0.1",
            no_proxy: "localhost",
          });
          assert.strictEqual(bridged.exitCode, 0, bridged.stderr);
          assert.strictEqual(bridged.stderr, "");
          const bridgedLines = bridged.stdout.trimEnd().split("\n");
          assert.strictEqual(bridgedLines[0], "NO_PROXY=unset|no_proxy=unset|UV=unset");
          assert.deepStrictEqual(bridgedLines.slice(1), [
            ...expectedPrefix,
            "_bridge-run",
            ...cmd,
          ]);

          const direct = yield* run(cmd);
          assert.strictEqual(direct.exitCode, 0, direct.stderr);
          assert.strictEqual(direct.stderr, "");
          assert.deepStrictEqual(direct.stdout.trimEnd().split("\n").slice(1), [
            ...expectedPrefix,
            ...cmd,
          ]);
        }

        // 3. `_watch-rewake` launches hooks/scripts/background-watch.ts directly on Bun.
        const rewake = yield* run([
          "_watch-rewake",
          "hook",
          "--harness",
          "claude-code",
          "--if-claimed",
          "--watch",
        ]);
        assert.strictEqual(rewake.exitCode, 0, rewake.stderr);
        assert.strictEqual(rewake.stderr, "");
        assert.deepStrictEqual(rewake.stdout.trimEnd().split("\n").slice(1), [
          "--no-install",
          "--no-env-file",
          "--config=/dev/null",
          `${project}/hooks/scripts/background-watch.ts`,
          "hook",
          "--harness",
          "claude-code",
          "--if-claimed",
          "--watch",
        ]);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "an installed git archive HEAD runs commands without node_modules or .venv",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-archive-" });
        const installed = pathService.join(dir, "plugin");
        yield* fs.makeDirectory(installed, { recursive: true });

        const archive = nodeSpawnSync("git", ["-C", PLUGIN_ROOT, "archive", "HEAD"], {
          maxBuffer: 256 * 1024 * 1024,
        });
        assert.strictEqual(
          archive.status,
          0,
          archive.stderr ? archive.stderr.toString() : "git archive failed",
        );
        const untar = nodeSpawnSync("tar", ["-xf", "-", "-C", installed], {
          input: archive.stdout,
        });
        assert.strictEqual(
          untar.status,
          0,
          untar.stderr ? untar.stderr.toString() : "tar extract failed",
        );

        assert.isFalse(yield* fs.exists(pathService.join(installed, "node_modules")));
        assert.isFalse(
          yield* fs.exists(pathService.join(installed, "server/tsconfig.json")),
        );
        const serverTestFiles = [
          ...new Bun.Glob("**/*.test.ts").scanSync({
            cwd: pathService.join(installed, "server"),
          }),
        ];
        assert.deepStrictEqual(serverTestFiles, []);

        const page = pathService.join(dir, "page");
        yield* fs.makeDirectory(page, { recursive: true });
        yield* fs.writeFileString(
          pathService.join(page, "events.jsonl"),
          `${JSON.stringify({
            id: "e1",
            kind: "comment",
            author: "user",
            ts: "2026-05-04T09:00:00Z",
            text: "hello",
          })}\n`,
        );
        yield* fs.writeFileString(
          pathService.join(page, "observations.jsonl"),
          `${JSON.stringify({
            ts: "2026-05-04T09:00:00Z",
            type: "command",
            argv: ["test"],
          })}\n`,
        );
        const protocol = kernelRegistry.$events.protocol;
        yield* fs.writeFileString(
          pathService.join(page, "layer.json"),
          `${JSON.stringify({ format: `leaf-layer/${protocol}`, packages: ["reading"] })}\n`,
        );
        yield* fs.writeFileString(
          pathService.join(page, "index.html"),
          "<!doctype html><html><head><title>Archive</title>" +
            "<style>p { color: navy; }</style></head>" +
            '<body><main><p id="p">One two three four five six seven eight nine ten eleven twelve.</p>' +
            '<script type="module">import "https://esm.sh/lit";</script></main></body></html>\n',
        );

        const env = { XDG_STATE_HOME: pathService.join(dir, "state") };
        const leafBin = pathService.join(installed, "bin/leaf");
        const realInstalled = yield* fs.realPath(installed);

        const ev = yield* runProcess(leafBin, ["page", "events", page], {
          cwd: dir,
          env,
        });
        assert.strictEqual(ev.exitCode, 0, ev.stderr);
        assert.strictEqual(ev.stderr, "");
        const evRow = JSON.parse(ev.stdout.trim()) as {
          seq: number;
          id: string;
          text: string;
        };
        assert.deepStrictEqual([evRow.seq, evRow.id, evRow.text], [1, "e1", "hello"]);

        const obs = yield* runProcess(leafBin, ["page", "observations", page], {
          cwd: dir,
          env,
        });
        assert.strictEqual(obs.exitCode, 0, obs.stderr);
        assert.strictEqual(obs.stderr, "");
        const obsRows = obs.stdout
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as { type?: string });
        assert.isTrue(obsRows.some((row) => row.type === "command"));

        const ref = yield* runProcess(leafBin, ["page", "reference", page], {
          cwd: dir,
          env,
        });
        assert.strictEqual(ref.exitCode, 0, ref.stderr);
        assert.strictEqual(ref.stderr, "");
        const refJson = JSON.parse(ref.stdout) as {
          $instructions: { author: Record<string, unknown> };
        } & Record<string, unknown>;
        assert.isTrue("lf-options" in refJson);
        assert.isTrue("reading" in refJson.$instructions.author);

        const insp = yield* runProcess(leafBin, ["page", "inspect", page], {
          cwd: dir,
          env,
        });
        assert.strictEqual(insp.exitCode, 0, insp.stderr);
        assert.strictEqual(insp.stderr, "");
        const inspJson = JSON.parse(insp.stdout) as {
          css: { page: { rules: number } };
          words: { shown: number };
        };
        assert.strictEqual(inspJson.css.page.rules, 1);
        assert.strictEqual(inspJson.words.shown, 12);

        const pkgList = yield* runProcess(leafBin, ["package", "list"], {
          cwd: dir,
          env,
        });
        assert.strictEqual(pkgList.exitCode, 0, pkgList.stderr);
        assert.strictEqual(pkgList.stderr, "");
        const pkgs = (
          JSON.parse(pkgList.stdout) as {
            packages: ReadonlyArray<{ name: string; always: boolean }>;
          }
        ).packages;
        assert.isTrue(pkgs.some((each) => each.name === "default" && each.always));

        const pkgCheck = yield* runProcess(
          leafBin,
          ["package", "check", pathService.join(installed, "packages/default")],
          { cwd: dir, env },
        );
        assert.strictEqual(pkgCheck.exitCode, 0, pkgCheck.stderr);
        assert.strictEqual(pkgCheck.stderr, "");
        assert.deepStrictEqual(JSON.parse(pkgCheck.stdout), {
          status: 0,
          findings: [],
          browser: null,
        });

        const rootOut = yield* runProcess(leafBin, ["--root"], {
          cwd: dir,
          env: { ...env, SANDBOX_RUNTIME: "1" },
        });
        assert.strictEqual(rootOut.exitCode, 0, rootOut.stderr);
        assert.strictEqual(rootOut.stderr, "");
        assert.strictEqual(rootOut.stdout.trim(), realInstalled);

        // A symlinked `/usr/local/bin/leaf -> $LEAF_INSTALL/bin/leaf` resolves the same
        // plugin root and runs `--version` offline without `.venv`.
        const linked = pathService.join(dir, "usr-local-bin/leaf");
        yield* fs.makeDirectory(pathService.dirname(linked), { recursive: true });
        yield* fs.symlink(leafBin, linked);

        const linkedRoot = yield* runProcess(linked, ["--root"], { cwd: dir, env });
        assert.strictEqual(linkedRoot.exitCode, 0, linkedRoot.stderr);
        assert.strictEqual(linkedRoot.stderr, "");
        assert.strictEqual(linkedRoot.stdout.trim(), realInstalled);

        const linkedVer = yield* runProcess(linked, ["--version"], { cwd: dir, env });
        assert.strictEqual(linkedVer.exitCode, 0, linkedVer.stderr);
        assert.isTrue(linkedVer.stdout.startsWith("leaf "), linkedVer.stdout);

        const mcpInput = `${[
          JSON.stringify({
            jsonrpc: "2.0",
            id: 0,
            method: "initialize",
            params: {
              protocolVersion: "2025-06-18",
              capabilities: {},
              clientInfo: { name: "archive-test", version: "0" },
            },
          }),
          JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
          JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
        ].join("\n")}\n`;
        const mcp = yield* runProcess(leafBin, ["mcp"], {
          cwd: dir,
          env: { ...env, SANDBOX_RUNTIME: "1" },
          stdin: mcpInput,
        });
        assert.strictEqual(mcp.exitCode, 0, mcp.stderr);
        assert.strictEqual(mcp.stderr, "");
        const replies = mcp.stdout
          .trim()
          .split("\n")
          .map(
            (line) =>
              JSON.parse(line) as {
                id: number;
                result?: { tools?: Array<{ name: string }> };
              },
          );
        assert.deepStrictEqual(
          replies.map((r) => r.id),
          [0, 1],
        );
        assert.deepStrictEqual(
          replies[1]?.result?.tools?.map((t) => t.name),
          ["run"],
        );
        assert.isFalse(yield* fs.exists(pathService.join(installed, ".venv")));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("only a copy in a harness cache builds its bundle", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const cases = [
        { place: "work/leaf", builds: false },
        { place: ".codex/plugins/cache/leaf/leaf/local", builds: true },
      ] as const;

      for (const testCase of cases) {
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-cache-build-" });
        const root = pathService.join(dir, testCase.place);
        const launcherPath = pathService.join(root, "bin/leaf");
        yield* fs.makeDirectory(pathService.dirname(launcherPath), { recursive: true });
        yield* fs.copyFile(LAUNCHER, launcherPath);
        yield* fs.chmod(launcherPath, 0o755);
        yield* fs.makeDirectory(pathService.join(root, "server/platform"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(root, "server/platform/start.js"),
          "// Leaf\n",
        );

        const callsFile = pathService.join(dir, "calls");
        const tools = pathService.join(dir, "tools");
        yield* writeBunStub(pathService.join(tools, "bun"), {
          body: `echo "$*" >> "${callsFile}"`,
        });

        // Every process the launcher starts (including backgrounded `build.ts`) inherits
        // stdio fd 3, so reading fd 3 to EOF finishes only once every descendant exits.
        const exitCode = yield* Effect.promise(
          () =>
            new Promise<number | null>((resolve, reject) => {
              const child = nodeSpawn(launcherPath, ["--root"], {
                env: { PATH: `${tools}:/usr/bin:/bin`, HOME: dir },
                stdio: ["ignore", "ignore", "pipe", "pipe"],
              });
              let stderr = "";
              child.stderr?.on("data", (chunk: Buffer) => {
                stderr += chunk.toString();
              });
              const fd3 = child.stdio[3];
              const fd3Done = new Promise<void>((res) => {
                if (!fd3 || !("resume" in fd3)) {
                  res();
                  return;
                }
                fd3.resume();
                fd3.on("end", () => res());
                fd3.on("close", () => res());
              });
              const procDone = new Promise<number | null>((res, rej) => {
                child.on("error", rej);
                child.on("close", (code) => {
                  if (code !== 0) rej(new Error(`exit ${code}: ${stderr}`));
                  else res(code);
                });
              });
              Promise.all([procDone, fd3Done]).then(([code]) => resolve(code), reject);
            }),
        );
        assert.strictEqual(exitCode, 0);

        const lines = (yield* fs.readFileString(callsFile)).trim().split("\n");
        const ran = lines
          .flatMap((line) => line.split(/\s+/))
          .filter((word) => word.startsWith(`${root}/`))
          .map((word) => pathService.basename(word))
          .sort();
        const expected = testCase.builds ? ["build.ts", "start.js"] : ["start.js"];
        assert.deepStrictEqual(ran, expected, testCase.place);
      }
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
