/**
 * Child-process helpers: detached spawning with starter/child FD handoff
 * (`startDetached`, `withAnswering`), captured command execution
 * (`runCommandCapture`), and fire-and-forget detached launches
 * (`spawnDetachedQuiet`).
 *
 * Uses Effect's `ChildProcess` directly:
 * - `detached: true` puts the child in its own POSIX session/process group.
 * - The shell that starts the child exits at once, so the child is no descendant of its
 *   caller: a harness that stops its background watch may stop every descendant of it.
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
  type Duration,
  Effect,
  type FileSystem,
  Option,
  type Path,
  type PlatformError,
  Predicate,
  Schema,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type { StartLock } from "./file-lock";
import { closeFd, openFileDescriptor, writeRawFd } from "./fs-ops";
import { errorMessage } from "./refusals";
import { sandboxRefusal } from "./sandbox";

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

export interface StartDetachedOptions<A> {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly what: string;
  readonly lock: StartLock;
  readonly answerSchema: Schema.Decoder<A>;
  readonly cwd?: string | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly logPath?: string | undefined;
  readonly deadline?: Duration.Input | undefined;
}

const decodeAnswerJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

/**
 * Spawn a detached child process that inherits `options.lock` on FD 4 and writes
 * a single newline-delimited JSON answer on FD 3.
 *
 * Returns the schema-decoded answer once the child reports ready, fails with
 * `StillStartingError` if `options.deadline` elapses first (leaving the child
 * running and holding the inherited lock), or fails with `DetachedStartError`
 * when the child refuses or exits before answering.
 */
export const startDetached = <A>(
  options: StartDetachedOptions<A>,
): Effect.Effect<
  A,
  StillStartingError | DetachedStartError | PlatformError.PlatformError,
  ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const args = [
      ...options.args,
      "--starter",
      String(DETACHED_ANSWER_FD),
      "--starter",
      String(DETACHED_LOCK_FD),
    ];

    const logFd =
      options.logPath !== undefined
        ? yield* openFileDescriptor(options.logPath, "append", 0o600)
        : undefined;

    const handle = yield* spawner.spawn(
      ChildProcess.make("/bin/sh", ["-c", '"$@" &', "leaf", options.command, ...args], {
        ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
        ...(options.env !== undefined ? { env: options.env, extendEnv: true } : {}),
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
    yield* handle.exitCode;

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
  }).pipe(Effect.scoped);

/** The one line that says why `cause` failed. */
export const formatFailureReason = (cause: Cause.Cause<unknown>): string => {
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
    return errorMessage(err);
  }
  return Cause.pretty(cause);
};

/**
 * Child-side counterpart of `startDetached`.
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
): Effect.Effect<A, E, R | FileSystem.FileSystem | Path.Path> =>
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
          return sandboxRefusal(Cause.squash(cause)).pipe(
            Effect.flatMap((sandboxed) =>
              tell({ error: sandboxed ?? formatFailureReason(cause) }),
            ),
            Effect.andThen(closeFd(lockFd)),
          );
        }),
      ),
    );
  });

/** Build the Bun command and args to spawn this Leaf, as `bin/leaf` runs it. */
export const leafServerSpawnSpec = (
  rootDir: string,
  pathService: Path.Path,
  subcommandArgs: ReadonlyArray<string>,
): { readonly command: string; readonly args: ReadonlyArray<string> } => ({
  command: process.execPath,
  args: Bun.isStandaloneExecutable
    ? subcommandArgs
    : [
        "--no-install",
        "--no-env-file",
        "--config=/dev/null",
        `--tsconfig-override=${pathService.join(rootDir, "server", "vendor", "tsconfig.json")}`,
        pathService.join(rootDir, "server", "platform", "start.js"),
        ...subcommandArgs,
      ],
});

/** Run a command with piped stdout/stderr, returning both as UTF-8 text and its exit code. */
export const runCommandCapture = (
  command: string,
  args: ReadonlyArray<string>,
  options?: {
    readonly cwd?: string | undefined;
    readonly env?: Readonly<Record<string, string | undefined>> | undefined;
    readonly stdin?: string | undefined;
  },
): Effect.Effect<
  { readonly stdout: string; readonly stderr: string; readonly exitCode: number },
  PlatformError.PlatformError,
  ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const handle = yield* spawner.spawn(
        ChildProcess.make(command, args, {
          cwd: options?.cwd,
          env: options?.env,
          extendEnv: true,
          stdin:
            options?.stdin !== undefined
              ? { stream: Stream.make(textEncoder.encode(options.stdin)) }
              : "ignore",
          stdout: "pipe",
          stderr: "pipe",
        }),
      );
      const [stdout, stderr, status] = yield* Effect.all(
        [
          Stream.mkString(Stream.decodeText(handle.stdout)),
          Stream.mkString(Stream.decodeText(handle.stderr)),
          handle.exitStatus,
        ],
        { concurrency: "unbounded" },
      );
      return {
        stdout,
        stderr,
        exitCode: status._tag === "Exited" ? Number(status.code) : 1,
      };
    }),
  );

/** Spawn a detached fire-and-forget process with stdio ignored; returns whether spawn succeeded. */
export const spawnDetachedQuiet = (
  command: string,
  args: ReadonlyArray<string>,
  options?: {
    readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  },
): Effect.Effect<boolean, never, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const handle = yield* spawner.spawn(
        ChildProcess.make(command, args, {
          env: options?.env,
          extendEnv: true,
          detached: true,
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
        }),
      );
      yield* Effect.asVoid(handle.unref);
      return true;
    }),
  ).pipe(Effect.orElseSucceed(() => false));
