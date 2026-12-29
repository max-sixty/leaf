/**
 * Non-blocking subprocess helpers built on Effect's `ChildProcessSpawner`.
 */
import * as net from "node:net";
import { Effect, Option, Stream } from "effect";
import type { CliError } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { ExitStatusError } from "../../../server/platform/refusals.ts";
import { SignalExit } from "../../../server/platform/run-main.ts";
import { STDIN_PIPED_ENV } from "../../../server/platform/util.ts";
import { asUserError, tryAsync, userError } from "./errors.ts";
import { REPO_ROOT } from "./repo.ts";

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

export interface ProcessOptions {
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly extendEnv?: boolean;
  readonly stdin?: string | Uint8Array;
  readonly inheritStderr?: boolean;
}

export interface ProcessResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export const collectText = (stream: Stream.Stream<Uint8Array, unknown>) =>
  stream.pipe(Stream.decodeText(), Stream.mkString);

const collectBytes = (stream: Stream.Stream<Uint8Array, unknown>) =>
  Stream.runCollect(stream).pipe(
    Effect.map((chunks) => new Uint8Array(Buffer.concat(Array.from(chunks)))),
  );

const stdinOption = (stdin: string | Uint8Array | undefined) => {
  if (stdin === undefined) return "ignore" as const;
  const bytes = typeof stdin === "string" ? utf8Encoder.encode(stdin) : stdin;
  return bytes.byteLength === 0 ? Stream.empty : Stream.make(bytes);
};

const childOptions = (options?: ProcessOptions) => ({
  cwd: options?.cwd ?? REPO_ROOT,
  env: options?.env ?? {},
  extendEnv: options?.extendEnv ?? options?.env === undefined,
});

const exitCodeOf = (status: ChildProcessSpawner.ExitStatus): number =>
  status._tag === "Exited" ? Number(status.code) : -1;

const runRawBytes = (
  command: string,
  args: ReadonlyArray<string>,
  options?: ProcessOptions,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const base = childOptions(options);
      const handle = yield* spawner.spawn(
        ChildProcess.make(command, args, {
          ...base,
          env: {
            ...base.env,
            [STDIN_PIPED_ENV]: options?.stdin !== undefined ? "1" : undefined,
          },
          stdin: stdinOption(options?.stdin),
          stdout: "pipe",
          stderr: options?.inheritStderr ? "inherit" : "pipe",
        }),
      );
      const [stdout, stderr, status] = yield* Effect.all(
        [
          collectBytes(handle.stdout),
          options?.inheritStderr ? Effect.succeed("") : collectText(handle.stderr),
          handle.exitStatus,
        ],
        { concurrency: "unbounded" },
      );
      return { stdout, stderr, exitCode: exitCodeOf(status) };
    }),
  ).pipe(Effect.mapError(asUserError));

/** Spawn a command and return decoded stdout, stderr, and exit code without failing on nonzero exit. */
export const runProcess = (
  command: string,
  args: ReadonlyArray<string>,
  options?: ProcessOptions,
): Effect.Effect<
  ProcessResult,
  CliError.UserError,
  ChildProcessSpawner.ChildProcessSpawner
> =>
  runRawBytes(command, args, options).pipe(
    Effect.map(({ stdout, stderr, exitCode }) => ({
      stdout: utf8Decoder.decode(stdout),
      stderr,
      exitCode,
    })),
  );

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
  Effect.gen(function* () {
    const { stdout, stderr, exitCode } = yield* runRawBytes(command, args, options);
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
  });

/** Spawn a command, require exit 0, and return stdout decoded as UTF-8. */
export const runChecked = (
  command: string,
  args: ReadonlyArray<string>,
  options?: ProcessOptions & { readonly label?: string },
): Effect.Effect<string, CliError.UserError, ChildProcessSpawner.ChildProcessSpawner> =>
  runCheckedBytes(command, args, options).pipe(
    Effect.map((bytes) => utf8Decoder.decode(bytes)),
  );

/** A local port nothing listens on, for a child that must be told its port. */
export const freePort: Effect.Effect<number, CliError.UserError> = tryAsync(
  () =>
    new Promise<number>((resolve, reject) => {
      const srv = net.createServer();
      srv.unref();
      srv.on("error", reject);
      srv.listen(0, "127.0.0.1", () => {
        const { port } = srv.address() as net.AddressInfo;
        srv.close((err) => (err ? reject(err) : resolve(port)));
      });
    }),
);

/** Isolated Bun CLI arguments (`--no-install --no-env-file --config=/dev/null`) followed by `args`. */
export const bunArgs = (
  args: ReadonlyArray<string>,
  options?: { readonly tsconfig?: string | undefined },
): Array<string> => [
  "--no-install",
  "--no-env-file",
  "--config=/dev/null",
  ...(options?.tsconfig !== undefined
    ? [`--tsconfig-override=${options.tsconfig}`]
    : []),
  ...args,
];

/** The merge base of `HEAD` and `origin/main`. */
export const mergeBase = (root: string = REPO_ROOT) =>
  runChecked("git", ["-C", root, "merge-base", "HEAD", "origin/main"], {
    cwd: root,
  }).pipe(Effect.map((out) => out.trim()));

/**
 * Spawn a command in this process group (`detached: false`), so Ctrl-C reaches the
 * child and lets its cleanup finish before exiting. Inherits stdio by default, or sends
 * stdout and stderr to `outputFd` when given.
 * Fails quietly with `ExitStatusError` when the child exits non-zero.
 */
export const runInherited = (
  command: string,
  args: ReadonlyArray<string>,
  options?: Omit<ProcessOptions, "stdin" | "inheritStderr"> & {
    readonly stdin?: "ignore" | "inherit";
    readonly outputFd?: number;
  },
): Effect.Effect<
  void,
  CliError.UserError | ExitStatusError,
  ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const out = options?.outputFd ?? "inherit";
      const handle = yield* spawner.spawn(
        ChildProcess.make(command, args, {
          ...childOptions(options),
          detached: false,
          stdin: options?.stdin ?? "inherit",
          stdout: out,
          stderr: out,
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
  ).pipe(
    Effect.mapError(asUserError),
    Effect.flatMap((code) =>
      code === 0 ? Effect.void : Effect.fail(new ExitStatusError({ exitCode: code })),
    ),
  );
