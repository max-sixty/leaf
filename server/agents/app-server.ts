/**
 * Effect-scoped Codex App Server JSON-RPC client using `Scope` resource
 * management over Effect's `Socket` (`unix://` and `ws://`) and
 * `ChildProcessSpawner`.
 */
import {
  type Cause,
  Clock,
  Duration,
  Effect,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Schedule,
  Schema,
  type Scope,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { Socket } from "effect/socket";
import { RefusedError } from "../platform/refusals";
import { parseJsonObject } from "../platform/util";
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

const JsonObjectSchema = Schema.Record(Schema.String, Schema.Unknown);

const JsonRpcErrorObjectSchema = Schema.Struct({
  message: Schema.String,
});

const JsonRpcResponseSchema = Schema.Struct({
  id: Schema.Finite,
  error: Schema.optionalKey(Schema.Unknown),
  result: Schema.optionalKey(Schema.Unknown),
});

const AppServerTurnSchema = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  status: Schema.optionalKey(Schema.NullOr(Schema.String)),
  error: Schema.optionalKey(Schema.Unknown),
});

type AppServerTurn = typeof AppServerTurnSchema.Type;

const ThreadStatusSchema = Schema.Struct({
  type: Schema.optionalKey(Schema.NullOr(Schema.String)),
  activeFlags: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.Unknown))),
});

const ThreadStartResultSchema = Schema.Struct({
  thread: Schema.Struct({ id: Schema.String }),
});

const ThreadStatusResultSchema = Schema.Struct({
  thread: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        status: Schema.optionalKey(Schema.NullOr(ThreadStatusSchema)),
      }),
    ),
  ),
});

const TurnStartResultSchema = Schema.Struct({
  turn: Schema.Struct({ id: Schema.NonEmptyString }),
});

const ThreadScopedNotificationSchema = Schema.Struct({
  params: Schema.Struct({ threadId: Schema.String }),
});

const TurnCompletedNotificationSchema = Schema.Struct({
  method: Schema.Literal("turn/completed"),
  params: Schema.Struct({
    threadId: Schema.String,
    turn: Schema.optionalKey(AppServerTurnSchema),
  }),
});

const TokenUsageEntrySchema = Schema.Struct({
  inputTokens: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  cachedInputTokens: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  outputTokens: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
});

const HookRunSchema = Schema.Struct({
  eventName: Schema.optionalKey(Schema.Unknown),
  status: Schema.optionalKey(Schema.Unknown),
  durationMs: Schema.optionalKey(Schema.Unknown),
});

