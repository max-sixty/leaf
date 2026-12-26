/**
 * Shared CLI flags, error helpers, and typed bridges to Leaf's canonical Python
 * runners (`probe_runner.py`, `stills_worker.py`, `words_runner.py`).
 */
import { Cause, Data, Deferred, Effect, Exit, Option, Queue, Stream } from "effect";
import { CliError, Flag } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { userError } from "./cli.ts";
import { REPO_ROOT } from "./repo.ts";

export interface Window {
  readonly width: number;
  readonly height: number;
  readonly touch: boolean;
}

const ENGINES = ["chromium", "firefox", "webkit", "ios"] as const;
export type Engine = (typeof ENGINES)[number];
export type Scheme = "light" | "dark";

export class DevToolError extends Data.TaggedError("DevToolError")<{
  readonly message: string;
  readonly nameOverride?: string | undefined;
  readonly cause?: unknown;
}> {}

export const toDevToolError = (error: unknown): DevToolError =>
  error instanceof DevToolError
    ? error
    : new DevToolError({
        message: error instanceof Error ? error.message : String(error),
        nameOverride: error instanceof Error ? error.name : undefined,
        cause: error,
      });

export const said = (error: unknown): string => {
  if (error instanceof CliError.UserError)
    return (
      ((error.userMessage ?? "").trim().split("\n").at(-1) ?? "").split("; ")[0] ||
      "Error"
    );
  if (error instanceof DevToolError)
    return error.message.split("\n", 1)[0]?.trim() || error.nameOverride || "Error";
  if (error instanceof Error)
    return error.message.split("\n", 1)[0]?.trim() || error.name || "Error";
  return String(error).split("\n", 1)[0]?.trim() || "Error";
};

export const formatTraceback = (error: unknown): string => {
  if (error instanceof DevToolError) {
    if (error.cause instanceof Error)
      return `${error.cause.stack ?? `${error.cause.name}: ${error.cause.message}`}\n`;
    const head = `${error.nameOverride ?? "Error"}: ${error.message}`;
    const rest = error.stack?.split("\n").slice(1).join("\n") ?? "";
    return `${rest ? `${head}\n${rest}` : head}\n`;
  }
  return error instanceof Error
    ? `${error.stack ?? `${error.name}: ${error.message}`}\n`
    : `${String(error)}\n`;
};

export const chosenWindow = (
  own: Window,
  viewport: Window | undefined,
  touch: boolean | undefined,
): Window => {
  const base = viewport ?? own;
  return touch === undefined ? base : { ...base, touch };
};

export const pairedBaseFlag = Flag.String("base").pipe(
  Flag.withDefault(""),
  Flag.withMetavar("REF"),
  Flag.withDescription("Compare with REF instead of the merge base with origin/main."),
);
export const optionalBaseFlag = Flag.String("base").pipe(
  Flag.withOptionalValue(""),
  Flag.optional,
  Flag.withMetavar("REF"),
  Flag.withDescription(
    "Also run the merge base with origin/main, or REF (--base=REF).",
  ),
);
export const authoredFlag = Flag.Boolean("authored").pipe(
  Flag.withDefault(false),
  Flag.withDescription("Build the base's pages from its own authored sources."),
);
export const viewportFlag = Flag.String("viewport").pipe(
  Flag.optional,
  Flag.withMetavar("WIDTHxHEIGHT|NAME"),
  Flag.withDescription(
    "Window size (WIDTHxHEIGHT) or named viewport (macbook, desktop, large, short, middle, phone). WIDTHxHEIGHT uses a mouse.",
  ),
);
export const schemeFlag = Flag.Literals("scheme", ["light", "dark"]).pipe(
  Flag.withDefault("light" as Scheme),
  Flag.withDescription("The colour scheme the page is shown in."),
);
export const touchFlag = Flag.Boolean("touch").pipe(
  Flag.optional,
  Flag.withDescription("Show the page under a finger (--touch) or mouse (--no-touch)."),
);
export const engineFlag = Flag.Literals("browser", ENGINES).pipe(
  Flag.withDefault("chromium" as Engine),
  Flag.withDescription("Engine to run in: chromium, firefox, webkit, or ios."),
);

