/**
 * The `codex` journey: a real Codex task reaching Leaf through its hooks and the
 * queue, and the steps a user takes at its terminal (`dev/leaf-dev journey run codex [--sandbox]`).
 *
 * Installs the working tree's plugin payload into a throwaway Codex home
 * (`codexHome`), trusts the plugin's hooks there, and starts a private App Server
 * (`privateAppServer` with `extendEnv: false`) to which `codex queue` is routed.
 *
 * Steps and promises checked:
 * - `setup`: serves the page with the task's adapter listening (`--sandbox` runs
 *   in `workspace-write`, verifying `leaf` ran through the plugin's MCP server);
 * - `release`: answers the release ask from idle (or while working with
 *   `--case working`), updates the page, and titles the thread;
 * - `rich-choice` & `rich-question`: relocates each thread to `triage-why`,
 *   sends clickable choices or a user-facing question, and titles each thread;
 * - `answered-twice`: user answers in words, then picks after the task took the
 *   words in; thread receives one answer on the pick alone;
 * - `mid-turn`: comment during a running shell command enters that turn and is
 *   answered before the turn's `final_answer` message;
 * - `resume`: empty-input `resume_interrupted_task` picks up a comment sent
 *   during the resumed turn without starting another turn;
 * - `unload`: unsubscribing closes the thread instance, and resuming picks up a
 *   comment at its checkpoint inside the resumed turn;
 * - `restart`: killing the adapter drops its lease; re-serving restarts it and
 *   answers a follow-up comment;
 * - `edited`: editing an unanswered comment and compacting delivers the revised
 *   name alone.
 */
import * as fsSync from "node:fs";
import * as path from "node:path";
import { DateTime, Duration, Effect, type Scope } from "effect";
import type { CliError } from "effect/cli";
import type * as Playwright from "playwright";
import {
  appServerHandshake,
  appServerRequest,
  connectAppServer,
  type JsonRpcMessage,
  privateAppServer,
} from "../../../../server/agents/app-server.ts";
import { turnIdOf } from "../../../../server/agents/sessions.ts";
import { formatLocalIsoFromMs } from "../../../../server/platform/refusals.ts";
import { shellQuote } from "../../../../server/platform/util.ts";
import type { WebSocketConnection } from "../../../../server/platform/websocket.ts";
import { loggedFragment } from "../../../../server/records/threads.ts";
import { userError } from "../../lib/cli.ts";
import type { PhaseRecord } from "../../lib/reply-phases.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  answersFor,
  asRecord,
  checkFlag,
  claimedOf,
  cleanEnv,
  clockS,
  execCommand,
  type JourneyServices,
  type JsonRecord,
  type LeafState,
  PageClient,
  pickedUpTurns,
  prepareReviewPage,
  readPageEvents,
  REQUEST,
  requireValue,
  sendSignal,
  SLEEP,
  STEP_LIMIT,
  Terminal,
  titleOf,
  toUserError,
  type User,
  USER_TURN,
  withIsolated,
} from "./shared.ts";
import { codexHome, installCodexPlugin, withUserAt } from "./website.ts";

const RESTART_TURN = "Reply with the single word OK.";
const RESUME_TURN =
  `Run \`python3 -c 'import time; ${SLEEP}'\` in the shell, then in a separate tool ` +
  "call run `printf 'verified\\n'`, then say done. If interrupted and resumed, " +
  "skip the remaining shell command and report the interruption.";
const UNLOAD_READY = ".leaf-unload-ready";
const UNLOAD_TURN =
  `Run \`while [ ! -e ${UNLOAD_READY} ]; do sleep 0.1; done; printf 'verified\\n'\` ` +
  "in the shell in the foreground, with yield_time_ms 30000. " +
  "Then reply with the single word done.";

