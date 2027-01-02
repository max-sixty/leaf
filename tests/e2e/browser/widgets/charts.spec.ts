/** Charts and drawn figures: axis labels, theme colors, drawing for the room a
 *  chart has, failed redraws, pointer/keyboard/touch values, point comments, and
 *  color scale defaults. */
import type { Browser, Locator, Page } from "playwright/test";
import type * as WalkWords from "../../../in_page/walk_words.ts";
import type * as WidgetsCharts from "../../../in_page/widgets_charts.ts";
import {
  boxOf,
  center,
  dispatchTouch,
  openDevtools,
  openPanelThread,
  selectionText,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { escapeHtml } from "../../harness/pages.ts";
import { leafPage, type ServedPage, type ServeFixture } from "../../harness/serve.ts";
import {
  dwelt,
  evaluateProbe,
  expectNear,
  holdRoutes,
  oneFrame,
  openPage,
  openTouchPage,
  panelControl,
  PREVIEW,
  rendered,
  resized,
  scrollSettled,
  sending,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { panelSays } from "../drafts/helpers.ts";

test.use({ watchShifts: false });

const walkWords = inPage<typeof WalkWords>("tests/in_page/walk_words.js");
const widgetsCharts = inPage<typeof WidgetsCharts>("tests/in_page/widgets_charts.js");

interface ChartsWindow extends Window {
  chartResizeReadings?: { room: number; width: number }[];
  chartResizeWatch?: ResizeObserver;
  shownAt?: number[];
  recording?: number;
  firstInspection?: { readonly hidden: boolean; readonly title: string | null };
}

const CELLS = `<style>
.cells { display: grid; gap: var(--lf-sp-4);
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr)); }
.cells > * { margin: 0; }
</style>`;

const chartMarkup = (id: string, body: string, attrs = "") =>
  `<lf-chart id="${id}"${attrs ? ` ${attrs}` : ""}><pre>\n${escapeHtml(body)}\n</pre></lf-chart>`;

const teamBars = (extra = "", fill = ', fill: "team"') => `{
  ariaLabel: "Merged by team: backend 12, frontend 19",${extra}
  marks: [Plot.barY([{team: "backend", n: 12}, {team: "frontend", n: 19}], {x: "team", y: "n"${fill}})],
}`;

const CHART_PAGE = leafPage(
  "charts",
  [
    '<h1 id="t">Charts</h1>',
    chartMarkup(
      "c-bars",
      `{ariaLabel: "Merged by quarter: apps 12, 19, 14; infra 7, 11, 17", fx: {label: null}, y: {grid: true, label: "merged"},
  color: {legend: true, range: ["var(--lf-series-1)", "var(--lf-series-2)"]},
  marks: [Plot.barY([["apps", [12, 19, 14]], ["infra", [7, 11, 17]]].flatMap(([team, row]) =>
    row.map((merged, i) => ({quarter: \`Q\${i + 1}\`, team, merged}))), {fx: "quarter", x: "team", y: "merged", fill: "team"}), Plot.ruleY([0])]}`,
    ),
    chartMarkup(
      "c-rows",
      `{ariaLabel: "Open by area: platform infrastructure 42, billing 19", marginLeft: 150, marginBottom: 40,
  x: {label: width > 500 ? "open issues" : "open"},
  marks: [Plot.barX([{area: "platform infrastructure", open: 42}, {area: "billing", open: 19}], {x: "open", y: "area", fill: "var(--lf-series-1)"})]}`,
    ),
    chartMarkup(
      "c-stack",
      `{ariaLabel: "Hours by week: features 21 and 18, fixes 9 and 14", color: {range: ["var(--lf-series-1)", "var(--lf-series-2)"]},
  y: {tickFormat: (hours) => \`\${hours}h\`},
  marks: [Plot.barY([{week: "w1", kind: "features", hours: 21}, {week: "w2", kind: "features", hours: 18},
    {week: "w1", kind: "fixes", hours: 9}, {week: "w2", kind: "fixes", hours: 14}], {x: "week", y: "hours", fill: "kind"})]}`,
    ),
    chartMarkup(
      "c-line",
      `{ariaLabel: "Hours to review by week: 31, 26, 19", x: {type: "utc"},
  marks: [Plot.lineY([{week: "2026-06-01", hours: 31}, {week: "2026-06-08", hours: 26}, {week: "2026-06-15", hours: 19}],
    {x: "week", y: "hours", stroke: "var(--lf-series-1)"})]}`,
    ),
    chartMarkup(
      "c-dots",
      `{ariaLabel: "Review minutes against lines changed: 12 and 4, 90 and 26, 310 and 71", marginBottom: 40,
  color: {legend: true, scheme: "blues"},
  marks: [Plot.dot([{lines: 12, minutes: 4}, {lines: 90, minutes: 26}, {lines: 310, minutes: 71}], {x: "lines", y: "minutes", fill: "minutes"})]}`,
    ),
  ].join("\n"),
);

const MESSAGE_CHART = `{ariaLabel: "Merged by quarter: Q1 12, Q2 19",
  marks: [Plot.barY([{quarter: "Q1", merged: 12}, {quarter: "Q2", merged: 19}], {x: "quarter", y: "merged", fill: "var(--lf-series-1)"})]}`;

const CHART_IN_A_MESSAGE_PAGE = leafPage(
  "chart in a message",
  '<h1 id="t">Sent</h1><p id="p">The reply carries the drawing.</p>',
);

const DREW: Readonly<Record<string, readonly [string, number, string]>> = {
  "c-bars": ["bar", 6, "rect"],
  "c-rows": ["bar", 2, "rect"],
  "c-stack": ["bar", 4, "rect"],
  "c-line": ["line", 1, "path"],
  "c-dots": ["dot", 3, "circle"],
};

interface ChartMarksReading {
  readonly marks: Readonly<Record<string, readonly [string, string, string][]>>;
  readonly tokens: readonly [string, string];
  readonly painted: readonly string[];
  readonly tick: readonly [number, number];
  readonly width: number;
  readonly room: number;
}

const readChartMarks = (page: Page, id: string): Promise<ChartMarksReading | null> =>
  page.evaluate((chartId: string): ChartMarksReading | null => {
    const host = document.getElementById(chartId);
    const root = host?.querySelector(".lf-chart-drawing");
    const svg = root?.querySelector<SVGSVGElement>('svg[role="img"]');
    if (!host || !root || !svg) return null;
    const probe = document.createElement("span");
    document.body.append(probe);
    const tokens = [1, 2].map((n) => {
      probe.style.color = `var(--lf-series-${n})`;
      return getComputedStyle(probe).color;
    }) as [string, string];
    probe.remove();
    const marks: Record<string, [string, string, string][]> = {};
    for (const g of svg.querySelectorAll<SVGGElement>("g[data-lf-plot]")) {
      const shapes = [...g.querySelectorAll("rect, path, circle")];
      if (!shapes.length) continue;
      (marks[g.dataset["lfPlot"]!] ??= []).push(
        ...shapes.map((s): [string, string, string] => {
          const paint = getComputedStyle(s);
          return [s.tagName.toLowerCase(), paint.fill, paint.stroke];
        }),
      );
    }
    const tickBox = svg.querySelector("text")!.getBoundingClientRect();
    return {
      marks,
      tokens,
      painted: root.innerHTML.match(/(?:fill|stroke)="#[0-9a-fA-F]{3,8}"/g) ?? [],
      tick: [Math.round(tickBox.width), Math.round(tickBox.height)],
      width: Number(svg.getAttribute("width")),
      room: Math.round(host.clientWidth),
    };
  }, id);

const findingNames = (finding: Readonly<Record<string, unknown>>, word: string) =>
  Object.values(finding).some((v) => typeof v === "string" && v.includes(word));

const WORDY: Readonly<Record<string, string>> = {
  long: `{ariaLabel: "Watts lost", x: {label: "watts"}, y: {label: null}, marks: [Plot.barX([{e: "single-glazed bay window", w: 410}, {e: "chimney", w: 120}], {x: "w", y: "e"})]}`,
  tight: `{ariaLabel: "Watts lost", marginLeft: 60, y: {label: null}, marks: [Plot.barX([{e: "single-glazed bay window", w: 410}, {e: "chimney", w: 120}], {x: "w", y: "e"})]}`,
  titled: `{ariaLabel: "Watts lost", marks: [Plot.barX([{element: "single-glazed bay window", w: 410}, {element: "chimney", w: 120}], {x: "w", y: "element"})]}`,
  big: `{ariaLabel: "Requests", y: {label: "requests"}, marks: [Plot.barY([{r: "us", n: 41234567890}, {r: "eu", n: 9876543210}], {x: "r", y: "n"})]}`,
  ends: `{ariaLabel: "Hours", x: {label: "week"}, marks: [Plot.lineY([{w: 1, h: 31}, {w: 2, h: 26}, {w: 3, h: 12}], {x: "w", y: "h"}), Plot.text([{w: 3, h: 12}], {x: "w", y: "h", text: () => "backend, on call", textAnchor: "start", dx: 6})]}`,
  values: `{ariaLabel: "Watts lost", x: {axis: null}, y: {label: null}, marks: [Plot.barX([{e: "bay window", w: 410}], {x: "w", y: "e"}), Plot.text([{e: "bay window", w: 410}], {x: "w", y: "e", text: () => "410 watts", textAnchor: "start", dx: 4})]}`,
  pushed: `{ariaLabel: "Watts lost", x: {domain: [0, 500]}, y: {label: null}, marks: [Plot.barX([{e: "single-glazed bay window", w: 410}, {e: "chimney", w: 120}], {x: "w", y: "e"}), Plot.text([{e: "single-glazed bay window", w: 410}, {e: "chimney", w: 120}], {x: "w", y: "e", text: (d) => \`\${d.w} watts lost\`, textAnchor: "start", dx: 5})]}`,
  centered: `{ariaLabel: "Requests", x: {label: "Monthly total of completed customer requests"}, marks: [Plot.barY([{r: "us", n: 111111111111}, {r: "eu", n: 211111111111}], {x: "r", y: "n"})]}`,
};

const HOURS = chartMarkup(
  "hours",
  `{ariaLabel: "Hours by week: features 21 and 18, fixes 9 and 14", y: {label: "hours"},
  color: {range: ["var(--lf-series-1)", "var(--lf-series-2)"]},
  marks: [Plot.barY([{week: "w1", kind: "features", hours: 21}, {week: "w2", kind: "features", hours: 18},
    {week: "w1", kind: "fixes", hours: 9}, {week: "w2", kind: "fixes", hours: 14}], {x: "week", y: "hours", fill: "kind"})]}`,
);

const VALUES_PAGE = leafPage(
  "chart values",
  `<h1 id="t">Hours</h1><button id="before">Before</button>${HOURS}`,
);

const CLIMBS_PAGE = leafPage(
  "climbs",
  '<h1 id="t">Climbs</h1>' +
    chartMarkup(
      "climbs",
      `{ariaLabel: "Metres climbed each day", marks: [
  Plot.barY([120, 780], {x: ["Sat", "Sun"], y: [120, 780]}),
  Plot.text(["fourteen", "nineteen"], {x: ["Sat", "Sun"], y: [120, 780], dy: -8})]}`,
    ),
);

const POINT_CHARTS: Readonly<Record<string, string>> = {
  "p-line": `{ariaLabel: "Hours to first review by week: backend fell from 31 to 12, frontend rose to 21 then fell",
  x: {type: "utc", label: null}, y: {label: "hours"},
  marks: [Plot.lineY([{week: "2026-05-04", team: "backend", hours: 31}, {week: "2026-05-11", team: "backend", hours: 26},
    {week: "2026-05-18", team: "backend", hours: 12}, {week: "2026-05-04", team: "frontend", hours: 18},
    {week: "2026-05-11", team: "frontend", hours: 21}, {week: "2026-05-18", team: "frontend", hours: 11}],
    {x: "week", y: "hours", stroke: "team"})]}`,
  "p-dots": `{ariaLabel: "Sessions by week, rising from 4,100 to 9,300", x: {label: "week"}, y: {label: "sessions"},
  marks: [Plot.dot([4100, 5200, 8412, 9300].map((sessions, i) => ({week: i + 1, sessions})), {x: "week", y: "sessions"})]}`,
  "p-bins": `{ariaLabel: "Requests by response time, most between 10 and 20 ms", x: {label: "ms"}, y: {label: "requests"},
  marks: [Plot.rectY([1, 2, 12, 13, 14, 25].map((ms) => ({ms})), Plot.binX({y: "count"}, {x: "ms", thresholds: [0, 10, 20, 30]}))]}`,
};

const POINTS_PAGE = leafPage(
  "chart points",
  '<h1 id="t">Points</h1><button id="before">Before</button>' +
    Object.entries(POINT_CHARTS)
      .map(([chart, body]) => chartMarkup(chart, body, 'data-height="200"'))
      .join(""),
);

const POINT_IDS = {
  "p-line": "point:line;stroke=frontend;x=2026-05-11;z=frontend;y=hours",
  "p-dots": "point:0;x=3;y=8412",
  "p-bins": "point:0;x1=10;y1=0;x2=20;y2=3",
} as const;

const POINT_SHAPES: Readonly<Record<string, string>> = {
  "p-dots": "[data-lf-plot=dot] circle",
  "p-bins": "[data-lf-plot=rect] rect",
};

interface DatumReading {
  readonly at: readonly [number, number];
  readonly marks: readonly {
    readonly at: readonly [number, number];
    readonly size: readonly [number, number];
  }[];
}

const datumAt = (
  page: Page,
  chart: string,
  index: number | null = null,
): Promise<DatumReading> =>
  page.evaluate(
    ([id, sel, idx]): DatumReading => {
      const el = document.getElementById(id)!;
      const svg = el.querySelector<SVGSVGElement>("svg[role=img]")!;
      const mid = (b: DOMRect): [number, number] => [
        b.x + b.width / 2,
        b.y + b.height / 2,
      ];
      let at: [number, number];
      if (sel && idx !== null) {
        at = mid([...svg.querySelectorAll<SVGGraphicsElement>(sel)][idx]!.getBBox());
      } else {
        const [, frontend] = svg.querySelectorAll("[data-lf-plot=line] path");
        const coords = frontend!
          .getAttribute("d")!
          .match(/-?[\d.]+,-?[\d.]+/g)![1]!
          .split(",")
          .map(Number);
        at = [coords[0]!, coords[1]!];
      }
      const marks = [
        ...el.querySelectorAll<SVGGraphicsElement>(".lf-chart-marks > circle"),
      ].map((m) => {
        const b = m.getBBox();
        return { at: mid(b), size: [b.width, b.height] as const };
      });
      return { at, marks };
    },
    [chart, POINT_SHAPES[chart] ?? null, index] as const,
  );

async function said(page: Page): Promise<string[] | null> {
  const preview = page.locator(PREVIEW);
  if ((await preview.count()) === 0) return null;
  return [
    await preview.locator(".lf-preview-word").innerText(),
    ...(await preview.locator(".lf-preview-detail").allInnerTexts()),
  ];
}

async function column(
  page: Page,
  chart: string,
  week: string,
  height = 0.15,
): Promise<readonly [number, number]> {
  const box = await boxOf(
    page
      .locator(`#${chart} [data-lf-plot='x-axis tick label'] text`)
      .getByText(week, { exact: true }),
  );
  const drawing = await boxOf(page.locator(`#${chart} svg[role=img]`));
  return [box.x + box.width / 2, drawing.y + drawing.height * height];
}

async function shapeMiddle(
  page: Page,
  chart: keyof typeof POINT_SHAPES,
  index: number,
): Promise<readonly [number, number]> {
  const box = await boxOf(
    page.locator(`#${chart} svg[role=img] ${POINT_SHAPES[chart]}`).nth(index),
  );
  return [box.x + box.width / 2, box.y + box.height / 2];
}

const selectedText = async (page: Page) => (await selectionText(page)).trim();

const queueLine = (id: string, depths: readonly number[], attrs = "") =>
  chartMarkup(
    id,
    `{ariaLabel: "Queue depth by hour", marks: [Plot.line(${JSON.stringify(depths)}.map((depth, hour) => ({hour, depth})), {x: "hour", y: "depth"})]}`,
    attrs,
  );

const mobilePage = (browser: Browser, url: string) =>
  openTouchPage(browser, url, { isMobile: true });

async function focusDots(page: Page): Promise<Locator> {
  await page.locator("#before").focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  const chart = page.locator("#p-dots");
  await expect(chart).toBeFocused();
  return chart;
}

async function aimAt(page: Page, x: number, y: number): Promise<void> {
  await page.mouse.move(x - 2, y - 2);
  await page.mouse.move(x, y);
}

const commentAnchors = async (served: ServedPage) =>
  (await served.readEvents())
    .filter((e) => e.kind === "comment")
    .map((e) => e["anchor"] as { element: string; part?: string })
    .map(({ element, part }) => ({ element, ...(part && { part }) }));

const scrollChartCenter = (chart: Locator) =>
  chart.evaluate((el) => {
    const r = el.querySelector("svg[role=img]")!.getBoundingClientRect();
    scrollBy(0, r.top + r.height / 2 - innerHeight / 2);
    (el as HTMLElement).focus({ preventScroll: true });
  });

const serveSeededPoints = (
  serve: ServeFixture,
  ...anchors: readonly Readonly<Record<string, unknown>>[]
) =>
  serve(POINTS_PAGE, {
    events: anchors.map((anchor, n) => ({
      kind: "comment",
      id: `seeded-${n}`,
      author: "user" as const,
      revision: 1,
      text: `Seeded ${n}`,
      anchor,
    })),
  });

async function expectStandsOnWeekThree(page: Page): Promise<void> {
  const ring = page.locator("#p-dots .lf-chart-at circle");
  await expect(ring).toBeVisible();
  await expect(page.locator(PREVIEW)).toHaveCount(0);
  const [x] = await shapeMiddle(page, "p-dots", 2);
  const at = await boxOf(ring);
  expectNear(at.x + at.width / 2, x, 1.5, "week 3");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  expect((await said(page))?.[0]).toBe("week 3");
}

// A widget draws many alike from its data, so words over words in one of them are named
// with the item's key, by which the author finds it, and once for each item.
test("a covered words finding names the item a widget drew", async ({
  page,
  serve,
}) => {
  const note = (key: string, x: number) =>
    `<g class="note" data-key="${key}"><text x="${x}" y="20">5</text>` +
    `<text x="${x}" y="26">1</text></g>`;
  const served = await serve(
    leafPage(
      "Score",
      '<h1 id="t">Score</h1><figure id="score">' +
        '<svg width="200" height="60" role="img" aria-label="Notes">' +
        `${note("note:12.r3", 10)}${note("note:30.r2", 90)}${note("", 150)}</svg></figure>`,
    ),
  );
  await openPage(page, served.url);
  // The mark a widget's `itemMarks` draws on each item.
  await page.locator(".note").evaluateAll((notes) => {
    for (const each of notes)
      each.setAttribute("data-lf-item", each.getAttribute("data-key")!);
  });
  const covered = await evaluateProbe<{ at: string; under: string }[]>(
    page,
    "coveredWords",
  );
  expect(covered.map(({ at, under }) => [at, under])).toEqual(
    [' in "note:12.r3"', ' in "note:30.r2"', ""].map((item) =>
      Array(2).fill(`<text>${item} in <figure id=score>`),
    ),
  );
});

test("the covered words gate reads a chart's labels and what is shown", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(CHART_PAGE)).url);

  await test.step("only the visible SVG state", async () => {
    await page.evaluate(() => {
      const box = document.createElement("div");
      box.id = "states";
      box.innerHTML = `<svg viewBox="0 0 500 80">
        <text x="10" y="30">Editing the proposal</text>
        <g id="saved-state" style="display:none"><text x="10" y="30">Original words restored</text></g></svg>`;
      document.querySelector("main")!.append(box);
    });
    expect(
      await evaluateProbe<Record<string, unknown>[]>(page, "coveredWords"),
    ).toEqual([]);
    await page
      .locator("#saved-state")
      .evaluate((n) => ((n as SVGElement).style.display = "inline"));
    expect(
      (await evaluateProbe<Record<string, unknown>[]>(page, "coveredWords")).length,
    ).toBeGreaterThan(0);
    await page
      .locator("#saved-state")
      .evaluate((n) => ((n as SVGElement).style.display = "none"));
    expect(
      await evaluateProbe<Record<string, unknown>[]>(page, "coveredWords"),
    ).toEqual([]);
    await page.locator("#states").evaluate((box) => box.remove());
  });

  await test.step("a tick naming its month on a second line", async () => {
    const stacked = await page.evaluate(() =>
      [...document.querySelectorAll("#c-line text")]
        .filter((t) => t.querySelectorAll("tspan").length > 1)
        .map((t) => t.textContent),
    );
    expect(stacked.length).toBeGreaterThan(0);
    await page.evaluate(() => {
      for (const line of [...document.querySelectorAll("#c-line text")].flatMap((t) =>
        [...t.querySelectorAll("tspan")].slice(1),
      )) {
        line.setAttribute("dy", "0");
      }
    });
    expect(
      await evaluateProbe<Record<string, unknown>[]>(page, "coveredWords"),
    ).toEqual([]);
    const reported = await evaluateProbe<Record<string, unknown>[]>(
      page,
      "coveredWords",
      {
        holdLabelLines: false,
      },
    );
    expect(reported.some((found) => findingNames(found, "c-line"))).toBe(true);
  });

  await test.step("two of a chart's labels on each other", async () => {
    const moved = await page.evaluate((): [string, string] | null => {
      const ticks = [...document.querySelectorAll("#c-line text")].filter(
        (t) => t.hasAttribute("transform") && !t.querySelector("tspan"),
      );
      if (ticks.length < 2) return null;
      ticks[1]!.setAttribute("transform", ticks[0]!.getAttribute("transform")!);
      return [ticks[0]!.textContent ?? "", ticks[1]!.textContent ?? ""];
    });
    expect(moved).not.toBeNull();
    const expectedPair = new Set(moved!);
    // Last, with the id on the chart's parent rather than on the chart.
    for (const how of ["still", "scrolled", "wrapped"]) {
      if (how === "scrolled") await page.locator("#c-line").scrollIntoViewIfNeeded();
      if (how === "wrapped")
        await page.locator("#c-line").evaluate((chart) => {
          chart.removeAttribute("id");
          chart.parentElement!.id = "wrap";
        });
      const covered = await evaluateProbe<Record<string, unknown>[]>(
        page,
        "coveredWords",
      );
      const matched = covered.filter((f) => {
        const pair = new Set([f["words"], f["covered"]]);
        return (
          pair.size === expectedPair.size && [...expectedPair].every((w) => pair.has(w))
        );
      });
      expect(matched.length, how).toBeGreaterThan(0);
      // By the part a comment on the label would name.
      for (const { at, under } of matched)
        expect([at, under]).toEqual(
          Array(2).fill(
            `<text> in "axis:y" in ${how === "wrapped" ? "<main id=wrap>" : "<lf-chart id=c-line>"}`,
          ),
        );
    }
  });
});

