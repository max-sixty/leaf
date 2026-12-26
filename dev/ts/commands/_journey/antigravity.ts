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
import { Effect, type Scope } from "effect";
import type { CliError } from "effect/cli";
import type * as Playwright from "playwright";
import { errorMessage, localNowIso } from "../../../../server/platform/refusals.ts";
import { userError } from "../../lib/cli.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  asRecord,
  checkFlag,
  cleanEnv,
  clockS,
  execCommand,
  type Isolation,
  type JourneyServices,
  type JsonLinesChild,
  type JsonRecord,
  type LeafState,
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
import { withUserAt } from "./website.ts";

export class Antigravity extends Terminal {
  readonly page: string;
  private nextId = 1;
  private pendingPromptId: number | null = null;
  private sawFirstOutput = false;
  private readonly child: JsonLinesChild;

  constructor(leaf: LeafState, pageDir: string, child: JsonLinesChild) {
    super(leaf);
    this.page = pageDir;
    this.child = child;
  }

  private hearMessage(message: JsonRecord, atIso: string): void {
    if ("id" in message && message["id"] === this.pendingPromptId) {
      this.pendingPromptId = null;
      this.sawFirstOutput = false;
      this.trace.push({ type: "turn_end", received_at: atIso });
      return;
    }
    if (message["method"] !== "session/update") return;
    const update = asRecord(asRecord(message["params"])["update"]);
    const kind = update["sessionUpdate"];
    if (kind === "tool_call") {
      const cid = String(update["toolCallId"] ?? "");
      const rawInput = asRecord(update["rawInput"]);
      const title = String(update["title"] ?? "");
      const command =
        rawInput["CommandLine"] ??
        rawInput["command"] ??
        (title.includes(SLEEP) ? title : "");
      if (cid && typeof command === "string" && command.length > 0) {
        this.runningCommands.set(cid, command);
      }
      this.trace.push({
        type: "assistant",
        message: {
          content: [
            {
              type: "tool_use",
              id: cid,
              name: title || String(update["kind"] ?? "tool"),
              input: rawInput,
            },
          ],
        },
        received_at: atIso,
      });
    } else if (kind === "tool_call_update") {
      const cid = String(update["toolCallId"] ?? "");
      const rawInput = asRecord(update["rawInput"]);
      const command = rawInput["CommandLine"] ?? rawInput["command"];
      if (cid && typeof command === "string" && command.length > 0) {
        this.runningCommands.set(cid, command);
      }
      if (update["status"] === "completed" || update["status"] === "failed") {
        const done = this.runningCommands.get(cid);
        if (done !== undefined) {
          this.runningCommands.delete(cid);
          this.commands.push(done);
        }
        this.trace.push({
          type: "user",
          message: { content: [{ type: "tool_result", tool_use_id: cid }] },
          received_at: atIso,
        });
      }
    } else if (kind === "agent_message_chunk" && !this.sawFirstOutput) {
      this.sawFirstOutput = true;
      this.trace.push({ type: "first_output", received_at: atIso });
    }
  }

  receive(seconds: number): Effect.Effect<JsonRecord | null, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const message = yield* this.child.receive(seconds, () =>
        userError("agy acp exited unexpectedly"),
      );
      if (message !== null) this.hearMessage(message, yield* localNowIso);
      return message;
    });
  }

  override hear(seconds: number): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const deadline = (yield* clockS) + seconds;
      let left = deadline - (yield* clockS);
      while (left > 0) {
        yield* this.receive(Math.min(left, 0.5));
        left = deadline - (yield* clockS);
      }
    });
  }

  request(
    method: string,
    params: JsonRecord,
  ): Effect.Effect<JsonRecord | null, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const mid = this.nextId++;
      yield* this.child.sendLine({ jsonrpc: "2.0", id: mid, method, params });
      const deadline = (yield* clockS) + STEP_LIMIT;
      while ((yield* clockS) < deadline) {
        const message = yield* this.receive(0.5);
        if (message && message["id"] === mid) {
          if ("error" in message) {
            return yield* userError(
              `agy acp refused \`${method}\`: ${JSON.stringify(message["error"])}`,
            );
          }
          return (message["result"] as JsonRecord | undefined) ?? null;
        }
      }
      return yield* userError(`agy acp did not answer \`${method}\``);
    });
  }

  private pageState() {
    return this.leaf.readPageState(this.page);
  }

  override idle(): Effect.Effect<boolean, CliError.UserError, JourneyServices> {
    return Effect.gen({ self: this }, function* () {
      if (this.pendingPromptId !== null) return false;
      const state = yield* this.pageState();
      return !(
        state["claim_session"] === this.session &&
        state["session_alive"] === true &&
        state["turn"] !== null &&
        state["turn_closed"] === null
      );
    });
  }

  override listening(): Effect.Effect<boolean, CliError.UserError, JourneyServices> {
    return this.pageState().pipe(
      Effect.map(
        (state) =>
          state["claim_session"] === this.session &&
          state["session_alive"] === true &&
          state["turn_closed"] !== null &&
          asRecord(state["activity"])["presence"] === "here",
      ),
    );
  }

  override say(text: string): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const mid = this.nextId++;
      this.pendingPromptId = mid;
      this.sawFirstOutput = false;
      this.trace.push({ type: "turn_start", received_at: yield* localNowIso });
      yield* this.child.sendLine({
        jsonrpc: "2.0",
        id: mid,
        method: "session/prompt",
        params: { sessionId: this.session, prompt: [{ type: "text", text }] },
      });
    });
  }

  override work(
    turn: string = USER_TURN,
  ): Effect.Effect<void, CliError.UserError, JourneyServices> {
    return Effect.gen({ self: this }, function* () {
      yield* this.say(turn);
      yield* this.awaitCommand(
        SLEEP,
        "the user's turn did not start its shell command",
      );
    });
  }

  override leave(): Effect.Effect<void> {
    return this.child.terminate;
  }
}

