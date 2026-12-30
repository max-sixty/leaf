import { BunHttpClient } from "@effect/platform-bun";
import { assert, it } from "@effect/vitest";
import {
  DateTime,
  Deferred,
  Effect,
  Exit,
  Fiber,
  type FileSystem,
  Option,
  type Path,
  PlatformError,
  Schema,
  Scope,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";
import { runMainProcess } from "../commands/cli-test-helpers";
import { startDetached } from "../platform/detached";
import { FileLock } from "../platform/file-lock";
import { openFileDescriptor } from "../platform/fs-ops";
import { ProcessInfo } from "../platform/process-info";
import { launcher } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { BridgeError, runBridgeClient, runBridgeServe, SandboxBridge } from "./bridge";
import { Harnesses } from "./harnesses/index";
import { Hooks } from "./hooks";
import { BRIDGE_ADDRESS, BRIDGE_SESSION, SESSION_LIFECYCLE } from "./schemas";
import { Sessions } from "./sessions";
import { agentWorkspaceLayer, DEAD_PID, withEnv, Workspace } from "./test-helpers";

const BridgeTestLayer = agentWorkspaceLayer({
  prefix: "leaf-bridge-",
  agentOpts: { http: BunHttpClient.layer },
});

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
      duration: "10 seconds",
      orElse: () => Effect.die(`timed out waiting for ${description}`),
    }),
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
const here = { kind: "pid", pid: process.pid } as const;

