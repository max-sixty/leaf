/**
 * Effect-scoped Codex App Server JSON-RPC client using `Scope` resource
 * management over `server/platform/websocket.ts` (`unix://` and `ws://`) and
 * `ChildProcessSpawner`.
 */
import {
  Clock,
  Duration,
  Effect,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Predicate,
  Schema,
  type Scope,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { RefusedError } from "../platform/refusals";
import {
  connectWebSocket,
  type WebSocketConnection,
  type WebSocketError,
  type WebSocketTimeoutError,
} from "../platform/websocket";
import { jsonValue } from "./delivery";

const APP_SERVER_START_TIMEOUT: Duration.Duration = Duration.seconds(20);

export class AppServerRequestRejectedError extends Schema.TaggedError<
  AppServerRequestRejectedError,
  { readonly brand: unique symbol }
>()("AppServerRequestRejectedError", {
  method: Schema.String,
  reason: Schema.String,
}) {
  override get message(): string {
    return this.reason;
  }
}

export class AppServerTimeoutError extends Schema.TaggedError<
  AppServerTimeoutError,
  { readonly brand: unique symbol }
>()("AppServerTimeoutError", {
  reason: Schema.String,
}) {
  override get message(): string {
    return this.reason;
  }
}

export type JsonRpcMessage = Readonly<Record<string, unknown>>;

const parseJsonObject = (raw: string): Option.Option<JsonRpcMessage> => {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Predicate.isObject(parsed) && !Array.isArray(parsed)
      ? Option.some(parsed as JsonRpcMessage)
      : Option.none();
  } catch {
    return Option.none();
  }
};

/** Open a `Scope`-managed connection to a local Codex App Server (`unix://` or `ws://`). */
export const connectAppServer = (
  endpoint: string,
  options?: { readonly openTimeout?: Duration.Input | undefined },
): Effect.Effect<WebSocketConnection, WebSocketError, Scope.Scope> =>
  connectWebSocket(endpoint, {
    openTimeout: options?.openTimeout ?? APP_SERVER_START_TIMEOUT,
  });

/**
 * Make one JSON-RPC request on an App Server connection and return its `result`
 * object, forwarding interleaved notifications in arrival order.
 */
export const appServerRequest = Effect.fn("appServer.request")(function* (
  connection: WebSocketConnection,
  method: string,
  requestId: number,
  params: Readonly<Record<string, unknown>>,
  options?: {
    readonly onNotification?: ((message: JsonRpcMessage) => void) | undefined;
    readonly silence?: Duration.Input | undefined;
  },
): Effect.fn.Return<
  Readonly<Record<string, unknown>>,
  AppServerRequestRejectedError | WebSocketError | WebSocketTimeoutError
> {
  yield* connection.send(JSON.stringify({ method, id: requestId, params }));
  while (true) {
    const raw = yield* connection.receive(options?.silence);
    const parsed = parseJsonObject(raw);
    if (Option.isNone(parsed)) continue;
    const message = parsed.value;
    if (message["id"] === requestId && !("method" in message)) {
      const err = message["error"];
      if (err !== undefined && err !== null) {
        const reason =
          Predicate.isObject(err) && typeof err["message"] === "string"
            ? err["message"]
            : jsonValue(err);
        return yield* new AppServerRequestRejectedError({ method, reason });
      }
      const result = message["result"];
      return Predicate.isObject(result) && !Array.isArray(result)
        ? (result as Readonly<Record<string, unknown>>)
        : {};
    }
    options?.onNotification?.(message);
  }
});

/** Complete the standard `initialize` + `initialized` App Server handshake. */
export const appServerHandshake = Effect.fn("appServer.handshake")(function* (
  connection: WebSocketConnection,
  requestId: number,
  name: string,
  title: string,
  options?: {
    readonly onNotification?: ((message: JsonRpcMessage) => void) | undefined;
    readonly silence?: Duration.Input | undefined;
  },
): Effect.fn.Return<
  void,
  AppServerRequestRejectedError | WebSocketError | WebSocketTimeoutError
> {
  yield* appServerRequest(
    connection,
    "initialize",
    requestId,
    {
      clientInfo: { name, title, version: "0" },
      capabilities: { requestAttestation: false },
    },
    options,
  );
  yield* connection.send(JSON.stringify({ method: "initialized", params: {} }));
});

/**
 * Read notifications for `threadId` until a matching `turn/completed` arrives,
 * returning its `turn` object.
 */
