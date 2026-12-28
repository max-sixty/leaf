/**
 * What a report says of retained runs, read from their records alone: who made each output
 * and what it cost, what its checks and grades found, and how the judges compared pairs.
 *
 * Execution checks, authoring grades, pairwise preferences and exploratory observations
 * keep their distinct meanings, and a preference stays an ordinal judgment of one
 * presentation order. Nothing here consults today's catalog.
 */
import path from "node:path";
import { Array as Arr } from "effect";
import { getOrInsert } from "../../../../server/records/events.ts";
import { sha256Hex } from "../../../../server/storage/state-home.ts";
import { observedSum } from "../../lib/harnesses/traces.ts";
import {
  type AssertionResult,
  type Comparison,
  judgments,
  runSamples,
  type Sample,
} from "./eval-records.ts";
import { savedComparison } from "./regrade.ts";

export const digest = (text: string): string => sha256Hex(text).slice(0, 12);

export const upperFirst = (text: string): string =>
  text.slice(0, 1).toUpperCase() + text.slice(1);

/** An identifier as words: "page-valid" reads "Page valid". */
export const sentence = (name: string): string =>
  upperFirst(name.replaceAll(/[-_]/g, " ").toLowerCase());

export const plural = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

export const pixels = ([width, height]: readonly [number, number]): string =>
  `${width} × ${height}`;

/** `items` in the order of their keys, a later key deciding where the earlier ones tie. */
export const sortedBy = <A>(
  items: ReadonlyArray<A>,
  keys: (item: A) => ReadonlyArray<number | string>,
): Array<A> =>
  items
    .map((item) => ({ item, at: keys(item) }))
    .sort((a, b) => {
      const place = a.at.findIndex((key, index) => key !== b.at[index]);
      return place === -1 ? 0 : a.at[place]! < b.at[place]! ? -1 : 1;
    })
    .map(({ item }) => item);

/** One task, with the outputs of each arm that attempted it. */
export interface Task {
  readonly subject: string;
  readonly anchor: string;
  readonly title: string;
  readonly arms: ReadonlyArray<{
    readonly column: string;
    readonly label: string;
    readonly samples: ReadonlyArray<Sample>;
  }>;
  readonly samples: ReadonlyArray<Sample>;
}

const CONDITIONS: Readonly<Record<string, string>> = {
  leaf: "Leaf",
  html: "Plain HTML",
};

export const conditionName = (condition: string | null | undefined) =>
  CONDITIONS[condition ?? ""];

/** Every task in `runs`. An arm goes by its condition where that tells the arms apart, and
 *  by its recorded column otherwise. */
export const readTasks = (runs: ReadonlyArray<string>): ReadonlyArray<Task> =>
  [...runSamples(runs)].map(([subject, columns]) => {
    const arms = [...columns].map(([column, samples]) => {
      const { condition } = samples[0]!.execution_metadata;
      return { column, samples, name: conditionName(condition) ?? column };
    });
    const alone = (name: string) =>
      arms.filter((arm) => arm.name === name).length === 1;
    const samples = arms.flatMap((arm) => arm.samples);
    return {
      subject,
      anchor: `task-${digest(subject)}`,
      title: upperFirst(samples[0]!.title),
      arms: arms.map(({ name, ...arm }) => ({
        ...arm,
        label: alone(name) ? name : arm.column,
      })),
      samples,
    };
  });

export const sampleAnchor = ({ identity }: Sample): string =>
  `sample-${identity.slice(0, 12)}`;

/** The runs that hold a sample, by the directory names the report was given. */
export const runNames = ({ runs }: Sample): string =>
  runs.map((run) => path.basename(run)).join(" · ");

export const authorLabel = ({ execution_metadata: { author } }: Sample): string =>
  author === null ? "Fixed-answer control" : (author.model ?? "Unrecorded author");

/** The phase holding a sample's final output, or "" where no comparison was saved. */
export const finalPhase = ({ diagnostics }: Sample): string =>
  diagnostics.comparison?.phases[""] ?? "";

export const savedPhase = ({ diagnostics }: Sample, phase: string) =>
  diagnostics.phases?.[phase];

/** A task's windows with their sizes, desktop first. */
export const desktopFirst = ({ widths }: Comparison) =>
  sortedBy(Object.entries(widths), ([name]) => [name === "desktop" ? 0 : 1]);