const spawnAntigravity = Effect.fn("journey.spawnAntigravity")(function* (
  executable: string,
  cwd: string,
  pageDir: string,
  logPath: string,
  stderrPath: string,
  env: Readonly<Record<string, string>>,
  leaf: LeafState,
  sandbox: boolean,
): Effect.fn.Return<Antigravity, CliError.UserError, JourneyServices | Scope.Scope> {
  const child = yield* spawnJsonLinesChild(
    executable,
    [
      "acp",
      "--dangerously-skip-permissions",
      "--log-file",
      logPath,
      ...(sandbox ? ["--sandbox"] : []),
    ],
    { cwd, env, stderrPath },
  );
  const agy = new Antigravity(leaf, pageDir, child);
  yield* agy.request("initialize", { protocolVersion: 1, clientCapabilities: {} });
  const created = yield* agy.request("session/new", { cwd, mcpServers: [] });
  agy.session = String(
    yield* requireValue(created?.["sessionId"], "agy acp returned no sessionId"),
  );
  return agy;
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
  agy: Antigravity,
  user: User,
  place: Isolation,
) {
  const { page, leaf } = place;
  const step = (name: string, started: number, ...comments: ReadonlyArray<string>) =>
    agy.passed(user, page, name, started, comments);

  let started = yield* clockS;
  yield* agy.release(user);
  yield* step("release", started, "release");

  started = yield* clockS;
  yield* agy.midTurn(user, page);
  yield* step("mid-turn", started, "mid-turn");

  started = yield* clockS;
  const before = yield* requireValue(
    yield* leaf.runningServer(page),
    "in-place-update: no running server before swap",
  );
  yield* checkFlag(
    before.service.bind === "::" || before.service.bind === "0.0.0.0",
    `in-place-update: expected wildcard bind, got ${JSON.stringify(before.service.bind)}`,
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
        () =>
          leaf
            .runningServer(page)
            .pipe(
              Effect.map(
                (current) => current !== null && current.server_id !== before.server_id,
              ),
            ),
        "in-place-update: page server did not restart onto the replaced plugin copy",
      );
    }),
  );

  const after = yield* requireValue(
    yield* leaf.runningServer(page),
    "in-place-update: page server missing after swap",
  );
  yield* checkFlag(
    after.url === before.url,
    `in-place-update: URL moved from ${before.url} to ${after.url}`,
  );
  yield* agy.until(
    () =>
      Effect.gen(function* () {
        return (yield* user.answered("reconnect")) && (yield* agy.idle());
      }),
    "in-place-update: follow-up comment was not answered after plugin swap",
  );
  yield* step("in-place-update", started, "reconnect");

  started = yield* clockS;
  yield* agy.leave();
  yield* checkFlag(
    !(yield* leaf.readPageState(page))["session_alive"],
    "quit: the ended session's claim on the page is still active",
  );
  yield* user.passed("quit", started);
});

export const answeringAntigravity = Effect.fn("journey.antigravity.answering")(
  function* (
    browser: Playwright.Browser | null,
    sandbox: boolean,
  ): Effect.fn.Return<
    readonly [User, () => Effect.Effect<void, CliError.UserError, JourneyServices>],
    CliError.UserError,
    JourneyServices | Scope.Scope
  > {
    const executable = Bun.which("agy");
    if (!executable) {
      return yield* userError("no `agy` on PATH");
    }
    const place = yield* withIsolated("antigravity", (paths) =>
      Effect.gen(function* () {
        const pluginDir = path.join(paths.work, ".agents", "plugins", "leaf");
        fsSync.mkdirSync(path.dirname(pluginDir), { recursive: true });
        fsSync.cpSync(paths.payload, pluginDir, { recursive: true });
        yield* execCommand("git", ["init", "-q"], { cwd: paths.work, check: true });
        const configDir = path.join(paths.root, "config");
        fsSync.mkdirSync(path.join(configDir, "leaf"), { recursive: true });
        fsSync.writeFileSync(
          path.join(configDir, "leaf", "config.toml"),
          'host = "0.0.0.0"\n',
        );
        const env = cleanEnv({
          XDG_STATE_HOME: paths.state,
          XDG_CONFIG_HOME: configDir,
        });
        env["PATH"] =
          `${path.join(pluginDir, "bin")}${path.delimiter}${env["PATH"] ?? ""}`;
        yield* execCommand(path.join(pluginDir, "bin", "leaf"), ["--root"], {
          env,
          extendEnv: false,
          check: true,
        });
        return env;
      }),
    );
    yield* prepareReviewPage(REPO_ROOT, place.state, place.page);
    const agy = yield* spawnAntigravity(
      executable,
      place.work,
      place.page,
      path.join(place.evidence, "agy-acp.log"),
      path.join(place.evidence, "agy-stderr.log"),
      place.env,
      place.leaf,
      sandbox,
    );
    const started = yield* clockS;
    yield* agy.setup(place.page);
    const user = yield* withUserAt(browser, place, agy, started);
    return [user, () => runSteps(agy, user, place)] as const;
  },
);
