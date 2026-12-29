/**
 * The `antigravity` journey: a real Antigravity CLI (`agy acp`) session with
 * Leaf's plugin loaded from this checkout (`dev/leaf-dev journey run antigravity [--sandbox]`).
 *
 * Installs the working tree's payload into the isolated workspace's
 * `.agents/plugins/leaf/`, starts `agy acp` with `--dangerously-skip-permissions`
 * (and `--sandbox` when requested), and drives turns over ACP JSON-RPC while
 * posting comments at the journey's user end.
 *
 * Steps and promises checked:
 * - `setup`: serves the page and records the session's Language Server endpoint
 *   so Leaf can wake it;
 * - `release`: answers the release ask from idle (or while working with
 *   `--case working`) via `agentapi send-message` + `PreInvocation`, updates the
 *   page, and titles the thread;
 * - `mid-turn`: a comment sent during a running shell command enters the same
 *   turn via `PreInvocation` and is answered before the turn closes;
 * - `in-place-update`: replacing `.agents/plugins/leaf` in place leaves the page
 *   server running, and a follow-up comment restarts it at the same keyed URL
 *   while a tab holds an open HTTP/1.1 keep-alive connection and gets answered;
 * - `quit`: terminating `agy acp` ends the session's ancestor process so the
 *   page's claim is no longer alive.
 */
import * as fsSync from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { Effect } from "effect";
import type { CliError } from "effect/cli";
import type * as Playwright from "playwright";
import { errorMessage } from "../../../../server/platform/refusals.ts";
import { runArmLeaf } from "../../lib/arms.ts";
import { checkFlag, requireValue, userError } from "../../lib/errors.ts";
import {
  type AcpSession,
  acpUpdate,
  openAcp,
} from "../../lib/harnesses/antigravity.ts";
import {
  hearWith,
  type JsonRecord,
  makeCommands,
  toolResult,
  toolUse,
} from "../../lib/harnesses/child.ts";
import { runChecked } from "../../lib/process.ts";
import type { PhaseRecord } from "../../lib/reply-phases.ts";
import {
  type AnsweringTarget,
  cleanEnv,
  type Isolation,
  type LeafState,
  makeTerminal,
  SLEEP,
  type Terminal,
  type User,
  withIsolated,
} from "./shared.ts";
import { withUserAt } from "./website.ts";

/** Fold one ACP message into a reply-phase trace and command state. */
export const makeAntigravityFold = () => {
  const trace: Array<PhaseRecord> = [];
  const commands = makeCommands();
  let pendingPrompt: number | null = null;
  let sawFirstOutput = false;

  const hear = (message: JsonRecord, received_at: string): void => {
    if (pendingPrompt !== null && message["id"] === pendingPrompt) {
      pendingPrompt = null;
      trace.push({ type: "turn_end", received_at });
      return;
    }
    const update = acpUpdate(message);
    if (update === null) return;
    const { kind, callId, name, input, command, ended } = update;
    switch (kind) {
      case "tool_call":
        commands.start(callId, command ?? (name.includes(SLEEP) ? name : undefined));
        trace.push(toolUse(callId, name, input, received_at));
        break;
      case "tool_call_update":
        commands.start(callId, command);
        if (ended) {
          commands.end(callId);
          trace.push(toolResult(callId, received_at));
        }
        break;
      case "agent_message_chunk":
        if (!sawFirstOutput) trace.push({ type: "first_output", received_at });
        sawFirstOutput = true;
        break;
    }
  };

  return {
    trace,
    commands,
    hear,
    prompting: () => pendingPrompt !== null,
    prompt: (id: number, received_at: string): void => {
      pendingPrompt = id;
      sawFirstOutput = false;
      trace.push({ type: "turn_start", received_at });
    },
  };
};

export const makeAntigravity = (
  leaf: LeafState,
  session: string,
  acp: Pick<AcpSession, "receive" | "prompt" | "terminate">,
  fold: ReturnType<typeof makeAntigravityFold>,
): Terminal =>
  makeTerminal({
    session,
    leaf,
    records: Effect.succeed(fold.trace),
    running: fold.commands.running,
    failure: fold.commands.failure,
    hear: hearWith(acp.receive),
    idle: Effect.gen(function* () {
      if (fold.prompting()) return false;
      const state = yield* leaf.pageState;
      return !(
        state.claim_session === session &&
        state.session_alive === true &&
        state.turn !== null &&
        state.turn_closed === null
      );
    }),
    listening: leaf.pageState.pipe(
      Effect.map(
        (state) =>
          state.claim_session === session &&
          state.session_alive === true &&
          state.turn_closed !== null &&
          state.activity.presence === "here",
      ),
    ),
    say: (text) => acp.prompt(text, fold.prompt),
    leave: acp.terminate,
  });

const spawnAntigravity = Effect.fn("journey.spawnAntigravity")(function* (
  executable: string,
  { work, evidence, env, leaf }: Isolation,
  sandbox: boolean,
) {
  const fold = makeAntigravityFold();
  const acp = yield* openAcp(executable, {
    args: [
      "--log-file",
      path.join(evidence, "agy-acp.log"),
      ...(sandbox ? ["--sandbox"] : []),
    ],
    cwd: work,
    env,
    stderrPath: path.join(evidence, "agy-stderr.log"),
    hear: fold.hear,
  });
  return makeAntigravity(leaf, acp.session, acp, fold);
});

