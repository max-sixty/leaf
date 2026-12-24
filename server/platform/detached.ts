/**
 * Detached child process startup with one-way answer pipe and inherited lock
 * descriptor.
 *
 * Built directly on Effect 4.2.1 `ChildProcess.make` (`detached: true`,
 * `additionalFds: { fd3: { type: "output" }, fd4: lock.fd }`, `handle.unref`),
 * avoiding raw variadic `fcntl` FFI bindings and keeping the child alive after
 * the starter's `Scope` closes.
 */
import {
  Duration,
  Effect,
  Option,
  type Path,
  type PlatformError,
  Predicate,
  Schema,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as fs from "node:fs";
import { HARNESS_SESSION_ENV_VARS } from "./env";
import { RefusedError } from "./refusals";

const textEncoder = new TextEncoder();

const closeFdQuiet = (fd: number): void => {
  try {
    fs.closeSync(fd);
  } catch {
    // Already closed.
  }
};

const writeRawFdAll = (fd: number, bytes: Uint8Array): void => {
  let offset = 0;
  while (offset < bytes.byteLength) {
    const written = fs.writeSync(fd, bytes, offset, bytes.byteLength - offset);
    if (written <= 0) throw new Error("short write returned 0 bytes");
    offset += written;
  }
};

export class StillStartingError extends Schema.TaggedError<
  StillStartingError,
  { readonly brand: unique symbol }
>()("StillStartingError", {
  what: Schema.String,
  message: Schema.String,
}) {}

/**
 * Exponential retry backoff ladder:
 * 1s, 2s, 4s, 8s, 16s, 30s cap.
 */
export const retryDelay = (failures: number): Duration.Duration =>
  Duration.seconds(Math.min(30, 2 ** Math.min(Math.max(failures - 1, 0), 5)));

/**
 * Build an environment map stripped of harness session identity variables so a
 * detached server or render-check child never attributes its work to a session.
 */
const detachedEnv = (
  baseEnv: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string> => {
  const stripped = new Set<string>(HARNESS_SESSION_ENV_VARS);
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value !== undefined && !stripped.has(key)) {
      env[key] = value;
    }
  }
  return env;
};

export interface StartDetachedOptions {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  readonly what: string;
  readonly lockFd: number;
  readonly env?: Readonly<Record<string, string>> | undefined;
  readonly deadline?: Duration.Input | undefined;
}

const AnswerPayloadSchema = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.Unknown),
);

/**
 * Spawn a detached child inheriting `fd3` (answer pipe) and `fd4` (`lockFd`),
 * wait for one JSON answer line up to `deadline`, and unref the child before
 * returning so the caller can exit while the child continues running.
 */
export const startDetached = Effect.fn("detached.startDetached")(function* (
  options: StartDetachedOptions,
): Effect.fn.Return<
  Readonly<Record<string, unknown>>,
  RefusedError | StillStartingError | PlatformError.PlatformError,
  ChildProcessSpawner.ChildProcessSpawner
> {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fullArgs = [...options.args, "--starter", "3", "4"];
  const command = ChildProcess.make(options.command, fullArgs, {
    cwd: options.cwd,
    env: options.env ?? detachedEnv(),
    extendEnv: false,
    detached: true,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
    additionalFds: {
      fd3: { type: "output" },
      fd4: options.lockFd,
    },
  });

  return yield* Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* spawner.spawn(command);
      yield* Effect.asVoid(handle.unref);

      const readAnswer = handle
        .getOutputFd(3)
        .pipe(Stream.decodeText(), Stream.mkString);

      const raw =
        options.deadline !== undefined
          ? yield* readAnswer.pipe(
              Effect.timeoutOption(options.deadline),
              Effect.flatMap(
                Option.match({
                  onNone: () =>
                    Effect.fail(
                      new StillStartingError({
                        what: options.what,
                        message: `${options.what} is still starting`,
                      }),
                    ),
                  onSome: Effect.succeed,
                }),
              ),
            )
          : yield* readAnswer;

      const firstLine = raw.split(/\r?\n/, 1)[0]?.trim() ?? "";
      const decoded = yield* Schema.decodeEffect(AnswerPayloadSchema)(
        firstLine.length > 0 ? firstLine : '{"error":null}',
      ).pipe(
        Effect.orElseSucceed(
          () => ({ error: null }) as Readonly<Record<string, unknown>>,
        ),
      );

      if ("error" in decoded) {
        const errText =
          Predicate.isString(decoded["error"]) && decoded["error"].length > 0
            ? decoded["error"]
            : `${options.what} did not start`;
        return yield* new RefusedError({ reason: errText });
      }
      return decoded;
    }),
  );
});

/**
 * Child-side handoff: executes `use(ready)`. Calling
 * `ready(payload)` writes the JSON answer to `answerFd` and closes both
 * `answerFd` and `lockFd`. If `use` fails before calling `ready`, sends
 * `{"error": reason}` on `answerFd` and closes both descriptors.
 */
export const withDetachedAnswer = <A, E, R>(
  answerFd: number,
  lockFd: number,
  use: (
    ready: (payload: Readonly<Record<string, unknown>>) => Effect.Effect<void>,
  ) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.suspend(() => {
    let answered = false;

    const tell = (payload: Readonly<Record<string, unknown>>): void => {
      if (answered) return;
      answered = true;
      try {
        writeRawFdAll(answerFd, textEncoder.encode(`${JSON.stringify(payload)}\n`));
      } catch {
        // Starter left at deadline and closed its reader end.
      } finally {
        closeFdQuiet(answerFd);
      }
    };

    const ready = (payload: Readonly<Record<string, unknown>>): Effect.Effect<void> =>
      Effect.sync(() => {
        tell(payload);
        closeFdQuiet(lockFd);
      });

    return use(ready).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          const reason =
            error instanceof RefusedError
              ? error.reason
              : error instanceof Error
                ? error.message
                : String(error);
          tell({ error: reason });
          closeFdQuiet(lockFd);
        }),
      ),
      Effect.tapDefect((defect) =>
        Effect.sync(() => {
          const reason = defect instanceof Error ? defect.message : String(defect);
          tell({ error: reason });
          closeFdQuiet(lockFd);
        }),
      ),
    );
  });

/** Build the Bun command and args to spawn this Leaf checkout's `server/main.ts`. */
export const leafServerSpawnSpec = (
  rootDir: string,
  pathService: Path.Path,
  subcommandArgs: ReadonlyArray<string>,
): { readonly command: string; readonly args: ReadonlyArray<string> } => ({
  command: process.execPath,
  args: [
    "--no-install",
    "--no-env-file",
    "--config=/dev/null",
    `--tsconfig-override=${pathService.join(rootDir, "server", "vendor", "tsconfig.json")}`,
    pathService.join(rootDir, "server", "main.ts"),
    ...subcommandArgs,
  ],
});