/** A sample's saved phases, in the order its author worked. */
export const savedPhases = ({ diagnostics }: Sample) =>
  sortedBy(Object.entries(diagnostics.phases ?? {}), ([phase]) => [Number(phase)]);

/** A scheduled final turn is not a final output when the author never finished. */
export const phaseLabel = (sample: Sample, phase: string): string => {
  const saved = savedPhase(sample, phase);
  if (saved === undefined) return "Output unavailable";
  if (saved.trace?.completed === false) return "Saved output · author turn incomplete";
  if (phase === "1") return "Initial output";
  const decided = sample.diagnostics.comparison?.phases["_before_decision"];
  if (phase === decided) return "Before decision";
  return phase === finalPhase(sample) ? "Final output" : `Phase ${phase}`;
};

/** What a sample's author spent over its phases, each unknown where any phase's is. */
export const measures = ({ cost, diagnostics }: Sample) => {
  const session = (diagnostics.comparison?.author_phases ?? []).map(
    (phase) => diagnostics.phases?.[phase]?.trace ?? {},
  );
  return {
    cost: session.length === 0 ? cost : observedSum(session.map((s) => s.cost_usd)),
    minutes: observedSum(session.map((s) => s.minutes)),
    input: observedSum(session.map((s) => s.input_tokens)),
    cached: observedSum(session.map((s) => s.cache_read_input_tokens)),
    output: observedSum(session.map((s) => s.output_tokens)),
  };
};
type Measures = ReturnType<typeof measures>;

export const shownCost = (value: number | null, missing = "—"): string => {
  if (value === null) return missing;
  const mills = value.toFixed(3);
  return value > 0 && Number(mills) < 0.01 ? `$${mills}` : `$${value.toFixed(2)}`;
};

export const shownMinutes = ({ minutes }: Measures): string =>
  minutes === null ? "unavailable" : `${minutes.toFixed(1)} minutes`;

/** The observed token counts, input split by what the cache held where that is known. */
export const shownTokens = ({ cached, input, output }: Measures): string => {
  const count = (tokens: number | null, name: string) =>
    tokens === null ? [] : [`${tokens.toLocaleString("en-US")} ${name}`];
  const read =
    input !== null && cached !== null
      ? [...count(input - cached, "uncached"), ...count(cached, "cached")]
      : count(input, "input");
  return [...read, ...count(output, "output")].join(" · ") || "unavailable";
};

const CHECKS: Readonly<Record<string, string>> = {
  completed: "Author finished",
  page: "Output saved",
  "page-valid": "Page validation",
};

/** Why an output has no quality to assess, whatever grades were recorded for it. */
const UNASSESSED: Readonly<Record<Sample["execution"], string | null>> = {
  complete: null,
  incomplete: "Author did not finish",
  error: "Execution unavailable",
  empty: "No authored output",
};

/** Each recorded check an assertion of the test reads, by name and outcome. */
export const checkResults = ({ assertions, checks, execution }: Sample) => {
  const asserted = new Set(assertions.map(({ metric }) => metric));
  return Object.entries(checks)
    .filter(([name]) => asserted.has(name))
    .map(([name, value]) => {
      const unfinished = name === "completed" && execution === "incomplete";
      return {
        name: CHECKS[name] ?? sentence(name),
        outcome: unfinished ? "Incomplete" : value ? "Passed" : "Failed",
      };
    });
};

export const checkSummary = (sample: Sample): string => {
  const { execution } = sample;
  if (execution === "incomplete" || execution === "error")
    return UNASSESSED[execution]!;
  const results = checkResults(sample);
  if (results.length === 0) return "Not checked";
  const failed = results.filter(({ outcome }) => outcome === "Failed").length;
  return failed > 0
    ? `${failed} of ${results.length} checks failed`
    : `${results.length} checks passed`;
};

/** What a model judged of an output: its live task review, its page's defects, or a text or
 *  screenshot rubric. An execution assertion judges no quality. */