/** Normalize one Codex App Server notification into trace records (matching `eval_codex.records_for`). */
const recordsFor = (
  message: JsonRecord,
  session: string,
): Array<Record<string, unknown>> => {
  const method = message["method"];
  const params = asRecord(message["params"]);
  if (method === "turn/started") {
    return [
      {
        type: "turn_started",
        session_id: session,
        turn_id: asRecord(params["turn"])["id"],
      },
    ];
  }
  if (method === "item/commandExecution/outputDelta") {
    return [
      {
        type: "tool_output",
        tool_use_id: params["itemId"],
        turn_id: params["turnId"],
        output: params["delta"],
      },
    ];
  }
  if (method === "item/started" || method === "item/completed") {
    const item = asRecord(params["item"]);
    const started = method === "item/started";
    const call = (name: string, input: JsonRecord) => [
      {
        type: "assistant",
        message: { content: [{ type: "tool_use", id: item["id"], name, input }] },
      },
    ];
    const result = (content: unknown, failed = false) => [
      {
        type: "user",
        message: {
          content: [
            {
              type: "tool_result",
              tool_use_id: item["id"],
              content,
              is_error: item["status"] !== "completed" || failed,
            },
          ],
        },
      },
    ];
    switch (item["type"]) {
      case "collabAgentToolCall":
        return started
          ? call(String(item["tool"] ?? ""), {
              prompt: item["prompt"],
              receivers: item["receiverThreadIds"],
            })
          : result(JSON.stringify(item["agentsStates"]));
      case "commandExecution":
        return started
          ? call("Bash", { command: item["command"] })
          : result(item["aggregatedOutput"] ?? "", item["exitCode"] !== 0);
      case "mcpToolCall": {
        if (started) {
          return call(
            `mcp__${String(item["server"])}__${String(item["tool"])}`,
            asRecord(item["arguments"]),
          );
        }
        const resp = asRecord(item["result"]);
        return result(
          resp["content"] ?? JSON.stringify(item["result"] ?? item["error"]),
        );
      }
      case "fileChange":
        return started
          ? call("ApplyPatch", { changes: item["changes"] })
          : result(JSON.stringify(item["changes"]));
      default:
        break;
    }
    if (started) return [];
    switch (item["type"]) {
      case "subAgentActivity":
        return [item as Record<string, unknown>];
      case "functionCallOutput":
        return [
          {
            type: "user",
            message: {
              content: [
                {
                  type: "tool_result",
                  tool_use_id: item["id"],
                  tool_name: item["name"],
                  content: item["output"],
                },
              ],
            },
          },
        ];
      case "userMessage":
        return [{ type: "user", message: { content: item["content"] } }];
      case "agentMessage":
        return [
          {
            type: "assistant",
            message: { content: [{ type: "text", text: item["text"] }] },
          },
        ];
      default:
        return [];
    }
  }
  if (method === "hook/completed") {
    const run = asRecord(params["run"]);
    const entries = Array.isArray(run["entries"])
      ? (run["entries"] as ReadonlyArray<JsonRecord>)
      : [];
    return [
      {
        type: "system",
        subtype: "hook_response",
        hook_event: run["eventName"],
        hook_status: run["status"],
        output: entries.map((e) => String(e["text"] ?? "")).join("\n"),
      },
    ];
  }
  if (method === "turn/completed") {
    const turn = asRecord(params["turn"]);
    return [
      {
        type: "result",
        session_id: session,
        turn_id: turn["id"],
        is_error: turn["status"] !== "completed",
        result: "",
        error: turn["error"],
      },
    ];
  }
  return [];
};

class CodexTask {
  readonly connection: WebSocketConnection;
  readonly onMessage: (msg: JsonRpcMessage) => void;
  private nextId = 0;
  thread = "";
  readonly started: Array<string> = [];
  readonly running = new Set<string>();
  readonly finalAnswers = new Set<string>();
  readonly commands: Array<string> = [];
  readonly hooks: Array<JsonRpcMessage> = [];
  readonly runningCommands = new Map<string, string>();
  onFinal:
    | ((turnId: string) => Effect.Effect<void, CliError.UserError, JourneyServices>)
    | null = null;

  constructor(
    connection: WebSocketConnection,
    onMessage: (msg: JsonRpcMessage) => void,
  ) {
    this.connection = connection;
    this.onMessage = onMessage;
  }

  owns(message: JsonRpcMessage): boolean {
    const params = asRecord(message["params"]);
    const source = params["threadId"] ?? asRecord(params["run"])["threadId"];
    return !this.thread || !source || source === this.thread;
  }

