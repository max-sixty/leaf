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
import { DateTime, Duration, Effect } from "effect";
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
import { asUserError } from "../../lib/cli.ts";
import { makePageClient } from "../../lib/page-client.ts";
import type { ContentPart, PhaseRecord } from "../../lib/reply-phases.ts";
import {
  type AnsweringTarget,
  asRecord,
  checkFlag,
  cleanEnv,
  type ContextRecord,
  hearWith,
  type Isolation,
  type JourneyEffect,
  type JsonRecord,
  listProcesses,
  makeCommands,
  makeTerminal,
  requireValue,
  sendSignal,
  SLEEP,
  titleOf,
  type User,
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

/** What this journey reads of a Codex App Server notification's `params`. */
interface NotificationParams {
  readonly threadId?: string;
  readonly turnId?: string;
  readonly turn?: { readonly id: string; readonly error?: unknown };
  readonly item?: CodexItem;
  readonly run?: {
    readonly threadId?: string;
    readonly eventName?: string;
    readonly durationMs?: number;
    readonly entries?: ReadonlyArray<{ readonly text?: string }>;
  };
  readonly tokenUsage?: { readonly last?: { readonly outputTokens?: number } };
}

interface CodexItem {
  readonly id: string;
  readonly type: string;
  readonly phase?: string;
  readonly text?: string;
  readonly content?: ReadonlyArray<ContentPart>;
  readonly output?: unknown;
  readonly command?: string;
  readonly aggregatedOutput?: string | null;
  readonly server?: string;
  readonly tool?: string;
  readonly arguments?: unknown;
  readonly result?: { readonly content?: unknown } | null;
  readonly error?: unknown;
  readonly prompt?: unknown;
  readonly agentsStates?: unknown;
  readonly changes?: unknown;
}

type TraceRecord = Omit<PhaseRecord, "received_at" | "message"> & ContextRecord;

/** The trace's record of a tool item: the call as it starts, its result as it ends. */
const toolRecord = (
  item: CodexItem,
  started: boolean,
  name: string,
  input: JsonRecord,
  content: unknown,
): TraceRecord =>
  started
    ? {
        type: "assistant",
        message: { content: [{ type: "tool_use", id: item.id, name, input }] },
      }
    : {
        type: "user",
        message: { content: [{ type: "tool_result", tool_use_id: item.id, content }] },
      };

const itemRecord = (item: CodexItem, started: boolean): TraceRecord | undefined => {
  switch (item.type) {
    case "collabAgentToolCall":
      return toolRecord(
        item,
        started,
        item.tool ?? "",
        { prompt: item.prompt },
        item.agentsStates,
      );
    case "commandExecution":
      return toolRecord(
        item,
        started,
        "Bash",
        { command: item.command },
        item.aggregatedOutput ?? "",
      );
    case "mcpToolCall":
      return toolRecord(
        item,
        started,
        `mcp__${item.server}__${item.tool}`,
        asRecord(item.arguments),
        item.result?.content ?? item.error,
      );
    case "fileChange":
      return toolRecord(
        item,
        started,
        "ApplyPatch",
        { changes: item.changes },
        item.changes,
      );
  }
  if (started) return undefined;
  switch (item.type) {
    case "functionCallOutput":
      return toolRecord(item, false, "", {}, item.output);
    case "userMessage":
      return { type: "user", message: { content: item.content } };
    case "agentMessage":
      return {
        type: "assistant",
        message: { content: [{ type: "text", text: item.text }] },
      };
    case "contextCompaction":
      return { type: "compacted" };
  }
  return undefined;
};

/** Normalize one Codex App Server notification into a trace record. */
const recordOf = (
  method: unknown,
  params: NotificationParams,
): TraceRecord | undefined => {
  switch (method) {
    case "turn/started":
      return { type: "turn_start" };
    case "turn/completed":
      return { type: "turn_end" };
    case "thread/closed":
      return { type: "thread_closed" };
    case "thread/tokenUsage/updated":
      return {
        type: "model_response",
        outputTokens: params.tokenUsage?.last?.outputTokens,
      };
    case "hook/completed":
      return {
        type: "leaf_hook",
        ms: params.run?.durationMs,
        subtype: "hook_response",
        hook_event: params.run?.eventName,
        output: (params.run?.entries ?? []).map(({ text }) => text ?? "").join("\n"),
      };
    case "item/started":
    case "item/completed":
      return itemRecord(params.item!, method === "item/started");
  }
  return undefined;
};

type CodexTask = ReturnType<typeof makeCodexTask>;

/** A task on the App Server at `connection`, and what the server has said of it. */
const makeCodexTask = (connection: WebSocketConnection) => {
  let nextId = 0;
  const task = {
    /** The task's thread, once it has started. */
    thread: "",
    /** Checks to run as a turn's final answer arrives. */
    onFinal: Effect.void as JourneyEffect<void>,
  };
  const started: Array<string> = [];
  const running = new Set<string>();
  const finalAnswers = new Set<string>();
  const commands = makeCommands();
  const hooks: Array<JsonRpcMessage> = [];
  const trace: Array<TraceRecord & { readonly received_at: string }> = [];

  const hear = (message: JsonRpcMessage): void => {
    const { method } = message;
    const params = (message["params"] ?? {}) as NotificationParams;
    const source = params.threadId ?? params.run?.threadId;
    if (task.thread && source && source !== task.thread) return;
    const record = task.thread ? recordOf(method, params) : undefined;
    if (record !== undefined) {
      const now = DateTime.toEpochMillis(DateTime.nowUnsafe());
      trace.push({ ...record, received_at: formatLocalIsoFromMs(now) });
    }
    const { turn, item } = params;
    if (method === "hook/started" || method === "hook/completed") {
      hooks.push(message);
    } else if (method === "turn/started") {
      started.push(turn!.id);
      running.add(turn!.id);
    } else if (method === "turn/completed") {
      running.delete(turn!.id);
    } else if (item?.type === "commandExecution") {
      if (method === "item/started") commands.start(item.id, item.command);
      else if (method === "item/completed") commands.end(item.id);
    } else if (
      method === "item/completed" &&
      item?.type === "agentMessage" &&
      item.phase === "final_answer"
    ) {
      finalAnswers.add(params.turnId!);
    }
  };

  const request = (method: string, params: JsonRecord) =>
    appServerRequest(connection, method, nextId++, params, {
      onNotification: hear,
    }).pipe(Effect.mapError(asUserError));

  const receive = Effect.fnUntraced(function* (seconds: number) {
    const raw = yield* connection
      .receive(Duration.millis(Math.max(1, Math.round(seconds * 1000))))
      .pipe(
        Effect.catchTag("WebSocketTimeoutError", () => Effect.undefined),
        Effect.mapError(asUserError),
      );
    if (raw === undefined) return;
    const answered = finalAnswers.size;
    hear(JSON.parse(raw) as JsonRpcMessage);
    if (finalAnswers.size > answered) yield* task.onFinal;
  });

  /** Start a turn with `params`, and return its id. */
  const startTurn = (params: JsonRecord) =>
    request("turn/start", { threadId: task.thread, ...params }).pipe(
      Effect.map(({ turn }) => String(asRecord(turn)["id"])),
    );

  return Object.assign(task, {
    started,
    running,
    finalAnswers,
    commands,
    hooks,
    trace,
    handshake: Effect.suspend(() =>
      appServerHandshake(connection, nextId++, "leaf_dev", "leaf-dev", {
        onNotification: hear,
      }),
    ).pipe(Effect.mapError(asUserError)),
    request,
    receive,
    startTurn,
    say: (text: string) => startTurn({ input: [{ type: "text", text }] }),
  });
};

const trustPluginHooks = Effect.fn("journey.codex.trustPluginHooks")(function* (
  task: CodexTask,
  cwd: string,
) {
  const { data } = (yield* task.request("hooks/list", { cwds: [cwd] })) as {
    readonly data: ReadonlyArray<{ readonly hooks: ReadonlyArray<JsonRecord> }>;
  };
  const hooks = (data[0]?.hooks ?? []).filter((h) => h["pluginId"] === "leaf@leaf");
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
  return wrapper;
};

/** The detached Leaf Codex adapters running against this journey's `codex` wrapper. */
const adapters = (codexExe: string) =>
  listProcesses.pipe(
    Effect.map((processes) =>
      processes.filter(
        ({ args }) => args.includes(codexExe) && args.includes("--codex-path"),
      ),
    ),
  );
const killAdapters = (codexExe: string) =>
  adapters(codexExe).pipe(
    Effect.map((running) => {
      for (const { pid } of running) sendSignal(pid, "SIGKILL");
    }),
  );

type Codex = ReturnType<typeof makeCodex>;

const makeCodex = (task: CodexTask, { leaf }: Isolation) => {
  let served: string | null = null;
  const session = task.thread;

  const pressEscape = Effect.gen(function* () {
    const turn = task.started.at(-1)!;
    yield* task.request("turn/interrupt", { threadId: session, turnId: turn });
    yield* terminal.until(
      Effect.sync(() => !task.running.has(turn)),
      "the interrupted turn did not end",
    );
    task.commands.clear();
  }) as JourneyEffect<void>;

  const terminal = makeTerminal({
    session,
    leaf,
    records: Effect.succeed(task.trace as unknown as ReadonlyArray<PhaseRecord>),
    running: task.commands.running,
    failure: task.commands.failure,
    hear: hearWith(task.receive),
    idle: Effect.sync(() => task.running.size === 0),
    say: (text) => task.say(text).pipe(Effect.asVoid),
    pressEscape,
    compact: Effect.gen(function* () {
      yield* pressEscape;
      const before = task.trace.length;
      yield* task.request("thread/compact/start", { threadId: session });
      return Effect.gen(function* () {
        const records = task.trace.slice(before);
        const at = records.findIndex(({ type }) => type === "compacted");
        yield* checkFlag(at !== -1, "the task did not compact");
        return records.slice(at);
      });
    }),
    listening: leaf.adapterIsLive(session),
    afterBetween: Effect.fnUntraced(function* (name) {
      const turn = turnIdOf((yield* leaf.claimed).session);
      const lastTurn = task.started.at(-1);
      yield* checkFlag(
        turn === lastTurn,
        `${name}: the claim names turn ${String(turn)}, not the task's last turn ${String(lastTurn)}`,
      );
      const { url } = yield* requireValue(
        yield* leaf.server,
        `${name}: the page has no server`,
      );
      served ??= url;
      yield* checkFlag(url === served, `${name}: the page's keyed URL changed`);
      yield* makePageClient(url).state;
      return [];
    }),
  });

  return { ...terminal, task };
};

const runSteps = Effect.fn("journey.codex.steps")(function* (
  codex: Codex,
  user: User,
  place: Isolation,
  executable: string,
  settings: JsonRecord,
) {
  const { task, leaf } = codex;

  /** `name`'s comment entered `turn`, the only turn to start since `before`. */
  const enteredOnly = Effect.fnUntraced(function* (
    name: string,
    turn: string,
    before: number,
  ) {
    yield* checkFlag(
      (yield* leaf.pickedUpTurns(user.ids[name]!)).includes(turn),
      `${name}: the comment did not enter the resumed turn ${turn}`,
    );
    yield* checkFlag(
      task.started.slice(before).join() === turn,
      `${name}: the comment started a turn of its own`,
    );
  });

  yield* codex.release(user);
  yield* codex.passed(user, "release", ["release"]);

  for (const rich of ["rich-choice", "rich-question"] as const) {
    const posted = yield* user.comment(rich);
    yield* codex.settle(user.answered(rich), `\`${rich}\` was not answered`);
    const reply = (yield* leaf.answersFor(posted))[0]!;
    yield* checkFlag(Boolean(reply.text), "the rich reply has no prose");
    yield* checkFlag(
      reply.anchor?.element === "triage-why",
      "rich reply did not relocate to the rationale",
    );
    if (rich === "rich-choice") {
      yield* checkFlag(
        loggedFragment(reply) !== null,
        "the real author did not send a clickable choice in its reply",
      );
    } else {
      yield* checkFlag(
        (yield* leaf.pageState).questions.some(
          (q) => q.thread === posted && q.next_actor === "user",
        ),
        "the question is not on the user in its thread",
      );
    }
    yield* checkFlag(
      titleOf(yield* leaf.events, posted) !== null,
      "the rich thread was not titled",
    );
    yield* codex.passed(user, rich);
  }

  yield* codex.passed(user, "answered-twice", [], yield* codex.answeredTwice(user));

  task.onFinal = Effect.gen(function* () {
    const comment = user.ids["mid-turn"];
    yield* checkFlag(
      comment !== undefined && (yield* leaf.answersFor(comment)).length > 0,
      "mid-turn: the agent sent its final response before answering the comment",
    );
  });
  yield* codex.midTurn(user);
  task.onFinal = Effect.void;
  yield* checkFlag(
    task.finalAnswers.has(task.started.at(-1)!),
    "mid-turn: the user's turn emitted no final response to check",
  );
  yield* codex.passed(user, "mid-turn", ["mid-turn"]);

  yield* task.say(RESUME_TURN);
  yield* codex.awaitCommand(SLEEP, "the turn to interrupt did not start its command");
  yield* codex.pressEscape!;
  const sendResume = yield* user.write("resume");
  const beforeResume = task.started.length;
  const resumed = yield* task.startTurn({
    input: [],
    turnTrigger: "resume_interrupted_task",
  });
  yield* codex.until(
    Effect.sync(() => task.started.includes(resumed)),
    "the empty-input resume did not start",
  );
  yield* checkFlag(task.running.has(resumed), "the empty-input resume already ended");
  yield* sendResume;
  yield* codex.settle(
    user.answered("resume"),
    "the comment sent during resume was not answered",
  );
  yield* enteredOnly("resume", resumed, beforeResume);
  yield* codex.passed(user, "resume", ["resume"]);

  const beforeUnload = task.trace.length;
  yield* task.request("thread/unsubscribe", { threadId: codex.session });
  yield* codex.until(
    Effect.sync(() =>
      task.trace.slice(beforeUnload).some(({ type }) => type === "thread_closed"),
    ),
    "the task left by its last client did not close",
  );
  yield* checkFlag(
    !(yield* leaf.hooksRan(codex.session)),
    "the task left by its last client did not end its instance",
  );
  yield* task.request("thread/resume", { threadId: codex.session, ...settings });
  const beforeEarly = task.started.length;
  const early = yield* task.say(UNLOAD_TURN);
  yield* codex.awaitCommand(
    UNLOAD_READY,
    "the resumed turn did not reach its checkpoint",
  );
  yield* codex.until(
    leaf.claimed.pipe(Effect.map(({ session }) => turnIdOf(session) === early)),
    `the claim never named the user's turn ${early}`,
  );
  yield* user.comment("unload");
  fsSync.writeFileSync(path.join(place.work, UNLOAD_READY), "");
  yield* codex.settle(
    user.answered("unload"),
    "the comment sent at the resumed turn's checkpoint was not answered",
  );
  yield* enteredOnly("unload", early, beforeEarly);
  yield* codex.passed(user, "unload", ["unload"]);

  yield* killAdapters(executable);
  yield* codex.settle(
    codex.listening.pipe(Effect.map((listens) => !listens)),
    "the killed adapter still holds its lease",
  );
  yield* task.say(
    `Serve the existing ./page again with \`leaf server start ./page\`, then ${RESTART_TURN}`,
  );
  yield* codex.settle(codex.listening, "the agent did not start the adapter again");
  yield* codex.between("restart");
  yield* user.comment("restart");
  yield* codex.settle(user.answered("restart"), "`restart` was not answered");
  yield* codex.passed(user, "restart", ["restart"]);

  yield* codex.passed(user, "edited", [], yield* codex.edited(user));
});

export const answeringCodex = Effect.fn("journey.codex.answering")(function* (
  browser: Playwright.Browser | null,
  sandbox: boolean,
) {
  const codexPath = yield* requireValue(
    Bun.which("codex"),
    "cannot find the `codex` executable on PATH",
  );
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
      return cleanEnv(
        {
          XDG_STATE_HOME: paths.state,
          CODEX_HOME: home,
          LEAF_PREVIEWS_ROOT: paths.work,
        },
        { payload: paths.root },
      );
    }),
  );

  yield* installCodexPlugin(
    executable,
    place.payload,
    place.work,
    place.env,
    path.join(place.evidence, "stderr.txt"),
  );
  const { endpoint } = yield* privateAppServer(executable, {
    cwd: place.work,
    env: place.env,
    extendEnv: false,
  }).pipe(Effect.mapError(asUserError));
  const connection = yield* connectAppServer(endpoint).pipe(
    Effect.mapError(asUserError),
  );
  const task = makeCodexTask(connection);
  yield* task.handshake;

  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      fsSync.writeFileSync(
        path.join(place.evidence, "hooks.json"),
        JSON.stringify(task.hooks, null, 2),
      );
      yield* killAdapters(executable);
    }),
  );

  const settings = {
    cwd: place.work,
    approvalPolicy: "never",
    sandbox: sandbox ? "workspace-write" : "danger-full-access",
  };
  yield* trustPluginHooks(task, settings.cwd);
  const { thread } = yield* task.request("thread/start", settings);
  task.thread = String(asRecord(thread)["id"]);
  const codex = makeCodex(task, place);
  const user = yield* withUserAt(browser, place, codex);
  yield* checkFlag(
    (yield* adapters(executable)).length > 0,
    "the adapter did not use this journey's Codex",
  );
  const ranThroughMcp = (yield* codex.records).some((record) =>
    record.message?.content.some(({ name }) => name === "mcp__leaf__run"),
  );
  yield* checkFlag(
    !sandbox || ranThroughMcp,
    "the sandboxed task ran no `leaf` command through the plugin's MCP server",
  );
  return [
    user,
    runSteps(codex, user, place, executable, settings),
  ] satisfies AnsweringTarget;
});