/** Serve with `sweep` in place of the sweep for live sessions, until the bridge ends. */
const serve = Effect.fn("test.serve")(function* (
  dir: string,
  sweep: SandboxBridge["Service"]["hasLiveSessions"],
) {
  const lease = yield* (yield* SandboxBridge).ensureSession(key, "first", here);
  const answer = yield* openFileDescriptor(`${dir}/answer`, "write");
  const fds = [answer, Option.getOrThrow(lease).fd];
  yield* (yield* Sessions).endSession("first");
  return yield* runBridgeServe([
    key,
    ...fds.flatMap((fd) => ["--starter", `${fd}`]),
  ]).pipe(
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
    "streams stdout/stderr incrementally, forwards stdin/env/cwd/exit-code, enforces Bearer auth, and atomically ensures session + bridge lease",
    () =>
      Effect.gen(function* () {
        const { at, dir, fs } = yield* Workspace;
        const bridge = yield* SandboxBridge;
        const server = yield* bridge.startServer({
          bridgeKey: "test-key",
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
        assert.strictEqual(unauthErr.status, 401);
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
        assert.strictEqual(badCwdErr.status, 400);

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

        // 4. Atomic ensureSession: first caller wins the bridge lease and clears stale address;
        // second caller registers its session and sees None while lease is held.
        const home = yield* StateHome;
        assert.isUndefined(yield* bridge.readAddress("test-key"));

        const leaseScope = yield* Scope.make();
        const wonLease = yield* bridge
          .ensureSession("test-key", "s-live", {
            kind: "pid",
            pid: process.pid,
          })
          .pipe(Scope.provide(leaseScope));
        assert.isTrue(Option.isSome(wonLease));
        // Winning the lease removed the stale address written before the lease existed.
        assert.isUndefined(yield* bridge.readAddress("test-key"));

        // Publish fresh address while holding lease -> readAddress returns it.
        yield* BRIDGE_ADDRESS.write(home.bridgePath("test-key", "json"), {
          port: server.port,
          token: server.token,
          pid: process.pid,
        });
        const addr = yield* bridge.readAddress("test-key");
        assert.isDefined(addr);
        assert.strictEqual(addr!.port, server.port);
        assert.strictEqual(addr!.token, server.token);

        // Second ensureSession registers its session and returns None because lease is held.
        const secondLease = yield* bridge
          .ensureSession("test-key", "s-dead", {
            kind: "pid",
            pid: DEAD_PID,
          })
          .pipe(Effect.scoped);
        assert.isTrue(Option.isNone(secondLease));
        assert.isTrue(yield* bridge.hasLiveSessions("test-key"));

        yield* Scope.close(leaseScope, Exit.void);
        assert.isUndefined(yield* bridge.readAddress("test-key"));

        // 5. ensureSession returns a close-only StartLock: passing it to startDetached
        // and closing the parent scope keeps the bridge flock held by the detached child!
        const locks = yield* FileLock;
        const handoffGate = at("handoff.gate");
        const handoffChild = at("handoff-bridge.ts");
        yield* fs.writeFileString(
          handoffChild,
          `
import * as fs from "node:fs";
const idx = process.argv.indexOf("--starter");
const answerFd = Number(process.argv[idx + 1]);
const lockFd = Number(process.argv[idx + 2]);
fs.writeSync(answerFd, JSON.stringify({ pid: process.pid }) + "\\n");
fs.closeSync(answerFd);
while (!fs.existsSync(${JSON.stringify(handoffGate)})) {
  await Bun.sleep(15);
}
fs.closeSync(lockFd);
`,
        );
        const handoffScope = yield* Scope.make();
        const handoffLease = yield* bridge
          .ensureSession("handoff-key", "s-handoff", {
            kind: "pid",
            pid: process.pid,
          })
          .pipe(Scope.provide(handoffScope));
        if (Option.isNone(handoffLease)) assert.fail("expected StartLock");
        assert.strictEqual(handoffLease.value._tag, "StartLock");

        const started = yield* startDetached({
          command: process.execPath,
          args: ["--no-install", handoffChild],
          what: "bridge handoff child",
          lock: handoffLease.value,
          cwd: dir,
          answerSchema: Schema.Struct({ pid: Schema.Int }),
        });
        assert.isTrue(started.pid > 0);

        // Closing the parent's StartLock scope MUST NOT unlock the detached child's flock!
        yield* Scope.close(handoffScope, Exit.void);
        const handoffLockPath = home.bridgePath("handoff-key", "lock");
        assert.isTrue(yield* locks.probeHeld(handoffLockPath));
        const blocked = yield* bridge
          .ensureSession("handoff-key", "s-other", {
            kind: "pid",
            pid: process.pid,
          })
          .pipe(Effect.scoped);
        assert.isTrue(Option.isNone(blocked));

        // Once the detached child exits, the lease becomes free.
        yield* fs.writeFileString(handoffGate, "exit");
        yield* waitUntil(
          locks.probeHeld(handoffLockPath).pipe(Effect.map((held) => !held)),
          "detached bridge child lease release",
        );
        assert.isFalse(yield* locks.probeHeld(handoffLockPath));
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
        yield* waitUntil(
          proc.pidAlive(childPid).pipe(Effect.map((alive) => !alive)),
          "bridge child termination after client disconnect",
        );
        assert.isFalse(yield* proc.pidAlive(childPid));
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
import { LiveBridgeClientLayer } from ${JSON.stringify(liveLayerMod)};

const layer = LiveBridgeClientLayer.pipe(Layer.provideMerge(BunServices.layer));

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
        : { ok: false, status: exit.failure.status, message: exit.failure.message };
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

        // 2. Proxy 403 refusal surfaces cleanly as BridgeError with status 403.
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
          status?: number;
          message?: string;
        };
        assert.strictEqual(refusedJson.ok, false);
        assert.strictEqual(refusedJson.status, 403);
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
import { LiveBridgeClientLayer } from ${JSON.stringify(liveLayerMod)};

const layer = LiveBridgeClientLayer.pipe(Layer.provideMerge(BunServices.layer));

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
        yield* waitUntil(
          fs.exists(pidFile).pipe(Effect.orElseSucceed(() => false)),
          "proxied bridge child PID file",
        );
        const proxiedChildPid = Number.parseInt(
          (yield* fs.readFileString(pidFile)).trim(),
          10,
        );
        assert.isTrue(yield* proc.pidAlive(proxiedChildPid));
        assert.strictEqual(seenUrls.length, 3);

        yield* clientHandle.kill({ killSignal: "SIGTERM" });
        yield* waitUntil(
          proc.pidAlive(proxiedChildPid).pipe(Effect.map((alive) => !alive)),
          "proxied bridge child termination after client kill",
        );
        assert.isFalse(yield* proc.pidAlive(proxiedChildPid));
      }),
  );

  it.effect("a background job keeps the bridge while the job stands", () =>
    Effect.gen(function* () {
      const { env, fs, stateHome } = yield* Workspace;
      const harnesses = yield* Harnesses;
      const bridge = yield* SandboxBridge;
      const job = `${stateHome}/job`;
      yield* fs.makeDirectory(job);
      yield* fs.writeFileString(`${job}/state.json`, '{"sessionId": "bg-job"}');
      const owner = yield* harnesses.fromEnv.pipe(
        Effect.flatMap((h) => harnesses.owner(h!)),
        withEnv({
          ...env,
          CLAUDE_CODE_SESSION_ID: "bg-job",
          CLAUDE_PID: String(DEAD_PID),
          CLAUDE_JOB_DIR: job,
        }),
      );
      assert.deepStrictEqual(owner, { kind: "job", dir: job });
      yield* bridge.ensureSession(key, "bg-job", owner);
      assert.isTrue(yield* bridge.hasLiveSessions(key));
      yield* fs.remove(`${job}/state.json`);
      assert.isFalse(yield* bridge.hasLiveSessions(key));
    }),
  );

  it.effect("each process of a session keeps the bridge, until the session ends", () =>
    Effect.gen(function* () {
      const home = yield* StateHome;
      const sessions = yield* Sessions;
      const bridge = yield* SandboxBridge;
      const register = Effect.gen(function* () {
        yield* bridge.ensureSession(key, "resumed", here);
        yield* bridge.ensureSession(key, "resumed", {
          kind: "pid",
          pid: DEAD_PID,
        });
        return yield* sessions.ensure("resumed", here);
      });

      const started = yield* register;
      assert.isTrue(yield* bridge.hasLiveSessions(key));
      yield* SESSION_LIFECYCLE.write(home.sessionFile("resumed", "lifecycle"), {
        ...started,
        endedAt: yield* DateTime.now,
      });
      assert.isFalse(yield* bridge.hasLiveSessions(key));

      yield* register;
      yield* sessions.endSession("resumed");
      assert.isFalse(yield* bridge.hasLiveSessions(key));
      assert.deepStrictEqual(yield* BRIDGE_SESSION.glob(home.sessionsDir), []);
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
      assert.isFalse(yield* fs.exists(home.bridgePath(key, "lock")));
    }),
  );

  it.effect("a bridged command fails at once where no bridge holds the lease", () =>
    Effect.gen(function* () {
      const { env } = yield* Workspace;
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
      for (const address of [undefined, { port: other.port!, token: "t", pid: 1 }]) {
        if (address !== undefined) {
          yield* BRIDGE_ADDRESS.write(home.bridgePath(key, "json"), address);
        }
        const ran = yield* runMainProcess(["_bridge-run", "--version"], {
          env: { ...env, HTTP_PROXY: undefined, http_proxy: undefined },
        });
        assert.strictEqual(ran.exitCode, 1);
        assert.include(ran.stderr, "no Leaf bridge is running");
        assert.notInclude(ran.stderr, "127.0.0.1");
      }
      assert.isFalse(contacted);
    }),
  );
});

it.layer(BridgeTestLayer, {
  buildPerTest: true,
})("agents/bridge (TestClock)", (it) => {
  it.effect("waits for a slow bridge, then sends its arguments verbatim", () =>
    Effect.gen(function* () {
      const home = yield* StateHome;
      const fileLock = yield* FileLock;
      const bridge = yield* SandboxBridge;
      const files = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
      const lock = home.bridgePath(key, "lock");
      const leaf = yield* launcher();
      yield* bridge.ensureSession(key, "slow", here);

      let polls = 0;
      const sent: Array<ReadonlyArray<string>> = [];
      const run = (args: ReadonlyArray<string>) =>
        runBridgeClient(args, key).pipe(
          Effect.provideService(FileLock, {
            ...fileLock,
            probeHeld: Effect.fnUntraced(function* (path) {
              polls += 1;
              // The bridge publishes its address after more polls than refusals allow.
              if (polls === 52) {
                const address = { port: 1, token: "slow", pid: process.pid };
                yield* BRIDGE_ADDRESS.write(home.bridgePath(key, "json"), address).pipe(
                  Effect.provideContext(files),
                  Effect.orDie,
                );
              }
              return yield* fileLock.probeHeld(path);
            }),
          }),
          Effect.provideService(SandboxBridge, {
            ...bridge,
            run: ({ request }) => {
              sent.push([request.executable, ...request.args]);
              return Effect.succeed(7);
            },
          }),
          asTimePasses("100 millis"),
        );
      assert.isTrue(yield* fileLock.probeHeld(lock));
      for (const args of [["--version"], ["--help"], ["--root", "--", "x"]]) {
        assert.strictEqual(yield* run(args), 7);
        const [executable, ...rest] = sent.pop()!;
        assert.strictEqual(executable, process.execPath);
        assert.isTrue(
          rest.some((arg) => arg.startsWith(leaf.replace("/bin/leaf", "/server"))),
        );
        assert.deepStrictEqual(rest.slice(-args.length), args);
      }
      assert.isAbove(polls, 51);
    }),
  );

  it.effect(
    "refuses when bridge.lock is held but the bridge never publishes its address",
    () =>
      Effect.gen(function* () {
        const home = yield* StateHome;
        const fileLock = yield* FileLock;
        const bridge = yield* SandboxBridge;
        yield* bridge.ensureSession(key, "stuck", here);
        assert.isTrue(yield* fileLock.probeHeld(home.bridgePath(key, "lock")));
        const code = yield* runBridgeClient(["--version"], key).pipe(
          asTimePasses("1 second"),
        );
        assert.strictEqual(code, 1);
      }),
  );

  it.effect("a session registered as the bridge retires keeps its lease held", () =>
    Effect.gen(function* () {
      const { dir } = yield* Workspace;
      const { bridgePath } = yield* StateHome;
      const bridge = yield* SandboxBridge;
      const sessions = yield* Sessions;
      const leased = (yield* FileLock).probeHeld(bridgePath(key, "lock"));
      let sweeps = 0;
      const served = yield* serve(
        dir,
        Effect.fnUntraced(function* () {
          sweeps += 1;
          const live = yield* bridge.hasLiveSessions(key);
          if (sweeps === 1) {
            assert.isFalse(live);
            // A hook registers its session before the bridge acts on that sweep.
            yield* Effect.scoped(bridge.ensureSession(key, "late", here)).pipe(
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

  it.effect("a bridge ends once its sweep fails", () =>
    Effect.gen(function* () {
      const { dir } = yield* Workspace;
      const lock = (yield* StateHome).bridgePath(key, "lock");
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