  private hearNotification(message: JsonRpcMessage): void {
    this.onMessage(message);
    if (!this.owns(message)) return;
    const method = message["method"];
    const params = asRecord(message["params"]);
    if (method === "hook/started" || method === "hook/completed") {
      this.hooks.push(message);
    }
    if (method === "turn/started") {
      const id = String(asRecord(params["turn"])["id"]);
      this.started.push(id);
      this.running.add(id);
    } else if (method === "turn/completed") {
      this.running.delete(String(asRecord(params["turn"])["id"]));
    } else if (method === "item/started" || method === "item/completed") {
      const item = asRecord(params["item"]);
      if (item["type"] === "commandExecution") {
        const id = String(item["id"]);
        const cmd = String(item["command"] ?? "");
        if (method === "item/started") {
          this.runningCommands.set(id, cmd);
        } else {
          this.runningCommands.delete(id);
          this.commands.push(cmd);
        }
      } else if (
        method === "item/completed" &&
        item["type"] === "agentMessage" &&
        item["phase"] === "final_answer"
      ) {
        this.finalAnswers.add(String(params["turnId"]));
      }
    }
  }

  private checkFinalCallback(
    message: JsonRpcMessage,
  ): Effect.Effect<void, CliError.UserError, JourneyServices> {
    if (this.onFinal === null || !this.owns(message)) return Effect.void;
    const params = asRecord(message["params"]);
    const item = asRecord(params["item"]);
    if (
      message["method"] === "item/completed" &&
      item["type"] === "agentMessage" &&
      item["phase"] === "final_answer"
    ) {
      return this.onFinal(String(params["turnId"]));
    }
    return Effect.void;
  }

  handshake(): Effect.Effect<void, CliError.UserError> {
    return toUserError(
      appServerHandshake(this.connection, this.nextId++, "leaf_dev", "leaf-dev", {
        onNotification: (m) => this.hearNotification(m),
      }),
    );
  }

  request(
    method: string,
    params: JsonRecord,
  ): Effect.Effect<JsonRecord, CliError.UserError> {
    return toUserError(
      appServerRequest(this.connection, method, this.nextId++, params, {
        onNotification: (m) => this.hearNotification(m),
      }),
    );
  }

  receive(seconds: number): Effect.Effect<void, CliError.UserError, JourneyServices> {
    return Effect.gen({ self: this }, function* () {
      const raw = yield* this.connection
        .receive(Duration.millis(Math.max(1, Math.round(seconds * 1000))))
        .pipe(
          Effect.map((v) => v as string | undefined),
          Effect.catchTag("WebSocketTimeoutError", () => Effect.undefined),
          toUserError,
        );
      if (raw === undefined) return;
      const msg = JSON.parse(raw) as JsonRpcMessage;
      this.hearNotification(msg);
      yield* this.checkFinalCallback(msg);
    });
  }

  listen(seconds: number): Effect.Effect<void, CliError.UserError, JourneyServices> {
    return Effect.gen({ self: this }, function* () {
      const deadline = (yield* clockS) + seconds;
      let left = deadline - (yield* clockS);
      while (left > 0) {
        yield* this.receive(left);
        left = deadline - (yield* clockS);
      }
    });
  }

  say(text: string): Effect.Effect<string, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      const started = yield* this.request("turn/start", {
        threadId: this.thread,
        input: [{ type: "text", text }],
      });
      const turn = started["turn"] as Readonly<Record<string, unknown>>;
      return String(turn["id"]);
    });
  }
}

const trustPluginHooks = Effect.fn("journey.codex.trustPluginHooks")(function* (
  task: CodexTask,
  cwd: string,
) {
  const listed = yield* task.request("hooks/list", { cwds: [cwd] });
  const data =
    (listed["data"] as ReadonlyArray<Readonly<Record<string, unknown>>>) ?? [];
  const rawHooks =
    (data[0]?.["hooks"] as ReadonlyArray<Readonly<Record<string, unknown>>>) ?? [];
  const hooks = rawHooks.filter((h) => h["pluginId"] === "leaf@leaf");
  yield* checkFlag(
    hooks.length > 0,
    "Codex lists no hooks for the installed Leaf plugin",
  );
  const value = Object.fromEntries(
    hooks.map((h) => [String(h["key"]), { trusted_hash: h["currentHash"] }]),
  );
  yield* task.request("config/batchWrite", {
    edits: [{ keyPath: "hooks.state", mergeStrategy: "upsert", value }],
    reloadUserConfig: true,
  });
});