test("a chart wears the page's colors and turns over with the scheme", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(CHART_PAGE)).url);

  for (const [widget, [part, count, tag]] of Object.entries(DREW)) {
    const drew = await readChartMarks(page, widget);
    expect(drew, widget).not.toBeNull();
    expect(
      (drew!.marks[part] ?? []).map((s) => s[0]),
      widget,
    ).toEqual(Array.from({ length: count }, () => tag));
  }

  await expect(page.locator("#c-bars svg[role=img]")).toHaveAttribute(
    "aria-label",
    "Merged by quarter: apps 12, 19, 14; infra 7, 11, 17",
  );
  await expect(page.locator("#c-bars g[aria-label]")).toHaveCount(0);
  expect(await page.locator("#c-bars g[data-lf-plot=bar]").count()).toBeGreaterThan(0);

  const ramp = await page
    .locator("#c-dots .lf-chart-drawing svg")
    .evaluateAll((svgs) => svgs.map((svg) => svg.getAttribute("role")));
  expect(ramp.filter((r) => r === "img")).toHaveLength(1);
  expect(ramp.length).toBeGreaterThan(1);
  await expect(page.locator("#c-dots svg[role=img]")).toHaveAttribute(
    "aria-label",
    "Review minutes against lines changed: 12 and 4, 90 and 26, 310 and 71",
  );

  const worn = async () => {
    const drew = (await readChartMarks(page, "c-bars"))!;
    expect(drew.painted).toEqual([]);
    return {
      tokens: drew.tokens,
      fills: (drew.marks["bar"] ?? []).map(([, fill]) => fill),
    };
  };

  await page.addStyleTag({ content: ":root { --lf-sans: Georgia; }" });
  const legend = page.locator('#c-bars [class*="-swatches"]').first();
  await expect(legend).toHaveCount(1);
  await expect(legend).toHaveCSS("font-family", "Georgia");
  expect(await legend.evaluate((n) => (n as HTMLElement).style.fontFamily)).toBe("");

  const light = await worn();
  expect(light.tokens[0]).not.toBe(light.tokens[1]);
  expect([...new Set(light.fills)].sort()).toEqual([...light.tokens].sort());

  await page.emulateMedia({ colorScheme: "dark" });
  const dark = await worn();
  expect(dark.tokens).not.toEqual(light.tokens);
  expect([...new Set(dark.fills)].sort()).toEqual([...dark.tokens].sort());
  expect(
    await page
      .locator("#c-bars svg[role=img]")
      .evaluate((svg) =>
        getComputedStyle(svg).getPropertyValue("--plot-background").trim(),
      ),
  ).not.toBe("white");
});

test("a chart preserves authored inline presentation over provider defaults", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Authored chart",
      "<h1>Authored chart</h1>" +
        chartMarkup(
          "authored-chart",
          `{ariaLabel: "One value", style: {fontSize: "23px", background: "papayawhip"}, marks: [Plot.dot([{x:1,y:2}], {x:"x",y:"y"})]}`,
        ),
    ),
  );
  await openPage(page, served.url);
  const svg = page.locator('#authored-chart svg[role="img"]');
  await expect(svg).toBeVisible();
  await expect(svg).toHaveCSS("font-size", "23px");
  await expect(svg).toHaveCSS("background-color", "rgb(255, 239, 213)");
});

test("a chart is drawn for the room it has rather than scaled into it", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(CHART_PAGE)).url);

  const ticks = await page
    .locator('#c-stack [data-lf-plot="y-axis tick label"] text')
    .allTextContents();
  expect(ticks.length).toBeGreaterThan(0);
  expect(ticks.every((t) => t.endsWith("h"))).toBe(true);
  expect((await readChartMarks(page, "c-rows"))!.room).toBeGreaterThan(500);
  await expect(page.locator('#c-rows [data-lf-plot="x-axis label"]')).toContainText(
    "open issues",
  );
  const before = (await readChartMarks(page, "c-bars"))!;
  expect(before.width).toBe(before.room);

  await page.evaluate(() => {
    window.lfUnwatched!(() => {
      const chart = document.getElementById("c-bars")!;
      const parent = chart.parentNode!;
      const next = chart.nextSibling;
      chart.remove();
      parent.insertBefore(chart, next);
    });
    const word = Object.assign(document.createElement("span"), {
      id: "planted-quiet",
      className: "lf-ui lf-quiet",
      textContent: "quiet word",
    });
    word.dataset["lfGen"] = "1";
    document.getElementById("c-bars")!.append(word);
  });
  const countUi = () => page.locator("#c-bars .lf-ui").count();
  const held = await countUi();
  expect(held).toBeGreaterThan(0);

  await page.evaluate(() => {
    const win = window as ChartsWindow;
    win.chartResizeReadings = [];
    win.chartResizeWatch = new ResizeObserver((entries) => {
      for (const { target } of entries) {
        const svg = target.querySelector("svg[role=img]")!;
        win.chartResizeReadings!.push({
          room: Math.round(target.clientWidth),
          width: Number(svg.getAttribute("width")),
        });
      }
    });
    win.chartResizeWatch.observe(document.getElementById("c-bars")!);
  });
  await resized(page, 620, 900);
  await page.waitForFunction(() => {
    const el = document.getElementById("c-bars")!;
    const svg = el.querySelector("svg[role=img]");
    return Boolean(
      svg && Number(svg.getAttribute("width")) === Math.round(el.clientWidth),
    );
  });
  const after = (await readChartMarks(page, "c-bars"))!;
  expect(after.room).toBeLessThan(before.room);
  const readings = await page.evaluate(() => {
    const win = window as ChartsWindow;
    win.chartResizeWatch!.disconnect();
    return win.chartResizeReadings!;
  });
  expect(readings.some((r) => r.room === after.room)).toBe(true);
  expect(readings.every((r) => r.width === r.room)).toBe(true);
  expect(after.tick).toEqual(before.tick);
  expect(await countUi()).toBe(held);
});

test("side axis title clears top tick, respects forced colors, and leaves untitled room intact", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "side axis titles",
      '<h1 id="t">p99</h1>' +
        chartMarkup(
          "c-titled",
          `{ariaLabel: "Checkout p99 by hour", y: {label: "checkout p99 (ms)", domain: [0, 600]}, marks: [Plot.lineY([[13, 181], [14, 268], [15, 404]])]}`,
        ) +
        chartMarkup(
          "c-untitled",
          '{ariaLabel: "Checkout p99", marks: [Plot.lineY([181, 268, 404])]}',
        ),
      { head: "<style>:root { color-scheme: only light }</style>" },
    ),
  );
  await openPage(page, served.url);

  await test.step("titled axis stands clear of its top number", async () => {
    const title = await boxOf(
      page.locator('#c-titled [data-lf-plot="y-axis label"] text'),
    );
    const top = await boxOf(
      page.locator('#c-titled [data-lf-plot="y-axis tick label"] text', {
        hasText: "600",
      }),
    );
    expect(top.y - (title.y + title.height)).toBeGreaterThan(0);
  });

  await test.step("untitled axis keeps Plot's room", async () => {
    await expect(page.locator('#c-untitled [data-lf-plot="y-axis label"]')).toHaveCount(
      0,
    );
    const line = await boxOf(page.locator('#c-untitled [data-lf-plot="line"] path'));
    expectNear(line.y - (await boxOf(page.locator("#c-untitled svg"))).y, 20, 2);
  });

  await test.step("axis title takes a forced palette's text", async () => {
    await page.emulateMedia({ forcedColors: "active", colorScheme: "dark" });
    const numberFill = await page
      .locator('#c-titled [data-lf-plot="y-axis tick label"] text')
      .first()
      .evaluate((text) => getComputedStyle(text).fill);
    await expect(
      page.locator('#c-titled [data-lf-plot="y-axis label"] text'),
    ).toHaveCSS("fill", numberFill);
  });
});

