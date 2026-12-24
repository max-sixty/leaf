/**
 * Detached child process spawning and starter/child FD handoff
 * (`src/leaf/base/detached.py`).
 *
 * Uses Effect's `ChildProcess` directly:
 * - `detached: true` puts the child in its own POSIX session/process group.
 * - `additionalFds.fd3 = { type: "output" }` gives the child FD 3 as a one-way
 *   JSON answer pipe readable via `handle.getOutputFd(3)`.
 * - `additionalFds.fd4 = startLock.fd` passes the parent's `StartLock` directly
 *   to the child on FD 4 without clearing `FD_CLOEXEC` globally in the parent.
 * - `handle.unref` detaches the handle from the spawn scope immediately so
 *   scope exit (normal return, timeout/`StillStartingError`, or interruption)
 *   leaves the child running and holding FD 4 until it answers or exits.
 */
import {
  Cause,
  Duration,
  Effect,
  Option,
  type PlatformError,
  Predicate,
  Schema,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type { StartLock } from "./file-lock";
import { closeFd, openFileDescriptor, writeRawFd } from "./fs-ops";

export const DETACHED_ANSWER_FD = 3;
export const DETACHED_LOCK_FD = 4;

const textEncoder = new TextEncoder();

export class StillStartingError extends Schema.TaggedError<
  StillStartingError,
  { readonly brand: unique symbol }
>()("StillStartingError", {
  what: Schema.String,
  message: Schema.String,
}) {}

export class DetachedStartError extends Schema.TaggedError<
  DetachedStartError,
  { readonly brand: unique symbol }
>()("DetachedStartError", {
  what: Schema.String,
  reason: Schema.String,
  message: Schema.String,
}) {}

/**
 * Exponential backoff delay for retrying detached workers (`detached.retry_delay`):
 * 1 s after failure 1, doubling to a 30 s ceiling.
 */
export const retryDelay = (failures: number): Duration.Duration =>
  Duration.seconds(Math.min(30, 2 ** Math.min(Math.max(failures, 1) - 1, 5)));

export interface StartDetachedOptions<A = Readonly<Record<string, unknown>>> {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly what: string;
  readonly lock: StartLock;
  readonly cwd?: string | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly extendEnv?: boolean | undefined;
  readonly logPath?: string | undefined;
  readonly deadline?: Duration.Input | undefined;
  /** Append `["--starter", "3", "4"]` to `args` (defaults to `true`). */
  readonly appendStarterArgs?: boolean | undefined;
  readonly answerSchema?: Schema.Decoder<A> | undefined;
}

const decodeAnswerJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

/**
 * Spawn a detached child process that inherits `options.lock` on FD 4 and writes
 * a single newline-delimited JSON answer on FD 3.
 *
 * Returns the parsed answer once the child reports ready, fails with
 * `StillStartingError` if `options.deadline` elapses first (leaving the child
 * running and holding the inherited lock), or fails with `DetachedStartError`
 * when the child refuses or exits before answering.
 */
export const startDetached = <A = Readonly<Record<string, unknown>>>(
  options: StartDetachedOptions<A>,
): Effect.Effect<
  A,
  StillStartingError | DetachedStartError | PlatformError.PlatformError,
  ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const args =
      options.appendStarterArgs === false
        ? options.args
        : [
            ...options.args,
            "--starter",
            String(DETACHED_ANSWER_FD),
            String(DETACHED_LOCK_FD),
          ];

    const logFd =
      options.logPath !== undefined
        ? yield* openFileDescriptor(options.logPath, "append", 0o600)
        : undefined;

    const handle = yield* spawner.spawn(
      ChildProcess.make(options.command, args, {
        ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
        ...(options.env !== undefined ? { env: options.env } : {}),
        ...(options.extendEnv !== undefined ? { extendEnv: options.extendEnv } : {}),
        detached: true,
        stdin: "ignore",
        stdout: logFd ?? "ignore",
        stderr: logFd ?? "ignore",
        additionalFds: {
          fd3: { type: "output" },
          fd4: options.lock.fd,
        },
      }),
    );

    // Detach immediately so closing the spawn scope never kills the child.
    yield* Effect.asVoid(handle.unref);

    const readFirstLine = handle
      .getOutputFd(DETACHED_ANSWER_FD)
      .pipe(Stream.decodeText(), Stream.splitLines, Stream.runHead);

    const timed =
      options.deadline !== undefined
        ? yield* readFirstLine.pipe(Effect.timeoutOption(options.deadline))
        : Option.some(yield* readFirstLine);

    if (Option.isNone(timed)) {
      return yield* new StillStartingError({
        what: options.what,
        message: `${options.what} is still starting`,
      });
    }

    const line = timed.value;
    if (Option.isNone(line) || line.value.trim().length === 0) {
      const reason = `${options.what} did not start`;
      return yield* new DetachedStartError({
        what: options.what,
        reason,
        message: reason,
      });
    }

    const parsed = yield* decodeAnswerJson(line.value).pipe(
      Effect.mapError((cause) => {
        const reason = `${options.what} sent an unreadable startup answer: ${cause.message}`;
        return new DetachedStartError({
          what: options.what,
          reason,
          message: reason,
        });
      }),
    );

    if ("error" in parsed) {
      const rawError = parsed["error"];
      const reason =
        Predicate.isString(rawError) && rawError.length > 0
          ? rawError
          : `${options.what} did not start`;
      return yield* new DetachedStartError({
        what: options.what,
        reason,
        message: reason,
      });
    }

    if (options.answerSchema !== undefined) {
      return yield* Schema.decodeEffect(options.answerSchema)(parsed).pipe(
        Effect.mapError((cause) => {
          const reason = `${options.what} sent an invalid startup answer: ${cause.message}`;
          return new DetachedStartError({
            what: options.what,
            reason,
            message: reason,
          });
        }),
      );
    }

    return parsed as A;
  }).pipe(Effect.scoped);

