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
  Schema,
} from "effect";
import { ChildProcessSpawner } from "effect/process";
import { runCommandCapture } from "../../platform/detached";
import { errorMessage } from "../../platform/refusals";
import { elapsedMs, providing } from "../../platform/util";
import { findExecutable } from "../../platform/which";
import {
  checkSchema,
  type JsonSchemaObject,
  unresolvedSchemaReference,
} from "../../source/schema";
import { tolerantOptional } from "../../storage/records";
import {
  appServerHandshake,
  appServerRequest,
  connectAppServer,
  decodeAppServerNotification,
  decodeThreadStartResult,
  decodeTurnStartResult,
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

// Require an explicit major.minor.patch token so 2-segment versions like "1.3"
// are not treated as wildcard ranges ("1.3.x") by `Bun.semver.order`.
const SEMVER_TOKEN_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

const versionAtLeast = (text: string, min: string): boolean => {
  const token = text.trim().split(/\s+/, 1)[0] ?? "";
  if (!SEMVER_TOKEN_RE.test(token)) return false;
  try {
    return Bun.semver.order(token, min) >= 0;
  } catch {
    return false;
  }
};

const tokenUsageFields = {
  input_tokens: tolerantOptional(Schema.Finite),
  cache_read_input_tokens: tolerantOptional(Schema.Finite),
  cache_creation_input_tokens: tolerantOptional(Schema.Finite),
  output_tokens: tolerantOptional(Schema.Finite),
};

const TokenUsageSchema = Schema.Struct(tokenUsageFields);

const CompletionUsageSchema = Schema.Struct({
  ...tokenUsageFields,
  input: tolerantOptional(Schema.Finite),
  cacheRead: tolerantOptional(Schema.Finite),
  cacheWrite: tolerantOptional(Schema.Finite),
  output: tolerantOptional(Schema.Finite),
  cost: tolerantOptional(Schema.Struct({ total: tolerantOptional(Schema.Finite) })),
});
type CompletionUsage = typeof CompletionUsageSchema.Type;
type CompletionUsageCountKey = Exclude<keyof CompletionUsage, "cost">;

const CompletionReplySchema = Schema.Struct({
  text: tolerantOptional(Schema.String),
  model: tolerantOptional(Schema.String),
  elapsed_ms: tolerantOptional(Schema.Finite),
  status: tolerantOptional(Schema.Finite),
  error: Schema.optionalKey(Schema.Unknown),
  failed: Schema.optionalKey(Schema.Unknown),
  usage: tolerantOptional(CompletionUsageSchema),
});
type CompletionReply = typeof CompletionReplySchema.Type;

const CodexConfigReadSchema = Schema.Struct({
  config: tolerantOptional(
    Schema.Struct({
      mcp_servers: tolerantOptional(Schema.Record(Schema.String, Schema.Unknown)),
    }),
  ),
});

const AntigravityEnvelopeSchema = Schema.fromJsonString(
  Schema.Struct({
    status: tolerantOptional(Schema.String),
    error: Schema.optionalKey(Schema.Unknown),
    response: Schema.optionalKey(Schema.Unknown),
    usage: tolerantOptional(TokenUsageSchema),
  }),
);

const ClaudeCliEnvelopeSchema = Schema.Struct({
  type: tolerantOptional(Schema.String),
  subtype: tolerantOptional(Schema.String),
  is_error: tolerantOptional(Schema.Boolean),
  api_error_status: tolerantOptional(Schema.Finite),
  result: Schema.optionalKey(Schema.Unknown),
  errors: tolerantOptional(Schema.Array(Schema.Unknown)),
  structured_output: Schema.optionalKey(Schema.Unknown),
  duration_api_ms: tolerantOptional(Schema.Finite),
  total_cost_usd: tolerantOptional(Schema.Finite),
  usage: tolerantOptional(TokenUsageSchema),
});
type ClaudeCliEnvelope = typeof ClaudeCliEnvelopeSchema.Type;

const ClaudeCliOutputSchema = Schema.fromJsonString(
  Schema.Union([ClaudeCliEnvelopeSchema, Schema.mutable(Schema.Array(Schema.Unknown))]),
);

const decodeCompletionReply = Schema.decodeUnknownOption(CompletionReplySchema);
const decodeCodexConfigRead = Schema.decodeUnknownOption(CodexConfigReadSchema);
const decodeAntigravityEnvelope = Schema.decodeUnknownOption(AntigravityEnvelopeSchema);
const decodeClaudeCliEnvelope = Schema.decodeUnknownOption(ClaudeCliEnvelopeSchema);
const decodeClaudeCliOutput = Schema.decodeUnknownOption(ClaudeCliOutputSchema);

interface CompletionProfile {
  readonly host: string;
  readonly model?: string | undefined;
  readonly maxTokens?: number | undefined;
  readonly inputKeys: readonly [
    CompletionUsageCountKey,
    CompletionUsageCountKey,
    CompletionUsageCountKey,
  ];
  readonly outputKey: CompletionUsageCountKey;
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

const parseClaudeCliEnvelope = (raw: string): ClaudeCliEnvelope | undefined => {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  const decoded = decodeClaudeCliOutput(trimmed);
  if (Option.isNone(decoded)) return undefined;
  if (!Array.isArray(decoded.value)) return decoded.value;
  for (let i = decoded.value.length - 1; i >= 0; i -= 1) {
    const entry = decodeClaudeCliEnvelope(decoded.value[i]);
    if (Option.isSome(entry) && entry.value.type === "result") {
      return entry.value;
    }
  }
  return undefined;
};

const claudeCliErrorDetail = (envelope: ClaudeCliEnvelope, stderr: string): string => {
  if (typeof envelope.result === "string" && envelope.result.trim().length > 0) {
    return envelope.result.trim();
  }
  if (envelope.errors !== undefined) {
    const joined = envelope.errors
      .filter((item): item is string => typeof item === "string")
      .join("\n")
      .trim();
    if (joined.length > 0) return joined;
  }
  return clipStderr(stderr);
};

const isClaudeRateLimited = (
  envelope: ClaudeCliEnvelope | undefined,
  detail: string,
  stderr: string,
): boolean => {
  if (envelope?.api_error_status === 429) return true;
  const combined = `${detail}\n${stderr}`;
  return combined.includes("429") || /rate[_ ]?limit/i.test(combined);
};

const extractClaudeAnswer = (
  envelope: ClaudeCliEnvelope,
  wrapped: boolean,
):
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly reason: string } => {
  let rawAnswer: unknown;
  if (envelope.structured_output != null) {
    rawAnswer = envelope.structured_output;
  } else if (typeof envelope.result === "string" && envelope.result.trim().length > 0) {
    try {
      rawAnswer = JSON.parse(envelope.result);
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
      const harnesses = yield* Harnesses;
      const claims = yield* Claims;
      const completions = yield* Completions;
      const provide = yield* providing(
        FileSystem.FileSystem,
        Path.Path,
        ChildProcessSpawner.ChildProcessSpawner,
      );

      const askCompletion = Effect.fn("Inference.askCompletion")(function* (
        sessionId: string,
        request: Readonly<Record<string, unknown>>,
      ): Effect.fn.Return<
        CompletionReply & { readonly text: string },
        RateLimitedError | InferenceError
      > {
        const timeoutMs = Math.round(
          (Duration.toSeconds(INFERENCE_TIMEOUT) - COMPLETION_GRACE_SECONDS) * 1000,
        );
        const rawReply = yield* completions
          .ask(sessionId, { ...request, timeoutMs }, INFERENCE_TIMEOUT)
          .pipe(Effect.mapError(asInferenceError));
        const reply = Option.getOrElse(
          decodeCompletionReply(rawReply),
          (): CompletionReply => ({}),
        );
        if (typeof reply.text !== "string") {
          const status = reply.status;
          const errorText = reply.error !== undefined ? String(reply.error) : undefined;
          const detail =
            status !== undefined
              ? ` (HTTP ${status}: ${errorText ?? ""})`
              : errorText !== undefined
                ? `: ${errorText}`
                : "";
          const reason = `the completion gave no answer: ${String(reply.failed ?? "unknown")}${detail}`;
          return status === 429
            ? yield* new RateLimitedError({ reason })
            : yield* new InferenceError({ reason });
        }
        return { ...reply, text: reply.text };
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
          reply.text,
          request.schema,
          profile.host,
        );
        if (!checked.ok) {
          return yield* new InferenceError({ reason: checked.reason });
        }
        const usage = reply.usage;
        const num = (key: CompletionUsageCountKey) => usage?.[key] ?? 0;
        const costUsd = usage?.cost?.total;
        const [k1, k2, k3] = profile.inputKeys;
        return {
          value: checked.value,
          model: profile.model ?? reply.model ?? "pi",
          durationMs: yield* elapsedMs(started),
          apiDurationMs: reply.elapsed_ms,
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
            const mcpServers =
              Option.getOrUndefined(decodeCodexConfigRead(configured))?.config
                ?.mcp_servers ?? {};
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
            const threadStart = decodeThreadStartResult(threadReply);
            if (Option.isNone(threadStart)) {
              return yield* new InferenceError({
                reason: "Codex App Server returned no thread id",
              });
            }
            const threadId = threadStart.value.thread.id;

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

            const turnId = Option.getOrUndefined(
              Option.map(decodeTurnStartResult(startedTurn), (res) => res.turn.id),
            );

            let answerText: string | undefined;
            let usage: InferenceResult["usage"] = {
              inputTokens: null,
              outputTokens: null,
            };
            const hear = (msg: JsonRpcMessage) => {
              const notification = decodeAppServerNotification(msg);
              if (Option.isNone(notification)) return;
              const event = notification.value;
              if (event.method === "item/completed") {
                const item = event.params.item;
                if (item?.type === "agentMessage" && typeof item.text === "string") {
                  answerText = item.text;
                }
              } else if (event.method === "thread/tokenUsage/updated") {
                const last = event.params.tokenUsage?.last;
                if (last != null) {
                  usage = {
                    inputTokens: last.inputTokens ?? null,
                    outputTokens: last.outputTokens ?? null,
                  };
                }
              }
            };

            const turn = yield* followTurn(conn, threadId, {
              turnId,
              buffered,
              deadlineMs,
              onNotification: hear,
            });

            if (turn.status !== "completed" || answerText === undefined) {
              const reason = `the inference turn ended ${String(turn.status)}: ${JSON.stringify(turn.error ?? null)}`;
              return isCodexRateLimited(turn.error)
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
              usage,
            };
          }),
        ).pipe(Effect.mapError(asInferenceError));
      });

      const runCodexPrivate = Effect.fn("Inference.codex")(function* (
        _harness: HarnessInstance,
        request: InferenceRequest,
      ) {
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
            });
            return yield* inferOnAppServer(endpoint, request);
          }),
        ).pipe(Effect.mapError(asInferenceError));
        return { ...reading, durationMs: yield* elapsedMs(started) };
      }, provide);

      const runAntigravity = Effect.fn("Inference.antigravity")(function* (
        _harness: HarnessInstance,
        request: InferenceRequest,
        extraEnv?: Readonly<Record<string, string | undefined>>,
      ) {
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
            if (
              asked.exitCode !== 0 ||
              !versionAtLeast(asked.stdout, ANTIGRAVITY_AGENT_SINCE)
            ) {
              return yield* new InferenceError({
                reason: `needs agy ${ANTIGRAVITY_AGENT_SINCE} or later; \`agy --version\` exited ${asked.exitCode} saying ${JSON.stringify(asked.stdout.trim().slice(0, 80))}`,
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

        const envelope = decodeAntigravityEnvelope(raw);
        if (Option.isNone(envelope)) {
          return yield* new InferenceError({
            reason: "Antigravity output is not JSON",
          });
        }
        const envObj = envelope.value;
        if (completed.exitCode !== 0 || envObj.status !== "SUCCESS") {
          const detail = String(envObj.error || clipStderr(completed.stderr));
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
          String(envObj.response ?? ""),
          request.schema,
          "Antigravity",
        );
        if (!checked.ok) {
          return yield* new InferenceError({ reason: checked.reason });
        }
        const usageObj = envObj.usage;
        return {
          value: checked.value,
          model: ANTIGRAVITY_MODEL,
          durationMs: yield* elapsedMs(started),
          usage: {
            inputTokens:
              usageObj?.input_tokens !== undefined
                ? Math.trunc(usageObj.input_tokens)
                : null,
            outputTokens:
              usageObj?.output_tokens !== undefined
                ? Math.trunc(usageObj.output_tokens)
                : null,
          },
        };
      }, provide);

      const runClaudeCli = Effect.fn("Inference.claudeCli")(function* (
        _harness: HarnessInstance,
        request: InferenceRequest,
      ) {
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
        const errorSubtype = envObj.subtype?.startsWith("error_") === true;
        if (completed.exitCode !== 0 || envObj.is_error === true || errorSubtype) {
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

        const usageObj = envObj.usage;
        const inputParts = [
          usageObj?.input_tokens,
          usageObj?.cache_read_input_tokens,
          usageObj?.cache_creation_input_tokens,
        ];
        const hasInput = inputParts.some((value) => value !== undefined);
        const costUsd = envObj.total_cost_usd;
        return {
          value: checked.value,
          model: CLAUDE_CODE_MODEL,
          durationMs: yield* elapsedMs(started),
          apiDurationMs: envObj.duration_api_ms,
          ...(costUsd !== undefined ? { costUsd } : {}),
          usage: {
            inputTokens: hasInput
              ? inputParts.reduce<number>(
                  (sum, value) => sum + (value !== undefined ? Math.trunc(value) : 0),
                  0,
                )
              : null,
            outputTokens:
              usageObj?.output_tokens !== undefined
                ? Math.trunc(usageObj.output_tokens)
                : null,
          },
        };
      }, provide);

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
