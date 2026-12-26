/**
 * Chart the latest journey samples kept on this machine, or tabulate their replies.
 *
 * The chart draws when each sign of the release ask came. The table (`--replies`)
 * gives, for each target and case, the time of the whole reply and the parts it went
 * to (`replyBreakdown`), over the kept samples of the latest version each target ran
 * in each case, or with `--since` over every sample kept since then.
 */
import { Console, Effect, Option } from "effect";
import { Command, Flag } from "effect/cli";
import type { ObservationInstant } from "../../../../server/records/observations.ts";
import { userError } from "../../lib/cli.ts";
import { instantUs, localIso, readText, timeFlag } from "../../lib/reply-phases.ts";
import { CASES, HARNESS_TARGETS, samplesPath } from "./shared.ts";

export interface JourneySample {
  readonly target: string;
  readonly version: string;
  readonly at?: string | undefined;
  readonly case?: string | undefined;
  readonly preview?: boolean | undefined;
  readonly userEnd?: string | undefined;
  readonly comment: {
    readonly milestones?:
      | Readonly<Record<string, { readonly elapsed_s: number }>>
      | undefined;
    readonly approved?: ReadonlyArray<string> | undefined;
    readonly reply?: Readonly<Record<string, unknown>> | undefined;
  };
}

const SIGNS = [
  ["title", "titled", "var(--lf-series-2)"],
  ["picked up", "opened", "var(--lf-series-5)"],
  ["work started", "started", "var(--lf-series-1)"],
  ["progress", "progress", "var(--lf-series-4)"],
  ["reply", "answered", "var(--lf-series-3)"],
] as const;

const TICKS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500] as const;
const LABEL_PX = 5.5;

const PARTS = [
  ["Harness busy first", "busyMs"],
  ["Delivery", "deliveryMs"],
  ["Leaf's commands", "leafCommandsMs"],
  ["Leaf's hooks", "leafHooksMs"],
  ["Harness", "harnessMs"],
  ["Model: wait", "waitMs"],
  ["Model: generation", "generationMs"],
  ["Model: unsplit", null],
  ["Other tools", "otherToolsMs"],
  ["Idle", "idleMs"],
] as const;

const chartTarget = (sample: JourneySample): string => {
  const harness = HARNESS_TARGETS[sample.target];
  return (
    (harness === undefined ? sample.target : harness.title) +
    (sample.preview ? " through a preview" : "") +
    (sample.userEnd === "http" ? " over HTTP" : "")
  );
};

const latest = (samples: ReadonlyArray<JourneySample>): Array<JourneySample> => {
  const rowKey = (s: JourneySample) => `${chartTarget(s)}\0${s.case ?? "waiting"}`;
  const withMilestones = samples.filter((s) => s.comment?.milestones !== undefined);
  const versions = new Map<string, string>();
  for (const s of withMilestones) versions.set(rowKey(s), s.version);
  return withMilestones.filter((s) => s.version === versions.get(rowKey(s)));
};

const chosen = (
  samples: ReadonlyArray<JourneySample>,
  since: ObservationInstant | undefined,
): Array<JourneySample> => {
  if (since === undefined) return latest(samples);
  return samples.filter(
    (s) =>
      s.comment?.milestones !== undefined &&
      typeof s.at === "string" &&
      instantUs(s.at) >= since,
  );
};

const mean = (values: ReadonlyArray<number>): number =>
  values.reduce((acc, v) => acc + v, 0) / values.length;

const span = (values: ReadonlyArray<number>, digits = 1): string => {
  const low = Math.min(...values);
  const high = Math.max(...values);
  return low === high
    ? low.toFixed(digits)
    : `${low.toFixed(digits)}–${high.toFixed(digits)}`;
};

