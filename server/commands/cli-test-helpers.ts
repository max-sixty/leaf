import { Effect, FileSystem, Path, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { leafServerSpawnSpec } from "../platform/detached";
import { STDIN_PIPED_ENV } from "../platform/util";
import { pluginRoot } from "../storage/files";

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

/** Write a map of relative paths under `root`, creating parent directories as needed. */
export const writeFiles = Effect.fnUntraced(function* (
  root: string,
  files: Readonly<Record<string, string | Uint8Array>>,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  for (const [rel, body] of Object.entries(files)) {
    const dest = pathService.join(root, rel);
    yield* fs.makeDirectory(pathService.dirname(dest), { recursive: true });
    if (typeof body === "string") yield* fs.writeFileString(dest, body);
    else yield* fs.writeFile(dest, body);
  }
});

/** Format `dir` as an explicit relative package path from `base` (default `process.cwd()`). */
export const relPkg = (
  pathService: Path.Path,
  dir: string,
  base: string = process.cwd(),
): string => {
  const r = pathService.relative(base, dir);
  return r.startsWith(".") ? r : `./${r}`;
};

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

const runMain = Effect.fnUntraced(function* (
  args: ReadonlyArray<string>,
  options?: Parameters<typeof runProcess>[2],
) {
  const leaf = leafServerSpawnSpec(yield* pluginRoot(), yield* Path.Path, args);
  return yield* runProcess(leaf.command, leaf.args, options);
});

export const runMainCli = (
  args: ReadonlyArray<string>,
  options?: {
    readonly cwd?: string | undefined;
    readonly env?: Record<string, string | undefined>;
  },
) => runMain(args, { cwd: options?.cwd, env: options?.env });

export const runMainCliWithStdin = (
  args: ReadonlyArray<string>,
  stdin: string | Uint8Array,
  options?: {
    readonly cwd?: string | undefined;
    readonly env?: Record<string, string | undefined>;
  },
) =>
  runMain(args, {
    cwd: options?.cwd,
    env: { [STDIN_PIPED_ENV]: "1", ...options?.env },
    stdin,
  });
