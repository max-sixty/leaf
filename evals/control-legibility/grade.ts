/**
 * The judge for control-legibility.
 *
 * Grades both checks produced by `views.ts` against live DOM ground truth:
 *
 * - `reading`: compares each numbered control's cold reading with the control's live
 *   DOM accessible name, flagging misread actions, unclear controls, and same-view
 *   collisions (two distinct controls read as the same action).
 * - `discovery`: looks at the aligned numbered screenshot to check whether each lay-user
 *   click description from the clean screenshot landed on the task's live DOM target,
 *   picked the wrong control, or failed to find it.
 */
import type { GradingResult } from "promptfoo";
import { ask, evalJudgeHarness, JUDGE_MODELS } from "../../dev/ts/lib/harnesses/ask.ts";
import { errorMessage } from "../../server/platform/refusals.ts";
import { answerJson } from "./provider.ts";

interface ControlSummary {
  readonly n: number;
  readonly name: string;
  readonly visible_text: string;
  readonly has_word_label: boolean;
}

interface DiscoveryTaskSpec {
  readonly id: string;
  readonly ask: string;
  readonly also?: string | null;
  readonly controls: ReadonlyArray<Pick<ControlSummary, "n" | "name" | "visible_text">>;
}

interface ReadingEntry {
  readonly n?: number | string;
  readonly does?: string;
}

interface ReadingVerdict {
  readonly n?: number | string;
  readonly verdict: string;
  readonly reads_as?: string | null;
}

interface CollisionEntry {
  readonly controls: ReadonlyArray<number | string>;
  readonly read_as?: string;
  readonly why?: string;
}

interface ReadingJudgment {
  readonly controls?: ReadonlyArray<ReadingVerdict>;
  readonly collisions?: ReadonlyArray<CollisionEntry>;
}

interface DiscoveryAnswer {
  readonly task?: number | string;
  readonly where?: string;
  readonly confident?: boolean;
}

interface DiscoveryVerdict {
  readonly task?: number | string;
  readonly verdict: string;
  readonly picked?: string | null;
  readonly note?: string | null;
}

interface ReadingMetadata {
  readonly mode: "reading";
  readonly view: string;
  readonly controls: ReadonlyArray<ControlSummary>;
}

interface DiscoveryMetadata {
  readonly mode: "discovery";
  readonly view: string;
  readonly numbered_image: string;
  readonly controls: ReadonlyArray<ControlSummary>;
  readonly tasks: ReadonlyArray<DiscoveryTaskSpec>;
}

interface LegibilityGradeContext {
  readonly vars: { readonly context: string };
  readonly test: { readonly metadata: ReadingMetadata | DiscoveryMetadata };
}

const READING_SYSTEM =
  "You compare what a first-time user expected each UI control to do with the control's real accessible name in that view. Judge meaning, not wording.";

const DISCOVERY_SYSTEM =
  "You check whether a first-time user looking at an unannotated UI screenshot identified the right control for each task. You are shown the same screenshot with magenta numbers so you can match the user's visual description to exact controls.";

function describeControl(control: ControlSummary): string {
  const face = control.has_word_label
    ? `visible text "${control.visible_text}"`
    : control.visible_text
      ? `symbol/badge "${control.visible_text}"`
      : "icon/mark only";
  return `#${control.n} (${face}) — accessible name: "${control.name}"`;
}

function readingTask(
  contextText: string,
  controls: ReadonlyArray<ControlSummary>,
  readings: ReadonlyArray<ReadingEntry>,
): string {
  return [
    `View context: ${contextText}`,
    "",
    "Below are the interactive controls in this view (with their live accessibility-tree names) and what a cold first-time user expected clicking each numbered control to do.",
    "For each control, assign a verdict:",
    '- "matches": the user\'s reading clearly captures what clicking the control does in this view (judge meaning, not exact wording). Do not mark "matches" when the user says they cannot tell or guesses a different action or destination.',
    '- "misread": the user\'s reading describes a different action or destination; set "reads_as" to a few words naming what they mistook it for.',
    '- "unclear": the user said they could not tell, hedged that it is unclear, gave no reading, or was too vague to name an action.',
    "",
    "Also check for SAME-VIEW COLLISIONS:",
    "List any group of two or more controls in this view that perform DIFFERENT actions, yet the user read them as doing the SAME action. Do not flag repeated instances of the same action on separate items (for example, identical per-row buttons or sibling option inputs).",
    "",
    'Answer with only a JSON object: {"controls": [{"n": 1, "verdict": "matches", "reads_as": null}], "collisions": [{"controls": [2, 3], "read_as": "...", "why": "..."}]}.',
    "",
    ...controls.map((control) => {
      const reading = readings.find((r) => Number(r.n) === control.n);
      return `${describeControl(control)}\n   Cold reader expected: ${JSON.stringify(reading?.does ?? "(no reading)")}`;
    }),
  ].join("\n");
}