export const replyTable = (
  samples: ReadonlyArray<JourneySample>,
  since?: ObservationInstant,
): string => {
  const grouped = new Map<
    string,
    {
      readonly target: string;
      readonly caseName: string;
      readonly items: Array<Readonly<Record<string, unknown>>>;
    }
  >();
  for (const sample of chosen(samples, since)) {
    const reply = sample.comment.reply;
    if (sample.case !== undefined && reply !== undefined && reply !== null) {
      const target = chartTarget(sample);
      const key = `${target}\0${sample.case}`;
      let entry = grouped.get(key);
      if (entry === undefined) {
        entry = { target, caseName: sample.case, items: [] };
        grouped.set(key, entry);
      }
      entry.items.push(reply);
    }
  }
  const caseOrder = (c: string) => {
    const idx = CASES.indexOf(c as (typeof CASES)[number]);
    return idx === -1 ? CASES.length : idx;
  };
  const groups = [...grouped.values()].sort((a, b) =>
    a.target !== b.target
      ? a.target < b.target
        ? -1
        : 1
      : caseOrder(a.caseName) - caseOrder(b.caseName),
  );

  const part = (
    reply: Readonly<Record<string, unknown>>,
    key: string | null,
  ): number => {
    if (key === null) {
      const split = Number(reply["waitMs"] ?? 0) + Number(reply["generationMs"] ?? 0);
      return (Number(reply["modelMs"] ?? 0) - split) / 1000;
    }
    return Number(reply[key] ?? 0) / 1000;
  };

  const row = (
    name: string,
    cell: (group: ReadonlyArray<Readonly<Record<string, unknown>>>) => string,
  ): string => `| ${name} | ${groups.map((g) => cell(g.items)).join(" | ")} |`;

  const share =
    (key: string | null) =>
    (group: ReadonlyArray<Readonly<Record<string, unknown>>>): string => {
      const m = mean(group.map((r) => part(r, key)));
      const whole = mean(group.map((r) => Number(r["wholeMs"] ?? 0) / 1000));
      const pct = whole === 0 ? 0 : Math.round((m / whole) * 100);
      return `${m.toFixed(1)} (${pct}%)`;
    };

  const whole =
    (less: string | null = null) =>
    (group: ReadonlyArray<Readonly<Record<string, unknown>>>): string => {
      const values = group.map(
        (r) =>
          (Number(r["wholeMs"] ?? 0) - (less !== null ? Number(r[less] ?? 0) : 0)) /
          1000,
      );
      return `**${mean(values).toFixed(1)}** (${span(values)})`;
    };

  const tokens = (group: ReadonlyArray<Readonly<Record<string, unknown>>>): string => {
    const known = group
      .map((r) => r["outputTokens"])
      .filter((v): v is number => typeof v === "number");
    return known.length > 0 ? span(known, 0) : "–";
  };

  return [
    "| Seconds, mean (share) | " +
      groups.map((g) => `${g.target}, ${g.caseName}`).join(" | ") +
      " |",
    `| --- |${" --: |".repeat(groups.length)}`,
    row("Runs", (g) => String(g.length)),
    row("Whole reply (range)", whole()),
    row("After the boundary (range)", whole("busyMs")),
    ...PARTS.map(([name, key]) => row(name, share(key))),
    row("Leaf's share", share("leafMs")),
    row("Model calls", (g) =>
      span(
        g.map((r) => (Array.isArray(r["modelCalls"]) ? r["modelCalls"].length : 0)),
        0,
      ),
    ),
    row("Output tokens", tokens),
  ].join("\n");
};

export interface ChartRow {
  readonly row: string;
  readonly sign: string;
  readonly s: number;
}

export const chartRows = (
  samples: ReadonlyArray<JourneySample>,
  since?: ObservationInstant,
): Array<ChartRow> => {
  const rows: Array<ChartRow> = [];
  for (const sample of chosen(samples, since)) {
    const name =
      chartTarget(sample) + (sample.case === "working" ? " while working" : "");
    const version = sample.version.replace(/[0-9a-f]{32,}/g, (sha) => sha.slice(0, 8));
    const prompted =
      sample.comment.approved && sample.comment.approved.length > 0
        ? " after a permission prompt"
        : "";
    const row = `${name}${prompted} at ${version}`;
    const milestones = sample.comment.milestones ?? {};
    for (const [sign, key] of SIGNS) {
      const milestone = milestones[key];
      if (milestone !== undefined) {
        rows.push({
          row,
          sign,
          s: Math.round(milestone.elapsed_s * 100) / 100,
        });
      }
    }
  }
  return rows;
};

