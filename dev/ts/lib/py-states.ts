/**
 * Typed bridge to `dev/leaf_dev/probe_runner.py` and `dev/leaf_dev/stills_worker.py`,
 * sharing `leaf_dev.visits` and `leaf_dev.states` until `states.py` itself moves to TS.
 */
import { Cause, Deferred, Effect, Exit, Option, Queue, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { type Arm, DevToolError, runProcess } from "./arms.ts";
import type { Engine, Scheme, Window } from "./browser.ts";
import { userError } from "./cli.ts";
import { REPO_ROOT } from "./repo.ts";

export interface StateInfo {
  readonly name: string;
  readonly source: string;
  readonly hasDrive: boolean;
  readonly window: Window;
  readonly region: string | null;
  readonly upgraded: boolean;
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

interface PythonStillsWorker {
  readonly visit: (req: {
    readonly state: string;
    readonly source: string;
    readonly folder: string;
    readonly scratch: string;
    readonly window: Window;
  }) => Effect.Effect<Record<string, StillsWorkerVisit>, DevToolError>;
  readonly declarations: (
    keys: ReadonlyArray<string>,
  ) => Effect.Effect<
    Record<string, Record<string, ReadonlyArray<string>>>,
    DevToolError
  >;
  readonly closeState: Effect.Effect<void, DevToolError>;
}

const enc = new TextEncoder();

export const listPythonStates = Effect.gen(function* () {
  const res = yield* runProcess(
    "uv",
    ["run", "--frozen", "python", "-m", "leaf_dev.stills_worker", "--list"],
    { cwd: REPO_ROOT },
  );
  if (res.exitCode !== 0)
    return yield* userError(
      res.stderr.trim() || "failed to list states from states.py",
    );
  return JSON.parse(res.stdout) as ReadonlyArray<StateInfo>;
});

export const runPythonProbe = (config: Record<string, unknown>) =>
  Effect.gen(function* () {
    const res = yield* runProcess(
      "uv",
      ["run", "--frozen", "python", "-m", "leaf_dev.probe_runner"],
      { cwd: REPO_ROOT, input: JSON.stringify(config) },
    );
    if (res.exitCode !== 0)
      return yield* userError(
        res.stderr.trim() || res.stdout.trim() || "probe runner failed",
      );
    if (res.stderr) yield* Effect.sync(() => process.stderr.write(res.stderr));
    return JSON.parse(res.stdout) as ReadonlyArray<PythonProbeResult>;
  });

export const scopedPythonStillsWorker = (init: {
  readonly engine: Engine;
  readonly scheme: Scheme;
  readonly scale: number;
  readonly authored: boolean;
  readonly styled: ReadonlyArray<string>;
  readonly stylesJs: string;
  readonly arms: Readonly<Record<string, Arm>>;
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
      Stream.mkString(Stream.decodeText(handle.stderr)).pipe(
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
    return {
      visit: (req) =>
        send({ cmd: "visit", ...req }).pipe(
          Effect.andThen(recv<Record<string, StillsWorkerVisit>>()),
        ),
      declarations: (keys) =>
        send({ cmd: "declarations", keys }).pipe(
          Effect.andThen(recv<Record<string, Record<string, ReadonlyArray<string>>>>()),
        ),
      closeState: send({ cmd: "close" }).pipe(Effect.andThen(recv()), Effect.asVoid),
    } satisfies PythonStillsWorker;
  });
