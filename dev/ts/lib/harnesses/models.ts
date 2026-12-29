/**
 * The models developer tooling runs and what they cost, as `dev/arms.json` pins them.
 *
 * `MODELS` are the authors and simulated users, and `JUDGE_MODELS` the graders, kept
 * apart so that changing the author under evaluation never changes who assesses it.
 * `MODEL_PRICES` are official list rates in dollars per million tokens. A family that
 * charges nothing extra to write its cache has no `write_*` rate, and pays `input`.
 */
import pins from "../../../arms.json" with { type: "json" };

interface Rates {
  readonly input: number;
  readonly read: number;
  readonly output: number;
  readonly write_5m?: number;
  readonly write_1h?: number;
}

export const MODELS = pins.models;
export const JUDGE_MODELS = pins.judge_models;

/** A harness an eval judges with, by the name it gives itself, and what an eval of every
 *  harness authors with. */
export type EvalHarness = keyof typeof JUDGE_MODELS;
export const HARNESSES = Object.keys(JUDGE_MODELS) as ReadonlyArray<EvalHarness>;

/** A harness an eval can author with. Pi, on the host's Codex login, authors only where it
 *  is asked for by name, and judges nothing, since it can't hold its answer to a schema. */
export type AgentHarness = EvalHarness | "pi";
export const AGENT_HARNESSES: ReadonlyArray<AgentHarness> = [...HARNESSES, "pi"];

export const isEvalHarness = (name: string): name is EvalHarness =>
  Object.hasOwn(JUDGE_MODELS, name);

export const MODEL_PRICES: Readonly<Record<string, Rates>> = pins.model_prices;

/** Non-overlapping token counts, in the shape every normalized trace records them. */
export interface TokenUsage {
  readonly input_tokens?: number | null | undefined;
  readonly output_tokens?: number | null | undefined;
  readonly cache_read_input_tokens?: number | null | undefined;
  readonly cache_creation_input_tokens?: number | null | undefined;
  readonly cache_creation?:
    | {
        readonly ephemeral_5m_input_tokens?: number | null | undefined;
        readonly ephemeral_1h_input_tokens?: number | null | undefined;
      }
    | null
    | undefined;
}

const MODEL_SUFFIX = /(?:-tiered-[a-z]+|-(?:xhigh|high|medium|low|max))$/;

/** `model`'s list rates, ignoring its context and effort suffixes. */
const modelPrices = (model: string): Rates | undefined =>
  MODEL_PRICES[model] ??
  MODEL_PRICES[model.replace(/\[1m\]$/, "").replace(MODEL_SUFFIX, "")];

/** What `usage` would cost in dollars at API prices, or `null` where `model` has no
 *  rates or the harness didn't report its tokens: an unknown cost is never zero. */
export const priceUsage = (
  usage: TokenUsage | null | undefined,
  model: string | null | undefined,
): number | null => {
  const rates = model ? modelPrices(model) : undefined;
  const { input_tokens: input, output_tokens: output } = usage ?? {};
  if (usage == null || rates === undefined || input == null || output == null) {
    return null;
  }
  const hour = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const minutes =
    usage.cache_creation?.ephemeral_5m_input_tokens ??
    Math.max(0, (usage.cache_creation_input_tokens ?? 0) - hour);
  const write5m = rates.write_5m ?? rates.input;
  const dollarsPerMillion =
    input * rates.input +
    minutes * write5m +
    hour * (rates.write_1h ?? write5m) +
    (usage.cache_read_input_tokens ?? 0) * rates.read +
    output * rates.output;
  return Math.round(dollarsPerMillion) / 1e6;
};