export const describeArms = (arms: Readonly<Record<string, string>>): string =>
  Object.entries(arms)
    .map(([name, commit]) => `${name} ${commit.slice(0, 10)}`)
    .join(" vs ");

const enc = new TextEncoder();

export const armCommit = (ref?: string | null) =>
  Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const handle = yield* spawner.spawn(
        ChildProcess.make(
          "git",
          ["-C", REPO_ROOT, "rev-parse", "--verify", "-q", `${ref || "HEAD"}^{commit}`],
          { stdin: "ignore", stdout: "pipe", stderr: "pipe" },
        ),
      );
      const [stdout, stderr, exitCode] = yield* Effect.all(
        [
          Stream.mkString(Stream.decodeText(handle.stdout)),
          Stream.mkString(Stream.decodeText(handle.stderr)),
          handle.exitCode,
        ],
        { concurrency: "unbounded" },
      );
      if (Number(exitCode) !== 0)
        return yield* userError(
          ref
            ? `no commit ${JSON.stringify(ref)}; omit --base to use the merge base`
            : stderr.trim() || "no commit HEAD",
        );
      return stdout.trim();
    }),
  );

export interface StateInfo {
  readonly name: string;
  readonly source: string;
  readonly window: Window;
}

export interface RegionRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly side?: string;
  readonly kind?: string;
}

export interface GeometryFinding {
  readonly kind: string;
  readonly side: string;
  readonly box: string;
  readonly frame: string;
  readonly gap?: number;
  readonly said?: string;
}

export interface StillsWorkerVisit {
  readonly region: RegionRect | null;
  readonly styles: Record<string, ReadonlyArray<string>> | null;
  readonly geometry: ReadonlyArray<GeometryFinding>;
  readonly error: string | null;
  readonly traceback: string | null;
}

interface PythonProbeResult {
  readonly arm: string;
  readonly commit: string;
  readonly reading: Record<string, unknown>;
  readonly traceback: string | null;
}

/** Run `leaf_dev.probe_runner`, streaming stderr live so journey output appears immediately. */
export const runPythonProbe = (config: Record<string, unknown>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const handle = yield* spawner.spawn(
        ChildProcess.make(
          "uv",
          ["run", "--frozen", "python", "-m", "leaf_dev.probe_runner"],
          {
            cwd: REPO_ROOT,
            stdin: Stream.make(enc.encode(JSON.stringify(config))),
            stdout: "pipe",
            stderr: "inherit",
          },
        ),
      );
      const [stdout, exitCode] = yield* Effect.all(
        [Stream.mkString(Stream.decodeText(handle.stdout)), handle.exitCode],
        { concurrency: "unbounded" },
      );
      if (Number(exitCode) !== 0)
        return yield* userError(stdout.trim() || "probe runner failed");
      return JSON.parse(stdout) as ReadonlyArray<PythonProbeResult>;
    }),
  );

/** Run `leaf_dev.words_runner`, streaming stderr live and yielding each completed page. */
export const runPythonWords = <A, R>(
  config: Record<string, unknown>,
  onPage: (entry: A) => Effect.Effect<void, never, R>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const handle = yield* spawner.spawn(
        ChildProcess.make(
          "uv",
          ["run", "--frozen", "python", "-m", "leaf_dev.words_runner"],
          {
            cwd: REPO_ROOT,
            stdin: Stream.make(enc.encode(JSON.stringify(config))),
            stdout: "pipe",
            stderr: "inherit",
          },
        ),
      );
      yield* Stream.runForEach(
        handle.stdout.pipe(Stream.decodeText(), Stream.splitLines),
        (line) => (line ? onPage(JSON.parse(line) as A) : Effect.void),
      );
      const exitCode = Number(yield* handle.exitCode);
      if (exitCode !== 0) return yield* userError("words runner failed");
    }),
  );