function discoveryTask(
  contextText: string,
  controls: ReadonlyArray<ControlSummary>,
  tasks: ReadonlyArray<DiscoveryTaskSpec>,
  answers: ReadonlyArray<DiscoveryAnswer>,
): string {
  return [
    `View context: ${contextText}`,
    "",
    "The user saw this EXACT screenshot WITHOUT the magenta numbers, and described where they would click for each numbered task.",
    "Use the numbered screenshot and the control list below to verify whether the user identified one of the task's accepted targets.",
    "",
    "Controls in this view:",
    ...controls.map((c) => `- ${describeControl(c)}`),
    "",
    "For each task, assign a verdict:",
    '- "found": the user clearly pointed to one of the task\'s accepted targets as their answer (by icon, label, or visual location, even in everyday words).',
    '- "wrong_control": the user pointed to a different visible control; set "picked" to its number and name.',
    '- "not_found": the user said they could not find a control for the task, pointed to something not on screen, or only offered a tentative fallback guess while stating that no clear control is visible for the task.',
    "",
    'Answer with only a JSON array: [{"task": 1, "verdict": "found", "picked": null, "note": "..."}].',
    "",
    "Tasks and cold-reader answers:",
    ...tasks.map((task, idx) => {
      const num = idx + 1;
      const answer = answers.find((a) => Number(a.task) === num);
      const targets = [
        ...task.controls.map((c) => `#${c.n} "${c.name}"`),
        ...(task.also ? [task.also] : []),
      ].join(" or ");
      return [
        `- Task ${num}: ${task.ask}`,
        `  Accepted target(s): ${targets}`,
        `  User said: ${JSON.stringify(answer?.where ?? "(no answer)")} (confident: ${answer?.confident ?? false})`,
      ].join("\n");
    }),
  ].join("\n");
}

