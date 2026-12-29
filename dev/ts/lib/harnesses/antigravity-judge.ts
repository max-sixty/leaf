/**
 * A Promptfoo grading provider that asks Antigravity, for text rubrics and for ones that
 * look at a run's screenshots.
 *
 * Each call runs one `agy` turn in a home of its own, on the host's login, with no tool
 * but `read_file`, and that only inside `screenshots` (`antigravity.ts`:
 * `antigravityJudgment`). Promptfoo's own process does it.
 */
import * as path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect } from "effect";
import type { ApiProvider, ProviderResponse } from "promptfoo";
import { antigravityJudgment } from "./antigravity.ts";
import type { JsonRecord } from "./child.ts";
import { scratch } from "./sandbox.ts";
import { tokenUsage, traceResult, traceSummary } from "./traces.ts";

const JUDGE_MINUTES = 15;

export interface AntigravityJudgeConfig {
  readonly model: string;
  /** The only directory the judge may read, if any. */
  readonly screenshots?: string | null;
  /** The JSON Schema its answer holds to. */
  readonly output_schema?: JsonRecord | null;
}

const judge = Effect.fn("antigravityJudge")(function* (
  { model, screenshots, output_schema }: AntigravityJudgeConfig,
  prompt: string,
) {
  const cwd = yield* scratch;
  const { trace, exitCode, stderr } = yield* antigravityJudgment({
    cwd,
    prompt,
    model,
    evidence: screenshots ?? null,
    schema: output_schema ?? undefined,
    stderr: path.join(path.dirname(cwd), "err.txt"),
    limit: `${JUDGE_MINUTES} minutes`,
  });
  if (exitCode === null) {
    return { error: `Antigravity judge timed out after ${JUDGE_MINUTES} minutes` };
  }
  const result = traceResult(trace);
  if (result === undefined || result.is_error) {
    const { error } = result ?? {};
    const detail =
      (typeof error === "string"
        ? error
        : error != null
          ? JSON.stringify(error)
          : "") ||
      stderr.trim() ||
      `agy exited ${exitCode} without a result`;
    return { error: `Antigravity judge failed: ${detail}` };
  }
  const summary = traceSummary(trace);
  return {
    output:
      result.structured_output === undefined
        ? summary.reply
        : JSON.stringify(result.structured_output),
    tokenUsage: tokenUsage([summary], { includeTotal: true }),
    ...(summary.cost_usd === null ? {} : { cost: summary.cost_usd }),
    metadata: {
      harness: "antigravity",
      model,
      conversation_id: result.session_id || null,
    },
  };
}, Effect.scoped);

export default class AntigravityJudge implements ApiProvider {
  readonly config: AntigravityJudgeConfig;

  constructor({ config }: { readonly config: AntigravityJudgeConfig }) {
    this.config = config;
  }

  id(): string {
    // Promptfoo's `agent-rubric` takes only providers whose id has a prefix it knows,
    // and it doesn't know Antigravity's.
    return "opencode:antigravity-judge";
  }

  callApi(prompt: string): Promise<ProviderResponse> {
    return judge(this.config, prompt).pipe(
      Effect.provide(BunServices.layer),
      Effect.runPromise,
    );
  }
}
