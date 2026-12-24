/**
 * Sandbox command bridge (`SandboxBridge`) built on Effect `BunHttpServer` and
 * NDJSON streaming (`src/leaf/base/bridge.py`).
 *
 * Replaces Python's 526-line custom binary `socketserver` protocol (`>cI`
 * framing + heartbeat/relay threads) with a loopback HTTP `POST /run` endpoint
 * authenticated by a timing-safe Bearer token, streaming base64-encoded
 * `stdout`/`stderr`, `keepalive`, and final `exit` NDJSON frames via
 * `ChildProcessSpawner`. Client disconnects abort `BunHttpServer`'s request
 * signal, interrupting the response stream scope and terminating the child's
 * process group automatically. When `HTTP_PROXY` / `http_proxy` is present, the
 * client dials the proxy directly with an HTTP `CONNECT` tunnel (ignoring
 * `NO_PROXY=localhost,127.0.0.1` inside Claude Code's sandbox).
 */
import { BunHttpServer } from "@effect/platform-bun";
import {
  Config,
  Context,
  type Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  type PlatformError,
  Ref,
  Schema,
  type Scope,
  Stream,
} from "effect";
import { Ndjson } from "effect/encoding";
import {
  HttpClient,
  HttpClientRequest,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { randomBase64Url, timingSafeEqualString } from "../platform/fs-ops";
import { postViaConnectTunnel } from "../platform/http-tunnel";
import { Leases } from "../platform/leases";
import { signalNumber } from "../platform/run-main";
import type { RecordCorruptError } from "../storage/records";
import { sha256Hex, StateHome } from "../storage/state-home";
import { Harnesses } from "./harnesses/index";
import {
  BRIDGE_ADDRESS,
  BRIDGE_SESSION,
  type BridgeAddressRecord,
  type SessionOwner,
} from "./schemas";
import { Sessions } from "./sessions";

const BridgeRunRequestSchema = Schema.Struct({
  executable: Schema.NonEmptyString,
  args: Schema.Array(Schema.String),
  cwd: Schema.NonEmptyString,
  env: Schema.Record(Schema.String, Schema.String),
  stdin: Schema.optionalKey(Schema.String),
});
type BridgeRunRequest = typeof BridgeRunRequestSchema.Type;

const BridgeFrameSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("stdout"), data: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("stderr"), data: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("exit"), code: Schema.Int }),
  Schema.Struct({ kind: Schema.Literal("keepalive") }),
]);
type BridgeFrame = typeof BridgeFrameSchema.Type;

export class BridgeError extends Schema.TaggedError<
  BridgeError,
  { readonly brand: unique symbol }
>()("BridgeError", {
  message: Schema.String,
  status: Schema.optional(Schema.Int),
  cause: Schema.optional(Schema.Defect()),
}) {}

const textEncoder = new TextEncoder();
const decodeRunRequest = Schema.decodeUnknownEffect(BridgeRunRequestSchema);

const exitStatusToCode = (status: ChildProcessSpawner.ExitStatus): number =>
  status._tag === "Exited" ? Number(status.code) : 128 + signalNumber(status.signal);

const verifyBearer = (header: string | undefined, expectedToken: string): boolean => {
  if (header === undefined || !header.startsWith("Bearer ")) return false;
  return timingSafeEqualString(header.slice("Bearer ".length), expectedToken);
};

interface BridgeServerHandle {
  readonly port: number;
  readonly token: string;
  readonly url: string;
  readonly activeCount: Effect.Effect<number>;
}

interface StartBridgeOptions {
  readonly bridgeKey?: string | undefined;
  readonly token?: string | undefined;
  readonly keepaliveInterval?: Duration.Input | undefined;
}

