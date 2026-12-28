/**
 * Promptfoo's live judges of eval samples, and the replay that grades saved samples again.
 *
 * Every judge reads live copies of a sample's saved pages, each served by its original
 * runtime, under one set of names: the sample's label for its final revision, and the
 * label with `_before_decision` for the revision before the user's decision, where the
 * task has one. A judge of one sample labels it `page`; a pair judge labels its samples
 * `A` and `B`.
 *
 * `authoring` is the quality assertion of a complete authoring case, on a sample authored
 * now or replayed. One judge grades the sample's pages against the case's `rubric` as
 * `pass`, `defect` or `insufficient_evidence`; a sample whose author did not complete is
 * `unscored` without being judged. The report reads the grade from
 * `metadata.authoring_grade`, and the judge's evidence stays under the sample's work
 * directory.
 *
 * `leaf-dev eval run --from RUN` writes a Promptfoo config whose tests replay saved results
 * instead of running an author. `replay` answers for every column. By default a test
 * carries its case's current assertions. A named judgment replaces them:
 *
 * - `pair` judges two columns' samples of one task side by side under each reader persona
 *   in `evals/workflows/regrade.yaml`. Each pair and persona runs as two tests, one per
 *   presentation order, and a winner counts only where both completed orders name it.
 *   Exploration the judge could not finish is insufficient evidence rather than a tie, and
 *   a pair with a failed response is unscored.
 * - `discovery` explores one sample's saved pages for observations, choosing its own window
 *   sizes and interactions; a `focus` variable (Promptfoo's `--var focus=...`) can direct
 *   it. It neither authors samples nor picks winners: a changed request needs fresh matched
 *   authoring runs.
 *
 * Every judge's assertion keeps the judge's response, its structured output included, as
 * `metadata.judge`, and the judge's native evidence in a fresh directory, which for a named
 * judgment is under the grading run's `judgments/`. Saved task inputs stay authoritative
 * when the catalog changes; the judge's method comes from this checkout.
 *
 * Promptfoo loads this module two ways: as a provider, `file://.../regrade.ts`, it
 * constructs the default export, and takes no `:name` as it does for Python; as an
 * assertion, `file://.../regrade.ts:pair`, it reads the name from the default export where
 * there is one. So the default export is the replay provider, carrying each assertion.
 */
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { BunServices } from "@effect/platform-bun";
import { Effect } from "effect";
import type { JsonRecord } from "../../lib/harnesses/child.ts";
import type { EvalHarness } from "../../lib/harnesses/models.ts";
import { definition, fill } from "./eval-cases.ts";
import {
  type Handovers,
  type JudgeOptions,
  judgePages,
  type JudgeResponse,
  type SavedPage,
} from "./eval-pages.ts";
import {
  type Comparison,
  type ResponseMetadata,
  type SavedReference,
  savedResult,
} from "./eval-records.ts";
import type { JudgedWidths } from "./pane-readings.ts";

interface Method {
  readonly prompt: string;
  readonly output_schema: JsonRecord;
}

const METHODS = definition<{
  readonly personas: Readonly<Record<string, string>>;
  readonly reachable: string;
  readonly authoring: Method;
  readonly pair: Method & { readonly brief_intro: string };
  readonly pair_single: Method & { readonly brief_intro: string };
  readonly discovery: Method & { readonly default_focus: string };
}>("regrade");

/** What an assertion here reads of the sample or samples it grades. */
interface SampleContext<Metadata> {
  readonly providerResponse: { readonly metadata: Metadata };
  readonly config: {
    readonly rubric?: string;
    readonly persona?: string;
    readonly evidence?: string;
    readonly harness?: EvalHarness;
    readonly model?: string;
  };
  readonly vars?: Readonly<Record<string, unknown>>;
  readonly test?: {
    readonly metadata?: { readonly saved?: ReadonlyArray<SavedReference> };
  };
}

