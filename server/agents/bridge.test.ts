import { BunHttpClient, BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  ConfigProvider,
  Deferred,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Path,
} from "effect";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import { StateHome } from "../storage/state-home";
import { BridgeError, SandboxBridge } from "./bridge";
import { Harnesses } from "./harnesses/index";
import { Sessions } from "./sessions";

const makeLayer = (env: Record<string, string | undefined>) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const stateLayer = StateHome.layer.pipe(Layer.provide(envLayer));
  const infra = Layer.mergeAll(
    stateLayer,
    FileLock.layer,
    Leases.layer,
    ProcessInfo.layer,
    BunHttpClient.layer,
    envLayer,
  );
  const sessionsLayer = Sessions.layer.pipe(Layer.provideMerge(infra));
  const harnessesLayer = Harnesses.layer.pipe(Layer.provideMerge(sessionsLayer));
  return SandboxBridge.layer.pipe(
    Layer.provideMerge(harnessesLayer),
    Layer.provideMerge(BunServices.layer),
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
      duration: "10 seconds",
      orElse: () => Effect.die(`timed out waiting for ${description}`),
    }),
  );

describe("agents/bridge", () => {
  it.live(
    "streams stdout/stderr incrementally, forwards stdin/env/cwd/exit-code, emits keepalives, and enforces Bearer auth",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-bridge-" });

        yield* Effect.gen(function* () {
          const bridge = yield* SandboxBridge;
          const server = yield* bridge.startServer({
            bridgeKey: "test-key",
            keepaliveInterval: "60 millis",
          });

          // 1. Wrong Bearer token is rejected with 401 without spawning anything.
          const markerFile = pathService.join(dir, "must-not-exist");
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
          const gatePath = pathService.join(dir, "stream.gate");
          const gotChunk1 = yield* Deferred.make<void>();
          const stdoutChunks: Array<string> = [];
          const stderrChunks: Array<string> = [];
          let keepalives = 0;

          const streamScript = `
import * as fs from "node:fs";
const input = await new Response(Bun.stdin.stream()).text();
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
                stdin: "piped-body",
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
                Effect.sync(() => {
                  keepalives++;
                }),
            }),
          );

          // Chunk 1 MUST arrive before we create gatePath!
          yield* Deferred.await(gotChunk1);
          assert.isTrue(stdoutChunks.join("").includes("FIRST:piped-body:hello-bridge"));
          assert.isFalse(stdoutChunks.join("").includes("SECOND"));

          // Wait briefly for at least one keepalive frame, then release gate.
          yield* Effect.sleep("90 millis");
          yield* fs.writeFileString(gatePath, "go");

          const exitCode = yield* Fiber.join(runFiber);
          assert.strictEqual(exitCode, 7);
          assert.strictEqual(
            stdoutChunks.join(""),
            "FIRST:piped-body:hello-bridge\nSECOND\n",
          );
          assert.strictEqual(stderrChunks.join(""), "ERR-ONE\n");
          assert.isTrue(keepalives >= 1);
          assert.strictEqual(yield* server.activeCount, 0);

          // 4. Registering sessions & liveness sweep + lease-gated readAddress.
          yield* bridge.registerSession("test-key", "s-live", {
            kind: "pid",
            pid: process.pid,
          });
          yield* bridge.registerSession("test-key", "s-dead", {
            kind: "pid",
            pid: 999_999_999,
          });
          assert.isTrue(yield* bridge.hasLiveSessions("test-key"));

          const home = yield* StateHome;
          const leases = yield* Leases;
          // Without bridge lock held, readAddress refuses stale address!
          assert.isUndefined(yield* bridge.readAddress("test-key"));
          yield* Effect.scoped(
            Effect.gen(function* () {
              yield* leases.tryAcquire(home.bridgePath("test-key", "lock"));
              const addr = yield* bridge.readAddress("test-key");
              assert.isDefined(addr);
              assert.strictEqual(addr!.port, server.port);
              assert.strictEqual(addr!.token, server.token);
            }),
          );
        }).pipe(Effect.provide(makeLayer({ XDG_STATE_HOME: dir })));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "terminates the child process group when the client disconnects mid-stream",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const proc = yield* ProcessInfo;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-bridge-abort-" });

        yield* Effect.gen(function* () {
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
                const parsed = Number.parseInt(new TextDecoder().decode(bytes).trim(), 10);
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
        }).pipe(Effect.provide(makeLayer({ XDG_STATE_HOME: dir })));
      }).pipe(
        Effect.scoped,
        Effect.provide(
          ProcessInfo.layer.pipe(Layer.provideMerge(BunServices.layer)),
        ),
      ),
  );

  it.live(
    "tunnels through HTTP_PROXY via CONNECT even when NO_PROXY=localhost,127.0.0.1 is set",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const proc = yield* ProcessInfo;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-bridge-proxy-" });

        interface ProxyCapture {
          readonly authority: string;
          readonly proxyAuth: string | undefined;
        }
        const captures: Array<ProxyCapture> = [];
        let refuseNext = false;

        const proxyPort = yield* Effect.acquireRelease(
          Effect.sync(() => {
            interface TunnelState {
              headerBuf: Buffer;
              upstream?: Bun.Socket<undefined> | undefined;
              pending: Array<Uint8Array>;
              established: boolean;
            }
            const listener = Bun.listen<TunnelState>({
              hostname: "127.0.0.1",
              port: 0,
              socket: {
                open(clientSocket) {
                  clientSocket.data = {
                    headerBuf: Buffer.alloc(0),
                    pending: [],
                    established: false,
                  };
                },
                data(clientSocket, chunk) {
                  const st = clientSocket.data;
                  if (st.established) {
                    if (st.upstream !== undefined) {
                      st.upstream.write(chunk);
                    } else {
                      st.pending.push(new Uint8Array(chunk));
                    }
                    return;
                  }
                  st.headerBuf = Buffer.concat([st.headerBuf, chunk]);
                  const marker = st.headerBuf.indexOf("\r\n\r\n");
                  if (marker === -1) return;

                  const headText = st.headerBuf.subarray(0, marker).toString("utf8");
                  const tail = st.headerBuf.subarray(marker + 4);
                  const lines = headText.split("\r\n");
                  const [, authority = ""] = (lines[0] ?? "").split(" ");
                  const authHeader = lines
                    .slice(1)
                    .find((line) => line.toLowerCase().startsWith("proxy-authorization:"))
                    ?.split(":")
                    .slice(1)
                    .join(":")
                    .trim();

                  captures.push({ authority, proxyAuth: authHeader });
                  st.established = true;

                  if (refuseNext) {
                    clientSocket.write(
                      "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n",
                    );
                    clientSocket.end();
                    return;
                  }

                  if (tail.byteLength > 0) {
                    st.pending.push(new Uint8Array(tail));
                  }
                  const [host, portStr] = authority.split(":");
                  void Bun.connect<undefined>({
                    hostname: host!,
                    port: Number(portStr),
                    socket: {
                      open(upstream) {
                        st.upstream = upstream;
                        clientSocket.write(
                          "HTTP/1.1 200 Connection Established\r\n\r\n",
                        );
                        for (const queued of st.pending) {
                          upstream.write(queued);
                        }
                        st.pending = [];
                      },
                      data(_upstream, upstreamChunk) {
                        clientSocket.write(upstreamChunk);
                      },
                      close() {
                        clientSocket.end();
                      },
                      error() {
                        clientSocket.end();
                      },
                    },
                  }).catch(() => {
                    clientSocket.end();
                  });
                },
                close(clientSocket) {
                  clientSocket.data?.upstream?.end();
                },
                error(clientSocket) {
                  clientSocket.data?.upstream?.end();
                },
              },
            });
            return listener;
          }),
          (listener) =>
            Effect.sync(() => {
              listener.stop(true);
            }),
        ).pipe(Effect.map((listener) => listener.port));

        const proxyEnv = {
          XDG_STATE_HOME: dir,
          HTTP_PROXY: `http://alice:s3cr3t@127.0.0.1:${proxyPort}`,
          NO_PROXY: "localhost,127.0.0.1",
        };

        yield* Effect.gen(function* () {
          const bridge = yield* SandboxBridge;
          const server = yield* bridge.startServer({ keepaliveInterval: "50 millis" });

          // 1. Streaming command MUST tunnel through HTTP_PROXY despite NO_PROXY=localhost,127.0.0.1.
          const stdoutChunks: Array<string> = [];
          const stderrChunks: Array<string> = [];
          const code = yield* bridge.run({
            url: server.url,
            token: server.token,
            request: {
              executable: process.execPath,
              args: [
                "--no-install",
                "-e",
                'const body = await new Response(Bun.stdin.stream()).text(); process.stdout.write("TUNNELED:" + body + "\\n"); process.stderr.write("TUNNEL_ERR\\n"); process.exit(3);',
              ],
              cwd: dir,
              env: {},
              stdin: "via-connect",
            },
            onStdout: (bytes) =>
              Effect.sync(() => {
                stdoutChunks.push(new TextDecoder().decode(bytes));
              }),
            onStderr: (bytes) =>
              Effect.sync(() => {
                stderrChunks.push(new TextDecoder().decode(bytes));
              }),
          });

          assert.strictEqual(code, 3);
          assert.strictEqual(stdoutChunks.join(""), "TUNNELED:via-connect\n");
          assert.strictEqual(stderrChunks.join(""), "TUNNEL_ERR\n");
          assert.strictEqual(captures.length, 1);
          assert.strictEqual(captures[0]!.authority, `127.0.0.1:${server.port}`);
          assert.strictEqual(
            captures[0]!.proxyAuth,
            `Basic ${Buffer.from("alice:s3cr3t", "utf8").toString("base64")}`,
          );

          // 2. Proxy 403 refusal surfaces cleanly as BridgeError with status 403.
          refuseNext = true;
          const refused = yield* bridge
            .run({
              url: server.url,
              token: server.token,
              request: {
                executable: process.execPath,
                args: ["--no-install", "-e", ""],
                cwd: dir,
                env: {},
              },
            })
            .pipe(Effect.flip);
          assert.instanceOf(refused, BridgeError);
          assert.strictEqual(refused.status, 403);
          assert.strictEqual(captures.length, 2);

          // 3. Interrupting a tunneled client disconnects the tunnel and terminates the child.
          refuseNext = false;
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
          assert.strictEqual(captures.length, 3);

          yield* Fiber.interrupt(fiber);
          yield* waitUntil(
            proc.pidAlive(childPid).pipe(Effect.map((alive) => !alive)),
            "tunneled bridge child termination after disconnect",
          );
          assert.isFalse(yield* proc.pidAlive(childPid));
        }).pipe(Effect.provide(makeLayer(proxyEnv)));
      }).pipe(
        Effect.scoped,
        Effect.provide(
          ProcessInfo.layer.pipe(Layer.provideMerge(BunServices.layer)),
        ),
      ),
  );
});
