import { Effect, Path, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { STDIN_PIPED_ENV } from "../platform/util";

const utf8Encoder = new TextEncoder();

export const getMainTs = Path.Path.useSync((pathService) =>
  pathService.resolve(import.meta.dirname, "../main.ts"),
);

export const collectStreamText = (stream: Stream.Stream<Uint8Array, unknown>) =>
  stream.pipe(Stream.decodeText(), Stream.mkString);

export interface RunProcessOptions {
  readonly cwd?: string | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly extendEnv?: boolean | undefined;
  readonly stdin?: string | Uint8Array | undefined;
}

/** Run a program to its end; given `env`, over this process's own environment unless `extendEnv` is `false`. */
export const runProcess = (
  command: string,
  args: ReadonlyArray<string>,
  options?: RunProcessOptions,
) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const stdin = options?.stdin;
    const handle = yield* spawner.spawn(
      ChildProcess.make(command, args, {
        ...(options?.cwd !== undefined ? { cwd: options.cwd } : {}),
        ...(options?.env !== undefined
          ? { env: options.env, extendEnv: options.extendEnv ?? true }
          : {}),
        stdin:
          stdin === undefined
            ? "ignore"
            : Stream.make(
                typeof stdin === "string" ? utf8Encoder.encode(stdin) : stdin,
              ),
        stdout: "pipe",
        stderr: "pipe",
      }),
    );
    const [stdout, stderr, status] = yield* Effect.all(
      [
        collectStreamText(handle.stdout),
        collectStreamText(handle.stderr),
        handle.exitStatus,
      ],
      { concurrency: "unbounded" },
    );
    const exitCode = status._tag === "Exited" ? Number(status.code) : -1;
    return { exitCode, stdout, stderr };
  });

const runMain = (
  args: ReadonlyArray<string>,
  options?: Parameters<typeof runProcess>[2],
) =>
  getMainTs.pipe(
    Effect.flatMap((mainTs) =>
      runProcess(process.execPath, ["--no-install", mainTs, ...args], options),
    ),
  );

export const runMainCli = (
  args: ReadonlyArray<string>,
  options?: { readonly env?: Record<string, string | undefined> },
) => runMain(args, { env: options?.env });

export const runMainCliWithStdin = (
  args: ReadonlyArray<string>,
  stdin: string | Uint8Array,
  options?: { readonly env?: Record<string, string | undefined> },
) => runMain(args, { env: { [STDIN_PIPED_ENV]: "1", ...options?.env }, stdin });
