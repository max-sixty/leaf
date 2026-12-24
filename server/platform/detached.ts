/**
 * Detached child startup with one-way answer pipe and inherited start lock
 * (`--starter ANSWER LOCK`, matching `src/leaf/base/detached.py` / #11232).
 *
 * Uses Effect's `ChildProcess.make` with `detached: true`, numeric
 * `additionalFds` (`fd3` = write end of a `FD_CLOEXEC` POSIX `pipe(2)`,
 * `fd4` = caller's `StartLock` fd), and `handle.unref`. Never clears
 * `FD_CLOEXEC` globally in the parent.
 *
 * Gate 0B finding: `additionalFds: { fd3: { type: "output" } }` on Bun 1.3.5 +
 * `@effect/platform-bun@4.2.1` routes `stdio[3]` through an intermediate
 * `PassThrough` stream; interrupting `handle.getOutputFd(3)` on a starter
 * deadline closes only the `PassThrough`, leaving `childProcess.stdio[3]` open
 * and ref'd so the parent process hangs even after `handle.unref` and child
 * exit. Passing our own `FD_CLOEXEC` POSIX pipe write-end as numeric `fd3`
 * avoids that hang completely while guaranteeing one-way pipe EOF/EPIPE semantics.
 */
import {
  Cause,
  Context,
  type Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Predicate,
  Schema,
  Scope,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as fs from "node:fs";
import type { StartLock } from "./file-lock";
import { Posix, type PosixError } from "./posix";

export const STARTER_ANSWER_FD = 3;
export const STARTER_LOCK_FD = 4;

export class StillStartingError extends Schema.TaggedError<
  StillStartingError,
  { readonly brand: unique symbol }
>()("StillStartingError", {
  what: Schema.String,
  message: Schema.String,
}) {}

export class DetachedRefusedError extends Schema.TaggedError<
  DetachedRefusedError,
  { readonly brand: unique symbol }
>()("DetachedRefusedError", {
  what: Schema.String,
  reason: Schema.String,
}) {}

export class DetachedStartError extends Schema.TaggedError<
  DetachedStartError,
  { readonly brand: unique symbol }
>()("DetachedStartError", {
  what: Schema.String,
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

export interface DetachedStartOptions {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly what: string;
  readonly lock: StartLock;
  readonly cwd?: string | undefined;
  readonly env?: Record<string, string | undefined> | undefined;
  readonly extendEnv?: boolean | undefined;
  readonly logPath?: string | undefined;
  readonly deadline?: Duration.Input | undefined;
}

/** Backoff ladder shared by retrying detached processes (`detached.py:retry_delay`). */
export const retryDelaySeconds = (failures: number): number =>
  Math.min(30, 2 ** Math.min(Math.max(failures - 1, 0), 5));

const closeFdQuiet = (fd: number): void => {
  try {
    fs.closeSync(fd);
  } catch {
    // Already closed.
  }
};

/**
 * Read a single newline-delimited JSON response (or EOF) from `readFd`.
 * Takes ownership of `readFd` via `autoClose: true` (note: Bun 1.3.5 closes
 * the descriptor on `stream.destroy()` even when `autoClose: false`, so
 * letting `ReadStream` own the descriptor prevents double-close races).
 */
const readAnswerLine = (
  readFd: number,
  what: string,
): Effect.Effect<string, DetachedStartError> =>
  Effect.callback<string, DetachedStartError>((resume) => {
    const stream = fs.createReadStream("", { fd: readFd, autoClose: true });
    let buffer = "";
    let settled = false;

    const finish = (effect: Effect.Effect<string, DetachedStartError>) => {
      if (settled) return;
      settled = true;
      stream.destroy();
      resume(effect);
    };

    stream.on("data", (chunk: Buffer | string) => {
      buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      const nl = buffer.indexOf("\n");
      if (nl !== -1) {
        finish(Effect.succeed(buffer.slice(0, nl)));
      }
    });
    stream.on("end", () => finish(Effect.succeed(buffer)));
    stream.on("error", (cause) =>
      finish(
        Effect.fail(
          new DetachedStartError({
            what,
            message: `Failed reading starter response from ${what}: ${cause.message}`,
            cause,
          }),
        ),
      ),
    );

    return Effect.sync(() => {
      if (!settled) {
        settled = true;
        stream.destroy();
      }
    });
  });

const parseStarterAnswer = (
  rawLine: string,
  what: string,
): Effect.Effect<Record<string, unknown>, DetachedRefusedError> => {
  const trimmed = rawLine.trim();
  if (trimmed.length === 0) {
    return Effect.fail(
      new DetachedRefusedError({
        what,
        reason: `${what} did not start`,
      }),
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return Effect.fail(
      new DetachedRefusedError({
        what,
        reason: `${what} sent invalid starter response`,
      }),
    );
  }
  if (!Predicate.isObject(parsed) || Array.isArray(parsed)) {
    return Effect.fail(
      new DetachedRefusedError({
        what,
        reason: `${what} did not start`,
      }),
    );
  }
  const record = parsed as Record<string, unknown>;
  if ("error" in record) {
    const reason =
      typeof record.error === "string" && record.error.length > 0
        ? record.error
        : `${what} did not start`;
    return Effect.fail(new DetachedRefusedError({ what, reason }));
  }
  return Effect.succeed(record);
};

export class DetachedStarter extends Context.Service<
  DetachedStarter,
  {
    start(
      options: DetachedStartOptions,
    ): Effect.Effect<
      Record<string, unknown>,
      StillStartingError | DetachedRefusedError | DetachedStartError
    >;
  }
>()("leaf/server/platform/DetachedStarter") {
  static readonly layerNoDeps: Layer.Layer<
    DetachedStarter,
    never,
    Posix | ChildProcessSpawner.ChildProcessSpawner
  > = Layer.effect(
    DetachedStarter,
    Effect.gen(function* () {
      const posix = yield* Posix;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

      const start = Effect.fn("DetachedStarter.start")(function* (
        options: DetachedStartOptions,
      ): Effect.fn.Return<
        Record<string, unknown>,
        StillStartingError | DetachedRefusedError | DetachedStartError
      > {
        const [readFd, writeFd] = yield* posix.pipeCloexec.pipe(
          Effect.mapError(
            (cause) =>
              new DetachedStartError({
                what: options.what,
                message: cause.message,
                cause,
              }),
          ),
        );

        let readOwnedByStream = false;

        return yield* Effect.scoped(
          Effect.gen(function* () {
            const outerScope = yield* Effect.scope;
            yield* Scope.addFinalizer(
              outerScope,
              Effect.sync(() => {
                if (!readOwnedByStream) {
                  closeFdQuiet(readFd);
                }
              }),
            );

            // Spawn inside an inner scope that closes right after `handle.unref`
            // so `ChildProcessSpawner` releases its spawn handle without
            // signalling the detached child.
            yield* Effect.scoped(
              Effect.gen(function* () {
                const spawnScope = yield* Effect.scope;
                yield* Scope.addFinalizer(
                  spawnScope,
                  Effect.sync(() => closeFdQuiet(writeFd)),
                );

                let logFd: number | undefined;
                if (options.logPath !== undefined) {
                  logFd = yield* Effect.try({
                    try: () =>
                      fs.openSync(
                        options.logPath!,
                        fs.constants.O_WRONLY |
                          fs.constants.O_CREAT |
                          fs.constants.O_APPEND,
                        0o666,
                      ),
                    catch: (cause) =>
                      new DetachedStartError({
                        what: options.what,
                        message: `Failed to open log file ${options.logPath}: ${String(cause)}`,
                        cause,
                      }),
                  });
                  const openedLogFd = logFd;
                  yield* Scope.addFinalizer(
                    spawnScope,
                    Effect.sync(() => closeFdQuiet(openedLogFd)),
                  );
                }

                const command = ChildProcess.make(
                  options.command,
                  [
                    ...options.args,
                    "--starter",
                    String(STARTER_ANSWER_FD),
                    String(STARTER_LOCK_FD),
                  ],
                  {
                    detached: true,
                    cwd: options.cwd,
                    env: options.env,
                    extendEnv: options.extendEnv,
                    stdin: "ignore",
                    stdout: logFd ?? "ignore",
                    stderr: logFd ?? "ignore",
                    additionalFds: {
                      [`fd${STARTER_ANSWER_FD}`]: writeFd,
                      [`fd${STARTER_LOCK_FD}`]: options.lock.fd,
                    },
                  },
                );

                const handle = yield* spawner.spawn(command).pipe(
                  Effect.mapError(
                    (cause) =>
                      new DetachedStartError({
                        what: options.what,
                        message: `Failed to spawn ${options.what}: ${cause.message}`,
                        cause,
                      }),
                  ),
                );
                yield* handle.unref.pipe(
                  Effect.asVoid,
                  Effect.mapError(
                    (cause) =>
                      new DetachedStartError({
                        what: options.what,
                        message: `Failed to unref ${options.what}: ${cause.message}`,
                        cause,
                      }),
                  ),
                );
              }),
            );

            // Hand `readFd` to the ReadStream; wait with optional deadline.
            readOwnedByStream = true;
            const readEffect = readAnswerLine(readFd, options.what);

            if (options.deadline !== undefined) {
              const maybeLine = yield* readEffect.pipe(
                Effect.timeoutOption(options.deadline),
              );
              if (Option.isNone(maybeLine)) {
                return yield* new StillStartingError({
                  what: options.what,
                  message: `${options.what} is still starting`,
                });
              }
              return yield* parseStarterAnswer(maybeLine.value, options.what);
            }

            const line = yield* readEffect;
            return yield* parseStarterAnswer(line, options.what);
          }),
        );
      });

      return DetachedStarter.of({ start });
    }),
  );

  static readonly layer: Layer.Layer<
    DetachedStarter,
    PosixError,
    ChildProcessSpawner.ChildProcessSpawner
  > = this.layerNoDeps.pipe(Layer.provide(Posix.layer));
}

/**
 * Child-side counterpart to `DetachedStarter.start` (mirrors
 * `detached.py:answering`). Calls `ready(words)` once the child is serving to
 * answer the starter (ignoring EPIPE if the starter left at its deadline) and
 * close the inherited start lock. On failure before `ready`, writes
 * `{"error": reason}` and closes both descriptors.
 */
export const answering = <A, E, R>(
  answerFd: number,
  lockFd: number,
  use: (
    ready: (words: Record<string, unknown>) => Effect.Effect<void>,
  ) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.suspend(() => {
    let answered = false;
    let lockClosed = false;

    const tell = (words: Record<string, unknown>): void => {
      if (answered) return;
      answered = true;
      try {
        const payload = new TextEncoder().encode(`${JSON.stringify(words)}\n`);
        fs.writeSync(answerFd, payload);
      } catch {
        // Starter may have left at its deadline (EPIPE).
      } finally {
        closeFdQuiet(answerFd);
      }
    };

    const closeLock = (): void => {
      if (lockClosed) return;
      lockClosed = true;
      closeFdQuiet(lockFd);
    };

    const ready = (words: Record<string, unknown>): Effect.Effect<void> =>
      Effect.sync(() => {
        tell(words);
        closeLock();
      });

    return use(ready).pipe(
      Effect.onExit((exit) =>
        Effect.sync(() => {
          if (Exit.isFailure(exit) && !answered) {
            const squashed = Cause.squash(exit.cause);
            const reason =
              squashed instanceof Error && squashed.message.length > 0
                ? squashed.message
                : String(squashed);
            tell({ error: reason });
          }
          closeLock();
        }),
      ),
    );
  });