/** Shell wrapper routing `codex queue` to the first App Server started under `root`. */
const queueToServer = (root: string, executable: string): string => {
  const dir = path.join(root, "bin");
  fsSync.mkdirSync(dir, { recursive: true });
  const wrapper = path.join(dir, "codex");
  const endpointFile = path.join(dir, "endpoint");
  fsSync.rmSync(endpointFile, { force: true });
  const script = [
    "#!/bin/sh",
    `endpoint=${shellQuote(endpointFile)}`,
    'if [ "$1" = "app-server" ] && [ ! -e "$endpoint" ]; then',
    '  prev=""',
    '  for arg in "$@"; do',
    '    if [ "$prev" = "--listen" ]; then',
    '      printf "%s" "$arg" > "$endpoint"',
    "      break",
    "    fi",
    '    prev="$arg"',
    "  done",
    'elif [ "$1" = "queue" ]; then',
    `  exec ${shellQuote(executable)} "$@" --remote "$(cat "$endpoint")"`,
    "fi",
    `exec ${shellQuote(executable)} "$@"`,
    "",
  ].join("\n");
  fsSync.writeFileSync(wrapper, script, { mode: 0o700 });
  fsSync.chmodSync(wrapper, 0o700);
  return wrapper;
};

/** PIDs of detached Leaf Codex adapters running against this journey's `codex` wrapper. */
const adapterPids = Effect.fn("journey.codex.adapterPids")(function* (
  codexExe: string,
) {
  const out = yield* execCommand("ps", ["-axo", "pid=,args="]).pipe(
    Effect.orElseSucceed(() => ({ status: 1, stdout: "", stderr: "" })),
  );
  const pids: Array<number> = [];
  for (const line of out.stdout.split("\n")) {
    const m = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (!m) continue;
    const cmd = m[2]!;
    if (cmd.includes(codexExe) && cmd.includes("--codex-path")) {
      pids.push(Number(m[1]!));
    }
  }
  return pids;
});

class Codex extends Terminal {
  readonly task: CodexTask;
  settings: Record<string, string> = {};
  served: string | null = null;

  constructor(connection: WebSocketConnection, leaf: LeafState) {
    super(leaf);
    this.task = new CodexTask(connection, (msg) => this.record(msg));
    this.runningCommands = this.task.runningCommands;
    this.commands = this.task.commands;
  }

  start(settings: Record<string, string>): Effect.Effect<void, CliError.UserError> {
    return Effect.gen({ self: this }, function* () {
      yield* trustPluginHooks(this.task, settings["cwd"]!);
      this.settings = settings;
      const started = yield* this.task.request("thread/start", settings);
      const id = String(asRecord(started["thread"])["id"]);
      this.session = id;
      this.task.thread = id;
    });
  }

  record(message: JsonRpcMessage): void {
    if (!this.task.thread || !this.task.owns(message)) return;
    const normalized = recordsFor(message, this.task.thread);
    const method = message["method"];
    const params = asRecord(message["params"]);
    const marker: Record<string, string> = {
      "turn/started": "turn_start",
      "turn/completed": "turn_end",
      "thread/closed": "thread_closed",
    };
    if (typeof method === "string" && method in marker) {
      normalized.push({ type: marker[method]! });
    } else if (
      method === "item/completed" &&
      asRecord(params["item"])["type"] === "contextCompaction"
    ) {
      normalized.push({ type: "compacted" });
    } else if (method === "thread/tokenUsage/updated") {
      normalized.push({
        type: "model_response",
        outputTokens: asRecord(asRecord(params["tokenUsage"])["last"])["outputTokens"],
      });
    } else if (method === "hook/completed") {
      normalized.push({ type: "leaf_hook", ms: asRecord(params["run"])["durationMs"] });
    }
    const stamp = formatLocalIsoFromMs(DateTime.toEpochMillis(DateTime.nowUnsafe()));
    for (const rec of normalized) {
      this.trace.push({ ...rec, received_at: stamp } as unknown as PhaseRecord);
    }
  }

  override hear(
    seconds: number,
  ): Effect.Effect<void, CliError.UserError, JourneyServices> {
    return this.task.listen(seconds);
  }

  override idle(): Effect.Effect<boolean> {
    return Effect.succeed(this.task.running.size === 0);
  }

  override say(text: string): Effect.Effect<void, CliError.UserError> {
    return this.task.say(text).pipe(Effect.asVoid);
  }