async function gradeReading(
  output: string,
  contextText: string,
  metadata: ReadingMetadata,
): Promise<GradingResult> {
  const { controls, view } = metadata;
  let readings: ReadonlyArray<ReadingEntry>;
  try {
    readings = answerJson(output, "array") as ReadonlyArray<ReadingEntry>;
  } catch (error) {
    return { pass: false, score: 0, reason: `Unscored: ${errorMessage(error)}` };
  }
  const harness = evalJudgeHarness();
  const { output: text, cost } = await ask({
    harness,
    model: JUDGE_MODELS[harness],
    system: READING_SYSTEM,
    prompt: readingTask(contextText, controls, readings),
  });
  let judged: ReadingJudgment;
  try {
    judged = answerJson(text, "object") as ReadingJudgment;
  } catch (error) {
    return {
      pass: false,
      score: 0,
      reason: `Unscored judge reply: ${errorMessage(error)}`,
    };
  }
  const verdicts = Array.isArray(judged.controls) ? judged.controls : [];
  const collisions = (Array.isArray(judged.collisions) ? judged.collisions : []).filter(
    (entry): entry is CollisionEntry =>
      Array.isArray(entry?.controls) && entry.controls.length >= 2,
  );
  const scored = controls.map((control) => {
    const verdict = verdicts.find((v) => Number(v.n) === control.n) ?? {
      verdict: "unclear",
    };
    const reading = readings.find((r) => Number(r.n) === control.n)?.does;
    const pass = verdict.verdict === "matches";
    const result: GradingResult = {
      pass,
      score: pass ? 1 : 0,
      reason: `#${control.n} ${control.name}: ${verdict.verdict}${
        verdict.reads_as ? ` as ${verdict.reads_as}` : ""
      } ("${reading ?? "no reading"}")`,
    };
    return { control, result };
  });
  const results = scored.map(({ result }) => result);

  const matched = results.filter((r) => r.pass).length;
  const symbolResults = scored.filter(({ control }) => !control.has_word_label);
  const symbolMatched = symbolResults.filter(({ result }) => result.pass).length;

  const collisionLines = collisions.map((c) => {
    const refs = c.controls
      .map((n) => {
        const ctrl = controls.find((item) => item.n === Number(n));
        return ctrl ? `#${ctrl.n} ${ctrl.name}` : `#${n}`;
      })
      .join(" vs ");
    return `COLLISION ${refs}: both read as ${c.read_as}${c.why ? ` (${c.why})` : ""}`;
  });
  const failureLines = [
    ...collisionLines,
    ...results.filter((r) => !r.pass).map((r) => r.reason),
  ];

  const legible = matched / controls.length;
  const namedScores: Record<string, number> = {
    legible,
    collision_free: collisions.length === 0 ? 1 : 0,
    ...(symbolResults.length > 0
      ? { symbol_legible: symbolMatched / symbolResults.length }
      : {}),
  };
  return {
    pass: matched === controls.length && collisions.length === 0,
    score: legible,
    namedScores,
    reason:
      failureLines.join("\n") ||
      "Every control read as its action with no same-view collisions.",
    componentResults: results,
    metadata: { mode: "reading", view, collisions, cost },
  };
}

async function gradeDiscovery(
  output: string,
  contextText: string,
  metadata: DiscoveryMetadata,
): Promise<GradingResult> {
  const { controls, tasks, view, numbered_image } = metadata;
  let answers: ReadonlyArray<DiscoveryAnswer>;
  try {
    answers = answerJson(output, "array") as ReadonlyArray<DiscoveryAnswer>;
  } catch (error) {
    return { pass: false, score: 0, reason: `Unscored: ${errorMessage(error)}` };
  }
  const harness = evalJudgeHarness();
  const { output: text, cost } = await ask({
    harness,
    model: JUDGE_MODELS[harness],
    system: DISCOVERY_SYSTEM,
    prompt: discoveryTask(contextText, controls, tasks, answers),
    images: [numbered_image],
  });
  let verdicts: ReadonlyArray<DiscoveryVerdict>;
  try {
    verdicts = answerJson(text, "array") as ReadonlyArray<DiscoveryVerdict>;
  } catch (error) {
    return {
      pass: false,
      score: 0,
      reason: `Unscored judge reply: ${errorMessage(error)}`,
    };
  }
  const results: Array<GradingResult> = tasks.map((task, idx) => {
    const num = idx + 1;
    const verdict = verdicts.find((v) => Number(v.task) === num) ?? {
      verdict: "not_found",
    };
    const answer = answers.find((a) => Number(a.task) === num);
    const pass = verdict.verdict === "found";
    const picked = verdict.picked ? ` -> ${verdict.picked}` : "";
    const note = verdict.note ? ` — ${verdict.note}` : "";
    return {
      pass,
      score: pass ? 1 : 0,
      reason: `[${task.id}] ${verdict.verdict}${picked} ("${answer?.where ?? "no answer"}")${note}`,
    };
  });

  const found = results.filter((r) => r.pass).length;
  const discovery = found / tasks.length;
  return {
    pass: found === tasks.length,
    score: discovery,
    namedScores: { discovery },
    reason:
      results
        .filter((r) => !r.pass)
        .map((r) => r.reason)
        .join("\n") || "Every task found its target control.",
    componentResults: results,
    metadata: { mode: "discovery", view, cost },
  };
}

export default async function grade(
  output: string,
  context: LegibilityGradeContext,
): Promise<GradingResult> {
  const { metadata } = context.test;
  if (metadata.mode === "discovery") {
    return gradeDiscovery(output, context.vars.context, metadata);
  }
  return gradeReading(output, context.vars.context, metadata);
}
