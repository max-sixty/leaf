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
import { Effect, Option } from "effect";
import type * as Playwright from "playwright";
import { runChecked } from "../../lib/process.ts";
import type { PhaseRecord } from "../../lib/reply-phases.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  type AnsweringTarget,
  asRecord,
  checkFlag,
  cleanEnv,
  type Isolation,
  type JsonRecord,
  makeCommands,
  makeTerminal,
  MODELS,
  SLEEP,
  spawnJsonLinesChild,
  STEP_LIMIT,
  hearWith,
  toolResult,
  toolUse,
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
  let outputTokens: number | undefined;
  const trace: Array<PhaseRecord> = [];
  const commands = makeCommands();

  const hear = (record: JsonRecord, received_at: string): void => {
    const callId = String(record["toolCallId"]);
    const message = asRecord(record["message"]);
    switch (record["type"]) {
      case "leaf_watch_closed":
        if (record["code"] === 0) closedWatches += 1;
        break;
      case "agent_start":
        running = true;
        trace.push({ type: "turn_start", received_at });
        break;
      case "agent_settled":
        running = false;
        trace.push({ type: "turn_end", received_at });
        break;
      case "tool_execution_start": {
        const name = String(record["toolName"]);
        const args = asRecord(record["args"]);
        if (name === "bash") commands.start(callId, args["command"]);
        trace.push(toolUse(callId, name, args, received_at));
        break;
      }
      case "tool_execution_end":
        commands.end(callId);
        trace.push(toolResult(callId, received_at));
        break;
      case "message_start":
        if (message["role"] === "assistant") {
          trace.push({ type: "first_output", received_at });
        }
        break;
      case "message_end":
        if (message["role"] === "assistant") {
          const output = asRecord(message["usage"])["output"];
          outputTokens = typeof output === "number" ? output : undefined;
        }
        break;
      case "turn_end":
        trace.push({
          type: "model_response",
          received_at,
          ...(outputTokens !== undefined ? { outputTokens } : {}),
        });
        outputTokens = undefined;
        break;
    }
  };

  return {
    running: () => running,
    closedWatches: () => closedWatches,
    trace,
    commands,
    hear,
  };
};

type Pi = Effect.Success<ReturnType<typeof spawnPi>>;

const spawnPi = Effect.fn("journey.spawnPi")(function* (place: Isolation) {
  const events = makePiEventFold();
  const child = yield* spawnJsonLinesChild(
    PI_BIN,
    ["--mode", "rpc", "--no-context-files", "--model", PI_MODEL],
    {
      cwd: place.work,
      env: {
        ...place.env,
        NODE_OPTIONS:
          `${place.env["NODE_OPTIONS"] ?? ""} --import ${JSON.stringify(PI_OBSERVER)}`.trim(),
      },
      stderrPath: path.join(place.evidence, "pi.log"),
      hear: events.hear,
    },
  );
  let nextId = 0;

  const request = Effect.fnUntraced(function* (type: string, fields: JsonRecord = {}) {
    const id = `journey-${nextId++}`;
    const answer = yield* child.request(
      { id, type, ...fields },
      (record) => record["type"] === "response" && record["id"] === id,
    );
    yield* checkFlag(
      Boolean(answer["success"]),
      `Pi refused \`${type}\`: ${JSON.stringify(answer)}`,
    );
    return asRecord(answer["data"]);
  });

  const terminal = makeTerminal({
    session: String((yield* request("get_state"))["sessionId"]),
    leaf: place.leaf,
    records: Effect.succeed(events.trace),
    running: events.commands.running,
    failure: events.commands.failure,
    hear: hearWith(child.receive),
    idle: Effect.sync(() => !events.running()),
    say: Effect.fnUntraced(function* (message: string) {
      const started = yield* request("prompt", { message });
      yield* checkFlag(
        started["disposition"] === "started",
        `Pi did not start a run: ${JSON.stringify(started)}`,
      );
    }),
    pressEscape: Effect.gen(function* () {
      yield* request("clear_queue");
      yield* request("abort");
      events.commands.clear();
    }),
    leave: Effect.gen(function* () {
      yield* child.closeStdin;
      const exited = yield* child.exited.pipe(
        Effect.timeoutOption(`${STEP_LIMIT} seconds`),
      );
      yield* checkFlag(Option.isSome(exited), "Pi did not exit when its stdin closed");
    }),
  });

  return { ...terminal, events };
});

const runSteps = Effect.fn("journey.pi.steps")(function* (pi: Pi, user: User) {
  const { leaf } = pi;

  yield* pi.release(user);
  yield* pi.passed(user, "release", ["release"]);

  yield* pi.midTurn(user);
  yield* pi.passed(user, "mid-turn", ["mid-turn"]);

  const stayed = yield* pi.escape(user);
  yield* checkFlag(!stayed, "escape: Pi's abort left the claim's turn open");
  yield* pi.passed(user, "escape", ["escape"]);

  const interruptedTurn = yield* pi.userTurn();
  const closedWatches = pi.events.closedWatches();
  const held = yield* user.comment("held-escape");
  yield* pi.until(
    pi.listening.pipe(Effect.map((listens) => !listens)),
    "the watch did not hear held input",
  );
  yield* pi.until(
    Effect.sync(() => pi.events.closedWatches() !== closedWatches),
    "Leaf did not complete the held-input watch notification",
  );
  yield* checkFlag(
    pi.events.running() && (yield* pi.running(SLEEP)),
    "the held-input tool ended before Escape",
  );
  yield* checkFlag(
    !(yield* pi.pickedUp(held)),
    "the held input already entered the run before Escape",
  );
  yield* pi.pressEscape!;
  yield* pi.settle(
    user.answered("held-escape"),
    "held input was stranded after Escape",
  );
  yield* checkFlag(
    (yield* leaf.pickedUpTurns(held)).some((turn) => turn !== interruptedTurn),
    "held input did not enter a fresh turn after Escape",
  );
  yield* pi.passed(user, "held-escape", ["held-escape"]);

  yield* pi.quit;
  yield* user.passed("quit");
});

export const answeringPi = Effect.fn("journey.pi.answering")(function* (
  browser: Playwright.Browser | null,
) {
  const place = yield* withIsolated("pi", (paths) =>
    piHome(path.join(paths.root, "pi-home")).pipe(
      Effect.map((home) =>
        cleanEnv({
          XDG_STATE_HOME: paths.state,
          PI_CODING_AGENT_DIR: home,
          PI_SKIP_VERSION_CHECK: "1",
          PI_TELEMETRY: "0",
        }),
      ),
    ),
  );
  yield* runChecked(PI_BIN, ["install", place.payload], { env: place.env });
  const pi = yield* spawnPi(place);
  const user = yield* withUserAt(browser, place, pi);
  return [user, runSteps(pi, user)] satisfies AnsweringTarget;
});
