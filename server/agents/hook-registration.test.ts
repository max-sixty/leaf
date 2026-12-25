/**
 * Each harness's registration of Leaf's hooks: harness naming, Codex trust
 * statusMessage bounds, carrying-hook timeouts, Claude Code background watch
 * (`background-watch.ts`), SessionStart compact/resume/fork wiring, Codex
 * async SessionEnd, `--if-claimed`, and Codex startup claiming without prompt.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  ConfigProvider,
  DateTime,
  Duration,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Path,
  Stream,
} from "effect";
import { HttpClient, HttpClientError } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { runMainCliWithStdin } from "../commands/cli-test-helpers";
import { HARNESS_IDENTITY_ENV_VARS, SANDBOX_ENV_VARS } from "../platform/env";
import { FileLock } from "../platform/file-lock";
import { Leases, SERVER_LOCK } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import { RefusedError } from "../platform/refusals";
import { readEnv } from "../platform/util";
import { withActivatedPage } from "../records/activation";
import { withPageTransaction } from "../records/transaction";
import { PageServices, SERVICE, SERVICE_FILE } from "../serving/service-record";
import { RevisionCache } from "../source/revisions";
import { canonicalPath, EVENTS_FILE, KERNEL_PROTOCOL } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { SandboxBridge } from "./bridge";
import { Claims } from "./claims";
import { Completions } from "./completions";
import { Delivery } from "./delivery";
import { Harnesses } from "./harnesses/index";
import { HOOK_TIMEOUT_SECONDS } from "./harnesses/types";
import { HookTransport } from "./hook-transport";
import { Hooks } from "./hooks";
import { Presence } from "./presence";
import { Reconnect } from "./reconnect";
import { ServerControl } from "./server-control";
import { Sessions } from "./sessions";
import { Thread } from "./thread";
import { Wake } from "./wake";

const utf8Encoder = new TextEncoder();

const REGISTRATIONS = {
  "claude-code": "hooks/hooks.json",
  codex: "hooks/codex.json",
  antigravity: "hooks.json",
} as const;

type RegisteredHarness = keyof typeof REGISTRATIONS;

interface RegisteredHookEntry {
  readonly type?: string;
  readonly command: string;
  readonly timeout?: number;
  readonly async?: boolean;
  readonly asyncRewake?: boolean;
  readonly statusMessage?: string;
}

interface RegisteredHookGroup {
  readonly matcher?: string;
  readonly hooks: ReadonlyArray<RegisteredHookEntry>;
}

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

const getPluginRoot = Path.Path.useSync((pathService) =>
  pathService.resolve(import.meta.dirname, "../.."),
);

const collectStreamText = (stream: Stream.Stream<Uint8Array, unknown>) =>
  stream.pipe(Stream.decodeText(), Stream.mkString);

/** Minimal POSIX shell word splitter matching `shlex.split` for hook commands. */
const splitShellWords = (input: string): Array<string> => {
  const words: Array<string> = [];
  let current = "";
  let inToken = false;
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (quote === "'") {
      if (ch === "'") quote = null;
      else current += ch;
    } else if (quote === '"') {
      if (ch === '"') quote = null;
      else if (ch === "\\" && i + 1 < input.length) {
        current += input[i + 1]!;
        i += 1;
      } else current += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      inToken = true;
    } else if (ch === "\\" && i + 1 < input.length) {
      current += input[i + 1]!;
      inToken = true;
      i += 1;
    } else if (/\s/.test(ch)) {
      if (inToken) {
        words.push(current);
        current = "";
        inToken = false;
      }
    } else {
      current += ch;
      inToken = true;
    }
  }
  if (inToken) words.push(current);
  return words;
};

const loadRegistrations = (harness: RegisteredHarness) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const root = yield* getPluginRoot;
    const raw = JSON.parse(
      yield* fs.readFileString(pathService.join(root, REGISTRATIONS[harness])),
    ) as Record<string, unknown>;
    if (harness === "antigravity") {
      const leaf = raw["leaf"] as Record<
        string,
        ReadonlyArray<Record<string, unknown>>
      >;
      const normalized: Record<string, ReadonlyArray<RegisteredHookGroup>> = {};
      for (const [event, entries] of Object.entries(leaf)) {
        normalized[event] = entries.map((entry) =>
          "hooks" in entry
            ? (entry as unknown as RegisteredHookGroup)
            : { hooks: [entry as unknown as RegisteredHookEntry] },
        );
      }
      return normalized;
    }
    return raw["hooks"] as Record<string, ReadonlyArray<RegisteredHookGroup>>;
  });

const registeredHookCommand = (harness: RegisteredHarness, event: string) =>
  loadRegistrations(harness).pipe(
    Effect.map((regs) => {
      const syncHooks = (regs[event] ?? []).flatMap((reg) =>
        reg.hooks.filter((hook) => !hook.asyncRewake),
      );
      assert.strictEqual(
        syncHooks.length,
        1,
        `sync hook count for ${harness}:${event}`,
      );
      return syncHooks[0]!.command;
    }),
  );