export const followTurn = Effect.fn("appServer.followTurn")(function* (
  connection: WebSocketConnection,
  threadId: string,
  options?: {
    readonly turnId?: string | undefined;
    readonly buffered?: ReadonlyArray<JsonRpcMessage> | undefined;
    readonly deadlineMs?: number | undefined;
    readonly silence?: Duration.Input | undefined;
    readonly onNotification?:
      | ((message: JsonRpcMessage) => void | Effect.Effect<void>)
      | undefined;
  },
): Effect.fn.Return<
  Readonly<Record<string, unknown>>,
  AppServerTimeoutError | WebSocketError | WebSocketTimeoutError
> {
  const pending: Array<JsonRpcMessage> = [...(options?.buffered ?? [])];
  const silenceMs =
    options?.silence !== undefined
      ? Duration.toMillis(Duration.fromInputUnsafe(options.silence))
      : undefined;

  while (true) {
    let message: JsonRpcMessage;
    if (pending.length > 0) {
      message = pending.shift()!;
    } else {
      let waitMs: number | undefined = silenceMs;
      if (options?.deadlineMs !== undefined) {
        const nowMs = yield* Clock.currentTimeMillis;
        const remaining = options.deadlineMs - nowMs;
        if (remaining <= 0) {
          return yield* new AppServerTimeoutError({
            reason: "the Codex turn did not end in time",
          });
        }
        waitMs = waitMs === undefined ? remaining : Math.min(waitMs, remaining);
      }
      const raw = yield* connection.receive(
        waitMs !== undefined ? Duration.millis(waitMs) : undefined,
      );
      const parsed = parseJsonObject(raw);
      if (Option.isNone(parsed)) continue;
      message = parsed.value;
    }

    const params = Predicate.isObject(message["params"])
      ? (message["params"] as Readonly<Record<string, unknown>>)
      : {};
    if (params["threadId"] !== threadId) continue;
    const hookResult = options?.onNotification?.(message);
    if (Effect.isEffect(hookResult)) {
      yield* hookResult;
    }
    if (message["method"] === "turn/completed") {
      const turn = Predicate.isObject(params["turn"])
        ? (params["turn"] as Readonly<Record<string, unknown>>)
        : {};
      if (options?.turnId === undefined || turn["id"] === options.turnId) {
        return turn;
      }
    }
  }
});

/**
 * Run a private Codex App Server on a user-only Unix socket, tied directly to
 * the caller's `Scope` (automatically terminated on scope exit — zero global
 * `atexit` registries).
 */
const APP_SERVER_LOG_TAIL_CHARS = 8_192;

export const privateAppServer = Effect.fn("appServer.privateAppServer")(function* (
  executable: string,
  options?: {
    readonly env?: Readonly<Record<string, string | undefined>> | undefined;
    readonly arguments?: ReadonlyArray<string> | undefined;
    readonly cwd?: string | undefined;
    readonly logPath?: string | undefined;
    readonly startTimeout?: Duration.Input | undefined;
  },
): Effect.fn.Return<
  {
    readonly endpoint: string;
    readonly handle: ChildProcessSpawner.ChildProcessHandle;
  },
  RefusedError | PlatformError.PlatformError,
  | FileSystem.FileSystem
  | Path.Path
  | ChildProcessSpawner.ChildProcessSpawner
  | Scope.Scope
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-codex-" });
  const socketPath = pathService.join(dir, "app-server.sock");
  const endpoint = `unix://${socketPath}`;
  const args = ["app-server", "--listen", endpoint, ...(options?.arguments ?? [])];

  const handle = yield* spawner.spawn(
    ChildProcess.make(executable, args, {
      cwd: options?.cwd,
      env: options?.env,
      extendEnv: options?.env !== undefined,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      detached: true,
    }),
  );

  // Drain stdout/stderr concurrently so pipe buffers never stall long-lived
  // App Server processes, keeping a bounded tail for early-exit diagnostics.
  let outputTail = "";
  const logFile =
    options?.logPath !== undefined
      ? yield* fs.open(options.logPath, { flag: "w" })
      : undefined;
  const drain = (stream: Stream.Stream<Uint8Array, PlatformError.PlatformError>) =>
    stream.pipe(
      Stream.runForEach((chunk) =>
        Effect.gen(function* () {
          const text = new TextDecoder().decode(chunk);
          outputTail = (outputTail + text).slice(-APP_SERVER_LOG_TAIL_CHARS);
          if (logFile !== undefined) {
            yield* logFile.writeAll(chunk).pipe(Effect.ignore);
          }
        }),
      ),
      Effect.ignore,
      Effect.forkScoped,
    );
  yield* drain(handle.stdout);
  yield* drain(handle.stderr);

  const timeoutMs = Duration.toMillis(
    Duration.fromInputUnsafe(options?.startTimeout ?? APP_SERVER_START_TIMEOUT),
  );
  const startMs = yield* Clock.currentTimeMillis;

  while (true) {
    const exists = yield* fs.exists(socketPath).pipe(Effect.orElseSucceed(() => false));
    if (exists) {
      return { endpoint, handle };
    }
    const running = yield* handle.isRunning.pipe(Effect.orElseSucceed(() => false));
    if (!running) {
      yield* Effect.yieldNow;
      const tail = outputTail.trim();
      return yield* new RefusedError({
        reason:
          tail.length > 0
            ? `Codex App Server exited before it was ready: ${tail}`
            : "Codex App Server exited before it was ready",
      });
    }
    const nowMs = yield* Clock.currentTimeMillis;
    if (nowMs - startMs >= timeoutMs) {
      return yield* new RefusedError({
        reason: "Codex App Server did not become ready",
      });
    }
    yield* Effect.sleep(Duration.millis(50));
  }
});