test("a chart makes room for its own words", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "wordy charts",
      '<h1 id="t">Wordy</h1>\n' +
        Object.entries(WORDY)
          .map(([name, spec]) => chartMarkup(name, spec))
          .join("\n") +
        chartMarkup(
          "short",
          '{ariaLabel: "Counts", marks: [Plot.barX([{e: "a", w: 4}], {x: "w", y: "e"})]}',
        ) +
        chartMarkup(
          "faceted",
          '{ariaLabel: "Two facets", marks: [Plot.dot([{x: 1, y: 2, k: "a"}, {x: 9, y: 8, k: "b"}], {x: "x", y: "y", fy: "k"})]}',
        ) +
        chartMarkup(
          "huge",
          '{ariaLabel: "Counts", y: {label: null}, marks: [Plot.barX([{e: "a name that runs on for longer than half of a phone is wide", w: 4}], {x: "w", y: "e"})]}',
        ) +
        chartMarkup(
          "both",
          '{ariaLabel: "Counts", y: {label: null}, fy: {label: null}, marks: [Plot.barX([{e: "a name that runs on along the left", w: 4, f: "another that runs on along the right"}], {x: "w", y: "e", fy: "f"})]}',
        ) +
        chartMarkup(
          "overlong",
          '{ariaLabel: "Counts", x: {label: "a title that runs on past both edges of a phone, whatever room the margins give it"}, marks: [Plot.barY([{e: "a", w: 4}], {x: "e", y: "w"})]}',
        ) +
        chartMarkup(
          "ranged",
          '{ariaLabel: "Counts", x: {domain: [1.5, 2.5]}, marks: [Plot.text([{x: 1, y: 1}, {x: 2, y: 2}, {x: 3, y: 3}], {x: "x", y: "y", text: ((n) => () => `row ${++n}`)(0)})]}',
        ),
    ),
  );
  await openPage(page, served.url);

  const wordyIds = Object.keys(WORDY);
  const readCut = () =>
    page.evaluate(
      (ids: readonly string[]) =>
        ids.flatMap((id) => {
          const svg = document.querySelector(`#${id} svg[role=img]`)!;
          const { left, right } = svg.getBoundingClientRect();
          const rows = '[data-lf-plot="y-axis tick label"] text';
          const title =
            id === "titled"
              ? svg
                  .querySelector('[data-lf-plot="y-axis label"] text')!
                  .getBoundingClientRect()
              : null;
          return [...svg.querySelectorAll("text")].flatMap((text) => {
            const box = text.getBoundingClientRect();
            const covered =
              title &&
              text.matches(rows) &&
              box.left < title.right &&
              box.top < title.bottom;
            return covered || box.left < left - 1 || box.right > right + 1
              ? [[id, text.textContent]]
              : [];
          });
        }),
      wordyIds,
    );

  for (const width of [1280, 390]) {
    await resized(page, width, 900);
    for (const name of wordyIds) {
      const chart = page.locator(`#${name}`);
      const room = await chart.evaluate((el) => String(Math.round(el.clientWidth)));
      await expect(chart.locator("svg[role=img]")).toHaveAttribute("width", room);
    }
    expect(await readCut()).toEqual([]);
  }

  expect(
    Number(await page.locator("#short [data-lf-plot=bar] rect").getAttribute("x")),
  ).toBe(40);
  const faceted = page.locator("#faceted");
  const facetedRoom = await faceted.evaluate((el) => Math.round(el.clientWidth));
  expectNear(
    Number(
      await faceted.locator("[data-lf-plot=dot] circle").last().getAttribute("cx"),
    ),
    facetedRoom - 40,
    1,
  );
  const huge = page.locator("#huge");
  const room = await huge.evaluate((el) => Math.round(el.clientWidth));
  await expect(huge.locator("svg[role=img]")).toHaveAttribute("width", String(room));
  expectNear(
    Number(await huge.locator("[data-lf-plot=bar] rect").getAttribute("x")),
    (room * 2) / 3 - 20,
    1,
  );
  expectNear(
    Number(await page.locator("#both [data-lf-plot=bar] rect").getAttribute("width")),
    room / 3,
    2,
  );
  expectNear(
    Number(
      await page.locator("#overlong [data-lf-plot=bar] rect").getAttribute("width"),
    ),
    ((room - 40 - 20) * 9) / 11,
    2,
  );
  const middleX = await page
    .locator("#ranged [data-lf-plot=text] text", { hasText: "row 2" })
    .evaluate((el) => (el as SVGTextElement).transform.baseVal[0]!.matrix.e);
  expectNear(middleX, (40 + room - 20) / 2, 1);
});

test("a time written with no zone reads the same to every reader", async ({
  browser,
  serve,
}) => {
  const rows = `[{at: "2026-12-28T09:00", n: 3}, {at: "2026-12-28T15:00", n: 5}]`;
  const served = await serve(
    leafPage(
      "times",
      `<h1 id="t">Times</h1>\n${chartMarkup(
        "c",
        `{ariaLabel: "n by hour", x: {type: "utc", domain: ["2026-12-28T08:00", "2026-12-28T16:00"]},
  marks: [Plot.lineY(${rows}, {x: "at", y: "n"})]}`,
      )}\n${chartMarkup(
        "bins",
        `{ariaLabel: "rows by hour", marks: [Plot.rectY(${rows}, Plot.binX({y: "count"}, {x: "at", interval: "hour"}))]}`,
      )}\n${[
        ["auto", "utc", ""],
        ["counted", "utc", "thresholds: 3"],
        ["own", "time", 'interval: Plot.timeInterval("hour")'],
        [
          "dates",
          "time",
          "thresholds: [9, 10, 15, 16].map((h) => new Date(2026, 11, 28, h))",
        ],
      ]
        .map(([id, type, cut]) =>
          chartMarkup(
            id!,
            `{ariaLabel: "rows by hour", x: {type: "${type}"}, marks: [Plot.rectY(${rows}, Plot.binX({y: "count"}, {x: "at", ${cut}}))]}`,
          ),
        )
        .join("\n")}`,
    ),
  );
  for (const timezoneId of ["America/Los_Angeles", "Pacific/Auckland"]) {
    const page = await openPage(await browser.newPage({ timezoneId }), served.url);
    const hours = (chart: string) =>
      page.locator(`#${chart} [data-lf-plot="x-axis tick label"] text`).first();
    await expect(hours("c"), timezoneId).toHaveText("8 AMDec 28");
    // A chart that asks for the reader's own clock reads in it throughout.
    for (const [chart, start] of [
      ["bins", "9 AMDec 28"],
      ["auto", "6 AMDec 28"],
      ["counted", "9 AMDec 28"],
      ["own", "9 AMDec 28"],
      ["dates", "9 AMDec 28"],
    ] as const) {
      await expect(hours(chart), `${chart} ${timezoneId}`).toHaveText(start);
      await expect(page.locator(`#${chart} [data-lf-plot=rect] rect`)).toHaveCount(2);
    }
    await page.locator("#c").focus();
    await page.keyboard.press("c");
    await page.keyboard.type("Why?");
    await sending(page, "a comment", () => page.keyboard.press("Enter"));
  }
  // Both readers' words are on one point, so the second's go on in the first's thread.
  expect(await commentAnchors(served)).toEqual([
    { element: "c", part: "point:line;x=2026-12-28T09:00:00Z;y=n" },
  ]);
});

test("a chart draws into the box its data-height states", async ({ page, serve }) => {
  const body = teamBars(
    ' color: {legend: true, range: ["var(--lf-series-1)", "var(--lf-series-2)"]},',
  );
  const served = await serve(
    leafPage(
      "tall chart",
      `<h1 id="t">Merged</h1>\n${chartMarkup("c-tall", body, 'data-height="240"')}`,
    ),
  );
  await openPage(page, served.url);

  const box = await page.evaluate(() => {
    const el = document.getElementById("c-tall")!;
    const own = el.getBoundingClientRect();
    return {
      height: own.height,
      bottom: own.bottom,
      drawing: el.querySelector(".lf-chart-drawing")!.getBoundingClientRect().bottom,
      svg: el.querySelector("svg[role=img]")!.getBoundingClientRect().bottom,
      legends: el.querySelectorAll("svg:not([role=img]), div[class$=swatches]").length,
    };
  });
  expect(box.height).toBe(240);
  expect(box.legends).toBeGreaterThan(0);
  expect(box.svg).toBe(box.drawing);
  expect(box.drawing).toBe(box.bottom);

  const narrowed = await page.evaluate(() => {
    const el = document.getElementById("c-tall")!;
    el.style.width = `${el.clientWidth / 2}px`;
    return el.getBoundingClientRect().height;
  });
  expect(narrowed).toBe(240);
});

test("a chart keeps its words apart in larger text", async ({ page, serve }) => {
  const hours = `[..."abcdefghijkl"].map((_, i) => ({at: \`2026-06-01T\${10 + i}:00Z\`, ms: i * 50}))`;
  const served = await serve(
    leafPage(
      "larger text",
      `<h1 id="t">Latency</h1>\n${chartMarkup(
        "c",
        `{ariaLabel: "Latency by hour, rising from 0 to 550 ms", x: {type: "utc", label: "hour (UTC)"},
  marks: [Plot.lineY(${hours}, {x: "at", y: "ms"})]}`,
        'data-height="240"',
      )}`,
      { head: "<style>:root { font-size: 200%; }</style>" },
    ),
  );
  await openPage(page, served.url);
  const svg = page.locator("#c svg[role=img]");
  const crossed = await svg.locator("text").evaluateAll((all) => {
    const words = all.map((text) => ({
      text: text.textContent,
      box: text.getBoundingClientRect(),
    }));
    return words.flatMap((a, i) =>
      words
        .slice(i + 1)
        .filter(
          (b) =>
            Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left) > 1 &&
            Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top) > 1,
        )
        .map((b) => `${a.text} over ${b.text}`),
    );
  });
  expect(crossed).toEqual([]);

  // The pointer reads the point it is on, and an axis's box stands round its labels.
  const box = await boxOf(svg);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 3 });
  const ring = await boxOf(page.locator("#c .lf-chart-at circle"));
  expectNear(ring.x + ring.width / 2, box.x + box.width / 2, box.width / 10);
  const labels = page.locator('#c [data-lf-plot="x-axis tick label"]');
  await page.keyboard.down("Alt");
  const last = await boxOf(labels.locator("text").last());
  await page.mouse.move(last.x + last.width / 2, last.y + last.height / 2);
  await expect(page.locator("#c [data-lf-aimed]")).toHaveCount(1);
  const axis = await boxOf(labels.locator(".lf-chart-axis"));
  await page.keyboard.up("Alt");
  expect(axis.x + axis.width).toBeGreaterThan(last.x + last.width - 2);
});

test("a height in the page's CSS sets the chart's", async ({ page, serve }) => {
  const body = teamBars(" color: {legend: true},");
  const served = await serve(
    leafPage(
      "a chart half the window high",
      `<h1 id="t">Merged</h1>\n${chartMarkup("c", body, 'data-height="240"')}`,
      {
        head: "<style>#c { height: 50vh; }</style>",
      },
    ),
  );
  await openPage(page, served.url);

  for (const windowHeight of [900, 600]) {
    await resized(page, 1200, windowHeight);
    await page.waitForFunction((high: number) => {
      const el = document.getElementById("c")!;
      const svg = el.querySelector("svg[role=img]")!;
      const box = el.getBoundingClientRect();
      const drawing = svg.getBoundingClientRect();
      return (
        box.height === high &&
        drawing.bottom === box.bottom &&
        Number(svg.getAttribute("height")) === Math.round(drawing.height) &&
        drawing.height > high * 0.8
      );
    }, windowHeight / 2);
  }
});

test(
  "a chart's drawing never sizes its box",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const body = teamBars(" color: {legend: true},");
    const charts = {
      "c-auto": "height: auto",
      "c-share": "height: 100%",
      "c-row": "height: 100%",
    };
    const names = Object.keys(charts);
    const served = await serve(
      leafPage(
        "charts with no height of their own",
        `<h1 id="t">Merged</h1>\n${names.map((name) => `<div class="${name}">${chartMarkup(name, body)}</div>`).join("\n")}`,
        {
          head:
            "<style>.c-row { display: grid; grid-template-rows: 1fr; height: 300px; }\n" +
            Object.entries(charts)
              .map(([name, css]) => `#${name} { ${css}; }`)
              .join("\n") +
            "</style>",
        },
      ),
    );
    await openPage(page, served.url);

    const draws = await page.evaluateHandle(() => {
      const seen = { count: 0 };
      for (const chart of document.querySelectorAll(".lf-chart-drawing")) {
        new MutationObserver(() => {
          seen.count += 1;
        }).observe(chart, { childList: true });
      }
      return seen;
    });
    try {
      await rendered(page);
      await rendered(page);
      expect(await draws.evaluate((seen) => seen.count)).toBe(0);
    } finally {
      await draws.dispose();
    }

    const boxes = await page.evaluate(
      (chartNames: readonly string[]) =>
        Object.fromEntries(
          chartNames.map((name) => {
            const el = document.getElementById(name)!;
            const box = el.getBoundingClientRect();
            const drawing = el.querySelector("svg[role=img]")!.getBoundingClientRect();
            return [name, [box.height, drawing.bottom - box.bottom] as const];
          }),
        ),
      names,
    );
    expect(Object.values(boxes).map(([, over]) => over)).toEqual([0, 0, 0]);
    expect(boxes["c-auto"]![0]).toBe(400);
    expect(boxes["c-share"]![0]).toBe(400);
  },
);

test("a chart gives its legend the room a late font takes", async ({ page, serve }) => {
  const body = `{ariaLabel: "Merged by team", color: {legend: true},
  marks: [Plot.barY(Array.from({length: 14}, (_, n) => ({team: \`team \${n + 1}\`, n})), {x: "team", y: "n", fill: "team"})]}`;
  const served = await serve(
    leafPage(
      "legend chart",
      `<h1 id="t">Merged</h1>\n${chartMarkup("c-legend", body, 'data-height="300"')}<p>After the chart.</p>`,
    ),
  );
  await openPage(page, served.url);

  const measure = () =>
    page.evaluate(() => {
      const el = document.getElementById("c-legend")!;
      const svg = el.querySelector("svg[role=img]")!.getBoundingClientRect();
      const legend = el
        .querySelector('div[class*="-swatches"]')!
        .getBoundingClientRect();
      return {
        legend: legend.height,
        overhang: svg.bottom - el.getBoundingClientRect().bottom,
      };
    });

  const before = await measure();
  expect(Math.abs(before.overhang)).toBeLessThanOrEqual(0.5);
  await page
    .locator("#c-legend")
    .evaluate((el) => ((el as HTMLElement).style.letterSpacing = "0.5em"));
  await expect
    .poll(async () => (await measure()).legend)
    .toBeGreaterThan(before.legend + 4);
  await oneFrame(page);
  await oneFrame(page);
  expect(Math.abs((await measure()).overhang)).toBeLessThanOrEqual(0.5);
});

test("a chart keeps its stated height beside a taller one", async ({
  browser,
  serve,
}) => {
  const body = teamBars("", "");
  const tiles = [
    ["c-short", 200],
    ["c-tall", 420],
  ]
    .map(([id, height]) => chartMarkup(String(id), body, `data-height="${height}"`))
    .join("");
  const served = await serve(
    leafPage(
      "tiled charts",
      `<h1 id="t">Merged</h1><div class="cells">${tiles}</div>`,
      { head: CELLS },
    ),
  );

  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  // Load Plot while lf-chart is held so ResizeObserver delivers after the bundle is in,
  // reproducing the CPU-starved order that would trigger a ResizeObserver loop on first draw.
  await holdRoutes(page, "**/widgets/lf-chart.js", async (held) => {
    await page.goto(served.url, { waitUntil: "commit" });
    await held;
    await page.evaluate(() => import("/vendor/plot.esm.js").then(() => true));
  });
  await waitUntilReady(page);

  const readHeights = () =>
    page.evaluate(() =>
      Object.fromEntries(
        ["c-short", "c-tall"].map((id) => [
          id,
          Number(
            document.querySelector(`#${id} svg[role=img]`)!.getAttribute("height"),
          ),
        ]),
      ),
    );
  expect(await readHeights()).toEqual({ "c-short": 200, "c-tall": 420 });

  const widths: number[] = [];
  for (const width of [640, 1280]) {
    await resized(page, width, 900);
    await page.waitForFunction(() =>
      ["c-short", "c-tall"].every((id) => {
        const el = document.getElementById(id)!;
        const svg = el.querySelector("svg[role=img]")!;
        return Number(svg.getAttribute("width")) === Math.round(el.clientWidth);
      }),
    );
    widths.push(await page.locator("#c-short").evaluate((el) => el.clientWidth));
  }
  expect(widths[0]).not.toBe(widths[1]);
  expect(await readHeights()).toEqual({ "c-short": 200, "c-tall": 420 });
});

test("a chart that fails on a redraw recovers once drawn again", async ({
  page,
  serve,
}) => {
  const source = (label: string) =>
    leafPage(
      "narrow chart",
      `<h1 id="t">Narrow</h1>\n<lf-chart id="c-narrow"><pre>\n{ariaLabel: "${label}", marks: [width < 560 ? Plot.barz() : Plot.dot([[1, 2]])]}\n</pre></lf-chart>`,
    );
  const served = await serve(source("merged"));
  await openPage(page, served.baseUrl);

  const chart = page.locator("#c-narrow");
  await expect(chart.locator("svg[role=img]")).toBeVisible();
  await chart.focus();
  await page.keyboard.press("Home");
  await expect(chart.locator(".lf-chart-at circle")).toBeVisible();
  const part = await widgetsCharts.call("partHere", chart);
  expect(part).toBeTruthy();

  await resized(page, 480, 900);
  await expect(chart.locator(".lf-error")).toContainText("Plot.barz");
  await expect(chart.locator(":scope > pre")).toBeVisible();
  expect(await widgetsCharts.call("findsPart", chart, part!)).toBe(false);

  await resized(page, 1000, 900);
  await expect(chart.locator(".lf-error")).toBeVisible();
  await served.publish(2, source("merged, relabeled"), "relabel the chart");
  await waitForRevision(page, 2);
  await expect(chart.locator("svg[role=img]")).toBeVisible();
  await expect(chart.locator(".lf-error")).toHaveCount(0);
  expect(
    await consumeBrowserErrors(page, '<lf-chart id="c-narrow"> failed: '),
  ).toHaveLength(1);
});

