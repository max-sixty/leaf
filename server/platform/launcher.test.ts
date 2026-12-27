/**
 * Launcher (`bin/leaf`) contract tests: missing-project refusal, native Windows
 * refusal, Bun discovery/floor/shim/WSL/signal handling, no-Bun hook reporting,
 * state-home fast exit, sandbox `_bridge-run` routing, `git archive HEAD`
 * install execution, and harness-cache-only bytecode bundling.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { spawnSync } from "node:child_process";
import * as path from "node:path";
import kernelRegistry from "../../browser/runtime/kernel-registry.json";
import { collectStreamText } from "../commands/cli-test-helpers";
import {
  copyLauncher,
  type RegisteredHarness,
  registeredHook,
  REGISTRATIONS,
  runScrubbed,
  SCRUBBED_ENV,
  writeBunStub,
  writeFile,
  writeStub,
} from "./launcher-test-helpers";
import { findExecutable, readEnv } from "./util";

const PLUGIN_ROOT = path.resolve(import.meta.dirname, "../..");
const LAUNCHER = path.join(PLUGIN_ROOT, "bin/leaf");
const INSTALL_BUN = "curl -fsSL https://bun.sh/install | bash";

const tempDir = FileSystem.FileSystem.use((fs) =>
  fs.makeTempDirectoryScoped({ prefix: "leaf-launcher-" }),
);

/** The environment of a host without `bun` or `uv`: PATH holds only `cat` and `dirname`. */
const hostWithoutTools = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const dir = yield* tempDir;
  const [tools, home] = [path.join(dir, "no-tools"), path.join(dir, "home")];
  yield* fs.makeDirectory(tools);
  yield* fs.makeDirectory(home);
  for (const tool of ["cat", "dirname"]) {
    yield* fs.symlink((yield* findExecutable(tool))!, path.join(tools, tool));
  }
  return {
    dir,
    tools,
    homeBun: path.join(home, ".bun/bin/bun"),
    env: { PATH: tools, HOME: home, PLUGIN_ROOT },
  };
});