interface RunViaBridgeOptions {
  readonly url: string;
  readonly token: string;
  readonly request: BridgeRunRequest;
  /**
   * Explicit HTTP proxy URL for `CONNECT` tunneling. Omit to honor `HTTP_PROXY`
   * / `http_proxy` from Effect `Config` (ignoring `NO_PROXY`); pass `null` to
   * force a direct loopback connection.
   */
  readonly proxyUrl?: string | null | undefined;
  readonly onStdout?: ((chunk: Uint8Array) => Effect.Effect<void>) | undefined;
  readonly onStderr?: ((chunk: Uint8Array) => Effect.Effect<void>) | undefined;
  readonly onKeepalive?: (() => Effect.Effect<void>) | undefined;
}

export interface SandboxBridgeService {
  readonly startServer: (
    options?: StartBridgeOptions,
  ) => Effect.Effect<
    BridgeServerHandle,
    BridgeError | RecordCorruptError | PlatformError.PlatformError,
    Scope.Scope
  >;
  readonly run: (
    options: RunViaBridgeOptions,
  ) => Effect.Effect<number, BridgeError>;
  readonly registerSession: (
    bridgeKey: string,
    sessionId: string,
    owner: SessionOwner,
  ) => Effect.Effect<
    void,
    RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError
  >;
  readonly hasLiveSessions: (
    bridgeKey: string,
  ) => Effect.Effect<boolean, RecordCorruptError | PlatformError.PlatformError>;
  readonly readAddress: (
    bridgeKey: string,
  ) => Effect.Effect<
    BridgeAddressRecord | undefined,
    RecordCorruptError | PlatformError.PlatformError
  >;
}

export class SandboxBridge extends Context.Service<
  SandboxBridge,
  SandboxBridgeService
