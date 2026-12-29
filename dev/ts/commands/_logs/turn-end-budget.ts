/**
 * `leaf-dev logs turn-end-budget` — replay `budgetedPageText` over this machine's
 * recorded `turn_end_check` and `page_repair` observations to measure token spend,
 * closed-`<details>` savings, and exact stale-edit retention across budget thresholds.
 */
import { Console, Effect, FileSystem, Option, Path, Predicate } from "effect";
import { Command, Flag } from "effect/cli";
import { LiveAgentsLayer } from "../../../../server/agents/live-layer.ts";
import { passagesLines } from "../../../../server/agents/page-ops.ts";
import {
  budgetedPageText,
  pageText,
} from "../../../../server/agents/turn-end-check.ts";
import { readEvents } from "../../../../server/records/events.ts";
import {
  type ObservationInstant,
  type ObservationRecord,
  readObservations,
} from "../../../../server/records/observations.ts";
import { parseSourceDocument } from "../../../../server/source/html.ts";
import { type Passages, pagePassages } from "../../../../server/source/passages.ts";
import {
  instantUs,
  readJsonObject,
  readText,
  timeFlag,
} from "../../lib/reply-phases.ts";
import { formatTable, surveyedPages } from "./usage.ts";

const BUDGETS = [40_000, 25_000, 20_000, 15_000, 10_000, 0] as const;

interface UsageTotals {
  input: number;
  cacheRead: number;
  cacheCreate: number;
  output: number;
}

const num = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

const revisionHtmlPath = Effect.fnUntraced(function* (
  pageDir: string,
  activation: string,
) {
  const pathService = yield* Path.Path;
  const dash = activation.indexOf("-");
  const hash = dash >= 0 ? activation.slice(dash + 1) : activation;
  const meta = yield* readJsonObject(
    pathService.join(pageDir, "revisions", `${hash}.json`),
  );
  if (meta === undefined || typeof meta["html"] !== "string") return undefined;
  const digest = meta["html"].replace(/^sha256:/, "");
  return pathService.join(pageDir, "revisions", `${digest}.html`);
});

const surveyTurnEndBudget = Effect.fn("logs.surveyTurnEndBudget")(function* (
  pages: ReadonlyArray<string>,
  since: ObservationInstant | undefined,
) {
  const fs = yield* FileSystem.FileSystem;
  const dedupedRuns = new Map<string, ObservationRecord>();
  let rawPageRuns = 0;
  let matchedPageRuns = 0;
  let cliffPageRuns = 0;
  let locatedStaleEdits = 0;
  let repairsChanged = 0;
  let repairsUnchanged = 0;

  let fullChars = 0;
  const budgetChars = new Map<number, number>(BUDGETS.map((b) => [b, 0]));
  const budgetHits = new Map<number, number>(BUDGETS.map((b) => [b, 0]));

  yield* Effect.forEach(
    pages,
    Effect.fnUntraced(function* (page) {
      const obs = yield* readObservations(page, {
        since,
        types: ["turn_end_check", "page_repair"],
      });
      if (obs.length === 0) return;

      const checks: Array<ObservationRecord> = [];
      for (const row of obs) {
        if (row.type === "page_repair") {
          if (row["outcome"] === "changed") repairsChanged += 1;
          else repairsUnchanged += 1;
          continue;
        }
        rawPageRuns += 1;
        const runKey =
          typeof row["run"] === "string" ? row["run"] : `${page}:${row.ts}`;
        if (!dedupedRuns.has(runKey)) dedupedRuns.set(runKey, row);
        checks.push(row);
      }
      if (checks.length === 0) return;

      const events = yield* readEvents(page).pipe(Effect.orElseSucceed(() => []));
      const activations = events
        .flatMap((ev) =>
          typeof ev["activation"] === "string" && typeof ev.ts === "string"
            ? [{ us: instantUs(ev.ts), activation: ev["activation"] }]
            : [],
        )
        .sort((a, b) => (a.us < b.us ? -1 : a.us > b.us ? 1 : 0));
      if (activations.length === 0) return;

      const renderedByActivation = new Map<
        string,
        {
          readonly full: string;
          readonly cliff: boolean;
          readonly byBudget: ReadonlyMap<number, string>;
        } | null
      >();

      const loadRendered = Effect.fnUntraced(function* (activation: string) {
        if (renderedByActivation.has(activation)) {
          return renderedByActivation.get(activation)!;
        }
        const htmlPath = yield* revisionHtmlPath(page, activation);
        if (htmlPath === undefined || !(yield* fs.exists(htmlPath))) {
          renderedByActivation.set(activation, null);
          return null;
        }
        const html = yield* readText(htmlPath);
        if (html === undefined) {
          renderedByActivation.set(activation, null);
          return null;
        }
        const parsed = yield* Effect.try(() =>
          pagePassages(parseSourceDocument(html), {}),
        ).pipe(Effect.option);
        if (Option.isNone(parsed)) {
          renderedByActivation.set(activation, null);
          return null;
        }
        const passages: Passages = parsed.value;
        const full = pageText(passagesLines(passages));
        const collapsedChars = passages.closedDetails.reduce(
          (sum, [lo, hi]) => sum + (hi - lo),
          0,
        );
        const visibleChars = passages.text.length - collapsedChars;
        const cliff =
          visibleChars > 25_000 &&
          passages.closedDetails.some(([lo, hi]) => hi - lo <= 1_000);
        const byBudget = new Map<number, string>(
          BUDGETS.map((b) => [b, pageText(budgetedPageText(passages, b))]),
        );
        const entry = { full, cliff, byBudget };
        renderedByActivation.set(activation, entry);
        return entry;
      });

      for (const check of checks) {
        const checkUs = instantUs(check.ts);
        let act = activations[0]!.activation;
        for (const rev of activations) {
          if (rev.us <= checkUs) act = rev.activation;
          else break;
        }
        const rendered = yield* loadRendered(act);
        if (rendered === null) continue;
        matchedPageRuns += 1;
        if (rendered.cliff) cliffPageRuns += 1;
        fullChars += rendered.full.length;
        for (const b of BUDGETS) {
          budgetChars.set(b, budgetChars.get(b)! + rendered.byBudget.get(b)!.length);
        }

        const findings = Array.isArray(check["findings"]) ? check["findings"] : [];
        for (const finding of findings) {
          if (!Predicate.isObject(finding) || finding["kind"] !== "stale") continue;
          const edit = finding["edit"];
          const words = Predicate.isObject(edit) ? edit["words"] : undefined;
          if (typeof words !== "string" || words.length < 4) continue;
          if (!rendered.full.includes(words)) continue;
          locatedStaleEdits += 1;
          for (const b of BUDGETS) {
            if (rendered.byBudget.get(b)!.includes(words)) {
              budgetHits.set(b, budgetHits.get(b)! + 1);
            }
          }
        }
      }
    }),
    { concurrency: 8 },
  );

  const tokens: UsageTotals = { input: 0, cacheRead: 0, cacheCreate: 0, output: 0 };
  for (const row of dedupedRuns.values()) {
    const usage = row["usage"];
    if (!Predicate.isObject(usage)) continue;
    tokens.input += num(usage["input_tokens"]);
    tokens.cacheRead += num(usage["cache_read_input_tokens"]);
    tokens.cacheCreate += num(usage["cache_creation_input_tokens"]);
    tokens.output += num(usage["output_tokens"]);
  }

  return {
    pages: pages.length,
    unique_runs: dedupedRuns.size,
    raw_page_runs: rawPageRuns,
    matched_page_runs: matchedPageRuns,
    cliff_page_runs: cliffPageRuns,
    located_stale_edits: locatedStaleEdits,
    repairs: { changed: repairsChanged, unchanged: repairsUnchanged },
    tokens,
    full_html_chars: fullChars,
    budgets: BUDGETS.map((budget) => {
      const chars = budgetChars.get(budget)!;
      const kept = budgetHits.get(budget)!;
      return {
        details_budget: budget,
        html_chars: chars,
        saved_pct:
          fullChars > 0 ? Number(((1 - chars / fullChars) * 100).toFixed(1)) : 0,
        stale_edits_kept: kept,
        recall_pct:
          locatedStaleEdits > 0
            ? Number(((kept / locatedStaleEdits) * 100).toFixed(1))
            : 100,
      };
    }),
  };
});

