/**
 * Press each page command and walk on a set of pages, and write a table of what Leaf's
 * panel says in passing and what a listener hears after each press.
 *
 * Writes `.tmp/words/run-*\/readings.jsonl`, screenshots under `shots/`, and a Leaf
 * comparison page at `index.html`.
 */
import { appendFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Console, Effect, Option } from "effect";
import { Command, Flag } from "effect/cli";
import { runDirectory, userError } from "../lib/cli.ts";
import {
  armCommit,
  engineFlag,
  optionalBaseFlag,
  runPythonWords,
} from "../lib/py-states.ts";
import { REPO_ROOT } from "../lib/repo.ts";

const PAGES = [
  "review-a-plan",
  "alert-review",
  "ship-review",
  "pr-walkthrough",
  "lost-update",
  "triage-board",
  "deploy-config",
  "security-boundary",
] as const;

export interface WordRow {
  readonly step: string;
  readonly seat: string;
  readonly says: string | null;
  readonly press: string | null;
  readonly walk: string | null;
  readonly typed: string;
  readonly heard: ReadonlyArray<string>;
  readonly focus: string;
  readonly view: string | null;
  readonly scroll: number;
  readonly later: string;
  readonly later_says: string | null;
  readonly heard_later: ReadonlyArray<string>;
  readonly shot: string;
}

export interface PageArmLine {
  readonly page: string;
  readonly arm: string;
  readonly commit: string;
  readonly failed?: string;
  readonly rows: ReadonlyArray<WordRow>;
}

const escapeHtml = (s: string): string =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export const keyed = (
  rows: ReadonlyArray<WordRow>,
): Map<string, { step: string; row: WordRow }> => {
  const counts = new Map<string, number>();
  const out = new Map<string, { step: string; row: WordRow }>();
  for (const row of rows) {
    const n = counts.get(row.step) ?? 0;
    out.set(`${row.step}\x00${n}`, { step: row.step, row });
    counts.set(row.step, n + 1);
  }
  return out;
};

const CELLS: ReadonlyArray<readonly [string, (row: WordRow) => string]> = [
  [
    "Seat",
    (r) =>
      `${r.typed ? `[typed “${r.typed}”] ` : ""}${r.seat}${r.says ? ` (${r.says})` : ""}`,
  ],
  ["After 4 s", (r) => (r.later !== r.seat ? r.later : "=")],
  ["Heard", (r) => [...r.heard, ...r.heard_later].join(" | ")],
];

export const renderCell = (
  before: WordRow | undefined,
  after: WordRow | undefined,
  read: (row: WordRow) => string,
): string => {
  const now = after ? escapeHtml(read(after)) : "—";
  if (before === undefined) return `<td>${now}</td>`;
  const was = escapeHtml(read(before));
  if (after === undefined) return `<td><del>${was}</del></td>`;
  return was === now
    ? `<td>${now}</td>`
    : `<td data-differs=""><del>${was}</del> ${now}</td>`;
};

const STYLE = `<style>
.words td, .words th { vertical-align: top; font-size: 0.85em; }
.words td[data-differs] { background: color-mix(in oklch, var(--lf-accent, orange) 12%, transparent); }
.words del { opacity: 0.6; }
</style>`;

export const renderTable = (
  name: string,
  lines: Readonly<Record<string, PageArmLine>>,
) => {
  const head = keyed(lines["head"]!.rows);
  const base = "base" in lines ? keyed(lines["base"]!.rows) : undefined;
  const rows = new Map(head);
  if (base) for (const [k, v] of base) if (!rows.has(k)) rows.set(k, v);
  let differ = 0;
  const body = [...rows.entries()].map(([k, entry]) => {
    const cells = CELLS.map(([, read]) =>
      renderCell(base?.get(k)?.row, head.get(k)?.row, read),
    );
    if (cells.some((c) => c.includes("data-differs") || c.includes("<del>")))
      differ += 1;
    return `<tr><th scope="row"><a href="${escapeHtml(entry.row.shot)}">${escapeHtml(entry.step)}</a></th>${cells.join("")}</tr>`;
  });
  const failed = Object.entries(lines)
    .filter(([, line]) => line.failed)
    .map(
      ([arm, line]) =>
        `<p>${escapeHtml(arm)} failed at ${escapeHtml(line.failed!)}</p>`,
    )
    .join("");
  const headers = CELLS.map(([title]) => `<th scope="col">${title}</th>`).join("");
  return {
    section: `<section id="${escapeHtml(name)}"><h2>${escapeHtml(name)}</h2>${failed}<table class="words"><thead><tr><th scope="col">Press</th>${headers}</tr></thead><tbody>${body.join("")}</tbody></table></section>`,
    rows: rows.size,
    differ,
  };
};

