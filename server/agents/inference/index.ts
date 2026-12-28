/**
 * Unified table-driven Effect `Inference` service covering all 4 harness
 * inference transports (`claude-completion`, `pi-completion`, `app-server`,
 * `antigravity`) plus widget LLM endpoint validation.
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
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { findExecutable } from "../../platform/which";
import {
  checkSchema,
  type JsonSchemaObject,
  SchemaError,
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

const parseJsonObjectSafe = (
  raw: string,
): Option.Option<Readonly<Record<string, unknown>>> => {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Predicate.isObject(parsed) && !Array.isArray(parsed)
      ? Option.some(parsed as Readonly<Record<string, unknown>>)
      : Option.none();
  } catch {
    return Option.none();
  }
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
    if (error instanceof SchemaError) {
      return `Invalid LLM schema: ${error.message}`;
    }
    return `Invalid LLM schema: ${error instanceof Error ? error.message : String(error)}`;
  }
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
          .pipe(Effect.mapError((err) => new InferenceError({ reason: String(err) })));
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

      const runClaudeCompletion = Effect.fn("Inference.claudeCompletion")(function* (
        harness: HarnessInstance,
        request: InferenceRequest,
      ): Effect.fn.Return<InferenceResult, RateLimitedError | InferenceError> {
        const started = yield* Clock.currentTimeMillis;
        const reply = yield* askCompletion(harness.session, {
          model: CLAUDE_CODE_MODEL,
          system: answering(request.instructions, request.schema),
          prompt: request.input,
          maxTokens: CLAUDE_CODE_MAX_TOKENS,
        });
        const checked = parseAndValidateAnswer(
          String(reply["text"]),
          request.schema,
          "Claude Code",
        );
        if (!checked.ok) {
          return yield* new InferenceError({ reason: checked.reason });
        }
        const usage = Predicate.isObject(reply["usage"])
          ? (reply["usage"] as Readonly<Record<string, unknown>>)
          : {};
        const num = (key: string) => (typeof usage[key] === "number" ? usage[key] : 0);
        const now = yield* Clock.currentTimeMillis;
        return {
          value: checked.value,
          model: CLAUDE_CODE_MODEL,
          durationMs: Math.round(now - started),
          apiDurationMs:
            typeof reply["elapsed_ms"] === "number" ? reply["elapsed_ms"] : undefined,
          usage: {
            inputTokens:
              num("input_tokens") +
              num("cache_read_input_tokens") +
              num("cache_creation_input_tokens"),
            outputTokens: num("output_tokens"),
          },
        };
      });

      const runPiCompletion = Effect.fn("Inference.piCompletion")(function* (
        harness: HarnessInstance,
        request: InferenceRequest,
      ): Effect.fn.Return<InferenceResult, RateLimitedError | InferenceError> {
        const started = yield* Clock.currentTimeMillis;
        const reply = yield* askCompletion(harness.session, {
          system: answering(request.instructions, request.schema),
          prompt: request.input,
        });
        const checked = parseAndValidateAnswer(
          String(reply["text"]),
          request.schema,
          "Pi",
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
        const now = yield* Clock.currentTimeMillis;
        return {
          value: checked.value,
          model: typeof reply["model"] === "string" ? reply["model"] : "pi",
          durationMs: Math.round(now - started),
          apiDurationMs:
            typeof reply["elapsed_ms"] === "number" ? reply["elapsed_ms"] : undefined,
          costUsd:
            typeof costObj?.["total"] === "number" ? costObj["total"] : undefined,
          usage: {
            inputTokens: num("input") + num("cacheRead") + num("cacheWrite"),
            outputTokens: num("output"),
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
            const conn = yield* connectAppServer(endpoint).pipe(
              Effect.mapError((err) => new InferenceError({ reason: err.message })),
            );
            yield* appServerHandshake(conn, 0, "leaf-inference", "Leaf inference").pipe(
              Effect.mapError((err) => new InferenceError({ reason: err.message })),
            );
            const configured = yield* appServerRequest(conn, "config/read", 1, {
              cwd: request.pageDir,
            }).pipe(
              Effect.mapError((err) => new InferenceError({ reason: err.message })),
            );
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
            }).pipe(
              Effect.mapError((err) => new InferenceError({ reason: err.message })),
            );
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
            ).pipe(
              Effect.mapError((err) => new InferenceError({ reason: err.message })),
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
            }).pipe(
              Effect.mapError((err) => new InferenceError({ reason: err.message })),
            );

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
            const finished = yield* Clock.currentTimeMillis;
            return {
              value: checked.value,
              model: CODEX_MODEL,
              durationMs: Math.round(finished - started),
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
        );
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
              Effect.mapError((err) => new InferenceError({ reason: String(err) })),
            );
            return yield* inferOnAppServer(endpoint, request);
          }),
        );
        const finished = yield* Clock.currentTimeMillis;
        return { ...reading, durationMs: Math.round(finished - started) };
      });

      const runAntigravity = Effect.fn("Inference.antigravity")(function* (
        _harness: HarnessInstance,
        request: InferenceRequest,
      ): Effect.fn.Return<InferenceResult, RateLimitedError | InferenceError> {
        const executable = yield* findExecutable("agy");
        if (executable === undefined) {
          return yield* new InferenceError({ reason: "no `agy` on PATH" });
        }
        const started = yield* Clock.currentTimeMillis;

        const completed = yield* Effect.scoped(
          Effect.gen(function* () {
            const scratch = yield* fs
              .makeTempDirectoryScoped({ prefix: "leaf-agy-infer-" })
              .pipe(
                Effect.mapError((err) => new InferenceError({ reason: String(err) })),
              );
            const agentDir = pathService.join(
              scratch,
              ".agents",
              "agents",
              ANTIGRAVITY_AGENT,
            );
            yield* fs
              .makeDirectory(agentDir, { recursive: true })
              .pipe(
                Effect.mapError((err) => new InferenceError({ reason: String(err) })),
              );
            yield* fs
              .writeFileString(
                pathService.join(agentDir, "agent.md"),
                ANTIGRAVITY_AGENT_HEAD +
                  answering(request.instructions, request.schema),
              )
              .pipe(
                Effect.mapError((err) => new InferenceError({ reason: String(err) })),
              );

            const runAgy = (args: ReadonlyArray<string>, stdinText?: string) =>
              Effect.scoped(
                Effect.gen(function* () {
                  const handle = yield* spawner.spawn(
                    ChildProcess.make(executable, args, {
                      cwd: scratch,
                      env: SCRUBBED_IDENTITY_OVERLAY,
                      extendEnv: true,
                      stdin:
                        stdinText !== undefined
                          ? { stream: Stream.make(utf8Encoder.encode(stdinText)) }
                          : "ignore",
                      stdout: "pipe",
                      stderr: "pipe",
                    }),
                  );
                  const [stdout, stderr, exitCode] = yield* Effect.all(
                    [
                      Stream.mkString(Stream.decodeText(handle.stdout)),
                      Stream.mkString(Stream.decodeText(handle.stderr)),
                      handle.exitCode,
                    ],
                    { concurrency: "unbounded" },
                  );
                  return { stdout, stderr, exitCode: Number(exitCode) };
                }),
              ).pipe(
                Effect.mapError((err) => new InferenceError({ reason: String(err) })),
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
        );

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

        const envelope = parseJsonObjectSafe(raw);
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
        const finished = yield* Clock.currentTimeMillis;
        return {
          value: checked.value,
          model: ANTIGRAVITY_MODEL,
          durationMs: Math.round(finished - started),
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

      const PROVIDERS: Readonly<
        Record<
          Exclude<InferenceTransport, null>,
          (
            harness: HarnessInstance,
            request: InferenceRequest,
          ) => Effect.Effect<InferenceResult, RateLimitedError | InferenceError>
        >
      > = {
        "claude-completion": runClaudeCompletion,
        "pi-completion": runPiCompletion,
        "app-server": runCodexPrivate,
        antigravity: runAntigravity,
      };

      const infer: InferenceService["infer"] = Effect.fn("Inference.infer")(
        function* (harness, request) {
          const transport = harnesses.specFor(harness.name).inference;
          if (transport === null) {
            return yield* new InferenceError({
              reason:
                "LLM access needs a page claimed by Codex, Claude Code, Pi or Antigravity.",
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
              (err) => new InferenceError({ reason: String(err), status: 502 }),
            ),
          );
        const harness =
          holder !== null ? harnesses.fromClaim(holder.claim, holder.session) : null;
        if (harness === null || harnesses.specFor(harness.name).inference === null) {
          return yield* new InferenceError({
            reason:
              "LLM access needs a page claimed by Codex, Claude Code, Pi or Antigravity.",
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
