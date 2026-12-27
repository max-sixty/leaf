/**
 * Press each page command and walk on a set of pages, and write a table of what Leaf's
 * panel says in passing and what a listener hears after each press.
 *
 * Writes `.tmp/words/run-*\/readings.jsonl`, screenshots under `shots/`, and a Leaf
 * comparison page at `index.html`.
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Console, Context, Effect, Option } from "effect";
import { Command, Flag } from "effect/cli";
import type * as Playwright from "playwright-core";
import {
  armCommit,
  armEntries,
  type Arms,
  chooseArms,
  optionalBaseFlag,
} from "../lib/arms.ts";
import { inPage, visitEngineFlag, WINDOWS } from "../lib/browser.ts";
import { runDirectory, userError } from "../lib/cli.ts";
import type * as KeyRoutesMod from "../../leaf_dev/in_page/key_routes.ts";
import type * as WordsSurveyMod from "../../leaf_dev/in_page/words_survey.ts";
import { namedSource } from "../lib/page-fixtures.ts";
import { REPO_ROOT } from "../lib/repo.ts";
import { makeState } from "../lib/states/index.ts";
import {
  type DriveContext,
  formatTraceback,
  launchVisitBrowser,
  said,
  visitArms,
  VisitsLayer,
  type VisitsServices,
} from "../lib/visits.ts";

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

const OPENERS = new Set([
  "comment.create",
  "page.search.open",
  "navigation.go-to.open",
  "command.reference.open",
  "select.mode.open",
]);
const SCROLLS = new Set(["page.down", "page.up", "scroll.down", "scroll.up"]);
const LAST = new Set(["history.undo"]);
const JOURNEYS: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
  ["comment.create", ["c"]],
  ["page.search.open", ["/", "type:the", "Enter", "n", "n", "Shift+n"]],
  ["command.reference.open", ["?", "ArrowDown", "ArrowDown", "End"]],
  ["select.mode.open", ["s", "ArrowDown", "ArrowDown"]],
  [
    "navigation.go-to.open",
    ["g", "Shift+v", "v", "h", "h", "Shift+h", "g", "Shift+v", "v"],
  ],
  ["question.next", ["q", "ArrowDown", "ArrowDown"]],
  ["thread.next", ["t", "Escape", "t"]],
];
const WALK_KEYS = ["ArrowDown", "ArrowRight", "End"] as const;
const TAB_STOPS = 150;
const SETTLE_MS = 300;
const LATER_MS = 4500;

const keyRoutesInPage = inPage<typeof KeyRoutesMod>(
  "dev/leaf_dev/in_page/key_routes.js",
);
const wordsSurveyInPage = inPage<typeof WordsSurveyMod>(
  "dev/leaf_dev/in_page/words_survey.js",
);

type WordsSurveyReading = ReturnType<typeof WordsSurveyMod.read>;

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

const signature = (
  reading: Pick<
    WordsSurveyReading,
    "seat" | "says" | "walk" | "focus" | "view" | "scroll" | "press"
  >,
): string =>
  JSON.stringify([
    reading.seat,
    reading.says,
    reading.walk,
    reading.focus,
    reading.view,
    reading.scroll,
    reading.press,
  ]);

const runPageSurvey = async (
  page: Playwright.Page,
  ctx: DriveContext,
  shots: string,
  outDir: string,
  runInPage: {
    readonly listen: () => Promise<void>;
    readonly read: () => Promise<WordsSurveyReading>;
    readonly focus: () => Promise<{
      readonly kind: string;
      readonly name: string;
      readonly panel: boolean;
    }>;
    readonly routesAtRest: () => Promise<Array<[string, string]>>;
    readonly walksHere: (
      pageRoutes: ReadonlyArray<string>,
    ) => Promise<Array<[string, string]>>;
  },
): Promise<Array<WordRow>> => {
  await page.clock.install();
  const rows: Array<WordRow> = [];
  let rest = "";

  const press = async (key: string): Promise<void> => {
    if (key.startsWith("type:")) {
      await page.keyboard.type(key.slice("type:".length));
    } else {
      await page.keyboard.press(key.replace("Mod+", "ControlOrMeta+"));
    }
  };

  const observe = async (step: string): Promise<WordRow> => {
    await page.waitForTimeout(SETTLE_MS);
    const now = await runInPage.read();
    const shotPath = path.join(shots, `${String(rows.length).padStart(3, "0")}.jpg`);
    writeFileSync(shotPath, await page.screenshot({ type: "jpeg", quality: 60 }));
    await page.clock.runFor(LATER_MS);
    await page.waitForTimeout(50);
    const later = await runInPage.read();
    const row: WordRow = {
      step,
      ...now,
      later: later.seat,
      later_says: later.says,
      heard_later: later.heard,
      shot: path.relative(outDir, shotPath).split(path.sep).join("/"),
    };
    rows.push(row);
    return row;
  };

  const settleRest = async (): Promise<void> => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
    await page.clock.runFor(LATER_MS);
    if (signature(await runInPage.read()) === rest) return;
    await page.reload();
    await ctx.settle();
    await runInPage.listen();
    await runInPage.read();
  };

  const sequence = async (
    route: string,
    keys: ReadonlyArray<string>,
    first = 0,
  ): Promise<void> => {
    for (let at = 0; at < keys.length; at += 1) {
      const key = keys[at]!;
      await press(key);
      await observe(at === first ? `${key} (${route})` : key);
    }
    await settleRest();
  };

  const goTo = async (): Promise<void> => {
    await press("g");
    const seconds = (await runInPage.routesAtRest()).filter(
      ([route, key]) =>
        route !== "navigation.go-to.back" &&
        route !== "command.reference.open" &&
        !SCROLLS.has(route) &&
        !key.startsWith("Tab") &&
        !key.startsWith("Shift+Tab"),
    );
    await settleRest();
    for (const [route, key] of seconds) {
      await sequence(route, ["g", key], 1);
    }
    if (seconds.some(([route]) => route === "navigation.target")) {
      await sequence("navigation.target", ["g", "a", "Tab", "Tab"], 1);
    }
  };

  const tabThrough = async (pageRoutes: ReadonlySet<string>): Promise<void> => {
    const seen = new Set<string>();
    const sortedRoutes = [...pageRoutes].sort();
    for (let i = 0; i < TAB_STOPS; i += 1) {
      await page.keyboard.press("Tab");
      await page.waitForTimeout(60);
      const focus = await runInPage.focus();
      if (focus.panel || seen.has(focus.kind)) continue;
      seen.add(focus.kind);
      const here = await runInPage.walksHere(sortedRoutes);
      const walks: ReadonlyArray<readonly [string | null, string]> =
        here.length > 0 ? here : WALK_KEYS.map((key) => [null, key] as const);
      for (const [route, key] of walks) {
        await page.keyboard.press(key);
        await observe(`Tab to ${focus.name}, ${key}${route ? ` (${route})` : ""}`);
        await page.keyboard.press("Shift+Tab");
        await page.keyboard.press("Tab");
      }
    }
  };

  await runInPage.listen();
  rest = signature(await observe("at rest"));
  const routes = await runInPage.routesAtRest();
  const available = new Set(routes.map(([route]) => route));
  for (const [route, key] of routes) {
    if (!OPENERS.has(route) && !SCROLLS.has(route) && !LAST.has(route)) {
      await sequence(route, [key, key]);
    }
  }
  for (const [route, keys] of JOURNEYS) {
    if (available.has(route)) {
      await sequence(route, keys);
    }
  }
  if (available.has("navigation.go-to.open")) {
    await goTo();
  }
  await tabThrough(available);
  for (const [route, key] of routes) {
    if (LAST.has(route)) {
      await sequence(route, [key, key]);
    }
  }
  return rows;
};

const bindSurveyHelpers = (
  services: Context.Context<VisitsServices>,
  page: Playwright.Page,
) => {
  const run = Effect.runPromiseWith(services);
  return {
    listen: () => run(wordsSurveyInPage.call("listen", page)),
    read: () => run(wordsSurveyInPage.call("read", page)),
    focus: () => run(wordsSurveyInPage.call("focus", page)),
    routesAtRest: () => run(keyRoutesInPage.call("routesAtRest", page)),
    walksHere: (pageRoutes: ReadonlyArray<string>) =>
      run(keyRoutesInPage.call("walksHere", page, pageRoutes)),
  };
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
    engine: visitEngineFlag,
    base: optionalBaseFlag,
  },
  Effect.fn(function* ({ names, engine, base }) {
    const baseOpt = Option.getOrUndefined(base);
    if (baseOpt) yield* armCommit(baseOpt);
    if (engine === "ios") {
      return yield* userError(
        "the iOS simulator's Safari takes no input, so words can't run there",
      );
    }

    const pages: Record<string, Record<string, PageArmLine>> = {};
    const out = yield* Effect.scoped(
      Effect.gen(function* () {
        const services = yield* Effect.context<VisitsServices>();
        const targetNames = names.length > 0 ? names : PAGES;
        const resolvedPages: Array<readonly [string, string]> = [];
        for (const name of targetNames) {
          resolvedPages.push([name, yield* namedSource(name)]);
        }
        const { outDir, scratch } = yield* runDirectory(REPO_ROOT, "words");
        const readingsPath = path.join(outDir, "readings.jsonl");
        writeFileSync(readingsPath, "", "utf8");
        const arms = yield* chooseArms(baseOpt, scratch);
        const browser = yield* launchVisitBrowser(engine);

        for (const [name, source] of resolvedPages) {
          const lines: Record<string, PageArmLine> = {};
          for (const [arm, version] of armEntries(arms)) {
            const shots = path.join(outDir, "shots", name, arm);
            mkdirSync(shots, { recursive: true });
            const armToVisit: Arms = { head: version };
            const visited = yield* Effect.scoped(
              visitArms(
                browser,
                armToVisit,
                makeState(name, source),
                source,
                path.join(scratch, name, arm),
                {
                  window: WINDOWS.macbook,
                  scheme: "light",
                  read: () => Effect.void,
                  run: (page, ctx) =>
                    runPageSurvey(
                      page,
                      ctx,
                      shots,
                      outDir,
                      bindSurveyHelpers(services, page),
                    ),
                },
              ),
            );
            const visit = visited[0]!;
            const line: PageArmLine = {
              page: name,
              arm,
              commit: visit.commit,
              rows:
                (visit.reading["result"] as ReadonlyArray<WordRow> | undefined) ?? [],
              ...(visit.error !== null
                ? { failed: `${visit.doing}: ${said(visit.error)}` }
                : {}),
            };
            if (visit.error !== null) {
              writeFileSync(
                path.join(outDir, `${name}-${arm}-error.txt`),
                formatTraceback(visit.error),
                "utf8",
              );
            }
            lines[arm] = line;
            appendFileSync(readingsPath, `${JSON.stringify(line)}\n`, "utf8");
            yield* Console.log(
              `${name} ${arm}: ${line.failed ?? `${line.rows.length} rows`}`,
            );
          }
          pages[name] = lines;
        }
        return outDir;
      }),
    ).pipe(Effect.provide(VisitsLayer));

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