/** Promptfoo's assertion result, with what grading spent. */
export interface JudgedGrade {
  readonly pass: boolean;
  readonly score: number;
  readonly reason: string;
  readonly metadata: JsonRecord;
  readonly tokensUsed?: JudgeResponse<unknown>["tokenUsage"];
}

const POSITIONS = ["A", "B"] as const;
type Position = (typeof POSITIONS)[number];

// ============================================================================
// Replay
// ============================================================================

/** The saved response a test names, in place of a new author turn: output, metadata and
 *  error, so an assertion grades the sample as it graded the original, and a response that
 *  failed fails again without being graded. A pair's two responses are keyed by their
 *  presentation positions, and fail together where either failed. */
export const replay = (
  _prompt: string,
  context: { readonly test?: SampleContext<unknown>["test"] },
) => {
  const responses = (context.test?.metadata?.saved ?? []).map(
    (reference) => savedResult(reference).response ?? {},
  );
  if (responses.length === 0)
    throw new Error("the test names no saved result to replay");
  const errors = responses.flatMap(({ error }) => (error ? [error] : []));
  const of = (key: "output" | "metadata") =>
    responses.length === 1
      ? responses[0]![key]
      : Object.fromEntries(POSITIONS.map((name, at) => [name, responses[at]?.[key]]));
  return {
    output: of("output"),
    metadata: of("metadata"),
    ...(errors.length > 0 ? { error: errors.join("; ") } : {}),
  };
};

/** The assertion making the named judgment, with its evidence under `evidence`. */
export const judgment = (
  name: "discovery" | "pair",
  evidence: string,
  options: {
    readonly harness?: EvalHarness;
    readonly model?: string;
    readonly persona?: string;
  } = {},
) => ({
  type: "javascript",
  value: `file://${import.meta.filename}:${name}`,
  config: { evidence, ...options },
  metric: name,
});

// ============================================================================
// What a judge is given
// ============================================================================

const comparisonOf = ({ diagnostics }: ResponseMetadata): Comparison => {
  if (diagnostics?.comparison === undefined) {
    throw new Error("The sample saved no task for a judge.");
  }
  return diagnostics.comparison;
};

export const UNLIKE_TASKS = "Compared samples have different saved task inputs.";

/** The saved task is the contract; unlike tasks are not comparable. */
export const savedComparison = (
  samples: ReadonlyArray<ResponseMetadata>,
): Comparison => {
  const [first, ...others] = samples.map(comparisonOf);
  if (others.some((other) => !isDeepStrictEqual(other, first))) {
    throw new Error(UNLIKE_TASKS);
  }
  return first!;
};

/** The pages a judge reads, by the name it reads each under, as the captured task gives
 *  them. */
const comparisonPages = (
  samples: Readonly<Record<string, ResponseMetadata>>,
  comparison: Comparison,
): Readonly<Record<string, SavedPage>> =>
  Object.fromEntries(
    Object.entries(samples).flatMap(([label, { diagnostics }]) =>
      Object.entries(comparison.phases).map(([suffix, version]) => {
        const page = diagnostics?.phases?.[version]?.page;
        const { payload, condition } = diagnostics ?? {};
        if (!page || !payload || !condition) {
          throw new Error(`Sample ${label} saved no page for version ${version}.`);
        }
        return [label + suffix, { page, payload, condition }];
      }),
    ),
  );

/** Actual inputs by final page, retaining missing decision evidence as unknown. */
const comparisonHandovers = (
  samples: Readonly<Record<string, ResponseMetadata>>,
  comparison: Comparison,
): Handovers =>
  comparison.decision_task === null || !("_before_decision" in comparison.phases)
    ? {}
    : Object.fromEntries(
        Object.entries(samples).map(([label, { diagnostics }]) => [
          label,
          diagnostics?.decision ?? null,
        ]),
      );

