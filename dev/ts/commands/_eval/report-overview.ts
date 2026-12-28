/**
 * The report's overview tabs, which scan across tasks: what judges preferred between Leaf
 * and plain HTML, those pairs side by side, every output's scores, and what exploration
 * observed.
 */
import path from "node:path";
import { getOrInsert } from "../../../../server/records/events.ts";
import {
  authorLabel,
  checkSummary,
  conditionName,
  desktopFirst,
  digest,
  finalPhase,
  type FormatPair,
  formatPairs,
  gradeSummary,
  type JudgedPair,
  measures,
  orderOutcomes,
  pixels,
  plural,
  type Records,
  runNames,
  sampleAnchor,
  sentence,
  shownCost,
  sortedBy,
} from "./report-data.ts";
import {
  captureErrors,
  type Html,
  image,
  joined,
  list,
  markup,
  type Part,
} from "./report-html.ts";
import { type Evidence, undrawable } from "./report-io.ts";

const headings = (names: ReadonlyArray<string>): Html =>
  markup`<thead><tr>${names.map((name) => markup`<th scope="col">${name}</th>`)}</tr></thead>`;

const results = (run: string): string => path.join(run, "results.json");

/** A dot for each order's verdict between Leaf and plain HTML. */
const preferenceChart = (pairs: ReadonlyArray<JudgedPair>): Html => {
  const points = pairs.flatMap((pair) =>
    orderOutcomes(pair).flatMap(({ label: category, side }, index) => {
      const { persona, subject: task } = pair;
      return side === null ? [] : [{ task, category, order: index + 1, persona }];
    }),
  );
  if (points.length === 0) {
    return markup`<p>No completed Plain HTML/Leaf pair judgments are available to plot.</p>`;
  }
  const tasks = [...new Set(points.map(({ task }) => task))].sort();
  const personas = [...new Set(points.map(({ persona }) => persona))].sort();
  const options = String.raw`({
  ariaLabel: "Overall Plain HTML versus Leaf preferences for both presentation orders, on five ordinal categories. Exact outcomes and sources follow in the table.",
  marginLeft: width < 650 ? 110 : 155, marginRight: 25,
  marginBottom: width < 650 ? 65 : 40,
  x: {type: "point", domain: ["HTML clear", "HTML slight", "Tie", "Leaf slight", "Leaf clear"], label: null,
    tickFormat: d => width < 650 ? d.replace(" ", "\n") : d},
  y: {type: "point", domain: ${JSON.stringify(tasks)}, label: null,
    tickFormat: d => d.replaceAll("-", width < 650 ? "\n" : " ")},
  color: {legend: true, domain: ${JSON.stringify(personas)}},
  marks: [
    Plot.ruleX(["Tie"], {stroke: "var(--lf-rule)"}),
    ...${JSON.stringify(personas)}.flatMap((persona, index, all) => [1, 2].map(order =>
      Plot.dot(${JSON.stringify(points)}.filter(d => d.persona === persona && d.order === order), {
        x: "category", y: "task", fill: "persona", r: 4,
        dx: (index - (all.length - 1) / 2) * 10,
        dy: order === 1 ? -5 : 5,
      })
    ))
  ]
})`;
  const height = Math.max(300, tasks.length * 44 + 100);
  return markup`<lf-chart id="format-preferences" data-height="${height}"><pre>${options}</pre></lf-chart>`;
};

