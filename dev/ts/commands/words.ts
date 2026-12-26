/**
 * Press each page command and walk on a set of pages, and write a table of what Leaf's
 * panel says in passing and what a listener hears after each press.
 *
 * Writes `.tmp/words/run-*\/readings.jsonl`, screenshots under `shots/`, and a Leaf
 * comparison page at `index.html`.
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Console, Effect, FileSystem, Option } from "effect";
import { Command, Flag } from "effect/cli";
import type * as Playwright from "playwright-core";
import { tryPlaywright } from "../../../server/render/probes.ts";
import {
  type Arm,
  armCommit,
  chooseArms,
  namedSource,
  optionalBaseFlag,
  PagePrepLayer,
  runDirectory,
} from "../lib/arms.ts";
import { userError } from "../lib/cli.ts";
import {
  callInPage,
  engineFlag,
  formatTraceback,
  scopedBrowser,
  settle,
  visitArms,
} from "../lib/browser.ts";
import { REPO_ROOT } from "../lib/repo.ts";

const OUT = path.join(REPO_ROOT, ".tmp", "words");
const WORDS_MOD = "dev/leaf_dev/in_page/words_survey.js";
const ROUTES_MOD = "dev/leaf_dev/in_page/key_routes.js";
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

interface NowReading {
  readonly seat: string;
  readonly says: string | null;
  readonly press: string | null;
  readonly walk: string | null;
  readonly typed: string;
  readonly heard: ReadonlyArray<string>;
  readonly focus: string;
  readonly view: string | null;
  readonly scroll: number;
}

export interface WordRow extends NowReading {
  readonly step: string;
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

const signature = (r: NowReading): string =>
  JSON.stringify([r.seat, r.says, r.walk, r.focus, r.view, r.scroll, r.press]);

const runSurvey = (page: Playwright.Page, shotsDir: string, outDir: string) =>
  Effect.gen(function* () {
    const rows: Array<WordRow> = [];
    let restSig = "";
    const press = (key: string) =>
      tryPlaywright(() =>
        key.startsWith("type:")
          ? page.keyboard.type(key.slice(5))
          : page.keyboard.press(key.replace("Mod+", "ControlOrMeta+")),
      );
    const readNow = () => callInPage<NowReading>(page, WORDS_MOD, "read");
    const observe = (step: string) =>
      Effect.gen(function* () {
        yield* tryPlaywright(() => page.waitForTimeout(SETTLE_MS));
        const now = yield* readNow();
        const shotFile = path.join(
          shotsDir,
          `${String(rows.length).padStart(3, "0")}.jpg`,
        );
        writeFileSync(
          shotFile,
          yield* tryPlaywright(() => page.screenshot({ type: "jpeg", quality: 60 })),
        );
        yield* tryPlaywright(async () => {
          await page.clock.runFor(LATER_MS);
          await page.waitForTimeout(50);
        });
        const later = yield* readNow();
        const row: WordRow = {
          step,
          ...now,
          later: later.seat,
          later_says: later.says,
          heard_later: later.heard,
          shot: path.relative(outDir, shotFile),
        };
        rows.push(row);
        return row;
      });
    const settleRest = () =>
      Effect.gen(function* () {
        yield* tryPlaywright(async () => {
          await page.keyboard.press("Escape");
          await page.keyboard.press("Escape");
          await page.waitForTimeout(150);
          await page.clock.runFor(LATER_MS);
        });
        if (signature(yield* readNow()) === restSig) return;
        yield* tryPlaywright(() => page.reload());
        yield* settle(page);
        yield* callInPage(page, WORDS_MOD, "listen");
        yield* readNow();
      });
    const sequence = (route: string, keys: ReadonlyArray<string>, first = 0) =>
      Effect.gen(function* () {
        for (let at = 0; at < keys.length; at++) {
          yield* press(keys[at]!);
          yield* observe(at === first ? `${keys[at]!} (${route})` : keys[at]!);
        }
        yield* settleRest();
      });

    yield* callInPage(page, WORDS_MOD, "listen");
    restSig = signature(yield* observe("at rest"));
    const routes = yield* callInPage<Array<[string, string]>>(
      page,
      ROUTES_MOD,
      "routesAtRest",
    );
    const available = new Set(routes.map(([r]) => r));

    for (const [route, key] of routes) {
      if (!OPENERS.has(route) && !SCROLLS.has(route) && !LAST.has(route))
        yield* sequence(route, [key, key]);
    }
    for (const [route, keys] of JOURNEYS)
      if (available.has(route)) yield* sequence(route, keys);
    if (available.has("navigation.go-to.open")) {
      yield* press("g");
      const seconds = (yield* callInPage<Array<[string, string]>>(
        page,
        ROUTES_MOD,
        "routesAtRest",
      )).filter(
        ([route, key]) =>
          route !== "navigation.go-to.back" &&
          route !== "command.reference.open" &&
          !SCROLLS.has(route) &&
          !key.startsWith("Tab") &&
          !key.startsWith("Shift+Tab"),
      );
      yield* settleRest();
      for (const [route, key] of seconds) yield* sequence(route, ["g", key], 1);
      if (seconds.some(([route]) => route === "navigation.target"))
        yield* sequence("navigation.target", ["g", "a", "Tab", "Tab"], 1);
    }

    const seen = new Set<string>();
    const sortedRoutes = [...available].sort();
    for (let i = 0; i < TAB_STOPS; i++) {
      yield* tryPlaywright(async () => {
        await page.keyboard.press("Tab");
        await page.waitForTimeout(60);
      });
      const focus = yield* callInPage<{ kind: string; name: string; panel: boolean }>(
        page,
        WORDS_MOD,
        "focus",
      );
      if (focus.panel || seen.has(focus.kind)) continue;
      seen.add(focus.kind);
      const declared = yield* callInPage<Array<[string, string]>>(
        page,
        ROUTES_MOD,
        "walksHere",
        sortedRoutes,
      );
      const walks: ReadonlyArray<readonly [string | null, string]> =
        declared.length > 0 ? declared : WALK_KEYS.map((k) => [null, k] as const);
      for (const [route, key] of walks) {
        yield* tryPlaywright(() => page.keyboard.press(key));
        yield* observe(`Tab to ${focus.name}, ${key}${route ? ` (${route})` : ""}`);
        yield* tryPlaywright(async () => {
          await page.keyboard.press("Shift+Tab");
          await page.keyboard.press("Tab");
        });
      }
    }
    for (const [route, key] of routes)
      if (LAST.has(route)) yield* sequence(route, [key, key]);
    return rows;
  });

const surveyPage = (
  browser: Playwright.Browser,
  arms: Readonly<Record<string, Arm>>,
  name: string,
  outDir: string,
  scratch: string,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const source = yield* namedSource(name);
      const visited = yield* visitArms({
        browser,
        arms,
        source,
        scratch: path.join(scratch, name),
        run: (page, arm) =>
          Effect.gen(function* () {
            const shotsDir = path.join(outDir, "shots", name, arm);
            mkdirSync(shotsDir, { recursive: true });
            yield* tryPlaywright(() => page.clock.install());
            return yield* runSurvey(page, shotsDir, outDir);
          }),
      });
      return Object.fromEntries(
        visited.map(([arm, visit]) => {
          if (visit.failed !== undefined)
            writeFileSync(
              path.join(outDir, `${name}-${arm}-error.txt`),
              formatTraceback(visit.error),
              "utf8",
            );
          return [
            arm,
            {
              page: name,
              arm,
              commit: visit.commit,
              ...(visit.failed !== undefined ? { failed: visit.failed } : {}),
              rows: visit.result ?? [],
            } satisfies PageArmLine,
          ];
        }),
      );
    }),
  );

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
    const out = yield* runDirectory(OUT);
    const scratch = path.join(out, "scratch");
    mkdirSync(scratch, { recursive: true });
    const pages: Record<string, Record<string, PageArmLine>> = {};
    const readingsPath = path.join(out, "readings.jsonl");
    writeFileSync(readingsPath, "", "utf8");

    yield* Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const built = yield* fs.makeTempDirectoryScoped({ directory: scratch });
        const browser = yield* scopedBrowser(engine);
        const arms = yield* chooseArms(baseOpt, built);
        for (const name of names.length > 0 ? names : PAGES) {
          const lines = yield* surveyPage(browser, arms, name, out, scratch);
          pages[name] = lines;
          for (const [arm, line] of Object.entries(lines)) {
            appendFileSync(readingsPath, `${JSON.stringify(line)}\n`, "utf8");
            yield* Console.log(
              `${name} ${arm}: ${line.failed ?? `${line.rows.length} rows`}`,
            );
          }
        }
      }),
    ).pipe(Effect.provide(PagePrepLayer));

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
