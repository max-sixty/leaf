/**
 * Grade an authored page by the defects its user would notice, beside the checks.
 *
 * One judge uses a live copy of the final page in each window
 * `evals/workflows/page_defects.yaml` lists, or in those the sample's diagnostics name,
 * and lists the defects it finds, without seeing any check. A second, text-only turn then
 * reads `page check`'s output on the final page, plain and with `--render`, and the
 * author's own checks with what it did after each, and says for each defect whether a
 * check reported it and whether the author acted. The judge stays blind to the checks so
 * that what they report can't steer what it looks for, which would inflate their measured
 * recall.
 *
 * It passes when the judge finds no defect. Its metadata carries a status and reason for
 * every outcome, including an unscored run, and on completion the defects with their check
 * readings and the findings the author's checks raised, so a run's defect rate and the
 * checks' recall read from `results.json`. Each grading keeps its evidence in a fresh
 * `defects-*` directory under the sample, so grading the sample again with
 * `eval run --from` keeps the earlier judge's.
 */
import fs from "node:fs";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect } from "effect";
import { type ViewportWindow, WINDOWS } from "../../lib/browser.ts";
import { tryUser, userError } from "../../lib/cli.ts";
import type { JsonRecord } from "../../lib/harnesses/child.ts";
import { type EvalHarness, JUDGE_MODELS } from "../../lib/harnesses/models.ts";
import { scratch } from "../../lib/harnesses/sandbox.ts";
import { runAgent } from "../../lib/harnesses/sessions.ts";
import { tokenUsage, traceResult, traceSummary } from "../../lib/harnesses/traces.ts";
import { definition, EVAL, fill, type WindowName } from "./eval-cases.ts";
import type { ResponseMetadata } from "./eval-records.ts";
import type { GraderContext } from "./graders/saved-page.ts";
import type { JudgedWidths } from "./pane-readings.ts";
import { freshEvidence, type JudgedGrade, runJudge } from "./regrade.ts";

interface Definition {
  readonly widths: ReadonlyArray<WindowName>;
  readonly judge: string;
  readonly match: string;
  readonly schemas: { readonly defects: DefectsSchema; readonly match: JsonRecord };
}

interface DefectsSchema {
  readonly [keyword: string]: unknown;
  readonly properties: {
    readonly defects: {
      readonly items: {
        readonly properties: {
          readonly viewports: { readonly items: { enum: ReadonlyArray<string> } };
        };
      };
    };
  };
}

interface Verdict {
  readonly status: "defect" | "insufficient_evidence" | "pass";
  readonly reason: string;
  readonly defects: ReadonlyArray<JsonRecord>;
}

interface Matching {
  readonly defects: ReadonlyArray<{ readonly index: number } & JsonRecord>;
  readonly session_findings: ReadonlyArray<JsonRecord>;
}

type Metadata = GraderContext["providerResponse"]["metadata"] & ResponseMetadata;

interface DefectsContext {
  readonly config?: { readonly harness?: EvalHarness; readonly model?: string };
  readonly vars: Readonly<Record<string, unknown>>;
  readonly providerResponse: { readonly metadata: Metadata };
}

const pageDefects = (
  pass: boolean,
  status: string,
  reason: string,
  details: JsonRecord = {},
): JudgedGrade => ({
  pass,
  score: pass ? 1 : 0,
  reason: `${status}: ${reason}`,
  metadata: { page_defects: { status, reason, ...details } },
});

/** Each window the judge uses the page in, as its instructions describe it. */
const judgedWidths = (own: JudgedWidths | undefined): JudgedWidths => {
  const named: Readonly<Record<string, ViewportWindow>> = WINDOWS;
  const asked =
    own !== undefined && Object.keys(own).length > 0
      ? own
      : Object.fromEntries(
          definition<Definition>("page_defects").widths.map((name) => [
            name,
            WINDOWS[name].size,
          ]),
        );
  return Object.fromEntries(
    Object.entries(asked).map(([name, width]) => {
      const viewport = "viewport" in width ? width.viewport : width;
      const description = named[name]?.description;
      return [
        name,
        { viewport, ...(description === undefined ? {} : { description }) },
      ];
    }),
  );
};

/** Set each defect beside what the final and in-session checks reported, with the turn's
 *  accounting. */
