/**
 * A task's tab: its judged and unjudged pairs side by side, then each arm's outputs, with
 * the phases, checks, reviews, request and native evidence of each.
 */
import path from "node:path";
import type { AssertionResult, Sample } from "./eval-records.ts";
import {
  authorLabel,
  checkResults,
  checkSummary,
  finalPhase,
  gradeSummary,
  type JudgedPair,
  measures,
  outcomeTally,
  pairLabel,
  phaseLabel,
  pixels,
  type Records,
  reviews,
  runNames,
  sampleAnchor,
  savedPhases,
  sharedComparison,
  shownCost,
  shownMinutes,
  shownTokens,
  type Task,
  unjudgedPairs,
  upperFirst,
  verdictLine,
} from "./report-data.ts";
import {
  captureErrors,
  comparisonViews,
  type Html,
  joined,
  list,
  markup,
  screensFigure,
  tabGroup,
} from "./report-html.ts";
import { type Evidence, filesIn, isImage } from "./report-io.ts";
import { judgeEvidence } from "./report-overview.ts";

const UNLIKE = "Compared samples have different saved task inputs.";

/** The images a judge of one output left in its evidence directory. */
export const judgeImages = ({ metadata }: AssertionResult): ReadonlyArray<string> =>
  filesIn(metadata?.judge?.metadata?.evidence ?? "").filter(isImage);

const resultFiles = ({ runs }: Sample, evidence: Evidence): Html =>
  joined(
    runs.map((run) =>
      evidence.file(path.join(run, "results.json"), path.basename(run)),
    ),
    " · ",
  );

/** What each order's judgment said, kept under its order, since the two judgments of one
 *  pair often name the same defect. */
const judgeNotes = ({ orders, sides }: JudgedPair): Html => {
  const said = orders.flatMap((order, index) =>
    order === null ? [] : [{ ...order, title: `Order ${index + 1}` }],
  );
  const defects = sides.map((side) => {
    const named = said.flatMap((order) => {
      const found = list(order.defects.get(side) ?? []);
      return found === null ? [] : [markup`<p>${order.title}</p>${found}`];
    });
    return markup`<div><h4>${side.label}: defects the judge named</h4>
      ${named.length > 0 ? named : markup`<p>None named.</p>`}</div>`;
  });
  const reasons = said.map(
    ({ margin, reason, title }) => `${title}: ${reason} (${margin})`,
  );
  return markup`<div class="pair-shots">${defects}</div>
    <details><summary>Judge's reasons</summary>${list(reasons)}</details>`;
};

