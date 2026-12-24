/**
 * Query Codex's shared local App Server daemon to check whether a task's turn
 * is waiting on user approval or input in the terminal
 * (`src/leaf/agents/codex_dialog.py`).
 */
import {
  Duration,
  Effect,
  Exit,
  FileSystem,
  Path,
  Predicate,
  Scope,
} from "effect";
import type { WebSocketConnection } from "../platform/websocket";
import { appServerHandshake, appServerRequest, connectAppServer } from "./app-server";
import { codexHome } from "./harnesses/codex";

const WAITS_ON_USER: ReadonlySet<string> = new Set([
  "waitingOnApproval",
  "waitingOnUserInput",
]);

const DIALOG_SILENCE: Duration.Duration = Duration.seconds(5);

export interface CodexDialogHandle {
  readonly shown: Effect.Effect<boolean>;
  readonly close: Effect.Effect<void>;
}

/**
 * Create a scoped `CodexDialogHandle` that lazily connects to
 * `$CODEX_HOME/app-server-control/app-server-control.sock` and closes cleanly
 * on errors, idle transitions, or scope exit.
 */
export const makeCodexDialog = Effect.fn("codexDialog.make")(function* (
  threadId: string,
): Effect.fn.Return<
  CodexDialogHandle,
  never,
  FileSystem.FileSystem | Path.Path | Scope.Scope
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const outerScope = yield* Scope.Scope;

  let connScope: Scope.Closeable | undefined;
  let connection: WebSocketConnection | undefined;
  let nextId = 0;

  const close: Effect.Effect<void> = Effect.suspend(() => {
    const active = connScope;
    connScope = undefined;
    connection = undefined;
    return active !== undefined ? Scope.close(active, Exit.void) : Effect.void;
  });

  yield* Scope.addFinalizer(outerScope, close);

  const shown: Effect.Effect<boolean> = Effect.gen(function* () {
    const homeDir = yield* codexHome.pipe(Effect.provideService(Path.Path, pathService));
    const socketLink = pathService.join(
      homeDir,
      "app-server-control",
      "app-server-control.sock",
    );

    if (connection === undefined) {
      const exists = yield* fs
        .exists(socketLink)
        .pipe(Effect.orElseSucceed(() => false));
      if (!exists) return false;
      const real = yield* fs
        .realPath(socketLink)
        .pipe(Effect.orElseSucceed(() => socketLink));

      const freshScope = Scope.makeUnsafe();
      const opened = yield* connectAppServer(`unix://${real}`, {
        openTimeout: DIALOG_SILENCE,
      }).pipe(
        Effect.provideService(Scope.Scope, freshScope),
        Effect.tap((conn) =>
          appServerHandshake(conn, nextId++, "leaf", "Leaf", {
            silence: DIALOG_SILENCE,
          }),
        ),
        Effect.catch(() => Scope.close(freshScope, Exit.void).pipe(Effect.as(undefined))),
      );
      if (opened === undefined) return false;
      connScope = freshScope;
      connection = opened;
    }

    const reply = yield* appServerRequest(
      connection,
      "thread/read",
      nextId++,
      { threadId },
      { silence: DIALOG_SILENCE },
    ).pipe(
      Effect.catch(() => close.pipe(Effect.as(undefined))),
    );
    if (reply === undefined) return false;

    const thread = Predicate.isObject(reply["thread"])
      ? (reply["thread"] as Readonly<Record<string, unknown>>)
      : undefined;
    const status =
      thread !== undefined && Predicate.isObject(thread["status"])
        ? (thread["status"] as Readonly<Record<string, unknown>>)
        : undefined;
    const flags = Array.isArray(status?.["activeFlags"]) ? status["activeFlags"] : [];
    return flags.some((flag) => typeof flag === "string" && WAITS_ON_USER.has(flag));
  });

  return { shown, close };
});
