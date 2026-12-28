/**
 * A real Codex task on a private App Server, for `leaf-dev journey` and the evals: the
 * terminal its user types into (`makeCodexTask`), Leaf's hooks and queue around it, and
 * an eval's isolated live session of it (`codexChild`).
 *
 * The App Server owns the task's threads and turns, and its notifications are the only
 * record read of them. Two readings share the tool calls and messages (`itemRecord`):
 * `phaseRecord` times a reply for `reply-phases.ts`, and `evalRecords` writes the trace
 * an eval grades (`traces.ts`).
 */
import * as fsSync from "node:fs";
import * as path from "node:path";
import type { BunServices } from "@effect/platform-bun";
import { Duration, Effect, Queue } from "effect";
import type { CliError } from "effect/cli";
import {
  appServerHandshake,
  appServerRequest,
  connectAppServer,
  type JsonRpcMessage,
  privateAppServer,
} from "../../../../server/agents/app-server.ts";
import { formatLocalIsoFromMs } from "../../../../server/platform/refusals.ts";
import { shellQuote } from "../../../../server/platform/util.ts";
import type { WebSocketConnection } from "../../../../server/platform/websocket.ts";
import { asUserError, checkFlag } from "../errors.ts";
import {
  asRecord,
  type ChildOptions,
  type JsonRecord,
  type LiveChild,
  liveRecords,
  makeCommands,
  nativeRecords,
  nowMs,
} from "./child.ts";
import { armEnvironment } from "./environment.ts";
import {
  authoringSandboxInstructions,
  childHome,
  codexHome,
  codexProgram,
  installCodexPlugin,
  privateProgram,
  privateTemporary,
} from "./sandbox.ts";
import type { TraceBlock, TraceRecord } from "./traces.ts";

// ============================================================================
// Notifications, and the records they become
// ============================================================================

const USAGE_KEYS = [
  "inputTokens",
  "cachedInputTokens",
  "cacheWriteInputTokens",
  "outputTokens",
] as const;
type UsageCounts = Readonly<Partial<Record<(typeof USAGE_KEYS)[number], number>>>;

/** What is read of an App Server notification's `params`. */
interface NotificationParams {
  readonly threadId?: string;
  readonly turnId?: string;
  readonly turn?: {
    readonly id: string;
    readonly status?: string;
    readonly error?: unknown;
  };
  readonly itemId?: string;
  readonly delta?: string;
  readonly item?: CodexItem;
  readonly run?: {
    readonly threadId?: string;
    readonly eventName?: string;
    readonly status?: string;
    readonly durationMs?: number;
    readonly entries?: ReadonlyArray<{ readonly text?: string }>;
  };
  readonly tokenUsage?: { readonly last?: UsageCounts; readonly total?: UsageCounts };
}

interface CodexItem {
  readonly id: string;
  readonly type: string;
  readonly status?: string;
  readonly name?: string;
  readonly phase?: string;
  readonly text?: string;
  readonly content?: ReadonlyArray<TraceBlock>;
  readonly output?: unknown;
  readonly command?: string;
  readonly aggregatedOutput?: string | null;
  readonly exitCode?: number | null;
  readonly receiverThreadIds?: unknown;
  readonly server?: string;
  readonly tool?: string;
  readonly arguments?: unknown;
  readonly result?: { readonly content?: unknown } | null;
  readonly error?: unknown;
  readonly prompt?: unknown;
  readonly agentsStates?: unknown;
  readonly changes?: unknown;
}

interface CodexMessage {
  readonly method: unknown;
  readonly params: NotificationParams;
}

/** A tool item's record: the call as it starts, and its result as it ends. */
const toolRecord = (
  item: CodexItem,
  started: boolean,
  name: string,
  input: JsonRecord,
  content: unknown,
  failed = false,
): TraceRecord =>
  started
    ? {
        type: "assistant",
        message: { content: [{ type: "tool_use", id: item.id, name, input }] },
      }
    : {
        type: "user",
        message: {
          content: [
            {
              type: "tool_result",
              tool_use_id: item.id,
              content,
              is_error: failed || (item.status ?? "completed") !== "completed",
            },
          ],
        },
      };

