/**
 * Sandbox command bridge (`SandboxBridge`) built on Effect `BunHttpServer`,
 * `HttpClient`, and NDJSON streaming.
 *
 * Exposes a loopback HTTP `POST /run` endpoint authenticated by a timing-safe
 * Bearer token, streaming base64-encoded `stdout`/`stderr`, `keepalive`, and
 * final `exit` NDJSON frames via `ChildProcessSpawner`. Client disconnects
 * abort `BunHttpServer`'s request signal, interrupting the response stream
 * scope and terminating the child's process group automatically.
 *
 * Proxy transport note (verified live against Claude Code 2.1.358 on macOS and
 * local proxies on Bun 1.4.5 + 1.5.0): plain Bun `fetch` / Effect `HttpClient`
 * streams straight through `HTTP_PROXY` and terminates the bridge child on
 * client kill once `NO_PROXY` and `no_proxy` are unset (`env -u NO_PROXY -u
 * no_proxy` in `bin/leaf`'s bridge dispatch), so no manual
 * `CONNECT` socket layer is needed here.
 */
import { BunHttpServer } from "@effect/platform-bun";
import {
  Cause,
  Clock,
  Context,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  type PlatformError,
  Ref,
  Schema,
  Scope,
  type Stdio,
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
  type DetachedStartError,
  type StillStartingError,
  leafServerSpawnSpec,
  startDetached,
} from "../platform/detached";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
  type StartLock,
} from "../platform/file-lock";
import {
  closeFd,
  stdinIsPipeOrFile,
  stdoutStderrApart,
  writeFdLine,
  writeRawFd,
} from "../platform/fs-ops";
import { LIFECYCLE_WAIT_TIMEOUT } from "../platform/leases";
import { STDERR_APART_ENV, errorMessage } from "../platform/refusals";
import { signalNumber } from "../platform/run-main";
import {
  STDIN_PIPED_ENV,
  randomBase64Url,
  readEnv,
  readStdinBytes,
  shellQuote,
  timingSafeEqualString,
} from "../platform/util";
import { pluginRoot } from "../storage/files";
import { sha256Hex, StateHome } from "../storage/state-home";
import { Harnesses } from "./harnesses/index";
import {
  BRIDGE_ADDRESS,
  BRIDGE_SESSION,
  type BridgeAddressRecord,
  type SessionOwner,
} from "./schemas";
import { Sessions } from "./sessions";

const DEFAULT_BRIDGE_KEY = "claude-code";

const BRIDGE_SWEEP_INTERVAL: Duration.Input = "15 seconds";
const BRIDGE_POLL_INTERVAL: Duration.Input = "100 millis";
const BRIDGE_MAX_REFUSALS = 50;

const BridgeRunRequestSchema = Schema.Struct({
  executable: Schema.NonEmptyString,
  args: Schema.Array(Schema.String),
  cwd: Schema.NonEmptyString,
  env: Schema.Record(Schema.String, Schema.String),
  stdin: Schema.optionalKey(Schema.Uint8ArrayFromBase64),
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
  /** What the bridge or proxy answered; `200` once the bridge accepted the command. */
  status: Schema.optional(Schema.Int),
  cause: Schema.optional(Schema.Defect()),
}) {}

const textEncoder = new TextEncoder();
const decodeRunRequest = Schema.decodeUnknownEffect(BridgeRunRequestSchema);
const encodeRunRequest = Schema.encodeSync(BridgeRunRequestSchema);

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
  readonly onStdout?: ((chunk: Uint8Array) => Effect.Effect<void>) | undefined;
  readonly onStderr?: ((chunk: Uint8Array) => Effect.Effect<void>) | undefined;
  readonly onKeepalive?: (() => Effect.Effect<void>) | undefined;
}