const SETTINGS = `<lf-playground id="settings" settled><form>
<label><input type="radio" name="month" value="April" checked> April</label>
<label><input type="radio" name="month" value="May"> May</label>
<label>Growth <input type="range" name="growth" min="0" max="100" value="0"></label>
</form></lf-playground>`;
const SIGNUPS = chartMarkup(
  "signups",
  `{
  ariaLabel: \`Signups by plan in \${values.month}, at \${values.growth}% growth\`,
  y: {domain: [0, 100]},
  marks: [Plot.barY(
    {April: [{plan: "Free", n: 40}, {plan: "Team", n: 20}], May: [{plan: "Free", n: 30}, {plan: "Team", n: 50}]}[values.month],
    {x: "plan", y: (d) => d.n * (1 + values.growth / 100)},
  )],
}`,
  'for="settings"',
);

test(
  "a chart draws what the user sets in the playground it names",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage("Signups", `<h1>Signups</h1>${SIGNUPS}${SETTINGS}`),
    );
    await openPage(page, served.baseUrl);
    const chart = page.locator("#signups");
    const bars = () =>
      chart
        .locator("svg [data-lf-plot=bar] rect")
        .evaluateAll((drawn) =>
          drawn.map((bar) => Math.round(Number(bar.getAttribute("height")))),
        );
    const named = (month: string, growth: number) =>
      expect(chart).toHaveAccessibleName(
        `Signups by plan in ${month}, at ${growth}% growth`,
      );
    await named("April", 0);
    const april = await bars();
    expect(april[0]).toBeCloseTo(2 * april[1]!, -1);

    await page.getByRole("radio", { name: "May" }).check();
    await named("May", 0);
    const may = await bars();
    expect(may[1]).toBeGreaterThan(may[0]!);

    await page.getByRole("slider", { name: "Growth" }).fill("50");
    await named("May", 50);
    expect((await bars())[1]).toBeCloseTo(1.5 * may[1]!, -1);

    await page.getByRole("slider", { name: "Growth" }).fill("0");
    await page.getByRole("radio", { name: "April" }).check();
    await named("April", 0);
    expect(await bars()).toEqual(april);
  },
);

// The axis rises with the numbers, so a bar whose number rose is drawn shorter than before.
const MOVING_PAGE = leafPage(
  "Signups",
  `<h1>Signups</h1>${SETTINGS}` +
    chartMarkup(
      "signups",
      `{
  ariaLabel: \`Signups by plan in \${values.month}, at \${values.growth}% growth\`,
  marks: [
    Plot.barY(SIGNUPS, {x: "plan", y: "n"}),
    Plot.text(SIGNUPS, {x: "plan", y: "n", text: "n", dy: -6}),
  ],
}`.replaceAll(
        "SIGNUPS",
        `{April: [{plan: "Free", n: 80}, {plan: "Team", n: 10}], May: [{plan: "Free", n: 200 + values.growth}, {plan: "Team", n: 700}]}[values.month]`,
      ),
      'for="settings"',
    ),
  // A move lasting a minute stays under way, so each reading places it by hand.
  { head: "<style>:root { --lf-motion-fold: 60s; }</style>" },
);

test(
  "a chart's bars move to the numbers the user sets, and stay under a dragged slider",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(MOVING_PAGE);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openPage(page, served.baseUrl);
    const chart = page.locator("#signups");
    const named = (month: string, growth: number) =>
      expect(chart).toHaveAccessibleName(
        `Signups by plan in ${month}, at ${growth}% growth`,
      );
    // Each bar's height, and how far its amount stands above it, at \`progress\` of the
    // move; null where nothing moves.
    const drawnAt = (progress: number) =>
      chart.locator("svg[role=img]").evaluate((svg, at) => {
        const moves = svg.getAnimations({ subtree: true });
        for (const move of moves) {
          move.pause();
          move.currentTime = at * Number(move.effect!.getTiming().duration);
        }
        const amounts = [...svg.querySelectorAll("[data-lf-plot=text] text")];
        if (!moves.length) return null;
        return [...svg.querySelectorAll("[data-lf-plot=bar] rect")].map((bar, i) => {
          const { top, height } = bar.getBoundingClientRect();
          return { height, above: top - amounts[i]!.getBoundingClientRect().bottom };
        });
      }, progress);
    await named("April", 0);
    expect(await drawnAt(0)).toBeNull();

    await page.getByRole("radio", { name: "May" }).check();
    await named("May", 0);
    const [start, end] = [(await drawnAt(0))!, (await drawnAt(0.99999))!];
    const [free, team] = [0, 1].map((i) => end[i]!.height / start[i]!.height);
    expect(free).toBeCloseTo(200 / 80, 1);
    expect(team! / 70).toBeCloseTo(1, 1);
    for (const i of [0, 1])
      expect(start[i]!.above, "an amount rides on its bar").toBeCloseTo(
        end[i]!.above,
        0,
      );

    const slider = (await page.getByRole("slider", { name: "Growth" }).boundingBox())!;
    const y = slider.y + slider.height / 2;
    await page.mouse.move(slider.x + slider.width / 4, y);
    await page.mouse.down();
    await page.mouse.move(slider.x + slider.width / 2, y);
    await expect(chart).toHaveAccessibleName(/in May, at [45]\d% growth/);
    expect(await drawnAt(0), "a drag's numbers show at once").toBeNull();
    await page.mouse.up();

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.getByRole("radio", { name: "April" }).check();
    await expect(chart).toHaveAccessibleName(/in April/);
    expect(await drawnAt(0)).toBeNull();
  },
);

test("a chart's bars stay under a finger on a slider, and move at a tap", async ({
  browser,
  serve,
}) => {
  const page = await mobilePage(browser, (await serve(MOVING_PAGE)).url);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const chart = page.locator("#signups");
  const moves = () =>
    chart
      .locator("svg[role=img]")
      .evaluate((svg) => svg.getAnimations({ subtree: true }).length);
  await page.getByRole("radio", { name: "May" }).tap();
  await expect(chart).toHaveAccessibleName(/in May, at 0%/);
  expect(await moves()).toBe(4);

  const slider = await boxOf(page.getByRole("slider", { name: "Growth" }));
  const y = slider.y + slider.height / 2;
  const cdp = await openDevtools(page);
  await dispatchTouch(cdp, "touchStart", [[slider.x + 10, y]]);
  for (const share of [0.25, 0.5, 0.75])
    await dispatchTouch(cdp, "touchMove", [[slider.x + slider.width * share, y]]);
  await expect(chart).toHaveAccessibleName(/in May, at 7\d%/);
  expect(await moves()).toBe(0);
  await dispatchTouch(cdp, "touchEnd", []);

  await page.getByRole("radio", { name: "April" }).tap();
  await expect(chart).toHaveAccessibleName(/in April/);
  expect(await moves()).toBe(4);
});

test("a chart in a closed thread draws at its visible width when opened", async ({
  page,
  serve,
}) => {
  const served = await serve(CHART_IN_A_MESSAGE_PAGE, {
    events: [
      {
        kind: "comment",
        id: "c-chart",
        author: "user",
        revision: 1,
        text: "How did the quarter go?",
      },
      {
        kind: "reply",
        author: "agent",
        parent: "c-chart",
        revision: 1,
        text:
          "Like this:\n\n" +
          chartMarkup("msg-chart", MESSAGE_CHART).replace("><pre>", ">\n<pre>"),
      },
    ],
  });
  await openPage(page, served.url);
  expect(
    await page.evaluate(() => document.getElementById("msg-chart")?.clientWidth ?? 0),
  ).toBe(0);

  await openPanelThread(page, "c-chart");
  await expect(page.locator("#msg-chart svg[role=img]")).toBeVisible();
  await page.waitForFunction(() => {
    const el = document.getElementById("msg-chart");
    const svg = el?.querySelector("svg[role=img]");
    return Boolean(
      svg && Number(svg.getAttribute("width")) === Math.round(el!.clientWidth),
    );
  });
  const drawn = (await readChartMarks(page, "msg-chart"))!;
  expect(drawn.room).toBeGreaterThan(100);
  expect(drawn.marks["bar"]).toHaveLength(2);
});

test("a chart in a shut tab draws when the tab opens", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "chart in a shut tab",
      '<h1 id="t">Views</h1><lf-tabs id="views"><lf-tab id="words" label="Words"><p id="p">Some words.</p></lf-tab>' +
        `<lf-tab id="numbers" label="Numbers">${chartMarkup("tab-chart", MESSAGE_CHART)}</lf-tab></lf-tabs>`,
    ),
  );
  await page.route("**/lf-chart.js", async (route) => {
    await expect(page.locator("#numbers[hidden]")).toBeAttached();
    await route.continue();
  });
  await openPage(page, served.url);

  await expect(page.locator("#views [role=tablist]")).toBeAttached();
  await expect(page.locator("#tab-chart svg")).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      performance.getEntriesByType("resource").some((e) => e.name.includes("plot.esm")),
    ),
  ).toBe(false);

  await page.getByRole("tab", { name: "Numbers" }).click();
  await expect(page.locator("#tab-chart svg[role=img]")).toBeVisible();
});

test("a chart whose numbers change in a shut tab makes room for its words", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "chart in a tab",
      `<h1 id="t">Views</h1><lf-playground id="settings" settled><form>
<label><input type="radio" name="month" value="April" checked> April</label>
<label><input type="radio" name="month" value="May"> May</label>
</form></lf-playground><lf-tabs id="views"><lf-tab id="numbers" label="Numbers">` +
        chartMarkup(
          "tab-chart",
          '{ariaLabel: `Hours in ${values.month}`, y: {label: null}, marks: [Plot.barX([{team: "a team with a long name", hours: {April: 4, May: 9}[values.month]}], {x: "hours", y: "team"})]}',
          'for="settings"',
        ) +
        '</lf-tab><lf-tab id="words" label="Words"><p id="p">Some words.</p></lf-tab></lf-tabs>',
    ),
  );
  await openPage(page, served.url);
  const chart = page.locator("#tab-chart");
  // How far the name's start stands inside the drawing.
  const inset = () =>
    chart.locator("svg[role=img]").evaluate((svg) => {
      const name = [...svg.querySelectorAll("text")].find((text) =>
        text.textContent!.startsWith("a team"),
      )!;
      return name.getBoundingClientRect().left - svg.getBoundingClientRect().left;
    });
  await expect(chart).toHaveAccessibleName("Hours in April");
  expect(await inset()).toBeGreaterThanOrEqual(-1);

  await page.getByRole("tab", { name: "Words" }).click();
  await page.getByRole("radio", { name: "May" }).check();
  await rendered(page);
  await page.getByRole("tab", { name: "Numbers" }).click();
  await expect(chart).toHaveAccessibleName("Hours in May");
  expect(await inset()).toBeGreaterThanOrEqual(-1);
});

test("a chart first laid out on paper draws at its stated height", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "chart printed from a shut tab",
      '<h1 id="t">Views</h1><lf-tabs id="views"><lf-tab id="words" label="Words"><p id="p">Some words.</p></lf-tab>' +
        `<lf-tab id="numbers" label="Numbers">${chartMarkup("tab-chart", MESSAGE_CHART, 'data-height="200"')}</lf-tab></lf-tabs>`,
    ),
  );
  await openPage(page, served.url);
  await expect(page.locator("#views [role=tablist]")).toBeAttached();
  await page.emulateMedia({ media: "print" });
  await oneFrame(page);
  await oneFrame(page);
  await page.emulateMedia({ media: "screen" });
  await page.getByRole("tab", { name: "Numbers" }).click();
  await expect(page.locator("#tab-chart svg[role=img]")).toHaveAttribute(
    "height",
    "200",
  );
});

test("a chart says the value under the pointer and the keyboard", async ({
  page,
  serve,
}) => {
  const served = await serve(VALUES_PAGE);
  await page.clock.install();
  await openPage(page, served.url);

  const chart = page.locator("#hours");
  const preview = page.locator(PREVIEW);
  const details = preview.locator(".lf-preview-detail");
  const ring = chart.locator(".lf-chart-at circle");
  await expect(chart.locator("svg[role=img]")).toBeVisible();

  await page.mouse.move(...(await column(page, "hours", "w2", 0.2)));
  await page.mouse.move(...(await column(page, "hours", "w2", 0.15)));
  await expect(preview).toBeVisible();
  expect(await said(page)).toEqual(["fixes", "hours 14", "week w2"]);
  const tip = await boxOf(preview);
  const at = await boxOf(ring);
  expect(tip.y >= at.y + at.height || tip.y + tip.height <= at.y).toBe(true);
  await expect(preview).toHaveCSS("pointer-events", "none");

  await page.mouse.move(...(await column(page, "hours", "w1", 0.85)));
  await expect(details).toHaveText(["hours 21", "week w1"]);
  expect(await said(page)).toEqual(["features", "hours 21", "week w1"]);

  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(ring).toBeHidden();
  await page.mouse.move(...(await column(page, "hours", "w1", 0.8)));
  await dwelt(page);
  await expect(preview).toBeHidden();
  await page.mouse.move(...(await column(page, "hours", "w2", 0.15)));
  await expect(details).toHaveText(["hours 14", "week w2"]);
  await expect(ring).toBeVisible();
  await page.mouse.move(2, 2);
  await expect(preview).toBeHidden();
  await expect(ring).toBeHidden();

  await test.step("Escape takes the ring off when pointer takes over from focus", async () => {
    await page.locator("#before").focus();
    await page.keyboard.press("Tab");
    await expect(chart).toBeFocused();
    await expect(preview).toBeVisible();
    expect(await said(page)).toEqual(["features", "hours 21", "week w1"]);
    await page.mouse.move(...(await column(page, "hours", "w2", 0.2)));
    await page.mouse.move(...(await column(page, "hours", "w2", 0.15)));
    await expect(details).toHaveText(["hours 14", "week w2"]);
    await page.keyboard.press("Escape");
    await expect(preview).toBeHidden();
    await expect(ring).toBeHidden();
    await page.mouse.move(2, 2);
  });

  await page.locator("#before").focus();
  await page.keyboard.press("Tab");
  await expect(chart).toBeFocused();
  await expect(preview).toBeVisible();
  expect(await said(page)).toEqual(["features", "hours 21", "week w1"]);
  const places = "Arrow keys move between points and series";
  // The drawing and the tooltip stay out of the accessibility tree the chart speaks for.
  await expect(chart.getByRole("img")).toHaveCount(0);
  await expect(chart).toMatchAriaSnapshot(`
    - 'toolbar "Hours by week: features 21 and 18, fixes 9 and 14"'
  `);
  await expect(chart).toHaveAccessibleName(
    "Hours by week: features 21 and 18, fixes 9 and 14",
  );
  await expect(chart).toHaveAccessibleDescription(
    `features, hours 21, week w1, Point 1 of 2. ${places}`,
  );

  await walkWords.call("hear", page);
  for (const [key, words] of [
    ["ArrowRight", ["features", "hours 18", "week w2"]],
    ["ArrowDown", ["fixes", "hours 14", "week w2"]],
    ["Home", ["fixes", "hours 9", "week w1"]],
    ["ArrowUp", ["features", "hours 21", "week w1"]],
    ["End", ["features", "hours 18", "week w2"]],
    ["End", ["features", "hours 18", "week w2"]],
  ] as const) {
    await page.keyboard.press(key);
    await expect(details).toHaveText([...words.slice(1)]);
    expect(await said(page), key).toEqual([...words]);
  }
  await walkWords.waitFor("heardAtLeast", page, [6]);
  expect(await walkWords.call("heard", page)).toEqual([
    "Point 2 of 2",
    "Point 2 of 2",
    "Point 1 of 2",
    "Point 1 of 2",
    "Point 2 of 2",
    "Point 2 of 2",
  ]);

  await page.keyboard.press("Shift+Tab");
  await expect(preview).toBeHidden();
  await page.mouse.move(...(await column(page, "hours", "w2", 0.2)));
  await page.mouse.move(...(await column(page, "hours", "w2", 0.15)));
  await expect(details).toHaveText(["hours 14", "week w2"]);
  const week2 = `fixes, hours 14, week w2, Point 2 of 2. ${places}`;
  await expect(chart).toHaveAccessibleDescription(week2);
  await page.keyboard.press("Tab");
  await expect(chart).toBeFocused();
  await page.mouse.move(2, 2);
  await dwelt(page);
  expect(await said(page)).toEqual(["fixes", "hours 14", "week w2"]);
  await page.keyboard.press("ArrowLeft");
  await expect(details).toHaveText(["hours 9", "week w1"]);
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  // Focus coming back lands where Escape let go, and the chart says so beforehand.
  await page.keyboard.press("Shift+Tab");
  await expect(chart).toHaveAccessibleDescription(
    `fixes, hours 9, week w1, Point 1 of 2. ${places}`,
  );
  await page.keyboard.press("Tab");
  expect(await said(page)).toEqual(["fixes", "hours 9", "week w1"]);
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(ring).toBeHidden();
  await expect(chart).toBeFocused();

  const svg = chart.locator("svg[role=img]");
  const width = (await svg.getAttribute("width"))!;
  await chart.evaluate(
    (el) => ((el as HTMLElement).style.width = `${el.clientWidth - 80}px`),
  );
  await expect(svg).not.toHaveAttribute("width", width);
  await rendered(page);
  await expect(preview).toBeHidden();
  await expect(ring).toBeHidden();

  await page.keyboard.press("ArrowRight");
  await expect(preview).toBeVisible();
  await expect(ring).toBeVisible();
  expect(await said(page)).toEqual(["fixes", "hours 14", "week w2"]);
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(chart).not.toBeFocused();
});

