/**
 * The `pi` journey: a real Pi session in RPC mode with Leaf's extension, and the
 * steps a user takes at its terminal (`dev/leaf-dev journey run pi`).
 */
import * as fsSync from "node:fs";
import * as path from "node:path";
import { Duration, Effect, FileSystem, Path, Queue, type Scope, Stream } from "effect";
import type { CliError } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type * as Playwright from "playwright";
import { errorMessage } from "../../../../server/platform/refusals.ts";
import { userError } from "../../lib/cli.ts";
import type { PhaseRecord } from "../../lib/reply-phases.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  checkFlag,
  cleanEnv,
  execCommand,
  type JourneyServices,
  type LeafState,
  MODELS,
  monotonicS,
  nowLocalIso,
  pickedUpTurns,
  prepareReviewPage,
  readJsonLines,
  requireValue,
  SLEEP,
  STEP_LIMIT,
  Terminal,
  type User,
  USER_TURN,
  withIsolated,
} from "./shared.ts";
import { piHome, withUserAt } from "./website.ts";

const PI_BIN = path.join(REPO_ROOT, "node_modules", ".bin", "pi");
const PI_MODEL = `openai-codex/${MODELS.codex}`;
const PI_OBSERVER = path.join(REPO_ROOT, "dev", "leaf_dev", "pi_watch_observer.mjs");

export class Pi extends Terminal {
  running = false;
  closedWatches = 0;
  outputTokens: number | null = null;
  private nextId = 0;
  private readonly nowFn: () => string;
  private readonly sendLine: (line: string) => Effect.Effect<void, CliError.UserError>;
  private readonly closeStdinFn: () => Effect.Effect<void>;
  private readonly waitExitFn: (
    timeoutS: number,
  ) => Effect.Effect<void, CliError.UserError>;
  private readonly isAliveFn: () => Effect.Effect<boolean>;
  private readonly queue: Queue.Queue<Record<string, unknown>> | null;

  constructor(options?: {
    readonly leaf?: LeafState | null;
    readonly now?: () => string;
    readonly sendLine?: (line: string) => Effect.Effect<void, CliError.UserError>;
    readonly closeStdin?: () => Effect.Effect<void>;
    readonly waitExit?: (timeoutS: number) => Effect.Effect<void, CliError.UserError>;
    readonly isAlive?: () => Effect.Effect<boolean>;
    readonly queue?: Queue.Queue<Record<string, unknown>> | null;
  }) {
    super(options?.leaf ?? null);
    this.nowFn = options?.now ?? nowLocalIso;
    this.sendLine =
      options?.sendLine ?? (() => Effect.fail(userError("Pi has no stdin")));
    this.closeStdinFn = options?.closeStdin ?? (() => Effect.void);
    this.waitExitFn = options?.waitExit ?? (() => Effect.void);
    this.isAliveFn = options?.isAlive ?? (() => Effect.succeed(true));
    this.queue = options?.queue ?? null;
  }

  /** Process one RPC event record from Pi into `trace` and command/run state. */
  hearEvent(record: Readonly<Record<string, unknown>>): void {
    const kind = record["type"];
    if (kind === "leaf_watch_closed" && record["code"] === 0) {
      this.closedWatches += 1;
    } else if (kind === "agent_start") {
      this.running = true;
      this.trace.push({ type: "turn_start", received_at: this.nowFn() });
    } else if (kind === "agent_settled") {
      this.running = false;
      this.trace.push({ type: "turn_end", received_at: this.nowFn() });
    } else if (kind === "tool_execution_start") {
      const callId = String(record["toolCallId"] ?? "");
      const toolName = String(record["toolName"] ?? "");
      const args = (record["args"] ?? {}) as Readonly<Record<string, unknown>>;
      if (toolName === "bash" && typeof args["command"] === "string") {
        this.runningCommands.set(callId, args["command"]);
      }
      this.trace.push({
        type: "assistant",
        message: {
          content: [{ type: "tool_use", id: callId, name: toolName, input: args }],
        },
        received_at: this.nowFn(),
      });
    } else if (kind === "message_start") {
      const msg = (record["message"] ?? {}) as Readonly<Record<string, unknown>>;
      if (msg["role"] === "assistant") {
        this.trace.push({ type: "first_output", received_at: this.nowFn() });
      }
    } else if (kind === "message_end") {
      const msg = (record["message"] ?? {}) as Readonly<Record<string, unknown>>;
      if (msg["role"] === "assistant") {
        const usage = (msg["usage"] ?? {}) as Readonly<Record<string, unknown>>;
        this.outputTokens =
          typeof usage["output"] === "number" ? usage["output"] : null;
      }
    } else if (kind === "turn_end") {
      const entry: PhaseRecord = {
        type: "model_response",
        received_at: this.nowFn(),
        ...(this.outputTokens !== null ? { outputTokens: this.outputTokens } : {}),
      };
      this.trace.push(entry);
      this.outputTokens = null;
    } else if (kind === "tool_execution_end") {
      const callId = String(record["toolCallId"] ?? "");
      const cmd = this.runningCommands.get(callId);
      if (cmd !== undefined) {
        this.runningCommands.delete(callId);
        this.commands.push(cmd);
      }
      this.trace.push({
        type: "user",
        message: { content: [{ type: "tool_result", tool_use_id: callId }] },
        received_at: this.nowFn(),
      });
    }
  }