>()("leaf/server/agents/SandboxBridge") {
  static readonly layer: Layer.Layer<
    SandboxBridge,
    never,
    | FileSystem.FileSystem
    | Path.Path
    | FileLock
    | Leases
    | StateHome
    | Sessions
    | Harnesses
    | ChildProcessSpawner.ChildProcessSpawner
    | HttpClient.HttpClient
  > = Layer.effect(
    SandboxBridge,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const fileLock = yield* FileLock;
      const leases = yield* Leases;
      const home = yield* StateHome;
      const sessions = yield* Sessions;
      const harnesses = yield* Harnesses;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const client = yield* HttpClient.HttpClient;

      const withFsPath = <A, E>(
        eff: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
      ): Effect.Effect<A, E> =>
        eff.pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
        );

      const startServer = Effect.fn("SandboxBridge.startServer")(function* (
        options?: StartBridgeOptions,
      ): Effect.fn.Return<
        BridgeServerHandle,
        BridgeError | RecordCorruptError | PlatformError.PlatformError,
        Scope.Scope
      > {
        const token = options?.token ?? randomBase64Url(32);
        const keepaliveInterval: Duration.Input =
          options?.keepaliveInterval ?? "5 seconds";
        const activeCount = yield* Ref.make(0);

        const routeLayer = HttpRouter.add("POST", "/run", () =>
          Effect.gen(function* () {
            const req = yield* HttpServerRequest.HttpServerRequest;
            if (!verifyBearer(req.headers["authorization"], token)) {
              return HttpServerResponse.text("unauthorized", { status: 401 });
            }
            const rawBody = yield* req.json.pipe(
              Effect.orElseSucceed(() => undefined),
            );
            const parsed = yield* decodeRunRequest(rawBody).pipe(Effect.option);
            if (parsed._tag === "None") {
              return HttpServerResponse.text("invalid bridge run request", {
                status: 400,
              });
            }
            const runReq = parsed.value;
            if (!pathService.isAbsolute(runReq.cwd)) {
              return HttpServerResponse.text("cwd must be an absolute path", {
                status: 400,
              });
            }

            const frameStream: Stream.Stream<BridgeFrame, never> = Stream.unwrap(
              Effect.gen(function* () {
                  yield* Effect.acquireRelease(
                    Ref.update(activeCount, (n) => n + 1),
                    () => Ref.update(activeCount, (n) => Math.max(0, n - 1)),
                  );

                  const spawned = yield* spawner
                    .spawn(
                      ChildProcess.make(runReq.executable, runReq.args, {
                        cwd: runReq.cwd,
                        env: runReq.env,
                        extendEnv: false,
                        detached: true,
                        stdin:
                          runReq.stdin === undefined
                            ? "ignore"
                            : runReq.stdin.length === 0
                              ? Stream.empty
                              : Stream.make(textEncoder.encode(runReq.stdin)),
                        stdout: "pipe",
                        stderr: "pipe",
                        forceKillAfter: "5 seconds",
                      }),
                    )
                    .pipe(Effect.result);

                  if (spawned._tag === "Failure") {
                    const errBytes = textEncoder.encode(
                      `${spawned.failure.message}\n`,
                    );
                    return Stream.make(
                      {
                        kind: "stderr" as const,
                        data: Buffer.from(errBytes).toString("base64"),
                      },
                      { kind: "exit" as const, code: 1 },
                    );
                  }

                  const handle = spawned.success;
                  const stdoutFrames: Stream.Stream<BridgeFrame, never> =
                    handle.stdout.pipe(
                      Stream.map(
                        (chunk): BridgeFrame => ({
                          kind: "stdout",
                          data: Buffer.from(chunk).toString("base64"),
                        }),
                      ),
                      Stream.catch(() => Stream.empty),
                    );
                  const stderrFrames: Stream.Stream<BridgeFrame, never> =
                    handle.stderr.pipe(
                      Stream.map(
                        (chunk): BridgeFrame => ({
                          kind: "stderr",
                          data: Buffer.from(chunk).toString("base64"),
                        }),
                      ),
                      Stream.catch(() => Stream.empty),
                    );
                  const exitFrame: Stream.Stream<BridgeFrame, never> =
                    Stream.fromEffect(
                      handle.exitStatus.pipe(
                        Effect.map(
                          (status): BridgeFrame => ({
                            kind: "exit",
                            code: exitStatusToCode(status),
                          }),
                        ),
                        Effect.orElseSucceed(
                          (): BridgeFrame => ({ kind: "exit", code: 1 }),
                        ),
                      ),
                    );

                  const commandStream = Stream.concat(
                    Stream.merge(stdoutFrames, stderrFrames),
                    exitFrame,
                  );
                  const keepaliveStream: Stream.Stream<BridgeFrame, never> =
                    Stream.tick(keepaliveInterval).pipe(
                      Stream.as<BridgeFrame>({ kind: "keepalive" }),
                    );

                  return Stream.merge(commandStream, keepaliveStream, {
                    haltStrategy: "left",
                  });
                }),
              );

            const bodyBytes = frameStream.pipe(
              Stream.pipeThroughChannel(Ndjson.encodeSchema(BridgeFrameSchema)()),
              Stream.catch(() => Stream.empty),
            );

            return HttpServerResponse.stream(bodyBytes, {
              status: 200,
              contentType: "application/x-ndjson",
              headers: { "cache-control": "no-store" },
            });
          }),
        );

        const server = yield* BunHttpServer.make({
          hostname: "127.0.0.1",
          port: 0,
        }).pipe(
          Effect.mapError(
            (cause) =>
              new BridgeError({
                message: `Failed starting sandbox bridge HTTP server: ${String(cause)}`,
                cause,
              }),
          ),
        );

        const httpEffect = yield* HttpRouter.toHttpEffect(routeLayer);
        yield* server.serve(httpEffect);

        if (server.address._tag === "UnixPathAddress") {
          return yield* new BridgeError({
            message: "Sandbox bridge expected an Inet loopback address",
          });
        }
        const port = server.address.port;

        if (options?.bridgeKey !== undefined) {
          yield* fs.makeDirectory(home.bridgeDir, { recursive: true, mode: 0o700 });
          yield* withFsPath(
            BRIDGE_ADDRESS.write(home.bridgePath(options.bridgeKey, "json"), {
              port,
              token,
              pid: process.pid,
            }),
          );
        }

        return {
          port,
          token,
          url: `http://127.0.0.1:${port}`,
          activeCount: Ref.get(activeCount),
        };
      });

      const resolveProxyUrl = (
        explicit: string | null | undefined,
      ): Effect.Effect<string | undefined> =>
        Effect.gen(function* () {
          if (explicit === null) return undefined;
          if (explicit !== undefined) {
            return explicit.trim().length > 0 ? explicit.trim() : undefined;
          }
          const upper = yield* Config.option(Config.NonEmptyString("HTTP_PROXY")).pipe(
            Effect.orElseSucceed(() => Option.none<string>()),
          );
          if (Option.isSome(upper)) return upper.value;
          const lower = yield* Config.option(Config.NonEmptyString("http_proxy")).pipe(
            Effect.orElseSucceed(() => Option.none<string>()),
          );
          return Option.getOrUndefined(lower);
        });

      const run = Effect.fn("SandboxBridge.run")(function* (
        options: RunViaBridgeOptions,
      ): Effect.fn.Return<number, BridgeError> {
        const proxyUrl = yield* resolveProxyUrl(options.proxyUrl);

        return yield* Effect.scoped(
          Effect.gen(function* () {
            const headers = {
              authorization: `Bearer ${options.token}`,
              "content-type": "application/json",
            } as const;

            let status: number;
            let readErrorBody: Effect.Effect<string>;
            let byteStream: Stream.Stream<Uint8Array, BridgeError>;

            if (proxyUrl !== undefined) {
              const parsedTarget = URL.parse(options.url);
              if (parsedTarget === null || parsedTarget.hostname.length === 0) {
                return yield* new BridgeError({
                  message: `Invalid sandbox bridge URL: ${options.url}`,
                });
              }
              const targetPort =
                parsedTarget.port.length > 0
                  ? Number(parsedTarget.port)
                  : parsedTarget.protocol === "https:"
                    ? 443
                    : 80;
              const basePath = parsedTarget.pathname.replace(/\/+$/, "");
              const tunneled = yield* postViaConnectTunnel({
                proxyUrl,
                targetHost: parsedTarget.hostname,
                targetPort,
                path: `${basePath}/run`,
                headers,
                body: textEncoder.encode(JSON.stringify(options.request)),
              }).pipe(
                Effect.mapError(
                  (cause) =>
                    new BridgeError({
                      message: cause.message,
                      ...(cause.status !== undefined ? { status: cause.status } : {}),
                      cause,
                    }),
                ),
              );
              status = tunneled.status;
              readErrorBody = tunneled.text.pipe(Effect.orElseSucceed(() => ""));
              byteStream = tunneled.stream.pipe(
                Stream.mapError(
                  (cause) =>
                    new BridgeError({
                      message: cause.message,
                      cause,
                    }),
                ),
              );
            } else {
              const request = HttpClientRequest.post(`${options.url}/run`).pipe(
                HttpClientRequest.setHeaders(headers),
                HttpClientRequest.bodyJsonUnsafe(options.request),
              );

              const response = yield* client.execute(request).pipe(
                Effect.mapError(
                  (cause) =>
                    new BridgeError({
                      message: `Could not reach sandbox bridge at ${options.url}: ${cause.message}`,
                      cause,
                    }),
                ),
              );
              status = response.status;
              readErrorBody = response.text.pipe(Effect.orElseSucceed(() => ""));
              byteStream = response.stream.pipe(
                Stream.mapError(
                  (cause) =>
                    new BridgeError({
                      message: `Bridge response stream failed: ${String(cause)}`,
                      cause,
                    }),
                ),
              );
            }

            if (status !== 200) {
              const detail = yield* readErrorBody;
              return yield* new BridgeError({
                status,
                message:
                  detail.length > 0
                    ? `Bridge rejected request (${status}): ${detail}`
                    : `Bridge rejected request (${status})`,
              });
            }

            let exitCode: number | undefined;
            yield* byteStream.pipe(
              Stream.pipeThroughChannel(
                Ndjson.decodeSchema(BridgeFrameSchema)({ ignoreEmptyLines: true }),
              ),
              Stream.runForEach((frame) => {
                switch (frame.kind) {
                  case "stdout":
                    return options.onStdout !== undefined
                      ? options.onStdout(
                          new Uint8Array(Buffer.from(frame.data, "base64")),
                        )
                      : Effect.void;
                  case "stderr":
                    return options.onStderr !== undefined
                      ? options.onStderr(
                          new Uint8Array(Buffer.from(frame.data, "base64")),
                        )
                      : Effect.void;
                  case "keepalive":
                    return options.onKeepalive !== undefined
                      ? options.onKeepalive()
                      : Effect.void;
                  case "exit":
                    return Effect.sync(() => {
                      exitCode = frame.code;
                    });
                }
              }),
              Effect.mapError((cause) =>
                cause instanceof BridgeError
                  ? cause
                  : new BridgeError({
                      message: `Bridge response stream failed: ${String(cause)}`,
                      cause,
                    }),
              ),
            );

            if (exitCode === undefined) {
              return yield* new BridgeError({
                message: "Bridge closed before sending exit status",
              });
            }
            return exitCode;
          }),
        );
      });

      const registerSession = Effect.fn("SandboxBridge.registerSession")(function* (
        bridgeKey: string,
        sessionId: string,
        owner: SessionOwner,
      ): Effect.fn.Return<
        void,
        | RecordCorruptError
        | PlatformError.PlatformError
        | FileLockError
        | LockTimeoutError
      > {
        yield* fs.makeDirectory(home.bridgeDir, { recursive: true, mode: 0o700 });
        const digest = sha256Hex(JSON.stringify({ id: sessionId, owner })).slice(0, 32);
        yield* fileLock.withLock(home.bridgePath(bridgeKey, "sessions.lock"), () =>
          withFsPath(
            BRIDGE_SESSION.write(
              home.sessionFile(sessionId, `${bridgeKey}-${digest}.bridge.json`),
              { id: sessionId, owner },
            ),
          ),
        );
      });

      const hasLiveSessions = Effect.fn("SandboxBridge.hasLiveSessions")(function* (
        bridgeKey: string,
      ): Effect.fn.Return<boolean, RecordCorruptError | PlatformError.PlatformError> {
        const entries = yield* withFsPath(
          BRIDGE_SESSION.glob(home.sessionsDir, `*.${bridgeKey}-*.bridge.json`),
        );
        let alive = false;
        for (const entry of entries) {
          const record = yield* withFsPath(BRIDGE_SESSION.read(entry));
          if (record === undefined) continue;
          const lifecycle = yield* sessions.readLifecycle(record.id);
          if (yield* harnesses.ownerLives(record.owner, lifecycle, record.id)) {
            alive = true;
          } else {
            yield* withFsPath(BRIDGE_SESSION.remove(entry));
          }
        }
        return alive;
      });

      const readAddress = Effect.fn("SandboxBridge.readAddress")(function* (
        bridgeKey: string,
      ): Effect.fn.Return<
        BridgeAddressRecord | undefined,
        RecordCorruptError | PlatformError.PlatformError
      > {
        if (!(yield* leases.isHeld(home.bridgePath(bridgeKey, "lock")))) {
          return undefined;
        }
        return yield* withFsPath(
          BRIDGE_ADDRESS.read(home.bridgePath(bridgeKey, "json")),
        );
      });

      return SandboxBridge.of({
        startServer,
        run,
        registerSession,
        hasLiveSessions,
        readAddress,
      });
    }),
  );
}