const matchChecks = Effect.fn("pageDefects.match")(function* (
  { match, schemas }: Definition,
  defects: Verdict["defects"],
  { check_output, check_log }: Metadata,
  evidence: string,
  harness: EvalHarness,
  model: string,
) {
  const prompt = fill(match, {
    defects: JSON.stringify([...defects.entries()], null, 1),
    plain: check_output?.plain ?? "",
    render: check_output?.render ?? "",
    log: JSON.stringify(check_log ?? [], null, 1),
  });
  yield* tryUser(() => {
    fs.mkdirSync(evidence, { recursive: true });
    fs.writeFileSync(path.join(evidence, "prompt.txt"), prompt);
  });
  const cwd = yield* scratch;
  const trace = yield* runAgent(harness, {
    cwd,
    prompt,
    model,
    schema: schemas.match,
    out: path.join(evidence, "stream.jsonl"),
    stderr: path.join(evidence, "err.txt"),
  });
  const output = traceResult(trace)?.structured_output;
  if (output == null) {
    return yield* userError(`the check matcher returned no reading; see ${evidence}`);
  }
  return { readings: output as Matching, accounting: traceSummary(trace) };
}, Effect.scoped);

export default async (
  _output: string,
  { config = {}, vars, providerResponse }: DefectsContext,
): Promise<JudgedGrade> => {
  const { metadata } = providerResponse;
  const { work, diagnostics } = metadata;
  const page = path.join(work, "page");
  const index = path.join(page, "index.html");
  if (!fs.existsSync(index)) {
    return pageDefects(false, "unscored", `No authored page to inspect at ${index}`);
  }
  const workflow = definition<Definition>("page_defects");
  const widths = judgedWidths(diagnostics?.widths ?? diagnostics?.comparison?.widths);
  const { items } = workflow.schemas.defects.properties.defects;
  items.properties.viewports.items.enum = Object.keys(widths);
  const { harness = "codex", model = JUDGE_MODELS[harness] } = config;
  const prompt = String(vars["prompt"]);
  const evidence = freshEvidence(work, "defects");
  const unscored = (reason: string) =>
    pageDefects(false, "unscored", reason, { evidence });

  const judged = await runJudge<Verdict>(
    {
      final: {
        page,
        payload: metadata.payload ?? "",
        condition: metadata.condition ?? diagnostics?.condition ?? "leaf",
      },
    },
    widths,
    fill(workflow.judge, {
      request: prompt.startsWith(EVAL.skill_prefix)
        ? prompt.slice(EVAL.skill_prefix.length)
        : prompt,
    }),
    workflow.schemas.defects,
    path.join(evidence, "judge"),
    { harness, model },
  );
  if (judged.output === undefined) return unscored(judged.error);
  const verdict = judged.output;
  if (verdict.status === "insufficient_evidence") return unscored(verdict.reason);

  const matched = await Effect.runPromise(
    matchChecks(
      workflow,
      verdict.defects,
      metadata,
      path.join(evidence, "match"),
      harness,
      model,
    ).pipe(
      Effect.catch((error) => Effect.succeed(error.message)),
      Effect.provide(BunServices.layer),
    ),
  );
  if (typeof matched === "string") return unscored(matched);
  const { readings, accounting } = matched;
  const byIndex = new Map(
    readings.defects.map(({ index: at, ...checks }) => [at, checks]),
  );
  const read = readings.defects.map((reading) => reading.index).sort((a, b) => a - b);
  if (
    read.length !== verdict.defects.length ||
    !verdict.defects.every((_, at) => byIndex.has(at))
  ) {
    return unscored(
      `the check matcher read defects [${read.join(", ")}] of ${verdict.defects.length}; ` +
        `see ${path.join(evidence, "match")}`,
    );
  }
  const defects = verdict.defects.map((defect, at) => ({
    ...defect,
    checks: byIndex.get(at),
  }));
  const judge = judged.metadata.trace;
  const tokensUsed = tokenUsage([...(judge ? [judge] : []), accounting], {
    includeTotal: true,
  });
  return {
    ...pageDefects(defects.length === 0, verdict.status, verdict.reason, {
      defects,
      session_findings: readings.session_findings,
      judge,
      matcher: accounting,
      evidence,
    }),
    ...(Object.keys(tokensUsed).length === 0 ? {} : { tokensUsed }),
  };
};