const escapeHtmlPre = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export const chartMarkup = (rows: ReadonlyArray<ChartRow>): string => {
  const seconds = rows.map((r) => r.s);
  const domain = [Math.min(...seconds) / 1.5, Math.max(...seconds) * 1.5];
  const shown = SIGNS.filter(([sign]) => rows.some((r) => r.sign === sign));
  const rowNames = [...new Set(rows.map((r) => r.row))];
  const described = rowNames
    .map(
      (row) =>
        `${row}: ` +
        rows
          .filter((r) => r.row === row)
          .map((r) => `${r.sign} ${r.s} s`)
          .join(", "),
    )
    .join("; ");
  const maxLen = Math.max(...rows.map((r) => r.row.length));
  const ticks = TICKS.filter((t) => domain[0]! <= t && t <= domain[1]!);
  const body = `{
  ariaLabel: ${JSON.stringify(`Seconds after the comment until each sign. ${described}.`)},
  x: {
    type: "log",
    domain: ${JSON.stringify(domain)},
    ticks: ${JSON.stringify(ticks)},
    tickFormat: (d) => String(d),
    grid: true,
    label: "seconds after the comment (log scale)",
  },
  y: {label: null},
  color: {
    legend: true,
    domain: ${JSON.stringify(shown.map(([sign]) => sign))},
    range: ${JSON.stringify(shown.map(([, , color]) => color))},
  },
  symbol: {domain: ${JSON.stringify(shown.map(([sign]) => sign))}},
  marginLeft: ${LABEL_PX * maxLen + 16},
  marks: [
    Plot.dot(${JSON.stringify(rows)}, {x: "s", y: "row", fill: "sign", symbol: "sign", r: 6}),
  ],
}`;
  return `<lf-chart id="journey-signs" data-height="240"><pre>\n${escapeHtmlPre(body)}\n</pre></lf-chart>`;
};

export const chartCommand = Command.make(
  "chart",
  {
    replies: Flag.Boolean("replies").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Print a Markdown table of where each target's replies went in each case instead.",
      ),
    ),
    since: timeFlag(
      "since",
      "Read every sample kept since this ISO time, with its zone, rather than the latest version's.",
    ),
  },
  Effect.fn(function* ({ replies, since }) {
    const path = yield* samplesPath();
    const text = yield* readText(path);
    const samples: Array<JourneySample> =
      text === undefined
        ? []
        : text
            .split("\n")
            .filter((line) => line.trim().length > 0)
            .map((line) => JSON.parse(line) as JourneySample);
    const cutoff = Option.getOrUndefined(since);
    const selected = chosen(samples, cutoff);
    if (selected.length === 0) {
      const kept = cutoff !== undefined ? ` kept since ${localIso(cutoff)}` : "";
      return yield* userError(
        `${path} holds no sample with milestones${kept}; run \`leaf-dev journey run\``,
      );
    }
    if (replies) {
      const hasReplies = selected.some(
        (s) =>
          s.case !== undefined &&
          s.comment.reply !== undefined &&
          s.comment.reply !== null,
      );
      if (!hasReplies) {
        return yield* userError(
          `${path} holds no sample with reply breakdowns; run a harness target with \`leaf-dev journey run\``,
        );
      }
      yield* Console.log(replyTable(samples, cutoff));
      return;
    }
    yield* Console.log(chartMarkup(chartRows(samples, cutoff)));
  }),
).pipe(
  Command.withDescription(
    "Print an `lf-chart` of recorded delivery and work milestones, for the latest " +
      "code version each target ran in this machine's kept samples.",
  ),
);
