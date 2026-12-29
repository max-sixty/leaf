/**
 * Antigravity's CLI (`agy`), for `leaf-dev journey` and the evals.
 *
 * One turn runs over `agy --input-format stream-json` (`antigravityTurn`), which takes the
 * prompt on stdin, so evidence of any size reaches it, and answers to a JSON Schema. A
 * live session runs over `agy acp` (`openAcp`), which reports both the turns its client
 * prompts and the ones Leaf's page server wakes. An eval's own live session is in
 * `antigravity-session.ts`.
 *
 * Runs under Node as well as Bun (`errors.ts` says why).
 */
import * as fsSync from "node:fs";
import * as path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { Effect, Option, Stream } from "effect";
import {
  formatLocalIsoFromMs,
  localNowIso,
} from "../../../../server/platform/refusals.ts";
import { shellQuote } from "../../../../server/platform/util.ts";
import { checkFlag, requireValue } from "../errors.ts";
import { resolvePath } from "../paths.ts";
import {
  asRecord,
  type ChildOptions,
  type JsonRecord,
  nativeRecords,
  nowMs,
  spawnJsonLinesChild,
} from "./child.ts";
import { armEnvironment, scrubApiKeys } from "./environment.ts";
import type { TokenUsage } from "./models.ts";
import {
  antigravityPlugin,
  antigravityProgram,
  authoringSandboxInstructions,
  childHome,
  installAntigravityPlugin,
  keychainHome,
  privateProgram,
  privateTemporary,
} from "./sandbox.ts";
import type { Trace, TraceRecord } from "./traces.ts";

// ============================================================================
// Records
// ============================================================================

/** A tool call in the trace's form. A shell call is `Bash` with its line in `command`, as
 *  Claude Code's is, so that a grader reads every harness's commands one way. */
export const toolCall = (id: string, name: string, input: JsonRecord): TraceRecord => {
  const shell = name === "run_command";
  const command = input["command"] ?? input["CommandLine"];
  return {
    type: "assistant",
    message: {
      content: [
        {
          type: "tool_use",
          id,
          name: shell ? "Bash" : name,
          input: shell && command !== undefined ? { ...input, command } : input,
        },
      ],
    },
  };
};

const toolResult = (
  tool_use_id: string,
  content: string,
  is_error: boolean,
): TraceRecord => ({
  type: "user",
  message: { content: [{ type: "tool_result", tool_use_id, content, is_error }] },
});

export const reply = (text: string): TraceRecord => ({
  type: "assistant",
  message: { content: [{ type: "text", text }] },
});

/** The token counts `source` reports under these names, or nothing where it leaves out
 *  what the turn read or wrote. */
export const usageOf = (
  source: unknown,
  [input, cached, written, output]: readonly [string, string, string, string],
): { readonly usage?: Required<Omit<TokenUsage, "cache_creation">> } => {
  const usage = asRecord(source);
  if (usage[input] == null || usage[output] == null) return {};
  return {
    usage: {
      input_tokens: Number(usage[input]),
      cache_read_input_tokens: Number(usage[cached] ?? 0),
      cache_creation_input_tokens: Number(usage[written] ?? 0),
      output_tokens: Number(usage[output]),
    },
  };
};

const STREAM_USAGE = [
  "input_tokens",
  "cache_read_tokens",
  "cache_write_tokens",
  "output_tokens",
] as const;

/**
 * What each stream-json event becomes in the trace. The turn's result is its last
 * completed reply, since `agy` joins every reply of the turn into its `response`.
 */
