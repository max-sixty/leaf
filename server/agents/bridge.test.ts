import { BunHttpClient } from "@effect/platform-bun";
import { assert, it } from "@effect/vitest";
import {
  Deferred,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  PlatformError,
  Scope,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";
import { runMainProcess } from "../commands/cli-test-helpers";
import { FileLock } from "../platform/file-lock";
import { openFileDescriptor } from "../platform/fs-ops";
import { ProcessInfo } from "../platform/process-info";
import { launcher } from "../storage/files";
import { StateHome } from "../storage/state-home";
import {
  BridgeError,
  helperAllowedPath,
  runBridgeClient,
  runBridgeServe,
  SandboxBridge,
} from "./bridge";
import { Hooks } from "./hooks";
import { BRIDGE_SESSION } from "./schemas";
import { Sessions } from "./sessions";
import {
  agentWorkspaceLayer,
  DEAD_PID,
  waitForPidFile,
  waitUntilDead,
  withEnv,
  Workspace,
} from "./test-helpers";

/** A machine whose user has allowed the bridge. */
const BridgeTestLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const { fs, path } = yield* Workspace;
    const allowed = yield* helperAllowedPath;
    yield* fs.makeDirectory(path.dirname(allowed), { recursive: true });
    yield* fs.writeFileString(allowed, "");
  }),
).pipe(
  Layer.provideMerge(
    agentWorkspaceLayer({
      prefix: "leaf-bridge-",
      extraEnv: (dir, path) => ({ XDG_CONFIG_HOME: path.join(dir, "config") }),
      agentOpts: { http: BunHttpClient.layer },
    }),
  ),
  Layer.orDie,
);

/** Run `work` as the test clock passes, since its files and processes take real time. */
const asTimePasses =
  (step: "100 millis" | "1 second" = "1 second") =>
  <A, E, R>(work: Effect.Effect<A, E, R>) =>
    TestClock.adjust(step).pipe(
      Effect.andThen(TestClock.withLive(Effect.sleep("1 millis"))),
      Effect.forever,
      Effect.raceFirst(work),
    );

const key = "claude-code";
const addressOf = (port: number) =>
  JSON.stringify({ port, token: "tok", pid: process.pid });

/** Serve with `sweep` in place of the sweep for live sessions, until the bridge ends. */
const serve = Effect.fn("test.serve")(function* (
  dir: string,
  sweep: SandboxBridge["Service"]["hasLiveSessions"],
) {
  yield* (yield* SandboxBridge).ensureSession(key, "first", DEAD_PID);
  const answer = yield* openFileDescriptor(`${dir}/answer`, "write");
  return yield* runBridgeServe([key, "--starter", `${answer}`]).pipe(
    Effect.updateService(SandboxBridge, (bridge) => ({
      ...bridge,
      hasLiveSessions: sweep,
    })),
    asTimePasses("1 second"),
    Effect.exit,
  );
});