const registeredHookArguments = (harness: RegisteredHarness, event: string) =>
  registeredHookCommand(harness, event).pipe(
    Effect.map((command) => splitShellWords(command.split(" || ", 1)[0]!).slice(1)),
  );

const registeredWatch = () =>
  loadRegistrations("claude-code").pipe(
    Effect.map((regs) => {
      const watches = (regs["Stop"] ?? []).flatMap((reg) =>
        reg.hooks.filter((hook) => Boolean(hook.asyncRewake)),
      );
      assert.strictEqual(watches.length, 1);
      return watches[0]!;
    }),
  );

const startHook = (source: string) =>
  loadRegistrations("claude-code").pipe(
    Effect.map((regs) => {
      const hooks = (regs["SessionStart"] ?? [])
        .filter((reg) => reg.matcher === source)
        .flatMap((reg) => reg.hooks);
      assert.strictEqual(hooks.length, 1, `SessionStart matcher=${source}`);
      return hooks[0]!;
    }),
  );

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

const waitUntil = (
  predicate: Effect.Effect<boolean>,
  description: string,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    while (!(yield* predicate)) {
      yield* Effect.sleep("20 millis");
    }
  }).pipe(
    Effect.timeoutOrElse({
      duration: Duration.seconds(30),
      orElse: () => Effect.die(`timed out waiting for ${description}`),
    }),
  );

const NoopServerControlLayer = Layer.succeed(
  ServerControl,
  ServerControl.of({
    revive: () => Effect.undefined,
    moveServer: () => Effect.void,
  }),
);

const DeadHttpLayer = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.fail(
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({
          request,
          cause: new Error("unreachable"),
        }),
      }),
    ),
  ),
);

const makeHooksLayer = (
  env: Record<string, string | undefined>,
  procLayer: Layer.Layer<ProcessInfo> = Layer.orDie(
    ProcessInfo.layer.pipe(Layer.provide(BunServices.layer)),
  ),
) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const infra = Layer.mergeAll(
    StateHome.layer.pipe(Layer.provide(envLayer)),
    Layer.orDie(FileLock.layer),
    procLayer,
    RevisionCache.layer,
    DeadHttpLayer,
    envLayer,
  );
  const mid = Layer.mergeAll(
    Leases.layerNoDeps,
    NoopServerControlLayer,
    Sessions.layer,
    PageServices.layer,
  ).pipe(Layer.provideMerge(infra));
  const harnessesLayer = Harnesses.layer.pipe(Layer.provideMerge(mid));
  const claimsEtc = Layer.mergeAll(
    Claims.layer,
    SandboxBridge.layer,
    Completions.layer,
  ).pipe(Layer.provideMerge(harnessesLayer));
  const presenceLayer = Presence.layer.pipe(Layer.provideMerge(claimsEtc));
  const deliveryLayer = Delivery.layer.pipe(Layer.provideMerge(presenceLayer));
  const opsLayer = Layer.mergeAll(
    Wake.layer,
    Thread.layer,
    Reconnect.layer,
    HookTransport.layer,
  ).pipe(Layer.provideMerge(deliveryLayer));
  return Hooks.layer.pipe(
    Layer.provideMerge(opsLayer),
    Layer.provideMerge(BunServices.layer),
  );
};

const createMinimalPage = (parentDir: string, name = "page") =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const pageDir = yield* canonicalPath(pathService.join(parentDir, name));
    yield* fs.makeDirectory(pageDir, { recursive: true });
    yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
    yield* fs.writeFileString(
      pathService.join(pageDir, "layer.json"),
      JSON.stringify({
        format: `leaf-layer/${KERNEL_PROTOCOL}`,
        packages: ["default"],
      }),
    );
    yield* fs.writeFileString(
      pathService.join(pageDir, "index.html"),
      "<!doctype html><html><head><title>Hook Reg</title></head><body><main><p>Hello</p></main></body></html>",
    );
    return pageDir;
  });

const holdServingIncarnation = (pageDir: string, port = 1) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const fileLock = yield* FileLock;
    const serverId = "test-incarnation-1";
    yield* SERVICE.write(pathService.join(pageDir, SERVICE_FILE), {
      host: "127.0.0.1",
      bind: "127.0.0.1",
      port,
      enabled: true,
      lifetime: "persistent",
      runtime: {},
      serverId,
    });
    const lockPath = pathService.join(pageDir, SERVER_LOCK);
    yield* fs.writeFileString(lockPath, serverId);
    yield* fileLock.acquire(lockPath);
  });

