/**
 * Unified table-driven Effect `Inference` service covering all harness
 * inference transports (`claude-completion`, `pi-completion`, `app-server`,
 * `antigravity`, `t3-code`) plus widget LLM endpoint validation.
 */
import {
  Clock,
  Context,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Predicate,
} from "effect";
import { ChildProcessSpawner } from "effect/process";
import { runCommandCapture } from "../../platform/detached";
import { errorMessage } from "../../platform/refusals";
import { elapsedMs, parseJsonObject } from "../../platform/util";
import { findExecutable } from "../../platform/which";
import {
  checkSchema,
  type JsonSchemaObject,
  unresolvedSchemaReference,
} from "../../source/schema";
import {
  appServerHandshake,
  appServerRequest,
  connectAppServer,
  followTurn,
  type JsonRpcMessage,
  privateAppServer,
} from "../app-server";
import { Claims } from "../claims";
import { COMPLETION_GRACE_SECONDS, Completions } from "../completions";
import { Harnesses, type HarnessInstance } from "../harnesses/index";
import { type InferenceTransport, SCRUBBED_IDENTITY_OVERLAY } from "../harnesses/types";
import {
  ANTIGRAVITY_AGENT,
  ANTIGRAVITY_AGENT_HEAD,
  ANTIGRAVITY_AGENT_SINCE,
  ANTIGRAVITY_MODEL,
  answering,
  CLAUDE_CODE_MAX_TOKENS,
  CLAUDE_CODE_MODEL,
  CODEX_CONFIG,
  CODEX_EFFORT,
  CODEX_SERVER_ARGUMENTS,
  INFERENCE_TIMEOUT,
  InferenceError,
  type InferenceRequest,
  type InferenceResult,
  isCodexRateLimited,
  MAX_LLM_INPUT_BYTES,
  parseAndValidateAnswer,
  RateLimitedError,
  validateAnswer,
} from "./types";
import { CODEX_MODEL } from "./codex-model";

export * from "./types";
export * from "./codex-model";

const utf8Encoder = new TextEncoder();
const STDERR_HEAD = 180;
const STDERR_TAIL = 120;
const ALLOWED_LLM_KEYS = new Set(["input", "instructions", "schema"]);

const clipStderr = (stderr: string): string => {
  const text = stderr.trim();
  if (text.length <= STDERR_HEAD + STDERR_TAIL) return text;
  return `${text.slice(0, STDERR_HEAD)} … ${text.slice(-STDERR_TAIL)}`;
};

const parseVersionTuple = (
  text: string,
): readonly [number, number, number] | undefined => {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(text.trim());
  if (match === null) return undefined;
  return [Number(match[1]), Number(match[2]), Number(match[3])] as const;
};

const versionAtLeast = (
  actual: readonly [number, number, number],
  min: readonly [number, number, number],
): boolean =>
  actual[0] !== min[0]
    ? actual[0] > min[0]
    : actual[1] !== min[1]
      ? actual[1] > min[1]
      : actual[2] >= min[2];

interface CompletionProfile {
  readonly host: string;
  readonly model?: string | undefined;
  readonly maxTokens?: number | undefined;
  readonly inputKeys: readonly [string, string, string];
  readonly outputKey: string;
}

const CLAUDE_COMPLETION_PROFILE: CompletionProfile = {
  host: "Claude Code",
  model: CLAUDE_CODE_MODEL,
  maxTokens: CLAUDE_CODE_MAX_TOKENS,
  inputKeys: ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"],
  outputKey: "output_tokens",
};

const PI_COMPLETION_PROFILE: CompletionProfile = {
  host: "Pi",
  inputKeys: ["input", "cacheRead", "cacheWrite"],
  outputKey: "output",
};

const validateLlmSchema = (schema: JsonSchemaObject): string | undefined => {
  try {
    checkSchema(schema);
    const ref = unresolvedSchemaReference(schema);
    if (ref !== null) {
      return `LLM schema has an unresolved reference: ${ref}`;
    }
    return undefined;
  } catch (error) {
    return `Invalid LLM schema: ${errorMessage(error)}`;
  }
};