const TurnItemSchema = Schema.Struct({
  id: Schema.optionalKey(Schema.NullOr(Schema.String)),
  type: Schema.optionalKey(Schema.Unknown),
  status: Schema.optionalKey(Schema.Unknown),
  exitCode: Schema.optionalKey(Schema.Unknown),
  phase: Schema.optionalKey(Schema.Unknown),
  text: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const AppServerNotificationSchema = Schema.Union([
  Schema.Struct({
    method: Schema.Literal("error"),
    params: Schema.Struct({
      willRetry: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
      error: Schema.optionalKey(Schema.Unknown),
    }),
  }),
  Schema.Struct({
    method: Schema.Literal("thread/tokenUsage/updated"),
    params: Schema.Struct({
      tokenUsage: Schema.optionalKey(
        Schema.NullOr(
          Schema.Struct({
            last: Schema.optionalKey(Schema.NullOr(TokenUsageEntrySchema)),
          }),
        ),
      ),
    }),
  }),
  Schema.Struct({
    method: Schema.Literal("hook/completed"),
    params: Schema.Struct({
      turnId: Schema.optionalKey(Schema.NullOr(Schema.String)),
      run: Schema.optionalKey(Schema.NullOr(HookRunSchema)),
    }),
  }),
  Schema.Struct({
    method: Schema.Literal("item/started"),
    params: Schema.Struct({
      turnId: Schema.optionalKey(Schema.NullOr(Schema.String)),
      startedAtMs: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
      item: Schema.optionalKey(Schema.NullOr(TurnItemSchema)),
    }),
  }),
  Schema.Struct({
    method: Schema.Literal("item/completed"),
    params: Schema.Struct({
      turnId: Schema.optionalKey(Schema.NullOr(Schema.String)),
      completedAtMs: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
      item: Schema.optionalKey(Schema.NullOr(TurnItemSchema)),
    }),
  }),
]);

const decodeJsonObject = Schema.decodeUnknownOption(JsonObjectSchema);
const decodeRpcError = Schema.decodeUnknownOption(JsonRpcErrorObjectSchema);
const decodeRpcResponse = Schema.decodeUnknownOption(JsonRpcResponseSchema);
export const decodeThreadScopedNotification = Schema.decodeUnknownOption(
  ThreadScopedNotificationSchema,
);
const decodeTurnCompleted = Schema.decodeUnknownOption(TurnCompletedNotificationSchema);

export const decodeThreadStartResult = Schema.decodeUnknownOption(
  ThreadStartResultSchema,
);
export const decodeThreadStatusResult = Schema.decodeUnknownOption(
  ThreadStatusResultSchema,
);
export const decodeTurnStartResult = Schema.decodeUnknownOption(TurnStartResultSchema);
export const decodeAppServerNotification = Schema.decodeUnknownOption(
  AppServerNotificationSchema,
);

export interface AppServerConnection {
  readonly send: (text: string) => Effect.Effect<void, Socket.SocketError>;
  /** The next message, waited for without end unless `timeout` says how long. */
  readonly receive: (
    timeout?: Duration.Input,
  ) => Effect.Effect<string, Socket.SocketError | Cause.TimeoutError>;
}

/** Open a `Scope`-managed connection to a local Codex App Server (`unix://` or `ws://`). */
export const connectAppServer = Effect.fn("appServer.connect")(function* (
  endpoint: string,
  options?: { readonly openTimeout?: Duration.Input | undefined },
): Effect.fn.Return<AppServerConnection, Socket.SocketError, Scope.Scope> {
  const socket = yield* Socket.makeWebSocket(endpoint.replace(/^unix:/, "ws+unix:"), {
    openTimeout: options?.openTimeout ?? APP_SERVER_START_TIMEOUT,
  }).pipe(Effect.provide(Socket.layerWebSocketConstructorGlobal));
  const writer = yield* socket.writer;
  const pull = yield* Socket.readerString(socket);
  const buffered: Array<string> = [];
  const next = Effect.gen(function* () {
    if (buffered.length === 0) buffered.push(...(yield* pull));
    return buffered.shift()!;
  });
  return {
    send: writer.write,
    receive: (timeout) =>
      timeout === undefined ? next : next.pipe(Effect.timeout(timeout)),
  };
});

/**
 * Make one JSON-RPC request on an App Server connection and return its `result`
 * object, forwarding interleaved notifications in arrival order.
 */
export const appServerRequest = Effect.fn("appServer.request")(function* (
  connection: AppServerConnection,
  method: string,
  requestId: number,
  params: Readonly<Record<string, unknown>>,
  options?: {
    readonly onNotification?: ((message: JsonRpcMessage) => void) | undefined;
    readonly silence?: Duration.Input | undefined;
  },
): Effect.fn.Return<
  Readonly<Record<string, unknown>>,
  AppServerRequestRejectedError | Socket.SocketError | Cause.TimeoutError
> {
  yield* connection.send(JSON.stringify({ method, id: requestId, params }));
  while (true) {
    const raw = yield* connection.receive(options?.silence);
    const parsed = parseJsonObject(raw);
    if (Option.isNone(parsed)) continue;
    const message = parsed.value;
    const response = !("method" in message)
      ? decodeRpcResponse(message)
      : Option.none();
    if (Option.isSome(response) && response.value.id === requestId) {
      const err = response.value.error;
      if (err !== undefined && err !== null) {
        const reason = Option.match(decodeRpcError(err), {
          onNone: () => jsonValue(err),
          onSome: (obj) => obj.message,
        });
        return yield* new AppServerRequestRejectedError({ method, reason });
      }
      return Option.getOrElse(decodeJsonObject(response.value.result), () => ({}));
    }
    options?.onNotification?.(message);
  }
});

/** Complete the standard `initialize` + `initialized` App Server handshake. */
export const appServerHandshake = Effect.fn("appServer.handshake")(function* (
  connection: AppServerConnection,
  requestId: number,
  name: string,
  title: string,
  options?: {
    readonly onNotification?: ((message: JsonRpcMessage) => void) | undefined;
    readonly silence?: Duration.Input | undefined;
  },
): Effect.fn.Return<
  void,
  AppServerRequestRejectedError | Socket.SocketError | Cause.TimeoutError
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
  connection: AppServerConnection,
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
  AppServerTurn,
  AppServerTimeoutError | Socket.SocketError | Cause.TimeoutError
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

    const scoped = decodeThreadScopedNotification(message);
    if (Option.isNone(scoped) || scoped.value.params.threadId !== threadId) continue;
    const hookResult = options?.onNotification?.(message);
    if (Effect.isEffect(hookResult)) {
      yield* hookResult;
    }
    const completed = decodeTurnCompleted(message);
    if (Option.isSome(completed)) {
      const turn: AppServerTurn = completed.value.params.turn ?? {};
      if (options?.turnId === undefined || turn.id === options.turnId) {
        return turn;
      }
    }
  }
});