export interface SandboxBridgeService {
  readonly startServer: (
    options?: StartBridgeOptions,
  ) => Effect.Effect<
    BridgeServerHandle,
    BridgeError | PlatformError.PlatformError,
    Scope.Scope
  >;
  readonly run: (options: RunViaBridgeOptions) => Effect.Effect<number, BridgeError>;
  /**
   * Register `sessionId` (with `owner`) and attempt to take the bridge's
   * close-only `StartLock` lease atomically under `sessions.lock`, clearing any stale address before returning `Some(lock)`
   * for handoff to a detached bridge child via `startDetached`.
   */
  readonly ensureSession: (
    bridgeKey: string,
    sessionId: string,
    owner: SessionOwner,
  ) => Effect.Effect<
    Option.Option<StartLock>,
    PlatformError.PlatformError | FileLockError | LockTimeoutError,
    Scope.Scope
  >;
  readonly hasLiveSessions: (
    bridgeKey: string,
  ) => Effect.Effect<boolean, PlatformError.PlatformError>;
  readonly readAddress: (
    bridgeKey: string,
  ) => Effect.Effect<BridgeAddressRecord | undefined, PlatformError.PlatformError>;
  /**
   * Spawn the detached bridge server handing off `lock` from `ensureSession`
   * and wait until it binds its loopback port and writes its address record.
   */
  readonly startDetachedServer: (
    bridgeKey: string,
    lock: StartLock,
  ) => Effect.Effect<
    void,
    StillStartingError | DetachedStartError | PlatformError.PlatformError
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
        BridgeError | PlatformError.PlatformError,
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
            const rawBody = yield* req.json.pipe(Effect.orElseSucceed(() => undefined));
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