const asInferenceError = (error: unknown): InferenceError | RateLimitedError =>
  error instanceof InferenceError || error instanceof RateLimitedError
    ? error
    : new InferenceError({ reason: errorMessage(error) });

const UNCLAIMED_LLM_REASON =
  "LLM access needs a page claimed by Codex, Claude Code, Pi, Antigravity or T3 Code.";
const CLAUDE_CLI_DEFAULT_SYSTEM = "Answer the request as JSON matching the schema.";
const CLAUDE_CLI_SCRUB_ENV: Readonly<Record<string, undefined>> = {
  ...SCRUBBED_IDENTITY_OVERLAY,
  CLAUDECODE: undefined,
  CLAUDE_CODE_ENTRYPOINT: undefined,
  CLAUDE_CODE_SSE_PORT: undefined,
};

const claudeCliWireSchema = (
  schema: JsonSchemaObject,
): { readonly schema: JsonSchemaObject; readonly wrapped: boolean } => {
  // Claude CLI enforces `--json-schema` via a synthetic tool whose top-level
  // `input_schema` must be an object; wrap non-object schemas in `{ answer }`.
  if (schema["type"] === "object") return { schema, wrapped: false };
  const { $schema, $id, $defs, definitions, ...inner } = schema;
  return {
    wrapped: true,
    schema: {
      ...(typeof $schema === "string" ? { $schema } : {}),
      ...(typeof $id === "string" ? { $id } : {}),
      type: "object",
      ...(Predicate.isObject($defs) ? { $defs } : {}),
      ...(Predicate.isObject(definitions) ? { definitions } : {}),
      properties: { answer: inner },
      required: ["answer"],
      additionalProperties: false,
    },
  };
};

const parseClaudeCliEnvelope = (
  raw: string,
): Readonly<Record<string, unknown>> | undefined => {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (Predicate.isObject(parsed)) {
      return parsed as Readonly<Record<string, unknown>>;
    }
    if (!Array.isArray(parsed)) return undefined;
    for (let i = parsed.length - 1; i >= 0; i -= 1) {
      const entry = parsed[i];
      if (Predicate.isObject(entry) && entry["type"] === "result") {
        return entry as Readonly<Record<string, unknown>>;
      }
    }
    return undefined;
  } catch {
    return undefined;
  }
};

const claudeCliErrorDetail = (
  envelope: Readonly<Record<string, unknown>>,
  stderr: string,
): string => {
  if (typeof envelope["result"] === "string" && envelope["result"].trim().length > 0) {
    return envelope["result"].trim();
  }
  if (Array.isArray(envelope["errors"])) {
    const joined = envelope["errors"]
      .filter((item): item is string => typeof item === "string")
      .join("\n")
      .trim();
    if (joined.length > 0) return joined;
  }
  return clipStderr(stderr);
};

const isClaudeRateLimited = (
  envelope: Readonly<Record<string, unknown>> | undefined,
  detail: string,
  stderr: string,
): boolean => {
  if (envelope?.["api_error_status"] === 429) return true;
  const combined = `${detail}\n${stderr}`;
  return combined.includes("429") || /rate[_ ]?limit/i.test(combined);
};

const extractClaudeAnswer = (
  envelope: Readonly<Record<string, unknown>>,
  wrapped: boolean,
):
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly reason: string } => {
  let rawAnswer: unknown;
  if (envelope["structured_output"] != null) {
    rawAnswer = envelope["structured_output"];
  } else if (
    typeof envelope["result"] === "string" &&
    envelope["result"].trim().length > 0
  ) {
    try {
      rawAnswer = JSON.parse(envelope["result"]);
    } catch (error) {
      return {
        ok: false,
        reason: `Claude Code's answer is not JSON (${errorMessage(error)})`,
      };
    }
  } else {
    return { ok: false, reason: "Claude Code returned no structured output" };
  }

  if (wrapped) {
    if (!Predicate.isObject(rawAnswer) || !("answer" in rawAnswer)) {
      return {
        ok: false,
        reason: "Claude Code's wrapped answer missed its `answer` field",
      };
    }
    rawAnswer = rawAnswer["answer"];
  }
  return { ok: true, value: rawAnswer };
};