const APP_SERVER_LOG_TAIL_CHARS = 8_192;

/**
 * Run a private Codex App Server on a user-only Unix socket, tied directly to
 * the caller's `Scope` (automatically terminated on scope exit — zero global
 * `atexit` registries).
 */
export const privateAppServer = Effect.fn("appServer.privateAppServer")(function* (
  executable: string,
  options?: {
    readonly env?: Readonly<Record<string, string | undefined>> | undefined;
    readonly extendEnv?: boolean | undefined;
    readonly arguments?: ReadonlyArray<string> | undefined;
    readonly cwd?: string | undefined;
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
      extendEnv: options?.extendEnv ?? options?.env !== undefined,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      detached: true,
      // Asked to stop, App Server first waits out a running turn, which may never end.
      forceKillAfter: Duration.seconds(5),
    }),
  );

  // Drain stdout/stderr concurrently so pipe buffers never stall long-lived
  // App Server processes, keeping a bounded tail for early-exit diagnostics.
  let outputTail = "";
  const drain = (stream: Stream.Stream<Uint8Array, PlatformError.PlatformError>) =>
    stream.pipe(
      Stream.runForEach((chunk) =>
        Effect.sync(() => {
          outputTail = (outputTail + new TextDecoder().decode(chunk)).slice(
            -APP_SERVER_LOG_TAIL_CHARS,
          );
        }),
      ),
      Effect.ignore,
      Effect.forkScoped,
    );
  yield* drain(handle.stdout);
  yield* drain(handle.stderr);

  yield* Effect.gen(function* () {
    if (yield* fs.exists(socketPath).pipe(Effect.orElseSucceed(() => false))) {
      return true;
    }
    if (!(yield* handle.isRunning.pipe(Effect.orElseSucceed(() => false)))) {
      yield* Effect.yieldNow;
      const tail = outputTail.trim();
      return yield* new RefusedError({
        reason:
          tail.length > 0
            ? `Codex App Server exited before it was ready: ${tail}`
            : "Codex App Server exited before it was ready",
      });
    }
    return false;
  }).pipe(
    Effect.repeat({
      schedule: Schedule.spaced(Duration.millis(50)),
      until: (ready) => ready,
    }),
    Effect.timeoutOrElse({
      duration: options?.startTimeout ?? APP_SERVER_START_TIMEOUT,
      orElse: () =>
        Effect.fail(
          new RefusedError({
            reason: "Codex App Server did not become ready",
          }),
        ),
    }),
  );

  return { endpoint, handle };
});