it.layer(BridgeTestLayer, {
  excludeTestServices: true,
  buildPerTest: true,
})("agents/bridge", (it) => {
  it.effect(
    "streams stdout/stderr incrementally, forwards stdin/env/cwd/exit-code, enforces Bearer auth, and manages session markers and the lease",
    () =>
      Effect.gen(function* () {
        const { at, dir, fs } = yield* Workspace;
        const bridge = yield* SandboxBridge;
        const server = yield* bridge.startServer({
          keepaliveInterval: "60 millis",
        });

        // 1. Wrong Bearer token is rejected with 401 without spawning anything.
        const markerFile = at("must-not-exist");
        const unauthErr = yield* bridge
          .run({
            url: server.url,
            token: "wrong-token",
            request: {
              executable: process.execPath,
              args: [
                "--no-install",
                "-e",
                `require("node:fs").writeFileSync(${JSON.stringify(markerFile)}, "x")`,
              ],
              cwd: dir,
              env: {},
            },
          })
          .pipe(Effect.flip);
        assert.instanceOf(unauthErr, BridgeError);
        assert.include(unauthErr.message, "(401)");
        assert.isFalse(yield* fs.exists(markerFile));

        // 2. Relative cwd is rejected with 400.
        const badCwdErr = yield* bridge
          .run({
            url: server.url,
            token: server.token,
            request: {
              executable: process.execPath,
              args: ["-e", ""],
              cwd: "relative/path",
              env: {},
            },
          })
          .pipe(Effect.flip);
        assert.instanceOf(badCwdErr, BridgeError);
        assert.include(badCwdErr.message, "(400)");

        // 3. True incremental streaming: chunk 1 arrives BEFORE gate opens for chunk 2!
        const gatePath = at("stream.gate");
        const gotChunk1 = yield* Deferred.make<void>();
        const gotKeepalive = yield* Deferred.make<void>();
        const stdoutChunks: Array<string> = [];
        const stderrChunks: Array<string> = [];
        let keepalives = 0;

        const streamScript = `
import * as fs from "node:fs";
const input = Buffer.from(await new Response(Bun.stdin.stream()).arrayBuffer()).toString("latin1");
process.stdout.write("FIRST:" + input + ":" + process.env.BRIDGE_TEST_VAR + "\\n");
process.stderr.write("ERR-ONE\\n");
while (!fs.existsSync(${JSON.stringify(gatePath)})) {
  await Bun.sleep(15);
}
process.stdout.write("SECOND\\n");
process.exit(7);
`;

        const runFiber = yield* Effect.forkChild(
          bridge.run({
            url: server.url,
            token: server.token,
            request: {
              executable: process.execPath,
              args: ["--no-install", "-e", streamScript],
              cwd: dir,
              env: { BRIDGE_TEST_VAR: "hello-bridge" },
              stdin: Uint8Array.of(0xff, 0xfe, 0x61),
            },
            onStdout: (bytes) =>
              Effect.gen(function* () {
                const text = new TextDecoder().decode(bytes);
                stdoutChunks.push(text);
                if (text.includes("FIRST:")) {
                  yield* Deferred.succeed(gotChunk1, undefined);
                }
              }),
            onStderr: (bytes) =>
              Effect.sync(() => {
                stderrChunks.push(new TextDecoder().decode(bytes));
              }),
            onKeepalive: () =>
              Effect.gen(function* () {
                keepalives++;
                yield* Deferred.succeed(gotKeepalive, undefined);
              }),
          }),
        );

        // Chunk 1 MUST arrive before we create gatePath!
        yield* Deferred.await(gotChunk1);
        assert.isTrue(stdoutChunks.join("").includes("FIRST:ÿþa:hello-bridge"));
        assert.isFalse(stdoutChunks.join("").includes("SECOND"));

        // Wait for at least one keepalive frame, then release gate.
        yield* Deferred.await(gotKeepalive);
        yield* fs.writeFileString(gatePath, "go");

        const exitCode = yield* Fiber.join(runFiber);
        assert.strictEqual(exitCode, 7);
        assert.strictEqual(stdoutChunks.join(""), "FIRST:ÿþa:hello-bridge\nSECOND\n");
        assert.strictEqual(stderrChunks.join(""), "ERR-ONE\n");
        assert.isTrue(keepalives >= 1);
        assert.strictEqual(yield* server.activeCount, 0);

        // 4. ensureSession registers session markers and reports whether to start a bridge.
        const home = yield* StateHome;
        const locks = yield* FileLock;
        const leasePath = home.bridgePath("test-key", "lease");
        assert.isFalse(yield* locks.probeHeld(leasePath));

        const needsStart = yield* bridge.ensureSession(
          "test-key",
          "s-live",
          process.pid,
        );
        assert.isTrue(needsStart);

        const leaseScope = yield* Scope.make();
        const winner = yield* locks
          .supersede(leasePath, addressOf(server.port))
          .pipe(Scope.provide(leaseScope));

        // Second ensureSession registers its session and returns false because a bridge runs.
        const secondNeedsStart = yield* bridge.ensureSession(
          "test-key",
          "s-dead",
          DEAD_PID,
        );
        assert.isFalse(secondNeedsStart);
        assert.isTrue(yield* bridge.hasLiveSessions("test-key"));

        // 5. A racing runBridgeServe exits cleanly and leaves the winner its lease.
        const raceAnswerPath = at("race-answer");
        const raceAnswer = yield* openFileDescriptor(raceAnswerPath, "write");
        yield* runBridgeServe(["test-key", "--starter", `${raceAnswer}`]);
        const raceReply = JSON.parse(
          yield* fs.readFileString(raceAnswerPath),
        ) as Record<string, unknown>;
        assert.deepStrictEqual(raceReply, {});
        assert.isTrue(yield* winner.stillNamed);

        yield* Scope.close(leaseScope, Exit.void);
        assert.isFalse(yield* locks.probeHeld(leasePath));
      }),
  );

  it.effect(
    "terminates the child process group when the client disconnects mid-stream",
    () =>
      Effect.gen(function* () {
        const { dir } = yield* Workspace;
        const proc = yield* ProcessInfo;
        const bridge = yield* SandboxBridge;
        const server = yield* bridge.startServer({ keepaliveInterval: "50 millis" });
        const pidDeferred = yield* Deferred.make<number>();

        const fiber = yield* Effect.forkChild(
          bridge.run({
            url: server.url,
            token: server.token,
            request: {
              executable: process.execPath,
              args: [
                "--no-install",
                "-e",
                'process.stdout.write(String(process.pid) + "\\n"); await Bun.sleep(60000);',
              ],
              cwd: dir,
              env: {},
            },
            onStdout: (bytes) => {
              const parsed = Number.parseInt(
                new TextDecoder().decode(bytes).trim(),
                10,
              );
              return Number.isInteger(parsed) && parsed > 0
                ? Deferred.succeed(pidDeferred, parsed).pipe(Effect.asVoid)
                : Effect.void;
            },
          }),
        );

        const childPid = yield* Deferred.await(pidDeferred);
        assert.isTrue(yield* proc.pidAlive(childPid));

        // Interrupt the client request -> BunHttpServer aborts stream scope -> kills child!
        yield* Fiber.interrupt(fiber);
        yield* waitUntilDead(childPid);
      }),
  );

  it.effect(
    "streams through a local HTTP_PROXY via plain Bun fetch when NO_PROXY is unset and surfaces 403 refusals",
    () =>
      Effect.gen(function* () {
        const { at, dir, fs, path: pathService, stateHome } = yield* Workspace;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

        const seenUrls: Array<string> = [];
        let refuseNext = false;

        const proxyPort = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              async fetch(req) {
                seenUrls.push(req.url);
                if (refuseNext) {
                  return new Response("proxy refused", { status: 403 });
                }
                return fetch(req.url, {
                  method: req.method,
                  headers: req.headers,
                  body: req.body,
                  signal: req.signal,
                });
              },
            }),
          ),
          (proxy) => Effect.promise(() => proxy.stop(true)),
        ).pipe(Effect.map((proxy) => proxy.port));

        const bridge = yield* SandboxBridge;
        const server = yield* bridge.startServer({ keepaliveInterval: "50 millis" });

        const bridgeMod = pathService.resolve(import.meta.dirname, "bridge.ts");
        const liveLayerMod = pathService.resolve(import.meta.dirname, "live-layer.ts");
        const effectMod = pathService.resolve(
          import.meta.dirname,
          "../../node_modules/effect/dist/index.js",
        );
        const bunMod = pathService.resolve(
          import.meta.dirname,
          "../../node_modules/@effect/platform-bun/dist/index.js",
        );

        const clientScript = at("proxied-client.ts");
        yield* fs.writeFileString(
          clientScript,
          `
import { BunServices } from ${JSON.stringify(bunMod)};
import { Effect, Layer } from ${JSON.stringify(effectMod)};
import { SandboxBridge } from ${JSON.stringify(bridgeMod)};
import { LiveBridgeLayer } from ${JSON.stringify(liveLayerMod)};

const layer = LiveBridgeLayer.pipe(Layer.provideMerge(BunServices.layer));

const runOne = (args: ReadonlyArray<string>) =>
  SandboxBridge.use((b) =>
    Effect.gen(function* () {
      let out = "";
      let err = "";
      const exit = yield* b
        .run({
          url: ${JSON.stringify(server.url)},
          token: ${JSON.stringify(server.token)},
          request: {
            executable: process.execPath,
            args: [...args],
            cwd: ${JSON.stringify(dir)},
            env: {},
            stdin: new TextEncoder().encode("via-proxy"),
          },
          onStdout: (c) => Effect.sync(() => { out += new TextDecoder().decode(c); }),
          onStderr: (c) => Effect.sync(() => { err += new TextDecoder().decode(c); }),
        })
        .pipe(Effect.result);
      return exit._tag === "Success"
        ? { ok: true, code: exit.success, out, err }
        : { ok: false, message: exit.failure.message };
    }),
  ).pipe(Effect.provide(layer));

const res = await Effect.runPromise(
  runOne([
    "--no-install",
    "-e",
    'const body = await new Response(Bun.stdin.stream()).text(); process.stdout.write("PROXIED:" + body + "\\\\n"); process.stderr.write("PERR\\\\n"); process.exit(3);',
  ]),
);
process.stdout.write(JSON.stringify(res) + "\\n");
`,
        );

        const proxyEnv = {
          XDG_STATE_HOME: stateHome,
          HTTP_PROXY: `http://127.0.0.1:${proxyPort}`,
          NO_PROXY: undefined,
          no_proxy: undefined,
        };

        // 1. Plain Bun fetch routes through HTTP_PROXY when NO_PROXY/no_proxy are unset.
        const okRaw = yield* spawner.string(
          ChildProcess.make(process.execPath, ["--no-install", clientScript], {
            cwd: dir,
            env: proxyEnv,
            extendEnv: true,
          }),
        );
        const okJson = JSON.parse(okRaw.trim()) as {
          ok: boolean;
          code?: number;
          out?: string;
          err?: string;
        };
        assert.deepStrictEqual(okJson, {
          ok: true,
          code: 3,
          out: "PROXIED:via-proxy\n",
          err: "PERR\n",
        });
        assert.strictEqual(seenUrls.length, 1);
        assert.strictEqual(seenUrls[0], `${server.url}/run`);

        // 2. Proxy 403 refusal surfaces cleanly as a BridgeError that names it.
        refuseNext = true;
        const refusedRaw = yield* spawner.string(
          ChildProcess.make(process.execPath, ["--no-install", clientScript], {
            cwd: dir,
            env: proxyEnv,
            extendEnv: true,
          }),
        );
        const refusedJson = JSON.parse(refusedRaw.trim()) as {
          ok: boolean;
          message?: string;
        };
        assert.strictEqual(refusedJson.ok, false);
        assert.include(refusedJson.message, "(403)");
        assert.strictEqual(seenUrls.length, 2);

        // 3. Killing a proxied client mid-stream aborts the upstream request and kills the bridge child.
        refuseNext = false;
        const sleepClient = at("proxied-sleep-client.ts");
        const pidFile = at("proxied-child.pid");
        yield* fs.writeFileString(
          sleepClient,
          `
import * as fs from "node:fs";
import { BunServices } from ${JSON.stringify(bunMod)};
import { Effect, Layer } from ${JSON.stringify(effectMod)};
import { SandboxBridge } from ${JSON.stringify(bridgeMod)};
import { LiveBridgeLayer } from ${JSON.stringify(liveLayerMod)};

const layer = LiveBridgeLayer.pipe(Layer.provideMerge(BunServices.layer));

await Effect.runPromise(
  SandboxBridge.use((b) =>
    b.run({
      url: ${JSON.stringify(server.url)},
      token: ${JSON.stringify(server.token)},
      request: {
        executable: process.execPath,
        args: ["--no-install", "-e", 'process.stdout.write(String(process.pid) + "\\\\n"); await Bun.sleep(60000);'],
        cwd: ${JSON.stringify(dir)},
        env: {},
      },
      onStdout: (c) => Effect.sync(() => {
        const pid = new TextDecoder().decode(c).trim();
        if (pid.length > 0) fs.writeFileSync(${JSON.stringify(pidFile)}, pid);
      }),
    }),
  ).pipe(Effect.provide(layer)),
);
`,
        );

        const proc = yield* ProcessInfo;
        const clientHandle = yield* spawner.spawn(
          ChildProcess.make(process.execPath, ["--no-install", sleepClient], {
            cwd: dir,
            env: proxyEnv,
            extendEnv: true,
            stdin: "ignore",
            stdout: "ignore",
            stderr: "ignore",
          }),
        );
        const proxiedChildPid = yield* waitForPidFile(pidFile);
        assert.isTrue(yield* proc.pidAlive(proxiedChildPid));
        assert.strictEqual(seenUrls.length, 3);

        yield* clientHandle.kill({ killSignal: "SIGTERM" });
        yield* waitUntilDead(proxiedChildPid);
      }),
  );

  it.effect("carries nothing out once the user takes back their yes", () =>
    Effect.gen(function* () {
      const { at, dir, fs } = yield* Workspace;
      const bridge = yield* SandboxBridge;
      const server = yield* bridge.startServer();
      yield* fs.remove(yield* helperAllowedPath);
      const ran = at("must-not-exist");
      const refused = yield* bridge
        .run({
          url: server.url,
          token: server.token,
          request: { executable: "touch", args: [ran], cwd: dir, env: {} },
        })
        .pipe(Effect.flip);
      assert.include(refused.message, "(403)");
      assert.isFalse(yield* fs.exists(ran));
      assert.isFalse(yield* bridge.ensureSession(key, "unallowed", process.pid));
    }),
  );

  it.effect("only a process that has a session open keeps the bridge", () =>
    Effect.gen(function* () {
      const home = yield* StateHome;
      const bridge = yield* SandboxBridge;
      yield* bridge.ensureSession(key, "resumed", DEAD_PID);
      assert.isFalse(yield* bridge.hasLiveSessions(key));
      assert.deepStrictEqual(yield* BRIDGE_SESSION.glob(home.sessionsDir), []);

      // A session can be open in two processes, and one closing leaves the other's.
      yield* bridge.ensureSession(key, "resumed", process.pid);
      yield* bridge.ensureSession(key, "resumed", DEAD_PID);
      assert.isTrue(yield* bridge.hasLiveSessions(key));
      assert.lengthOf(yield* BRIDGE_SESSION.glob(home.sessionsDir), 1);
    }),
  );

  it.effect("a session that runs no leaf command starts no bridge", () =>
    Effect.gen(function* () {
      const { env, fs } = yield* Workspace;
      const hooks = yield* Hooks;
      for (const payload of [
        { hook_event_name: "SessionStart", source: "resume" },
        { hook_event_name: "UserPromptSubmit", turn_id: "t1", prompt: "hi" },
      ]) {
        const session = { session_id: "unbridged", ...payload };
        yield* hooks
          .dispatchHook("claude-code", session)
          .pipe(withEnv({ ...env, CLAUDE_PID: String(process.pid) }));
      }
      const home = yield* StateHome;
      assert.isFalse(yield* fs.exists(home.bridgePath(key, "lease")));
    }),
  );

  it.effect("a bridged command fails at once where no bridge holds the lease", () =>
    Effect.gen(function* () {
      const { env, fs } = yield* Workspace;
      const home = yield* StateHome;
      // The port of a bridge since gone may now be another listener's.
      let contacted = false;
      const other = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            fetch() {
              contacted = true;
              return new Response();
            },
          }),
        ),
        (server) => Effect.promise(() => server.stop(true)),
      );
      const lock = home.bridgePath(key, "lease");
      for (const leftBehind of [false, true]) {
        if (leftBehind) {
          yield* fs.makeDirectory(home.bridgeDir, { recursive: true });
          yield* fs.writeFileString(lock, addressOf(other.port!));
        }
        const ran = yield* runMainProcess(["_bridge-run", "--version"], {
          env: { ...env, HTTP_PROXY: undefined, http_proxy: undefined },
        });
        assert.strictEqual(ran.exitCode, 1);
        assert.include(ran.stderr, "found no Leaf bridge");
        assert.notInclude(ran.stderr, "127.0.0.1");
      }
      assert.isFalse(contacted);
    }),
  );
});