describe("agents/hook-registration", () => {
  it.live("each harness registration names its harness", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const root = yield* getPluginRoot;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-hreg-names-" });

      // All 4 hook harnesses match Harnesses specs.
      yield* Effect.gen(function* () {
        const harnesses = yield* Harnesses;
        for (const name of ["claude-code", "codex", "antigravity", "pi"] as const) {
          assert.isDefined(harnesses.spec(name), name);
        }
      }).pipe(Effect.provide(makeHooksLayer({ XDG_STATE_HOME: dir })));

      const codexManifest = JSON.parse(
        yield* fs.readFileString(pathService.join(root, ".codex-plugin/plugin.json")),
      ) as { hooks: string };
      assert.strictEqual(codexManifest.hooks, "./hooks/codex.json");

      const agyManifest = JSON.parse(
        yield* fs.readFileString(
          pathService.join(root, ".antigravity-plugin/plugin.json"),
        ),
      ) as { name: string };
      assert.strictEqual(agyManifest.name, "leaf");

      for (const harness of Object.keys(REGISTRATIONS) as Array<RegisteredHarness>) {
        const regs = yield* loadRegistrations(harness);
        const hooks = Object.values(regs).flatMap((groups) =>
          groups.flatMap((group) => group.hooks),
        );
        const named: Array<string> = [];
        for (const hook of hooks) {
          const words = splitShellWords(hook.command);
          if (words.includes("hook")) {
            const idx = words.indexOf("--harness");
            assert.isAtLeast(idx, 0, hook.command);
            named.push(words[idx + 1]!.replace(/;$/, ""));
          }
        }
        assert.isAbove(named.length, 0, harness);
        assert.deepStrictEqual([...new Set(named)], [harness]);
        assert.strictEqual(
          hooks.some((hook) => Boolean(hook.asyncRewake)),
          harness === "claude-code",
        );
      }

      const moduleText = yield* fs.readFileString(
        pathService.join(root, "hooks/claude-code.ts"),
      );
      const moduleHarnesses = [
        ...new Set(
          [...moduleText.matchAll(/"--harness",\s*"([\w-]+)"/g)].map((m) => m[1]!),
        ),
      ];
      assert.deepStrictEqual(moduleHarnesses, ["claude-code"]);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("Codex names each hook it asks the user to trust within 38 characters", () =>
    Effect.gen(function* () {
      const regs = yield* loadRegistrations("codex");
      for (const [event, groups] of Object.entries(regs)) {
        for (const group of groups) {
          for (const hook of group.hooks) {
            const name = hook.statusMessage ?? "";
            assert.isTrue(
              name.startsWith("Leaf: ") && name.length <= 38,
              `${event}: ${JSON.stringify(name)} (len=${name.length})`,
            );
          }
        }
      }
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live("every carrying hook has the timeout Leaf counts on", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const root = yield* getPluginRoot;

      for (const harness of ["codex", "antigravity"] as const) {
        const events =
          harness === "antigravity"
            ? (["PreInvocation", "Stop"] as const)
            : (["UserPromptSubmit", "Stop"] as const);
        const regs = yield* loadRegistrations(harness);
        for (const event of events) {
          const syncHooks = (regs[event] ?? []).flatMap((reg) =>
            reg.hooks.filter((hook) => !hook.asyncRewake),
          );
          assert.strictEqual(syncHooks.length, 1, `${harness}:${event}`);
          assert.strictEqual(
            syncHooks[0]!.timeout,
            HOOK_TIMEOUT_SECONDS,
            `${harness}:${event}`,
          );
        }
      }

      for (const runner of ["pi.ts", "claude-code.ts"]) {
        const text = yield* fs.readFileString(pathService.join(root, "hooks", runner));
        const matches = [...text.matchAll(/^const HOOK_TIMEOUT_MS = ([\d_]+);?$/gm)];
        assert.strictEqual(matches.length, 1, runner);
        const parsed = Number(matches[0]![1]!.replaceAll("_", ""));
        assert.strictEqual(parsed, HOOK_TIMEOUT_SECONDS * 1000, runner);
      }
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live("the registered watch hook wakes the session", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const root = yield* getPluginRoot;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-watch-hook-" });
      const stateHome = pathService.join(dir, "state");
      const pageDir = yield* createMinimalPage(dir);
      const command = (yield* registeredWatch()).command;

      const env = {
        XDG_STATE_HOME: stateHome,
        CLAUDE_CODE_SESSION_ID: "s1",
        CLAUDE_PID: String(process.pid),
        LEAF_DELIVERS: String(process.pid),
      };
      const layer = makeHooksLayer(env);

      yield* Effect.gen(function* () {
        const harnesses = yield* Harnesses;
        const claims = yield* Claims;
        const sessions = yield* Sessions;

        yield* withActivatedPage(pageDir, () => Effect.void);
        const ccHarness = (yield* harnesses.fromEnv)!;
        const claim = yield* claims.prepare(ccHarness, pageDir, dir);
        yield* claims.publish(pageDir, claim);
        yield* sessions.recordHookSeen("s1");
        yield* holdServingIncarnation(pageDir, 1);
        yield* sessions.closeTurn("s1");

        yield* withPageTransaction(pageDir, {}, (txn) =>
          txn.appendAdmitted({
            kind: "comment",
            author: "user",
            revision: 1,
            text: "hi",
          }),
        );

        const runWatch = (extraEnv?: Readonly<Record<string, string | undefined>>) =>
          runProcess("sh", ["-c", command], {
            env: {
              ...env,
              CLAUDE_PLUGIN_ROOT: root,
              ...extraEnv,
            },
            stdin: JSON.stringify({ hook_event_name: "Stop", session_id: "s1" }),
          });

        const woke = yield* runWatch();
        assert.strictEqual(woke.exitCode, 2, woke.stderr);
        assert.strictEqual(woke.stdout, "");
        assert.isTrue(woke.stderr.startsWith(`${pageDir} has new input`), woke.stderr);

        // The wake quotes the user whole, past what a pipe holds at once.
        const pasted = `${"seed ".repeat(40_000)}but not on Sunday`;
        yield* withPageTransaction(pageDir, {}, (txn) =>
          txn.appendAdmitted({
            kind: "comment",
            author: "user",
            revision: 1,
            text: pasted,
          }),
        );
        const largeWoke = yield* runWatch();
        assert.strictEqual(largeWoke.exitCode, 2, largeWoke.stderr);
        assert.include(largeWoke.stderr, pasted);

        // Where LEAF_DELIVERS is absent or from another process, the watch stands down.
        for (const delivers of ["", "another process"]) {
          const down = yield* runWatch({ LEAF_DELIVERS: delivers });
          assert.deepStrictEqual(down, { exitCode: 0, stdout: "", stderr: "" });
        }

        // Startup or runtime failures in Leaf (even exit 2) surface as nonblocking exit 1.
        const broken = pathService.join(dir, "broken-plugin");
        yield* fs.makeDirectory(pathService.join(broken, "hooks/scripts"), {
          recursive: true,
        });
        yield* fs.makeDirectory(pathService.join(broken, "server/vendor"), {
          recursive: true,
        });
        yield* fs.makeDirectory(pathService.join(broken, "server/platform"), {
          recursive: true,
        });
        yield* fs.makeDirectory(pathService.join(broken, "bin"), { recursive: true });
        yield* fs.writeFileString(
          pathService.join(broken, "server/platform/start.js"),
          'console.error("broken leaf"); process.exit(2);\n',
        );
        yield* fs.copyFile(
          pathService.join(root, "server/vendor/tsconfig.json"),
          pathService.join(broken, "server/vendor/tsconfig.json"),
        );
        yield* fs.copyFile(
          pathService.join(root, "hooks/scripts/background-watch.ts"),
          pathService.join(broken, "hooks/scripts/background-watch.ts"),
        );
        yield* fs.copyFile(
          pathService.join(root, "bin/leaf"),
          pathService.join(broken, "bin/leaf"),
        );
        yield* fs.chmod(pathService.join(broken, "bin/leaf"), 0o755);

        const failed = yield* runWatch({ CLAUDE_PLUGIN_ROOT: broken });
        assert.strictEqual(failed.exitCode, 1);
        assert.strictEqual(failed.stdout, "");
        assert.isTrue(failed.stderr.startsWith("Leaf watch failed"), failed.stderr);
        assert.include(failed.stderr, "broken leaf");

        // An install Claude Code deleted under a running session wakes nothing.
        const gone = yield* runWatch({
          CLAUDE_PLUGIN_ROOT: pathService.join(dir, "deleted"),
        });
        assert.deepStrictEqual(gone, { exitCode: 0, stdout: "", stderr: "" });
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "the message that wakes a session says where nothing hands it its input",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-wake-msg-" });
        const stateHome = pathService.join(dir, "state");
        const pageDir = yield* createMinimalPage(dir);

        const silentLayer = makeHooksLayer({
          XDG_STATE_HOME: stateHome,
          CLAUDE_CODE_SESSION_ID: "cc-silent",
          CLAUDE_PID: String(process.pid),
        });

        const asked = yield* Effect.gen(function* () {
          const harnesses = yield* Harnesses;
          const claims = yield* Claims;
          const wake = yield* Wake;
          const hooks = yield* Hooks;

          yield* withActivatedPage(pageDir, () => Effect.void);
          const ccHarness = (yield* harnesses.fromEnv)!;
          const claim = yield* claims.prepare(ccHarness, pageDir, dir);
          yield* claims.publish(pageDir, claim);

          const { record } = yield* withPageTransaction(pageDir, {}, (txn) =>
            txn.appendAdmitted({
              kind: "comment",
              author: "user",
              revision: 1,
              text: "hi",
            }),
          );

          const wokenWith = () =>
            withPageTransaction(pageDir, {}, (txn) =>
              wake.inputLine(txn.pageDir, txn.events, [record]),
            );

          assert.include(yield* wokenWith(), `\`leaf wait ${pageDir}\` hands you`);

          // A compaction's command hook runs without LEAF_DELIVERS and hands over nothing.
          const compacted = {
            hook_event_name: "SessionStart",
            source: "compact",
            session_id: "cc-silent",
          };
          yield* hooks.cmdHook("claude-code", compacted, {
            emit: () => Effect.void,
          });
          assert.include(yield* wokenWith(), `\`leaf wait ${pageDir}\` hands you`);
          return record;
        }).pipe(Effect.provide(silentLayer));

        // Once LEAF_DELIVERS matches CLAUDE_PID, the module delivers so wake says it arrives.
        const deliveringLayer = makeHooksLayer({
          XDG_STATE_HOME: stateHome,
          CLAUDE_CODE_SESSION_ID: "cc-silent",
          CLAUDE_PID: String(process.pid),
          LEAF_DELIVERS: String(process.pid),
        });
        yield* Effect.gen(function* () {
          const hooks = yield* Hooks;
          const wake = yield* Wake;
          yield* hooks.cmdHook(
            "claude-code",
            {
              hook_event_name: "SessionStart",
              source: "compact",
              session_id: "cc-silent",
            },
            { emit: () => Effect.void },
          );
          const line = yield* withPageTransaction(pageDir, {}, (txn) =>
            wake.inputLine(txn.pageDir, txn.events, [asked]),
          );
          assert.include(line, "arrives with this message");
        }).pipe(Effect.provide(deliveringLayer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a resume takes the session up without holding its first reply", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const root = yield* getPluginRoot;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-resume-hook-" });
      const stateHome = pathService.join(dir, "state");
      const pageDir = yield* createMinimalPage(dir);

      const env = {
        XDG_STATE_HOME: stateHome,
        CLAUDE_CODE_SESSION_ID: "s1",
        CLAUDE_PID: String(process.pid),
      };
      const layer = makeHooksLayer(env);

      yield* Effect.gen(function* () {
        const harnesses = yield* Harnesses;
        const claims = yield* Claims;
        const sessions = yield* Sessions;

        yield* withActivatedPage(pageDir, () => Effect.void);
        const ccHarness = (yield* harnesses.fromEnv)!;
        const claim = yield* claims.prepare(ccHarness, pageDir, dir);
        yield* claims.publish(pageDir, claim);
        yield* sessions.endHarnessInstance("s1");

        const hook = yield* startHook("resume");
        assert.strictEqual(hook.async, true);

        const ran = yield* runProcess("sh", ["-c", hook.command], {
          env: {
            XDG_STATE_HOME: stateHome,
            CLAUDE_PLUGIN_ROOT: root,
            CLAUDE_PID: String(process.pid),
          },
          stdin: JSON.stringify({
            hook_event_name: "SessionStart",
            source: "resume",
            session_id: "s1",
          }),
        });
        assert.strictEqual(ran.exitCode, 0, ran.stderr);
        assert.strictEqual(ran.stdout, "");
        assert.isTrue(yield* claims.isActive(yield* claims.read(pageDir)));
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a fork launches Leaf only where a conversation was moved", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const hook = yield* startHook("fork");
      assert.isNotTrue(hook.async);

      for (const job of [null, "copied", "moved"] as const) {
        const dir = yield* fs.makeTempDirectoryScoped({
          prefix: `leaf-fork-${job ?? "none"}-`,
        });
        yield* writeStub(pathService.join(dir, "bin/leaf"), "echo ran");
        const env: Record<string, string | undefined> = {
          CLAUDE_PLUGIN_ROOT: dir,
          CLAUDE_JOB_DIR: undefined,
        };
        if (job !== null) {
          const record =
            job === "moved"
              ? { sessionId: "s2", movedFromSessionId: "s1" }
              : { sessionId: "s2" };
          yield* fs.writeFileString(
            pathService.join(dir, "state.json"),
            JSON.stringify(record, null, 2),
          );
          env["CLAUDE_JOB_DIR"] = dir;
        }
        const ran = yield* runProcess("sh", ["-c", hook.command], {
          env,
          stdin: "{}",
        });
        assert.strictEqual(ran.exitCode, 0, ran.stderr);
        assert.strictEqual(ran.stdout, job === "moved" ? "ran\n" : "");
      }
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a compaction tells the agent what to reread", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const root = yield* getPluginRoot;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-compact-hook-" });
      const stateHome = pathService.join(dir, "state");
      const pageDir = yield* createMinimalPage(dir);

      const env = {
        XDG_STATE_HOME: stateHome,
        CLAUDE_CODE_SESSION_ID: "s1",
        CLAUDE_PID: String(process.pid),
      };
      const layer = makeHooksLayer(env);

      yield* Effect.gen(function* () {
        const harnesses = yield* Harnesses;
        const claims = yield* Claims;
        yield* withActivatedPage(pageDir, () => Effect.void);
        const ccHarness = (yield* harnesses.fromEnv)!;
        const claim = yield* claims.prepare(ccHarness, pageDir, dir);
        yield* claims.publish(pageDir, claim);

        const hook = yield* startHook("compact");
        const ran = yield* runProcess("sh", ["-c", hook.command], {
          env: {
            XDG_STATE_HOME: stateHome,
            CLAUDE_PLUGIN_ROOT: root,
            CLAUDE_PID: String(process.pid),
          },
          stdin: JSON.stringify({
            hook_event_name: "SessionStart",
            source: "compact",
            session_id: "s1",
          }),
        });
        assert.strictEqual(ran.exitCode, 0, ran.stderr);
        const told = (
          JSON.parse(ran.stdout) as {
            hookSpecificOutput: { additionalContext: string };
          }
        ).hookSpecificOutput.additionalContext;
        assert.include(told, pageDir);
        assert.include(told, "reread");
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("cancelling the background registration never wakes the session", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const root = yield* getPluginRoot;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-cancel-watch-" });

      const project = pathService.join(dir, "plugin");
      const supervisor = pathService.join(project, "hooks/scripts/background-watch.ts");
      yield* fs.makeDirectory(pathService.dirname(supervisor), { recursive: true });
      yield* fs.copyFile(
        pathService.join(root, "hooks/scripts/background-watch.ts"),
        supervisor,
      );

      // Stub `bin/leaf` catches SIGTERM, prints to stdout/stderr, and exits 0.
      const stubScript = pathService.join(dir, "stub-leaf.ts");
      yield* fs.writeFileString(
        stubScript,
        `import * as fs from "node:fs";
process.on("SIGTERM", () => {
  console.log("not a delivery");
  console.error("cancelled");
  process.exit(0);
});
fs.writeFileSync(process.argv[process.argv.length - 1]!, "");
setInterval(() => {}, 60_000);
`,
      );
      yield* writeStub(
        pathService.join(project, "bin/leaf"),
        `exec "${process.execPath}" --no-install "${stubScript}" "$@"`,
      );

      const ready = pathService.join(dir, "ready");
      const handle = yield* spawner.spawn(
        ChildProcess.make(
          process.execPath,
          ["--no-install", "--no-env-file", "--config=/dev/null", supervisor, ready],
          {
            env: {
              ...SCRUBBED_SUBPROCESS_ENV,
              LEAF_DELIVERS: "1",
              CLAUDE_PID: "1",
            },
            extendEnv: true,
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
          },
        ),
      );

      yield* waitUntil(
        fs.exists(ready).pipe(Effect.orElseSucceed(() => false)),
        "the child watch to start",
      );
      yield* handle.kill({ killSignal: "SIGTERM" });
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
      assert.strictEqual(stdout, "");
      assert.strictEqual(stderr, "");
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("registered hook failures remain nonblocking and visible", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const root = yield* getPluginRoot;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-hook-fail-" });
      const stateHome = pathService.join(dir, "state");
      yield* fs.makeDirectory(pathService.join(stateHome, "leaf"), { recursive: true });

      for (const harness of ["codex", "antigravity"] as const) {
        const command = yield* registeredHookCommand(harness, "Stop");
        const crashed = yield* runProcess("/bin/sh", ["-c", command], {
          cwd: root,
          env: {
            XDG_STATE_HOME: stateHome,
            CLAUDE_PLUGIN_ROOT: root,
            PLUGIN_ROOT: root,
          },
          stdin: "not a hook payload",
        });
        assert.strictEqual(crashed.exitCode, 1, `${harness}: ${crashed.stderr}`);
        assert.strictEqual(crashed.stdout, "", harness);
        assert.include(crashed.stderr, "hook expects", harness);
      }
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("every registered hook runs through Bun without Python or uv", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const root = yield* getPluginRoot;
      const cases: ReadonlyArray<readonly [RegisteredHarness, string]> = [
        ["codex", "SessionStart"],
        ["codex", "Stop"],
        ["codex", "UserPromptSubmit"],
        ["codex", "PostToolUse"],
        ["codex", "Interrupt"],
        ["antigravity", "PreInvocation"],
        ["antigravity", "Stop"],
      ];

      for (const [harness, event] of cases) {
        const dir = yield* fs.makeTempDirectoryScoped({
          prefix: `leaf-bun-only-${harness}-${event}-`,
        });
        const project = yield* canonicalPath(pathService.join(dir, "plugin"));
        const launcherPath = pathService.join(project, "bin/leaf");
        yield* fs.makeDirectory(pathService.dirname(launcherPath), { recursive: true });
        yield* fs.copyFile(pathService.join(root, "bin/leaf"), launcherPath);
        yield* fs.chmod(launcherPath, 0o755);
        yield* fs.makeDirectory(pathService.join(project, "server/platform"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(project, "server/platform/start.js"),
          "// Leaf\n",
        );

        const stateHome = pathService.join(dir, "state");
        yield* fs.makeDirectory(pathService.join(stateHome, "leaf"), {
          recursive: true,
        });

        const tools = pathService.join(dir, "tools");
        yield* writeBunStub(pathService.join(tools, "bun"), {
          version: "1.4.5",
          body: 'printf \'%s\\n\' "$@" > "$BUN_CALLED"\n/bin/cat > "$BUN_INPUT"',
        });
        yield* writeStub(
          pathService.join(tools, "python3"),
          'printf called > "$PYTHON_CALLED"\nexit 99',
        );
        yield* writeStub(
          pathService.join(tools, "uv"),
          'printf called > "$UV_CALLED"\nexit 99',
        );

        const pythonCalled = pathService.join(dir, "python-called");
        const uvCalled = pathService.join(dir, "uv-called");
        const bunCalled = pathService.join(dir, "bun-called");
        const bunInput = pathService.join(dir, "bun-input");
        const payload = JSON.stringify({
          hook_event_name: event,
          session_id: "hook-harness",
        });

        const command = yield* registeredHookCommand(harness, event);
        const expectedArgs = yield* registeredHookArguments(harness, event);

        const done = yield* runProcess("/bin/sh", ["-c", command], {
          cwd: project,
          env: {
            PATH: `${tools}:/usr/bin:/bin`,
            XDG_STATE_HOME: stateHome,
            CLAUDE_PLUGIN_ROOT: project,
            PLUGIN_ROOT: project,
            PYTHON_CALLED: pythonCalled,
            UV_CALLED: uvCalled,
            BUN_CALLED: bunCalled,
            BUN_INPUT: bunInput,
          },
          stdin: payload,
        });

        assert.deepStrictEqual(
          done,
          { exitCode: 0, stdout: "", stderr: "" },
          `${harness}:${event}`,
        );
        assert.deepStrictEqual(
          (yield* fs.readFileString(bunCalled)).trimEnd().split("\n"),
          [
            "--no-install",
            "--no-env-file",
            "--config=/dev/null",
            `--tsconfig-override=${project}/server/vendor/tsconfig.json`,
            `${project}/server/platform/start.js`,
            ...expectedArgs,
          ],
          `${harness}:${event}`,
        );
        assert.strictEqual(yield* fs.readFileString(bunInput), payload);
        assert.isFalse(yield* fs.exists(pythonCalled));
        assert.isFalse(yield* fs.exists(uvCalled));
      }
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a Codex session ends however slowly Leaf starts", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const root = yield* getPluginRoot;
      const ambientPath = (yield* readEnv("PATH")) ?? "/usr/bin:/bin";
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-slow-end-" });
      const stateHome = pathService.join(dir, "state");
      const pageDir = yield* createMinimalPage(dir);

      const env = {
        XDG_STATE_HOME: stateHome,
        CLAUDE_CODE_SESSION_ID: "s1",
        CLAUDE_PID: String(process.pid),
      };
      const layer = makeHooksLayer(env);

      yield* Effect.gen(function* () {
        const harnesses = yield* Harnesses;
        const claims = yield* Claims;

        yield* withActivatedPage(pageDir, () => Effect.void);
        const ccHarness = (yield* harnesses.fromEnv)!;
        const claim = yield* claims.prepare(ccHarness, pageDir, dir);
        yield* claims.publish(pageDir, claim);
        assert.isTrue(yield* claims.isActive(yield* claims.read(pageDir)));

        const returned = pathService.join(dir, "returned");
        const slowBin = pathService.join(dir, "slow-bin");
        yield* writeStub(
          pathService.join(slowBin, "bun"),
          `case "$*" in --version | *"--print Bun.version") exec "${process.execPath}" "$@" ;; esac\n` +
            `while [ ! -e "${returned}" ]; do sleep 0.05; done\n` +
            `exec "${process.execPath}" "$@"`,
        );

        const command = yield* registeredHookCommand("codex", "SessionEnd");
        const ran = yield* runProcess("/bin/sh", ["-c", command], {
          env: {
            PATH: `${slowBin}:${ambientPath}`,
            XDG_STATE_HOME: stateHome,
            PLUGIN_ROOT: root,
          },
          stdin: JSON.stringify({ hook_event_name: "SessionEnd", session_id: "s1" }),
        });
        // Hook returned and closed its output BEFORE `returned` existed!
        yield* fs.writeFileString(returned, "");
        assert.deepStrictEqual(ran, { exitCode: 0, stdout: "", stderr: "" });

        yield* waitUntil(
          claims.read(pageDir).pipe(
            Effect.flatMap((resolved) => claims.isActive(resolved)),
            Effect.map((active) => !active),
            Effect.orElseSucceed(() => false),
          ),
          "the Codex session to end",
        );
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("Codex tool hook leaves unclaimed sessions untouched", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-codex-tool-" });
      const stateHome = pathService.join(dir, "state");
      const pageDir = yield* createMinimalPage(dir);
      const session = "s-codex-tool";

      const env = {
        XDG_STATE_HOME: stateHome,
        CLAUDE_CODE_SESSION_ID: session,
        CLAUDE_PID: String(process.pid),
      };
      const layer = makeHooksLayer(env);

      const postToolArgs = yield* registeredHookArguments("codex", "PostToolUse");
      const stopArgs = yield* registeredHookArguments("codex", "Stop");

      const runCodexCli = (event: "PostToolUse" | "Stop", sid: string) =>
        runMainCliWithStdin(
          event === "PostToolUse" ? postToolArgs : stopArgs,
          JSON.stringify({ hook_event_name: event, session_id: sid }),
          { env: { ...SCRUBBED_SUBPROCESS_ENV, XDG_STATE_HOME: stateHome } },
        ).pipe(
          Effect.map((res) => {
            assert.strictEqual(res.exitCode, 0, res.stderr);
            return res.stdout;
          }),
        );

      yield* Effect.gen(function* () {
        const sessions = yield* Sessions;
        const claims = yield* Claims;
        const harnesses = yield* Harnesses;

        const hooksRan = (sid: string) =>
          sessions.readState(sid).pipe(Effect.map((state) => state?.hooksRan === true));
        const clearHooksRan = (sid: string) =>
          sessions.updateState(sid, (state) =>
            Effect.succeed([{ ...state, hooksRan: false }, undefined] as const),
          );

        assert.strictEqual(yield* runCodexCli("PostToolUse", session), "");
        assert.isFalse(yield* hooksRan(session));

        assert.strictEqual(yield* runCodexCli("Stop", session), "");
        assert.isTrue(yield* hooksRan(session));

        // Claiming a page makes PostToolUse run in full for this session only.
        yield* withActivatedPage(pageDir, () => Effect.void);
        const ccHarness = (yield* harnesses.fromEnv)!;
        const claim = yield* claims.prepare(ccHarness, pageDir, dir);
        yield* claims.publish(pageDir, claim);
        yield* clearHooksRan(session);

        assert.strictEqual(yield* runCodexCli("PostToolUse", session), "");
        assert.isTrue(yield* hooksRan(session));

        assert.strictEqual(yield* runCodexCli("PostToolUse", "another-session"), "");
        assert.isFalse(yield* hooksRan("another-session"));
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("Codex startup can claim its first page without a prompt", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const cases = [
        { nativeSession: "dispatched-chat", started: true },
        { nativeSession: "dispatched-chat", started: false },
        { nativeSession: "another-chat", started: true },
      ] as const;

      const codexStartGroups =
        (yield* loadRegistrations("codex"))["SessionStart"] ?? [];

      const fakeProcLayer = Layer.succeed(
        ProcessInfo,
        ProcessInfo.of({
          pidAlive: () => Effect.succeed(true),
          processInfo: () => Effect.succeed({ ppid: 1, name: "codex" }),
          ancestry: () => Effect.succeed([{ pid: 123, name: "codex" }]),
          processArgv: () => Effect.succeed(["codex", "app-server"]),
        }),
      );

      for (const testCase of cases) {
        const dir = yield* fs.makeTempDirectoryScoped({
          prefix: `leaf-codex-startup-${testCase.nativeSession}-${testCase.started}-`,
        });
        const stateHome = pathService.join(dir, "state");
        const pageDir = yield* createMinimalPage(dir);
        const sid = "dispatched-chat";
        const source = pathService.join(dir, "native.jsonl");
        const opened = "2026-11-30T12:00:00.000Z";
        yield* fs.writeFileString(
          source,
          `${JSON.stringify({ type: "session_meta", payload: { id: testCase.nativeSession } })}\n` +
            (testCase.started
              ? `${JSON.stringify({
                  type: "event_msg",
                  timestamp: opened,
                  payload: { type: "task_started", turn_id: "first-turn" },
                })}\n`
              : ""),
        );

        const layer = makeHooksLayer(
          { XDG_STATE_HOME: stateHome, CODEX_HOME: pathService.join(dir, "codex") },
          fakeProcLayer,
        );

        yield* Effect.gen(function* () {
          const sessions = yield* Sessions;
          const hooks = yield* Hooks;
          const harnesses = yield* Harnesses;
          const claims = yield* Claims;

          assert.isNull(yield* sessions.readLifecycle(sid));
          for (const reg of codexStartGroups) {
            if (new RegExp(reg.matcher ?? "").test("startup")) {
              yield* hooks.cmdHook(
                "codex",
                {
                  hook_event_name: "SessionStart",
                  source: "startup",
                  session_id: sid,
                  transcript_path: source,
                },
                { emit: () => Effect.void },
              );
            }
          }

          const codexHarness = {
            name: "codex" as const,
            session: sid,
            agent: "Codex",
          };

          if (testCase.nativeSession !== sid) {
            assert.isNull(yield* sessions.readLifecycle(sid));
            const exit = yield* Effect.exit(harnesses.owner(codexHarness));
            assert.isTrue(Exit.isFailure(exit));
            if (Exit.isFailure(exit)) {
              const err = exit.cause.reasons[0];
              assert.strictEqual(err?._tag, "Fail");
              if (err?._tag === "Fail") {
                assert.instanceOf(err.error, RefusedError);
                assert.include(err.error.reason, "validated native transcript");
              }
            }
            return;
          }

          yield* withActivatedPage(pageDir, () => Effect.void);
          const claim = yield* claims.prepare(codexHarness, pageDir, dir);
          yield* claims.publish(pageDir, claim);

          const resolved = yield* claims.read(pageDir);
          assert.isNotNull(resolved);
          assert.isTrue(yield* claims.isActive(resolved));

          const turnRecord = yield* sessions.readLifecycle(sid);
          assert.isNotNull(turnRecord);
          assert.strictEqual(turnRecord!.transcriptPath, source);
          if (testCase.started) {
            assert.strictEqual(turnRecord!.turn.kind, "open");
            if (turnRecord!.turn.kind === "open") {
              assert.strictEqual(turnRecord!.turn.id, "first-turn");
              assert.strictEqual(DateTime.formatIso(turnRecord!.turn.openedAt), opened);
            }
          } else {
            assert.strictEqual(turnRecord!.turn.kind, "unstarted");
          }
        }).pipe(Effect.provide(layer));
      }
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
