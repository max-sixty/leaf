/**
 * Stateless model completion relay between page servers and a session's hooks
 * module (`hooks/claude-code.ts`) or Pi extension (`hooks/pi.ts`).
 *
 * Uses `COMPLETION` (`@43`, mode `0o600`), `FileLock` on `completions.lock`,
 * and `FileSystem.watch` + `Schedule.spaced("50 millis")`.
 */
import {
  Context,
  DateTime,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Path,
  type PlatformError,
  Schema,
  type Scope,
  Stream,
} from "effect";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { randomHex } from "../platform/util";
import { recordName } from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import { sessionKey, StateHome } from "../storage/state-home";
import { completeInstruction, type ForkInstruction } from "./instructions";
import { COMPLETION } from "./schemas";

/** Overhead reserved from a completion's total deadline for follower relay round-trip. */
export const COMPLETION_GRACE_SECONDS = 5;

const POLL_INTERVAL: Duration.Input = "50 millis";

const REPLY_FIELDS = new Set([
  "text",
  "model",
  "failed",
  "status",
  "error",
  "usage",
  "elapsed_ms",
]);

class CompletionTimeoutError extends Schema.TaggedError<
  CompletionTimeoutError,
  { readonly brand: unique symbol }
>()("CompletionTimeoutError", {
  sessionId: Schema.String,
  timeoutSeconds: Schema.Finite,
  message: Schema.String,
}) {}

interface PendingCompletion {
  readonly id: string;
  readonly request: Readonly<Record<string, unknown>>;
}