/** Each presentation order's preference, plotted for format pairs and listed for all. */
export const judgePreferences = ({ pairs }: Records, evidence: Evidence) => {
  if (pairs.length === 0) return null;
  // One plain HTML output can stand as the control of several Leaf ones.
  const uses = new Map<string, Set<string>>();
  for (const { sides } of pairs) {
    const compared = sides.map(({ column, name }) => `${column} ${name}`).join("\n");
    for (const { condition, sample } of sides) {
      if (condition !== "html" || !sample) continue;
      getOrInsert(uses, sample.work, () => new Set()).add(compared);
    }
  }
  const inOrder = sortedBy(pairs, (pair) => [pair.subject, pair.pair, pair.persona]);
  const rows = inOrder.map((pair) => {
    const samples = pair.sides.map(({ column, condition, name, sample }) => {
      const code = markup`<code>${name}</code>`;
      const link = sample
        ? markup`<a href="#${sampleAnchor(sample)}">${code}</a>`
        : code;
      const reused = condition === "html" && uses.get(sample!.work)!.size > 1;
      return markup`${conditionName(condition) ?? column}: ${link}${reused && " (reused control)"}`;
    });
    return markup`<tr><th scope="row">${pair.subject}</th><td>${pair.persona}</td>
      <td>${joined(samples, "<br>")}</td>
      ${orderOutcomes(pair).map(({ label }) => markup`<td>${label}</td>`)}
      <td>${evidence.file(results(pair.run), `Native pair ${pair.pair}`)}</td></tr>`;
  });
  return markup`<lf-tab id="judge-preferences" label="Judge preferences" group="Overview">
    <section id="preference-overview"><h2>Leaf and Plain HTML: judge preferences</h2>
    <p>The five categories are ordinal judgments, not continuous quality scores. Each dot is one completed presentation-order judgment; multiple orders or judge personas are not separate author replications. Only Plain HTML/Leaf pairs appear on this axis, and the comparisons are unordered. Absolute quality grades remain in the <a href="#scores">output index</a>.</p>
    ${preferenceChart(inOrder)}
    <details open><summary>Exact native outcomes and sources</summary>
    <table id="preference-outcomes">
    ${headings(["Task", "Persona", "Saved samples", "Order 1", "Order 2", "Source"])}
    <tbody>${rows}</tbody></table></details></section></lf-tab>`;
};

const TONES: Readonly<Record<string, string>> = { leaf: " ok", html: " danger" };

/** The first window either side was captured in, desktop before the rest, and what each
 *  side's final page showed there. */
const primaryView = ({ comparison, html, leaf }: FormatPair, evidence: Evidence) => {
  const views = desktopFirst(comparison).map(([name, size]) => {
    const [ofLeaf, ofHtml] = [leaf, html].map(
      (sample) => evidence.screens(sample, finalPhase(sample), name)[0],
    );
    return { name, size: pixels(size), leaf: ofLeaf, html: ofHtml };
  });
  return views.find((view) => view.leaf ?? view.html) ?? views[0];
};

const costs = ({ html, leaf }: FormatPair) => ({
  leaf: measures(leaf).cost,
  html: measures(html).cost,
});

/** The mean cost of the pairs whose both sides recorded one. A grading passed beside the
 *  run it graded names the same authors, whose spending counts once. */
const pairedCost = (rows: ReadonlyArray<FormatPair>): string | null => {
  const authored = new Map(
    rows.map((row) => [JSON.stringify([row.leaf.origin, row.html.origin]), costs(row)]),
  );
  const known = [...authored.values()].flatMap(({ html, leaf }) =>
    leaf === null || html === null ? [] : [{ leaf, html }],
  );
  if (known.length === 0) return null;
  const leaf = known.reduce((sum, cost) => sum + cost.leaf, 0) / known.length;
  const html = known.reduce((sum, cost) => sum + cost.html, 0) / known.length;
  const scope =
    known.length < authored.size ? ` (${known.length}/${authored.size} pairs)` : "";
  const ratio = html > 0 ? ` (${(leaf / html).toFixed(2)}×)` : "";
  return `${known.length > 1 ? "mean cost" : "cost"}${scope}: Leaf ${shownCost(leaf)} vs. Plain HTML ${shownCost(html)}${ratio}`;
};

const judgeOf = ({ judge, run }: JudgedPair): string => judge ?? path.basename(run);

const meta = (text: string): Html => markup`<small class="report-meta">${text}</small>`;

/** Matched Leaf and plain HTML outputs side by side, for quick scanning. The judges' prose
 *  stays out, since it names the pages by the blind letters each order swapped; each title
 *  opens the task's tab, which holds both orders' reasons. */
