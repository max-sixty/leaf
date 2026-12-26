/**
 * Non-blocking subprocess helpers built on Effect's `ChildProcessSpawner`.
 */
import { Effect, Stream } from "effect";
import { CliError } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { errorMessage } from "../../../server/platform/refusals.ts";
import { userError } from "./cli.ts";
import { REPO_ROOT } from "./repo.ts";

const utf8Encoder = new TextEncoder();

export interface ProcessOptions {
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly extendEnv?: boolean;
  readonly stdin?: string | Uint8Array;
}

interface ProcessResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

const collectText = (stream: Stream.Stream<Uint8Array, unknown>) =>
  stream.pipe(Stream.decodeText(), Stream.mkString);

const collectBytes = (stream: Stream.Stream<Uint8Array, unknown>) =>
  Stream.runCollect(stream).pipe(
    Effect.map((chunks) => {
      const list = Array.from(chunks);
      const total = list.reduce((sum, chunk) => sum + chunk.byteLength, 0);
      const out = new Uint8Array(total);
      let offset = 0;
      for (const chunk of list) {
        out.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return out;
    }),
  );

const stdinOption = (stdin: string | Uint8Array | undefined) =>
  stdin === undefined
    ? ("ignore" as const)
    : Stream.make(typeof stdin === "string" ? utf8Encoder.encode(stdin) : stdin);

const childOptions = (options?: ProcessOptions) => ({
  cwd: options?.cwd ?? REPO_ROOT,
  ...(options?.env !== undefined
    ? { env: options.env, extendEnv: options.extendEnv ?? false }
    : {}),
});

const exitCodeOf = (status: ChildProcessSpawner.ExitStatus): number =>
  status._tag === "Exited" ? Number(status.code) : -1;

/** Spawn a command and collect its exit code, stdout, and stderr as UTF-8 text. */
const runProcess = (
  command: string,
  args: ReadonlyArray<string>,
  options?: ProcessOptions,
): Effect.Effect<
  ProcessResult,
  CliError.UserError,
  ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const handle = yield* spawner.spawn(
        ChildProcess.make(command, args, {
          ...childOptions(options),
          stdin: stdinOption(options?.stdin),
          stdout: "pipe",
          stderr: "pipe",
        }),
      );
      const [stdout, stderr, status] = yield* Effect.all(
        [collectText(handle.stdout), collectText(handle.stderr), handle.exitStatus],
        { concurrency: "unbounded" },
      );
      return { exitCode: exitCodeOf(status), stdout, stderr };
    }),
  ).pipe(Effect.mapError((cause) => userError(errorMessage(cause), cause)));

/** Spawn a command, require exit 0, and return stdout (or fail with combined output). */
export const runChecked = (
  command: string,
  args: ReadonlyArray<string>,
  options?: ProcessOptions & { readonly label?: string },
): Effect.Effect<string, CliError.UserError, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    const result = yield* runProcess(command, args, options);
    if (result.exitCode !== 0) {
      const label = options?.label ?? `${command} ${args.join(" ")}`;
      const detail = `${result.stdout}${result.stderr}`.trim();
      return yield* userError(
        detail
          ? `${label} exited ${result.exitCode}:\n${detail}`
          : `${label} exited ${result.exitCode}`,
      );
    }
    return result.stdout;
  });

/** Spawn a command, require exit 0, and return raw stdout bytes. */
export const runCheckedBytes = (
  command: string,
  args: ReadonlyArray<string>,
  options?: ProcessOptions,
): Effect.Effect<
  Uint8Array,
  CliError.UserError,
  ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const handle = yield* spawner.spawn(
        ChildProcess.make(command, args, {
          ...childOptions(options),
          stdin: stdinOption(options?.stdin),
          stdout: "pipe",
          stderr: "pipe",
        }),
      );
      const [stdout, stderr, status] = yield* Effect.all(
        [collectBytes(handle.stdout), collectText(handle.stderr), handle.exitStatus],
        { concurrency: "unbounded" },
      );
      const code = exitCodeOf(status);
      if (code !== 0) {
        const detail = stderr.trim();
        return yield* userError(
          detail
            ? `${command} ${args.join(" ")} exited ${code}:\n${detail}`
            : `${command} ${args.join(" ")} exited ${code}`,
        );
      }
      return stdout;
    }),
  ).pipe(
    Effect.mapError((cause) =>
      cause instanceof CliError.UserError
        ? cause
        : userError(errorMessage(cause), cause),
    ),
  );

/** Spawn a command inheriting stdin, stdout, and stderr, returning its exit code. */
export const runInherited = (
  command: string,
  args: ReadonlyArray<string>,
  options?: Omit<ProcessOptions, "stdin">,
): Effect.Effect<number, CliError.UserError, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const handle = yield* spawner.spawn(
        ChildProcess.make(command, args, {
          ...childOptions(options),
          stdin: "inherit",
          stdout: "inherit",
          stderr: "inherit",
        }),
      );
      return exitCodeOf(yield* handle.exitStatus);
    }),
  ).pipe(Effect.mapError((cause) => userError(errorMessage(cause), cause)));
