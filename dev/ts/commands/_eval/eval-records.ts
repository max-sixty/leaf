/**
 * Read retained Promptfoo runs: their samples, judgments and execution identity.
 *
 * A run's `results.json` is its record. `runSamples` reads every authored result in it. A
 * test `eval run --from` writes names the saved results it replays in `metadata.saved`; a
 * pair or discovery test also names its kind in `metadata.judgment`, and `judgments` reads
 * those, since they judge samples rather than being samples.
 *
 * The saved provider configuration owns the requested author model, harness, condition and
 * viewport names, including when execution fails before producing diagnostics. Where an
 * executor records the model it ran in `response.metadata.model`, as the hosted website
 * eval does, that model is the author. A result's provider label joins that configuration;
 * the provider id alone is shared by several arms and models. A regraded result was
 * authored by the result it replays, so its identity and screenshots are read from that
 * result's run. Actual capture dimensions remain in the result's diagnostics, and judge
 * responses own their own model, so neither is inferred from the author.
 *
 * This is a reading of the existing records, not a second persisted schema: the interfaces
 * name only the fields a reader here, a judge or the report uses.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Predicate } from "effect";
import type { TraceSummary } from "../../lib/harnesses/traces.ts";
import type { Handover } from "./eval-pages.ts";
import type { JudgedWidths } from "./pane-readings.ts";

/** The task a sample was authored for, which every judge of it holds to. */
export interface Comparison {
  readonly brief: string;
  readonly decision_task: string | null;
  /** The saved version each page a judge reads comes from, by its name's suffix. */
  readonly phases: Readonly<Record<string, string>>;
  readonly author_phases?: ReadonlyArray<number>;
  readonly widths: Readonly<Record<string, readonly [width: number, height: number]>>;
}

/** One saved turn: its page, what its author spent, and its captures by viewport name. */
interface SavedPhase {
  readonly page?: string | null;
  readonly trace?: Partial<TraceSummary>;
  readonly captures?: Readonly<Record<string, ReadonlyArray<string>>>;
  readonly capture_errors?: Readonly<Record<string, string>>;
}

interface Diagnostics {
  readonly subject?: string;
  readonly condition?: string;
  readonly payload?: string;
  readonly criterion?: string | null;
  readonly comparison?: Comparison;
  readonly phases?: Readonly<Record<string, SavedPhase>>;
  readonly decision?: Handover | null;
  /** The windows to judge the page in, where they aren't its grader's own. */
  readonly widths?: JudgedWidths;
}

export interface ResponseMetadata {
  readonly work?: string;
  readonly payload?: string | null;
  readonly condition?: string;
  readonly model?: string;
  readonly checks?: Readonly<Record<string, unknown>>;
  readonly trace?: { readonly completed?: boolean };
  readonly diagnostics?: Diagnostics;
}

export interface SavedResponse {
  readonly output?: unknown;
  readonly error?: string | null;
  readonly cost?: number | null;
  readonly metadata?: ResponseMetadata | null;
}

/** The saved result a test replays, and the column it stood in. */
export interface SavedReference {
  readonly run: string;
  readonly result: string;
  readonly column?: string;
  readonly sample?: string;
}

interface Assertion {
  readonly type?: string;
  readonly metric?: string;
  readonly value?: unknown;
}

interface TestCase {
  readonly description?: string;
  readonly vars?: Readonly<Record<string, unknown>>;
  readonly assert?: ReadonlyArray<Assertion>;
  readonly providerOutput?: unknown;
  readonly metadata?: {
    readonly case?: string;
    readonly authoring?: boolean;
    readonly judgment?: string;
    readonly saved?: ReadonlyArray<SavedReference>;
    /** What a pair test judges: its task, its place among the task's pairs, the reader
     *  persona, and which presentation order this is. */
    readonly subject?: string;
    readonly pair?: number;
    readonly persona?: string;
    readonly order?: number;
  };
}

/** One assertion's result. A model's judgment keeps its response as `metadata.judge`. */
export interface AssertionResult {
  readonly pass?: boolean;
  readonly reason?: string | null;
  readonly assertion?: Assertion | null;
  readonly metadata?: {
    readonly authoring_grade?: { readonly status: string };
    readonly page_defects?: {
      readonly status: string;
      readonly defects?: ReadonlyArray<unknown>;
    };
    readonly judge?: {
      readonly output?: unknown;
      readonly metadata?: {
        readonly evidence?: string;
        readonly harness?: string;
        readonly model?: string;
      };
    };
  };
}

interface GradingResult {
  readonly reason?: string;
  readonly componentResults?: ReadonlyArray<AssertionResult> | null;
}

export interface SavedResult {
  readonly id: string;
  readonly provider: { readonly id?: string; readonly label: string };
  readonly testCase?: TestCase;
  readonly response?: SavedResponse | null;
  readonly gradingResult?: GradingResult | null;
  readonly error?: string | null;
  /** Which of Promptfoo's repetitions of the test this is, from 0. */
  readonly repeatIndex?: number;
}

export interface ProviderRecord {
  readonly label: string;
  readonly config: {
    readonly harness?: string | null;
    readonly judge_harness?: string;
    readonly model?: string;
    readonly condition?: string;
    readonly viewports?: ReadonlyArray<string>;
  };
}

interface RunRecord {
  readonly config: { readonly providers: ReadonlyArray<ProviderRecord> };
  readonly results: { readonly results: ReadonlyArray<SavedResult> };
}

const records = new Map<string, RunRecord>();