export const visualPairs = ({ pairs, tasks }: Records, evidence: Evidence) => {
  const rows = formatPairs(tasks, pairs);
  if (rows.length === 0) return null;
  const views = rows.map((row) => primaryView(row, evidence));
  const windows = new Set(views.flatMap((v) => (v ? [`${v.name} (${v.size})`] : [])));
  const judged = rows.flatMap((row) => row.judged);
  const judges = new Set(judged.map(judgeOf));
  const summary = [
    plural(rows.length, "pair"),
    windows.size === 1 && [...windows][0],
    judges.size === 1 &&
      judged.some(({ judge }) => judge) &&
      `judge: ${[...judges][0]}`,
    pairedCost(rows),
    judged.length > 0 && "ordered: HTML, split or tie, Leaf, unscored, unjudged",
  ].filter(Boolean);

  const body = rows.map((row, index) => {
    const { html, leaf, task } = row;
    const view = views[index];
    const id = `visual-pair-${digest(`${task.subject} ${leaf.identity} ${html.identity}`)}`;
    const verdicts = sortedBy(row.judged, (pair) => [
      judgeOf(pair),
      path.basename(pair.run),
      pair.pair,
      pair.persona,
    ]).map((pair) => {
      const tags = orderOutcomes(pair).map(
        ({ label, side }) =>
          markup`<span class="lf-tag${TONES[side ?? ""]}">${label}</span>`,
      );
      const by = judges.size > 1 ? `${judgeOf(pair)} · ${pair.persona}` : pair.persona;
      return markup`<div class="visual-pair-verdict">${meta(by)} ${joined(tags, " ")}</div>`;
    });
    const cost = costs(row);
    const siblings = rows.filter((other) => other.task === task);
    const head: ReadonlyArray<Part> = [
      markup`<a class="visual-pair-title" href="#${task.anchor}-view">${task.title}</a>`,
      siblings.length > 1 && meta(`Output ${leaf.attempt} / ${html.attempt}`),
      windows.size > 1 && view && meta(`${view.name} · ${view.size}`),
      verdicts.length === 0 && judged.length > 0
        ? markup`<div class="visual-pair-verdict"><span class="lf-tag">Unjudged</span></div>`
        : verdicts,
      (cost.leaf !== null || cost.html !== null) &&
        meta(`Leaf ${shownCost(cost.leaf)} · Plain HTML ${shownCost(cost.html)}`),
    ];
    const cells = (["leaf", "html"] as const).map((side) => {
      const name = conditionName(side)!;
      const capture = view?.[side];
      const errors = captureErrors(row[side], finalPhase(row[side]));
      const shown =
        view && capture
          ? image(capture, `${task.title}, ${name}, ${view.name} (${view.size})`, {
              id: `${id}-${side}`,
              lazy: true,
            })
          : errors.length > 0
            ? errors
            : markup`<p class="output-status">No ${view && `${view.name} `}capture.</p>`;
      return markup`<td data-label="${name}">${shown}</td>`;
    });
    return markup`<tr id="${id}"><th scope="row">${joined(head, " ")}</th>${cells}</tr>`;
  });
  return markup`<lf-tab id="visual-pairs" label="Visual pairs" group="Overview">
    <section id="visual-pairs-overview"><h2>Visual pairs</h2>
    <p class="report-meta">${summary.join(" · ")}</p>
    <table id="visual-pairs-table" class="visual-pairs" data-width="available">
    ${headings(["Task", "Leaf", "Plain HTML"])}<tbody>${body}</tbody></table></section></lf-tab>`;
};

/** Every sample is reachable here, including single arms and uneven repetitions. */
export const scores = ({ runs, tasks }: Records, evidence: Evidence): Html => {
  const rows = tasks.flatMap(({ anchor, arms, title }) =>
    arms.flatMap(({ label, samples }) =>
      samples.map(
        (
          sample,
        ) => markup`<tr><td data-label="Task"><a href="#${anchor}">${title}</a></td>
          <td data-label="Version">${label}
          <small>Output ${sample.attempt} · ${runNames(sample)}</small>
          <small>${authorLabel(sample)}</small></td>
          <td data-label="Checks">${checkSummary(sample)}</td>
          <td data-label="Recorded reviews">${gradeSummary(sample)}</td>
          <td data-label="Cost" class="sample-cost">${shownCost(measures(sample).cost)}</td>
          <td data-label="Output"><a href="#${sampleAnchor(sample)}">View output</a></td></tr>`,
      ),
    ),
  );
  const sources = runs.map(
    (run) => markup`${path.basename(run)}: ${evidence.file(results(run), "Results")}`,
  );
  return markup`<lf-tab id="scores" label="Output index" group="Overview">
    <p class="report-meta">${tasks.length} cases · ${rows.length} saved result records</p>
    <table id="overview" class="sample-table" data-width="available">
    ${headings(["Task", "Version", "Checks", "Recorded reviews", "Cost", "Output"])}
    <tbody>${rows}</tbody></table>
    <details><summary>Runs and score definitions</summary>${list(sources)}
    <p>Checks are execution assertions. Quality shows recorded live, visual or text rubric judgments; the grading reasons identify their scope. It is not the aggregate assertion score. Pairwise preferences and exploratory observations are shown separately. Cost is API-equivalent author spend across recorded phases; author time sums recorded phases; unavailable or — is not zero.</p>
    </details></lf-tab>`;
};