export const makeStreamTrace = (model: string) => {
  const chunks = new Map<number, string>();
  let last = "";

  const step = (update: JsonRecord): TraceRecord | undefined => {
    const index = Number(update["step_index"] ?? 0);
    const state = update["state"];
    if (update["step_type"] === "tool") {
      const info = asRecord(update["tool_info"]);
      const id = `step-${index}`;
      if (state === "ACTIVE") {
        const name = String(update["tool_name"] || info["name"] || "tool");
        return toolCall(id, name, asRecord(info["parameters"]));
      }
      if (state !== "DONE" && state !== "ERROR") return undefined;
      const { error } = info;
      const output =
        info["output"] ??
        asRecord(error)["message"] ??
        (error === undefined || error === null ? "" : JSON.stringify(error));
      return toolResult(id, String(output), state === "ERROR");
    }
    if (update["step_type"] !== "agent_response") return undefined;
    const delta = update["text_delta"];
    const text = `${chunks.get(index) ?? ""}${typeof delta === "string" ? delta : ""}`;
    chunks.set(index, text);
    if (state !== "DONE") return undefined;
    chunks.delete(index);
    if (!text) return undefined;
    last = text;
    return reply(text);
  };

  return (event: JsonRecord): TraceRecord | undefined => {
    if (event["event"] === "step_update") return step(asRecord(event["step_update"]));
    if (event["event"] !== "result") return undefined;
    const result = asRecord(event["result"]);
    return {
      type: "result",
      session_id: String(result["conversation_id"] ?? ""),
      is_error: result["status"] !== "SUCCESS",
      result: last || String(result["response"] ?? ""),
      error: result["error"] ?? null,
      num_turns: Number(result["num_turns"] || 1),
      duration_ms: Math.trunc(Number(result["duration_seconds"] ?? 0) * 1000),
      model: String(result["model"] || model),
      ...usageOf(result["usage"], STREAM_USAGE),
      ...(result["structured_output"] == null
        ? {}
        : { structured_output: result["structured_output"] }),
    };
  };
};

/** One ACP `session/update`, or `null` for any other message. */
export const acpUpdate = (message: JsonRecord) => {
  if (message["method"] !== "session/update") return null;
  const update = asRecord(asRecord(message["params"])["update"]);
  const input = asRecord(update["rawInput"]);
  const { status } = update;
  return {
    kind: update["sessionUpdate"],
    callId: String(update["toolCallId"]),
    name: String(update["title"] || update["name"] || update["kind"] || "tool"),
    input,
    command: input["CommandLine"] ?? input["command"],
    ended: status === "completed" || status === "failed",
    failed: status === "failed",
    text: asRecord(update["content"])["text"],
    update,
  };
};

/** A finished ACP tool call's output, and whether the call failed. */
export const acpResult = ({
  callId,
  failed,
  update,
}: NonNullable<ReturnType<typeof acpUpdate>>): TraceRecord => {
  const raw = update["rawOutput"];
  const { exit_code: code, output } = asRecord(raw);
  const shown = (Array.isArray(update["content"]) ? update["content"] : []).flatMap(
    (part) => {
      const { text } = asRecord(asRecord(asRecord(part)["content"]));
      return typeof text === "string" ? [text] : [];
    },
  );
  const content =
    typeof output === "string"
      ? output
      : shown.length > 0
        ? shown.join("\n")
        : raw == null
          ? ""
          : JSON.stringify(raw);
  return toolResult(callId, content, failed || (code ?? 0) !== 0);
};

// ============================================================================
// Isolated home
// ============================================================================

interface Runtime {
  readonly cwd: string;
  readonly dirs?: ReadonlyArray<string> | undefined;
  readonly env?: Readonly<Record<string, string>> | undefined;
  readonly stderr: string;
}

/** The isolated `agy` of the child working in `cwd`, and its environment. */
const antigravityRuntime = Effect.fnUntraced(function* ({
  cwd,
  dirs = [],
  env = {},
  stderr,
}: Runtime) {
  const home = keychainHome(childHome(cwd));
  const executable = yield* antigravityProgram;
  fsSync.writeFileSync(stderr, "");
  return {
    home,
    executable,
    launcher: yield* privateProgram(executable, home, [cwd, ...dirs]),
    env: scrubApiKeys(armEnvironment({ HOME: home, ...privateTemporary(cwd), ...env })),
  };
});

/** `antigravityRuntime` for an author: told of its sandbox, with `payload` installed. */
export const authorRuntime = Effect.fnUntraced(function* (
  options: Runtime & { readonly payload?: string | undefined },
) {
  const { cwd, payload, stderr } = options;
  const runtime = yield* antigravityRuntime(options);
  const { home, executable, env } = runtime;
  const rules = path.join(home, ".gemini", "config", "rules", "eval-context.md");
  fsSync.rmSync(rules, { force: true });
  if (runtime.launcher !== executable) {
    fsSync.mkdirSync(path.dirname(rules), { recursive: true });
    fsSync.writeFileSync(
      rules,
      "---\ntrigger: always_on\ndescription: Eval environment instructions\n---\n\n" +
        authoringSandboxInstructions(cwd),
    );
  }
  if (payload === undefined) return runtime;
  const installed = antigravityPlugin(home);
  if (!fsSync.existsSync(installed)) {
    yield* installAntigravityPlugin(executable, payload, { cwd, env, logPath: stderr });
  }
  // Serve through the copy whose hooks run.
  const PATH = `${path.join(installed, "bin")}${path.delimiter}${env["PATH"]}`;
  return { ...runtime, env: { ...env, PATH } };
});