const formatFailureReason = (cause: Cause.Cause<unknown>): string => {
  const err = Cause.squash(cause);
  if (
    typeof err === "object" &&
    err !== null &&
    "reason" in err &&
    typeof (err as { reason?: unknown }).reason === "string"
  ) {
    return (err as { reason: string }).reason;
  }
  if (err instanceof Error && err.message.length > 0) {
    return err.message;
  }
  return Cause.pretty(cause);
};

/**
 * Child-side counterpart of `startDetached` (`detached.answering`).
 *
 * Supplies `ready(answer)` which writes the JSON answer line to `answerFd`,
 * closes `answerFd`, and closes `lockFd` (releasing the inherited `StartLock`
 * once the parent has closed its copy too). Any failure before `ready` writes
 * `{"error": reason}` to `answerFd` and closes both descriptors.
 */
export const withAnswering = <A, E, R>(
  answerFd: number,
  lockFd: number,
  use: (
    ready: (answer: Readonly<Record<string, unknown>>) => Effect.Effect<void>,
  ) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.suspend(() => {
    let answered = false;

    const tell = (words: Readonly<Record<string, unknown>>): Effect.Effect<void> =>
      writeRawFd(answerFd, textEncoder.encode(`${JSON.stringify(words)}\n`)).pipe(
        // A starter that left at its deadline closed its read end (EPIPE).
        Effect.ignore,
        Effect.ensuring(closeFd(answerFd)),
      );

    const ready = (words: Readonly<Record<string, unknown>>): Effect.Effect<void> =>
      Effect.suspend(() => {
        if (answered) return Effect.void;
        answered = true;
        return tell(words).pipe(Effect.andThen(closeFd(lockFd)));
      });

    return use(ready).pipe(
      Effect.onError((cause) =>
        Effect.suspend(() => {
          if (answered) return Effect.void;
          answered = true;
          return tell({ error: formatFailureReason(cause) }).pipe(
            Effect.andThen(closeFd(lockFd)),
          );
        }),
      ),
    );
  });