test("a chart's place goes as the pointer takes the reader to another point", async ({
  page,
  serve,
}) => {
  const body = `{ariaLabel: "Deploys by month, over twelve months", marks: [
  Plot.barX([14, 18, 11, 22, 27, 19, 24, 30, 26, 21, 33, 29].map((deploys, i) => ({month: \`M\${String(i + 1).padStart(2, "0")}\`, deploys})), {y: "month", x: "deploys"})]}`;
  const served = await serve(
    leafPage(
      "chart rows",
      `<h1 id="t">Deploys</h1><button id="before">Before</button>${chartMarkup("deploys", body, 'data-height="1600"')}`,
    ),
  );
  await page.clock.install();
  await openPage(page, served.url);

  const chart = page.locator("#deploys");
  await expect(chart.locator("svg[role=img]")).toBeVisible();
  await page.locator("#before").focus();
  await page.keyboard.press("Tab");
  await expect(chart).toBeFocused();
  await expect(chart.locator(".lf-chart-at circle")).toBeVisible();
  await rendered(page);

  await page.clock.pauseAt(Date.now() + 1_000);
  await page.keyboard.press("ArrowDown");
  await page.clock.runFor(100);
  expect(await panelSays(page)).toContain("Point 2 of 12");
  await chart.locator("[data-lf-plot=bar] rect").nth(3).hover();
  await page.clock.runFor(100);
  expect(await panelSays(page)).not.toContain("Point 2 of 12");
});

test("a line chart's step says its place while its series runs past the window", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "line charts",
      '<h1 id="t">Queues</h1>' +
        queueLine("short", [3, 9, 14, 22, 30, 41]) +
        '<p id="between">Between the charts.</p>' +
        queueLine(
          "tall",
          [3, 5, 8, 12, 17, 23, 30, 38, 47, 57, 68, 80],
          'data-height="1600"',
        ),
    ),
  );
  await page.clock.install();
  await openPage(page, served.url);
  await expect(page.locator("#short svg[role=img]")).toBeVisible();
  await expect(page.locator("#tall svg[role=img]")).toBeVisible();
  await walkWords.call("hear", page);

  const readDrawing = (chart: Locator) =>
    chart.evaluate((el) => {
      const r = el.querySelector("svg[role=img]")!.getBoundingClientRect();
      return [r.top, r.bottom, innerHeight] as const;
    });

  const tall = page.locator("#tall");
  await scrollChartCenter(tall);
  const [tallTop, tallBottom, tallH] = await readDrawing(tall);
  expect(tallTop).toBeLessThan(0);
  expect(tallBottom).toBeGreaterThan(tallH);
  await rendered(page);

  await page.clock.pauseAt(Date.now() + 1_000);
  await page.keyboard.press("ArrowRight");
  await page.clock.runFor(100);
  expect((await walkWords.call("heard", page)).at(-1)).toBe("Point 2 of 12");
  expect(await panelSays(page)).toContain("Point 2 of 12");

  const short = page.locator("#short");
  await short.evaluate((el) => {
    el.scrollIntoView();
    (el as HTMLElement).focus({ preventScroll: true });
  });
  const [shortTop, shortBottom, shortH] = await readDrawing(short);
  expect(shortTop).toBeGreaterThanOrEqual(0);
  expect(shortBottom).toBeLessThanOrEqual(shortH);
  await page.keyboard.press("ArrowRight");
  await page.clock.runFor(100);
  expect((await walkWords.call("heard", page)).at(-1)).toBe("Point 2 of 6");
  expect(await panelSays(page)).not.toContain("Point 2 of");
});

test("a bar chart's step stands its walk stop on the bar Plot drew", async ({
  page,
  serve,
}) => {
  const loads = [3, 5, 8, 12, 17, 23, 30, 38, 47, 57, 68, 80];
  const body = `{ariaLabel: "Load by hour", marks: [Plot.barY(${JSON.stringify(loads)}.map((load, hour) => ({hour, load})), {x: "hour", y: "load"})]}`;
  const served = await serve(
    leafPage(
      "a bar chart",
      `<h1 id="t">Load</h1>${chartMarkup("tall", body, 'data-height="1600"')}`,
    ),
  );
  await page.clock.install();
  await openPage(page, served.url);

  const tall = page.locator("#tall");
  await expect(tall.locator("svg[role=img]")).toBeVisible();
  await scrollChartCenter(tall);
  await rendered(page);
  const drawn = await tall.locator("svg[role=img]").elementHandle();
  await page.clock.pauseAt(Date.now() + 1_000);
  await page.keyboard.press("ArrowRight");
  await page.clock.runFor(100);
  expect(await panelSays(page)).toContain("Point 2 of 12");
  expect(
    await drawn!.evaluate((node) => node.isConnected),
    "a step keeps the chart's drawing",
  ).toBe(true);
  expect(
    await walkWords.call(
      "standsOn",
      tall.locator("svg[role=img] g[data-lf-plot=bar] rect").nth(1),
    ),
  ).toBe(true);
});

test("a tap on a chart reads the point under it", async ({ browser, serve }) => {
  const page = await mobilePage(browser, (await serve(VALUES_PAGE)).url);
  const chart = page.locator("#hours");
  const ring = chart.locator(".lf-chart-at");
  const details = page.locator(`${PREVIEW} .lf-preview-detail`);
  await expect(chart.locator("svg[role=img]")).toBeVisible();

  await page.touchscreen.tap(...(await column(page, "hours", "w2", 0.2)));
  await expect(details).toHaveText(["hours 14", "week w2"]);
  await expect(ring).toBeVisible();
  await page.touchscreen.tap(...(await column(page, "hours", "w1", 0.85)));
  await expect(details).toHaveText(["hours 21", "week w1"]);

  const cdp = await openDevtools(page);
  await dispatchTouch(cdp, "touchStart", [await column(page, "hours", "w1", 0.85)]);
  await dispatchTouch(cdp, "touchMove", [await column(page, "hours", "w2", 0.85)]);
  await expect(details).toHaveText(["hours 18", "week w2"]);
  await dispatchTouch(cdp, "touchEnd", []);

  const [x, y] = await column(page, "hours", "w1", 0.85);
  await dispatchTouch(cdp, "touchStart", [[x, y]]);
  for (let step = 1; step < 7; step += 1) {
    await dispatchTouch(cdp, "touchMove", [[x, y - 20 * step]]);
  }
  await dispatchTouch(cdp, "touchEnd", []);
  await expect(ring).toBeHidden();
  await expect(page.locator(PREVIEW)).toHaveCount(0);
  await scrollSettled(page);

  await page.touchscreen.tap(...(await column(page, "hours", "w2", 0.2)));
  await expect(ring).toBeVisible();
  const heading = await boxOf(page.locator("#t"));
  await page.touchscreen.tap(heading.x + 4, heading.y + 4);
  await expect(ring).toBeHidden();
  await expect(page.locator(PREVIEW)).toHaveCount(0);
});

test("a finger moves the view across a chart zoomed into, and reads no point on the way", async ({
  browser,
  serve,
}) => {
  const page = await mobilePage(browser, (await serve(VALUES_PAGE)).url);
  const chart = page.locator("#hours");
  await expect(chart.locator("svg[role=img]")).toBeVisible();
  const box = await boxOf(chart.locator("svg[role=img]"));
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  const cdp = await openDevtools(page);
  await dispatchTouch(cdp, "touchStart", [
    [x - 25, y],
    [x + 25, y],
  ]);
  for (let step = 1; step <= 10; step += 1)
    await dispatchTouch(cdp, "touchMove", [
      [x - 25 - 8 * step, y],
      [x + 25 + 8 * step, y],
    ]);
  await dispatchTouch(cdp, "touchEnd", []);
  await page.waitForFunction(() => visualViewport!.scale > 2);

  const read = await chart.locator(".lf-chart-at").evaluateHandle((ring) => {
    const seen = { shown: false };
    new MutationObserver(() => {
      seen.shown ||= ring.getAttribute("display") !== "none";
    }).observe(ring, { attributes: true, attributeFilter: ["display"] });
    return seen;
  });
  // A finger's place counts from the zoomed window's own corner.
  const { left, width, middle } = await page.evaluate(() => {
    const { offsetLeft, offsetTop, width, height } = visualViewport!;
    const drawing = document.querySelector("#hours svg[role=img]")!;
    const { top, bottom } = drawing.getBoundingClientRect();
    const seen = [Math.max(top - offsetTop, 0), Math.min(bottom - offsetTop, height)];
    return { left: offsetLeft, width, middle: (seen[0]! + seen[1]!) / 2 };
  });
  await dispatchTouch(cdp, "touchStart", [[width * 0.8, middle]]);
  for (let step = 1; step <= 10; step += 1)
    await dispatchTouch(cdp, "touchMove", [[width * (0.8 - 0.06 * step), middle]]);
  await dispatchTouch(cdp, "touchEnd", []);
  await expect
    .poll(() => page.evaluate(() => visualViewport!.offsetLeft))
    .toBeGreaterThan(left + 20);
  expect(await read.evaluate(({ shown }) => shown)).toBe(false);
});

test("a faceted chart says no name of Plot's", async ({ page, serve }) => {
  const split = chartMarkup(
    "split",
    `{ariaLabel: "Minutes by day, 8 sorting and 5 printing", x: {label: "minutes"}, fy: {label: null},
  marks: [Plot.barX([{queue: "sorting", day: "Mon", minutes: 8}, {queue: "printing", day: "Mon", minutes: 5}], {x: "minutes", y: "day", fy: "queue"})]}`,
  );
  await openPage(
    page,
    (await serve(leafPage("split", `<h1 id="t">Minutes</h1>${split}`))).url,
  );
  const bar = page.locator("#split [data-lf-plot=bar] rect").first();
  await expect(bar).toBeVisible();
  await bar.hover();
  await expect(page.locator(PREVIEW)).toBeVisible();
  expect(await said(page)).toEqual(["minutes 8", "day Mon", "sorting"]);
  await expect(page.locator(".lf-visual-action")).toHaveText([
    "Respond to chart",
    "Respond to row labels",
    "Respond to y axis, day",
    "Respond to x axis, minutes",
  ]);
});

test(
  "a finger comments on the point it taps",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(POINTS_PAGE);
    const page = await mobilePage(browser, served.baseUrl);
    const chart = page.locator("#p-line");
    await expect(chart.locator("svg[role=img]")).toBeVisible();
    await (await panelControl(page, "command:select.mode.open")).tap();
    const drawing = await boxOf(chart.locator("svg[role=img]"));
    const {
      at: [x, y],
    } = await datumAt(page, "p-line");
    await page.touchscreen.tap(drawing.x + x, drawing.y + y);
    await expect(page.locator(".lf-response-control")).toBeFocused();
    await page.keyboard.insertText("What happened here?");
    await sending(page, "the comment", () =>
      page
        .locator(".lf-anchored-comment-box")
        .getByRole("button", { name: "Comment", exact: true })
        .tap(),
    );
    expect(await commentAnchors(served)).toEqual([
      expect.objectContaining({ element: "p-line", part: POINT_IDS["p-line"] }),
    ]);
  },
);

test(
  "a finger on a bar selects no other bar's words",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const page = await mobilePage(browser, (await serve(CLIMBS_PAGE)).baseUrl);
    await page.locator("#climbs [data-lf-plot=bar] rect").nth(1).dblclick();
    expect(await selectedText(page)).toBe("");
    await page
      .locator("#climbs [data-lf-plot=text] text", { hasText: "nineteen" })
      .dblclick();
    await expect.poll(() => selectedText(page)).toBe("nineteen");
  },
);

test(
  "a click on a bar lets go of the words selected before it",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await openPage(page, (await serve(CLIMBS_PAGE)).url);
    await page.locator("#t").selectText();
    expect(await selectedText(page)).toBe("Climbs");
    await page.locator("#climbs [data-lf-plot=bar] rect").nth(1).click();
    expect(await selectedText(page)).toBe("");
  },
);

test("a click on a point keeps its preview, and the next point shows its own", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(VALUES_PAGE)).url);
  const chart = page.locator("#hours");
  const preview = page.locator(PREVIEW);
  const details = preview.locator(".lf-preview-detail");
  await expect(chart.locator("svg[role=img]")).toBeVisible();

  await page.mouse.move(...(await column(page, "hours", "w2", 0.2)));
  await page.mouse.move(...(await column(page, "hours", "w2", 0.15)));
  await expect(details).toHaveText(["hours 14", "week w2"]);
  await page.mouse.click(...(await column(page, "hours", "w2", 0.15)));
  await expect(chart).toBeFocused();
  await expect(details).toHaveText(["hours 14", "week w2"]);
  await page.mouse.move(...(await column(page, "hours", "w2", 0.17)));
  await page.mouse.move(0, 0);
  await expect(details).toHaveText(["hours 14", "week w2"]);
  await page.mouse.move(...(await column(page, "hours", "w1", 0.85)));
  await expect(details).toHaveText(["hours 21", "week w1"]);
});

test("a chart says a datum's facts and leaves out what its mark is painted with", async ({
  page,
  serve,
}) => {
  const painted = chartMarkup(
    "painted",
    `{ariaLabel: "Orders by day: Leipzig 47, Rotterdam 18", color: {legend: true}, marks: [
  Plot.barY([{day: "Mon", site: "Leipzig", n: 47}, {day: "Tue", site: "Rotterdam", n: 18}],
    {x: "day", y: "n", fill: (d) => d.site, stroke: () => "#7f1d1d", strokeWidth: (d) => d.site === "Leipzig" ? 2.5 : 1.2, channels: {late: (d) => d.n / 10}})]}`,
  );
  await openPage(
    page,
    (await serve(leafPage("painted", `<h1 id="t">Orders</h1>${painted}`))).url,
  );
  const bar = page.locator("#painted [data-lf-plot=bar] rect").first();
  await expect(bar).toBeVisible();
  await bar.hover();
  await expect(page.locator(PREVIEW)).toBeVisible();
  expect(await said(page)).toEqual(["Leipzig", "late 4.7", "n 47", "day Mon"]);
});

test("a chart's author picks which marks say their values and their words", async ({
  page,
  serve,
}) => {
  const picked = chartMarkup(
    "picked",
    `{ariaLabel: "Hours by week: 21, 18 and 30, the third the release", marks: [
  Plot.lineY([{week: "w1", hours: 21}, {week: "w2", hours: 18}, {week: "w3", hours: 30}], {x: "week", y: "hours"}),
  Plot.dot([{week: "w3", hours: 30}], {x: "week", y: "hours", tip: true, title: (d) => \`Release \${d.week}\\nshipped on time\`})]}`,
  );
  const served = await serve(leafPage("picked", `<h1 id="t">Hours</h1>${picked}`));
  await page.clock.install();
  await openPage(page, served.url);

  const preview = page.locator(PREVIEW);
  await expect(page.locator("#picked svg[role=img]")).toBeVisible();
  await expect(page.locator("#picked title")).toHaveCount(0);
  const dot = await boxOf(page.locator("#picked [data-lf-plot=dot] circle"));
  await page.mouse.move(dot.x + 12, dot.y + 12);
  await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
  await expect(preview).toBeVisible();
  expect(await said(page)).toEqual(["Release w3", "shipped on time"]);

  await page.mouse.move(...(await column(page, "picked", "w1", 0.25)));
  await dwelt(page);
  expect(await said(page)).toEqual(["Release w3", "shipped on time"]);
  await page.mouse.move(2, 2);
  await expect(preview).toBeHidden();
  await expect(page.locator("#picked .lf-chart-at")).toBeHidden();
});

