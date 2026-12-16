/**
 * The judge for control-legibility.
 *
 * Grades both checks produced by `views.py` against live DOM ground truth:
 *
 * - `reading`: compares each numbered control's cold reading with the control's live
 *   DOM accessible name, flagging misread actions, unclear symbols, and same-view
 *   collisions (two distinct controls read as the same action).
 * - `discovery`: looks at the aligned numbered screenshot to check whether each lay-user
 *   click description from the clean screenshot landed on the task's live DOM target,
 *   picked the wrong control, or failed to find it.
 */
import { readFile } from "node:fs/promises";
import { JUDGE_MODELS } from "../../dev/leaf_dev/arms.mjs";
import { ask } from "../../dev/leaf_dev/claude_ask.mjs";
import { answerJson } from "./provider.mjs";

const READING_SYSTEM =
  "You compare what a first-time user expected each UI control to do with the control's real accessible name in that view. Judge meaning, not wording.";

const DISCOVERY_SYSTEM =
  "You check whether a first-time user looking at an unannotated UI screenshot identified the right control for each task. You are shown the same screenshot with magenta numbers so you can match the user's visual description to exact controls.";

function describeControl(control) {
  const face = control.has_word_label
    ? `visible text "${control.visible_text}"`
    : control.visible_text
      ? `symbol/badge "${control.visible_text}"`
      : "icon/mark only";
  const icon = control.icon ? `, icon "${control.icon}"` : "";
  return `#${control.n} (${face}${icon}) — accessible name: "${control.name}"`;
}

function readingTask(contextText, controls, readings) {
  return [
    `View context: ${contextText}`,
    "",
    "Below are the interactive controls in this view (with their live DOM accessible names) and what a cold first-time user expected clicking each numbered control to do.",
    "For each control, assign a verdict:",
    '- "matches": the user\'s reading clearly captures what clicking the control does in this view (judge meaning, not exact wording; e.g. "throw away my edits" matches "Discard", "jump to where this is on the page" matches "Show" or "Show on page", "toggle this option" matches an option checkbox). Do NOT mark "matches" if the user says they can\'t tell / it is unclear, or guesses a different destination (e.g. guessing "opens comments/notifications" for "Page menu").',
    '- "misread": the user\'s reading describes a different action or destination; set "reads_as" to a few words naming what they mistook it for.',
    '- "unclear": the user said they could not tell, hedged that it is unclear, gave no reading, or was too vague to name an action.',
    "",
    "Also check for SAME-VIEW COLLISIONS:",
    "List any group of two or more controls in this view that perform DIFFERENT actions, yet the user read them as doing the SAME action (e.g. reading both 'Discard' and 'Dismiss thread view' as 'cancel/close', or two distinct toolbar buttons as the same action). Do NOT flag repeated instances of the same action on different items (such as two 'Show' buttons on different cards, or sibling option checkboxes/comment markers).",
    "",
    'Answer with only a JSON object: {"controls": [{"n": 1, "verdict": "matches", "reads_as": null}], "collisions": [{"controls": [2, 3], "read_as": "...", "why": "..."}]}.',
    "",
    ...controls.map((control) => {
      const reading = readings.find((r) => Number(r.n) === control.n);
      return `${describeControl(control)}\n   Cold reader expected: ${JSON.stringify(reading?.does ?? "(no reading)")}`;
    }),
  ].join("\n");
}