export const turnEndBudgetCommand = Command.make(
  "turn-end-budget",
  {
    since: timeFlag(
      "since",
      "Include observations from this timezone-qualified ISO time.",
    ),
    asJson: Flag.Boolean("json").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Print the replay summary as JSON."),
    ),
  },
  Effect.fn(function* ({ asJson, since }) {
    const result = yield* surveyTurnEndBudget(
      yield* surveyedPages().pipe(Effect.provide(LiveAgentsLayer)),
      Option.getOrUndefined(since),
    );
    if (asJson) {
      yield* Console.log(JSON.stringify(result, null, 2));
      return;
    }
    const millions = (n: number) => `${(n / 1e6).toFixed(2)}M`;
    yield* Console.log(
      [
        `${result.unique_runs} unique turn_end_check runs (${result.raw_page_runs} page-runs across ${result.pages} surveyed pages)`,
        `Tokens: ${millions(result.tokens.input)} uncached input, ${millions(result.tokens.cacheRead)} cache_read, ${millions(result.tokens.cacheCreate)} cache_create, ${millions(result.tokens.output)} output`,
        `Page repairs: ${result.repairs.changed} changed, ${result.repairs.unchanged} unchanged`,
        `Matched ${result.matched_page_runs} page-runs (${result.cliff_page_runs} with >25k visible + <=1k closed <details>), ${result.located_stale_edits} located stale edits`,
        "",
        formatTable([
          ["details_budget", "html_chars", "saved_%", "stale_kept", "recall_%"],
          [
            "full (300k)",
            millions(result.full_html_chars),
            "0.0%",
            `${result.located_stale_edits}/${result.located_stale_edits}`,
            "100.0%",
          ],
          ...result.budgets.map((row) => [
            row.details_budget === 0 ? "0" : `${row.details_budget / 1000}k`,
            millions(row.html_chars),
            `${row.saved_pct.toFixed(1)}%`,
            `${row.stale_edits_kept}/${result.located_stale_edits}`,
            `${row.recall_pct.toFixed(1)}%`,
          ]),
        ]),
      ].join("\n"),
    );
  }),
).pipe(
  Command.withDescription(
    "Replay turn-end-check closed-<details> budgets against recorded page logs.",
  ),
);
