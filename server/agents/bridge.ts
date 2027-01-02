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
 * Every session on the machine shares one bridge, whichever copy of Leaf each runs,
 * since a request names the program to run. The bridge keeps its address in the lease it
 * holds (`bridge/<key>.lease`). A copy that can read the address can use the bridge, and
 * the hook of one that can't starts another, which takes the lease over. A change to what
 * `/run` takes or streams that another copy couldn't follow renames the lease, and each
 * version's bridge then runs beside the other's.
 *
 * The bridge runs programs with the user's own access, so it carries nothing out until the
 * user allows it, once for the machine (`leaf sandbox allow`). Their yes is a file
 * (`helperAllowedPath`) that a sandboxed command can't write, unless the session's folder
 * holds `~/.config`, as the home folder does. The bridge itself looks for the file at
 * every request, since a sandboxed command can send one without `bin/leaf`.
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
  Clock,
  Context,
  Duration,
  Effect,
  Exit,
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
  withAnswering,
} from "../platform/detached";
import { FileLock, type FileLockError } from "../platform/file-lock";
import {
  errorCode,
  stdinIsPipeOrFile,
  stdoutStderrApart,
  writeFdLine,
  writeRawFd,
} from "../platform/fs-ops";
import { readLeaseRecord } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import { STDERR_APART_ENV, errorMessage } from "../platform/refusals";
import { signalNumber } from "../platform/run-main";
import {
  STDIN_PIPED_ENV,
  providing,
  randomBase64Url,
  readEnv,
  readStdinBytes,
  timingSafeEqualString,
} from "../platform/util";
import { pluginRoot } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { settingsPath } from "../source/layer";
import { BRIDGE_SESSION } from "./schemas";

const DEFAULT_BRIDGE_KEY = "claude-code";

const BRIDGE_SWEEP_INTERVAL: Duration.Input = "15 seconds";
const BRIDGE_POLL_INTERVAL: Duration.Input = "100 millis";
const BRIDGE_RETIRE_GRACE: Duration.Duration = Duration.millis(500);
const BRIDGE_RETIRE_RETRY: Duration.Input = "25 millis";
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
  Schema.Struct({
    kind: Schema.Literal("stdout"),
    data: Schema.Uint8ArrayFromBase64,
  }),
  Schema.Struct({
    kind: Schema.Literal("stderr"),
    data: Schema.Uint8ArrayFromBase64,
  }),
  Schema.Struct({ kind: Schema.Literal("exit"), code: Schema.Int }),
  Schema.Struct({ kind: Schema.Literal("keepalive") }),
]);
type BridgeFrame = typeof BridgeFrameSchema.Type;

const BridgeAddressSchema = Schema.Struct({
  port: Schema.Int,
  token: Schema.NonEmptyString,
  pid: Schema.Int,
});
const decodeAddress = Schema.decodeUnknownOption(BridgeAddressSchema);

/** The file that stands while the user lets the bridge run `leaf` outside the sandbox. */
export const helperAllowedPath = Effect.gen(function* () {
  const pathService = yield* Path.Path;
  return pathService.join(
    pathService.dirname(yield* settingsPath()),
    "sandbox-helper-allowed",
  );
});

const helperAllowed = Effect.gen(function* () {
  return yield* (yield* FileSystem.FileSystem).exists(yield* helperAllowedPath);
});

/** The address of the running bridge, where one runs that this copy of Leaf can use. */
const readBridgeAddress = Effect.fn("bridge.readAddress")(function* (
  bridgeKey: string,
): Effect.fn.Return<
  Option.Option<typeof BridgeAddressSchema.Type>,
  never,
  FileLock | FileSystem.FileSystem | StateHome
> {
  const home = yield* StateHome;
  return decodeAddress(yield* readLeaseRecord(home.bridgePath(bridgeKey, "lease")));
});

export class BridgeError extends Schema.TaggedError<
  BridgeError,
  { readonly brand: unique symbol }