describe("platform/launcher (bin/leaf)", () => {
  it.live("an orphaned copy that lost its project refuses naming /reload-plugins", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const plugins = path.join(yield* tempDir, "plugins");
      const newer = path.join(plugins, "cache/leaf/leaf/1b1b1b1b1b1b");
      yield* writeStub(path.join(newer, "bin/leaf"), "echo ran");
      yield* writeFile(
        path.join(plugins, "installed_plugins.json"),
        JSON.stringify({
          plugins: { "leaf@leaf": [{ installPath: newer }] },
        }),
      );
      const orphan = yield* copyLauncher(
        path.join(plugins, "cache/leaf/leaf/0a0a0a0a0a0a"),
      );
      yield* fs.remove(path.join(orphan, "../../server"), {
        recursive: true,
      });

      const refused = yield* runScrubbed(orphan, ["page", "state", "a page"]);
      assert.deepStrictEqual([refused.exitCode, refused.stdout], [1, ""]);
      assert.include(refused.stderr, "has lost its files; run /reload-plugins");
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("native Windows is told that Leaf cannot run there", () =>
    Effect.gen(function* () {
      const refused = yield* runScrubbed(LAUNCHER, ["--version"], {
        env: { OS: "Windows_NT" },
      });
      assert.deepStrictEqual([refused.exitCode, refused.stdout], [1, ""]);
      assert.include(refused.stderr, "native Windows can't run it");
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a host without bun is told how to install or upgrade it", () =>
    Effect.gen(function* () {
      const { env, homeBun } = yield* hostWithoutTools;
      const leaf = (...args: ReadonlyArray<string>) =>
        runScrubbed(LAUNCHER, args, { env, stdin: "{}" });

      // 1. Missing bun (no uv either): refuses naming only Bun.
      const hook = ["hook", "--harness", "claude-code", "--if-claimed"];
      for (const args of [["--version"], hook, [...hook, "--pages"]]) {
        const refused = yield* leaf(...args);
        assert.deepStrictEqual([refused.exitCode, refused.stdout], [127, ""]);
        assert.match(refused.stderr, /^.*\n$/);
        assert.include(refused.stderr, INSTALL_BUN);
        assert.include(refused.stderr, "~/.bun/bin");
        assert.notInclude(refused.stderr, "uv");
      }
      // Claude Code prints what the watch says turns later, once Bun may be there.
      const watch = yield* leaf("_watch-rewake", ...hook, "--watch");
      assert.deepStrictEqual([watch.exitCode, watch.stdout, watch.stderr], [0, "", ""]);

      // 2. Old bun (1.4.5): refuses with the same command.
      yield* writeBunStub(homeBun, "", "1.4.5");
      const old = yield* leaf("--version");
      assert.deepStrictEqual([old.exitCode, old.stdout], [127, ""]);
      assert.match(old.stderr, /^.*1\.5\.0.*1\.4\.5.*\n$/);
      assert.include(old.stderr, INSTALL_BUN);

      // 3. Once bun >= 1.5.0 exists in ~/.bun/bin, retry starts without PATH change or uv.
      yield* writeBunStub(homeBun, "echo started");
      const started = yield* leaf("--version");
      assert.deepStrictEqual([started.exitCode, started.stdout], [0, "started\n"]);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("bin/leaf scans PATH past an older bun to find one at or above floor", () =>
    Effect.gen(function* () {
      const host = yield* hostWithoutTools;
      const at = (name: string) => path.join(host.dir, name);
      yield* writeBunStub(at("old-first/bun"), "echo old-first", "1.3.5");
      yield* writeBunStub(at("old-second/bun"), "echo old-second", "1.2.0");
      yield* writeBunStub(at("good-later/bun"), "echo good-later");
      // A bun that can't run here, as Windows's in WSL.
      yield* writeStub(
        at("windows/bun"),
        '[ "$1" = --version ] && echo 1.5.0 || exit 1',
      );

      const leaf = (dirs: ReadonlyArray<string>, env?: Record<string, string>) =>
        runScrubbed(LAUNCHER, ["page", "events", "/tmp/demo"], {
          env: {
            ...host.env,
            PATH: [...dirs.map(at), host.tools].join(":"),
            ...env,
          },
        });
      const ran = (stdout: string) => ({ exitCode: 0, stdout, stderr: "" });

      assert.deepStrictEqual(
        yield* leaf(["old-first", "good-later"]),
        ran("good-later\n"),
      );

      // WSL uses the later bun, and without one says that none is installed.
      const wsl = { WSL_DISTRO_NAME: "Ubuntu" };
      assert.strictEqual(
        (yield* leaf(["windows", "good-later"], wsl)).stdout,
        "good-later\n",
      );
      const onlyWindows = yield* leaf(["windows"], wsl);
      assert.deepStrictEqual([onlyWindows.exitCode, onlyWindows.stdout], [127, ""]);
      assert.include(onlyWindows.stderr, INSTALL_BUN);

      // Only older buns on PATH -> refuses naming the first older version seen.
      const onlyOld = yield* leaf(["old-first", "old-second"]);
      assert.deepStrictEqual([onlyOld.exitCode, onlyOld.stdout], [127, ""]);
      assert.include(onlyOld.stderr, "found 1.3.5");

      yield* writeBunStub(host.homeBun, "echo home-bun");
      assert.deepStrictEqual(yield* leaf(["old-first"]), ran("home-bun\n"));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a command runs whichever qualifying bun comes first", () =>
    Effect.gen(function* () {
      for (const first of [
        // What a Bun from before 1.1.30 does with a bundled copy: nothing. Reading what is
        // handed to it can't take a message from Leaf.
        'cat; [ "$1" = --version ] && echo 1.1.20; exit 0',
        // A version manager's shim, with no version set for the folder.
        'echo "No version is set for command bun" >&2; exit 126',
      ]) {
        const { dir, env, homeBun, tools } = yield* hostWithoutTools;
        yield* writeStub(path.join(dir, "first/bun"), first);
        yield* writeBunStub(homeBun, "cat");
        assert.deepStrictEqual(
          yield* runScrubbed(LAUNCHER, ["thread", "reply"], {
            env: { ...env, PATH: `${path.join(dir, "first")}:${tools}` },
            stdin: "replied\n",
          }),
          { exitCode: 0, stdout: "replied\n", stderr: "" },
          first,
        );
      }
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a signal to the launcher reaches Leaf past an older bun", () =>
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const { dir, env, tools } = yield* hostWithoutTools;
      const good = yield* writeBunStub(path.join(dir, "good/bun"), "echo $$");
      const old = yield* writeBunStub(
        path.join(dir, "old/bun"),
        `"${good}" "$@"`,
        "1.3.5",
      );
      const waiting = yield* spawner.spawn(
        ChildProcess.make(LAUNCHER, ["wait"], {
          env: {
            ...SCRUBBED_ENV,
            ...env,
            PATH: [path.dirname(old), path.dirname(good), tools].join(":"),
          },
          extendEnv: true,
        }),
      );
      // A harness ends a `leaf wait` by the process id it started, so Leaf runs as that one.
      assert.strictEqual(
        yield* collectStreamText(waiting.stdout),
        `${Number(waiting.pid)}\n`,
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("without bun a harness hears why from its hooks", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { dir, env, homeBun } = yield* hostWithoutTools;
      const stateHome = path.join(dir, "state");
      yield* fs.makeDirectory(path.join(stateHome, "leaf"), {
        recursive: true,
      });
      const runHook = (harness: RegisteredHarness, event: string) =>
        runScrubbed("/bin/sh", ["-c", registeredHook(harness, event).command], {
          cwd: PLUGIN_ROOT,
          env: { ...env, XDG_STATE_HOME: stateHome },
          stdin: JSON.stringify({ hook_event_name: event, session_id: "s" }),
        });

      // Codex shows only a `systemMessage`, so its hooks give the reason once, as the
      // session starts.
      const start = yield* runHook("codex", "SessionStart");
      assert.deepStrictEqual([start.exitCode, start.stderr], [0, ""]);
      const said = JSON.parse(start.stdout) as Record<string, string>;
      assert.deepStrictEqual(Object.keys(said), ["systemMessage"]);
      assert.include(said["systemMessage"], INSTALL_BUN);
      assert.notInclude(said["systemMessage"], "uv");
      const later = Object.keys(REGISTRATIONS.codex).filter(
        (event) => event !== "SessionStart" && event !== "SessionEnd",
      );
      assert.strictEqual(later.length, 4);
      for (const event of later) {
        assert.deepStrictEqual(
          yield* runHook("codex", event),
          { exitCode: 0, stdout: "", stderr: "" },
          event,
        );
      }

      // Antigravity has no such message, so its hooks fail with the reason on stderr.
      for (const event of Object.keys(REGISTRATIONS.antigravity)) {
        const failed = yield* runHook("antigravity", event);
        assert.deepStrictEqual([failed.exitCode, failed.stdout], [1, ""]);
        assert.include(failed.stderr, INSTALL_BUN);
        assert.notInclude(failed.stderr, "uv");
      }

      // With old bun (1.3.5), Codex SessionStart names it too.
      yield* writeBunStub(homeBun, "", "1.3.5");
      const old = yield* runHook("codex", "SessionStart");
      assert.deepStrictEqual([old.exitCode, old.stderr], [0, ""]);
      assert.include(JSON.parse(old.stdout).systemMessage, "found 1.3.5");
      assert.include(JSON.parse(old.stdout).systemMessage, INSTALL_BUN);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("hooks exit immediately before Leaf has a state home", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const tools = path.join(yield* tempDir, "tools");
      yield* writeBunStub(path.join(tools, "bun"), "echo launched");
      const PATH = `${tools}:${yield* readEnv("PATH")}`;

      for (const [command, launches] of [
        // What a harness runs at an event, holding the turn while it does.
        ["hook --harness claude-code --if-claimed", false],
        ["hook --harness claude-code", false],
        ["hook --harness codex", false],
        ["hook --harness antigravity --if-claimed", false],
        ["hook --harness claude-code --if-claimed --watch", false],
        // What holds up nothing, and what the agent asked for.
        ["hook --harness claude-code --if-claimed --pages", true],
        ["page check demo", true],
      ] as const) {
        const stateHome = path.join(yield* tempDir, "state");
        const leaf = runScrubbed(LAUNCHER, command.split(" "), {
          env: { XDG_STATE_HOME: stateHome, PATH },
          stdin: "{}",
        });
        const launched = { exitCode: 0, stdout: "launched\n", stderr: "" };
        assert.deepStrictEqual(
          yield* leaf,
          launches ? launched : { ...launched, stdout: "" },
          command,
        );
        yield* fs.makeDirectory(path.join(stateHome, "leaf"), {
          recursive: true,
        });
        assert.deepStrictEqual(yield* leaf, launched, command);
      }
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("bin/leaf runs every command on Bun, bridging those in a sandbox", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const project = path.join(dir, "plugin");
      const launcher = yield* copyLauncher(project);
      const tools = path.join(dir, "tools");
      yield* writeBunStub(
        path.join(tools, "bun"),
        'printf "NO_PROXY=%s|no_proxy=%s|UV=%s\\n" "${NO_PROXY-unset}" "${no_proxy-unset}" "${UV-unset}"\n' +
          'printf "%s\\n" "$@"',
      );
      /** Bun's proxy variables, then its arguments, for a `leaf` command. */
      const bunSaw = (args: ReadonlyArray<string>, env?: Record<string, string>) =>
        runScrubbed(launcher, args, {
          env: {
            PATH: `${tools}:/usr/bin:/bin`,
            HOME: path.join(dir, "empty-home"),
            ...env,
          },
        }).pipe(
          Effect.map(({ exitCode, stderr, stdout }) => {
            assert.deepStrictEqual([exitCode, stderr], [0, ""], args.join(" "));
            return stdout.trimEnd().split("\n");
          }),
        );

      const isolated = ["--no-install", "--no-env-file", "--config=/dev/null"];
      const start = [
        ...isolated,
        `--tsconfig-override=${project}/server/vendor/tsconfig.json`,
        `${project}/server/platform/start.js`,
      ];
      const unset = "NO_PROXY=unset|no_proxy=unset|UV=unset";

      // 1. `--root` and `mcp` run directly on Bun even in the sandbox.
      for (const command of ["--root", "mcp"]) {
        assert.deepStrictEqual(
          yield* bunSaw([command], {
            SANDBOX_RUNTIME: "1",
            NO_PROXY: "localhost",
          }),
          ["NO_PROXY=localhost|no_proxy=unset|UV=unset", ...start, command],
        );
      }

      // 2. Every other command goes through `_bridge-run` in the sandbox, without the
      //    proxy exemptions, and directly to Bun outside it.
      for (const command of [
        "page events /tmp/demo --follow --after 3",
        "page inspect /tmp/demo --revision 1",
        "page _lint-packages /tmp/demo",
        "page observations /tmp/demo --type event",
        "page reference /tmp/demo",
        "page list",
        "page claim /tmp/demo",
        "package list",
        "package check /tmp/kit",
        "package init /tmp/kit --widget lf-demo",
        "package install /tmp/kit",
        "package run playwright import_trace.py --help",
        "package check --render /tmp/kit",
        "package check /tmp/kit --render",
      ]) {
        const args = command.split(" ");
        assert.deepStrictEqual(
          yield* bunSaw(args, {
            SANDBOX_RUNTIME: "1",
            NO_PROXY: "127.0.0.1",
            no_proxy: "localhost",
          }),
          [unset, ...start, "_bridge-run", ...args],
        );
        assert.deepStrictEqual(yield* bunSaw(args), [unset, ...start, ...args]);
      }

      // 3. `_watch-rewake` launches the background watch directly on Bun.
      const watch = "hook --harness claude-code --if-claimed --watch".split(" ");
      assert.deepStrictEqual(yield* bunSaw(["_watch-rewake", ...watch]), [
        unset,
        ...isolated,
        `${project}/hooks/scripts/background-watch.ts`,
        ...watch,
      ]);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("an installed git archive HEAD runs commands without node_modules", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* tempDir;
      const installed = path.join(dir, "plugin");
      yield* fs.makeDirectory(installed);
      const unpacked = spawnSync(
        "sh",
        ["-c", 'git -C "$0" archive HEAD | tar -xf - -C "$1"', PLUGIN_ROOT, installed],
        { encoding: "utf8" },
      );
      assert.deepStrictEqual([unpacked.status, unpacked.stderr], [0, ""]);

      const shipped = yield* fs.readDirectory(installed, { recursive: true });
      assert.include(shipped, "server/main.ts");
      assert.deepStrictEqual(
        shipped.filter((file) =>
          /^node_modules$|^server\/(tsconfig\.json$|.*(\.test\.ts$|test-helpers\.ts$|__snapshots__|\.snap$))/.test(
            file,
          ),
        ),
        [],
      );

      const page = path.join(dir, "page");
      const ts = "2026-05-04T09:00:00Z";
      for (const [name, text] of [
        [
          "events.jsonl",
          JSON.stringify({
            id: "e1",
            kind: "comment",
            author: "user",
            ts,
            text: "hello",
          }),
        ],
        ["observations.jsonl", JSON.stringify({ ts, type: "command", argv: ["test"] })],
        [
          "layer.json",
          JSON.stringify({
            format: `leaf-layer/${kernelRegistry.$events.protocol}`,
            packages: ["reading"],
          }),
        ],
        [
          "index.html",
          "<!doctype html><html><head><title>Archive</title>" +
            "<style>p { color: navy; }</style></head>" +
            '<body><main><p id="p">One two three four five six seven eight nine ten eleven twelve.</p>' +
            '<script type="module">import "https://esm.sh/lit";</script></main></body></html>',
        ],
      ] as const) {
        yield* writeFile(path.join(page, name), `${text}\n`);
      }

      const leafBin = path.join(installed, "bin/leaf");
      const run = (
        args: ReadonlyArray<string>,
        options?: {
          bin?: string;
          env?: Record<string, string>;
          stdin?: string;
        },
      ) =>
        runScrubbed(options?.bin ?? leafBin, args, {
          cwd: dir,
          env: { XDG_STATE_HOME: path.join(dir, "state"), ...options?.env },
          ...(options?.stdin !== undefined ? { stdin: options.stdin } : {}),
        }).pipe(
          Effect.map(({ exitCode, stderr, stdout }) => {
            assert.deepStrictEqual([exitCode, stderr], [0, ""], args.join(" "));
            return stdout.trimEnd();
          }),
        );
      const json = (...args: ReadonlyArray<string>) =>
        run(args).pipe(Effect.map((out) => out.split("\n").map((l) => JSON.parse(l))));

      const [event] = yield* json("page", "events", page);
      assert.deepInclude(event, { seq: 1, id: "e1", text: "hello" });
      const observed = yield* json("page", "observations", page);
      assert.isTrue(observed.some((row) => row.type === "command"));
      const reference = JSON.parse(yield* run(["page", "reference", page]));
      assert.property(reference, "lf-options");
      assert.property(reference.$instructions.author, "reading");
      const inspected = JSON.parse(yield* run(["page", "inspect", page]));
      assert.strictEqual(inspected.css.page.rules, 1);
      assert.strictEqual(inspected.words.shown, 12);
      const { packages } = JSON.parse(yield* run(["package", "list"])) as {
        packages: ReadonlyArray<{ name: string; always: boolean }>;
      };
      assert.isTrue(packages.some((each) => each.name === "default" && each.always));
      assert.deepStrictEqual(
        JSON.parse(
          yield* run(["package", "check", path.join(installed, "packages/default")]),
        ),
        { status: 0, findings: [], browser: null },
      );

      // A symlinked `/usr/local/bin/leaf -> $LEAF_INSTALL/bin/leaf` finds the same plugin.
      const root = yield* fs.realPath(installed);
      const sandboxed = { SANDBOX_RUNTIME: "1" };
      assert.strictEqual(yield* run(["--root"], { env: sandboxed }), root);
      const linked = path.join(dir, "linked-leaf");
      yield* fs.symlink(leafBin, linked);
      assert.strictEqual(yield* run(["--root"], { bin: linked }), root);
      assert.match(yield* run(["--version"], { bin: linked }), /^leaf /);

      const requests = [
        {
          id: 0,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "archive-test", version: "0" },
          },
        },
        { method: "notifications/initialized" },
        { id: 1, method: "tools/list", params: {} },
      ];
      const replies = (yield* run(["mcp"], {
        env: sandboxed,
        stdin: requests
          .map((request) => `${JSON.stringify({ jsonrpc: "2.0", ...request })}\n`)
          .join(""),
      }))
        .split("\n")
        .map((line) => JSON.parse(line));
      assert.deepStrictEqual(
        replies.map((reply) => reply.id),
        [0, 1],
      );
      assert.deepStrictEqual(
        replies[1].result.tools.map((tool: { name: string }) => tool.name),
        ["run"],
      );
      assert.isFalse(yield* fs.exists(path.join(installed, ".venv")));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("only Claude Code's hooks build a bundle, and only in its own copy", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const follow = ["hook", "--harness", "claude-code", "--if-claimed", "--pages"];
      for (const [place, args, expected] of [
        ["work/leaf", follow, ["start.js"]],
        [".claude/plugins/cache/leaf/leaf/1", follow, ["build.ts", "start.js"]],
        [".claude/plugins/cache/leaf/leaf/1", ["--root"], ["start.js"]],
        [".codex/plugins/cache/leaf/leaf/local", ["mcp"], ["start.js"]],
      ] as const) {
        const dir = yield* tempDir;
        const root = path.join(dir, place);
        const calls = path.join(dir, "calls");
        yield* writeBunStub(path.join(dir, "tools/bun"), `echo "$*" >> "${calls}"`);
        const started = yield* spawner.spawn(
          ChildProcess.make(yield* copyLauncher(root), args, {
            env: { PATH: `${path.join(dir, "tools")}:/usr/bin:/bin` },
            extendEnv: true,
            additionalFds: { fd3: { type: "output" } },
          }),
        );
        // Every process the launcher starts holds this pipe, so it ends with the last one.
        yield* Stream.runDrain(started.getOutputFd(3));
        assert.strictEqual(Number(yield* started.exitCode), 0);

        const ran = (yield* fs.readFileString(calls))
          .split(/\s+/)
          .filter((word) => word.startsWith(`${root}/`))
          .map((word) => path.basename(word))
          .sort();
        assert.deepStrictEqual(ran, [...expected], `${place} ${args[0]}`);
      }
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
