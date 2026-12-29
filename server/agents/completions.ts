/**
 * Model completions a page server asks of a session's hooks module
 * (`hooks/claude-code.ts`) or extension (`hooks/pi.ts`), which makes the call on the
 * session's own model client and credentials.
 *
 * A page server can't reach the module or extension directly, so a request travels as a
 * record among the session's files (`COMPLETION`):
 *
 * 1. The page server writes the record and waits for a reply in it (`ask`).
 * 2. The session's pages follower (`cmdPages` in `hooks.ts`) reads the record and lists
 *    it as an instruction (`listed`, `instructions.ts`).
 * 3. The module or extension makes the call and reports to `leaf hook --fork`, which
 *    writes the reply into the record (`replied`).
 *
 * A page server that stops waiting removes its record, so a late reply finds none and
 * is dropped. Both sides hold the session's completions lock, so a late reply can't
 * write the record back.
 *
 * `ask` watches the record, and looks at it every `WATCH_FALLBACK_INTERVAL` in case a
 * change is missed.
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
} from "effect";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { randomHex } from "../platform/util";
import { openWatchFeed, WATCH_FALLBACK_INTERVAL } from "../serving/page-inputs";
import type { RecordCorruptError } from "../platform/refusals";
import { sessionKey, StateHome } from "../storage/state-home";
import { completeInstruction, type ForkInstruction } from "./instructions";
import { COMPLETION } from "./schemas";

/** Overhead reserved from a completion's total deadline for follower relay round-trip. */
export const COMPLETION_GRACE_SECONDS = 5;

const REPLY_FIELDS = new Set([
  "text",
  "model",
  "failed",
  "status",
  "error",
  "usage",
  "elapsed_ms",
]);

export class CompletionTimeoutError extends Schema.TaggedError<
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

        yield* fs.makeDirectory(home.sessionsDir, { recursive: true });
        const awaitReply = Effect.gen(function* () {
          const feed = yield* openWatchFeed({
            files: [COMPLETION.file(recordPath, pathService)],
          });
          yield* COMPLETION.write(recordPath, { request, deadline });
          while (true) {
            const asked = yield* COMPLETION.read(recordPath);
            if (asked?.reply !== undefined) {
              return asked.reply;
            }
            const remaining = Duration.seconds(deadline - (yield* nowEpochSeconds));
            if (Duration.isLessThanOrEqualTo(remaining, Duration.zero)) {
              return yield* new CompletionTimeoutError({
                sessionId,
                timeoutSeconds,
                message: `the session replied to no completion within ${timeoutSeconds} s`,
              });
            }
            yield* feed.awaitChange(Duration.min(remaining, WATCH_FALLBACK_INTERVAL));
          }
        }).pipe(Effect.scoped, withFsPath);

        return yield* awaitReply.pipe(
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
        pending,
        listed,
        replied,
      });
    }),
  );
}