const judgment = ({ assertion, metadata, pass }: AssertionResult) => {
  const { authoring_grade: grade, judge, page_defects: page } = metadata ?? {};
  if (grade) {
    const { model } = judge?.metadata ?? {};
    return {
      name: `Live task review${model ? ` · ${model}` : ""}`,
      status:
        { pass: "Passed", defect: "Defect found" }[grade.status] ??
        sentence(grade.status),
    };
  }
  if (page) {
    const found = `${plural(page.defects?.length ?? 0, "defect")} found`;
    return {
      name: "Visual review",
      status: page.status === "unscored" ? "Unscored" : found,
    };
  }
  const { metric, type = "", value } = assertion ?? {};
  if (!/(?:llm|agent)-rubric$/.test(type)) return null;
  return {
    name: sentence(metric || "Criterion"),
    status: pass ? "Passed" : "Failed",
    criterion: { text: String(value), negated: type.startsWith("not-") },
  };
};

/** The model judgments of an output, none of which assesses one that never finished. */
export const reviews = ({ execution, gradingResult }: Sample) =>
  (gradingResult?.componentResults ?? []).flatMap((result) => {
    const judged = judgment(result);
    if (judged === null) return [];
    const unassessed = UNASSESSED[execution];
    const status = unassessed && `Not assessed — ${unassessed.toLowerCase()}`;
    return [{ ...judged, status: status ?? judged.status, reason: result.reason }];
  });

export const gradeSummary = (sample: Sample): string => {
  const unassessed = UNASSESSED[sample.execution];
  if (unassessed) return `No quality assessment — ${unassessed.toLowerCase()}`;
  const said = reviews(sample).map((r) => `${r.name}: ${r.status.toLowerCase()}`);
  return said.join("; ") || "No individual assessment";
};

interface PairVerdict {
  readonly status: string;
  readonly overall: "A" | "B" | "tie";
  readonly margin: string;
  readonly reason: string;
  readonly defects_A?: ReadonlyArray<string>;
  readonly defects_B?: ReadonlyArray<string>;
}

/** One side of a judged pair: its saved sample, where the runs hold it, and the condition
 *  that made it, where the samples of that name agree on one. */
interface Side {
  readonly column: string;
  readonly label: string;
  readonly name: string;
  readonly sample: Sample | undefined;
  readonly condition: string | undefined;
}

/** One presentation order's verdict, its sides named by column rather than position. */
interface OrderVerdict {
  readonly status: string;
  /** The side it prefers, or `null` for a tie. */
  readonly side: Side | null;
  readonly margin: string;
  readonly reason: string;
  readonly defects: ReadonlyMap<Side, ReadonlyArray<string>>;
}

/** One persona's judgments of a pair of samples, by presentation order. */
export interface JudgedPair {
  readonly run: string;
  readonly subject: string;
  readonly pair: number;
  readonly persona: string;
  /** Who judged it, where its records say. */
  readonly judge: string | undefined;
  readonly sides: ReadonlyArray<Side>;
  /** Whether it set Leaf against plain HTML. */
  readonly formats: boolean;
  /** Orders 1 and 2, `null` where the judge gave no verdict. */
  readonly orders: ReadonlyArray<OrderVerdict | null>;
  readonly status: "complete" | "insufficient_evidence" | "split" | "tie" | "unscored";
  /** The side both completed orders name. */
  readonly winner: Side | null;
}

/** A winner counts only where both completed orders name it. */
const agreement = (orders: JudgedPair["orders"]): JudgedPair["status"] => {
  const [first, second] = orders;
  if (!first || !second) return "unscored";
  if (first.status !== "complete" || second.status !== "complete") {
    return "insufficient_evidence";
  }
  if (first.side !== second.side) return "split";
  return first.side === null ? "tie" : "complete";
};

const readSide = (task: Task | undefined, column: string, name: string): Side => {
  const arm = task?.arms.find((other) => other.column === column);
  const matches = arm?.samples.filter(({ sample }) => sample === name) ?? [];
  const conditions = new Set(matches.map(({ diagnostics }) => diagnostics.condition));
  return {
    column,
    label: arm?.label ?? column,
    name,
    sample: matches[0],
    condition: conditions.size === 1 ? [...conditions][0] : undefined,
  };
};