test("a comment takes the point a chart's ring is on", async ({ page, serve }) => {
  const served = await serve(POINTS_PAGE);
  await page.clock.install();
  await openPage(page, served.url);
  await expect(page.locator("#p-bins svg[role=img]")).toBeVisible();

  const quote = page.locator("#lf-anchored-comment-box-quote");
  const preview = page.locator(PREVIEW);

  for (const [chart, index, words, escaped] of [
    ["p-dots", 2, "week 3, sessions 8,412", false],
    ["p-bins", 1, "ms 10\u201320, requests 3", true],
  ] as const) {
    const [x, y] = await shapeMiddle(page, chart, index);
    await aimAt(page, x, y);
    await dwelt(page);
    await expect(preview).toBeVisible();
    if (escaped) {
      await page.keyboard.press("Escape");
      await expect(preview).toBeHidden();
    }
    await page.keyboard.down("Alt");
    if (!escaped) {
      await rendered(page);
      expect(await said(page), chart).toEqual(words.split(", "));
    }
    await expect(page.locator("[data-lf-aimed]")).toHaveCount(1);
    if (chart === "p-bins") {
      await expect(
        page.locator(`#${chart} svg[role=img] ${POINT_SHAPES[chart]}`).nth(index),
      ).toHaveAttribute("data-lf-aimed", /.*/);
    } else {
      await expect(
        page.locator(`#${chart} .lf-chart-marks > [data-lf-aimed]`),
      ).toHaveCount(1);
    }
    await page.mouse.click(x, y);
    await page.keyboard.up("Alt");
    await expect(quote).toHaveText(`\u00a7 chart \u00b7 ${words}`);
    await page.keyboard.type("Why here?");
    await sending(page, `${chart}'s comment`, () => page.keyboard.press("Enter"));
  }

  await page.locator("#before").focus();
  await page.keyboard.press("Tab");
  await expect(page.locator("#p-line")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  expect(await said(page)).toEqual(["frontend", "week 2026-05-11", "hours 21"]);
  await rendered(page);
  await expect(page.locator(".lf-visual-action")).toHaveText([
    "Respond to chart",
    "Respond to y axis, hours",
    "Respond to x axis",
    "Respond to chart",
    "Respond to y axis, sessions",
    "Respond to x axis, week",
    "Respond to chart",
    "Respond to y axis, requests",
    "Respond to x axis, ms",
  ]);
  await page.keyboard.press("c");
  await expect(quote).toHaveText(
    "\u00a7 chart \u00b7 frontend, week 2026-05-11, hours 21",
  );
  await page.keyboard.type("Why did frontend rise?");
  await sending(page, "the line's comment", () => page.keyboard.press("Enter"));

  expect(await commentAnchors(served)).toEqual(
    (["p-dots", "p-bins", "p-line"] as const).map((chart) => ({
      element: chart,
      part: POINT_IDS[chart],
    })),
  );
});

test("Alt takes the point under the pointer while the ring is on another", async ({
  page,
  serve,
}) => {
  const served = await serve(POINTS_PAGE);
  await page.clock.install();
  await openPage(page, served.url);

  for (const [chart, keys, ringed, words] of [
    ["p-dots", ["End"], "week 4", "week 3, sessions 8,412"],
    [
      "p-line",
      ["ArrowRight", "ArrowDown"],
      "week 2026-05-18",
      "frontend, week 2026-05-11, hours 21",
    ],
  ] as const) {
    await test.step(chart, async () => {
      const drawing = page.locator(`#${chart} svg[role=img]`);
      await expect(drawing).toBeVisible();
      const corner = await boxOf(drawing);
      const {
        at: [dx, dy],
      } = await datumAt(page, chart, 2);
      const [x, y] = [corner.x + dx, corner.y + dy];
      await aimAt(page, x, y);
      await page.mouse.click(x, y);
      for (const key of keys) await page.keyboard.press(key);
      await page.keyboard.down("Alt");
      const aim = page.locator(`#${chart} .lf-chart-marks > [data-lf-aimed]`);
      await expect(aim).toHaveCount(1);
      expect(await said(page)).toContain(ringed);
      const box = await boxOf(aim);
      expectNear(box.x + box.width / 2, x, 1.5);
      await page.mouse.click(x, y);
      await page.keyboard.up("Alt");
      await expect(page.locator("#lf-anchored-comment-box-quote")).toHaveText(
        `\u00a7 chart \u00b7 ${words}`,
      );
      await page.keyboard.press("Escape");
      await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();
    });
  }
});

test("a comment box opening on a point shows no other point's tooltip", async ({
  page,
  serve,
}) => {
  const served = await serve(POINTS_PAGE);
  await page.clock.install();
  await openPage(page, served.url);
  await expect(page.locator("#p-dots svg[role=img]")).toBeVisible();

  const field = page.locator(".lf-response-control");
  const [x, y] = await shapeMiddle(page, "p-dots", 2);
  await aimAt(page, x, y);
  await page.mouse.click(x, y);
  await page.keyboard.press("c");
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("#p-dots .lf-chart-at")).toBeVisible();
  await page.keyboard.down("Alt");
  await page.mouse.click(x, y);
  await page.keyboard.up("Alt");
  await expect(field).toBeFocused();
  await dwelt(page);
  expect(await said(page)).toBeNull();
});

test("Alt off a chart's marks takes the whole chart", async ({ page, serve }) => {
  const served = await serve(POINTS_PAGE);
  await page.clock.install();
  await openPage(page, served.url);
  await expect(page.locator("#p-dots svg[role=img]")).toBeVisible();

  const chart = page.locator("#p-dots");
  const [x, y] = await shapeMiddle(page, "p-dots", 2);
  await aimAt(page, x, y);
  await dwelt(page);
  await page.keyboard.down("Alt");
  await expect(chart.locator(".lf-chart-marks > [data-lf-aimed]")).toHaveCount(1);

  await page.mouse.move(x, y + 25);
  await dwelt(page);
  await expect(page.locator("[data-lf-aimed]")).toHaveCount(1);
  await expect(chart).toHaveAttribute("data-lf-aimed", /.*/);
  expect(await said(page)).toEqual(["week 3", "sessions 8,412"]);
  await page.mouse.click(x, y + 25);
  await page.keyboard.up("Alt");
  await expect(page.locator("#lf-anchored-comment-box-quote")).toHaveText(
    "\u00a7 chart \u00b7 Sessions by week, rising from 4,100 to 9,300",
  );
  await page.keyboard.type("Why does it rise?");
  await sending(page, "the chart's comment", () => page.keyboard.press("Enter"));
  expect(await commentAnchors(served)).toEqual([{ element: "p-dots" }]);
});

test("Alt inside a stacked bar takes that bar", async ({ page, serve }) => {
  const stack = `{ariaLabel: "Requests by region, mostly from the low tier", y: {label: "requests"},
  marks: [Plot.barY([{k: "a", s: "low", v: 20}, {k: "a", s: "high", v: 1}, {k: "b", s: "low", v: 5}, {k: "b", s: "high", v: 10}], {x: "k", y: "v", fill: "s"})]}`;
  const served = await serve(leafPage("stacked", chartMarkup("p-stack", stack)));
  await page.clock.install();
  await openPage(page, served.url);

  const bars = page.locator("#p-stack [data-lf-plot=bar] rect");
  await expect(bars).toHaveCount(4);
  const allBars = await bars.all();
  const boxes = await Promise.all(allBars.map((bar) => boxOf(bar)));
  const tallIdx = boxes.reduce(
    (best, b, i) => (b.height > boxes[best]!.height ? i : best),
    0,
  );
  const box = boxes[tallIdx]!;
  await page.mouse.move(box.x + box.width / 2, box.y + 15);
  await dwelt(page);
  await page.keyboard.down("Alt");
  await expect(page.locator("[data-lf-aimed]")).toHaveCount(1);
  await expect(allBars[tallIdx]!).toHaveAttribute("data-lf-aimed", /.*/);
  await page.keyboard.up("Alt");
});

test("Alt takes a chart's axis, legend entry, or text", async ({ page, serve }) => {
  const body = `{ariaLabel: "Hours by week for two teams, both peaking in week 2",
  color: {legend: true}, x: {label: "week"}, y: {label: "hours"},
  marks: [
    Plot.lineY([{week: 1, team: "backend", hours: 12}, {week: 2, team: "backend", hours: 31},
      {week: 1, team: "frontend", hours: 8}, {week: 2, team: "frontend", hours: 21}], {x: "week", y: "hours", stroke: "team"}),
    Plot.text([[1, 30], [1, 25], [1, 20]], {text: ["peak", "dip", "dip"]})]}`;
  const served = await serve(leafPage("chart parts", chartMarkup("p-parts", body)));
  await page.clock.install();
  await openPage(page, served.url);

  const chart = page.locator("#p-parts");
  await expect(chart.locator("svg[role=img]")).toBeVisible();
  await expect(chart.getByRole("img")).toHaveCount(0);
  await rendered(page);
  await expect(page.locator(".lf-visual-action")).toHaveText([
    "Respond to chart",
    "Respond to legend, backend",
    "Respond to legend, frontend",
    "Respond to y axis, hours",
    "Respond to x axis, week",
  ]);

  const quote = page.locator("#lf-anchored-comment-box-quote");
  const axis = await boxOf(chart.locator(".lf-chart-axis").nth(1));
  await page.keyboard.press("s");
  await expect(page.locator(".lf-select-mode-hint[data-lf-hint-code]")).not.toHaveCount(
    0,
  );
  const code = await page.evaluate(
    ({ x, y }) =>
      [
        ...document.querySelectorAll<HTMLElement>(
          ".lf-select-mode-hint[data-lf-hint-code]",
        ),
      ].find((hint) => {
        const b = hint.getBoundingClientRect();
        return Math.abs(b.top - y) < 40 && Math.abs(b.left - x) < 60;
      })?.dataset["lfHintCode"] ?? null,
    axis,
  );
  expect(code).toBeTruthy();
  await page.keyboard.type(code!);
  await expect(quote).toHaveText("\u00a7 chart \u00b7 x axis, week");
  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();

  const aimed = page.locator("[data-lf-aimed]");
  for (const [shown, words, visual] of [
    [
      chart.locator("[data-lf-plot='x-axis tick label'] text").first(),
      "x axis, week",
      "axis:x",
    ],
    [chart.locator("[data-lf-plot=text] text").first(), "peak", "text:peak"],
    [chart.locator("[data-lf-plot='y-axis label'] text"), "hours", "text:hours"],
    [chart.locator('[class$="-swatch"]').nth(1), "legend, frontend", "legend:frontend"],
  ] as const) {
    const b = await boxOf(shown);
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    await page.mouse.move(x, y);
    await dwelt(page);
    await page.keyboard.down("Alt");
    await expect(aimed, visual).toHaveCount(1);
    await page.mouse.click(x, y);
    await page.keyboard.up("Alt");
    await expect(quote).toHaveText(`\u00a7 chart \u00b7 ${words}`);
    await page.keyboard.type("Why?");
    await sending(page, visual, () => page.keyboard.press("Enter"));
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-margin-preview")).toBeHidden();
  }

  const dip = await boxOf(chart.locator("[data-lf-plot=text] text").nth(1));
  await page.mouse.move(dip.x + dip.width / 2, dip.y + dip.height / 2);
  await dwelt(page);
  await page.keyboard.down("Alt");
  await expect(aimed).toHaveCount(1);
  await expect(chart).toHaveAttribute("data-lf-aimed", /.*/);
  await page.keyboard.up("Alt");

  expect(await commentAnchors(served)).toEqual(
    ["axis:x", "text:peak", "text:hours", "legend:frontend"].map((part) => ({
      element: "p-parts",
      part,
    })),
  );
});

test(
  "Alt on an amount printed beside a bar takes the bar",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const body = `((cost) => ({ariaLabel: "Cost of each job", marks: [
      Plot.barX(cost, {x: "gbp", y: "job"}),
      Plot.text(cost, {x: "gbp", y: "job", text: "gbp", dx: 4, textAnchor: "start"})]}))(
      [{job: "drain", gbp: 900}, {job: "plaster", gbp: 420}, {job: "skip", gbp: 420}])`;
    const stack = `{ariaLabel: "Rain by week", marks: [
      Plot.barY([{week: "one", side: "north", mm: 12}, {week: "one", side: "south", mm: 20}],
        {x: "week", y: "mm", fill: "side"}),
      Plot.text([{week: "one", mm: 32}], {x: "week", y: "mm", text: "mm", dy: -8})]}`;
    const served = await serve(
      leafPage(
        "amounts",
        chartMarkup("p-amounts", body) + chartMarkup("p-stack", stack),
      ),
    );
    await openPage(page, served.url);
    const quote = page.locator("#lf-anchored-comment-box-quote");
    for (const [chart, nth, words] of [
      // Two bars have this amount.
      ["p-amounts", 2, "gbp 420, job skip"],
      // The total of a stack is no one bar's.
      ["p-stack", 0, "32"],
    ] as const) {
      const amount = page.locator(`#${chart} [data-lf-plot=text] text`).nth(nth);
      await amount.scrollIntoViewIfNeeded();
      const b = await boxOf(amount);
      const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
      await page.mouse.move(x, y);
      await dwelt(page);
      await page.keyboard.down("Alt");
      await page.mouse.click(x, y);
      await page.keyboard.up("Alt");
      await expect(quote).toHaveText(`\u00a7 chart \u00b7 ${words}`);
      await page.keyboard.press("Escape");
      await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();
    }

    // A click on the amount chooses the bar, as one on the bar does, and `c` takes it.
    const amount = page.locator("#p-amounts [data-lf-plot=text] text").first();
    await amount.scrollIntoViewIfNeeded();
    await amount.click();
    await page.keyboard.press("c");
    await expect(quote).toHaveText("\u00a7 chart \u00b7 gbp 900, job drain");
  },
);

test("c after a click on a point takes that point", async ({ page, serve }) => {
  await openPage(page, (await serve(POINTS_PAGE)).url);
  const quote = page.locator("#lf-anchored-comment-box-quote");
  const press = page.locator(".lf-fp-field .lf-compose-press");

  for (const chart of ["p-dots", "p-bins"] as const) {
    await test.step(chart, async () => {
      await expect(page.locator(`#${chart} svg[role=img]`)).toBeVisible();
      await page.mouse.move(...(await shapeMiddle(page, chart, 0)));
      const [x, y] = await shapeMiddle(page, chart, 1);
      await aimAt(page, x, y);
      await expect(page.locator(PREVIEW)).toBeVisible();
      const words = (await said(page))!.join(", ");
      await page.mouse.click(x, y);
      await expect(page.locator(PREVIEW)).toBeVisible();
      // Clicking a point updates the panel target hint immediately, without an intervening key.
      await expect(press.locator(".lf-compose-press-word")).toHaveText(
        "Comment on chart…",
      );
      await page.keyboard.press("c");
      await expect(quote).toHaveText(`\u00a7 chart \u00b7 ${words}`);
      await page.keyboard.press("Escape");
      await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();

      // Clicking the panel's `Comment on chart… c` hint directly also comments on the clicked point.
      await page.mouse.click(x, y);
      await expect(press.locator(".lf-compose-press-word")).toHaveText(
        "Comment on chart…",
      );
      await press.click();
      await expect(quote).toHaveText(`\u00a7 chart \u00b7 ${words}`);
      await page.keyboard.press("Escape");
      await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();

      // A fresh click on a point also enables `e` on the very first press.
      await page.mouse.click(x, y);
      await expect(press.locator(".lf-compose-press-word")).toHaveText(
        "Comment on chart…",
      );
      await page.keyboard.press("e");
      await expect(
        page.locator('[data-lf-margin-entry-owner="responses"]:visible'),
      ).toHaveCount(6);
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await expect(
        page.locator('[data-lf-margin-entry-owner="responses"]:visible'),
      ).toHaveCount(0);
    });
  }

  await test.step("moving across another point and leaving the chart clears the hint", async () => {
    const [x1, y1] = await shapeMiddle(page, "p-dots", 1);
    const [x0, y0] = await shapeMiddle(page, "p-dots", 0);
    await page.mouse.click(x1, y1);
    await expect(press.locator(".lf-compose-press-word")).toHaveText(
      "Comment on chart…",
    );
    await page.mouse.move(x0, y0);
    await page.mouse.move(2, 2);
    await expect(press).toHaveCount(0);
    await page.keyboard.press("c");
    await expect(page.locator('.lf-fp-field leaf-text[name="comment"]')).toBeFocused();
    // The first Escape goes back to the chart they clicked, and the next lets go of it.
    await page.keyboard.press("Escape");
    await expect(page.locator("#p-dots")).toBeFocused();
    await page.keyboard.press("Escape");
  });

  await test.step("clicking an unmarked chart axis label leaves c on the page", async () => {
    const axis = await boxOf(
      page.locator("#p-dots [data-lf-plot='x-axis tick label'] text").first(),
    );
    await page.mouse.click(axis.x + axis.width / 2, axis.y + axis.height / 2);
    await expect(press).toHaveCount(0);
    await page.keyboard.press("c");
    await expect(page.locator('.lf-fp-field leaf-text[name="comment"]')).toBeFocused();
    await page.keyboard.press("Escape");
  });
});

