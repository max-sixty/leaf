/**
 * Codex App Server client, shared dialog probe (`codex-dialog.ts`), private
 * App Server lifetime (`app-server.ts`), WebSocket buffering, and provider
 * turn-start CAS tests (`sessions.ts`).
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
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
import { type WebSocketConnection, WebSocketTimeoutError } from "../platform/websocket";
import { StateHome } from "../storage/state-home";
import {
  appServerHandshake,
  appServerRequest,
  connectAppServer,
  privateAppServer,
} from "./app-server";
import { makeCodexDialog } from "./codex-dialog";
import { Sessions } from "./sessions";

const sessionLayer = Layer.mergeAll(StateHome.layer, FileLock.layer, Leases.layer).pipe(
  (infra) =>
    Sessions.layer.pipe(
      Layer.provideMerge(infra),
      Layer.provideMerge(BunServices.layer),
    ),
);

const platformLayer = ProcessInfo.layer.pipe(Layer.provideMerge(BunServices.layer));

interface MockServerOptions {
  readonly onUpgrade?: (request: Request) => void;
  readonly onPong?: () => void;
  readonly onMessage: (
    msg: Record<string, unknown>,
    ws: {
      send: (data: string) => void;
      ping: () => void;
      close: () => void;
    },
  ) => void;
}

const startUnixWsServer = (socketPath: string, options: MockServerOptions) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        unix: socketPath,
        fetch(request, server) {
          options.onUpgrade?.(request);
          if (server.upgrade(request)) return undefined;
          return new Response("upgrade required", { status: 426 });
        },
        websocket: {
          pong() {
            options.onPong?.();
          },
          message(ws, raw) {
            const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
            let parsed: Record<string, unknown>;
            try {
              parsed = JSON.parse(text) as Record<string, unknown>;
            } catch {
              return;
            }
            options.onMessage(parsed, {
              send: (data) => {
                ws.send(data);
              },
              ping: () => {
                ws.ping();
              },
              close: () => {
                ws.close();
              },
            });
          },
        },
      }),
    ),
    (server) =>
      Effect.sync(() => {
        server.stop(true);
      }),
  );

describe("agents/codex-dialog & agents/app-server", () => {
  it.live(
    "waits for an App Server request answer with no timeout when silence is omitted",
    () =>
      Effect.gen(function* () {
        const sent: Array<string> = [];
        const slow: WebSocketConnection = {
          send: (text) =>
            Effect.sync(() => {
              sent.push(text);
            }),
          receive: (timeout) =>
            timeout !== undefined
              ? Effect.fail(new WebSocketTimeoutError({ reason: "unexpected bound" }))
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

        // 1. Missing control socket -> false without throwing.
        const missingEnv = ConfigProvider.layer(
          ConfigProvider.fromEnvRecord({
            CODEX_HOME: pathService.join(root, "absent"),
          }),
        );
        const missingShown = yield* Effect.scoped(
          Effect.gen(function* () {
            const dialog = yield* makeCodexDialog("codex-thread");
            return yield* dialog.shown;
          }),
        ).pipe(Effect.provide(missingEnv));
        assert.isFalse(missingShown);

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
              yield* startUnixWsServer(sockPath, {
                onMessage(req, ws) {
                  if (req["method"] === "initialize") {
                    ws.send(JSON.stringify({ id: req["id"], result: {} }));
                  } else if ("id" in req) {
                    if (req["method"] === "thread/read") {
                      Deferred.doneUnsafe(readReceived, Exit.void);
                    }
                    if (answer !== null) {
                      ws.send(JSON.stringify({ id: req["id"], result: answer }));
                    }
                  }
                },
              });

              const envLayer = ConfigProvider.layer(
                ConfigProvider.fromEnvRecord({ CODEX_HOME: homeDir }),
              );
              const dialog = yield* makeCodexDialog("codex-thread");
              if (answer === null) {
                const fiber = yield* Effect.forkChild(
                  dialog.shown.pipe(Effect.provide(envLayer)),
                );
                yield* Deferred.await(readReceived);
                yield* TestClock.adjust(Duration.seconds(5));
                assert.isFalse(yield* Fiber.join(fiber));
              } else {
                assert.isFalse(yield* dialog.shown.pipe(Effect.provide(envLayer)));
              }
              yield* dialog.close;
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
        const seenThreadIds: Array<unknown> = [];

        yield* startUnixWsServer(sockPath, {
          onMessage(req, ws) {
            if (req["method"] === "initialize") {
              initCount += 1;
              ws.send(JSON.stringify({ id: req["id"], result: {} }));
            } else if (req["method"] === "thread/read") {
              seenThreadIds.push(
                (req["params"] as Record<string, unknown>)["threadId"],
              );
              if ("err" in nextReply) {
                ws.send(
                  JSON.stringify({ id: req["id"], error: { message: nextReply.err } }),
                );
              } else {
                ws.send(JSON.stringify({ id: req["id"], result: nextReply.ok }));
              }
            }
          },
        });

        const envLayer = ConfigProvider.layer(
          ConfigProvider.fromEnvRecord({ CODEX_HOME: homeDir }),
        );
        const dialog = yield* makeCodexDialog("codex-thread-42");

        assert.isTrue(yield* dialog.shown.pipe(Effect.provide(envLayer)));
        assert.strictEqual(initCount, 1);

        nextReply = {
          ok: { thread: { status: { activeFlags: ["waitingOnUserInput"] } } },
        };
        assert.isTrue(yield* dialog.shown.pipe(Effect.provide(envLayer)));
        assert.strictEqual(initCount, 1);

        nextReply = { ok: { thread: { status: { activeFlags: ["otherFlag"] } } } };
        assert.isFalse(yield* dialog.shown.pipe(Effect.provide(envLayer)));
        assert.strictEqual(initCount, 1);

        // A rejected thread/read closes the connection and returns false; the next call
        // reconnects with a fresh handshake.
        nextReply = { err: "thread busy" };
        assert.isFalse(yield* dialog.shown.pipe(Effect.provide(envLayer)));

        nextReply = {
          ok: { thread: { status: { activeFlags: ["waitingOnApproval"] } } },
        };
        assert.isTrue(yield* dialog.shown.pipe(Effect.provide(envLayer)));
        assert.strictEqual(initCount, 2);

        // Explicit close drops the socket so a subsequent read re-initializes cleanly.
        yield* dialog.close;
        assert.isTrue(yield* dialog.shown.pipe(Effect.provide(envLayer)));
        assert.strictEqual(initCount, 3);
        assert.deepStrictEqual(seenThreadIds, [
          "codex-thread-42",
          "codex-thread-42",
          "codex-thread-42",
          "codex-thread-42",
          "codex-thread-42",
          "codex-thread-42",
        ]);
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
            const dirStat = yield* fs.stat(socketDir);
            assert.strictEqual(dirStat.mode & 0o777, 0o700);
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
        const received: Array<Record<string, unknown>> = [];
        const handshaken = yield* Deferred.make<void>();

        yield* startUnixWsServer(sockPath, {
          onMessage(msg, ws) {
            received.push(msg);
            if (msg["method"] === "initialize") {
              ws.send(JSON.stringify({ id: msg["id"], result: {} }));
            } else if (msg["method"] === "initialized") {
              Deferred.doneUnsafe(handshaken, Exit.void);
            }
          },
        });

        const endpoint = `unix://${sockPath}`;
        assert.isTrue(endpoint.startsWith("unix://"));
        yield* Effect.scoped(
          Effect.gen(function* () {
            const conn = yield* connectAppServer(endpoint);
            yield* appServerHandshake(conn, 0, "test", "test");
            yield* Deferred.await(handshaken).pipe(
              Effect.timeoutOrElse({
                duration: Duration.seconds(5),
                orElse: () => Effect.fail("handshake never reached the server"),
              }),
            );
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

        yield* startUnixWsServer(sockPath, {
          onPong() {
            Deferred.doneUnsafe(ponged, Exit.void);
          },
          onMessage(msg, ws) {
            if (msg["method"] !== "initialize") return;
            ws.send(JSON.stringify({ id: msg["id"], result: {} }));
            for (let i = 0; i < notifications; i++) {
              ws.send(
                JSON.stringify({
                  method: "thread/status/changed",
                  params: {
                    threadId: "codex-thread",
                    status: { type: "idle" },
                  },
                }),
              );
            }
            ws.ping();
            Deferred.doneUnsafe(sent, Exit.void);
          },
        });

        const received: Array<Record<string, unknown>> = [];
        yield* Effect.scoped(
          Effect.gen(function* () {
            const conn = yield* connectAppServer(`unix://${sockPath}`);
            yield* appServerHandshake(conn, 0, "test", "test", {
              onNotification: (msg) => {
                received.push(msg);
              },
            });
            yield* Deferred.await(sent);
            // Keepalive pong must arrive while the 64 notifications remain unread.
            yield* Deferred.await(ponged).pipe(
              Effect.timeoutOrElse({
                duration: Duration.seconds(5),
                orElse: () =>
                  Effect.fail("keepalive pong never arrived behind backlog"),
              }),
            );
            while (received.length < notifications) {
              received.push(
                JSON.parse(yield* conn.receive(Duration.seconds(5))) as Record<
                  string,
                  unknown
                >,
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