/** A fresh directory under `root` for one judgment's native evidence. The judge is told to
 *  save its captures there, so its name leaves out the case, whose name describes what is
 *  measured; the test's metadata keeps the subject. */
export const freshEvidence = (root: string, name: string): string => {
  fs.mkdirSync(root, { recursive: true });
  return fs.mkdtempSync(path.join(root, `${name}-`));
};

/** `judgePages`, for a caller Promptfoo runs. */
export const runJudge = <Verdict>(
  pages: Readonly<Record<string, SavedPage>>,
  widths: JudgedWidths,
  prompt: string,
  schema: JsonRecord,
  evidence: string,
  options: JudgeOptions,
): Promise<JudgeResponse<Verdict>> =>
  Effect.runPromise(
    judgePages<Verdict>(pages, widths, prompt, schema, evidence, options).pipe(
      Effect.provide(BunServices.layer),
    ),
  );

const judgeSamples = <Verdict>(
  samples: Readonly<Record<string, ResponseMetadata>>,
  comparison: Comparison,
  method: { readonly prompt: string; readonly schema: JsonRecord },
  evidence: string,
  { harness, model }: SampleContext<unknown>["config"],
  hideSessionChrome = false,
) =>
  runJudge<Verdict>(
    comparisonPages(samples, comparison),
    comparison.widths,
    method.prompt,
    method.schema,
    evidence,
    {
      handovers: comparisonHandovers(samples, comparison),
      harness,
      model,
      hideSessionChrome,
    },
  );

const judgmentEvidence = (
  { evidence }: SampleContext<unknown>["config"],
  name: string,
) => {
  if (evidence === undefined) throw new Error(`${name} needs a directory for evidence`);
  return freshEvidence(evidence, name);
};

const spent = (response: JudgeResponse<unknown> | undefined) =>
  response?.tokenUsage === undefined ? {} : { tokensUsed: response.tokenUsage };

// ============================================================================
// Assertions
// ============================================================================

interface AuthoringVerdict {
  readonly status: "defect" | "insufficient_evidence" | "pass" | "unscored";
  readonly reason: string;
}

/** Promptfoo's result for an authoring grade, which passes only on `pass`. */
const authoringGrade = (
  verdict: AuthoringVerdict,
  response?: JudgeResponse<AuthoringVerdict>,
): JudgedGrade => {
  const pass = verdict.status === "pass";
  return {
    pass,
    score: pass ? 1 : 0,
    reason: `${verdict.status}: ${verdict.reason}`,
    metadata: {
      authoring_grade: verdict,
      ...(response === undefined ? {} : { judge: response }),
    },
    ...spent(response),
  };
};

/** Grade the test's sample against its case's rubric. */
export const authoring = async (
  output: string,
  context: SampleContext<ResponseMetadata>,
): Promise<JudgedGrade> => {
  const { config, providerResponse } = context;
  const sample = providerResponse.metadata;
  if (!sample.checks?.["completed"]) {
    return authoringGrade({
      status: "unscored",
      reason: "Native author did not complete; inspect retained native evidence.",
    });
  }
  const { diagnostics } = sample;
  const comparison = comparisonOf(sample);
  const versions = Object.values(comparison.phases);
  if (!versions.every((version) => diagnostics?.phases?.[version]?.page)) {
    return authoringGrade({
      status: "insufficient_evidence",
      reason: "A required saved page is missing.",
    });
  }
  const response = await judgeSamples<AuthoringVerdict>(
    { page: sample },
    comparison,
    {
      prompt: fill(METHODS.authoring.prompt, {
        criterion: diagnostics?.criterion ?? "",
        rubric: config.rubric ?? "",
        brief: comparison.brief,
        decision_task: comparison.decision_task ?? "",
        output,
      }),
      schema: METHODS.authoring.output_schema,
    },
    freshEvidence(sample.work!, "authoring"),
    config,
  );
  return authoringGrade(
    response.output ?? { status: "unscored", reason: response.error },
    response,
  );
};

