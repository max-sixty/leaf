/**
 * Non-blocking subprocess helpers built on Effect's `ChildProcessSpawner`.
 */
import { Effect, Option, Stream } from "effect";
import type { CliError } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { SignalExit } from "../../../server/platform/run-main.ts";
import { asUserError, userError } from "./cli.ts";
import { REPO_ROOT } from "./repo.ts";

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

export interface ProcessOptions {
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly extendEnv?: boolean;
  readonly stdin?: string | Uint8Array;
}

export const collectText = (stream: Stream.Stream<Uint8Array, unknown>) =>
  stream.pipe(Stream.decodeText(), Stream.mkString);

const collectBytes = (stream: Stream.Stream<Uint8Array, unknown>) =>
  Stream.runCollect(stream).pipe(
    Effect.map((chunks) => new Uint8Array(Buffer.concat(Array.from(chunks)))),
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

/** Spawn a command, require exit 0, and return raw stdout bytes. */
export const runCheckedBytes = (
  command: string,
  args: ReadonlyArray<string>,
  options?: ProcessOptions & { readonly label?: string },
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
      const exitCode = exitCodeOf(status);
      if (exitCode !== 0) {
        const label = options?.label ?? `${command} ${args.join(" ")}`;
        const detail = `${utf8Decoder.decode(stdout)}${stderr}`.trim();
        return yield* userError(
          detail
            ? `${label} exited ${exitCode}:\n${detail}`
            : `${label} exited ${exitCode}`,
        );
      }
      return stdout;
    }),
  ).pipe(Effect.mapError(asUserError));

/** Spawn a command, require exit 0, and return stdout decoded as UTF-8. */
export const runChecked = (
  command: string,
  args: ReadonlyArray<string>,
  options?: ProcessOptions & { readonly label?: string },
): Effect.Effect<string, CliError.UserError, ChildProcessSpawner.ChildProcessSpawner> =>
  runCheckedBytes(command, args, options).pipe(
    Effect.map((bytes) => utf8Decoder.decode(bytes)),
  );

/**
 * Spawn a command inheriting stdio in this process group (`detached: false`),
 * so Ctrl-C reaches the child and lets its cleanup finish before exiting.
 */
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
          detached: false,
          stdin: "inherit",
          stdout: "inherit",
          stderr: "inherit",
        }),
      );
      const status = yield* handle.exitStatus.pipe(
        Effect.onInterrupt(() =>
          Effect.gen(function* () {
            const exit = yield* Effect.serviceOption(SignalExit);
            // The terminal's Ctrl-C reached the child too; wait for its cleanup
            // instead of aborting teardown with a second signal on scope exit.
            if (
              Option.isSome(exit) &&
              (yield* exit.value.receivedSignal) === "SIGINT"
            ) {
              yield* Effect.ignore(handle.exitStatus);
            }
          }),
        ),
      );
      return status._tag === "Exited" ? Number(status.code) : 128;
    }),
  ).pipe(Effect.mapError(asUserError));
