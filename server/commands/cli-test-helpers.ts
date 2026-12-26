import { Effect, Path, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { STDIN_PIPED_ENV } from "../platform/util";

const utf8Encoder = new TextEncoder();

export const getMainTs = Path.Path.useSync((pathService) =>
  pathService.resolve(import.meta.dirname, "../main.ts"),
);

export const collectStreamText = (stream: Stream.Stream<Uint8Array, unknown>) =>
  stream.pipe(Stream.decodeText(), Stream.mkString);

const spawnMainCli = (
  args: ReadonlyArray<string>,
  options: {
    readonly cwd?: string | undefined;
    readonly env?: Record<string, string | undefined> | undefined;
    readonly stdin: "ignore" | { readonly stream: Stream.Stream<Uint8Array, never> };
  },
) =>
  Effect.gen(function* () {
    const mainTs = yield* getMainTs;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(process.execPath, ["--no-install", mainTs, ...args], {
        ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
        ...(options.env !== undefined ? { env: options.env, extendEnv: true } : {}),
        stdin: options.stdin,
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

export const runMainCli = (
  args: ReadonlyArray<string>,
  options?: {
    readonly cwd?: string | undefined;
    readonly env?: Record<string, string | undefined>;
  },
) => spawnMainCli(args, { cwd: options?.cwd, env: options?.env, stdin: "ignore" });

export const runMainCliWithStdin = (
  args: ReadonlyArray<string>,
  stdin: string | Uint8Array,
  options?: {
    readonly cwd?: string | undefined;
    readonly env?: Record<string, string | undefined>;
  },
) =>
  spawnMainCli(args, {
    cwd: options?.cwd,
    env: { [STDIN_PIPED_ENV]: "1", ...options?.env },
    stdin: {
      stream: Stream.make(
        typeof stdin === "string" ? utf8Encoder.encode(stdin) : stdin,
      ),
    },
  });