  override work(
    turn: string = USER_TURN,
  ): Effect.Effect<void, CliError.UserError, JourneyServices> {
    return Effect.gen({ self: this }, function* () {
      yield* this.task.say(turn);
      yield* this.awaitCommand(SLEEP, "the user's turn did not start its command");
    });
  }

  override pressEscape(): Effect.Effect<void, CliError.UserError, JourneyServices> {
    return Effect.gen({ self: this }, function* () {
      const turn = this.task.started.at(-1)!;
      yield* this.task.request("turn/interrupt", {
        threadId: this.session,
        turnId: turn,
      });
      const deadline = (yield* clockS) + STEP_LIMIT;
      while (this.task.running.has(turn) && (yield* clockS) < deadline) {
        yield* this.task.receive(0.5);
      }
      yield* checkFlag(
        !this.task.running.has(turn),
        "the interrupted turn did not end",
      );
      this.task.runningCommands.clear();
    });
  }

  override compact(): Effect.Effect<
    () => Effect.Effect<ReadonlyArray<JsonRecord>, CliError.UserError>,
    CliError.UserError,
    JourneyServices
  > {
    return Effect.gen({ self: this }, function* () {
      yield* this.pressEscape();
      const before = this.trace.length;
      yield* this.task.request("thread/compact/start", { threadId: this.session });
      return () =>
        Effect.gen({ self: this }, function* () {
          const records = this.trace.slice(
            before,
          ) as unknown as ReadonlyArray<JsonRecord>;
          const idx = records.findIndex((r) => r["type"] === "compacted");
          yield* checkFlag(idx !== -1, "the task did not compact");
          return records.slice(idx);
        });
    });
  }

  override listening(): Effect.Effect<boolean> {
    return this.leaf.adapterIsLive(this.session);
  }

  override between(
    pageDir: string,
    name: string,
    comments: Readonly<Record<string, string>> = {},
  ): Effect.Effect<Array<string>, CliError.UserError, JourneyServices> {
    const baseLines = super.between(pageDir, name, comments);
    return Effect.gen({ self: this }, function* () {
      const lines = yield* baseLines;
      const claim = yield* claimedOf(this.leaf, pageDir);
      const lastTurn = this.task.started.at(-1);
      yield* checkFlag(
        turnIdOf(claim.session) === lastTurn,
        `${name}: the claim names turn ${String(turnIdOf(claim.session))}, not the task's last turn ${String(lastTurn)}`,
      );
      const server = yield* requireValue(
        yield* this.leaf.runningServer(pageDir),
        `${name}: the page has no server`,
      );
      this.served = this.served ?? server.url;
      yield* checkFlag(
        server.url === this.served,
        `${name}: the page's keyed URL changed`,
      );
      yield* new PageClient(server.url).state();
      return lines;
    });
  }
}

const runSetup = Effect.fn("journey.codex.setup")(function* (
  codex: Codex,
  pageDir: string,
  executable: string,
  sandbox: boolean,
) {
  yield* codex.setup(pageDir, REQUEST);
  const adapters = yield* adapterPids(executable);
  yield* checkFlag(adapters.length > 0, "the adapter did not use this journey's Codex");
  if (sandbox) {
    const usedMcp = codex.trace.some((rec) =>
      rec.message?.content.some(
        (part) => part.type === "tool_use" && part.name === "mcp__leaf__run",
      ),
    );
    yield* checkFlag(
      usedMcp,
      "the sandboxed task ran no `leaf` command through the plugin's MCP server",
    );
  }
});