  receive(
    seconds: number,
  ): Effect.Effect<Record<string, unknown> | null, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      if (this.queue === null) return null;
      const got = yield* Queue.take(this.queue).pipe(
        Effect.timeoutOption(Duration.millis(Math.max(1, Math.round(seconds * 1000)))),
      );
      if (got._tag === "None") {
        yield* checkFlag(yield* this.isAliveFn(), "Pi exited");
        return null;
      }
      this.hearEvent(got.value);
      return got.value;
    });
  }

  override hear(seconds: number): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const deadline = monotonicS() + seconds;
      let left = deadline - monotonicS();
      while (left > 0) {
        yield* this.receive(left);
        left = deadline - monotonicS();
      }
    });
  }

  override idle(): Effect.Effect<boolean> {
    return Effect.succeed(!this.running);
  }

  request(
    command: string,
    fields: Readonly<Record<string, unknown>> = {},
  ): Effect.Effect<Record<string, unknown> | null, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const sent = `journey-${this.nextId++}`;
      yield* this.sendLine(JSON.stringify({ id: sent, type: command, ...fields }));
      const deadline = monotonicS() + STEP_LIMIT;
      while (monotonicS() < deadline) {
        const record = yield* this.receive(0.5);
        if (record && record["type"] === "response" && record["id"] === sent) {
          yield* checkFlag(
            Boolean(record["success"]),
            `Pi refused \`${command}\`: ${JSON.stringify(record)}`,
          );
          return (record["data"] as Record<string, unknown> | undefined) ?? null;
        }
      }
      return yield* userError(`Pi did not answer \`${command}\``);
    });
  }

  override say(text: string): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const started = yield* requireValue(
        yield* this.request("prompt", { message: text }),
        "Pi prompt returned no data",
      );
      yield* checkFlag(
        started["disposition"] === "started",
        `Pi did not start a run: ${JSON.stringify(started)}`,
      );
    });
  }

  override work(turn: string = USER_TURN): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      yield* this.say(turn);
      yield* this.awaitCommand(SLEEP, "the user's run did not start its command");
    });
  }

  override pressEscape(): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      yield* this.request("clear_queue");
      yield* this.request("abort");
    });
  }

  override leave(): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      yield* this.closeStdinFn();
      yield* this.waitExitFn(STEP_LIMIT);
    });
  }
}

const spawnPi = Effect.fn("journey.spawnPi")(function* (
  cwd: string,
  logPath: string,
  env: Readonly<Record<string, string>>,
  leaf: LeafState,
): Effect.fn.Return<
  Pi,
  CliError.UserError,
  ChildProcessSpawner.ChildProcessSpawner | Scope.Scope
> {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const nativeEnv: Record<string, string> = { ...env };
  nativeEnv["NODE_OPTIONS"] = [
    nativeEnv["NODE_OPTIONS"] ?? "",
    `--import ${JSON.stringify(PI_OBSERVER)}`,
  ]
    .join(" ")
    .trim();

  const stderrFd = yield* Effect.acquireRelease(
    Effect.sync(() => fsSync.openSync(logPath, "w")),
    (fd) => Effect.sync(() => fsSync.closeSync(fd)),
  );
  const stdinQueue = yield* Queue.unbounded<Uint8Array | null>();
  const stdinStream = Stream.fromQueue(stdinQueue).pipe(
    Stream.takeWhile((chunk): chunk is Uint8Array => chunk !== null),
  );
  const handle = yield* spawner
    .spawn(
      ChildProcess.make(
        PI_BIN,
        ["--mode", "rpc", "--no-context-files", "--model", PI_MODEL],
        {
          cwd,
          env: nativeEnv,
          extendEnv: false,
          stdin: stdinStream,
          stdout: "pipe",
          stderr: stderrFd,
        },
      ),
    )
    .pipe(Effect.mapError((e) => userError(errorMessage(e), e)));

  const heard = yield* Queue.unbounded<Record<string, unknown>>();
  yield* readJsonLines(handle.stdout, heard).pipe(Effect.forkScoped);

  let closed = false;
  const closeStdin = () =>
    Effect.gen(function* () {
      if (closed) return;
      closed = true;
      yield* Queue.offer(stdinQueue, null);
    });

  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      yield* closeStdin();
      const exited = yield* handle.exitStatus.pipe(
        Effect.timeoutOption(Duration.seconds(30)),
        Effect.orElseSucceed(() => ({ _tag: "None" as const })),
      );
      if (exited._tag === "None") {
        yield* handle.kill({ killSignal: "SIGKILL" }).pipe(Effect.ignore);
      }
    }),
  );

  const encoder = new TextEncoder();
  const pi = new Pi({
    leaf,
    queue: heard,
    sendLine: (line) =>
      Queue.offer(stdinQueue, encoder.encode(`${line}\n`)).pipe(Effect.asVoid),
    closeStdin,
    waitExit: (timeoutS) =>
      handle.exitStatus.pipe(
        Effect.mapError((e) => userError(errorMessage(e), e)),
        Effect.timeoutOption(Duration.seconds(timeoutS)),
        Effect.flatMap((res) =>
          res._tag === "None"
            ? Effect.fail(userError("Pi did not exit when its stdin closed"))
            : Effect.void,
        ),
      ),
    isAlive: () => handle.isRunning.pipe(Effect.orElseSucceed(() => false)),
  });

  const state = yield* requireValue(
    yield* pi.request("get_state"),
    "Pi returned no state",
  );
  pi.session = String(state["sessionId"]);
  return pi;
});