test("c after Escape takes the whole chart", async ({ page, serve }) => {
  const served = await serve(POINTS_PAGE);
  await page.clock.install();
  await openPage(page, served.url);
  await expect(page.locator("#p-bins svg[role=img]")).toBeVisible();

  const draft = page.locator(".lf-anchored-comment-box-draft");
  const quote = page.locator("#lf-anchored-comment-box-quote");

  await test.step("under a resting pointer after keys and Escape", async () => {
    await page.mouse.move(...(await shapeMiddle(page, "p-dots", 0)));
    await dwelt(page);
    const chart = await focusDots(page);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    expect(await said(page)).toEqual(["week 3", "sessions 8,412"]);
    await page.keyboard.press("Escape");
    await expect(page.locator(PREVIEW)).toBeHidden();
    await expect(chart.locator(".lf-chart-at")).toBeHidden();
    await page.keyboard.press("c");
    await expect(draft).toBeVisible();
    await expect(quote).not.toHaveText(/week/);
    await page.keyboard.press("Escape");
    await expect(draft).toBeHidden();
  });

  await test.step("after a click, keys, and Escape", async () => {
    const chart = page.locator("#p-bins");
    await page.mouse.click(...(await shapeMiddle(page, "p-bins", 0)));
    await page.keyboard.press("ArrowRight");
    await expect(chart.locator(".lf-chart-at")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(chart.locator(".lf-chart-at")).toBeHidden();
    const ringed = await chart.evaluate((n) => n.matches(":focus-visible"));
    await page.keyboard.press("c");
    if (ringed) {
      await expect(draft).toBeVisible();
      await expect(quote).not.toContainText("ms");
    } else {
      // Firefox leaves a clicked chart unringed across ArrowRight; with the point
      // dismissed, nothing is marked on screen so `c` goes to the page.
      await expect(
        page.locator('.lf-fp-field leaf-text[name="comment"]'),
      ).toBeFocused();
    }
  });
});

test("a comment on a chart's point stays on its datum", async ({ page, serve }) => {
  const served = await serve(POINTS_PAGE, {
    events: [...Object.entries(POINT_IDS), ["p-dots", "point:0;x=9;y=1"] as const].map(
      ([chart, part], n) => ({
        kind: "comment",
        id: `on-${n}`,
        author: "user" as const,
        revision: 1,
        text: "Why here?",
        anchor: { element: chart, part },
      }),
    ),
  });
  await openPage(page, served.url);
  await expect(page.locator("#p-bins svg[role=img]")).toBeVisible();

  const indices: Readonly<Record<keyof typeof POINT_IDS, number | null>> = {
    "p-line": null,
    "p-dots": 2,
    "p-bins": 1,
  };
  const standsOnItsDatum = async () => {
    await rendered(page);
    let ringed: DatumReading | undefined;
    for (const chart of Object.keys(POINT_IDS) as (keyof typeof POINT_IDS)[]) {
      const drawn = await datumAt(page, chart, indices[chart]);
      if (chart === "p-bins") {
        expect(drawn.marks).toEqual([]);
        continue;
      }
      expect(drawn.marks, chart).toHaveLength(1);
      const [mark] = drawn.marks;
      expectNear(mark!.at[0], drawn.at[0], 0.5, chart);
      expectNear(mark!.at[1], drawn.at[1], 0.5, chart);
      expectNear(mark!.size[0], 14, 1.5, chart);
      expectNear(mark!.size[1], 14, 1.5, chart);
      ringed = drawn;
    }
    return ringed!;
  };

  const before = await standsOnItsDatum();
  const svg = page.locator("#p-bins svg[role=img]");
  const width = (await svg.getAttribute("width"))!;
  await resized(page, 700, 900);
  await expect(svg).not.toHaveAttribute("width", width);
  expect((await standsOnItsDatum()).at).not.toEqual(before.at);

  await page
    .locator(
      '[data-lf-margin-for="p-dots"] .lf-margin-marker[aria-label$="week 3, sessions 8,412"]',
    )
    .click();
  await expect(page.locator("#p-dots .lf-chart-marks > circle")).toHaveAttribute(
    "data-lf-mark",
    /\bhere\b/,
  );
  await page.locator('[data-lf-margin-for="p-bins"] .lf-margin-marker').click();
  await expect(
    page.locator(`#p-bins svg[role=img] ${POINT_SHAPES["p-bins"]}`).nth(1),
  ).toHaveAttribute("data-lf-mark", /\bhere\b/);
});

test("a comment whose chart has gone is headed by the chart alone", async ({
  page,
  serve,
}) => {
  const served = await serve(POINTS_PAGE);
  const comment = await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "Why here?",
    anchor: { element: "p-dots", part: POINT_IDS["p-dots"] },
  });
  await openPage(page, served.baseUrl);
  const head = (await openPanelThread(page, comment.id)).locator(".lf-quote-label");
  await expect(head).toHaveText("\u00a7 chart \u00b7 week 3, sessions 8,412");
  await served.publish(
    2,
    leafPage("chart points", '<h1 id="t">Points</h1>'),
    "Dropped the charts",
  );
  await waitForRevision(page, 2);
  await expect(head).toHaveText("Not on the page now \u00b7 \u00a7 chart");
});

test("a comment whose bar has left its chart is headed by what the user saw", async ({
  page,
  serve,
}) => {
  const sums = (rows: string) =>
    leafPage(
      "chart points",
      chartMarkup(
        "sums",
        `{ariaLabel: "Sales by day", marks: [Plot.barY([${rows}], {x: "day", y: "sum", title: (d) => \`\${d.day}\\n$\${d.sum}\`})]}`,
      ),
    );
  const sunday = '{day: "Sun", sum: 640}';
  const served = await serve(sums(`{day: "Sat", sum: 910}, ${sunday}`));
  await openPage(page, served.baseUrl);
  const bar = page.locator("#sums svg[role=img] [data-lf-plot=bar] rect").first();
  await bar.click({ modifiers: ["Alt"] });
  await page.keyboard.type("Why so high?");
  await page.keyboard.press("Enter");
  const card = page.locator(".lf-margin-preview");
  await expect(card).toContainText("Why so high?");
  await page.keyboard.press("Escape");
  await served.publish(2, sums(sunday), "Dropped Saturday");
  await waitForRevision(page, 2);
  const marker = page.locator(".lf-margin-marker");
  await expect(marker).toHaveAttribute("aria-label", /chart \u00b7 Sat, \$910$/);
  await marker.click();
  await expect(card.locator(".lf-quote-label")).toHaveText(
    "\u00a7 chart \u00b7 Sat, $910",
  );
});

test("a comment on a point in a shut tab stands on its chart until it draws", async ({
  page,
  serve,
}) => {
  const dots = chartMarkup("p-dots", POINT_CHARTS["p-dots"]!);
  const served = await serve(
    leafPage(
      "a chart in a tab",
      '<h1 id="t">Tabs</h1><lf-tabs id="views"><lf-tab id="words" label="Words"><p id="w">Words first.</p></lf-tab>' +
        `<lf-tab id="numbers" label="Numbers">${dots}</lf-tab></lf-tabs>`,
    ),
    {
      events: [
        {
          kind: "comment",
          id: "on-dot",
          author: "user",
          revision: 1,
          text: "Why week 3?",
          anchor: { element: "p-dots", part: POINT_IDS["p-dots"] },
        },
      ],
    },
  );
  await openPage(page, served.url);
  await expect(page.locator('[data-lf-margin-for="p-dots"]')).toBeAttached();
  await expect(page.locator("#p-dots svg[role=img]")).toHaveCount(0);
  await page.keyboard.press("t");
  await expect(page.locator("#p-dots .lf-chart-marks > circle")).toHaveAttribute(
    "data-lf-mark",
    /\bhere\b/,
  );
  const drawn = await datumAt(page, "p-dots", 2);
  expect(drawn.marks).toHaveLength(1);
  expectNear(drawn.marks[0]!.at[0], drawn.at[0], 0.5);
  expectNear(drawn.marks[0]!.at[1], drawn.at[1], 0.5);
});

test("going to a point in a shut tab lands there at once", async ({ page, serve }) => {
  const dots = chartMarkup("p-dots", POINT_CHARTS["p-dots"]!);
  const served = await serve(
    leafPage(
      "a chart behind a long tab",
      '<h1 id="t">Tabs</h1><div style="height: 1200px"></div><section>' +
        '<lf-tabs id="views"><lf-tab id="words" label="Words"><div style="height: 6000px"></div></lf-tab>' +
        `<lf-tab id="numbers" label="Numbers">${dots}</lf-tab></lf-tabs></section><div style="height: 3000px"></div>`,
    ),
    {
      events: [
        {
          kind: "comment",
          id: "on-dot",
          author: "user",
          revision: 1,
          text: "Why week 3?",
          anchor: { element: "p-dots", part: POINT_IDS["p-dots"] },
        },
      ],
    },
  );
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => scrollTo(0, 4000));
  await scrollSettled(page);
  await page.evaluate(() => {
    const win = window as ChartsWindow;
    win.shownAt = [];
    const numbers = document.getElementById("numbers")!;
    const record = () => {
      if (numbers.checkVisibility()) win.shownAt!.push(scrollY);
      win.recording = requestAnimationFrame(record);
    };
    addEventListener("keydown", () => requestAnimationFrame(record), {
      capture: true,
      once: true,
    });
  });
  await page.keyboard.press("t");
  await expect(page.locator("#p-dots .lf-chart-marks > circle")).toHaveAttribute(
    "data-lf-mark",
    /\bhere\b/,
  );
  await scrollSettled(page);
  const landed = await page.evaluate(() => scrollY);
  const shown = await page.evaluate(() => {
    const win = window as ChartsWindow;
    if (win.recording !== undefined) cancelAnimationFrame(win.recording);
    return win.shownAt!;
  });
  expect(4000 - landed).toBeGreaterThan(1000);
  const moves = shown.slice(1).filter((at, i) => at !== shown[i]);
  expect(moves.length === 0 || (moves.length === 1 && moves[0] === landed)).toBe(true);
});

test("c on a chart tracks the keys' point, names its thread in ?, and hands focus back", async ({
  page,
  serve,
}) => {
  const served = await serveSeededPoints(serve, {
    element: "p-dots",
    part: POINT_IDS["p-dots"],
  });
  await openPage(page, served.url);
  await expect(page.locator("#p-bins svg[role=img]")).toBeVisible();

  const chart = await focusDots(page);
  const draft = page.locator(".lf-anchored-comment-box-draft");
  const quote = page.locator("#lf-anchored-comment-box-quote");

  await test.step("c's title names the thread while keys stand on its point", async () => {
    for (const [week, onThread] of [
      ["week 2", false],
      ["week 3", true],
      ["week 4", false],
    ] as const) {
      await page.keyboard.press("ArrowRight");
      expect((await said(page))?.[0]).toBe(week);
      await widgetsCharts.waitFor("commentTitleNamesThread", page, [onThread]);
    }
    await page.keyboard.press("Home");
    expect((await said(page))?.[0]).toBe("week 1");
  });

  await test.step("c takes the keys' point, writes where its title says, and hands focus back", async () => {
    await page.keyboard.press("ArrowRight");
    expect(await said(page)).toEqual(["week 2", "sessions 5,200"]);
    await widgetsCharts.waitFor("commentTitleNamesThread", page, [false]);
    await page.keyboard.press("c");
    await expect(draft).toBeVisible();
    await expect(quote).toHaveText("\u00a7 chart \u00b7 week 2, sessions 5,200");
    await page.keyboard.press("Escape");
    await expect(draft).toBeHidden();
    await expect(chart).toBeFocused();
    await expect(chart.locator(".lf-chart-at")).toBeVisible();
    await expect(page.locator(PREVIEW)).toHaveCount(0);

    await page.keyboard.press("ArrowLeft");
    expect(await said(page)).toEqual(["week 1", "sessions 4,100"]);
    await page.keyboard.press("Escape");
    await expect(page.locator(PREVIEW)).toBeHidden();
    await expect(chart.locator(".lf-chart-at")).toBeHidden();
    await page.keyboard.press("c");
    await expect(draft).toBeVisible();
    await expect(quote).not.toHaveText(/week/);
    await page.keyboard.press("Escape");
    await expect(chart).toBeFocused();

    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    expect(await said(page)).toEqual(["week 3", "sessions 8,412"]);
    await widgetsCharts.waitFor("commentTitleNamesThread", page, [true]);
    await page.keyboard.press("c");
    await expect(
      page.locator(".lf-page-thread .lf-thread-reply leaf-text"),
    ).toBeFocused();
    await expect(draft).toBeHidden();
  });
});

test("leaving a pointed comment hands focus to its point", async ({ page, serve }) => {
  await openPage(page, (await serve(POINTS_PAGE)).url);
  await expect(page.locator("#p-dots svg[role=img]")).toBeVisible();
  const chart = page.locator("#p-dots");
  const [x, y] = await shapeMiddle(page, "p-dots", 2);
  await aimAt(page, x, y);
  await page.keyboard.down("Alt");
  await page.mouse.click(x, y);
  await page.keyboard.up("Alt");
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
  await page.mouse.move(2, 2);
  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();
  await expect(chart).toBeFocused();
  await expectStandsOnWeekThree(page);
});

test(
  "a link to a chart's point puts the reader on it",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      POINTS_PAGE.replace(
        '<button id="before">Before</button>',
        `<a id="to-point" href="#p-dots:${POINT_IDS["p-dots"]}">Week 3</a>`,
      ),
    );
    await openPage(page, served.url);
    await expect(page.locator("#p-dots svg[role=img]")).toBeVisible();
    const chart = page.locator("#p-dots");
    // A reader says the description focus finds, and would say a later change to it again.
    const heard = await chart.evaluateHandle((el) => {
      const said: (string | null)[] = [];
      const say = () => {
        const words = el.getAttribute("aria-description");
        if (el.matches(":focus") && words !== said.at(-1)) said.push(words);
      };
      el.addEventListener("focus", say);
      new MutationObserver(say).observe(el, { attributeFilter: ["aria-description"] });
      return said;
    });
    await page.locator("#to-point").focus();
    await page.keyboard.press("Enter");
    await expect(chart).toBeFocused();
    await expectStandsOnWeekThree(page);
    await rendered(page);
    expect(await heard.jsonValue()).toEqual([
      expect.stringMatching(/^week 3, .*Point 3 of 4\./),
    ]);
  },
);

test(
  "a revision under a listener on a chart says their point's new value and count",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const weeks = (hours: readonly number[]) =>
      leafPage(
        "hours",
        `<h1 id="t">Hours</h1>${chartMarkup(
          "weeks",
          `{ariaLabel: "Hours by week", marks: [Plot.barY(${JSON.stringify(
            hours.map((spent, i) => ({ week: `w${i + 1}`, spent })),
          )}, {x: "week", y: "spent"})]}`,
        )}`,
      );
    const served = await serve(weeks([4, 7]));
    await openPage(page, served.baseUrl);
    const chart = page.locator("#weeks");
    await expect(chart.locator("svg[role=img]")).toBeVisible();
    await chart.focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await served.publish(2, weeks([4, 9, 5]), "a third week");
    await expect(chart).toHaveAccessibleDescription(/spent 9, .*Point 2 of 3\./);
    await expect(chart).toBeFocused();
  },
);

test(
  "a link to another point moves a focused chart's reading to it",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    await openPage(page, (await serve(POINTS_PAGE)).url);
    await expect(page.locator("#p-dots svg[role=img]")).toBeVisible();
    const chart = await focusDots(page);
    await page.keyboard.press("ArrowRight");
    expect(await said(page)).toEqual(["week 2", "sessions 5,200"]);
    await page.evaluate((hash: string) => {
      location.hash = hash;
    }, `#p-dots:${POINT_IDS["p-dots"]}`);
    await expect(page).toHaveURL(/#p-dots:/);
    await expect(chart).toBeFocused();
    await expectStandsOnWeekThree(page);
    await expect(chart).toHaveAccessibleDescription(/^week 3, /);
  },
);

