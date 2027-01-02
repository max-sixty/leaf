/**
 * Codex App Server client, thread observer (`codex-observer.ts`), private
 * App Server lifetime (`app-server.ts`), WebSocket buffering, and provider
 * turn-start CAS tests (`sessions.ts`).
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  Cause,
  ConfigProvider,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Path,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import { StateHome } from "../storage/state-home";
import {
  type AppServerConnection,
  appServerHandshake,
  appServerRequest,
  connectAppServer,
  privateAppServer,
} from "./app-server";
import { startMockUnixAppServer } from "./app-server-test-helpers";
import { makeCodexObserver } from "./codex-observer";
import { Sessions } from "./sessions";

const sessionLayer = Layer.mergeAll(StateHome.layer, FileLock.layer, Leases.layer).pipe(
  (infra) =>
    Sessions.layer.pipe(
      Layer.provideMerge(infra),
      Layer.provideMerge(BunServices.layer),
    ),
);

const platformLayer = ProcessInfo.layer.pipe(Layer.provideMerge(BunServices.layer));

describe("agents/codex-observer & agents/app-server", () => {
  it.live(
    "waits for an App Server request answer with no timeout when silence is omitted",
    () =>
      Effect.gen(function* () {
        const sent: Array<string> = [];
        const slow: AppServerConnection = {
          send: (text) =>
            Effect.sync(() => {
              sent.push(text);
            }),
          receive: (timeout) =>
            timeout !== undefined
              ? Effect.fail(new Cause.TimeoutError("unexpected bound"))
              : Effect.succeed(
                  JSON.stringify({
                    id: 1,
                    result: { thread: { id: "codex-thread" } },
                  }),
                ),
        };

        const answer = yield* appServerRequest(slow, "thread/resume", 1, {});
        assert.deepStrictEqual(answer, { thread: { id: "codex-thread" } });
        assert.deepStrictEqual(JSON.parse(sent[0]!), {
          method: "thread/resume",
          id: 1,
          params: {},
        });
      }),
  );

  it.effect(
    "reports no dialog shown when the shared server is absent, stays silent, or replies in an unknown shape",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-dialog-" });

        // 1. Missing control socket -> null without throwing.
        const missingEnv = ConfigProvider.layer(
          ConfigProvider.fromEnvRecord({
            CODEX_HOME: pathService.join(root, "absent"),
          }),
        );
        const missing = yield* Effect.scoped(
          Effect.gen(function* () {
            const observer = yield* makeCodexObserver("codex-thread");
            return yield* observer.turnState;
          }),
        ).pipe(Effect.provide(missingEnv));
        assert.isNull(missing);

        // 2. Bad / silent server replies: null (silent timeout via TestClock), {},
        //    and { thread: { status: "active" } }.
        for (const [index, answer] of (
          [null, {}, { thread: { status: "active" } }] as const
        ).entries()) {
          const homeDir = pathService.join(root, `home-${index}`);
          const controlDir = pathService.join(homeDir, "app-server-control");
          yield* fs.makeDirectory(controlDir, { recursive: true });
          const sockPath = pathService.join(controlDir, "app-server-control.sock");
          const readReceived = yield* Deferred.make<void>();

          yield* Effect.scoped(
            Effect.gen(function* () {
              yield* startMockUnixAppServer(sockPath, (req, { send }) => {
                if (req["method"] === "initialize") {
                  send({ id: req["id"], result: {} });
                } else if ("id" in req) {
                  if (req["method"] === "thread/read") {
                    Deferred.doneUnsafe(readReceived, Exit.void);
                  }
                  if (answer !== null) {
                    send({ id: req["id"], result: answer });
                  }
                }
              });

              const envLayer = ConfigProvider.layer(
                ConfigProvider.fromEnvRecord({ CODEX_HOME: homeDir }),
              );
              const observer = yield* makeCodexObserver("codex-thread");
              if (answer === null) {
                const fiber = yield* Effect.forkChild(
                  observer.turnState.pipe(Effect.provide(envLayer)),
                );
                yield* Deferred.await(readReceived);
                yield* TestClock.adjust(Duration.seconds(5));
                assert.isNull(yield* Fiber.join(fiber));
              } else {
                assert.isNull(yield* observer.turnState.pipe(Effect.provide(envLayer)));
              }
            }),
          );
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "detects waitingOnApproval and waitingOnUserInput, reuses one handshake, and recovers after rejection or close",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const homeDir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-dialog-live-",
        });
        const controlDir = pathService.join(homeDir, "app-server-control");
        yield* fs.makeDirectory(controlDir, { recursive: true });
        const sockPath = pathService.join(controlDir, "app-server-control.sock");

        let initCount = 0;
        let nextReply:
          | { readonly ok: Record<string, unknown> }
          | { readonly err: string } = {
          ok: { thread: { status: { activeFlags: ["waitingOnApproval"] } } },
        };

        const server = yield* startMockUnixAppServer(sockPath, (req, { send }) => {
          if (req["method"] === "initialize") {
            initCount += 1;
            send({ id: req["id"], result: {} });
          } else if (req["method"] === "thread/read") {
            assert.strictEqual(
              (req["params"] as Record<string, unknown>)["threadId"],
              "codex-thread-42",
            );
            send(
              "err" in nextReply
                ? { id: req["id"], error: { message: nextReply.err } }
                : { id: req["id"], result: nextReply.ok },
            );
          }
        });

        const envLayer = ConfigProvider.layer(
          ConfigProvider.fromEnvRecord({ CODEX_HOME: homeDir }),
        );
        const observer = yield* makeCodexObserver("codex-thread-42");

        assert.strictEqual(
          yield* observer.turnState.pipe(Effect.provide(envLayer)),
          "awaiting_user",
        );
        assert.strictEqual(initCount, 1);

        nextReply = {
          ok: { thread: { status: { activeFlags: ["waitingOnUserInput"] } } },
        };
        assert.strictEqual(
          yield* observer.turnState.pipe(Effect.provide(envLayer)),
          "awaiting_user",
        );
        assert.strictEqual(initCount, 1);

        nextReply = { ok: { thread: { status: { type: "active", activeFlags: [] } } } };
        assert.strictEqual(
          yield* observer.turnState.pipe(Effect.provide(envLayer)),
          "busy",
        );
        for (const type of ["idle", "systemError"]) {
          nextReply = { ok: { thread: { status: { type } } } };
          assert.strictEqual(
            yield* observer.turnState.pipe(Effect.provide(envLayer)),
            "idle",
          );
        }
        assert.strictEqual(initCount, 1);

        // Rejected thread/read drops the connection and returns null; next call reconnects.
        nextReply = { err: "thread busy" };
        assert.isNull(yield* observer.turnState.pipe(Effect.provide(envLayer)));

        nextReply = {
          ok: { thread: { status: { activeFlags: ["waitingOnApproval"] } } },
        };
        assert.strictEqual(
          yield* observer.turnState.pipe(Effect.provide(envLayer)),
          "awaiting_user",
        );
        assert.strictEqual(initCount, 2);

        // A connection lost as Codex restarts doesn't say that the thread is unloaded,
        // even once another client is connected again.
        const other = yield* makeCodexObserver("codex-thread-42");
        assert.strictEqual(
          yield* other.turnState.pipe(Effect.provide(envLayer)),
          "awaiting_user",
        );
        server.closeAllConnections();
        const first = yield* Effect.raceFirst(
          observer.unloaded.pipe(Effect.as("unloaded")),
          other.turnState.pipe(
            Effect.repeat({ until: () => initCount === 4 }),
            Effect.as("reconnected"),
          ),
        ).pipe(Effect.provide(envLayer));
        assert.strictEqual(first, "reconnected");
        assert.strictEqual(
          yield* observer.turnState.pipe(Effect.provide(envLayer)),
          "awaiting_user",
        );
        assert.strictEqual(initCount, 5);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "stops a private App Server on scope exit, parent runMain exit, and reports early-exit output",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const proc = yield* ProcessInfo;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-private-as-" });

        const writeFakeCodex = (scriptPath: string, pidOut: string) =>
          fs
            .writeFileString(
              scriptPath,
              `#!/usr/bin/env bun
import * as fs from "node:fs";
fs.writeFileSync(${JSON.stringify(pidOut)}, String(process.pid));
const sock = process.argv[4].replace(/^unix:\\/\\//, "");
Bun.serve({ unix: sock, fetch() { return new Response("ok"); } });
`,
            )
            .pipe(Effect.andThen(fs.chmod(scriptPath, 0o755)));

        const pidFile = pathService.join(dir, "server.pid");
        const fakeCodex = pathService.join(dir, "fake-codex");
        yield* writeFakeCodex(fakeCodex, pidFile);

        // 1. Scope exit terminates the detached child and removes the user-only socket dir.
        let childPid = 0;
        let socketDir = "";
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { endpoint } = yield* privateAppServer(fakeCodex);
            assert.isTrue(endpoint.startsWith("unix://"));
            socketDir = pathService.dirname(endpoint.slice("unix://".length));
            assert.strictEqual((yield* fs.stat(socketDir)).mode & 0o777, 0o700);
            childPid = Number((yield* fs.readFileString(pidFile)).trim());
            assert.isTrue(yield* proc.pidAlive(childPid));
          }),
        );
        assert.isFalse(yield* proc.pidAlive(childPid));
        assert.isFalse(yield* fs.exists(socketDir));

        // 2. Parent Bun process exiting under `runMain` (normal finish and SIGTERM)
        //    unwinds `Scope` so the private App Server never outlives its parent.
        const repoRoot = yield* fs.realPath(
          pathService.resolve(import.meta.dirname, "../.."),
        );
        const appServerMod = pathService.join(repoRoot, "server/agents/app-server.ts");
        const runMainMod = pathService.join(repoRoot, "server/platform/run-main.ts");
        for (const mode of ["finish", "sigterm"] as const) {
          const modePidFile = pathService.join(dir, `parent-${mode}.pid`);
          const readyFile = pathService.join(dir, `ready-${mode}`);
          const fakeForMode = pathService.join(dir, `fake-${mode}`);
          yield* writeFakeCodex(fakeForMode, modePidFile);

          const holderScript = pathService.join(dir, `holder-${mode}.ts`);
          yield* fs.writeFileString(
            holderScript,
            `import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem } from "effect";
import { privateAppServer } from ${JSON.stringify(appServerMod)};
import { runMain } from ${JSON.stringify(runMainMod)};

runMain(
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      yield* privateAppServer(${JSON.stringify(fakeForMode)});
      yield* fs.writeFileString(${JSON.stringify(readyFile)}, "ready");
      ${mode === "sigterm" ? "yield* Effect.never;" : ""}
    }),
  ).pipe(Effect.provide(BunServices.layer)),
);
`,
          );

          const parent = yield* spawner.spawn(
            ChildProcess.make(process.execPath, [holderScript], {
              stdin: "ignore",
              stdout: "pipe",
              stderr: "pipe",
            }),
          );
          if (mode === "sigterm") {
            while (!(yield* fs.exists(readyFile))) {
              yield* Effect.sleep(Duration.millis(10));
            }
            yield* parent.kill({ killSignal: "SIGTERM" });
          }
          yield* parent.exitCode;
          const spawnedPid = Number((yield* fs.readFileString(modePidFile)).trim());
          assert.isFalse(
            yield* proc.pidAlive(spawnedPid),
            `private App Server pid ${spawnedPid} survived parent ${mode}`,
          );
        }

        // 3. Early exit before creating socket fails with RefusedError carrying stderr tail.
        const failing = pathService.join(dir, "failing-codex");
        yield* fs.writeFileString(
          failing,
          "#!/bin/sh\necho 'boom from fake codex' >&2\nexit 1\n",
        );
        yield* fs.chmod(failing, 0o755);
        const err = yield* Effect.scoped(privateAppServer(failing)).pipe(Effect.flip);
        assert.strictEqual(err._tag, "RefusedError");
        assert.include(err.reason, "boom from fake codex");
      }).pipe(Effect.scoped, Effect.provide(platformLayer)),
  );

  it.live(
    "opens a connection on a unix:// socket with the Leaf initialize/initialized handshake",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-as-hs-" });
        const sockPath = pathService.join(dir, "app-server.sock");
        const received: Array<Readonly<Record<string, unknown>>> = [];
        const handshaken = yield* Deferred.make<void>();

        const { endpoint } = yield* startMockUnixAppServer(
          sockPath,
          (msg, { send }) => {
            received.push(msg);
            if (msg["method"] === "initialize") {
              send({ id: msg["id"], result: {} });
            } else if (msg["method"] === "initialized") {
              Deferred.doneUnsafe(handshaken, Exit.void);
            }
          },
        );

        yield* Effect.scoped(
          Effect.gen(function* () {
            const conn = yield* connectAppServer(endpoint);
            yield* appServerHandshake(conn, 0, "test", "test");
            yield* Deferred.await(handshaken);
          }),
        );

        assert.deepStrictEqual(
          received.map((m) => m["method"]),
          ["initialize", "initialized"],
        );
        assert.deepStrictEqual(received[0]?.["params"], {
          clientInfo: { name: "test", title: "test", version: "0" },
          capabilities: { requestAttestation: false },
        });
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "keeps keepalive pongs readable behind a 64-notification backlog without dropping frames",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-as-backlog-" });
        const sockPath = pathService.join(dir, "app-server.sock");
        const notifications = 64;
        const sent = yield* Deferred.make<void>();
        const ponged = yield* Deferred.make<void>();

        const { endpoint } = yield* startMockUnixAppServer(
          sockPath,
          (msg, { send, ping }) => {
            if (msg["method"] !== "initialize") return;
            send({ id: msg["id"], result: {} });
            for (let i = 0; i < notifications; i++) {
              send({
                method: "thread/status/changed",
                params: { threadId: "codex-thread", status: { type: "idle" } },
              });
            }
            ping();
            Deferred.doneUnsafe(sent, Exit.void);
          },
          {
            onPong: () => {
              Deferred.doneUnsafe(ponged, Exit.void);
            },
          },
        );

        const received: Array<Record<string, unknown>> = [];
        yield* Effect.scoped(
          Effect.gen(function* () {
            const conn = yield* connectAppServer(endpoint);
            yield* appServerHandshake(conn, 0, "test", "test", {
              onNotification: (msg) => {
                received.push(msg);
              },
            });
            yield* Deferred.await(sent);
            // Keepalive pong must arrive while the 64 notifications remain unread.
            yield* Deferred.await(ponged);
            while (received.length < notifications) {
              received.push(
                JSON.parse(yield* conn.receive()) as Record<string, unknown>,
              );
            }
          }),
        );

        assert.strictEqual(received.length, notifications);
        assert.deepStrictEqual(
          new Set(received.map((m) => m["method"])),
          new Set(["thread/status/changed"]),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("provider startTurn cannot reopen a completed named turn", () =>
    Effect.gen(function* () {
      const sessions = yield* Sessions;
      yield* sessions.ensure("s-reopen", { kind: "pid", pid: process.pid });
      yield* sessions.promptTurn("s-reopen", "completed");
      yield* sessions.closeTurn("s-reopen", { turnId: "completed" });
      const expected = yield* sessions.readLifecycle("s-reopen");
      assert.isNotNull(expected);
      assert.isNull(yield* sessions.startTurn("s-reopen", "completed", expected));
      assert.deepStrictEqual(yield* sessions.readLifecycle("s-reopen"), expected);
    }).pipe(Effect.provide(sessionLayer)),
  );

  it.live(
    "provider startTurn accepts its own synchronous promptTurn and refuses competing turns or newer generations",
    () =>
      Effect.gen(function* () {
        const sessions = yield* Sessions;
        yield* sessions.ensure("s-sync", { kind: "pid", pid: process.pid });
        const expected = yield* sessions.readLifecycle("s-sync");
        assert.isNotNull(expected);

        const published = yield* sessions.promptTurn("s-sync", "returned-turn");
        assert.isNotNull(published);
        assert.deepStrictEqual(
          yield* sessions.startTurn("s-sync", "returned-turn", expected),
          published,
        );
        assert.deepStrictEqual(yield* sessions.readLifecycle("s-sync"), published);

        yield* sessions.promptTurn("s-sync", "competing-turn");
        const competing = yield* sessions.readLifecycle("s-sync");
        assert.isNotNull(competing);
        assert.isNull(yield* sessions.startTurn("s-sync", "returned-turn", expected));
        assert.deepStrictEqual(yield* sessions.readLifecycle("s-sync"), competing);

        yield* sessions.endSession("s-sync");
        yield* sessions.promptTurn("s-sync", "returned-turn");
        assert.isNull(yield* sessions.startTurn("s-sync", "returned-turn", expected));
      }).pipe(Effect.provide(sessionLayer)),
  );
});
