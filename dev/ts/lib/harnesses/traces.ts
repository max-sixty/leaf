/**
 * An eval's normalized trace: what every harness's child did, in one form.
 *
 * A trace is JSON lines in Claude Code's own record shapes, which the other harnesses'
 * children are translated into, with the driver's records between them (`eval_phase`,
 * `eval_send`, `eval_served`, `eval_status`). It counts as complete when its closing
 * `result` record succeeded. A count or cost that no record reports is `null`, never
 * zero, and so is any sum that would include it.
 */
import * as fsSync from "node:fs";
import { Array as Arr, Predicate } from "effect";
import { priceUsage, type TokenUsage } from "./models.ts";

export interface TraceBlock {
  readonly type: string;
  readonly id?: string;
  readonly name?: string;
  readonly input?: Readonly<Record<string, unknown>>;
  readonly tool_use_id?: string;
  readonly tool_name?: string;
  readonly content?: unknown;
  readonly is_error?: boolean;
  readonly text?: string;
}

export interface TraceRecord {
  readonly type: string;
  readonly harness?: string;
  readonly received_at?: string;
  readonly message?: { readonly content?: string | ReadonlyArray<TraceBlock> };
  readonly session_id?: string;
  readonly model?: string;
  readonly is_error?: boolean;
  readonly result?: string;
  readonly error?: unknown;
  readonly errors?: unknown;
  readonly num_turns?: number;
  readonly duration_ms?: number;
  readonly usage?: TokenUsage | null;
  readonly total_cost_usd?: number | null;
  readonly structured_output?: unknown;
  readonly [field: string]: unknown;
}

export type Trace = ReadonlyArray<TraceRecord>;

/** A phase that never ran has no trace. Retained evidence that is malformed throws. */
export const readTrace = (stream: string): Trace =>
  fsSync.existsSync(stream)
    ? fsSync
        .readFileSync(stream, "utf8")
        .split("\n")
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as TraceRecord)
    : [];

/** A session's records split at its driver's `eval_phase` marks. Each phase opens with
 *  its mark, and records before the first mark are a phase of their own. */
export const phaseTraces = (trace: Trace): ReadonlyArray<Trace> => {
  const phases: Array<Array<TraceRecord>> = [];
  for (const record of trace) {
    if (record.type === "eval_phase" || phases.length === 0) phases.push([]);
    phases.at(-1)!.push(record);
  }
  return phases;
};

const results = (trace: Trace): Trace => trace.filter(({ type }) => type === "result");

/** The closing `result` record, where the child reached one. */
export const traceResult = (trace: Trace): TraceRecord | undefined =>
  results(trace).at(-1);

/** Every content block of every message: tool calls, their results, and text. */
export const blocks = (trace: Trace): ReadonlyArray<TraceBlock> =>
  trace.flatMap(({ message }) =>
    typeof message?.content === "object" ? message.content : [],
  );

export const completed = (trace: Trace): boolean =>
  traceResult(trace)?.is_error === false;

/** Why the author failed, or `null` where it finished. A failed author is a provider's
 *  error, not a judgment of its page. */
export const authorFailure = (trace: Trace): string | null => {
  if (completed(trace)) return null;
  const result = traceResult(trace);
  const error = result?.error || result?.errors;
  return error
    ? `Author did not complete: ${JSON.stringify(error)}`
    : "Author did not complete; no successful closing result in the native trace";
};

/** The sum of `values`, or `null` where there are none or any is unknown. */
export const observedSum = (
  values: Iterable<number | null | undefined>,
): number | null => {
  const observed = Arr.fromIterable(values);
  return observed.length > 0 && observed.every(Predicate.isNotNullish)
    ? observed.reduce<number>((sum, value) => sum + value!, 0)
    : null;
};

const round = (value: number, places: number): number =>
  Math.round(value * 10 ** places) / 10 ** places;

export interface TokenCounts {
  /** Every token read, cached or not. */
  readonly input_tokens: number | null;
  readonly cache_read_input_tokens: number | null;
  readonly cache_creation_input_tokens: number | null;
  readonly output_tokens: number | null;
}

/** What the trace's completed turns used, each counter known or not on its own. */
export const tokenCounts = (trace: Trace): TokenCounts => {
  const usage = results(trace).map((record) => record.usage ?? {});
  return {
    input_tokens: observedSum(
      usage.map((counts) =>
        observedSum([
          counts.input_tokens,
          counts.cache_creation_input_tokens ?? 0,
          counts.cache_read_input_tokens ?? 0,
        ]),
      ),
    ),
    cache_read_input_tokens: observedSum(usage.map((c) => c.cache_read_input_tokens)),
    cache_creation_input_tokens: observedSum(
      usage.map((c) => c.cache_creation_input_tokens),
    ),
    output_tokens: observedSum(usage.map((c) => c.output_tokens)),
  };
};

/** Promptfoo's token counts for `summaries` together, without those unknown. */
export const tokenUsage = (
  summaries: ReadonlyArray<TokenCounts>,
  { includeTotal = false }: { readonly includeTotal?: boolean } = {},
): Partial<Record<"prompt" | "completion" | "cached" | "total", number>> => {
  const prompt = observedSum(summaries.map((s) => s.input_tokens));
  const completion = observedSum(summaries.map((s) => s.output_tokens));
  const cached = observedSum(summaries.map((s) => s.cache_read_input_tokens));
  const total = includeTotal ? observedSum([prompt, completion]) : null;
  return Object.fromEntries(
    Object.entries({ prompt, completion, cached, total }).filter(
      ([, count]) => count !== null,
    ),
  );
};

export interface TraceSummary extends TokenCounts {
  readonly completed: boolean;
  readonly turns: number;
  readonly cost_usd: number | null;
  readonly minutes: number | null;
  readonly reply: string;
}

/** What a trace came to. Its cost is the harness's own where it reports one, as Claude
 *  Code does, and otherwise its turns' tokens at list prices. */
export const traceSummary = (trace: Trace): TraceSummary => {
  const done = traceResult(trace);
  const ended = results(trace);
  const cost =
    done?.total_cost_usd ??
    observedSum(ended.map(({ usage, model }) => priceUsage(usage, model)));
  const duration = observedSum(ended.map((record) => record.duration_ms));
  return {
    completed: completed(trace),
    turns: ended.reduce((turns, record) => turns + (record.num_turns ?? 0), 0),
    cost_usd: cost === null ? null : round(cost, 6),
    minutes: duration === null ? null : round(duration / 60_000, 1),
    ...tokenCounts(trace),
    reply: done?.result || "",
  };
};

/** The summaries of one session's successive phases, each costing only its own work.
 *  Claude Code's `total_cost_usd` counts the whole session so far, so a phase that has
 *  one costs what it adds. The other harnesses report each turn's own tokens. */
export const resumed = (traces: ReadonlyArray<Trace>): ReadonlyArray<TraceSummary> => {
  let before = 0;
  return traces.map((trace) => {
    const summary = traceSummary(trace);
    const cumulative = traceResult(trace)?.total_cost_usd;
    if (cumulative == null) return summary;
    const cost_usd = Math.max(0, round(cumulative - before, 6));
    before = Math.max(before, cumulative);
    return { ...summary, cost_usd };
  });
};