/** Promptfoo's result for a judge's response, unscored where the judge returned no
 *  structured output. It passes where the judge finished. */
const graded = <Verdict extends { readonly status: string }>(
  response: JudgeResponse<Verdict>,
  reason: (verdict: Verdict) => string,
): JudgedGrade => {
  const verdict = response.output;
  const pass = verdict?.status === "complete";
  return {
    pass,
    score: pass ? 1 : 0,
    reason: verdict === undefined ? `unscored: ${response.error}` : reason(verdict),
    metadata: { judge: response },
    ...spent(response),
  };
};

/** Judge the test's two saved samples, A and B, side by side. */
export const pair = async (
  _output: unknown,
  context: SampleContext<Readonly<Record<Position, ResponseMetadata>>>,
): Promise<JudgedGrade> => {
  const { config, providerResponse, test } = context;
  const samples = providerResponse.metadata;
  const comparison = savedComparison(Object.values(samples));
  const persona = METHODS.personas[config.persona ?? ""];
  if (persona === undefined) throw new Error(`no reader persona ${config.persona}`);
  const column = (position: Position) =>
    test?.metadata?.saved?.[POSITIONS.indexOf(position)]?.column ?? position;
  // A page no user decided on in the browser is judged as its author first left it, so its
  // look is compared with plain HTML's without the session's own controls.
  const singleTurn =
    isDeepStrictEqual(comparison.author_phases, [1]) &&
    comparison.decision_task === null;
  const method = METHODS[singleTurn ? "pair_single" : "pair"];
  const response = await judgeSamples<{
    readonly status: string;
    readonly overall: Position | "tie";
    readonly margin: string;
    readonly reason: string;
  }>(
    samples,
    comparison,
    {
      prompt: fill(method.prompt, {
        persona: `${persona}\n\n`,
        brief: `${comparison.brief}\n\n${method.brief_intro}`,
        decision_task:
          comparison.decision_task ??
          "No browser decision task applies to these pages.",
        reachable: METHODS.reachable,
      }),
      schema: method.output_schema,
    },
    judgmentEvidence(config, "pair"),
    config,
    singleTurn,
  );
  return graded(response, ({ status, overall, margin, reason }) => {
    const winner = overall === "tie" ? "tie" : column(overall);
    return `${status}: ${winner}, ${margin}. ${reason}`;
  });
};

/** Explore the test's saved sample for observations. Its pass means only that the
 *  exploration finished. */
export const discovery = async (
  _output: unknown,
  context: SampleContext<ResponseMetadata>,
): Promise<JudgedGrade> => {
  const { config, providerResponse, vars } = context;
  const sample = providerResponse.metadata;
  const comparison = savedComparison([sample]);
  const response = await judgeSamples<{
    readonly status: string;
    readonly explored: string;
    readonly observations: ReadonlyArray<unknown>;
  }>(
    { page: sample },
    comparison,
    {
      prompt: fill(METHODS.discovery.prompt, {
        comparison: JSON.stringify(comparison, null, 2),
        focus: String(vars?.["focus"] || METHODS.discovery.default_focus),
      }),
      schema: METHODS.discovery.output_schema,
    },
    judgmentEvidence(config, "discovery"),
    config,
  );
  return graded(
    response,
    ({ status, explored, observations }) =>
      `${status}: ${observations.length} observations. ${explored}`,
  );
};

export default class Replay {
  static readonly authoring = authoring;
  static readonly pair = pair;
  static readonly discovery = discovery;
  readonly #id: string;

  constructor({ id = "replay" }: { readonly id?: string } = {}) {
    this.#id = id;
  }

  id(): string {
    return this.#id;
  }

  callApi(...call: Parameters<typeof replay>): Promise<ReturnType<typeof replay>> {
    return Promise.resolve(replay(...call));
  }
}