const runSteps = Effect.fn("journey.codex.steps")(function* (
  codex: Codex,
  user: User,
  pageDir: string,
  executable: string,
) {
  const { task, leaf } = codex;
  const step = (name: string, started: number, ...comments: ReadonlyArray<string>) =>
    codex.passed(user, pageDir, name, started, comments);

  let started = yield* clockS;
  yield* codex.release(user);
  yield* step("release", started, "release");

  for (const rich of ["rich-choice", "rich-question"] as const) {
    started = yield* clockS;
    const posted = yield* user.comment(rich);
    yield* codex.settle(() => user.answered(rich), `\`${rich}\` was not answered`);
    const replies = yield* answersFor(pageDir, posted);
    const reply = yield* requireValue(replies[0], `\`${rich}\` has no reply`);
    yield* checkFlag(Boolean(reply["text"]), "the rich reply has no prose");
    yield* checkFlag(
      asRecord(reply["anchor"])["element"] === "triage-why",
      "rich reply did not relocate to the rationale",
    );
    if (rich === "rich-choice") {
      yield* checkFlag(
        loggedFragment(reply) !== null,
        "the real author did not send a clickable choice in its reply",
      );
    } else {
      const pageState = yield* leaf.readPageState(pageDir);
      const questions = (pageState["questions"] ?? []) as ReadonlyArray<JsonRecord>;
      yield* checkFlag(
        questions.some((q) => q["thread"] === posted && q["next_actor"] === "user"),
        "the question is not on the user in its thread",
      );
    }
    yield* checkFlag(
      titleOf(yield* readPageEvents(pageDir), posted) !== null,
      "the rich thread was not titled",
    );
    yield* step(rich, started);
  }

  started = yield* clockS;
  const twiceDetail = yield* codex.answeredTwice(user, pageDir);
  yield* codex.passed(user, pageDir, "answered-twice", started, [], twiceDetail);

  started = yield* clockS;
  task.onFinal = () =>
    Effect.gen(function* () {
      const comment = user.ids["mid-turn"];
      const replied =
        comment !== undefined
          ? (yield* answersFor(pageDir, comment)).length > 0
          : false;
      yield* checkFlag(
        replied,
        "mid-turn: the agent sent its final response before answering the comment",
      );
    });
  yield* Effect.ensuring(
    codex.midTurn(user, pageDir),
    Effect.sync(() => {
      task.onFinal = null;
    }),
  );
  yield* checkFlag(
    task.finalAnswers.has(task.started.at(-1)!),
    "mid-turn: the user's turn emitted no final response to check",
  );
  yield* step("mid-turn", started, "mid-turn");

  started = yield* clockS;
  yield* task.say(RESUME_TURN);
  yield* codex.awaitCommand(SLEEP, "the turn to interrupt did not start its command");
  yield* codex.pressEscape();
  const sendResume = yield* user.write("resume");
  const prevTurnsResume = task.started.length;
  const resumedResp = yield* task.request("turn/start", {
    threadId: codex.session,
    input: [],
    turnTrigger: "resume_interrupted_task",
  });
  const resumed = String(asRecord(resumedResp["turn"])["id"]);
  yield* codex.until(
    () => Effect.succeed(task.started.includes(resumed)),
    "the empty-input resume did not start",
  );
  yield* checkFlag(task.running.has(resumed), "the empty-input resume already ended");
  const duringResume = yield* sendResume();
  yield* codex.settle(
    () => user.answered("resume"),
    "the comment sent during resume was not answered",
  );
  yield* checkFlag(
    (yield* pickedUpTurns(pageDir, duringResume)).includes(resumed),
    "the comment did not enter the empty-input resumed turn",
  );
  yield* checkFlag(
    task.started.slice(prevTurnsResume).length === 1 &&
      task.started[prevTurnsResume] === resumed,
    "the resumed-turn comment started another turn",
  );
  yield* step("resume", started, "resume");

  started = yield* clockS;
  const prevRecords = codex.trace.length;
  yield* task.request("thread/unsubscribe", { threadId: codex.session });
  yield* codex.until(
    () =>
      Effect.succeed(
        codex.trace.slice(prevRecords).some((r) => r.type === "thread_closed"),
      ),
    "the task left by its last client did not close",
  );
  yield* checkFlag(
    !(yield* leaf.hooksRan(codex.session)),
    "the task left by its last client did not end its instance",
  );
  yield* task.request("thread/resume", {
    threadId: codex.session,
    ...codex.settings,
  });
  const prevTurnsUnload = task.started.length;
  const early = yield* task.say(UNLOAD_TURN);
  yield* codex.awaitCommand(
    UNLOAD_READY,
    "the resumed turn did not reach its checkpoint",
  );
  yield* codex.until(
    () =>
      claimedOf(leaf, pageDir).pipe(Effect.map((c) => turnIdOf(c.session) === early)),
    `the claim never named the user's turn ${early}`,
  );
  const duringUnload = yield* user.comment("unload");
  fsSync.writeFileSync(path.join(codex.settings["cwd"]!, UNLOAD_READY), "");
  yield* codex.settle(
    () => user.answered("unload"),
    "the comment sent at the resumed turn's checkpoint was not answered",
  );
  yield* checkFlag(
    (yield* pickedUpTurns(pageDir, duringUnload)).includes(early),
    `the comment sent at the checkpoint did not enter turn ${early}`,
  );
  yield* checkFlag(
    task.started.slice(prevTurnsUnload).length === 1 &&
      task.started[prevTurnsUnload] === early,
    "the comment sent at the checkpoint started a turn of its own",
  );
  yield* step("unload", started, "unload");

  started = yield* clockS;
  for (const pid of yield* adapterPids(executable)) sendSignal(pid, "SIGKILL");
  yield* codex.settle(
    () => codex.listening().pipe(Effect.map((l) => !l)),
    "the killed adapter still holds its lease",
  );
  yield* task.say(
    `Serve the existing ./page again with \`leaf server start ./page\`, then ${RESTART_TURN}`,
  );
  yield* codex.settle(
    () => codex.listening(),
    "the agent did not start the adapter again",
  );
  yield* codex.between(pageDir, "restart");
  yield* user.comment("restart");
  yield* codex.settle(() => user.answered("restart"), "`restart` was not answered");
  yield* step("restart", started, "restart");

  started = yield* clockS;
  const editedDetail = yield* codex.edited(user, pageDir);
  yield* codex.passed(user, pageDir, "edited", started, [], editedDetail);
});