const swapPluginInPlace = (place: Isolation): void => {
  const pluginDir = path.join(place.work, ".agents", "plugins", "leaf");
  const replacement = path.join(place.root, "plugin-next");
  const previous = path.join(place.root, "plugin-previous");
  fsSync.cpSync(place.payload, replacement, { recursive: true });
  fsSync.renameSync(pluginDir, previous);
  fsSync.renameSync(replacement, pluginDir);
  fsSync.rmSync(previous, { recursive: true, force: true });
};

const keepAliveGet = (
  agent: http.Agent,
  url: string,
): Effect.Effect<readonly [number, string], CliError.UserError> =>
  Effect.tryPromise({
    try: () =>
      new Promise<readonly [number, string]>((resolve, reject) => {
        const parsed = new URL(url);
        const req = http.request(
          {
            hostname: parsed.hostname,
            port: Number(parsed.port),
            path: `/api/state${parsed.search}`,
            method: "GET",
            agent,
            timeout: 30_000,
          },
          (res) => {
            const chunks: Array<Buffer> = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () =>
              resolve([res.statusCode ?? 0, Buffer.concat(chunks).toString("utf8")]),
            );
          },
        );
        req.on("error", reject);
        req.on("timeout", () => req.destroy(new Error("keep-alive GET timed out")));
        req.end();
      }),
    catch: (e) => userError(`keep-alive GET failed: ${errorMessage(e)}`, e),
  });

const runSteps = Effect.fn("journey.antigravity.steps")(function* (
  agy: Terminal,
  user: User,
  place: Isolation,
) {
  const { leaf } = place;

  yield* agy.release(user);
  yield* agy.passed(user, "release", ["release"]);

  yield* agy.midTurn(user);
  yield* agy.passed(user, "mid-turn", ["mid-turn"]);

  const before = yield* requireValue(
    yield* leaf.server,
    "in-place-update: no running server before swap",
  );
  yield* checkFlag(
    before.bind === "::" || before.bind === "0.0.0.0",
    `in-place-update: expected wildcard bind, got ${JSON.stringify(before.bind)}`,
  );
  yield* Effect.scoped(
    Effect.gen(function* () {
      const keepAlive = yield* Effect.acquireRelease(
        Effect.sync(() => new http.Agent({ keepAlive: true })),
        (agent) => Effect.sync(() => agent.destroy()),
      );
      const [status, body] = yield* keepAliveGet(keepAlive, before.url);
      yield* checkFlag(
        status === 200 && body.length > 0,
        "in-place-update: keep-alive state check failed before swap",
      );
      swapPluginInPlace(place);
      yield* user.comment("reconnect");
      yield* agy.until(
        leaf.server.pipe(
          Effect.map((now) => now !== null && now.serverId !== before.serverId),
        ),
        "in-place-update: page server did not restart onto the replaced plugin copy",
      );
    }),
  );
  const after = yield* leaf.server;
  yield* checkFlag(
    after?.url === before.url,
    `in-place-update: URL moved from ${before.url} to ${String(after?.url)}`,
  );
  yield* agy.until(
    Effect.gen(function* () {
      return (yield* user.answered("reconnect")) && (yield* agy.idle);
    }),
    "in-place-update: follow-up comment was not answered after plugin swap",
  );
  yield* agy.passed(user, "in-place-update", ["reconnect"]);

  yield* agy.leave!;
  yield* checkFlag(
    !(yield* leaf.pageState).session_alive,
    "quit: the ended session's claim on the page is still active",
  );
  yield* user.passed("quit");
});

export const answeringAntigravity = Effect.fn("journey.antigravity.answering")(
  function* (browser: Playwright.Browser | null, sandbox: boolean) {
    const executable = yield* requireValue(Bun.which("agy"), "no `agy` on PATH");
    const place = yield* withIsolated("antigravity", (paths) =>
      Effect.gen(function* () {
        const pluginDir = path.join(paths.work, ".agents", "plugins", "leaf");
        fsSync.cpSync(paths.payload, pluginDir, { recursive: true });
        yield* runChecked("git", ["init", "-q"], { cwd: paths.work });
        const configDir = path.join(paths.root, "config");
        fsSync.mkdirSync(path.join(configDir, "leaf"), { recursive: true });
        fsSync.writeFileSync(
          path.join(configDir, "leaf", "config.toml"),
          'host = "0.0.0.0"\n',
        );
        const env = cleanEnv(
          { XDG_STATE_HOME: paths.state, XDG_CONFIG_HOME: configDir },
          { payload: pluginDir },
        );
        yield* runArmLeaf(pluginDir, null, ["--root"], { exactEnv: env });
        return env;
      }),
    );
    const agy = yield* spawnAntigravity(executable, place, sandbox);
    const user = yield* withUserAt(browser, place, agy);
    return [user, runSteps(agy, user, place)] satisfies AnsweringTarget;
  },
);
