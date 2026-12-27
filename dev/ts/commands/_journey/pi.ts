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
import { runChecked } from "../../lib/process.ts";
import type { PhaseRecord } from "../../lib/reply-phases.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  asRecord,
  checkFlag,
  cleanEnv,
  clockS,
  type JourneyServices,
  type JsonRecord,
  type LeafState,
  makeTerminal,
  MODELS,
  pickedUpTurns,
  prepareReviewPage,
  requireValue,
  SLEEP,
  spawnJsonLinesChild,
  STEP_LIMIT,
  type Terminal,
  type User,
  withIsolated,
} from "./shared.ts";
import { piHome, withUserAt } from "./website.ts";

const PI_BIN = path.join(REPO_ROOT, "node_modules", ".bin", "pi");
const PI_MODEL = `openai-codex/${MODELS.codex}`;
const PI_OBSERVER = path.join(REPO_ROOT, "dev", "leaf_dev", "pi_watch_observer.mjs");

/** Fold one Pi RPC event into a reply-phase trace and command state. */
export const makePiEventFold = () => {
  let running = false;
  let closedWatches = 0;
  let outputTokens: number | null = null;
  const trace: Array<PhaseRecord> = [];
  const runningCommands = new Map<string, string>();
  const commands: Array<string> = [];

  const hear = (record: JsonRecord, atIso: string): void => {
    const kind = record["type"];
    if (kind === "leaf_watch_closed" && record["code"] === 0) {
      closedWatches += 1;
    } else if (kind === "agent_start") {
      running = true;
      trace.push({ type: "turn_start", received_at: atIso });
    } else if (kind === "agent_settled") {
      running = false;
      trace.push({ type: "turn_end", received_at: atIso });
    } else if (kind === "tool_execution_start") {
      const callId = String(record["toolCallId"] ?? "");
      const toolName = String(record["toolName"] ?? "");
      const args = asRecord(record["args"]);
      if (toolName === "bash" && typeof args["command"] === "string") {
        runningCommands.set(callId, args["command"]);
      }
      trace.push({
        type: "assistant",
        message: {
          content: [{ type: "tool_use", id: callId, name: toolName, input: args }],
        },
        received_at: atIso,
      });
    } else if (kind === "message_start") {
      if (asRecord(record["message"])["role"] === "assistant") {
        trace.push({ type: "first_output", received_at: atIso });
      }
    } else if (kind === "message_end") {
      const msg = asRecord(record["message"]);
      if (msg["role"] === "assistant") {
        const output = asRecord(msg["usage"])["output"];
        outputTokens = typeof output === "number" ? output : null;
      }
    } else if (kind === "turn_end") {
      trace.push({
        type: "model_response",
        received_at: atIso,
        ...(outputTokens !== null ? { outputTokens } : {}),
      });
      outputTokens = null;
    } else if (kind === "tool_execution_end") {
      const callId = String(record["toolCallId"] ?? "");
      const cmd = runningCommands.get(callId);
      if (cmd !== undefined) {
        runningCommands.delete(callId);
        commands.push(cmd);
      }
      trace.push({
        type: "user",
        message: { content: [{ type: "tool_result", tool_use_id: callId }] },
        received_at: atIso,
      });
    }
  };

  return {
    running: () => running,
    closedWatches: () => closedWatches,
    trace,
    runningCommands,
    commands,
    hear,
  };
};

interface Pi extends Terminal {
  readonly events: ReturnType<typeof makePiEventFold>;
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
  const events = makePiEventFold();
  let nextId = 0;

  const receive = Effect.fnUntraced(function* (
    seconds: number,
  ): Effect.fn.Return<JsonRecord | null, CliError.UserError> {
    const record = yield* child.receive(seconds, () => userError("Pi exited"));
    if (record !== null) events.hear(record, yield* localNowIso);
    return record;
  });

  const request = Effect.fnUntraced(function* (
    command: string,
    fields: JsonRecord = {},
  ): Effect.fn.Return<JsonRecord | null, CliError.UserError> {
    const sent = `journey-${nextId++}`;
    yield* child.sendLine({ id: sent, type: command, ...fields });
    const deadline = (yield* clockS) + STEP_LIMIT;
    while ((yield* clockS) < deadline) {
      const record = yield* receive(0.5);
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

  const state = yield* requireValue(
    yield* request("get_state"),
    "Pi returned no state",
  );
  const session = String(state["sessionId"]);

  const terminal = makeTerminal({
    session,
    leaf,
    trace: events.trace,
    runningCommands: events.runningCommands,
    commands: events.commands,
    workStartMessage: "the user's run did not start its command",
    hear: Effect.fnUntraced(function* (seconds: number) {
      const deadline = (yield* clockS) + seconds;
      let left = deadline - (yield* clockS);
      while (left > 0) {
        yield* receive(left);
        left = deadline - (yield* clockS);
      }
    }),
    idle: Effect.sync(() => !events.running()),
    say: Effect.fnUntraced(function* (text: string) {
      const started = yield* requireValue(
        yield* request("prompt", { message: text }),
        "Pi prompt returned no data",
      );
      yield* checkFlag(
        started["disposition"] === "started",
        `Pi did not start a run: ${JSON.stringify(started)}`,
      );
    }),
    pressEscape: Effect.fnUntraced(function* () {
      yield* request("clear_queue");
      yield* request("abort");
    }),
    leave: Effect.fnUntraced(function* () {
      yield* child.closeStdin;
      const exited = yield* child.waitExit.pipe(
        Effect.timeoutOption(Duration.seconds(STEP_LIMIT)),
      );
      if (exited._tag === "None") {
        return yield* userError("Pi did not exit when its stdin closed");
      }
    }),
  });

  return { ...terminal, events };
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
  const closedWatches = pi.events.closedWatches();
  const held = yield* user.comment("held-escape");
  yield* pi.until(
    () => pi.listening.pipe(Effect.map((l) => !l)),
    "the watch did not hear held input",
  );
  yield* pi.until(
    () => Effect.succeed(pi.events.closedWatches() !== closedWatches),
    "Leaf did not complete the held-input watch notification",
  );
  yield* checkFlag(
    pi.events.running() &&
      [...pi.runningCommands.values()].some((c) => c.includes(SLEEP)),
    "the held-input tool ended before Escape",
  );
  const beforeEscape = yield* pickedUpTurns(pageDir, held);
  yield* checkFlag(
    beforeEscape.length === 0,
    "the held input already entered the run before Escape",
  );
  yield* pi.pressEscape!();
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
  yield* runChecked(PI_BIN, ["install", place.payload], {
    env: place.env,
    extendEnv: false,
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