            const commandFrames: Stream.Stream<BridgeFrame, never> = Stream.unwrap(
              Effect.gen(function* () {
                const { [STDIN_PIPED_ENV]: _stdinPiped, ...baseEnv } = runReq.env;
                const spawned = yield* spawner
                  .spawn(
                    ChildProcess.make(runReq.executable, runReq.args, {
                      cwd: runReq.cwd,
                      env:
                        runReq.stdin !== undefined
                          ? { ...baseEnv, [STDIN_PIPED_ENV]: "1" }
                          : baseEnv,
                      extendEnv: false,
                      detached: true,
                      stdin:
                        runReq.stdin === undefined
                          ? "ignore"
                          : runReq.stdin.length === 0
                            ? Stream.empty
                            : Stream.make(runReq.stdin),
                      stdout: "pipe",
                      stderr: "pipe",
                      forceKillAfter: "5 seconds",
                    }),
                  )
                  .pipe(Effect.result);

                if (spawned._tag === "Failure") {
                  const errBytes = textEncoder.encode(
                    `${errorMessage(spawned.failure)}\n`,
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
                    Stream.map((chunk): BridgeFrame => ({
                      kind: "stdout",
                      data: Buffer.from(chunk).toString("base64"),
                    })),
                    Stream.catch(() => Stream.empty),
                  );
                const stderrFrames: Stream.Stream<BridgeFrame, never> =
                  handle.stderr.pipe(
                    Stream.map((chunk): BridgeFrame => ({
                      kind: "stderr",
                      data: Buffer.from(chunk).toString("base64"),
                    })),
                    Stream.catch(() => Stream.empty),
                  );
                const exitFrame: Stream.Stream<BridgeFrame, never> = Stream.fromEffect(
                  handle.exitStatus.pipe(
                    Effect.map((status): BridgeFrame => ({
                      kind: "exit",
                      code: exitStatusToCode(status),
                    })),
                    Effect.orElseSucceed((): BridgeFrame => ({
                      kind: "exit",
                      code: 1,
                    })),
                  ),
                );

                const commandStream = Stream.concat(
                  Stream.merge(stdoutFrames, stderrFrames),
                  exitFrame,
                );
                const keepaliveStream: Stream.Stream<BridgeFrame, never> = Stream.tick(
                  keepaliveInterval,
                ).pipe(Stream.as<BridgeFrame>({ kind: "keepalive" }));

                return Stream.merge(commandStream, keepaliveStream, {
                  haltStrategy: "left",
                });
              }),
            );

            // A client sends its request again until a frame says the bridge took it, so
            // one goes out before the command starts.
            const frameStream: Stream.Stream<BridgeFrame, never> = Stream.unwrap(
              Effect.acquireRelease(
                Ref.update(activeCount, (n) => n + 1),
                () => Ref.update(activeCount, (n) => Math.max(0, n - 1)),
              ).pipe(
                Effect.as(
                  Stream.concat(Stream.make({ kind: "keepalive" }), commandFrames),
                ),
              ),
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

      const run = Effect.fn("SandboxBridge.run")(function* (
        options: RunViaBridgeOptions,
      ): Effect.fn.Return<number, BridgeError> {
        const request = HttpClientRequest.post(`${options.url}/run`).pipe(
          HttpClientRequest.setHeaders({
            authorization: `Bearer ${options.token}`,
            "content-type": "application/json",
          }),
          HttpClientRequest.bodyJsonUnsafe(encodeRunRequest(options.request)),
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

        if (response.status !== 200) {
          const detail = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
          return yield* new BridgeError({
            status: response.status,
            message:
              detail.length > 0
                ? `Bridge rejected request (${response.status}): ${detail}`
                : `Bridge rejected request (${response.status})`,
          });
        }

        let exitCode: number | undefined;
        yield* response.stream.pipe(
          Stream.pipeThroughChannel(
            Ndjson.decodeSchema(BridgeFrameSchema)({ ignoreEmptyLines: true }),
          ),
          Stream.runForEach((frame) => {
            switch (frame.kind) {
              case "stdout":
                return options.onStdout !== undefined
                  ? options.onStdout(new Uint8Array(Buffer.from(frame.data, "base64")))
                  : Effect.void;
              case "stderr":
                return options.onStderr !== undefined
                  ? options.onStderr(new Uint8Array(Buffer.from(frame.data, "base64")))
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
          Effect.mapError(
            (cause) =>
              new BridgeError({
                status: response.status,
                message: `Bridge response stream failed: ${String(cause)}`,
                cause,
              }),
          ),
        );

        if (exitCode === undefined) {
          return yield* new BridgeError({
            status: response.status,
            message: "Bridge closed before sending exit status",
          });
        }
        return exitCode;
      });

      const ensureSession = Effect.fn("SandboxBridge.ensureSession")(function* (
        bridgeKey: string,
        sessionId: string,
        owner: SessionOwner,
      ): Effect.fn.Return<
        Option.Option<StartLock>,
        PlatformError.PlatformError | FileLockError | LockTimeoutError,
        Scope.Scope
      > {
        const callerScope = yield* Scope.Scope;
        yield* fs.makeDirectory(home.bridgeDir, { recursive: true, mode: 0o700 });
        const digest = sha256Hex(JSON.stringify({ id: sessionId, owner })).slice(0, 32);
        return yield* fileLock.withLock(
          home.bridgePath(bridgeKey, "sessions.lock"),
          () =>
            Effect.gen(function* () {
              yield* withFsPath(
                BRIDGE_SESSION.write(
                  home.sessionFile(sessionId, `${bridgeKey}-${digest}.bridge.json`),
                  { id: sessionId, owner },
                ),
              );
              const lease = yield* fileLock
                .takeLeaseForStart(home.bridgePath(bridgeKey, "lock"))
                .pipe(Scope.provide(callerScope));
              if (Option.isSome(lease)) {
                // Remove any stale address left by a gone bridge before releasing the lock.
                yield* withFsPath(
                  BRIDGE_ADDRESS.remove(home.bridgePath(bridgeKey, "json")),
                );
              }
              return lease;
            }),
          { deadline: LIFECYCLE_WAIT_TIMEOUT },
        );
      });

      const hasLiveSessions = Effect.fn("SandboxBridge.hasLiveSessions")(function* (
        bridgeKey: string,
      ): Effect.fn.Return<boolean, PlatformError.PlatformError> {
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
        PlatformError.PlatformError
      > {
        if (!(yield* fileLock.probeHeld(home.bridgePath(bridgeKey, "lock")))) {
          return undefined;
        }
        return yield* withFsPath(
          BRIDGE_ADDRESS.read(home.bridgePath(bridgeKey, "json")),
        );
      });

      const startDetachedServer = Effect.fn("SandboxBridge.startDetachedServer")(
        function* (
          bridgeKey: string,
          lock: StartLock,
        ): Effect.fn.Return<
          void,
          StillStartingError | DetachedStartError | PlatformError.PlatformError
        > {
          const rootDir = yield* withFsPath(pluginRoot());
          const spec = leafServerSpawnSpec(rootDir, pathService, [
            "_bridge-serve",
            bridgeKey,
          ]);
          yield* startDetached({
            command: spec.command,
            args: spec.args,
            what: "sandbox bridge",
            lock,
            cwd: home.root,
            logPath: home.bridgePath(bridgeKey, "log"),
            answerSchema: Schema.Struct({ port: Schema.Int, pid: Schema.Int }),
            deadline: "10 seconds",
          }).pipe(
            Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          );
        },
      );

      return SandboxBridge.of({
        startServer,
        run,
        ensureSession,
        hasLiveSessions,
        readAddress,
        startDetachedServer,
      });
    }),
  );
}

const hasBodyFlag = (args: ReadonlyArray<string>): boolean => {
  for (const arg of args) {
    if (arg === "--") break;
    if (
      arg === "--text" ||
      arg.startsWith("--text=") ||
      arg === "--file" ||
      arg.startsWith("--file=")
    ) {
      return true;
    }
  }
  return false;
};

const wantsExplicitStdin = (args: ReadonlyArray<string>): boolean => {
  const first = args[0];
  if (first === "hook" || first === "session-end") return true;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg === "--") break;
    if (arg === "--file=-") return true;
    if (arg === "--file" && args[i + 1] === "-") return true;
  }
  return false;
};

const wantsPipedStdin = (args: ReadonlyArray<string>): boolean => {
  const first = args[0];
  const second = args[1];
  if (first === "package" && second === "run") return true;
  if (first === "data" && second === "set") return !hasBodyFlag(args);
  if (first === "page" && second === "stamp") return !hasBodyFlag(args);
  if (
    first === "thread" &&
    (second === "create" ||
      second === "reply" ||
      second === "edit" ||
      second === "summarize" ||
      second === "resolve" ||
      second === "reopen")
  ) {
    return !hasBodyFlag(args);
  }
  if (first === "task" && (second === "create" || second === "status")) {
    return !hasBodyFlag(args);
  }
  return false;
};

const parseBridgeServeArgs = (
  args: ReadonlyArray<string>,
):
  | { readonly bridgeKey: string; readonly answerFd: number; readonly lockFd: number }
  | undefined => {
  const bridgeKey = args[0];
  if (bridgeKey === undefined || bridgeKey.length === 0) return undefined;
  const starterFds: Array<number> = [];
  for (let i = 1; i < args.length; i += 1) {
    if (args[i] === "--starter" && args[i + 1] !== undefined) {
      const fd = Number(args[i + 1]);
      if (Number.isInteger(fd)) starterFds.push(fd);
      i += 1;
    }
  }
  if (starterFds.length < 2) return undefined;
  return { bridgeKey, answerFd: starterFds[0]!, lockFd: starterFds[1]! };
};

/**
 * Hidden `_bridge-serve <bridgeKey> --starter <answerFd> --starter <lockFd>`
 * daemon started by `SandboxBridge.startDetachedServer`.
 *
 * Keeps `lockFd` held for the bridge's entire lifetime and releases it atomically
 * under `sessions.lock` once no command is running and no registered session lives.
 */
export const runBridgeServe = (
  args: ReadonlyArray<string>,
): Effect.Effect<
  void,
  BridgeError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  SandboxBridge | FileLock | StateHome | FileSystem.FileSystem
> =>
  Effect.scoped(
    Effect.gen(function* () {
      const parsed = parseBridgeServeArgs(args);
      if (parsed === undefined) {
        return yield* new BridgeError({
          message:
            "_bridge-serve expects <bridgeKey> --starter <answerFd> --starter <lockFd>",
        });
      }
      const { bridgeKey, answerFd, lockFd } = parsed;
      const fs = yield* FileSystem.FileSystem;
      const home = yield* StateHome;
      const fileLock = yield* FileLock;
      const bridge = yield* SandboxBridge;

      let lockReleased = false;
      const releaseLeaseFd = Effect.suspend(() => {
        if (lockReleased) return Effect.void;
        lockReleased = true;
        return closeFd(lockFd);
      });
      yield* Effect.addFinalizer(() => releaseLeaseFd);

      let answered = false;
      const writeAnswer = (
        words: Readonly<Record<string, unknown>>,
      ): Effect.Effect<void> =>
        Effect.suspend(() => {
          if (answered) return Effect.void;
          answered = true;
          return writeRawFd(
            answerFd,
            textEncoder.encode(`${JSON.stringify(words)}\n`),
          ).pipe(Effect.ignore, Effect.ensuring(closeFd(answerFd)));
        });

      const serverScope = yield* Scope.Scope;
      const handle = yield* fileLock
        .withLock(
          home.bridgePath(bridgeKey, "sessions.lock"),
          () => bridge.startServer({ bridgeKey }).pipe(Scope.provide(serverScope)),
          { deadline: LIFECYCLE_WAIT_TIMEOUT },
        )
        .pipe(
          Effect.onError((cause) =>
            writeAnswer({ error: String(Cause.squash(cause)) }).pipe(
              Effect.andThen(releaseLeaseFd),
            ),
          ),
        );

      yield* writeAnswer({ port: handle.port, pid: process.pid });

      while (true) {
        yield* Effect.sleep(BRIDGE_SWEEP_INTERVAL);
        if (!(yield* fs.exists(home.bridgeDir))) {
          break;
        }
        if (
          (yield* handle.activeCount) > 0 ||
          (yield* bridge.hasLiveSessions(bridgeKey))
        ) {
          continue;
        }
        const shouldRetire = yield* fileLock
          .withLock(
            home.bridgePath(bridgeKey, "sessions.lock"),
            () =>
              Effect.gen(function* () {
                if (
                  (yield* handle.activeCount) > 0 ||
                  (yield* bridge.hasLiveSessions(bridgeKey))
                ) {
                  return false;
                }
                yield* releaseLeaseFd;
                return true;
              }),
            { deadline: LIFECYCLE_WAIT_TIMEOUT },
          )
          .pipe(
            Effect.catchTag("LockTimeoutError", () => Effect.succeed(false)),
            Effect.orElseSucceed(() => true),
          );
        if (shouldRetire) break;
      }
    }),
  );

/**
 * Hidden `_bridge-run <rawArgs...>` client invoked by `bin/leaf` under
 * `SANDBOX_RUNTIME` (with `NO_PROXY` / `no_proxy` unset).
 */
export const runBridgeClient = (
  rawArgs: ReadonlyArray<string>,
  bridgeKey = DEFAULT_BRIDGE_KEY,
): Effect.Effect<
  number,
  PlatformError.PlatformError,
  SandboxBridge | FileLock | StateHome | FileSystem.FileSystem | Path.Path | Stdio.Stdio
> =>
  Effect.gen(function* () {
    const pathService = yield* Path.Path;
    const home = yield* StateHome;
    const fileLock = yield* FileLock;
    const bridge = yield* SandboxBridge;

    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value === undefined) continue;
      if (key === "SANDBOX_RUNTIME" || key.toLowerCase().includes("proxy")) continue;
      env[key] = value;
    }
    env[STDERR_APART_ENV] = (yield* stdoutStderrApart) ? "1" : "0";

    let stdin: Uint8Array | undefined;
    if (wantsExplicitStdin(rawArgs)) {
      stdin = yield* readStdinBytes.pipe(Effect.orElseSucceed(() => new Uint8Array()));
    } else if (wantsPipedStdin(rawArgs)) {
      const relayed = yield* readEnv(STDIN_PIPED_ENV);
      const piped = relayed !== undefined ? relayed === "1" : yield* stdinIsPipeOrFile;
      if (piped) {
        stdin = yield* readStdinBytes.pipe(
          Effect.orElseSucceed(() => new Uint8Array()),
        );
      }
    }

    const rootDir = yield* pluginRoot();
    const spec = leafServerSpawnSpec(rootDir, pathService, rawArgs);
    const request: BridgeRunRequest = {
      executable: spec.command,
      args: [...spec.args],
      cwd: process.cwd(),
      env,
      ...(stdin !== undefined ? { stdin } : {}),
    };

    const lockPath = home.bridgePath(bridgeKey, "lock");
    const addrPath = home.bridgePath(bridgeKey, "json");
    const docsPath = pathService.join(rootDir, "skills/leaf/references/harnesses.md");

    let refusals = 0;
    const deadlineMs =
      (yield* Clock.currentTimeMillis) + Duration.toMillis(LIFECYCLE_WAIT_TIMEOUT);
    while (true) {
      if (!(yield* fileLock.probeHeld(lockPath))) {
        yield* writeFdLine(
          2,
          "leaf: no Leaf bridge is running to take this command out of Claude " +
            "Code's sandbox. Leaf's hook starts the bridge before a Bash command " +
            "whose own text runs `leaf`, not one inside a script or `bash -c`",
        ).pipe(Effect.ignore);
        return 1;
      }

      const record = yield* BRIDGE_ADDRESS.read(addrPath);
      if (record !== undefined) {
        const outcome = yield* bridge
          .run({
            url: `http://127.0.0.1:${record.port}`,
            token: record.token,
            request,
            onStdout: (chunk) => writeRawFd(1, chunk).pipe(Effect.ignore),
            onStderr: (chunk) => writeRawFd(2, chunk).pipe(Effect.ignore),
          })
          .pipe(Effect.result);

        if (outcome._tag === "Success") {
          return outcome.success;
        }
        if (outcome.failure.status === 200) {
          yield* writeFdLine(
            2,
            "leaf: Leaf's bridge closed before the command finished",
          ).pipe(Effect.ignore);
          return 1;
        }
        refusals += 1;
        if (refusals >= BRIDGE_MAX_REFUSALS) {
          yield* writeFdLine(
            2,
            "leaf: this command could not reach Leaf's bridge out of Claude " +
              `Code's sandbox (${outcome.failure.message}). The sandbox lets a command reach it ` +
              "once you approve 127.0.0.1 or add it to " +
              `sandbox.network.allowedDomains ("Sandboxes" in ${docsPath})`,
          ).pipe(Effect.ignore);
          return 1;
        }
      } else if ((yield* Clock.currentTimeMillis) >= deadlineMs) {
        yield* writeFdLine(
          2,
          "leaf: Leaf's bridge has not published its address " +
            `(${lockPath} is held; inspect it with \`lsof ${shellQuote(lockPath)}\`)`,
        ).pipe(Effect.ignore);
        return 1;
      }

      yield* Effect.sleep(BRIDGE_POLL_INTERVAL);
    }
  });