export interface CompletionsService {
  /** Write a completion request and wait for the session's reply within `timeout`. */
  readonly ask: (
    sessionId: string,
    request: Readonly<Record<string, unknown>>,
    timeout: Duration.Input,
  ) => Effect.Effect<
    Readonly<Record<string, unknown>>,
    | CompletionTimeoutError
    | RecordCorruptError
    | PlatformError.PlatformError
    | FileLockError
    | LockTimeoutError
  >;
  /**
   * Return a change stream firing whenever a completion file for `sessionId` is
   * created, updated, or removed, or a later follower takes the session's
   * `fork-lane` lease.
   */
  readonly watch: (
    sessionId: string,
  ) => Effect.Effect<
    Stream.Stream<void, never>,
    PlatformError.PlatformError,
    Scope.Scope
  >;
  readonly pending: (
    sessionId: string,
  ) => Effect.Effect<
    ReadonlyArray<PendingCompletion>,
    RecordCorruptError | PlatformError.PlatformError
  >;
  readonly listed: (
    sessionId: string,
  ) => Effect.Effect<
    ReadonlyArray<ForkInstruction>,
    RecordCorruptError | PlatformError.PlatformError
  >;
  readonly replied: (
    sessionId: string,
    payload: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<
    void,
    RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError
  >;
}

export class Completions extends Context.Service<Completions, CompletionsService>()(
  "leaf/server/agents/Completions",
) {
  static readonly layer: Layer.Layer<
    Completions,
    never,
    FileSystem.FileSystem | Path.Path | FileLock | StateHome
  > = Layer.effect(
    Completions,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const fileLock = yield* FileLock;
      const home = yield* StateHome;
      const provideFsPath = Effect.provideContext(
        yield* Effect.context<FileSystem.FileSystem | Path.Path>(),
      );
      const withFsPath = provideFsPath;

      const nowEpochSeconds = DateTime.now.pipe(
        Effect.map((dt) => DateTime.toEpochMillis(dt) / 1000),
      );

      const ask = Effect.fn("Completions.ask")(function* (
        sessionId: string,
        request: Readonly<Record<string, unknown>>,
        timeout: Duration.Input,
      ): Effect.fn.Return<
        Readonly<Record<string, unknown>>,
        | CompletionTimeoutError
        | RecordCorruptError
        | PlatformError.PlatformError
        | FileLockError
        | LockTimeoutError
      > {
        const completionId = randomHex(16);
        const recordPath = home.completionPath(sessionId, completionId);
        const timeoutDuration = Duration.fromInputUnsafe(timeout);
        const timeoutSeconds = Duration.toMillis(timeoutDuration) / 1000;
        const deadline = (yield* nowEpochSeconds) + timeoutSeconds;

        yield* withFsPath(COMPLETION.write(recordPath, { request, deadline }));

        const pollUntilReply = Effect.gen(function* () {
          while (true) {
            const asked = yield* withFsPath(COMPLETION.read(recordPath));
            if (asked?.reply !== undefined) {
              return asked.reply;
            }
            if ((yield* nowEpochSeconds) >= deadline) {
              return yield* new CompletionTimeoutError({
                sessionId,
                timeoutSeconds,
                message: `the session replied to no completion within ${timeoutSeconds} s`,
              });
            }
            yield* Effect.sleep(POLL_INTERVAL);
          }
        });

        return yield* pollUntilReply.pipe(
          Effect.ensuring(
            fs
              .makeDirectory(home.sessionsDir, { recursive: true })
              .pipe(
                Effect.andThen(
                  fileLock.withLock(home.sessionCompletionsLockPath(sessionId), () =>
                    withFsPath(COMPLETION.remove(recordPath)),
                  ),
                ),
                Effect.ignore,
              ),
          ),
        );
      });

      const watch = Effect.fn("Completions.watch")(function* (
        sessionId: string,
      ): Effect.fn.Return<
        Stream.Stream<void, never>,
        PlatformError.PlatformError,
        Scope.Scope
      > {
        yield* fs.makeDirectory(home.sessionsDir, { recursive: true });
        const prefix = `${sessionKey(sessionId)}.completion.`;
        const laneName = pathService.basename(
          home.sessionLeasePath(sessionId, "fork-lane"),
        );
        const watchStream = fs.watch(home.sessionsDir).pipe(
          Stream.filter((event) => {
            const base = pathService.basename(event.path);
            return base === laneName || recordName(base).startsWith(prefix);
          }),
          Stream.as(undefined as void),
          Stream.catchCause(() => Stream.empty),
        );
        return watchStream;
      });

      const pending = Effect.fn("Completions.pending")(function* (
        sessionId: string,
      ): Effect.fn.Return<
        ReadonlyArray<PendingCompletion>,
        RecordCorruptError | PlatformError.PlatformError
      > {
        const now = yield* nowEpochSeconds;
        const prefix = `${sessionKey(sessionId)}.completion.`;
        const paths = yield* withFsPath(
          COMPLETION.glob(home.sessionsDir, `${prefix}*`),
        );
        const found: Array<PendingCompletion> = [];
        for (const logicalPath of paths) {
          const asked = yield* withFsPath(COMPLETION.read(logicalPath));
          if (
            asked !== undefined &&
            asked.reply === undefined &&
            asked.deadline > now
          ) {
            const name = pathService.basename(logicalPath);
            const id = name.slice(prefix.length);
            found.push({ id, request: asked.request });
          }
        }
        return found;
      });

      const listed = Effect.fn("Completions.listed")(function* (
        sessionId: string,
      ): Effect.fn.Return<
        ReadonlyArray<ForkInstruction>,
        RecordCorruptError | PlatformError.PlatformError
      > {
        const items = yield* pending(sessionId);
        return items.map((asked) =>
          completeInstruction(`complete:${asked.id}`, asked.request, {
            kind: "completion",
            completion: asked.id,
          }),
        );
      });

      const replied = Effect.fn("Completions.replied")(function* (
        sessionId: string,
        payload: Readonly<Record<string, unknown>>,
      ): Effect.fn.Return<
        void,
        | RecordCorruptError
        | PlatformError.PlatformError
        | FileLockError
        | LockTimeoutError
      > {
        const basis = payload["basis"];
        const completionId =
          typeof basis === "object" &&
          basis !== null &&
          "completion" in basis &&
          typeof (basis as { completion?: unknown }).completion === "string"
            ? (basis as { completion: string }).completion
            : undefined;
        if (completionId === undefined) return;

        const recordPath = home.completionPath(sessionId, completionId);
        const answered: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(payload)) {
          if (REPLY_FIELDS.has(key)) {
            answered[key] = value;
          }
        }

        yield* fs.makeDirectory(home.sessionsDir, { recursive: true });
        yield* fileLock.withLock(home.sessionCompletionsLockPath(sessionId), () =>
          Effect.gen(function* () {
            const asked = yield* withFsPath(COMPLETION.read(recordPath));
            if (asked !== undefined && asked.reply === undefined) {
              yield* withFsPath(
                COMPLETION.write(recordPath, { ...asked, reply: answered }),
              );
            }
          }),
        );
      });

      return Completions.of({
        ask,
        watch,
        pending,
        listed,
        replied,
      });
    }),
  );
}