export const renderReport = (
  pages: Readonly<Record<string, Readonly<Record<string, PageArmLine>>>>,
  outDir: string,
): string => {
  const tables = Object.entries(pages).map(([name, lines]) => ({
    name,
    ...renderTable(name, lines),
  }));
  const arms = Object.values(pages)[0]!;
  const commits = Object.entries(arms)
    .map(([arm, line]) => `${arm} at ${line.commit.slice(0, 9)}`)
    .join(", ");
  const differing =
    "base" in arms
      ? `<p>Rows the arms differ in: ${tables.map((t) => `<a href="#${escapeHtml(t.name)}">${escapeHtml(t.name)}</a> ${t.differ} of ${t.rows}`).join(", ")}.</p>`
      : "";
  const pagePath = path.join(outDir, "index.html");
  const description =
    "What Leaf's panel says in passing, and what a listener hears, after each press on a set of pages.";
  writeFileSync(
    pagePath,
    `<!doctype html>\n<html lang="en">\n<head>\n<title>Passing words</title>\n<meta name="description" content="${escapeHtml(description)}">\n${STYLE}\n</head>\n<body>\n<main class="layout-column">\n<h1>Passing words</h1>\n<p>What the panel's seat says after each press (${commits}), ending in the press its\nfield's end offers, with the kind of reading in parentheses; what it says once a notice's\nmoment has passed, = where nothing changed; and what the live region said. A press\nlinks to its capture. Regenerate with <code>dev/leaf-dev words</code>.</p>\n${differing}\n${tables.map((t) => t.section).join("")}\n</main>\n</body>\n</html>\n`,
    "utf8",
  );
  return pagePath;
};

export default Command.make(
  "words",
  {
    names: Flag.String("page").pipe(
      Flag.atLeast(0),
      Flag.withMetavar("NAME"),
      Flag.withDescription(
        "Survey only this page (example or fixture name); repeat for more.",
      ),
    ),
    engine: engineFlag,
    base: optionalBaseFlag,
  },
  Effect.fn(function* ({ names, engine, base }) {
    const baseOpt = Option.getOrUndefined(base);
    if (baseOpt) yield* armCommit(baseOpt);
    if (engine === "ios")
      return yield* userError(
        "the iOS simulator's Safari takes no input, so words can't run there",
      );

    const pages: Record<string, Record<string, PageArmLine>> = {};
    const out = yield* Effect.scoped(
      Effect.gen(function* () {
        const { outDir, scratch } = yield* runDirectory(REPO_ROOT, "words");
        const readingsPath = path.join(outDir, "readings.jsonl");
        writeFileSync(readingsPath, "", "utf8");
        yield* runPythonWords<
          { readonly page: string; readonly lines: Record<string, PageArmLine> },
          never
        >(
          {
            pages: names.length > 0 ? names : PAGES,
            engine,
            base: baseOpt ?? null,
            out: outDir,
            scratch,
          },
          ({ page, lines }) =>
            Effect.gen(function* () {
              pages[page] = lines;
              for (const [arm, line] of Object.entries(lines)) {
                appendFileSync(readingsPath, `${JSON.stringify(line)}\n`, "utf8");
                yield* Console.log(
                  `${page} ${arm}: ${line.failed ?? `${line.rows.length} rows`}`,
                );
              }
            }),
        );
        return outDir;
      }),
    );

    yield* Console.log(renderReport(pages, out));
    if (
      Object.values(pages).some((lines) =>
        Object.values(lines).some((l) => l.failed !== undefined),
      )
    ) {
      return yield* userError("a page failed; see its line in readings.jsonl");
    }
  }),
).pipe(
  Command.withDescription(
    "Press each page command and walk on a set of pages, and write a table of what the panel says in passing after each press.",
  ),
);