export interface InferenceService {
  /** Run structured JSON inference through `harness`'s declared transport. */
  readonly infer: (
    harness: HarnessInstance,
    request: InferenceRequest,
  ) => Effect.Effect<InferenceResult, RateLimitedError | InferenceError>;
  /** Run structured JSON inference against an already-running Codex App Server endpoint. */
  readonly inferOnAppServer: (
    endpoint: string,
    request: InferenceRequest,
  ) => Effect.Effect<InferenceResult, RateLimitedError | InferenceError>;
  /** Validate and dispatch a browser widget LLM request. */
  readonly generateForPage: (
    pageDir: string,
    body: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<InferenceResult, InferenceError>;
}

export class Inference extends Context.Service<Inference, InferenceService>()(
  "leaf/server/agents/Inference",
) {
  static readonly layer: Layer.Layer<
    Inference,
    never,
    | FileSystem.FileSystem
    | Path.Path
    | ChildProcessSpawner.ChildProcessSpawner
    | Harnesses
    | Claims
    | Completions
  > = Layer.effect(
    Inference,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const harnesses = yield* Harnesses;
      const claims = yield* Claims;
      const completions = yield* Completions;

      const askCompletion = Effect.fn("Inference.askCompletion")(function* (
        sessionId: string,
        request: Readonly<Record<string, unknown>>,
      ): Effect.fn.Return<
        Readonly<Record<string, unknown>>,
        RateLimitedError | InferenceError
      > {
        const timeoutMs = Math.round(
          (Duration.toSeconds(INFERENCE_TIMEOUT) - COMPLETION_GRACE_SECONDS) * 1000,
        );
        const reply = yield* completions
          .ask(sessionId, { ...request, timeoutMs }, INFERENCE_TIMEOUT)
          .pipe(Effect.mapError(asInferenceError));
        if (typeof reply["text"] !== "string") {
          const status =
            typeof reply["status"] === "number" ? reply["status"] : undefined;
          const errorText =
            reply["error"] !== undefined ? String(reply["error"]) : undefined;
          const detail =
            status !== undefined
              ? ` (HTTP ${status}: ${errorText ?? ""})`
              : errorText !== undefined
                ? `: ${errorText}`
                : "";
          const reason = `the completion gave no answer: ${String(reply["failed"] ?? "unknown")}${detail}`;
          return status === 429
            ? yield* new RateLimitedError({ reason })
            : yield* new InferenceError({ reason });
        }
        return reply;
      });

      const runCompletion = Effect.fn("Inference.completion")(function* (
        harness: HarnessInstance,
        request: InferenceRequest,
        profile: CompletionProfile,
      ): Effect.fn.Return<InferenceResult, RateLimitedError | InferenceError> {
        const started = yield* Clock.currentTimeMillis;
        const reply = yield* askCompletion(harness.session, {
          ...(profile.model !== undefined ? { model: profile.model } : {}),
          system: answering(request.instructions, request.schema),
          prompt: request.input,
          ...(profile.maxTokens !== undefined ? { maxTokens: profile.maxTokens } : {}),
        });
        const checked = parseAndValidateAnswer(
          String(reply["text"]),
          request.schema,
          profile.host,
        );
        if (!checked.ok) {
          return yield* new InferenceError({ reason: checked.reason });
        }
        const usage = Predicate.isObject(reply["usage"])
          ? (reply["usage"] as Readonly<Record<string, unknown>>)
          : {};
        const num = (key: string) => (typeof usage[key] === "number" ? usage[key] : 0);
        const costObj = Predicate.isObject(usage["cost"])
          ? (usage["cost"] as Readonly<Record<string, unknown>>)
          : undefined;
        const costUsd =
          typeof costObj?.["total"] === "number" ? costObj["total"] : undefined;
        const [k1, k2, k3] = profile.inputKeys;
        return {
          value: checked.value,
          model:
            profile.model ??
            (typeof reply["model"] === "string" ? reply["model"] : "pi"),
          durationMs: yield* elapsedMs(started),
          apiDurationMs:
            typeof reply["elapsed_ms"] === "number" ? reply["elapsed_ms"] : undefined,
          ...(costUsd !== undefined ? { costUsd } : {}),
          usage: {
            inputTokens: num(k1) + num(k2) + num(k3),
            outputTokens: num(profile.outputKey),
          },
        };
      });

      const inferOnAppServer: InferenceService["inferOnAppServer"] = Effect.fn(
        "Inference.appServer",
      )(function* (endpoint, request) {
        const started = yield* Clock.currentTimeMillis;
        const deadlineMs = started + Duration.toMillis(INFERENCE_TIMEOUT);

        return yield* Effect.scoped(
          Effect.gen(function* () {
            const conn = yield* connectAppServer(endpoint);
            yield* appServerHandshake(conn, 0, "leaf-inference", "Leaf inference");
            const configured = yield* appServerRequest(conn, "config/read", 1, {
              cwd: request.pageDir,
            });
            const configObj = Predicate.isObject(configured["config"])
              ? (configured["config"] as Readonly<Record<string, unknown>>)
              : {};
            const mcpServers = Predicate.isObject(configObj["mcp_servers"])
              ? (configObj["mcp_servers"] as Readonly<Record<string, unknown>>)
              : {};
            const disabledMcp: Record<string, { readonly enabled: false }> = {};
            for (const name of Object.keys(mcpServers)) {
              disabledMcp[name] = { enabled: false };
            }

            const threadReply = yield* appServerRequest(conn, "thread/start", 2, {
              model: CODEX_MODEL,
              cwd: request.pageDir,
              ephemeral: true,
              approvalPolicy: "never",
              sandbox: "read-only",
              baseInstructions: request.instructions,
              config: { ...CODEX_CONFIG, mcp_servers: disabledMcp },
            });
            const threadObj = Predicate.isObject(threadReply["thread"])
              ? (threadReply["thread"] as Readonly<Record<string, unknown>>)
              : undefined;
            const threadId =
              typeof threadObj?.["id"] === "string" ? threadObj["id"] : undefined;
            if (threadId === undefined) {
              return yield* new InferenceError({
                reason: "Codex App Server returned no thread id",
              });
            }

            const nowCheck = yield* Clock.currentTimeMillis;
            if (nowCheck >= deadlineMs) {
              return yield* new InferenceError({
                reason: `no structured answer within ${Duration.toSeconds(INFERENCE_TIMEOUT)} s`,
              });
            }

            const buffered: Array<JsonRpcMessage> = [];
            const startedTurn = yield* appServerRequest(
              conn,
              "turn/start",
              3,
              {
                threadId,
                input: [{ type: "text", text: request.input }],
                effort: CODEX_EFFORT,
                outputSchema: request.schema,
              },
              { onNotification: (msg) => buffered.push(msg) },
            );

            const startedTurnObj = Predicate.isObject(startedTurn["turn"])
              ? (startedTurn["turn"] as Readonly<Record<string, unknown>>)
              : undefined;
            const turnId =
              typeof startedTurnObj?.["id"] === "string"
                ? startedTurnObj["id"]
                : undefined;

            let answerText: string | undefined;
            let lastUsage: Readonly<Record<string, unknown>> | undefined;
            const hear = (msg: JsonRpcMessage) => {
              const params = Predicate.isObject(msg["params"])
                ? (msg["params"] as Readonly<Record<string, unknown>>)
                : {};
              if (msg["method"] === "item/completed") {
                const item = Predicate.isObject(params["item"])
                  ? (params["item"] as Readonly<Record<string, unknown>>)
                  : {};
                if (
                  item["type"] === "agentMessage" &&
                  typeof item["text"] === "string"
                ) {
                  answerText = item["text"];
                }
              } else if (msg["method"] === "thread/tokenUsage/updated") {
                const tokenUsage = Predicate.isObject(params["tokenUsage"])
                  ? (params["tokenUsage"] as Readonly<Record<string, unknown>>)
                  : {};
                if (Predicate.isObject(tokenUsage["last"])) {
                  lastUsage = tokenUsage["last"] as Readonly<Record<string, unknown>>;
                }
              }
            };

            const turn = yield* followTurn(conn, threadId, {
              turnId,
              buffered,
              deadlineMs,
              onNotification: hear,
            });

            if (turn["status"] !== "completed" || answerText === undefined) {
              const reason = `the inference turn ended ${String(turn["status"])}: ${JSON.stringify(turn["error"] ?? null)}`;
              return isCodexRateLimited(turn["error"])
                ? yield* new RateLimitedError({ reason })
                : yield* new InferenceError({ reason });
            }

            const checked = parseAndValidateAnswer(answerText, request.schema, "Codex");
            if (!checked.ok) {
              return yield* new InferenceError({ reason: checked.reason });
            }
            return {
              value: checked.value,
              model: CODEX_MODEL,
              durationMs: yield* elapsedMs(started),
              usage: {
                inputTokens:
                  typeof lastUsage?.["inputTokens"] === "number"
                    ? lastUsage["inputTokens"]
                    : null,
                outputTokens:
                  typeof lastUsage?.["outputTokens"] === "number"
                    ? lastUsage["outputTokens"]
                    : null,
              },
            };
          }),
        ).pipe(Effect.mapError(asInferenceError));
      });

      const runCodexPrivate = Effect.fn("Inference.codex")(function* (
        _harness: HarnessInstance,
        request: InferenceRequest,
      ): Effect.fn.Return<InferenceResult, RateLimitedError | InferenceError> {
        const started = yield* Clock.currentTimeMillis;
        const executable = yield* findExecutable("codex");
        if (executable === undefined) {
          return yield* new InferenceError({ reason: "no `codex` on PATH" });
        }
        const reading = yield* Effect.scoped(
          Effect.gen(function* () {
            const { endpoint } = yield* privateAppServer(executable, {
              env: SCRUBBED_IDENTITY_OVERLAY,
              arguments: CODEX_SERVER_ARGUMENTS,
            }).pipe(
              Effect.provideService(FileSystem.FileSystem, fs),
              Effect.provideService(Path.Path, pathService),
              Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
            );
            return yield* inferOnAppServer(endpoint, request);
          }),
        ).pipe(Effect.mapError(asInferenceError));
        return { ...reading, durationMs: yield* elapsedMs(started) };
      });

      const runAntigravity = Effect.fn("Inference.antigravity")(function* (
        _harness: HarnessInstance,
        request: InferenceRequest,
        extraEnv?: Readonly<Record<string, string | undefined>>,
      ): Effect.fn.Return<InferenceResult, RateLimitedError | InferenceError> {
        const executable = yield* findExecutable("agy");
        if (executable === undefined) {
          return yield* new InferenceError({ reason: "no `agy` on PATH" });
        }
        const started = yield* Clock.currentTimeMillis;
        const env =
          extraEnv === undefined
            ? SCRUBBED_IDENTITY_OVERLAY
            : { ...SCRUBBED_IDENTITY_OVERLAY, ...extraEnv };

        const completed = yield* Effect.scoped(
          Effect.gen(function* () {
            const scratch = yield* fs.makeTempDirectoryScoped({
              prefix: "leaf-agy-infer-",
            });
            const agentDir = pathService.join(
              scratch,
              ".agents",
              "agents",
              ANTIGRAVITY_AGENT,
            );
            yield* fs.makeDirectory(agentDir, { recursive: true });
            yield* fs.writeFileString(
              pathService.join(agentDir, "agent.md"),
              ANTIGRAVITY_AGENT_HEAD + answering(request.instructions, request.schema),
            );

            const runAgy = (args: ReadonlyArray<string>, stdinText?: string) =>
              runCommandCapture(executable, args, {
                cwd: scratch,
                env,
                stdin: stdinText,
              }).pipe(
                Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
                Effect.timeoutOrElse({
                  duration: INFERENCE_TIMEOUT,
                  orElse: () =>
                    Effect.fail(
                      new InferenceError({
                        reason: `no structured answer within ${Duration.toSeconds(INFERENCE_TIMEOUT)} s`,
                      }),
                    ),
                }),
              );

            const asked = yield* runAgy(["--version"]);
            const version = parseVersionTuple(asked.stdout);
            if (
              asked.exitCode !== 0 ||
              version === undefined ||
              !versionAtLeast(version, ANTIGRAVITY_AGENT_SINCE)
            ) {
              const needed = ANTIGRAVITY_AGENT_SINCE.join(".");
              return yield* new InferenceError({
                reason: `needs agy ${needed} or later; \`agy --version\` exited ${asked.exitCode} saying ${JSON.stringify(asked.stdout.trim().slice(0, 80))}`,
              });
            }

            return yield* runAgy(
              [
                "--agent",
                ANTIGRAVITY_AGENT,
                "--model",
                ANTIGRAVITY_MODEL,
                "--disable-slash-commands",
                "--output-format",
                "json",
              ],
              request.input,
            );
          }),
        ).pipe(Effect.mapError(asInferenceError));

        const raw = completed.stdout.trim();
        if (raw.length === 0) {
          const detail = clipStderr(completed.stderr);
          if (
            completed.stderr.includes("429") ||
            completed.stderr.includes("RESOURCE_EXHAUSTED")
          ) {
            return yield* new RateLimitedError({ reason: detail });
          }
          return yield* new InferenceError({
            reason: `agy exited ${completed.exitCode} without an answer: ${detail}`,
          });
        }

        const envelope = parseJsonObject(raw);
        if (Option.isNone(envelope)) {
          return yield* new InferenceError({
            reason: "Antigravity output is not JSON",
          });
        }
        const envObj = envelope.value;
        if (completed.exitCode !== 0 || envObj["status"] !== "SUCCESS") {
          const detail = String(envObj["error"] || clipStderr(completed.stderr));
          if (
            detail.includes("429") ||
            detail.includes("RESOURCE_EXHAUSTED") ||
            completed.stderr.includes("429") ||
            completed.stderr.includes("RESOURCE_EXHAUSTED")
          ) {
            return yield* new RateLimitedError({ reason: detail });
          }
          return yield* new InferenceError({
            reason: `Antigravity inference failed: ${detail}`,
          });
        }

        const checked = parseAndValidateAnswer(
          String(envObj["response"] ?? ""),
          request.schema,
          "Antigravity",
        );
        if (!checked.ok) {
          return yield* new InferenceError({ reason: checked.reason });
        }
        const usageObj = Predicate.isObject(envObj["usage"])
          ? (envObj["usage"] as Readonly<Record<string, unknown>>)
          : {};
        return {
          value: checked.value,
          model: ANTIGRAVITY_MODEL,
          durationMs: yield* elapsedMs(started),
          usage: {
            inputTokens:
              typeof usageObj["input_tokens"] === "number"
                ? Math.trunc(usageObj["input_tokens"])
                : null,
            outputTokens:
              typeof usageObj["output_tokens"] === "number"
                ? Math.trunc(usageObj["output_tokens"])
                : null,
          },
        };
      });

      const runClaudeCli = Effect.fn("Inference.claudeCli")(function* (
        _harness: HarnessInstance,
        request: InferenceRequest,
      ): Effect.fn.Return<InferenceResult, RateLimitedError | InferenceError> {
        const executable = yield* findExecutable("claude");
        if (executable === undefined) {
          return yield* new InferenceError({ reason: "no `claude` on PATH" });
        }
        const started = yield* Clock.currentTimeMillis;
        const wire = claudeCliWireSchema(request.schema);
        const systemPrompt =
          request.instructions.length > 0
            ? request.instructions
            : CLAUDE_CLI_DEFAULT_SYSTEM;
        const args = [
          "-p",
          "--output-format",
          "json",
          "--json-schema",
          JSON.stringify(wire.schema),
          "--model",
          CLAUDE_CODE_MODEL,
          `--system-prompt=${systemPrompt}`,
          "--tools",
          "",
          "--setting-sources",
          "",
          "--disable-slash-commands",
          "--no-session-persistence",
          "--permission-mode",
          "dontAsk",
          "--settings",
          JSON.stringify({ disableAllHooks: true }),
        ];

        const completed = yield* Effect.scoped(
          Effect.gen(function* () {
            const scratch = yield* fs.makeTempDirectoryScoped({
              prefix: "leaf-claude-infer-",
            });
            return yield* runCommandCapture(executable, args, {
              cwd: scratch,
              env: CLAUDE_CLI_SCRUB_ENV,
              stdin: request.input,
            }).pipe(
              Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
              Effect.timeoutOrElse({
                duration: INFERENCE_TIMEOUT,
                orElse: () =>
                  Effect.fail(
                    new InferenceError({
                      reason: `no structured answer within ${Duration.toSeconds(INFERENCE_TIMEOUT)} s`,
                    }),
                  ),
              }),
            );
          }),
        ).pipe(Effect.mapError(asInferenceError));

        const raw = completed.stdout.trim();
        if (raw.length === 0) {
          const detail = clipStderr(completed.stderr);
          if (isClaudeRateLimited(undefined, detail, completed.stderr)) {
            return yield* new RateLimitedError({ reason: detail });
          }
          return yield* new InferenceError({
            reason: `claude exited ${completed.exitCode} without an answer: ${detail}`,
          });
        }

        const envObj = parseClaudeCliEnvelope(raw);
        if (envObj === undefined) {
          if (completed.exitCode !== 0) {
            const detail = clipStderr(completed.stderr) || clipStderr(raw);
            if (isClaudeRateLimited(undefined, raw, completed.stderr)) {
              return yield* new RateLimitedError({ reason: detail });
            }
            return yield* new InferenceError({
              reason: `claude exited ${completed.exitCode}: ${detail}`,
            });
          }
          return yield* new InferenceError({
            reason: "Claude Code output is not JSON",
          });
        }
        const errorSubtype =
          typeof envObj["subtype"] === "string" &&
          envObj["subtype"].startsWith("error_");
        if (completed.exitCode !== 0 || envObj["is_error"] === true || errorSubtype) {
          const detail = claudeCliErrorDetail(envObj, completed.stderr);
          if (isClaudeRateLimited(envObj, detail, completed.stderr)) {
            return yield* new RateLimitedError({ reason: detail });
          }
          return yield* new InferenceError({
            reason: `Claude Code inference failed: ${detail}`,
          });
        }

        const extracted = extractClaudeAnswer(envObj, wire.wrapped);
        if (!extracted.ok) {
          return yield* new InferenceError({ reason: extracted.reason });
        }

        const checked = validateAnswer(extracted.value, request.schema, "Claude Code");
        if (!checked.ok) {
          return yield* new InferenceError({ reason: checked.reason });
        }

        const usageObj = Predicate.isObject(envObj["usage"])
          ? (envObj["usage"] as Readonly<Record<string, unknown>>)
          : {};
        const num = (key: string) =>
          typeof usageObj[key] === "number" ? Math.trunc(usageObj[key]) : 0;
        const hasInput =
          typeof usageObj["input_tokens"] === "number" ||
          typeof usageObj["cache_read_input_tokens"] === "number" ||
          typeof usageObj["cache_creation_input_tokens"] === "number";
        const costUsd =
          typeof envObj["total_cost_usd"] === "number"
            ? envObj["total_cost_usd"]
            : undefined;
        return {
          value: checked.value,
          model: CLAUDE_CODE_MODEL,
          durationMs: yield* elapsedMs(started),
          apiDurationMs:
            typeof envObj["duration_api_ms"] === "number"
              ? envObj["duration_api_ms"]
              : undefined,
          ...(costUsd !== undefined ? { costUsd } : {}),
          usage: {
            inputTokens: hasInput
              ? num("input_tokens") +
                num("cache_read_input_tokens") +
                num("cache_creation_input_tokens")
              : null,
            outputTokens:
              typeof usageObj["output_tokens"] === "number"
                ? Math.trunc(usageObj["output_tokens"])
                : null,
          },
        };
      });

      const runT3Code = Effect.fn("Inference.t3Code")(function* (
        harness: HarnessInstance,
        request: InferenceRequest,
      ): Effect.fn.Return<InferenceResult, RateLimitedError | InferenceError> {
        const info = yield* harnesses.t3Provider(harness.session);
        if (info === null) {
          return yield* new InferenceError({
            reason: "T3 Code thread has no readable active provider in statev2.sqlite.",
            status: 503,
          });
        }
        switch (info.driver) {
          case "claudeAgent":
            return yield* runClaudeCli(harness, request);
          case "codex":
            return yield* runCodexPrivate(harness, request);
          case "antigravity":
            return yield* runAntigravity(harness, request, info.antigravityEnv);
          default:
            return yield* new InferenceError({
              reason:
                `T3 Code thread uses provider ${JSON.stringify(info.driver)}, ` +
                "which has no Leaf inference transport (supported: claudeAgent, codex, antigravity).",
              status: 503,
            });
        }
      });

      const PROVIDERS: Readonly<
        Record<
          Exclude<InferenceTransport, null>,
          (
            harness: HarnessInstance,
            request: InferenceRequest,
          ) => Effect.Effect<InferenceResult, RateLimitedError | InferenceError>
        >
      > = {
        "claude-completion": (harness, request) =>
          runCompletion(harness, request, CLAUDE_COMPLETION_PROFILE),
        "pi-completion": (harness, request) =>
          runCompletion(harness, request, PI_COMPLETION_PROFILE),
        "app-server": runCodexPrivate,
        antigravity: (harness, request) => runAntigravity(harness, request),
        "t3-code": runT3Code,
      };

      const infer: InferenceService["infer"] = Effect.fn("Inference.infer")(
        function* (harness, request) {
          const transport = harnesses.specFor(harness.name).inference;
          if (transport === null) {
            return yield* new InferenceError({
              reason: UNCLAIMED_LLM_REASON,
              status: 503,
            });
          }
          return yield* PROVIDERS[transport](harness, request);
        },
      );

      const generateForPage: InferenceService["generateForPage"] = Effect.fn(
        "Inference.generateForPage",
      )(function* (pageDir, body) {
        for (const key of Object.keys(body)) {
          if (!ALLOWED_LLM_KEYS.has(key)) {
            return yield* new InferenceError({
              reason: "LLM requests accept only input, instructions and schema.",
              status: 400,
            });
          }
        }
        if (typeof body["input"] !== "string") {
          return yield* new InferenceError({
            reason: "LLM input must be text.",
            status: 400,
          });
        }
        if ("instructions" in body && typeof body["instructions"] !== "string") {
          return yield* new InferenceError({
            reason: "LLM instructions must be text.",
            status: 400,
          });
        }
        if (!Predicate.isObject(body["schema"]) || Array.isArray(body["schema"])) {
          return yield* new InferenceError({
            reason: "LLM requests require a JSON Schema object.",
            status: 400,
          });
        }
        if (utf8Encoder.encode(JSON.stringify(body)).byteLength > MAX_LLM_INPUT_BYTES) {
          return yield* new InferenceError({
            reason: "LLM input, instructions and schema exceed 64 KiB.",
            status: 400,
          });
        }

        const schemaObj = body["schema"] as JsonSchemaObject;
        const schemaError = validateLlmSchema(schemaObj);
        if (schemaError !== undefined) {
          return yield* new InferenceError({ reason: schemaError, status: 400 });
        }

        const holder = yield* claims
          .holder(pageDir)
          .pipe(
            Effect.mapError(
              (err) => new InferenceError({ reason: errorMessage(err), status: 502 }),
            ),
          );
        const harness =
          holder !== null ? harnesses.fromClaim(holder.claim, holder.session) : null;
        if (harness === null) {
          return yield* new InferenceError({
            reason: UNCLAIMED_LLM_REASON,
            status: 503,
          });
        }

        return yield* infer(harness, {
          input: body["input"],
          pageDir,
          schema: schemaObj,
          instructions:
            typeof body["instructions"] === "string" ? body["instructions"] : "",
        }).pipe(
          Effect.mapError(
            (err) =>
              new InferenceError({
                reason: err.reason,
                status: err._tag === "InferenceError" ? (err.status ?? 502) : 502,
              }),
          ),
        );
      });

      return Inference.of({
        infer,
        inferOnAppServer,
        generateForPage,
      });
    }),
  );
}
