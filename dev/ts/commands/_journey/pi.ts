/**
 * The `pi` journey: a real Pi session in RPC mode with Leaf's extension, and the
 * steps a user takes at its terminal (`dev/leaf-dev journey run pi`).
 *
 * Installs the working tree's payload as a Pi package into a throwaway Pi home
 * (`piHome`), drives Pi's stdin/stdout RPC stream, and presses Escape as Pi's
 * own terminal does (`clear_queue`, then `abort`).
 *
 * Steps and promises checked:
 * - `setup`: serves the page with the extension's watch listening;
 * - `release`: answers the release ask from idle (or while working with
 *   `--case working`), updates the page, and titles the thread;
 * - `mid-turn`: a comment sent during a running shell command enters that turn
 *   and is answered before it closes;
 * - `escape`: Escape aborts the turn and closes the claim's turn, leaving the
 *   session listened for, and a follow-up comment is answered;
 * - `held-escape`: a comment held during a shell command does not enter before
 *   Escape, then enters a fresh turn and is answered automatically;
 * - `quit`: closing Pi's stdin ends the session and releases the claim.
 */
import * as path from "node:path";
import { Duration, Effect, type Scope } from "effect";
import type { CliError } from "effect/cli";
import type * as Playwright from "playwright";
import { localNowIso } from "../../../../server/platform/refusals.ts";
import { userError } from "../../lib/cli.ts";
import type { PhaseRecord } from "../../lib/reply-phases.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  asRecord,
  checkFlag,
  cleanEnv,
  clockS,
  execCommand,
  type JourneyServices,
  type JsonLinesChild,
  type JsonRecord,
  type LeafState,
  MODELS,
  pickedUpTurns,
  prepareReviewPage,
  requireValue,
  SLEEP,
  spawnJsonLinesChild,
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

/** Fold one Pi RPC event into a reply-phase trace and command state. */
export class PiEventFold {
  running = false;
  closedWatches = 0;
  readonly trace: Array<PhaseRecord> = [];
  readonly runningCommands = new Map<string, string>();
  readonly commands: Array<string> = [];
  private outputTokens: number | null = null;

  hear(record: JsonRecord, atIso: string): void {
    const kind = record["type"];
    if (kind === "leaf_watch_closed" && record["code"] === 0) {
      this.closedWatches += 1;
    } else if (kind === "agent_start") {
      this.running = true;
      this.trace.push({ type: "turn_start", received_at: atIso });
    } else if (kind === "agent_settled") {
      this.running = false;
      this.trace.push({ type: "turn_end", received_at: atIso });
    } else if (kind === "tool_execution_start") {
      const callId = String(record["toolCallId"] ?? "");
      const toolName = String(record["toolName"] ?? "");
      const args = asRecord(record["args"]);
      if (toolName === "bash" && typeof args["command"] === "string") {
        this.runningCommands.set(callId, args["command"]);
      }
      this.trace.push({
        type: "assistant",
        message: {
          content: [{ type: "tool_use", id: callId, name: toolName, input: args }],
        },
        received_at: atIso,
      });
    } else if (kind === "message_start") {
      if (asRecord(record["message"])["role"] === "assistant") {
        this.trace.push({ type: "first_output", received_at: atIso });
      }
    } else if (kind === "message_end") {
      const msg = asRecord(record["message"]);
      if (msg["role"] === "assistant") {
        const output = asRecord(msg["usage"])["output"];
        this.outputTokens = typeof output === "number" ? output : null;
      }
    } else if (kind === "turn_end") {
      this.trace.push({
        type: "model_response",
        received_at: atIso,
        ...(this.outputTokens !== null ? { outputTokens: this.outputTokens } : {}),
      });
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
        received_at: atIso,
      });
    }
  }
}

class Pi extends Terminal {
  readonly events = new PiEventFold();
  private nextId = 0;
  private readonly child: JsonLinesChild;

  constructor(leaf: LeafState, child: JsonLinesChild) {
    super(leaf);
    this.child = child;
    this.runningCommands = this.events.runningCommands;
    this.commands = this.events.commands;
  }

  override get records(): Effect.Effect<
    ReadonlyArray<PhaseRecord>,
    CliError.UserError
  > {
    return Effect.succeed(this.events.trace);
  }