export const addDirs = (dirs: ReadonlyArray<string> = []): ReadonlyArray<string> =>
  dirs.flatMap((directory) => ["--add-dir", directory]);

// ============================================================================
// One turn over stream-json
// ============================================================================

type AntigravityTurnOptions = Omit<ChildOptions, "timedOut">;

/** Run one turn of `launcher`. A turn cut off at `limit` has a `null` exit code, and the
 *  trace it had reached. `observe` takes each record as it comes. */
const streamTurn = Effect.fnUntraced(function* (
  { launcher, env }: Effect.Success<ReturnType<typeof antigravityRuntime>>,
  { cwd, prompt, model, schema, dirs, stderr, limit }: AntigravityTurnOptions,
  args: ReadonlyArray<string>,
  observe: (record: TraceRecord) => void = () => undefined,
) {
  const rawPath = nativeRecords(stderr, "agy");
  fsSync.writeFileSync(rawPath, "");
  const trace: Array<TraceRecord> = [];
  const read = makeStreamTrace(model);
  const child = yield* spawnJsonLinesChild(
    launcher,
    [
      ...["--model", model],
      ...args,
      ...(schema === undefined ? [] : ["--json-schema", JSON.stringify(schema)]),
      ...["--input-format", "stream-json", "--output-format", "stream-json"],
      ...addDirs(dirs),
    ],
    { cwd, env, stderrPath: stderr, rawPath },
  );
  yield* child.send({ event: "user", message: { content: prompt } });
  yield* child.closeStdin;
  const exitCode = yield* child.records.pipe(
    Stream.runForEach((event) =>
      Effect.sync(() => {
        const record = read(event);
        if (record === undefined) return;
        const received_at = formatLocalIsoFromMs(nowMs());
        const stamped = { ...record, harness: "antigravity", received_at };
        trace.push(stamped);
        observe(stamped);
      }),
    ),
    Effect.andThen(child.exitStatus),
    Effect.timeoutOption(limit),
  );
  return {
    trace: trace as Trace,
    exitCode: Option.getOrNull(exitCode),
    stderr: yield* child.stderr,
  };
}, Effect.scoped);

/** Run one turn of an isolated author, which may use every tool. */
export const antigravityTurn = Effect.fn("antigravity.turn")(function* (
  options: AntigravityTurnOptions,
  observe?: (record: TraceRecord) => void,
) {
  const { resume } = options;
  return yield* streamTurn(
    yield* authorRuntime(options),
    options,
    [
      "--dangerously-skip-permissions",
      ...(resume === undefined ? [] : ["--conversation", resume]),
    ],
    observe,
  );
});

// `agy` cuts a message off near 190 KiB.
const INLINE_PROMPT_BYTES = 150_000;

/** `prompt`, or where it is too long to send, a pointer to a file in a directory of its
 *  own under `work` that holds it. */
export const stagePrompt = (prompt: string, work: string) => {
  if (Buffer.byteLength(prompt) <= INLINE_PROMPT_BYTES) {
    return { prompt, directory: null };
  }
  const directory = path.join(resolvePath(work), "prompt");
  fsSync.mkdirSync(directory);
  const file = path.join(directory, "prompt.txt");
  fsSync.writeFileSync(file, prompt);
  return {
    prompt:
      `The grading prompt is too long to send inline. Read \`${file}\` to its end, ` +
      "paging it by `ByteOffset` (each read returns at most 46,080 bytes, so once the " +
      "first read gives its size you can request the remaining pages in parallel), and " +
      "follow it as if it had been sent here.",
    directory,
  };
};

/** The `--settings` that leave a judge only `read_file`, and that only in `directories`. */
export const judgeSettings = (directories: ReadonlyArray<string>) => ({
  agentMode: "",
  permissions: {
    deny: [
      "command(*)",
      "write_file(*)",
      "read_url(*)",
      "execute_url(*)",
      "mcp(*)",
      ...(directories.length === 0 ? ["read_file(*)"] : []),
    ],
    ...(directories.length === 0
      ? {}
      : { allow: directories.map((directory) => `read_file(${directory})`) }),
  },
});

