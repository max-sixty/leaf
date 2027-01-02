/**
 * Shared types, errors, and prompt/validation helpers for structured widget &
 * title inference across all harnesses.
 */
import { Duration, Predicate, Schema } from "effect";
import { errorMessage } from "../../platform/refusals";
import { dereferenceSchema, type JsonSchemaObject } from "../../source/schema";
import { jsonBlock } from "../delivery";

export const INFERENCE_TIMEOUT: Duration.Duration = Duration.seconds(60);
export const MAX_LLM_INPUT_BYTES = 64 * 1024;

export const CLAUDE_CODE_MODEL = "haiku";
export const CLAUDE_CODE_MAX_TOKENS = 64_000;

export const CODEX_EFFORT = "none";
export const CODEX_SERVER_ARGUMENTS = [
  "--disable",
  "plugins",
  "--disable",
  "code_mode_host",
] as const;

export const CODEX_CONFIG: Readonly<Record<string, unknown>> = {
  features: {
    apps: false,
    browser_use: false,
    computer_use: false,
    goals: false,
    image_generation: false,
    in_app_browser: false,
    memories: false,
    multi_agent: false,
    plugins: false,
    skill_mcp_dependency_install: false,
    skill_search: false,
    tool_suggest: false,
    workspace_dependencies: false,
    hooks: false,
    shell_tool: false,
    sleep_tool: false,
    unified_exec: false,
    view_image: false,
  },
  skills: { include_instructions: false, max_context_tokens: 1 },
  web_search: "disabled",
  tools: { experimental_request_user_input: { enabled: false } },
  agents: { enabled: false },
  project_doc_max_bytes: 0,
  model_reasoning_effort: CODEX_EFFORT,
  // The program the user has Codex run after each turn.
  notify: [],
};

export const ANTIGRAVITY_MODEL = "gemini-helium-low";
export const ANTIGRAVITY_AGENT = "leaf-inference";
export const ANTIGRAVITY_AGENT_SINCE = "1.3.4";
export const ANTIGRAVITY_AGENT_HEAD = `---
name: ${ANTIGRAVITY_AGENT}
description: Answers one request as JSON.
tools: []
excludeDefaultComponents: true
subagent: false
---
`;

const JSON_ANSWER_DIRECTIVE =
  "Answer with one JSON value and nothing else: no prose before or after it, and " +
  "no Markdown code fence around it. The value must match this JSON Schema:";

export class RateLimitedError extends Schema.TaggedError<
  RateLimitedError,
  { readonly brand: unique symbol }
>()("RateLimitedError", {
  reason: Schema.String,
}) {
  override get message(): string {
    return this.reason;
  }
}

export class InferenceError extends Schema.TaggedError<
  InferenceError,
  { readonly brand: unique symbol }
>()("InferenceError", {
  reason: Schema.String,
  status: Schema.optional(Schema.Int),
}) {
  override get message(): string {
    return this.reason;
  }
}

interface InferenceUsage {
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
}

export interface InferenceResult {
  readonly value: unknown;
  readonly model: string;
  readonly durationMs: number;
  readonly apiDurationMs?: number | undefined;
  readonly costUsd?: number | undefined;
  readonly usage: InferenceUsage;
}

export const LlmRequestSchema = Schema.Struct({
  input: Schema.String,
  instructions: Schema.optionalKey(Schema.String),
  schema: Schema.Record(Schema.String, Schema.Unknown),
});
export type LlmRequest = typeof LlmRequestSchema.Type;

export interface InferenceRequest {
  readonly input: string;
  readonly pageDir: string;
  readonly schema: JsonSchemaObject;
  readonly instructions: string;
}

/**
 * System prompt for harnesses without native outputSchema: caller instructions
 * followed by the JSON directive and fenced schema.
 */
export const answering = (instructions: string, schema: JsonSchemaObject): string =>
  [instructions, JSON_ANSWER_DIRECTIVE, jsonBlock(schema)]
    .filter((part) => part.length > 0)
    .join("\n\n");

/**
 * Validate `value` against `schema` offline using Draft 2020-12. Returns the
 * value or an error string keeping echoed user prose out of the error.
 */
export const validateAnswer = (
  value: unknown,
  schema: JsonSchemaObject,
  host: string,
):
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly reason: string } => {
  try {
    const deref = dereferenceSchema(schema);
    const err = deref.validateSubschema(deref.root, value);
    if (err !== null) {
      return {
        ok: false,
        reason: `${host}'s answer failed schema validation: ${err.message}`,
      };
    }
    return { ok: true, value };
  } catch (error) {
    return {
      ok: false,
      reason: `${host}'s answer failed schema validation: ${errorMessage(error)}`,
    };
  }
};

/**
 * Parse `text` as JSON and validate against `schema` offline using Draft
 * 2020-12. Returns the decoded value or an error
 * string keeping echoed user prose out of the error.
 */
export const parseAndValidateAnswer = (
  text: string,
  schema: JsonSchemaObject,
  host: string,
):
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly reason: string } => {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      reason: `${host}'s answer is not JSON (${errorMessage(error)})`,
    };
  }
  return validateAnswer(value, schema, host);
};

/** Whether a Codex turn error says that OpenAI refused the request because no money is
 * left for it: a spending limit was reached, the API key's, its project's or its
 * organization's, or the account's quota is used up (`insufficient_quota`). */
export const isSpendLimitReached = (error: unknown): boolean =>
  Predicate.isObject(error) &&
  typeof error["codexErrorInfo"] === "string" &&
  (error["codexErrorInfo"].endsWith("SpendLimitExceeded") ||
    error["codexErrorInfo"] === "usageLimitExceeded");

/** Whether a Codex turn error object indicates HTTP 429 rate limiting. */
export const isCodexRateLimited = (error: unknown): boolean => {
  if (!Predicate.isObject(error)) return false;
  const info = error["codexErrorInfo"];
  if (!Predicate.isObject(info)) return false;
  return Object.values(info).some(
    (variant) => Predicate.isObject(variant) && variant["httpStatusCode"] === 429,
  );
};