/** Each saved pair's judgments per persona, once per Promptfoo repetition. */
export const judgedPairs = (
  runs: ReadonlyArray<string>,
  tasks: ReadonlyArray<Task>,
): ReadonlyArray<JudgedPair> => {
  const repeats = Map.groupBy(judgments(runs, "pair"), ({ result, run }) => {
    const { pair, persona, subject } = result.testCase!.metadata!;
    return JSON.stringify([run, subject, pair, persona, result.repeatIndex ?? 0]);
  });
  return [...repeats.values()].map((judged) => {
    const { result, run } = judged[0]!;
    const { pair, persona, saved, subject } = result.testCase!.metadata!;
    const task = tasks.find((other) => other.subject === subject);
    const sides = sortedBy(
      saved!.map(({ column, sample }) => readSide(task, column!, sample!)),
      ({ column }) => [column],
    );
    const orders: Array<OrderVerdict | null> = [null, null];
    let judge: string | undefined;
    for (const { assertion, result: ordered } of judged) {
      const { metadata, output } = assertion.metadata?.judge ?? {};
      judge = metadata?.model || metadata?.harness || judge;
      if (output == null) continue;
      const verdict = output as PairVerdict;
      const { order, saved: positions } = ordered.testCase!.metadata!;
      const [A, B] = positions!.map(({ column }) =>
        sides.find((side) => side.column === column)!,
      );
      orders[order! - 1] = {
        status: verdict.status,
        side: { A: A!, B: B!, tie: null }[verdict.overall],
        margin: verdict.margin,
        reason: verdict.reason,
        defects: new Map([
          [A!, verdict.defects_A ?? []],
          [B!, verdict.defects_B ?? []],
        ]),
      };
    }
    const status = agreement(orders);
    return {
      run,
      subject: subject!,
      pair: pair!,
      persona: persona!,
      judge,
      sides,
      formats:
        sides
          .map(({ condition }) => condition)
          .sort()
          .join() === "html,leaf",
      orders,
      status,
      winner: status === "complete" ? orders[0]!.side : null,
    };
  });
};

export const pairLabel = ({ pair, persona }: JudgedPair): string =>
  `Pair ${pair} · ${persona}`;

export const verdictLine = ({ orders, status, winner }: JudgedPair): string => {
  const [first, second] = orders.map((order) => order?.side?.label ?? "tie");
  return {
    insufficient_evidence: "Insufficient evidence for comparison",
    unscored: "Comparison unscored",
    tie: "Both orders judged the pages equal",
    complete: `${winner?.label} preferred in both orders`,
    split: `Split: ${first} in one order, ${second} in the other`,
  }[status];
};

/** How a task's judged pairs came out: each arm's wins, then the rest by status. */
export const outcomeTally = (pairs: ReadonlyArray<JudgedPair>): string => {
  const sides = sortedBy(
    pairs.flatMap((pair) => pair.sides),
    ({ column }) => [column],
  );
  const wins = Arr.dedupeWith(sides, (a, b) => a.column === b.column).map(
    ({ column, label }) =>
      `${label} ${pairs.filter(({ winner }) => winner?.column === column).length}`,
  );
  const others = ["split", "tie", "insufficient_evidence", "unscored"].map(
    (status) =>
      `${status.replaceAll("_", " ")} ${pairs.filter((pair) => pair.status === status).length}`,
  );
  return [...wins, ...others].join(", ");
};

/** Each order's outcome in words and, where a format pair completed, the condition it
 *  names. */
export const orderOutcomes = ({ formats, orders }: JudgedPair) =>
  orders.map((order) => {
    if (order?.status !== "complete") {
      return { label: order?.status.replaceAll("_", " ") ?? "No verdict", side: null };
    }
    const { margin, side } = order;
    if (side === null) return { label: "Tie", side: formats ? "tie" : null };
    if (!formats) return { label: `${side.column} · ${margin}`, side: null };
    const name = side.condition === "leaf" ? "Leaf" : "HTML";
    return { label: `${name} ${margin}`, side: side.condition! };
  });

/** The task inputs samples share, or `undefined` where they aren't comparable. */
export const sharedComparison = (
  samples: ReadonlyArray<Sample>,
): Comparison | undefined => {
  try {
    return savedComparison(samples);
  } catch {
    return undefined;
  }
};

/** Outputs of a task's two arms that no judge compared, matched within a run they share
 *  and never across revisions. */
export const unjudgedPairs = (
  { arms, samples }: Task,
  compared: ReadonlySet<Sample>,
): ReadonlyArray<[Sample, Sample]> => {
  const [first, second, ...others] = arms;
  if (first === undefined || second === undefined || others.length > 0) return [];
  const matches = Arr.dedupe(samples.flatMap(({ runs }) => runs)).flatMap((run) => {
    const held = (arm: Task["arms"][number]) =>
      arm.samples.filter((s) => s.runs.includes(run) && !compared.has(s));
    return Arr.zip(held(first), held(second));
  });
  return Arr.dedupeWith(matches, ([a, b], [x, y]) => a === x && b === y);
};