const itemRecord = (item: CodexItem, started: boolean): TraceRecord | undefined => {
  switch (item.type) {
    case "collabAgentToolCall":
      return toolRecord(
        item,
        started,
        item.tool ?? "",
        { prompt: item.prompt, receivers: item.receiverThreadIds },
        JSON.stringify(item.agentsStates),
      );
    case "commandExecution":
      return toolRecord(
        item,
        started,
        "Bash",
        { command: item.command },
        item.aggregatedOutput ?? "",
        item.exitCode !== 0,
      );
    case "mcpToolCall":
      return toolRecord(
        item,
        started,
        `mcp__${item.server}__${item.tool}`,
        asRecord(item.arguments),
        item.result?.content ?? JSON.stringify(item.result ?? item.error),
      );
    case "fileChange":
      return toolRecord(
        item,
        started,
        "ApplyPatch",
        { changes: item.changes },
        JSON.stringify(item.changes),
      );
  }
  if (started) return undefined;
  switch (item.type) {
    // Codex reports that a subagent worked and which one, never its private brief.
    case "subAgentActivity":
      return item as unknown as TraceRecord;
    case "functionCallOutput":
      return {
        type: "user",
        message: {
          content: [
            {
              type: "tool_result",
              tool_use_id: item.id,
              tool_name: item.name ?? "",
              content: item.output,
            },
          ],
        },
      };
    case "userMessage":
      return { type: "user", message: { content: item.content ?? [] } };
    case "agentMessage":
      return {
        type: "assistant",
        message: { content: [{ type: "text", text: item.text ?? "" }] },
      };
    case "contextCompaction":
      return { type: "compacted" };
  }
  return undefined;
};

const hookOutput = (run: NotificationParams["run"]): string =>
  (run?.entries ?? []).map(({ text }) => text ?? "").join("\n");

/** What `reply-phases.ts` times a reply by. */
const phaseRecord = ({ method, params }: CodexMessage): TraceRecord | undefined => {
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
        output: hookOutput(params.run),
      };
    case "item/started":
    case "item/completed":
      return itemRecord(params.item!, method === "item/started");
  }
  return undefined;
};

// ============================================================================
// The task's terminal
// ============================================================================

export type CodexTask = ReturnType<typeof makeCodexTask>;

/**
 * A task on the App Server at `connection`, and what the server has said of it. The
 * connection hears every turn the task runs, the ones Leaf's adapter starts included.
 * `observe` takes each message, and whether it is of this task.
 */
export const makeCodexTask = (
  connection: WebSocketConnection,
  observe?: (message: CodexMessage, own: boolean) => void,
) => {
  let nextId = 0;
  const task = {
    /** The task's thread, once it has started. */
    thread: "",
    /** Checks to run as a turn's final answer arrives. */
    onFinal: Effect.void as Effect.Effect<
      void,
      CliError.UserError,
      BunServices.BunServices
    >,
  };
  const started: Array<string> = [];
  const running = new Set<string>();
  const finalAnswers = new Set<string>();
  const commands = makeCommands();
  const hooks: Array<JsonRpcMessage> = [];
  const trace: Array<TraceRecord> = [];

  const hear = (message: JsonRpcMessage): void => {
    const { method } = message;
    const params = (message["params"] ?? {}) as NotificationParams;
    const source = params.threadId ?? params.run?.threadId;
    const own = !task.thread || !source || source === task.thread;
    observe?.({ ...message, method, params }, own);
    if (!own) return;
    const record = task.thread ? phaseRecord({ method, params }) : undefined;
    if (record !== undefined) {
      trace.push({ ...record, received_at: formatLocalIsoFromMs(nowMs()) });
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
    /** Type one user turn, whose final answer holds to `outputSchema` if given. */
    say: (text: string, outputSchema?: JsonRecord) =>
      startTurn({
        input: [{ type: "text", text }],
        ...(outputSchema === undefined ? {} : { outputSchema }),
      }),
  });
};

