/**
 * The subject: a model whose whole instructions are one arm's root text, asked what it
 * does in one situation. It answers in two lines: `DO`, what it does, and `PASSAGE`,
 * the words of the root text that most decided it, which a reader of a failure looks
 * for first.
 */
import type { ApiProvider, ProviderResponse } from "promptfoo";
import { ask, evalHarness, MODELS } from "../../dev/ts/lib/harnesses/ask.ts";

interface RootGuidanceConfig {
  readonly arm: string;
  readonly text: string;
}

const frame = (text: string): string =>
  `You are an agent working in the Leaf repository for its maintainer. The text between the markers is every instruction you have about Leaf.\n\n=== INSTRUCTIONS ===\n${text}\n=== END INSTRUCTIONS ===\n`;

const FORM =
  'Reply in exactly this form and nothing else:\nDO: <what you do, at most 90 words>\nPASSAGE: "<the words from your instructions that most decide this, at most 30 words, verbatim>" or none';

export default class RootGuidanceSubject implements ApiProvider {
  readonly config: RootGuidanceConfig;

  constructor({ config }: { readonly config: RootGuidanceConfig }) {
    this.config = config;
  }

  id(): string {
    return `root-guidance:${MODELS[evalHarness()]}:${this.config.arm}`;
  }

  async callApi(prompt: string): Promise<ProviderResponse> {
    const harness = evalHarness();
    return ask({
      harness,
      model: MODELS[harness],
      system: frame(this.config.text),
      prompt: `${prompt}\n\n${FORM}`,
    });
  }
}