const runSteps = Effect.fn("journey.pi.steps")(function* (
  pi: Pi,
  user: User,
  pageDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const step = (name: string, started: number) =>
    pi.passed(user, pageDir, name, started, [name]);

  let started = monotonicS();
  yield* pi.release(user);
  yield* step("release", started);

  started = monotonicS();
  yield* pi.midTurn(user, pageDir);
  yield* step("mid-turn", started);

  started = monotonicS();
  const stayed = yield* pi.escape(user, pageDir);
  yield* checkFlag(!stayed, "escape: Pi's abort left the claim's turn open");
  yield* step("escape", started);

  started = monotonicS();
  const interruptedTurn = yield* pi.userTurn(pageDir);
  const closedWatches = pi.closedWatches;
  const held = yield* user.comment("held-escape");
  yield* pi.until(
    () => pi.listening().pipe(Effect.map((l) => !l)),
    "the watch did not hear held input",
  );
  yield* pi.until(
    () => Effect.succeed(pi.closedWatches !== closedWatches),
    "Leaf did not complete the held-input watch notification",
  );
  yield* checkFlag(
    pi.running && [...pi.runningCommands.values()].some((c) => c.includes(SLEEP)),
    "the held-input tool ended before Escape",
  );
  const beforeEscape = yield* pickedUpTurns(pageDir, held);
  yield* checkFlag(
    beforeEscape.length === 0,
    "the held input already entered the run before Escape",
  );
  yield* pi.pressEscape();
  yield* pi.settle(
    () => user.answered("held-escape"),
    "held input was stranded after Escape",
  );
  const afterEscape = yield* pickedUpTurns(pageDir, held).pipe(
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, pathService),
  );
  yield* checkFlag(
    afterEscape.some((t) => t !== interruptedTurn),
    "held input did not enter a fresh turn after Escape",
  );
  yield* step("held-escape", started);

  started = monotonicS();
  yield* pi.quit(pageDir);
  yield* user.passed("quit", started);
});

export const answeringPi = Effect.fn("journey.pi.answering")(function* (
  browser: Playwright.Browser | null,
): Effect.fn.Return<
  readonly [User, () => Effect.Effect<void, CliError.UserError, JourneyServices>],
  CliError.UserError,
  JourneyServices | Scope.Scope
> {
  const place = yield* withIsolated("pi", (paths) =>
    Effect.gen(function* () {
      const home = yield* piHome(path.join(paths.root, "pi-home"));
      return cleanEnv({
        XDG_STATE_HOME: paths.state,
        PI_CODING_AGENT_DIR: home,
        PI_SKIP_VERSION_CHECK: "1",
        PI_TELEMETRY: "0",
      });
    }),
  );
  yield* prepareReviewPage(REPO_ROOT, place.state, place.page);
  yield* execCommand(PI_BIN, ["install", place.payload], {
    env: place.env,
    extendEnv: false,
    check: true,
  });
  const pi = yield* spawnPi(
    place.work,
    path.join(place.evidence, "pi.log"),
    place.env,
    place.leaf,
  );
  const started = monotonicS();
  yield* pi.setup(place.page);
  const user = yield* withUserAt(browser, place, pi, started);
  return [user, () => runSteps(pi, user, place.page)] as const;
});