export const scopedPythonStillsWorker = (init: {
  readonly base: string;
  readonly names: ReadonlyArray<string>;
  readonly viewport: string | null;
  readonly touch: boolean | null;
  readonly engine: Engine;
  readonly scheme: Scheme;
  readonly scale: number;
  readonly authored: boolean;
  readonly styled: ReadonlyArray<string>;
  readonly stylesJs: string;
  readonly scratch: string;
}) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const inbox = yield* Queue.unbounded<Uint8Array, Cause.Done>();
    const outbox = yield* Queue.unbounded<string | null>();
    const handle = yield* spawner.spawn(
      ChildProcess.make(
        "uv",
        ["run", "--frozen", "python", "-m", "leaf_dev.stills_worker"],
        {
          cwd: REPO_ROOT,
          stdin: Stream.fromQueue(inbox),
          stdout: "pipe",
          stderr: "pipe",
        },
      ),
    );
    const stderrRef = yield* Deferred.make<string>();
    yield* Effect.forkScoped(
      handle.stderr.pipe(
        Stream.decodeText(),
        Stream.tap((chunk) =>
          Effect.sync(() => {
            process.stderr.write(chunk);
          }),
        ),
        Stream.mkString,
        Effect.flatMap((s) => Deferred.succeed(stderrRef, s)),
        Effect.ignore,
      ),
    );
    yield* Effect.forkScoped(
      Stream.runForEach(
        handle.stdout.pipe(Stream.decodeText(), Stream.splitLines),
        (line) => (line ? Queue.offer(outbox, line).pipe(Effect.asVoid) : Effect.void),
      ).pipe(Effect.andThen(Queue.offer(outbox, null)), Effect.ignore),
    );
    yield* Effect.addFinalizer((exit) =>
      Queue.end(inbox).pipe(
        Effect.andThen(
          Exit.isSuccess(exit)
            ? handle.exitCode.pipe(
                Effect.timeoutOption("5 seconds"),
                Effect.flatMap((done) =>
                  Option.isNone(done) ? handle.kill() : Effect.void,
                ),
              )
            : handle.kill(),
        ),
        Effect.ignore,
      ),
    );

    const send = (obj: unknown) =>
      Queue.offer(inbox, enc.encode(`${JSON.stringify(obj)}\n`));
    const exitFail = (code?: number) =>
      Effect.gen(function* () {
        const err = yield* Deferred.await(stderrRef).pipe(
          Effect.timeoutOption("500 millis"),
          Effect.map(Option.getOrElse(() => "")),
        );
        return yield* new DevToolError({
          message:
            err.trim() ||
            `python stills worker exited unexpectedly${code !== undefined ? ` (exit ${code})` : ""}`,
        });
      });
    const recv = <A>() =>
      Effect.gen(function* () {
        const res = yield* Effect.raceFirst(
          Queue.take(outbox).pipe(
            Effect.map((line) => ({ kind: "line" as const, line })),
          ),
          handle.exitCode.pipe(
            Effect.map((code) => ({ kind: "exit" as const, code: Number(code) })),
            Effect.orElseSucceed(() => ({ kind: "exit" as const, code: -1 })),
          ),
        );
        if (res.kind === "exit") return yield* exitFail(res.code);
        if (res.line === null) return yield* exitFail();
        return JSON.parse(res.line) as A;
      });

    yield* send(init);
    const startup = yield* recv<
      | { readonly error: string }
      | {
          readonly arms: Readonly<Record<string, string>>;
          readonly states: ReadonlyArray<StateInfo>;
        }
    >().pipe(Effect.mapError((err) => userError(err.message, err)));
    if ("error" in startup) return yield* userError(startup.error);

    return {
      arms: startup.arms,
      states: startup.states,
      visit: (req: {
        readonly state: string;
        readonly folder: string;
        readonly scratch: string;
        readonly window: Window;
      }) =>
        send({ cmd: "visit", ...req }).pipe(
          Effect.andThen(recv<Record<string, StillsWorkerVisit>>()),
        ),
      declarations: (keys: ReadonlyArray<string>) =>
        send({ cmd: "declarations", keys }).pipe(
          Effect.andThen(recv<Record<string, Record<string, ReadonlyArray<string>>>>()),
        ),
      closeState: send({ cmd: "close" }).pipe(Effect.andThen(recv()), Effect.asVoid),
    };
  });
