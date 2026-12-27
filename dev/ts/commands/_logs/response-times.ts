/**
 * `leaf-dev logs response-times` — distribution from user message versions to
 * first progress or answer across Leaf page logs.
 */
import { Console, Effect, Option, Path } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { localNowIso } from "../../../../server/platform/refusals.ts";
import {
  canonicalPath,
  EVENTS_FILE,
  statIfExists,
} from "../../../../server/storage/files.ts";
import { userError } from "../../lib/cli.ts";
import {
  distribution,
  makeTranscriptLoader,
  type PageTimingReport,
  pageTimings,
  spread,
} from "../../lib/page-timings.ts";
import { instantUs, localIso, timeFlag, WAIT_CAUSES } from "../../lib/reply-phases.ts";

const MILESTONES = [
  "queued",
  "opened",
  "titled",
  "started",
  "progress",
  "first_reply",
  "send_to_visible",
  "activated",
  "answered",
  "failure",
] as const;

const fmtCounts = (counts: Record<string, number>) =>
  `{${Object.entries(counts)
    .map(([k, v]) => `'${k}': ${v}`)
    .join(", ")}}`;

const padNum = (v: number | null, w: number) =>
  v === null ? "—".padStart(w) : v.toFixed(1).padStart(w);

export const responseTimesCommand = Command.make(
  "response-times",
  {
    pages: Argument.Directory("pages", { mustExist: true }).pipe(
      Argument.variadic({ min: 1 }),
    ),
    since: timeFlag(
      "since",
      "Include inputs from this timezone-qualified ISO timestamp.",
    ),
    until: timeFlag("until", "Exclusive input/evidence cutoff; defaults to now."),
    excludePurpose: Flag.String("exclude-purpose").pipe(
      Flag.atLeast(0),
      Flag.withDescription(
        "Exclude a declared run purpose (repeatable); unmarked inputs stay unknown.",
      ),
    ),
    asJson: Flag.Boolean("json").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Keep every sample and its exact evidence."),
    ),
  },
  Effect.fn(function* ({ asJson, excludePurpose, pages, since, until }) {
    const pathService = yield* Path.Path;
    const beginning = Option.getOrUndefined(since);
    const cutoff = Option.isSome(until) ? until.value : instantUs(yield* localNowIso);
    const untilIso = localIso(cutoff);
    if (beginning !== undefined && beginning >= cutoff)
      return yield* userError("--since must precede --until");

    const paths = [
      ...new Set(yield* Effect.forEach(pages, (p) => canonicalPath(p))),
    ].sort();
    for (const page of paths) {
      if ((yield* statIfExists(pathService.join(page, EVENTS_FILE)))?.type !== "File") {
        return yield* userError(`${page} is not an initialized page`);
      }
    }

    const loader = makeTranscriptLoader();
    const readings: Array<PageTimingReport> = [];
    for (const page of paths) {
      readings.push(
        yield* pageTimings(page, {
          since: beginning,
          until: cutoff,
          records: loader,
        }),
      );
    }

    const allRows = readings.flatMap((r) => r.samples);
    const purposes: Record<string, number> = {};
    for (const row of allRows) {
      const p =
        typeof row.provenance?.["purpose"] === "string"
          ? row.provenance["purpose"]
          : "unknown";
      purposes[p] = (purposes[p] ?? 0) + 1;
    }
    const excluded = new Set(excludePurpose);
    const rows = allRows.filter(
      (r) =>
        typeof r.provenance?.["purpose"] !== "string" ||
        !excluded.has(r.provenance["purpose"]),
    );
    const selection = {
      inputs_before_filter: allRows.length,
      excluded_inputs: allRows.length - rows.length,
      exclude_purpose: [...excludePurpose],
      declared_purposes: purposes,
    };

    const summary: Record<string, ReturnType<typeof spread>> = {};
    for (const name of MILESTONES) summary[name] = distribution(rows, name);

    const delivered = rows.filter((r) => "opened" in r.milestones);
    summary["delivered"] = spread(
      delivered,
      delivered.flatMap((r) => {
        const ends = (["started", "answered"] as const)
          .filter((n) => n in r.milestones)
          .map((n) => r.milestones[n]!.elapsed_s);
        return ends.length > 0
          ? [Math.min(...ends) - r.milestones["opened"]!.elapsed_s]
          : [];
      }),
    );
    summary["forked"] = distribution(
      rows.filter((r) => r.fork?.outcome === "posted"),
      "first_reply",
    );

    const forkCounts: Record<string, number> = {};
    for (const r of rows)
      if (r.fork !== null)
        forkCounts[r.fork.outcome] = (forkCounts[r.fork.outcome] ?? 0) + 1;

    summary["leaf_commands"] = spread(
      rows,
      rows.flatMap((r) => (r.leaf_commands_s !== null ? [r.leaf_commands_s] : [])),
    );
    for (const cause of WAIT_CAUSES) {
      const waits = rows.filter((r) => r.pickup?.cause === cause);
      summary[`opened_${cause}`] = spread(
        waits,
        waits.map((r) => r.pickup!.ms / 1000),
      );
    }
    for (const kind of ["waiting", "working"] as const) {
      const replies = rows.flatMap((r) => (r.reply?.case === kind ? [r.reply] : []));
      summary[`whole_${kind}`] = spread(
        rows,
        replies.map((r) => r.wholeMs / 1000),
      );
      summary[`leaf_share_${kind}`] = spread(
        rows,
        replies.map((r) => r.leafMs / 1000),
      );
    }

    if (asJson) {
      yield* Console.log(
        JSON.stringify(
          {
            pages: readings.map(({ samples: _s, ...rest }) => rest),
            summary,
            forks: forkCounts,
            selection,
            samples: rows.map((row) => ({ ...row, observed_until: untilIso })),
          },
          null,
          2,
        ),
      );
      return;
    }

    const unlinkedTotal = readings.reduce(
      (s, r) => s + r.unlinked_agent_replies.length,
      0,
    );
    yield* Console.log(
      [
        `${rows.length} user message versions across ${paths.length} pages; observed until ${untilIso}`,
        "Seconds from server admission, except send_to_visible uses one browser's monotonic clock.",
        `Declared run purposes: ${fmtCounts(purposes)}; excluded inputs: ${allRows.length - rows.length}`,
        "Percentiles cover observed milestones only; visibility diagnostics are best effort.",
        `Unlinked agent replies: ${unlinkedTotal}; missing means no exact-linked observation.`,
        "delivered runs from opened to the session's start or answer; forked is first_reply over the inputs whose line fork posted its progress message.",
        `Line forks: ${Object.keys(forkCounts).length > 0 ? fmtCounts(forkCounts) : "none"}`,
        "leaf_commands reads each command's own record on any harness; whole_* and leaf_share_* read Claude Code transcripts, so their missing includes every other input.",
        "opened_* sorts each opened pickup a Claude Code transcript on this machine covers by what ended its wait (`pickupWait` in dev/ts/lib/reply-phases.ts), over those inputs alone.",
        "milestone           observed  missing  clock errors      p50      p90      p95      max     total",
        ...Object.entries(summary).map(([name, s]) => {
          const vals = [
            padNum(s.p50_s, 8),
            padNum(s.p90_s, 8),
            padNum(s.p95_s, 8),
            padNum(s.max_s, 8),
            s.total_s.toFixed(0).padStart(9),
          ].join(" ");
          return `${name.padEnd(19)} ${String(s.observed).padStart(8)} ${String(s.missing).padStart(8)} ${String(s.clock_errors).padStart(12)} ${vals}`;
        }),
      ].join("\n"),
    );
  }),
).pipe(
  Command.withShortDescription(
    "Distribution from user message versions to first progress or answer in PAGE logs.",
  ),
  Command.withDescription(
    "Distribution from user message versions to first progress or answer in PAGE logs.\n\n" +
      "Declared run purposes can select out test/automated runs; an unmarked input remains unknown. " +
      "Missing observations remain in the denominator. No input text is printed. " +
      "--until fixes both the cohort and its observation cutoff.",
  ),
);