test("c on a commented point continues its thread beside one on the chart", async ({
  page,
  serve,
}) => {
  const served = await serveSeededPoints(
    serve,
    { element: "p-dots" },
    { element: "p-dots", part: POINT_IDS["p-dots"] },
  );
  await openPage(page, served.url);
  await expect(page.locator("#p-bins svg[role=img]")).toBeVisible();
  await focusDots(page);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  expect((await said(page))?.[0]).toBe("week 3");
  await page.keyboard.press("c");
  await expect(
    page
      .locator(".lf-page-thread", { hasText: "Seeded 1" })
      .locator(".lf-thread-reply leaf-text"),
  ).toBeFocused();
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();
});

test("c as focus arrives takes the point the chart settles on", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(POINTS_PAGE)).url);
  await expect(page.locator("#p-bins svg[role=img]")).toBeVisible();
  await focusDots(page);
  await expect(page.locator(`${PREVIEW} .lf-preview-word`)).toHaveText("week 1");
  await page.keyboard.press("c");
  await expect(page.locator("#lf-anchored-comment-box-quote")).toHaveText(
    "\u00a7 chart \u00b7 week 1, sessions 4,100",
  );
});

test("Escape from a point's card goes back to the point", async ({ page, serve }) => {
  const served = await serve(POINTS_PAGE);
  await page.clock.install();
  await openPage(page, served.url);
  await expect(page.locator("#p-line svg[role=img]")).toBeVisible();

  const chart = page.locator("#p-line");
  const ring = chart.locator(".lf-chart-at");
  await page.locator("#before").focus();
  await page.keyboard.press("Tab");
  await expect(chart).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(PREVIEW)).toContainText("hours 26");
  await page.keyboard.press("c");
  await page.keyboard.type("Why did backend fall?");
  await sending(page, "the line's comment", () => page.keyboard.press("Enter"));
  await page.keyboard.press("Escape");
  await expect(chart).toBeFocused();
  await expect(ring).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(PREVIEW)).toContainText("hours 12");
  await page.keyboard.press("Escape");
  await expect(ring).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(chart).not.toBeFocused();
  await expect(chart.locator("[data-lf-aimed]")).toHaveCount(0);
});

test("categorical charts default to Leaf series tokens without affecting other scales", async ({
  page,
  serve,
}) => {
  const source = leafPage(
    "Chart color defaults",
    "<h1>Chart color defaults</h1>" +
      chartMarkup(
        "cat",
        `{ariaLabel: "Default categorical series", color: {legend: true}, marks: [Plot.barY([{k: "alpha", v: 10}, {k: "beta", v: 20}, {k: "gamma", v: 15}], {x: "k", y: "v", fill: "k"})]}`,
        'data-height="200"',
      ) +
      chartMarkup(
        "cont",
        `{ariaLabel: "Continuous linear color scale", color: {type: "linear"}, marks: [Plot.dot([{x: 1, y: 1, z: 0}, {x: 2, y: 2, z: 50}, {x: 3, y: 3, z: 100}], {x: "x", y: "y", fill: "z", r: 6})]}`,
        'data-height="200"',
      ) +
      chartMarkup(
        "ord",
        `{ariaLabel: "Explicit ordinal color scale", color: {type: "ordinal"}, marks: [Plot.barY([{k: "low", v: 1}, {k: "mid", v: 2}, {k: "high", v: 3}], {x: "k", y: "v", fill: "k"})]}`,
        'data-height="200"',
      ) +
      chartMarkup(
        "explicit",
        `{ariaLabel: "Explicit observable10 scheme", color: {scheme: "observable10"}, marks: [Plot.barY([{k: "alpha", v: 10}], {x: "k", y: "v", fill: "k"})]}`,
        'data-height="200"',
      ) +
      chartMarkup(
        "many",
        `{ariaLabel: "Seven categorical series", marks: [Plot.barY(["a", "b", "c", "d", "e", "f", "g"].map((k, i) => ({k, v: i + 1})), {x: "k", y: "v", fill: "k"})]}`,
        'data-height="200"',
      ),
  );
  await openPage(page, (await serve(source)).url);
  for (const id of ["cat", "cont", "ord", "explicit", "many"]) {
    await expect(page.locator(`#${id} svg[role=img]`)).toBeVisible();
  }

  const readFills = () =>
    page.evaluate(() => {
      const probe = document.createElement("span");
      document.body.append(probe);
      const series = [1, 2, 3].map((n) => {
        probe.style.color = `var(--lf-series-${n})`;
        return getComputedStyle(probe).color;
      });
      probe.remove();
      const bars = (id: string) =>
        [...document.querySelectorAll(`#${id} [data-lf-plot="bar"] rect`)].map((r) => ({
          attr: r.getAttribute("fill"),
          computed: getComputedStyle(r).fill,
        }));
      return {
        series,
        cat: bars("cat"),
        ord: bars("ord"),
        explicit: bars("explicit"),
        many: bars("many"),
        dots: [...document.querySelectorAll('#cont [data-lf-plot="dot"] circle')].map(
          (c) => getComputedStyle(c).fill,
        ),
        swatches: [...document.querySelectorAll('#cat [class$="-swatch"] svg')].map(
          (svg) => getComputedStyle(svg).fill,
        ),
      };
    });

  const light = await readFills();
  expect(light.cat.map((b) => b.attr)).toEqual([
    "var(--lf-series-1)",
    "var(--lf-series-2)",
    "var(--lf-series-3)",
  ]);
  expect(light.cat.map((b) => b.computed)).toEqual(light.series);
  expect(light.swatches).toEqual(light.series);
  expect(new Set(light.many.map((b) => b.computed)).size).toBe(7);
  expect(new Set(light.dots).size).toBe(3);
  expect(light.dots.every((c) => c.startsWith("rgb"))).toBe(true);
  expect(light.ord.every((b) => !(b.attr ?? "").includes("var("))).toBe(true);
  expect(light.explicit.every((b) => !(b.attr ?? "").includes("var("))).toBe(true);
  expect(light.explicit[0]!.computed).not.toBe(light.series[0]);

  await page.emulateMedia({ colorScheme: "dark" });
  const dark = await readFills();
  expect(dark.series).not.toEqual(light.series);
  expect(dark.cat.map((b) => b.computed)).toEqual(dark.series);
  expect(dark.swatches).toEqual(dark.series);
});

test(
  "horizontal axis labels clear ticks",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const source = leafPage(
      "Chart axis clearance",
      `<h1>Chart axis clearance</h1>
<lf-chart id="bar" data-height="200"><script type="text/plain">
{ariaLabel: "Share of runs passed by suite", marginLeft: 150, x: {domain: [0, 1], grid: true, label: "share of runs passed", tickFormat: "%"}, y: {label: null}, marks: [Plot.barX([{suite: "Alpha", s: 1}, {suite: "Beta", s: 0.67}], {x: "s", y: "suite"})]}
</script></lf-chart>
<lf-chart id="top" data-height="200"><script type="text/plain">
{ariaLabel: "Top axis score", x: {axis: "top", domain: [0, 100], label: "Score (%)", grid: true}, y: {label: null}, marks: [Plot.line([{x: 0, y: 0}, {x: 100, y: 10}], {x: "x", y: "y"})]}
</script></lf-chart>
<lf-chart id="fx" data-height="220"><script type="text/plain">
{ariaLabel: "Faceted pass rate", fx: {label: "Group"}, x: {domain: [0, 100], label: "Pass rate (%)"}, y: {label: null}, marks: [Plot.frame(), Plot.dot([{g: "Alpha", x: 50, y: 1}, {g: "Beta", x: 75, y: 1}, {g: "Gamma", x: 100, y: 1}], {fx: "g", x: "x", y: "y"})]}
</script></lf-chart>
<lf-chart id="dates" data-height="220"><script type="text/plain">
{ariaLabel: "Runs by day", x: {type: "utc", ticks: ["2026-01-01", "2026-02-01", "2026-03-01"], label: "day"}, marks: [Plot.lineY([{d: "2026-01-01", n: 3}, {d: "2026-03-01", n: 5}], {x: "d", y: "n"})]}
</script></lf-chart>`,
      { layout: null },
    );
    await openPage(page, (await serve(source)).url);
    for (const id of ["bar", "top", "fx", "dates"]) {
      await expect(page.locator(`#${id} svg[role=img]`)).toBeVisible();
    }

    expect(
      await evaluateProbe<Record<string, unknown>[]>(page, "coveredWords"),
    ).toEqual([]);
    const axes = await page.evaluate(() => {
      const box = (text: Element) => {
        const r = document.createRange();
        r.selectNodeContents(text.firstChild!);
        return r.getClientRects()[0]!;
      };
      const clearance = (id: string, scale: string, side: "top" | "bottom") => {
        const svg = document.querySelector(`#${id} svg[role=img]`)!;
        const lb = box(svg.querySelector(`[data-lf-plot="${scale}-axis label"] text`)!);
        const overlappingX = [
          ...svg.querySelectorAll(`[data-lf-plot="${scale}-axis tick label"] text`),
        ]
          .map(box)
          .filter(
            (tb) => Math.min(tb.right, lb.right) - Math.max(tb.left, lb.left) > 2,
          );
        const gaps = overlappingX.map((tb) =>
          side === "top" ? tb.top - lb.bottom : lb.top - tb.bottom,
        );
        return {
          shared: overlappingX.length,
          minGap: gaps.length ? Math.min(...gaps) : null,
        };
      };
      return {
        bar: clearance("bar", "x", "bottom"),
        top: clearance("top", "x", "top"),
        fx_x: clearance("fx", "x", "bottom"),
        fx_fx: clearance("fx", "fx", "top"),
      };
    });
    for (const [name, axis] of Object.entries(axes)) {
      expect(axis.shared, name).toBeGreaterThanOrEqual(1);
      expect(axis.minGap!, name).toBeGreaterThan(0);
    }
  },
);

test(
  "alert-review charts keep hour ticks clear of each other under zoom",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const served = await serve.authored("alert-review");

    await page.setViewportSize({ width: 274, height: 538 });
    await openPage(page, served.url);
    await expect(page.locator("#ar-canary-hours svg[role=img]")).toBeVisible();
    const ticks = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          '#ar-canary-hours svg[role=img] [data-lf-plot="x-axis tick label"] text',
        ),
      ]
        .map((el) => {
          const r = el.getBoundingClientRect();
          return {
            text: (el.textContent ?? "").trim(),
            left: r.left,
            right: r.right,
          };
        })
        .sort((a, b) => a.left - b.left),
    );
    expect(ticks.length).toBeGreaterThanOrEqual(3);
    for (let i = 0; i + 1 < ticks.length; i += 1) {
      expect(
        ticks[i]!.right,
        `${ticks[i]!.text} overlaps ${ticks[i + 1]!.text}`,
      ).toBeLessThan(ticks[i + 1]!.left);
    }
  },
);

test("a pointer on a mark its offsets moved reads it where Plot draws it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "moved marks",
      chartMarkup(
        "moved",
        `{ariaLabel: "moved", x: {domain: [0, 10]}, y: {domain: [0, 10]}, marks: [Plot.dot(
          [{id: "p", x: 2, y: 2}, {id: "q", x: 5, y: 3}, {id: "r", x: 7, y: 6}],
          {x: "x", y: "y", dx: 40, dy: -24, r: 6, title: "id"})]}`,
        'data-height="200"',
      ),
    ),
  );
  await openPage(page, served.url);
  const chart = page.locator("#moved");
  const ring = chart.locator(".lf-chart-at circle");
  await expect(chart.locator("[data-lf-plot=dot] circle")).toHaveCount(3);
  for (const [n, name] of ["p", "q", "r"].entries()) {
    const [x, y] = await center(chart.locator("[data-lf-plot=dot] circle").nth(n));
    await page.mouse.move(x + 3, y + 3);
    await page.mouse.move(x, y);
    await expect(page.locator(`${PREVIEW} .lf-preview-word`)).toHaveText(name);
    const [ringX, ringY] = await center(ring);
    expectNear(ringX, x, 1.5, name);
    expectNear(ringY, y, 1.5, name);
  }
});

test.describe("merge film inspection", () => {
  test.use({ watchShifts: true });

  test("merge film inspection has touch and keyboard routes", async ({
    browser,
    serve,
  }) => {
    const served = await serve.authored("wt-merge");
    const context = await browser.newContext({
      viewport: { width: 320, height: 844 },
      hasTouch: true,
    });
    const page = await openPage(await context.newPage(), served.baseUrl);
    const film = page.locator("lf-merge-film");
    const inspector = film.locator(".film-inspect");
    const inspectNext = film.getByRole("button", { name: "Inspect next element" });
    const graph = film.locator("svg:visible");
    const commits = graph.locator('g[data-label^="commit "]');
    const first = commits.first();
    const last = commits.last();
    const labels = [
      await first.getAttribute("data-label"),
      await last.getAttribute("data-label"),
    ] as const;
    expect(labels[0]).not.toBe(labels[1]);

    // Read at the frame after the click, which the click's result has to reach
    // (AGENTS.md, "Responsiveness"), before later provider work can turn an initially
    // empty response into an eventual success. A read in the click itself would see
    // nothing in Firefox: Playwright's Firefox dispatches a tap's events from its own
    // script, so the handlers' microtasks run only once the whole tap has dispatched.
    await inspectNext.evaluate((button) => {
      button.addEventListener(
        "click",
        () => {
          requestAnimationFrame(() => {
            const box = button
              .closest("lf-merge-film")!
              .querySelector<HTMLElement>(".film-inspect")!;
            (window as ChartsWindow).firstInspection = {
              hidden: box.hidden === true,
              title: box.querySelector("strong")!.textContent,
            };
          });
        },
        { once: true },
      );
    });
    await inspectNext.scrollIntoViewIfNeeded();
    const inspectionTop = (await boxOf(inspectNext)).y;
    await inspectNext.tap();
    expectNear((await boxOf(inspectNext)).y, inspectionTop, 1);
    await page.waitForFunction(
      () => (window as ChartsWindow).firstInspection !== undefined,
    );
    expect(await page.evaluate(() => (window as ChartsWindow).firstInspection)).toEqual(
      { hidden: false, title: labels[0] },
    );

    await inspectNext.press("Escape");
    await expect(inspector).toBeHidden();
    for (const [part, label] of [
      [first, labels[0]!],
      [last, labels[1]!],
    ] as const) {
      await part.locator("circle").tap();
      await expect(inspector).toBeVisible();
      await expect(inspector.locator("strong")).toHaveText(label);
      await expect(inspector.locator("span")).toHaveText(
        (await part.getAttribute("data-info"))!,
      );
      await expect(film.locator(".film-play")).toHaveText("Play");
    }
    await graph.tap({ position: { x: 3, y: 3 } });
    await expect(inspector).toBeHidden();
    await inspectNext.tap();
    await expect(inspector).toBeVisible();
    await expect(inspector.locator("strong")).toHaveText(labels[0]!);
    expect((await boxOf(inspectNext)).height).toBeGreaterThanOrEqual(44);

    // Cycling to worktree details keeps both the reader and the cycle control in view.
    for (let i = 0; i < 9; i += 1) await inspectNext.tap();
    await expect(inspector.locator("strong")).toHaveText("worktree ~/repo.feature");
    const details = await boxOf(inspector);
    expect(details.y).toBeGreaterThanOrEqual(0);
    const readingBottom = await widgetsCharts.call("shownFoot", page);
    expect(details.y + details.height).toBeLessThanOrEqual(readingBottom);
    expect((await boxOf(inspectNext)).y).toBeGreaterThanOrEqual(0);

    const play = film.locator(".film-play");
    await play.focus();
    const playTop = (await boxOf(play)).y;
    await play.press("i");
    expectNear((await boxOf(play)).y, playTop, 1);
    await expect(inspector).toBeVisible();
    await play.press("Escape");
    await expect(inspector).toBeHidden();
    await play.press("i");
    await expect(inspector).toBeVisible();

    const scrub = film.getByRole("slider", { name: "Film position" });
    await scrub.focus();
    await scrub.press("End");
    await expect(inspector).toBeHidden();
    await expect(play).toHaveText("Replay");
    expect(Number(await scrub.inputValue())).toBeCloseTo(
      Number(await scrub.getAttribute("max")),
      5,
    );
    await scrub.press("Home");
    await expect(scrub).toHaveValue("0");
    await expect(play).toHaveText("Play");

    await play.focus();
    await play.press("ArrowRight");
    await play.press("i");
    await expect(inspector).toBeVisible();
    await play.press("ArrowRight");
    await expect(inspector).toBeHidden();
    await play.press("i");
    await expect(inspector).toBeVisible();
    await film.locator(".film-settings summary").tap();
    await film.getByLabel("--no-squash", { exact: true }).check();
    await expect(inspector).toBeHidden();
  });
});
