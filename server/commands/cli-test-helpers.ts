import { BunServices } from "@effect/platform-bun";
import { Cause, ConfigProvider, Effect, Layer, Path, References, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { runLeafCommand } from "../platform/cli-presenter";
import { leafServerSpawnSpec } from "../platform/detached";
import { STDERR_APART_ENV } from "../platform/refusals";
import { SignalExit } from "../platform/run-main";
import { STDIN_PIPED_ENV } from "../platform/util";
import { pluginRoot } from "../storage/files";
import { leafCli } from "./leaf";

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

/** The platform, with every child starting from `env`, as from a real process's own. */
export const servicesWithEnv = (env: Readonly<Record<string, string | undefined>>) =>
  Layer.effect(
    ChildProcessSpawner.ChildProcessSpawner,
    Effect.map(ChildProcessSpawner.ChildProcessSpawner, (real) =>
      ChildProcessSpawner.make((c) =>
        real.spawn(
          ChildProcess.isStandardCommand(c)
            ? ChildProcess.make(c.command, c.args, {
                ...c.options,
                env: { ...env, ...c.options.env },
                extendEnv: true,
              })
            : c,
        ),
      ),
    ),
  ).pipe(Layer.provideMerge(BunServices.layer));

/**
 * Run a `leaf` command as `server/main.ts` does, in this process, which saves starting
 * Bun and loading Leaf. A test whose subject is the process itself, such as its working
 * directory, its own stdin or a signal, uses `runMainProcess`, as does any command that
 * writes to its descriptors itself (`leaf hook`).
 */
export const runMainCli = (
  args: ReadonlyArray<string>,
  options?: { readonly env?: Readonly<Record<string, string | undefined>> },
) =>
  Effect.gen(function* () {
    const env = { [STDIN_PIPED_ENV]: "0", [STDERR_APART_ENV]: "0", ...options?.env };
    const out: Array<string> = [];
    const err: Array<string> = [];
    const leaf = yield* Effect.promise(() => leafCli(args[0]));
    const exitCode = yield* runLeafCommand(leaf.command, args, {
      stderrApart: options?.env?.[STDERR_APART_ENV] !== "0",
      onFinish: leaf.options.onFinish,
      writeStdout: (line) => Effect.sync(() => void out.push(`${line}\n`)),
      writeStderr: (line) => Effect.sync(() => void err.push(`${line}\n`)),
    }).pipe(
      Effect.map((result) => result.exitCode),
      Effect.catchCauseIf(
        (cause) => !Cause.hasInterruptsOnly(cause),
        (cause) =>
          Effect.sync(() => {
            err.push(Cause.pretty(cause));
            return 1;
          }),
      ),
      Effect.provideService(References.LogToStderr, true),
      // The command makes its own services, sharing none the test has made.
      Effect.provideService(Layer.CurrentMemoMap, yield* Layer.makeMemoMap),
      Effect.provide(
        Layer.mergeAll(
          servicesWithEnv(env),
          ConfigProvider.layer(
            ConfigProvider.fromEnvRecord({ ...process.env, ...env }),
          ),
          Layer.succeed(SignalExit, {
            setExitCode: () => Effect.void,
            receivedSignal: Effect.undefined,
          }),
        ),
      ),
    );
    return { exitCode, stdout: out.join(""), stderr: err.join("") };
  });

/** Run a `leaf` command in a process of its own. */
export const runMainProcess = Effect.fnUntraced(function* (
  args: ReadonlyArray<string>,
  options?: Parameters<typeof runProcess>[2],
) {
  const leaf = leafServerSpawnSpec(yield* pluginRoot(), yield* Path.Path, args);
  return yield* runProcess(leaf.command, leaf.args, options);
});

export const runMainCliWithStdin = (
  args: ReadonlyArray<string>,
  stdin: string | Uint8Array,
  options?: {
    readonly cwd?: string | undefined;
    readonly env?: Record<string, string | undefined>;
  },
) =>
  runMainProcess(args, {
    cwd: options?.cwd,
    env: { [STDIN_PIPED_ENV]: "1", ...options?.env },
    stdin,
  });

/**
 * Spawn `server/main.ts` directly, read stdout until `stop(text, byteCount)` holds,
 * then cancel the pipe reader to close the OS pipe and deliver kernel `EPIPE`.
 */
export const runMainTruncatedStdout = (
  args: ReadonlyArray<string>,
  stop: (text: string, byteCount: number) => boolean,
  options?: { readonly cwd?: string | undefined },
) =>
  Effect.gen(function* () {
    const mainTs = yield* getMainTs;
    return yield* Effect.promise(async () => {
      const proc = Bun.spawn([process.execPath, "--no-install", mainTs, ...args], {
        ...(options?.cwd !== undefined ? { cwd: options.cwd } : {}),
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });
      const stderrPromise = new Response(proc.stderr).text();
      const reader = proc.stdout.getReader();
      const decoder = new TextDecoder();
      let text = "";
      let byteCount = 0;
      try {
        while (!stop(text, byteCount)) {
          const { value, done } = await reader.read();
          if (done) break;
          byteCount += value.byteLength;
          text += decoder.decode(value, { stream: true });
        }
      } finally {
        await reader.cancel();
      }
      const exitCode = await proc.exited;
      const stderr = await stderrPromise;
      return { exitCode, stdout: text, stderr };
    });
  });