export const answeringCodex = Effect.fn("journey.codex.answering")(function* (
  browser: Playwright.Browser | null,
  sandbox: boolean,
): Effect.fn.Return<
  readonly [User, () => Effect.Effect<void, CliError.UserError, JourneyServices>],
  CliError.UserError,
  JourneyServices | Scope.Scope
> {
  const codexPath = Bun.which("codex");
  if (!codexPath) {
    return yield* userError("cannot find the `codex` executable on PATH");
  }
  let executable = "";
  const place = yield* withIsolated("codex", (paths) =>
    Effect.gen(function* () {
      let config = "allow_login_shell = false\nthread_unload_delay_secs = 0\n";
      if (sandbox) {
        const pagesDir = path.join(paths.state, "leaf", "pages");
        config +=
          "[sandbox_workspace_write]\n" +
          "exclude_tmpdir_env_var = true\n" +
          `writable_roots = [${JSON.stringify(pagesDir)}]\n` +
          '[plugins."leaf@leaf".mcp_servers.leaf]\n' +
          'default_tools_approval_mode = "approve"\n';
      }
      const home = yield* codexHome(path.join(paths.root, "codex-home"), config);
      executable = queueToServer(paths.root, codexPath);
      const env = cleanEnv({
        XDG_STATE_HOME: paths.state,
        CODEX_HOME: home,
        LEAF_PREVIEWS_ROOT: paths.work,
      });
      env["PATH"] = `${path.dirname(executable)}${path.delimiter}${env["PATH"] ?? ""}`;
      return env;
    }),
  );

  yield* prepareReviewPage(REPO_ROOT, place.state, place.page);
  yield* installCodexPlugin(
    executable,
    place.payload,
    place.work,
    place.env,
    path.join(place.evidence, "stderr.txt"),
  );
  const { endpoint } = yield* toUserError(
    privateAppServer(executable, {
      cwd: place.work,
      env: place.env,
      extendEnv: false,
    }),
  );

  const connection = yield* toUserError(connectAppServer(endpoint));
  const codex = new Codex(connection, place.leaf);
  yield* codex.task.handshake();

  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      fsSync.writeFileSync(
        path.join(place.evidence, "hooks.json"),
        JSON.stringify(codex.task.hooks, null, 2),
      );
      const pids = yield* adapterPids(executable).pipe(
        Effect.orElseSucceed(() => [] as Array<number>),
      );
      for (const pid of pids) sendSignal(pid, "SIGKILL");
    }),
  );

  yield* codex.start({
    cwd: place.work,
    approvalPolicy: "never",
    sandbox: sandbox ? "workspace-write" : "danger-full-access",
  });
  const started = yield* clockS;
  yield* runSetup(codex, place.page, executable, sandbox);
  const user = yield* withUserAt(browser, place, codex, started);
  return [user, () => runSteps(codex, user, place.page, executable)] as const;
});