/** Trust the installed Leaf plugin's hooks, which Codex otherwise lists and never runs. */
export const trustPluginHooks = Effect.fn("codex.trustPluginHooks")(function* (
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

/**
 * A `codex` under `root` that sends `codex queue` to the first App Server it starts, as
 * the desktop app's chats take their queue. A later server, such as the one that titles a
 * thread, leaves the route alone. The endpoint is in a file rather than the environment,
 * since Codex gives a plugin's MCP server only the variables the plugin names. Calling
 * this again for the same `root` routes to the next server started.
 */
export const queueToServer = (root: string, executable: string): string => {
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
  return wrapper;
};

// ============================================================================
// An eval's live session
// ============================================================================

/** The eval trace of one task: what each message becomes, with each turn's usage. */
export const makeCodexTrace = (model: string, schema?: JsonRecord) => {
  let final = "";
  let started = nowMs();
  let baseline: Record<string, number> | null = null;
  let usage: Record<string, number> | null = null;

  /** App Server counts the whole thread's tokens, so a turn's are what it adds to the
   *  total that stood before its first response. */
  const count = ({
    last = {},
    total = {},
  }: NonNullable<NotificationParams["tokenUsage"]>) => {
    baseline ??= Object.fromEntries(
      USAGE_KEYS.map((key) => [key, (total[key] ?? 0) - (last[key] ?? 0)]),
    );
    const before = baseline;
    usage = Object.fromEntries(
      USAGE_KEYS.map((key) => [key, Math.max(0, (total[key] ?? 0) - before[key]!)]),
    );
  };

  const turnUsage = () => {
    if (usage === null) return {};
    const read = usage["inputTokens"]!;
    const cached = Math.min(usage["cachedInputTokens"]!, read);
    const written = Math.min(usage["cacheWriteInputTokens"]!, read - cached);
    return {
      usage: {
        input_tokens: read - cached - written,
        cache_read_input_tokens: cached,
        cache_creation_input_tokens: written,
        output_tokens: usage["outputTokens"]!,
      },
    };
  };

  return (
    { method, params }: CodexMessage,
    session: string,
  ): TraceRecord | undefined => {
    const { turn, item } = params;
    switch (method) {
      case "turn/started":
        final = "";
        baseline = usage = null;
        started = nowMs();
        return { type: "turn_started", session_id: session, turn_id: turn!.id };
      case "thread/tokenUsage/updated":
        count(params.tokenUsage!);
        return undefined;
      case "item/commandExecution/outputDelta":
        return {
          type: "tool_output",
          tool_use_id: params.itemId,
          turn_id: params.turnId,
          output: params.delta,
        };
      case "item/started":
      case "item/completed":
        if (
          method === "item/completed" &&
          item!.type === "agentMessage" &&
          item!.phase === "final_answer"
        ) {
          final = item!.text ?? "";
        }
        return itemRecord(item!, method === "item/started");
      case "hook/completed":
        return {
          type: "system",
          subtype: "hook_response",
          hook_event: params.run?.eventName,
          hook_status: params.run?.status,
          output: hookOutput(params.run),
        };
      case "turn/completed": {
        let is_error = turn!.status !== "completed";
        let error: unknown = turn!.error ?? null;
        let structured:
          | { readonly structured_output: unknown }
          | Record<string, never> = {};
        if (schema !== undefined && !is_error) {
          try {
            structured = { structured_output: JSON.parse(final) as unknown };
          } catch (cause) {
            is_error = true;
            error = `invalid structured output: ${cause instanceof Error ? cause.message : String(cause)}`;
          }
        }
        return {
          type: "result",
          session_id: session,
          turn_id: turn!.id,
          is_error,
          result: final,
          error,
          model,
          num_turns: 1,
          duration_ms: nowMs() - started,
          ...turnUsage(),
          ...structured,
        };
      }
    }
    return undefined;
  };
};

const EVAL_CONFIG = `model_reasoning_effort = "medium"
web_search = "disabled"
[features]
memories = false
multi_agent = true
apps = false
`;

/**
 * An isolated Codex session on an App Server of its own, whose thread stays under the
 * child's home for a later child to resume. Closing it lets a running turn finish.
 */
export const codexChild = Effect.fn("codex.child")(function* (options: ChildOptions) {
  const { cwd, model, payload, resume, schema, stderr } = options;
  const home = childHome(cwd);
  const configHome = path.join(home, ".codex");
  if (!fsSync.existsSync(configHome)) yield* codexHome(configHome, EVAL_CONFIG);
  fsSync.writeFileSync(stderr, "");
  const native = nativeRecords(stderr, "codex");
  fsSync.writeFileSync(native, "");

  const executable = yield* codexProgram;
  const isolated = yield* privateProgram(
    executable,
    home,
    [cwd, ...(options.dirs ?? [])],
    options.hidden,
  );
  const program = queueToServer(home, isolated);
  const env = armEnvironment({
    HOME: home,
    CODEX_HOME: configHome,
    ...privateTemporary(cwd),
    ...options.env,
  });
  const onPath = (directory: string) => {
    env["PATH"] = `${directory}${path.delimiter}${env["PATH"]}`;
  };
  onPath(path.dirname(program));
  if (payload !== undefined) {
    // Serve through the hooks' own copy of the plugin: started from another, Leaf's
    // adapter would hand over to that copy while the turn is trying to finish.
    const installed = yield* installCodexPlugin(executable, payload, cwd, env, stderr);
    onPath(path.join(installed, "bin"));
  }

  const { endpoint } = yield* privateAppServer(program, {
    cwd,
    env,
    extendEnv: false,
  }).pipe(Effect.mapError(asUserError));
  const connection = yield* connectAppServer(endpoint).pipe(
    Effect.mapError(asUserError),
  );
  const live = yield* liveRecords("codex", options);
  const read = makeCodexTrace(model, schema);
  const task = makeCodexTask(connection, (message, own) => {
    fsSync.appendFileSync(native, `${JSON.stringify(message)}\n`);
    const record = own ? read(message, task.thread) : undefined;
    if (record !== undefined) live.emit(record);
  });
  yield* task.handshake;
  if (payload !== undefined) yield* trustPluginHooks(task, cwd);
  const { thread } = yield* task.request(
    resume === undefined ? "thread/start" : "thread/resume",
    {
      cwd,
      approvalPolicy: "never",
      sandbox: "danger-full-access",
      model,
      ...(resume === undefined ? {} : { threadId: resume }),
      ...(isolated === executable
        ? {}
        : { developerInstructions: authoringSandboxInstructions(cwd) }),
    },
  );
  task.thread = String(asRecord(thread)["id"]);

  // One fiber owns the connection, so it starts the turns that `send` asks for.
  const outbox = yield* Queue.unbounded<string>();
  let closing = false;
  yield* live.run(
    Effect.gen(function* () {
      yield* task.say(options.prompt, schema);
      while (!closing || task.running.size > 0) {
        for (const text of yield* Queue.clear(outbox)) yield* task.say(text);
        yield* task.receive(0.5);
      }
    }),
  );
  return {
    records: live.records,
    send: (text) => Queue.offer(outbox, text).pipe(Effect.asVoid),
    close: Effect.sync(() => {
      closing = true;
    }),
    nativeSessions: path.join(configHome, "sessions"),
  } satisfies LiveChild;
});