>()("BridgeError", {
  message: Schema.String,
  /** The bridge may have taken the command, so sending it again could run it twice. */
  taken: Schema.optional(Schema.Boolean),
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
   * Register `pid`, the process that has `sessionId` open, and report whether the
   * caller should spawn a bridge, since none runs that this copy of Leaf can use. Until
   * the user allows the bridge, neither.
   */
  readonly ensureSession: (
    bridgeKey: string,
    sessionId: string,
    pid: number,
  ) => Effect.Effect<boolean, PlatformError.PlatformError>;
  /**
   * Whether a registered process still runs. Only a process can send a command, so a
   * session nobody has open keeps no bridge, though it can be opened again. The hook
   * before its next `leaf` command registers the process that opens it.
   */
  readonly hasLiveSessions: (
    bridgeKey: string,
  ) => Effect.Effect<boolean, PlatformError.PlatformError>;
  /**
   * Spawn the detached bridge server and wait until it has bound its loopback port
   * and published its address (or found that another bridge has).
   */
  readonly startDetachedServer: (
    bridgeKey: string,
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
    | ProcessInfo
    | ChildProcessSpawner.ChildProcessSpawner
    | HttpClient.HttpClient
  > = Layer.effect(
    SandboxBridge,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const home = yield* StateHome;
      const processInfo = yield* ProcessInfo;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const client = yield* HttpClient.HttpClient;

      const withServices = yield* providing(
        FileSystem.FileSystem,
        Path.Path,
        FileLock,
        StateHome,
      );

      const startServer: SandboxBridgeService["startServer"] = Effect.fn(
        "SandboxBridge.startServer",
      )(function* (options) {
        const token = randomBase64Url(32);
        const keepaliveInterval: Duration.Input =
          options?.keepaliveInterval ?? "5 seconds";
        const activeCount = yield* Ref.make(0);

        const routeLayer = HttpRouter.add("POST", "/run", () =>
          Effect.gen(function* () {
            const req = yield* HttpServerRequest.HttpServerRequest;
            if (!verifyBearer(req.headers["authorization"], token)) {
              return HttpServerResponse.text("unauthorized", { status: 401 });
            }
            if (!(yield* helperAllowed)) {
              return HttpServerResponse.text("the user hasn't allowed this", {
                status: 403,
              });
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
                    { kind: "stderr" as const, data: errBytes },
                    { kind: "exit" as const, code: 1 },
                  );
                }

                const handle = spawned.success;
                const stdoutFrames: Stream.Stream<BridgeFrame, never> =
                  handle.stdout.pipe(
                    Stream.map((data): BridgeFrame => ({ kind: "stdout", data })),
                    Stream.catch(() => Stream.empty),
                  );
                const stderrFrames: Stream.Stream<BridgeFrame, never> =
                  handle.stderr.pipe(
                    Stream.map((data): BridgeFrame => ({ kind: "stderr", data })),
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
          // A bridge closes under a command only where the user took back their yes.
          gracefulShutdownTimeout: 0,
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

        return {
          port,
          token,
          url: `http://127.0.0.1:${port}`,
          activeCount: Ref.get(activeCount),
        };
      }, withServices);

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
                // The connection had opened.
                taken: errorCode(cause.cause) === "ECONNRESET",
                cause,
              }),
          ),
        );

        if (response.status !== 200) {
          const detail = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
          return yield* new BridgeError({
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
                  ? options.onStdout(frame.data)
                  : Effect.void;
              case "stderr":
                return options.onStderr !== undefined
                  ? options.onStderr(frame.data)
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
                taken: true,
                message: `Bridge response stream failed: ${String(cause)}`,
                cause,
              }),
          ),
        );

        if (exitCode === undefined) {
          return yield* new BridgeError({
            taken: true,
            message: "Bridge closed before sending exit status",
          });
        }
        return exitCode;
      });

      const ensureSession: SandboxBridgeService["ensureSession"] = Effect.fn(
        "SandboxBridge.ensureSession",
      )(function* (bridgeKey, sessionId, pid) {
        if (!(yield* helperAllowed)) return false;
        yield* fs.makeDirectory(home.bridgeDir, { recursive: true, mode: 0o700 });
        yield* BRIDGE_SESSION.write(
          home.sessionFile(sessionId, `${bridgeKey}-${pid}.bridge.json`),
          { pid },
        );
        return Option.isNone(yield* readBridgeAddress(bridgeKey));
      }, withServices);

      const hasLiveSessions: SandboxBridgeService["hasLiveSessions"] = Effect.fn(
        "SandboxBridge.hasLiveSessions",
      )(function* (bridgeKey) {
        const entries = yield* BRIDGE_SESSION.glob(
          home.sessionsDir,
          `*.${bridgeKey}-*.bridge.json`,
        );
        let alive = false;
        for (const entry of entries) {
          const record = yield* BRIDGE_SESSION.read(entry);
          if (record === undefined) continue;
          if (yield* processInfo.pidAlive(record.pid)) {
            alive = true;
          } else {
            yield* BRIDGE_SESSION.remove(entry);
          }
        }
        return alive;
      }, withServices);

      const startDetachedServer: SandboxBridgeService["startDetachedServer"] =
        Effect.fn("SandboxBridge.startDetachedServer")(function* (bridgeKey) {
          const rootDir = yield* pluginRoot();
          const spec = leafServerSpawnSpec(rootDir, pathService, [
            "_bridge-serve",
            bridgeKey,
          ]);
          yield* startDetached({
            command: spec.command,
            args: spec.args,
            what: "sandbox bridge",
            cwd: home.root,
            logPath: home.bridgePath(bridgeKey, "log"),
            answerSchema: Schema.Record(Schema.String, Schema.Unknown),
            deadline: "10 seconds",
          }).pipe(
            Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          );
        }, withServices);

      return SandboxBridge.of({
        startServer,
        run,
        ensureSession,
        hasLiveSessions,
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
  if (first === "page" && second === "publish") return !hasBodyFlag(args);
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
): { readonly bridgeKey: string; readonly answerFd: number } | undefined => {
  const bridgeKey = args[0];
  if (bridgeKey === undefined || bridgeKey.length === 0) return undefined;
  for (let i = 1; i < args.length; i += 1) {
    if (args[i] === "--starter" && args[i + 1] !== undefined) {
      const fd = Number(args[i + 1]);
      if (Number.isInteger(fd)) return { bridgeKey, answerFd: fd };
      i += 1;
    }
  }
  return undefined;
};

/**
 * Hidden `_bridge-serve <bridgeKey> --starter <answerFd>` daemon started by
 * `SandboxBridge.startDetachedServer`.
 *
 * Binds the loopback server, takes over `bridge/<key>.lease` with its address in it
 * (exiting cleanly if another bridge has come up meanwhile), answers the starter on
 * FD 3, and retires once the user takes back their yes, which ends the commands it runs, or
 * once no command is running and either no registered session lives or another bridge has
 * taken the lease.
 */
export const runBridgeServe = (
  args: ReadonlyArray<string>,
): Effect.Effect<
  void,
  BridgeError | PlatformError.PlatformError | FileLockError,
  SandboxBridge | FileLock | StateHome | FileSystem.FileSystem | Path.Path
> =>
  Effect.scoped(
    Effect.gen(function* () {
      const parsed = parseBridgeServeArgs(args);
      if (parsed === undefined) {
        return yield* new BridgeError({
          message: "_bridge-serve expects <bridgeKey> --starter <answerFd>",
        });
      }
      const { bridgeKey, answerFd } = parsed;
      const home = yield* StateHome;
      const fileLock = yield* FileLock;
      const bridge = yield* SandboxBridge;
      const outerScope = yield* Scope.Scope;
      const leasePath = home.bridgePath(bridgeKey, "lease");

      let leaseScope = yield* Scope.fork(outerScope);

      const started = yield* withAnswering(answerFd, (ready) =>
        Effect.gen(function* () {
          if (Option.isSome(yield* readBridgeAddress(bridgeKey))) {
            yield* ready({});
            return undefined;
          }
          const handle = yield* bridge.startServer().pipe(Scope.provide(outerScope));
          const address = JSON.stringify({
            port: handle.port,
            token: handle.token,
            pid: process.pid,
          });
          const lease = yield* fileLock
            .supersede(leasePath, address)
            .pipe(Scope.provide(leaseScope));
          yield* ready({});
          return { handle, address, lease };
        }),
      );

      if (started === undefined) return;
      const { address, handle } = started;
      let { lease } = started;

      const sweepOnce = Effect.gen(function* () {
        if (!(yield* helperAllowed)) return true;
        if ((yield* handle.activeCount) > 0) return false;
        // Another bridge has taken over, or the state home is gone.
        if (!(yield* lease.stillNamed)) return true;
        if (yield* bridge.hasLiveSessions(bridgeKey)) return false;
        // Release the lease before a final session check (Dekker order with
        // `ensureSession`'s write-then-probe): a hook that saw it held
        // already wrote its session file before we released.
        yield* Scope.close(leaseScope, Exit.void);
        if (
          (yield* handle.activeCount) === 0 &&
          !(yield* bridge.hasLiveSessions(bridgeKey))
        ) {
          return true;
        }
        leaseScope = yield* Scope.fork(outerScope);
        const reclaimed = yield* fileLock
          .takeLease(leasePath, address)
          .pipe(Scope.provide(leaseScope));
        // If another bridge already took the lease, let it take over.
        if (Option.isNone(reclaimed)) return true;
        lease = reclaimed.value;
        return false;
      });

      yield* sweepOnce.pipe(
        Effect.delay(BRIDGE_SWEEP_INTERVAL),
        Effect.repeat({ until: (retired) => retired }),
      );
    }),
  );

const NOT_ALLOWED = `leaf: this command didn't run, because Claude Code's sandbox keeps Leaf from saving your pages and opening them. Only the user can change that. Tell them to type this line in Claude Code, once for this machine:

  ! leaf sandbox allow

Tell them what it allows, in these words: "Leaf will run outside Claude's sandbox, with your own access, so that it can keep your pages and open them. Any command Claude runs in the sandbox could use the same way out. This also changes your Claude Code settings, so that Claude Code won't ask you about Leaf's address. \`! leaf sandbox disallow\` takes both back."

Don't run that line for them or run \`leaf\` outside the sandbox yourself. Once they have typed it, run this command again and go on. If they are away, do what you can without Leaf.`;

/** Until the user allows the bridge, tell the agent what to ask them, and report that. */
export const refuseUnallowed = Effect.gen(function* () {
  if (yield* helperAllowed) return false;
  yield* writeFdLine(2, NOT_ALLOWED).pipe(Effect.ignore);
  return true;
});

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

    const docsPath = pathService.join(rootDir, "skills/leaf/references/harnesses.md");

    let refusals = 0;
    let missingSinceMs: number | undefined;
    while (true) {
      const address = yield* readBridgeAddress(bridgeKey);
      if (Option.isNone(address)) {
        const nowMs = yield* Clock.currentTimeMillis;
        const graceStart = (missingSinceMs ??= nowMs);
        if (
          nowMs - graceStart < Duration.toMillis(BRIDGE_RETIRE_GRACE) &&
          (yield* bridge
            .hasLiveSessions(bridgeKey)
            .pipe(Effect.orElseSucceed(() => false)))
        ) {
          yield* Effect.sleep(BRIDGE_RETIRE_RETRY);
          continue;
        }
        yield* writeFdLine(
          2,
          "leaf: found no Leaf bridge to take this command out of Claude " +
            "Code's sandbox. Leaf's hook starts one before a Bash command " +
            "whose own text runs `leaf`, not one inside a script or `bash -c`",
        ).pipe(Effect.ignore);
        return 1;
      }
      missingSinceMs = undefined;

      const outcome = yield* bridge
        .run({
          url: `http://127.0.0.1:${address.value.port}`,
          token: address.value.token,
          request,
          onStdout: (chunk) => writeRawFd(1, chunk).pipe(Effect.ignore),
          onStderr: (chunk) => writeRawFd(2, chunk).pipe(Effect.ignore),
        })
        .pipe(Effect.result);

      if (outcome._tag === "Success") {
        return outcome.success;
      }
      if (outcome.failure.taken) {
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

      yield* Effect.sleep(BRIDGE_POLL_INTERVAL);
    }
  });