  receive(seconds: number): Effect.Effect<JsonRecord | null, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const record = yield* this.child.receive(seconds, () => userError("Pi exited"));
      if (record !== null) this.events.hear(record, yield* localNowIso);
      return record;
    });
  }

  override hear(seconds: number): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const deadline = (yield* clockS) + seconds;
      let left = deadline - (yield* clockS);
      while (left > 0) {
        yield* this.receive(left);
        left = deadline - (yield* clockS);
      }
    });
  }

  override idle(): Effect.Effect<boolean> {
    return Effect.succeed(!this.events.running);
  }

  request(
    command: string,
    fields: JsonRecord = {},
  ): Effect.Effect<JsonRecord | null, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const sent = `journey-${this.nextId++}`;
      yield* this.child.sendLine({ id: sent, type: command, ...fields });
      const deadline = (yield* clockS) + STEP_LIMIT;
      while ((yield* clockS) < deadline) {
        const record = yield* this.receive(0.5);
        if (record && record["type"] === "response" && record["id"] === sent) {
          yield* checkFlag(
            Boolean(record["success"]),
            `Pi refused \`${command}\`: ${JSON.stringify(record)}`,
          );
          return (record["data"] as JsonRecord | undefined) ?? null;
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

  override work(
    turn: string = USER_TURN,
  ): Effect.Effect<void, CliError.UserError, JourneyServices> {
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
      yield* this.child.closeStdin;
      const exited = yield* this.child.waitExit.pipe(
        Effect.timeoutOption(Duration.seconds(STEP_LIMIT)),
      );
      if (exited._tag === "None") {
        return yield* userError("Pi did not exit when its stdin closed");
      }
    });
  }
}

const spawnPi = Effect.fn("journey.spawnPi")(function* (
  cwd: string,
  stderrPath: string,
  env: Readonly<Record<string, string>>,
  leaf: LeafState,
): Effect.fn.Return<Pi, CliError.UserError, JourneyServices | Scope.Scope> {
  const nativeEnv: Record<string, string> = { ...env };
  nativeEnv["NODE_OPTIONS"] = [
    nativeEnv["NODE_OPTIONS"] ?? "",
    `--import ${JSON.stringify(PI_OBSERVER)}`,
  ]
    .join(" ")
    .trim();
  const child = yield* spawnJsonLinesChild(
    PI_BIN,
    ["--mode", "rpc", "--no-context-files", "--model", PI_MODEL],
    { cwd, env: nativeEnv, stderrPath },
  );
  const pi = new Pi(leaf, child);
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
  const step = (name: string, started: number) =>
    pi.passed(user, pageDir, name, started, [name]);

  let started = yield* clockS;
  yield* pi.release(user);
  yield* step("release", started);

  started = yield* clockS;
  yield* pi.midTurn(user, pageDir);
  yield* step("mid-turn", started);

  started = yield* clockS;
  const stayed = yield* pi.escape(user, pageDir);
  yield* checkFlag(!stayed, "escape: Pi's abort left the claim's turn open");
  yield* step("escape", started);

  started = yield* clockS;
  const interruptedTurn = yield* pi.userTurn(pageDir);
  const closedWatches = pi.events.closedWatches;
  const held = yield* user.comment("held-escape");
  yield* pi.until(
    () => pi.listening().pipe(Effect.map((l) => !l)),
    "the watch did not hear held input",
  );
  yield* pi.until(
    () => Effect.succeed(pi.events.closedWatches !== closedWatches),
    "Leaf did not complete the held-input watch notification",
  );
  yield* checkFlag(
    pi.events.running &&
      [...pi.runningCommands.values()].some((c) => c.includes(SLEEP)),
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
  const afterEscape = yield* pickedUpTurns(pageDir, held);
  yield* checkFlag(
    afterEscape.some((t) => t !== interruptedTurn),
    "held input did not enter a fresh turn after Escape",
  );
  yield* step("held-escape", started);

  started = yield* clockS;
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
  const started = yield* clockS;
  yield* pi.setup(place.page);
  const user = yield* withUserAt(browser, place, pi, started);
  return [user, () => runSteps(pi, user, place.page)] as const;
});