/** Install `tool-gate.mjs` in an Antigravity home, run by the runtime running this. */
export const writeToolGate = (
  home: string,
  directories: ReadonlyArray<string>,
): string => {
  const config = path.join(home, ".gemini", "config");
  fsSync.mkdirSync(config, { recursive: true });
  const gate = path.join(config, "tool-gate.mjs");
  fsSync.copyFileSync(fileURLToPath(new URL("tool-gate.mjs", import.meta.url)), gate);
  const command = [process.execPath, gate, ...directories].map(shellQuote).join(" ");
  fsSync.writeFileSync(
    path.join(config, "hooks.json"),
    JSON.stringify({
      "judge-gate": {
        PreToolUse: [{ matcher: ".*", hooks: [{ type: "command", command }] }],
      },
    }),
  );
  return command;
};

/** Put one question to an isolated judge that can only read the files in `evidence`. */
export const antigravityJudgment = Effect.fn("antigravity.judgment")(function* (
  options: Omit<AntigravityTurnOptions, "dirs"> & { readonly evidence: string | null },
) {
  const { cwd, evidence } = options;
  const { prompt, directory } = stagePrompt(options.prompt, cwd);
  const dirs = evidence === null ? [] : [resolvePath(evidence)];
  const readable = directory === null ? dirs : [...dirs, directory];
  const runtime = yield* antigravityRuntime({ ...options, dirs });
  writeToolGate(runtime.home, readable);
  return yield* streamTurn(runtime, { ...options, prompt, dirs }, [
    "--disable-slash-commands",
    "--settings",
    JSON.stringify(judgeSettings(readable)),
  ]);
});

// ============================================================================
// Live sessions over ACP
// ============================================================================

export type AcpSession = Effect.Success<ReturnType<typeof openAcp>>;

/** Start `agy acp` and open a session on it, new or the one `resume` names. */
export const openAcp = Effect.fn("antigravity.openAcp")(function* (
  executable: string,
  {
    args = [],
    resume,
    model,
    ...child
  }: {
    readonly args?: ReadonlyArray<string>;
    readonly resume?: string | undefined;
    readonly model?: string;
  } & Parameters<typeof spawnJsonLinesChild>[2],
) {
  const { send, receive, request, terminate } = yield* spawnJsonLinesChild(
    executable,
    ["acp", "--dangerously-skip-permissions", ...args],
    child,
  );
  const { cwd } = child;
  let nextId = 1;
  const call = Effect.fnUntraced(function* (method: string, params: JsonRecord) {
    const id = nextId++;
    const answer = yield* request(
      { jsonrpc: "2.0", id, method, params },
      (message) => message["id"] === id,
    );
    yield* checkFlag(
      !("error" in answer),
      `agy acp refused \`${method}\`: ${JSON.stringify(answer["error"])}`,
    );
    return asRecord(answer["result"]);
  });

  yield* call("initialize", { protocolVersion: 1, clientCapabilities: {} });
  let session = resume;
  if (session === undefined) {
    const created = yield* call("session/new", { cwd, mcpServers: [] });
    session = String(
      yield* requireValue(created["sessionId"], "agy acp returned no sessionId"),
    );
  } else {
    yield* call("session/resume", { sessionId: session, cwd });
  }
  if (model !== undefined) {
    yield* call("session/set_model", { sessionId: session, modelId: model });
  }
  const sessionId = session;
  return {
    session: sessionId,
    receive,
    terminate,
    /** Send a turn's prompt, and return the id its closing response carries. `began` runs
     *  before the prompt is sent. */
    prompt: Effect.fnUntraced(function* (
      text: string,
      began: (id: number, at: string) => void,
    ) {
      const id = nextId++;
      began(id, yield* localNowIso);
      yield* send({
        jsonrpc: "2.0",
        id,
        method: "session/prompt",
        params: { sessionId, prompt: [{ type: "text", text }] },
      });
    }),
  };
});

export const ACP_USAGE = [
  "inputTokens",
  "cachedReadTokens",
  "cachedWriteTokens",
  "outputTokens",
] as const;

/** The usage of the model responses in part of a session's `transcript_full.jsonl`. */
export const transcriptUsage = (lines: string) => {
  const responses = lines.split("\n").flatMap((line) => {
    try {
      const entry = asRecord(JSON.parse(line));
      const { usage } = usageOf(entry, STREAM_USAGE);
      return entry["type"] === "PLANNER_RESPONSE" && usage !== undefined ? [usage] : [];
    } catch {
      return [];
    }
  });
  if (responses.length === 0) return {};
  const total = { ...responses[0]! };
  for (const response of responses.slice(1)) {
    for (const key of Object.keys(total) as Array<keyof typeof total>) {
      total[key] = total[key]! + response[key]!;
    }
  }
  return { usage: total };
};
