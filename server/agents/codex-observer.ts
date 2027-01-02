/**
 * What Codex's background process says of one thread, over a connection of Leaf's own:
 * whether its turn waits on the user in the terminal, and that Codex has unloaded it. The
 * connection subscribes to no thread, so it keeps none loaded and holds up no restart.
 */
import { Duration, Effect, Exit, FileSystem, Option, Path, Scope } from "effect";
import type { WebSocketConnection } from "../platform/websocket";
import {
  appServerHandshake,
  appServerRequest,
  connectAppServer,
  decodeThreadScopedNotification,
  decodeThreadStatusResult,
  type JsonRpcMessage,
} from "./app-server";
import { codexHome } from "./harnesses/codex";
import { parseJsonObject } from "../platform/util";

const WAITS_ON_USER: ReadonlySet<string> = new Set([
  "waitingOnApproval",
  "waitingOnUserInput",
]);

const REPLY_SILENCE: Duration.Duration = Duration.seconds(5);

export interface CodexObserver {
  /** Whether the thread's turn waits on the user's approval or answer. */
  readonly dialogShown: Effect.Effect<boolean>;
  /**
   * Ends once Codex says it has unloaded the thread. Codex says nothing as its background
   * process is replaced, and drops the connection, so this then waits on.
   */
  readonly unloaded: Effect.Effect<void>;
}

/**
 * Observe a thread through `$CODEX_HOME/app-server-control/app-server-control.sock`,
 * connecting at the first use and again at the first use after a lost connection.
 */
export const makeCodexObserver = Effect.fn("codexObserver.make")(function* (
  threadId: string,
): Effect.fn.Return<
  CodexObserver,
  never,
  FileSystem.FileSystem | Path.Path | Scope.Scope
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;

  let connScope: Scope.Closeable | undefined;
  let connection: WebSocketConnection | undefined;
  let nextId = 0;
  let saidUnloaded = false;

  const close: Effect.Effect<void> = Effect.suspend(() => {
    const active = connScope;
    connScope = undefined;
    connection = undefined;
    return active !== undefined ? Scope.close(active, Exit.void) : Effect.void;
  });
  yield* Effect.addFinalizer(() => close);

  const onNotification = (message: JsonRpcMessage) => {
    if (message["method"] !== "thread/closed") return;
    const scoped = decodeThreadScopedNotification(message);
    if (Option.isSome(scoped) && scoped.value.params.threadId === threadId) {
      saidUnloaded = true;
    }
  };

  const connected = Effect.gen(function* () {
    if (connection !== undefined) return connection;
    const homeDir = yield* codexHome.pipe(
      Effect.provideService(Path.Path, pathService),
    );
    const socketLink = pathService.join(
      homeDir,
      "app-server-control",
      "app-server-control.sock",
    );
    const exists = yield* fs.exists(socketLink).pipe(Effect.orElseSucceed(() => false));
    if (!exists) return undefined;
    const real = yield* fs
      .realPath(socketLink)
      .pipe(Effect.orElseSucceed(() => socketLink));

    connScope = Scope.makeUnsafe();
    return yield* connectAppServer(`unix://${real}`, {
      openTimeout: REPLY_SILENCE,
    }).pipe(
      Effect.provideService(Scope.Scope, connScope),
      Effect.tap((conn) =>
        appServerHandshake(conn, nextId++, "leaf", "Leaf", {
          silence: REPLY_SILENCE,
          onNotification,
        }),
      ),
      Effect.tap((conn) =>
        Effect.sync(() => {
          connection = conn;
        }),
      ),
      Effect.onInterrupt(() => close),
      Effect.catch(() => close.pipe(Effect.as(undefined))),
    );
  });

  const dialogShown: Effect.Effect<boolean> = Effect.gen(function* () {
    const conn = yield* connected;
    if (conn === undefined) return false;
    const reply = yield* appServerRequest(
      conn,
      "thread/read",
      nextId++,
      { threadId },
      { silence: REPLY_SILENCE, onNotification },
    ).pipe(Effect.catch(() => close.pipe(Effect.as(undefined))));
    if (reply === undefined) return false;

    const decoded = decodeThreadStatusResult(reply);
    const flags = Option.isSome(decoded)
      ? (decoded.value.thread?.status?.activeFlags ?? [])
      : [];
    return flags.some((flag) => typeof flag === "string" && WAITS_ON_USER.has(flag));
  });

  const unloaded: Effect.Effect<void> = Effect.gen(function* () {
    const conn = yield* connected;
    while (!saidUnloaded) {
      if (conn === undefined) return yield* Effect.never;
      const message = parseJsonObject(yield* conn.receive());
      if (Option.isSome(message)) onNotification(message.value);
    }
    saidUnloaded = false;
  }).pipe(Effect.catch(() => close.pipe(Effect.andThen(Effect.never))));

  return { dialogShown, unloaded };
});