/** A Leaf output beside the plain HTML one it is matched with, and what judges said. */
export interface FormatPair {
  readonly task: Task;
  readonly comparison: Comparison;
  readonly leaf: Sample;
  readonly html: Sample;
  readonly judged: Array<JudgedPair>;
}

/** Plain HTML's wins, then splits and ties, Leaf's wins, the unscored and the unjudged. */
const formatRank = ({ judged }: FormatPair): number => {
  if (judged.length === 0) return 4;
  const winners = new Set(judged.map(({ winner }) => winner?.condition));
  const undecided = judged.some(({ status }) => status === "split" || status === "tie");
  if (undecided || (winners.has("html") && winners.has("leaf"))) return 1;
  return winners.has("html") ? 0 : winners.has("leaf") ? 2 : 3;
};

/** Every Leaf output matched with a plain HTML one, judged or not. */
export const formatPairs = (
  tasks: ReadonlyArray<Task>,
  pairs: ReadonlyArray<JudgedPair>,
): ReadonlyArray<FormatPair> => {
  const rows = new Map<string, FormatPair>();
  const add = (task: Task, samples: ReadonlyArray<Sample>) => {
    const made = (condition: string) =>
      samples.find(({ diagnostics }) => diagnostics.condition === condition);
    const [leaf, html] = [made("leaf"), made("html")];
    const comparison = leaf && html && sharedComparison([leaf, html]);
    if (!comparison) return undefined;
    return getOrInsert(rows, `${leaf.identity} ${html.identity}`, () => ({
      task,
      comparison,
      leaf,
      html,
      judged: [],
    }));
  };
  for (const task of tasks) {
    for (const pair of pairs) {
      if (!pair.formats || pair.subject !== task.subject) continue;
      const samples = pair.sides.map(({ sample }) => sample!);
      add(task, samples)?.judged.push(pair);
    }
    const compared = new Set(
      [...rows.values()].flatMap(({ html, leaf }) => [leaf, html]),
    );
    for (const pair of unjudgedPairs(task, compared)) add(task, pair);
  }
  const found = [...rows.values()];
  if (found.every(({ judged }) => judged.length === 0)) return found;
  return sortedBy(found, (row) => [
    formatRank(row),
    row.task.title.toLowerCase(),
    row.task.subject,
    row.leaf.attempt,
    row.html.attempt,
  ]);
};

interface Exploration {
  readonly status: string;
  readonly explored: string;
  readonly observations: ReadonlyArray<{
    readonly kind: string;
    readonly summary: string;
    readonly impact: string;
    readonly viewport: readonly [number, number];
    readonly steps: ReadonlyArray<string>;
    readonly evidence: ReadonlyArray<string>;
    readonly next: string;
  }>;
  readonly unverified: ReadonlyArray<string>;
}

/** Each discovery attempt, and what it found or why it found nothing. */
export const readExplorations = (runs: ReadonlyArray<string>) =>
  judgments(runs, "discovery").map(({ assertion, result, run }) => {
    const { metadata, output } = assertion.metadata?.judge ?? {};
    const found = output as Exploration | null | undefined;
    const saved = result.testCase!.metadata!.saved![0]!;
    return {
      run,
      anchor: `discovery-${digest(result.id)}`,
      sample: saved.sample!,
      savedRun: saved.run,
      unscored: assertion.reason || result.error || "No observation output returned.",
      found: found && {
        ...found,
        observations: found.observations.map((observation) => ({
          ...observation,
          // The judge names its evidence relative to the directory it was given.
          evidence: observation.evidence.map((file) =>
            path.resolve(metadata?.evidence ?? run, file),
          ),
        })),
      },
    };
  });

/** What a report draws from its runs. */
export interface Records {
  readonly runs: ReadonlyArray<string>;
  /** In the order the reader meets them. */
  readonly tasks: ReadonlyArray<Task>;
  readonly pairs: ReadonlyArray<JudgedPair>;
  readonly explorations: ReturnType<typeof readExplorations>;
}