const pairSection = (
  id: string,
  title: string,
  outputs: ReadonlyArray<{ readonly label: string; readonly sample: Sample }>,
  judged: JudgedPair | null,
  evidence: Evidence,
): Html => {
  const { phases, widths } = outputs[0]!.sample.diagnostics.comparison!;
  const before = phases["_before_decision"];
  const [window, viewport] = Object.entries(widths)[0]!;
  const controls =
    before &&
    outputs.map(({ label, sample }, index) => {
      const screens = evidence.screens(sample, before, window);
      return screensFigure(
        `${id}-before-${index + 1}`,
        label,
        screens,
        pixels(viewport),
      );
    });
  const spent = outputs.map(
    ({ label, sample }) => [label, measures(sample).cost] as const,
  );
  const cost = spent
    .map(([label, value]) => `${label} ${shownCost(value)}`)
    .join(" · ");
  const final = outputs.map((output) => ({ ...output, phase: phases[""]! }));
  const runs = new Set(outputs.flatMap(({ sample }) => sample.runs));
  return markup`<section id="${id}"><h3>${title}</h3>
    ${spent.some(([, value]) => value !== null) && markup`<p class="report-meta">Author cost: ${cost}</p>`}
    ${judged && judgeNotes(judged)}
    ${comparisonViews(id, final, evidence)}
    ${controls && markup`<details><summary>Before the decision: controls at ${pixels(viewport)}</summary><div class="pair-shots">${controls}</div></details>`}
    <details><summary>Saved phases and run provenance</summary>
    <p>The captures show the final saved phase, ${phases[""]}, before the judge's inspection actions.
    ${before && ` This phase follows the request to record the user's decisions as final. The earlier screenshots below show phase ${before}, before the decision; judges operate decision controls on live copies of that phase.`}
    ${" Inspection actions and states, when judged, are retained in the judgment traces."}</p>
    <p>A repeated comparison swaps the pages' left/right positions to check whether the judge's preference changes with presentation order. ${
      judged
        ? "Recorded presentation orders appear above; an unscored order supplies no preference."
        : "This pair has no repeated comparison judgment."
    }</p>
    <p>Runs: ${[...runs].map((run) => path.basename(run)).join(" / ")}</p></details></section>`;
};

/** The task's pairs: each judgment, then the outputs of its two arms no judge compared. */
const pairSections = (
  task: Task,
  judged: ReadonlyArray<JudgedPair>,
  evidence: Evidence,
): ReadonlyArray<Html> => {
  const id = (number: number) => `${task.anchor}-pair-${number}`;
  const compared = new Set<Sample>();
  const sections = judged.map((pair, index) => {
    const title = pairLabel(pair);
    const outputs = pair.sides.flatMap(({ label, sample }) =>
      sample ? [{ label, sample }] : [],
    );
    if (outputs.length < 2) {
      return markup`<p>${title}: saved samples unavailable; ${verdictLine(pair)}.</p>`;
    }
    const samples = outputs.map(({ sample }) => sample);
    if (sharedComparison(samples) === undefined) {
      return markup`<p>${title}: ${UNLIKE} The recorded judgment is retained in the raw results.</p>`;
    }
    for (const sample of samples) compared.add(sample);
    return pairSection(
      id(index + 1),
      `${title}: ${verdictLine(pair)}`,
      outputs,
      pair,
      evidence,
    );
  });
  const next = Math.max(0, ...judged.map(({ pair }) => pair)) + 1;
  const unjudged = unjudgedPairs(task, compared).flatMap((samples, index) =>
    sharedComparison(samples) === undefined
      ? []
      : [
          pairSection(
            id(judged.length + 1 + index),
            `Pair ${next + index}: Compare the outputs`,
            samples.map((sample, at) => ({ label: task.arms[at]!.label, sample })),
            null,
            evidence,
          ),
        ],
  );
  const [first, second] = task.arms;
  const uneven =
    task.arms.length === 2 && first!.samples.length !== second!.samples.length;
  const note = markup`<p>Unmatched samples remain in their arm tabs and the score table.</p>`;
  return [...sections, ...unjudged, ...(uneven ? [note] : [])];
};

/** An output's checks, each model review with its criterion and evidence, and where the
 *  campaign's review cites it. */
const checksAndReviews = (
  sample: Sample,
  cited: ReadonlyMap<string, string>,
  evidence: Evidence,
): Html => {
  const anchor = sampleAnchor(sample);
  const checks = checkResults(sample).map(
    ({ name, outcome }) => markup`<div><dt>${name}</dt><dd>${outcome}</dd></div>`,
  );
  const reviewed = reviews(sample).map(
    ({ criterion, name, reason, status }, index) => markup`
      <section id="${anchor}-review-${index}"><h4>${name} — ${status}</h4><p>${reason}</p>
      ${criterion && markup`<p><strong>Criterion${criterion.negated && " (expects rejection)"}:</strong> ${criterion.text}</p>`}
      </section>`,
  );
  const citations = list(
    [...cited].map(([to, title]) => markup`<a href="#${to}">${title}</a>`),
  );
  const records = (sample.gradingResult?.componentResults ?? []).map(
    (result, index) => {
      const directory = result.metadata?.judge?.metadata?.evidence;
      if (!directory) return null;
      const id = `${anchor}-judge-${index}`;
      const native = ["prompt.txt", "stream.jsonl"].map((name) =>
        evidence.file(path.join(directory, name), `Judge ${name}`),
      );
      return markup`<section id="${id}-record"><h4>Review evidence</h4>
      ${judgeEvidence(judgeImages(result), id, evidence)}<p>${joined(native, " · ")}</p></section>`;
    },
  );
  return markup`<details><summary>Checks and recorded reviews</summary>
    <h4>Execution and page checks</h4>
    <p>These checks establish execution and page validity.</p>
    <dl class="result-list">${checks}</dl>
    ${reviewed.length > 0 ? reviewed : markup`<p>No individual-output quality assessment was recorded.</p>`}
    ${citations && markup`<p>Cited in the review:</p>${citations}`}
    ${records}</details>`;
};

/** One saved phase: its page, and its screens with the first window's in place. */
const phaseView = (
  sample: Sample,
  phase: string,
  label: string,
  evidence: Evidence,
): Html => {
  const id = `${sampleAnchor(sample)}-p${phase}`;
  const windows = Object.keys(sample.diagnostics.comparison!.widths);
  const [primary, ...others] = windows.map((name, index) => {
    const screens = evidence.screens(sample, phase, name);
    const figure = screensFigure(`${id}-${name}-shot`, label, screens, name, {
      caption: false,
    });
    return markup`<section id="${id}-${name}">
      ${index > 0 && markup`<h4>${upperFirst(name)}</h4>`}${figure}</section>`;
  });
  return markup`<p class="sample-links">${evidence.output(sample, phase)}</p>
    ${captureErrors(sample, phase)}
    ${
      primary
        ? markup`<div id="${id}-sizes">${primary}
            ${others.length > 0 && markup`<details><summary>Other captured sizes (${others.length})</summary>${others}</details>`}</div>`
        : markup`<p>No screenshots recorded.</p>`
    }`;
};

const phasesView = (sample: Sample, label: string, evidence: Evidence): Html => {
  const anchor = sampleAnchor(sample);
  const saved = savedPhases(sample).flatMap(([phase, { page }]) =>
    page ? [phase] : [],
  );
  if (saved.length === 0) {
    return markup`<p>No saved page was recorded. ${sample.error}</p>`;
  }
  const final = finalPhase(sample);
  const earlier = saved
    .filter((phase) => phase !== final)
    .map((phase) => {
      const role = phaseLabel(sample, phase);
      const title = `Phase ${phase}`;
      return markup`<details id="${anchor}-p${phase}">
        <summary>${title}${role !== title && ` · ${role.toLowerCase()}`}</summary>
        ${phaseView(sample, phase, label, evidence)}</details>`;
    });
  const last = markup`<section id="${anchor}-p${final}">
    <h3>${phaseLabel(sample, final)} · phase ${final}</h3>
    ${saved.includes(final) && phaseView(sample, final, label, evidence)}</section>`;
  const history = markup`<details id="${anchor}-phases">
    <summary>Earlier phases (${earlier.length})</summary>
    <p>Successive turns with the same author, in chronological order. The frozen request below records the feedback and decisions.</p>
    ${earlier}</details>`;
  return markup`${saved.includes(final) && last}${earlier.length > 0 && history}`;
};

const runDetails = (sample: Sample, evidence: Evidence): Html => {
  const { brief, widths } = sample.diagnostics.comparison!;
  const { author, kind, requested_viewports } = sample.execution_metadata;
  const spent = measures(sample);
  const by = authorLabel(sample);
  const sizes = Object.entries(widths).map(
    ([name, size]) => `${name}: ${pixels(size)}`,
  );
  const sources = savedPhases(sample).flatMap(([phase, { page }]) => {
    if (!page) return [];
    const source = evidence.file(path.join(page, "index.html"), "View HTML source");
    return [markup`Phase ${phase}: ${source}`];
  });
  const facts = Object.entries({
    "Case ID": sample.subject,
    "Result ID": sample.result_id,
    "Output ID": sample.sample,
    Cost: shownCost(spent.cost, "unavailable"),
    "Author time": shownMinutes(spent),
    Tokens: shownTokens(spent),
  });
  const traces = filesIn(sample.work)
    .filter((file) => /\.(?:json|jsonl|txt|log)$/.test(file))
    .map((file) => evidence.file(file));
  return markup`<details class="report-metadata">
    <summary>Request, sources and run details</summary>
    <p>Saved pages preserve the reviewed state and support local navigation. Leaf actions that record edits or decisions require a live page. No agent is connected to these copies.</p>
    <p>${author === null ? by : `Author: ${by} via ${author.harness ?? "no harness"} · ${kind}`}.</p>
    <p>Selected viewport conditions: ${requested_viewports.join(", ")}.</p>
    <p>Captured sizes: ${sizes.join(", ")}.</p>${list(sources)}
    <dl>${facts.map(([name, value]) => markup`<dt>${name}</dt><dd>${value}</dd>`)}</dl>
    <p>${resultFiles(sample, evidence)}</p>
    <pre id="${sampleAnchor(sample)}-request">${brief}</pre>${list(traces)}</details>`;
};

const sampleSection = (
  sample: Sample,
  label: string,
  cited: ReadonlyMap<string, string> = new Map(),
  evidence: Evidence,
): Html => {
  const { diagnostics, error, execution_error } = sample;
  if (diagnostics.comparison === undefined) {
    return markup`<section id="${sampleAnchor(sample)}">
      <h3>${upperFirst(sample.title)} · ${label} · Output ${sample.attempt}</h3>
      <p class="output-status">${runNames(sample)} · ${authorLabel(sample)}</p>
      <p>No saved page or frozen comparison was recorded. ${error}</p>
      <p>${checkSummary(sample)}. Quality: ${gradeSummary(sample)}.</p>
      <p>${resultFiles(sample, evidence)}</p></section>`;
  }
  return markup`<section id="${sampleAnchor(sample)}">
    <p class="output-status">${label} · ${runNames(sample)}</p>
    <p class="output-status">${gradeSummary(sample)}.</p>
    ${execution_error && markup`<p><strong>Execution error:</strong> ${execution_error}</p>`}
    ${checksAndReviews(sample, cited, evidence)}
    ${phasesView(sample, label, evidence)}
    ${runDetails(sample, evidence)}</section>`;
};

/** A task's tab, whose outputs link back to the citations of them in `cited`. */
export const taskTab = (
  task: Task,
  { pairs }: Records,
  cited: ReadonlyMap<Sample, ReadonlyMap<string, string>>,
  evidence: Evidence,
): Html => {
  const { anchor, arms, samples, subject, title } = task;
  const judged = pairs.filter((pair) => pair.subject === subject);
  const compare = pairSections(task, judged, evidence);
  const saved = samples.filter(
    ({ diagnostics }) => diagnostics.comparison !== undefined,
  );
  const unlike = saved.length > 0 && sharedComparison(saved) === undefined;
  const tabs = arms.map((arm, index) => {
    const id = `${anchor}-arm-${index + 1}`;
    const outputs = arm.samples.map((sample) => ({
      id: `${sampleAnchor(sample)}-view`,
      label: `Output ${sample.attempt}`,
      content: sampleSection(sample, arm.label, cited.get(sample), evidence),
    }));
    const [first, ...others] = outputs;
    const content =
      others.length > 0 ? tabGroup(`${id}-outputs`, outputs) : first!.content;
    return { id, label: arm.label, content };
  });
  if (compare.length > 0) {
    tabs.unshift({
      id: `${anchor}-compare`,
      label: "Compare",
      content: markup`${compare}`,
    });
  }
  return markup`<lf-tab id="${anchor}-view" label="${title}" group="Saved outputs">
    <section id="${anchor}"><h2>${title}</h2>
    ${unlike && markup`<p>${UNLIKE} Each output retains its own request and viewport.</p>`}
    ${judged.length > 0 && markup`<p>Pairwise judgments (per pair and persona): ${outcomeTally(judged)}</p>`}
    ${tabGroup(`${anchor}-arms`, tabs)}</section></lf-tab>`;
};