/** A run's `results.json`. Retained runs don't change once Promptfoo writes it. */
const runRecord = (run: string): RunRecord => {
  const known = records.get(run);
  if (known !== undefined) return known;
  const read = JSON.parse(
    fs.readFileSync(path.join(run, "results.json"), "utf8"),
  ) as RunRecord;
  records.set(run, read);
  return read;
};

/** The saved result a regrade names. */
export const savedResult = ({ run, result }: SavedReference): SavedResult => {
  const found = runRecord(run).results.results.find(({ id }) => id === result);
  if (found === undefined) throw new Error(`${run} holds no result ${result}`);
  return found;
};

/** The run and result that recorded an output's author. A regrade names the saved result
 *  it replays, which may itself be a regrade. */
export const origin = (
  run: string,
  result: SavedResult,
): readonly [run: string, result: SavedResult] => {
  const reference = result.testCase?.metadata?.saved?.[0];
  return reference === undefined
    ? [run, result]
    : origin(reference.run, savedResult(reference));
};

/** Read the selected author and inputs without consulting current model pins. A fixed
 *  answer had no author, whatever its column's model. */
export const executionMetadata = (
  { provider, testCase, response }: SavedResult,
  providers: ReadonlyArray<ProviderRecord>,
) => {
  const config = providers.findLast(({ label }) => label === provider.label)?.config;
  if (config === undefined) {
    throw new Error(`the run configures no provider ${provider.label}`);
  }
  const control = testCase?.providerOutput != null;
  return {
    kind: control
      ? ("control" as const)
      : testCase?.metadata?.authoring
        ? ("authoring" as const)
        : ("workflow" as const),
    author: control
      ? null
      : {
          harness: config.harness ?? null,
          model: response?.metadata?.model || (config.model ?? null),
        },
    harness: config.harness || (config.judge_harness ?? null),
    requested_viewports: config.viewports ?? [],
    condition: config.condition ?? null,
  };
};

/** Read native completion before interpreting checks on its authored output. */
export const executionStatus = ({
  error,
  output,
  metadata,
}: SavedResponse): "complete" | "empty" | "error" | "incomplete" => {
  const { checks, trace } = metadata ?? {};
  if (checks?.["completed"] === false || trace?.completed === false) {
    return "incomplete";
  }
  if (error) return "error";
  return checks?.["page"] === false || !output ? "empty" : "complete";
};

/** A digest two copies of one record share, whatever order their keys came in. */
const identityOf = (result: SavedResult): string =>
  crypto
    .createHash("sha256")
    .update(
      JSON.stringify(result, (_key, value: unknown) =>
        Predicate.isObject(value)
          ? Object.fromEntries(
              Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
            )
          : value,
      ),
    )
    .digest("hex");

const readSample = (run: string, index: number, result: SavedResult) => {
  const [authored, original] = origin(run, result);
  const test = original.testCase;
  const response = result.response ?? {};
  const metadata = response.metadata ?? {};
  const diagnostics = metadata.diagnostics ?? {};
  const subject =
    diagnostics.subject ||
    test?.metadata?.case ||
    test?.description ||
    "Unfinished attempts";
  const work = metadata.work || path.join(run, `unsaved-${index}`);
  return {
    result_id: result.id,
    result,
    origin: [fs.realpathSync(authored), original.id] as const,
    cost: original.response?.cost ?? null,
    sample: path.basename(work),
    subject,
    title: test?.description || subject,
    work,
    diagnostics,
    execution_metadata: executionMetadata(
      original,
      runRecord(authored).config.providers,
    ),
    checks: metadata.checks ?? {},
    assertions: result.testCase?.assert ?? [],
    execution: executionStatus(response),
    execution_error: response.error ?? null,
    shots: path.join(authored, "screenshots", path.basename(work)),
    gradingResult: result.gradingResult ?? null,
    error: result.error || response.error || result.gradingResult?.reason || null,
  };
};

export type Sample = ReturnType<typeof readSample> & {
  readonly identity: string;
  /** Its place among its column's samples of the subject, from 1. */
  readonly attempt: number;
  /** Every run that holds this same record. */
  readonly runs: ReadonlyArray<string>;
};

/** Every authored result by subject and then column, including failed attempts with no
 *  saved page. */
export const runSamples = (
  runs: ReadonlyArray<string>,
): ReadonlyMap<string, ReadonlyMap<string, ReadonlyArray<Sample>>> => {
  const found = new Map<string, Map<string, Array<Sample>>>();
  const holders = new Map<string, Array<string>>();
  for (const run of runs) {
    for (const [index, result] of runRecord(run).results.results.entries()) {
      if (result.testCase?.metadata?.judgment) continue;
      // A copied native result is reusable; a revised grade is a new record.
      const identity = identityOf(result);
      const copies = holders.get(identity);
      if (copies !== undefined) {
        copies.push(run);
        continue;
      }
      const held = [run];
      holders.set(identity, held);
      const sample = readSample(run, index, result);
      const columns = found.get(sample.subject) ?? new Map<string, Array<Sample>>();
      found.set(sample.subject, columns);
      const members = columns.get(result.provider.label) ?? [];
      columns.set(result.provider.label, members);
      members.push({ ...sample, identity, attempt: members.length + 1, runs: held });
    }
  }
  return found;
};

/** The `eval run --from` judgments of one kind in `runs`: each result with the run holding
 *  it and its one assertion's result, empty where no assertion ran. */
export const judgments = (runs: ReadonlyArray<string>, kind: string) =>
  runs.flatMap((run) =>
    runRecord(run)
      .results.results.filter(({ testCase }) => testCase?.metadata?.judgment === kind)
      .map((result) => ({
        run,
        result,
        assertion: (result.gradingResult?.componentResults?.[0] ??
          {}) as AssertionResult,
      })),
  );