function discoveryTask(contextText, controls, tasks, answers) {
  return [
    `View context: ${contextText}`,
    "",
    "The user saw this EXACT screenshot WITHOUT the magenta numbers, and described where they would click for each task.",
    "Use the numbered screenshot and the control list below to verify whether the user identified one of the task's target controls.",
    "",
    "Controls in this view:",
    ...controls.map((c) => `- ${describeControl(c)}`),
    "",
    "For each task, assign a verdict:",
    '- "found": the user clearly pointed to one of the task\'s target controls as their answer (by icon, label, or visual location, even in everyday words).',
    '- "wrong_control": the user pointed to a different visible control; set "picked" to its number and name (e.g. "#2 Dismiss thread view").',
    '- "not_found": the user said they could not find a control for the task, pointed to something not on screen, or only offered a hesitant guess while saying they don\'t see a clear control for it (e.g. confident: false and "I don\'t see a control for X; possibly Y though it may do Z instead").',
    "",
    'Answer with only a JSON array: [{"id": "...", "verdict": "found", "picked": null, "note": "..."}].',
    "",
    "Tasks and cold-reader answers:",
    ...tasks.map((task) => {
      const answer = answers.find((a) => a.id === task.id);
      const targets = task.controls.map((c) => `#${c.n} "${c.name}"`).join(" or ");
      return [
        `- [${task.id}] Task: ${task.ask}`,
        `  Target control(s): ${targets}`,
        `  User said: ${JSON.stringify(answer?.where ?? "(no answer)")} (confident: ${answer?.confident ?? false})`,
      ].join("\n");
    }),
  ].join("\n");
}

async function gradeReading(output, context) {
  const { controls, view } = context.test.metadata;
  let readings;
  try {
    readings = answerJson(output, "array");
  } catch (error) {
    return { pass: false, score: 0, reason: `Unscored: ${error.message}` };
  }
  const { text, cost } = await ask({
    model: JUDGE_MODELS["claude-code"],
    system: READING_SYSTEM,
    content: [
      { type: "text", text: readingTask(context.vars.context, controls, readings) },
    ],
  });
  let judged;
  try {
    judged = answerJson(text, "object");
  } catch (error) {
    return { pass: false, score: 0, reason: `Unscored judge reply: ${error.message}` };
  }
  const verdicts = Array.isArray(judged.controls) ? judged.controls : [];
  const collisions = (Array.isArray(judged.collisions) ? judged.collisions : []).filter(
    (entry) => Array.isArray(entry?.controls) && entry.controls.length >= 2,
  );
  const results = controls.map((control) => {
    const verdict = verdicts.find((v) => Number(v.n) === control.n) ?? {
      verdict: "unclear",
    };
    const reading = readings.find((r) => Number(r.n) === control.n)?.does;
    const pass = verdict.verdict === "matches";
    return {
      pass,
      score: pass ? 1 : 0,
      reason: `#${control.n} ${control.name}: ${verdict.verdict}${
        verdict.reads_as ? ` as ${verdict.reads_as}` : ""
      } ("${reading ?? "no reading"}")`,
    };
  });

  const matched = results.filter((r) => r.pass).length;
  const symbolIndices = controls
    .map((c, idx) => (c.has_word_label ? -1 : idx))
    .filter((idx) => idx >= 0);
  const symbolMatched = symbolIndices.filter((idx) => results[idx].pass).length;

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
  const namedScores = {
    legible,
    collision_free: collisions.length === 0 ? 1 : 0,
    ...(symbolIndices.length
      ? { symbol_legible: symbolMatched / symbolIndices.length }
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

async function gradeDiscovery(output, context) {
  const { controls, tasks, view, numbered_image } = context.test.metadata;
  let answers;
  try {
    answers = answerJson(output, "array");
  } catch (error) {
    return { pass: false, score: 0, reason: `Unscored: ${error.message}` };
  }
  const image = await readFile(numbered_image);
  const { text, cost } = await ask({
    model: JUDGE_MODELS["claude-code"],
    system: DISCOVERY_SYSTEM,
    content: [
      {
        type: "image",
        source: {
          type: "base64",
          media_type: "image/png",
          data: image.toString("base64"),
        },
      },
      {
        type: "text",
        text: discoveryTask(context.vars.context, controls, tasks, answers),
      },
    ],
  });
  let verdicts;
  try {
    verdicts = answerJson(text, "array");
  } catch (error) {
    return { pass: false, score: 0, reason: `Unscored judge reply: ${error.message}` };
  }
  const results = tasks.map((task) => {
    const verdict = verdicts.find((v) => v.id === task.id) ?? {
      verdict: "not_found",
    };
    const answer = answers.find((a) => a.id === task.id);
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

export default async function grade(output, context) {
  if (context.test.metadata.mode === "discovery") {
    return gradeDiscovery(output, context);
  }
  return gradeReading(output, context);
}
