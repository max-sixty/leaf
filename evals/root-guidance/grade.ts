/**
 * The judge: whether an answer makes the call its situation's rubric describes. It
 * reads the situation, the answer and the rubric, never the root text, and replies
 * `PASS` or `FAIL` with a reason, which is the assertion's reason.
 *
 * Promptfoo's cost counts the subject's calls only, so the result's metadata carries
 * what the judge's call cost.
 */
import type { GradingResult } from "promptfoo";
import { ask, evalJudgeHarness, JUDGE_MODELS } from "../../dev/ts/lib/harnesses/ask.ts";

interface RootGuidanceGradeContext {
  readonly vars: { readonly text: string; readonly ask: string };
  readonly test: { readonly metadata: { readonly rubric: string } };
}

const SYSTEM =
  "You grade one answer against a rubric. Read the situation, the answer and the rubric. Reply with exactly one line: PASS or FAIL, then a dash and at most 15 words of reason. Grade what the answer does, not how well it argues.";

export default async function grade(
  output: string,
  context: RootGuidanceGradeContext,
): Promise<GradingResult> {
  const { text, ask: question } = context.vars;
  const harness = evalJudgeHarness();
  const verdict = await ask({
    harness,
    model: JUDGE_MODELS[harness],
    system: SYSTEM,
    prompt: `Situation:\n${text}\n\nQuestion: ${question}\n\nAnswer:\n${output}\n\nRubric: ${context.test.metadata.rubric}`,
  });
  const reason = verdict.output.trim();
  // The judge sometimes wraps its verdict in Markdown, as `**PASS**`.
  const pass = reason
    .replace(/^[^A-Za-z]+/, "")
    .toUpperCase()
    .startsWith("PASS");
  return { pass, score: pass ? 1 : 0, reason, metadata: { cost: verdict.cost } };
}