/** The images a judge named, in place, and why any other file it named isn't. */
export const judgeEvidence = (
  files: ReadonlyArray<string>,
  anchor: string,
  evidence: Evidence,
): Html => {
  if (files.length === 0) return markup`<p>No evidence paths recorded.</p>`;
  const named = files.map((file) => ({ file, reason: undrawable(file) }));
  const others = named.filter(({ reason }) => reason !== null);
  const figures = named
    .filter(({ reason }) => reason === null)
    .map(({ file }, index) => {
      const name = path.basename(file);
      return markup`<figure id="${anchor}-capture-${index + 1}"><figcaption>${name}</figcaption>
        ${image(evidence.capture(file), `Discovery evidence: ${name}`, { lazy: true })}</figure>`;
    });
  const shown = markup`<details><summary>Screenshot evidence (${figures.length})</summary>
    <div class="pair-shots">${figures}</div></details>`;
  return markup`${figures.length > 0 && shown}
    ${list(others.map(({ file, reason }) => markup`<code>${file}</code>: ${reason}.`))}`;
};

/** Observations stand apart from pair outcomes and score totals. */
export const observations = ({ explorations, tasks }: Records, evidence: Evidence) => {
  if (explorations.length === 0) return null;
  const samples = tasks.flatMap((task) => task.samples);
  const attempts = explorations.map(
    ({ anchor, found, run, sample: name, savedRun, unscored }) => {
      const sample =
        samples.find(
          (other) => other.sample === name && other.runs.includes(savedRun),
        ) ?? samples.find((other) => other.sample === name);
      const observed = (found?.observations ?? []).map((observation, index) => {
        const { impact, kind, next, steps, summary, viewport } = observation;
        const id = `${anchor}-observation-${index + 1}`;
        return {
          summary: `${pixels(viewport)}: ${summary}`,
          content: markup`<h3>${sentence(kind)}: ${summary}</h3><p>${impact}</p>
          <p>Viewport: ${pixels(viewport)}</p>
          <ol>${steps.map((step) => markup`<li>${step}</li>`)}</ol>
          ${judgeEvidence(observation.evidence, id, evidence)}<p>Next: ${next}</p>`,
        };
      });
      const status = found ? found.status.replaceAll("_", " ") : "unscored";
      const unverified = list(found?.unverified ?? []);
      return markup`<details id="${anchor}">
      <summary>${name}: ${observed.map(({ summary }) => summary).join(" · ") || status}</summary>
      ${sample && markup`<p><a href="#${sampleAnchor(sample)}">View ${name}</a></p>`}
      ${found && markup`<p>${found.explored}</p>`}
      ${observed.length > 0 ? observed.map(({ content }) => content) : markup`<p>No observations recorded.</p>`}
      ${unverified && markup`<p>Unverified:</p>${unverified}`}
      ${!found && markup`<p>${unscored}</p>`}
      <p>${evidence.file(results(run), "Observation results")}</p></details>`;
    },
  );
  return markup`<lf-tab id="observations" label="Exploration" group="Further evidence">
    <section id="discovery"><h2>Exploratory observations</h2>
    <p>An agent chose these variations to find useful observations. These attempts are outside the fixed comparison; their counts are not benchmark rates.</p>
    ${attempts}</section></lf-tab>`;
};