it.layer(BridgeTestLayer, {
  buildPerTest: true,
})("agents/bridge (TestClock)", (it) => {
  it.effect("sends a command's arguments to the bridge verbatim", () =>
    Effect.gen(function* () {
      const lock = (yield* StateHome).bridgePath(key, "lease");
      const bridge = yield* SandboxBridge;
      const leaf = yield* launcher();
      yield* bridge.ensureSession(key, "verbatim", process.pid);
      yield* (yield* FileLock).supersede(lock, addressOf(1));

      const sent: Array<ReadonlyArray<string>> = [];
      const run = (args: ReadonlyArray<string>) =>
        runBridgeClient(args, key).pipe(
          Effect.provideService(SandboxBridge, {
            ...bridge,
            run: ({ request }) => {
              sent.push([request.executable, ...request.args]);
              return Effect.succeed(7);
            },
          }),
        );
      for (const args of [["--version"], ["--help"], ["--root", "--", "x"]]) {
        assert.strictEqual(yield* run(args), 7);
        const [executable, ...rest] = sent.pop()!;
        assert.strictEqual(executable, process.execPath);
        assert.isTrue(
          rest.some((arg) => arg.startsWith(leaf.replace("/bin/leaf", "/server"))),
        );
        assert.deepStrictEqual(rest.slice(-args.length), args);
      }
    }),
  );

  it.effect(
    "a bridge whose lease another takes ends, though its sessions live on",
    () =>
      Effect.gen(function* () {
        const { dir } = yield* Workspace;
        const lock = (yield* StateHome).bridgePath(key, "lease");
        const locks = yield* FileLock;
        const successor = yield* Scope.Scope;
        let sweeps = 0;
        const served = yield* serve(
          dir,
          Effect.fnUntraced(function* () {
            sweeps += 1;
            yield* locks
              .supersede(lock, addressOf(1))
              .pipe(Scope.provide(successor), Effect.orDie);
            return true;
          }),
        );
        assert.isTrue(Exit.isSuccess(served));
        assert.strictEqual(sweeps, 1);
        assert.isTrue(yield* locks.probeHeld(lock));
      }),
  );

  it.effect("a session registered as the bridge retires keeps its lease held", () =>
    Effect.gen(function* () {
      const { dir } = yield* Workspace;
      const { bridgePath } = yield* StateHome;
      const bridge = yield* SandboxBridge;
      const sessions = yield* Sessions;
      const leased = (yield* FileLock).probeHeld(bridgePath(key, "lease"));
      let sweeps = 0;
      const served = yield* serve(
        dir,
        Effect.fnUntraced(function* () {
          sweeps += 1;
          const live = yield* bridge.hasLiveSessions(key);
          if (sweeps === 1) {
            assert.isFalse(live);
            // A hook registers its session before the bridge acts on that sweep.
            yield* Effect.scoped(bridge.ensureSession(key, "late", process.pid)).pipe(
              Effect.orDie,
            );
          }
          if (sweeps === 3) {
            assert.isTrue(live && (yield* leased));
            yield* sessions.endSession("late").pipe(Effect.orDie);
          }
          return live;
        }),
      );
      assert.isTrue(Exit.isSuccess(served));
      assert.isAbove(sweeps, 3);
      assert.isFalse(yield* leased);
    }),
  );

  it.effect(
    "retries briefly when the lease is momentarily unheld while a live session is registered",
    () =>
      Effect.gen(function* () {
        const home = yield* StateHome;
        const fileLock = yield* FileLock;
        const bridge = yield* SandboxBridge;
        yield* bridge.ensureSession(key, "retrying", process.pid);
        yield* fileLock.supersede(home.bridgePath(key, "lease"), addressOf(1));

        // Simulate the brief unlocked window during runBridgeServe's retirement recheck.
        let probes = 0;
        const code = yield* runBridgeClient(["--version"], key).pipe(
          Effect.provideService(FileLock, {
            ...fileLock,
            probeHeld: () =>
              Effect.sync(() => {
                probes += 1;
                return probes >= 3;
              }),
          }),
          Effect.provideService(SandboxBridge, {
            ...bridge,
            // The real sweep reads files, and the test clock can pass the grace meanwhile.
            hasLiveSessions: () => Effect.succeed(true),
            run: () => Effect.succeed(0),
          }),
          asTimePasses("100 millis"),
        );
        assert.strictEqual(code, 0);
        assert.strictEqual(probes, 3);
      }),
  );

  it.effect(
    "a bridge ends, a command it runs too, once the user takes back their yes",
    () =>
      Effect.gen(function* () {
        const { at, dir, env, fs } = yield* Workspace;
        const allowed = yield* helperAllowedPath;
        const { bridgePath } = yield* StateHome;
        const bridge = yield* SandboxBridge;
        const pidFile = at("pid");
        let running: Fiber.Fiber<unknown, unknown> | undefined;
        const caller = yield* Scope.Scope;
        const served = yield* serve(
          dir,
          Effect.fnUntraced(function* () {
            const address = JSON.parse(
              yield* fs.readFileString(bridgePath(key, "lease")),
            ) as { port: number; token: string };
            running ??= yield* bridge
              .run({
                url: `http://127.0.0.1:${address.port}`,
                token: address.token,
                request: {
                  executable: "sh",
                  args: ["-c", `echo $$ > ${pidFile}; exec sleep 60`],
                  cwd: dir,
                  env: { PATH: env["PATH"] ?? "" },
                },
              })
              .pipe(Effect.forkIn(caller));
            yield* waitForPidFile(pidFile).pipe(
              Effect.provideService(FileSystem.FileSystem, fs),
              TestClock.withLive,
            );
            yield* fs.remove(allowed);
            return true;
          }),
        );
        assert.isTrue(Exit.isSuccess(served));
        yield* waitUntilDead(yield* waitForPidFile(pidFile)).pipe(TestClock.withLive);
      }),
  );

  it.effect("a bridge ends once its sweep fails", () =>
    Effect.gen(function* () {
      const { dir } = yield* Workspace;
      const lock = (yield* StateHome).bridgePath(key, "lease");
      const broken = PlatformError.systemError({
        _tag: "Unknown",
        module: "FileSystem",
        method: "readDirectory",
        pathOrDescriptor: lock,
        description: "the sweep broke",
      });
      const served = yield* serve(dir, () => Effect.fail(broken));
      assert.isTrue(Exit.isFailure(served));
      assert.isFalse(yield* (yield* FileLock).probeHeld(lock));
    }),
  );
});
