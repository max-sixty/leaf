/** Browser-gate, arrival, layout, and layer integration specs. */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as MarginRefresh from "../../in_page/margin_refresh.ts";
import type * as RenderCheck from "../../in_page/render_check.ts";
import type * as RestoreCases from "../../in_page/restore_cases.ts";
import { openDevtools, openQuestions } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { EXAMPLE_PACKAGES, leafPage, LONG_PAGE } from "../harness/serve.ts";
import { REPO_ROOT } from "../harness/session.ts";
import {
  marginsLaidOut,
  openPage,
  panelSettled,
  rendered,
  resized,
  rootOverflow,
  waitUntilReady,
} from "../harness/waits.ts";
import { ignoringResizeNotices, takeBrowserErrors } from "../harness/watches.ts";
import {
  EXPECTED_STALL_MS,
  names,
  renderRevision,
  serveAuthoredFixture,
  startNearWorkProbe,
  waitUntilReadyProbe,
  WIDE_TABLE_PAGE,
} from "./check/helpers.ts";
import {
  adoptedSheetFindings,
  arrivalFindings,
  atRest,
  type CdpAnimationStartedEvent,
  hasOpenThread,
  motions,
  movedAt,
  openViewsHolding,
  plantQuietWord,
  pressablePaperFindings,
  readerState,
  RESIZE_PATH,
  shortAimFindings,
  shortAimFindingsInEveryTab,
  stillPage,
  surfaceFindings,
  withChromiumMetrics,
} from "./check/readings.ts";
import { anchoredComment, INLINE_PAGE, pageAtRest } from "./navigation/helpers.ts";

test.use({ watchShifts: false });

const marginRefresh = inPage<typeof MarginRefresh>("tests/in_page/margin_refresh.js");
const renderCheck = inPage<typeof RenderCheck>("tests/in_page/render_check.js");
const restoreCases = inPage<typeof RestoreCases>("tests/in_page/restore_cases.js");

const WIDGET_FIXTURES_DIR = path.join(REPO_ROOT, "tests", "fixtures", "widgets");

function readWidgetFixture(filename: string): string {
  return fs.readFileSync(path.join(WIDGET_FIXTURES_DIR, filename), "utf8");
}

function wrapperDeclaration(tag: string, upgrade = true): Record<string, unknown> {
  const name = tag.replace(/^lf-/, "");
  return {
    description:
      `A dedicated block for ${name.replaceAll("-", " ")} content. Use it to keep ` +
      "one technical point with its supporting evidence or rationale. Give the block a stable id.",
    attributes: {
      type: "object",
      properties: {},
      required: ["id"],
      additionalProperties: false,
    },
    ...(upgrade ? { verbatim: true } : {}),
    example: `<${tag} id="${name}"><p>The retry budget is three attempts before manual review.</p></${tag}>`,
    content: "markup",
  };
}

function writeLayerPackage(
  packageDir: string,
  registry: Readonly<Record<string, unknown>>,
  widgets: Readonly<Record<string, string>>,
  styledTags: readonly string[] = [],
): string {
  fs.mkdirSync(packageDir, { recursive: true });
  fs.writeFileSync(
    path.join(packageDir, "registry.json"),
    JSON.stringify(registry, null, 2),
    "utf8",
  );
  if (styledTags.length > 0) {
    const css = styledTags
      .map(
        (tag) =>
          `\n${tag} {\n` +
          "  display: block;\n" +
          "  margin: var(--lf-sp-3) 0;\n" +
          "  padding: var(--lf-sp-3);\n" +
          "  border: 1px solid var(--lf-rule);\n" +
          "  border-radius: var(--lf-r);\n" +
          "  background: var(--lf-card);\n" +
          "  --lf-block-frame: 1;\n" +
          "}\n",
      )
      .join("");
    fs.writeFileSync(path.join(packageDir, "defaults.css"), css, "utf8");
  }
  const widgetsDir = path.join(packageDir, "widgets");
  for (const [filename, source] of Object.entries(widgets)) {
    fs.mkdirSync(widgetsDir, { recursive: true });
    fs.writeFileSync(path.join(widgetsDir, filename), source, "utf8");
  }
  return packageDir;
}

const CUSTOM_WIDGET_PAGE = leafPage(
  "custom widget",
  `
<h1 id="title">Project vocabulary</h1>
<lf-callout id="custom-note">
  <strong>Heads up</strong> This widget came from the project layer.
</lf-callout>
`,
);

const BOUNDED_WORKSPACE_PAGE = leafPage(
  "bounded workspace gate",
  `
  <header><h1>Queue</h1></header>
  <div id="gate-split">
    <lf-pane id="gate-list" label="Items"><div><p>First</p><div style="height:900px"></div><p>Last</p></div></lf-pane>
    <lf-pane id="gate-detail" label="Detail"><div><p>Subject</p><div style="height:900px"></div><button>Finish</button></div></lf-pane>
  </div>
  <footer>End of queue</footer>
`,
  {
    head: "<style>#gate-split { display: grid; grid-template-columns: 1fr 1fr; }</style>",
    layout: "workspace",
  },
);

const DRAWN_LABELS_PAGE = leafPage(
  "drawn labels",
  `
<h1>Rollout</h1>
<figure id="squeezed">
  <svg class="lf-drawing" viewBox="0 0 1600 120" role="img" aria-label="Rollout stages">
    <text x="20" y="40">canary</text>
    <text x="560" y="40">region</text>
    <text x="1100" y="40">global</text>
  </svg>
</figure>
<figure id="large">
  <svg class="lf-drawing" viewBox="0 0 1600 120" role="img" aria-label="Rollout headline">
    <text x="20" y="60" font-size="28">canary</text>
    <text x="1100" y="60" font-size="28">global</text>
  </svg>
</figure>
<figure id="natural">
  <svg class="lf-drawing" width="200" viewBox="0 0 200 40" role="img" aria-label="Step one">
    <circle class="mark" cx="20" cy="20" r="7" />
    <text class="glyph" style="font-size: 9px" x="20" y="20">1</text>
    <text class="small" x="40" y="24">note</text>
  </svg>
</figure>
<figure id="undrawn">
  <svg class="lf-drawing" viewBox="0 0 1600 120" role="img" aria-label="Rollout key">
    <defs><text x="20" y="40">draft</text></defs>
    <rect class="mark" x="20" y="60" width="200" height="40" />
    <text x="20" y="40"><tspan display="none">paused</tspan></text>
  </svg>
</figure>
`,
);

const TYPED_PARTS_PAGE = leafPage(
  "typed diagram parts",
  `
<h1 id="t">One runner</h1>
<lf-diagram id="life"><pre>
stateDiagram-v2
  [*] --&gt; Queued
  Queued --&gt; Working
  state Working {
    Fetch --&gt; Build
  }
  Working --&gt; Done
</pre></lf-diagram>
<lf-diagram id="shape"><pre>
erDiagram
  RUNNER {
    string id PK
    string name
  }
  RUNNER ||--o{ JOB : runs
</pre></lf-diagram>
<lf-diagram id="path"><pre>
graph LR
  A["Bold and plain"] --&gt; B[after]
</pre></lf-diagram>
<lf-diagram id="exchange"><pre>
sequenceDiagram
  participant User
  participant Server
  User-&gt;&gt;Server: Request
</pre></lf-diagram>
<lf-diagram id="model"><pre>
classDiagram
  class Job {
    +run()
  }
  class Runner
  Runner --&gt; Job
</pre></lf-diagram>
<lf-diagram id="trend"><pre>
xychart-beta
  title "Checks"
  x-axis [One, Two, Three]
  y-axis "Complete" 0 --&gt; 12
  line [4, 9, 12]
</pre></lf-diagram>
`,
);

const DIAGRAM_FAMILIES: Readonly<Record<string, string>> = {
  pie: 'pie title Pets\n  "Dogs" : 386\n  "Cats" : 85',
  gantt:
    "gantt\n  dateFormat YYYY-MM-DD\n  tickInterval 2day\n  section Build\n  Draft :a1, 2026-01-01, 3d\n  Review :after a1, 2d",
  mindmap: "mindmap\n  root((Leaf))\n    Big idea\n    Threads",
  "er-quoted-name": 'erDiagram\n  "Line Item" ||--o{ ORDER : in',
  timeline: "timeline\n  2025 : Draft\n  2026 : Ship",
  journey: "journey\n  title Review\n  section Read\n    Open page: 5: User",
  quadrant:
    "quadrantChart\n  x-axis Low --&gt; High\n  y-axis Low --&gt; High\n  A: [0.3, 0.6]",
  "git-graph":
    "gitGraph\n  commit\n  branch fix\n  commit\n  checkout main\n  merge fix",
  architecture:
    "architecture-beta\n  service api(server)[API]\n  service db(database)[DB]\n  api:R --&gt; L:db",
  radar: "radar-beta\n  axis a, b, c\n  curve one{1, 2, 3}",
};

const SAMPLE_FAULT =
  '<p id="practice">Practice.</p><script>function sampleFault() {' +
  " throw new TypeError('thrown in the sample'); } sampleFault();</script>";

const FRAMED_TABLES_PAGE = leafPage(
  "Framed tables",
  `
<h1 id="t">Checks</h1>
<table id="bare"><tr><th scope="row">Error rate</th><td><code>0.11%</code></td></tr></table>
<table id="allocated" data-width="wide"><tr><th>Session</th><td>9:00</td></tr></table>
<figure data-width="available">
<table id="figure-table"><tr><th>Session</th><td>9:00</td></tr></table>
<lf-group id="figure-asked" label="Which session ends?">
<h2 id="figure-asked-h">Which session ends?</h2>
<table id="figure-asked-table"><tr><th>Session</th><td>17:00</td></tr></table>
<lf-options id="figure-asked-choice">
<lf-option id="figure-asked-early" label="Early"><strong>Early</strong> End it at 16:00.</lf-option>
<lf-option id="figure-asked-late" label="Late"><strong>Late</strong> End it at 18:00.</lf-option>
</lf-options>
</lf-group>
</figure>
<lf-group id="asked" label="Which session moves?">
<h2 id="asked-h">Which session moves?</h2>
<table id="asked-table"><tr><th>Session</th><td>9:00</td></tr></table>
<lf-options id="asked-choice">
<lf-option id="asked-early" label="Early"><strong>Early</strong> Move it to 8:00.</lf-option>
<lf-option id="asked-late" label="Late"><strong>Late</strong> Move it to 10:00.</lf-option>
</lf-options>
</lf-group>
<section id="checks">
<h2>Checks</h2>
<table id="framed"><thead><tr><th>Check</th><th>Observed</th></tr></thead>
<tbody><tr><th scope="row">Error rate</th><td><code>0.11%</code> / below <code>0.50%</code></td></tr></tbody></table>
</section>
<section id="wide-checks">
<h2>Sessions</h2>
<table id="wide-framed"><tr>${Array.from({ length: 10 }, (_, i) => `<td>value_number_${i}</td>`).join("")}</tr></table>
</section>
`,
);

const IDENTIFIERS_IN_CODE_PAGE = leafPage(
  "held",
  `
<h1 id="t">The plan</h1>
<p id="p">Each item, the mechanism that carries it, and the test that holds it.</p>
<table id="held">
<thead><tr><th>Plan item</th><th>Mechanism</th><th>Held by</th></tr></thead>
<tbody>${[
    [
      "Log shape",
      "<code>emoji</code> in place of <code>text</code> on <code>comment</code>" +
        " and <code>reply</code>; a record is one or the other, and an emoji rides" +
        " no suggestion, hold, or markup.",
      [
        "test_the_door_admits_a_reaction_only_as_an_emoji_the_layer_declares_and_refuses_one_it_does_not",
      ],
    ],
    [
      "In threads",
      "A strip under each agent message; <code>settles</code> on the latest" +
        " agent message ends the wait as a reading of the log, undo restores it.",
      [
        "test_an_ok_on_the_agents_latest_reply_takes_the_thread_out_of_waiting_until_the_next_question",
        "test_a_reply_to_a_reaction_opens_a_thread_and_resolve_is_its_floor_whatever_the_version",
      ],
    ],
    [
      "Keyboard",
      "<kbd>r</kbd> arms the bar with binding badges, 1–n in declared" +
        " order; a stray key disarms and keeps its meaning.",
      [
        "test_the_keyboard_arms_the_bar_with_digits_and_the_line_names_what_z_takes_back_when_pressed",
      ],
    ],
  ]
    .map(
      ([name, how, tests]) =>
        `<tr><th scope="row">${name as string}</th><td>${how as string}</td>` +
        `<td>${(tests as string[]).map((t) => `<code>${t}</code>`).join(", ")}</td></tr>`,
    )
    .join("")}</tbody>
</table>
`,
);

const LOOSE_SCROLLER_PAGE = LONG_PAGE.replace(
  "</main>",
  "<div id='loose' class='lf-scroll' style='width: 300px; overflow-x: auto'>" +
    "<div id='far' style='width: 700px; text-align: right'>A row wider than the box " +
    "that scrolls it.</div></div>" +
    "<div id='held' class='lf-scroll' style='width: 300px; overflow-x: auto; position: relative'>" +
    "<div style='width: 700px'>The same row, in a box that holds its own.</div></div>" +
    "\n</main>",
);

const OVER_ITS_CONTAINER = LONG_PAGE.replace(
  "</main>",
  "<div id='clipping' style='width: 300px; overflow: hidden'>" +
    "<div id='eaten' style='width: 420px'>Nobody sees the end of this.</div></div>" +
    "<div id='scrolling' style='width: 300px; overflow-x: auto; padding-bottom: 15px'>" +
    "<div id='reachable' style='width: 420px'>This one scrolls into view.</div></div>" +
    "<div id='holding' style='width: 300px; height: 40px; overflow: hidden'>" +
    "<div id='hung' style='position: absolute; width: 420px'>Placed, so this one " +
    "holds it not at all.</div></div>" +
    "<div id='contained' style='width: 300px; height: 40px; contain: paint'>" +
    "<div id='cut-by-paint' style='position: absolute; width: 420px'>Containment cuts " +
    "this one while overflow says visible.</div></div>" +
    "<div id='telling' style='width: 300px; overflow: hidden; " +
    "text-overflow: ellipsis; white-space: nowrap'>" +
    "<span id='told'>A line long enough to run past the end of the box it is written " +
    "inside, which says so with an ellipsis.</span></div>" +
    "<div id='bordered' style='width: 300px; border-left: 20px solid #888; " +
    "overflow: hidden'>" +
    "<div id='under-border' style='margin-left: -20px; width: 300px'>The first 20px of " +
    "this are behind the border.</div></div>" +
    "<svg id='drawn' width='300' height='60' xmlns='http://www.w3.org/2000/svg'>" +
    "<foreignObject width='120' height='40'>" +
    "<div xmlns='http://www.w3.org/1999/xhtml' style='width: 128px'>The drawing's own " +
    "accounting.</div></foreignObject></svg>" +
    "<div id='barely' style='width: 300px; overflow: hidden'>" +
    "<div id='over-by-three' style='width: 303px'>Three pixels over this one." +
    "<div id='inner-box' style='position: relative; width: 200px; height: 40px; " +
    "overflow: hidden'>" +
    "<div id='over-by-far' style='position: absolute; left: 0; width: 600px'>Four " +
    "hundred over that one.</div></div></div></div>" +
    "<div id='html-drawing' style='--lf-drawing: 1; width: 120px; overflow: hidden'>" +
    "<div id='drawing-pixels' style='width: 300px; height: 30px; background: coral'>" +
    "</div><lf-test-drawing-control id='clipped-drawing'></lf-test-drawing-control>" +
    "<lf-test-drawing-control id='clean-drawing'>" +
    "</lf-test-drawing-control></div>" +
    "<div id='drawing-holder' style='width: 120px; overflow: hidden'>" +
    "<div id='outside-viewport' style='--lf-drawing: 1; width: 180px; overflow: hidden'>" +
    "<div style='width: 300px; height: 30px; background: coral'></div></div></div>" +
    "\n</main>",
).replace(
  "</head>",
  "<style>lf-test-drawing-control { display: block; width: 90px; }" +
    "#clipped-drawing { width: 200px; }</style></head>",
);

const LOG_LINES = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join("\n");

const CUT_CONTENT =
  `<pre id='capped-log' style='max-height: 6rem'>${LOG_LINES}</pre>` +
  "<div id='short-box' style='height: 3rem; overflow: hidden'>" +
  "<p>First of three.</p><p>Second of three.</p><p>Third of three.</p></div>" +
  "<div id='unwrapped' style='width: 120px; overflow: hidden; white-space: nowrap'>" +
  "A label written longer than its box</div>" +
  `<pre id='bounded-log' data-bound='start'>${LOG_LINES}</pre>` +
  "<details id='shut-log'><summary>The whole log</summary>" +
  `<pre id='shut-capped' style='max-height: 6rem'>${LOG_LINES}</pre></details>` +
  "<p id='clamped' style='display: -webkit-box; -webkit-box-orient: vertical; " +
  `-webkit-line-clamp: 2; overflow: hidden'>${"A clamped summary marks its own cut. ".repeat(20)}` +
  "</p><p id='tight-line' style='line-height: 1; height: 1em; overflow: hidden'>" +
  "Descenders gyp</p>" +
  "<span id='listening' style='position: absolute; width: 1px; height: 1px; " +
  "overflow: hidden; clip-path: inset(50%); white-space: nowrap'>" +
  "Words for whoever is listening</span>";

const SPILLING_PAGE = LONG_PAGE.replace(
  "</main>",
  "<div id='too-wide' style='width: 65vw'>Wide.</div>\n</main>",
);

const UNMARKABLE_PAGE = LONG_PAGE.replace(
  "</main>",
  "<div id='veiled' style='display: contents'>" +
    "<p id='seen'>Words in a box of their own.</p></div>" +
    "<div id='ghost' style='display: contents'>Words in no box at all.</div>\n</main>",
);

const FLOATING_PAGE = LONG_PAGE.replace(
  "</main>",
  "<style>@media (max-width: 1199px) { .fixture-margin-float { display: none; } }</style>" +
    "<div class='fixture-margin-float' id='in-the-margin' style='float: left; clear: left; width: 160px;" +
    " margin-left: -184px'>Beside <code id='inner-word'>--flag</code>.</div>" +
    "<div class='fixture-margin-float' id='half-out' style='float: left; clear: left; width: 180px;" +
    " margin-left: -90px'>Across.</div>" +
    "<div class='fixture-margin-float' id='logical' style='float: inline-start; clear: left; width: 160px;" +
    " margin-left: -184px'>Beside.</div>" +
    "<div class='fixture-margin-float' id='off-window' style='float: left; clear: left; width: 180px;" +
    " margin-left: -900px'>Gone.</div>\n</main>",
);

const SCROLLED_CONTAINER = LONG_PAGE.replace(
  "</main>",
  "<div id='rolled' style='width: 300px; overflow-x: auto; padding-bottom: 15px'>" +
    "<div id='riding' style='width: 900px'>Where the content of a scrolled box " +
    "starts.</div></div>\n</main>",
);

const CHANGE_SHAPES_PAGE = leafPage(
  "retry policy",
  `
<h1 id="title">Retry policy</h1>
<lf-suggestion id="sug-rewrite">
  <lf-old><p id="p-job">The worker retries a failed job three times.</p></lf-old>
  <lf-new><p>The worker retries a failed job, then parks it.</p></lf-new>
</lf-suggestion>
<lf-suggestion id="sug-insert">
  <lf-new><p>Parked jobs are listed on the run page.</p></lf-new>
</lf-suggestion>
<lf-suggestion id="sug-delete">
  <lf-old><p id="p-logs">Retries are logged at debug level.</p></lf-old>
</lf-suggestion>
<lf-group id="shapes-decision" label="How long should a parked job wait?"><h2 id="shapes-decision-h">How long should a parked job wait?</h2>
<lf-options id="shapes-q">
  <lf-option id="wait-day" label="A day"><strong>A day</strong></lf-option>
  <lf-option id="wait-week" label="A week"><strong>A week</strong></lf-option>
</lf-options></lf-group>
`,
);

function panel(name: string): string {
  return `<section id="${name}"><h2>${name}</h2><p>Words.</p></section>`;
}

function addedToLongPage(variant: string): string {
  const [head, tail] = LONG_PAGE.split("</main>") as [string, string];
  const afterHead = variant.startsWith(head) ? variant.slice(head.length) : variant;
  const suffix = `</main>${tail}`;
  return afterHead.endsWith(suffix)
    ? afterHead.slice(0, afterHead.length - suffix.length)
    : afterHead;
}

test("the layer holds its whole-page rules on the corpus", async ({
  browser,
  isolatedSession,
  leafHost,
  serve,
}) => {
  const served = await serveAuthoredFixture("corpus", isolatedSession, leafHost, serve);
  const context = await browser.newContext({
    viewport: { width: 1200, height: 900 },
    reducedMotion: "reduce",
  });
  const page = await openPage(await context.newPage(), served.url);
  await resized(page, 1440, 900);
  await marginsLaidOut(page);
  await rendered(page);

  await test.step("margin refresh count", async () => {
    const refreshes = 5;
    const work = await withChromiumMetrics(page, async (read) => {
      const before = await read();
      await page.evaluate(async (count) => {
        const frame = () =>
          new Promise<number>((resolve) => requestAnimationFrame(resolve));
        for (let i = 0; i < count; i += 1) {
          window.dispatchEvent(new Event("resize"));
          await frame();
        }
      }, refreshes);
      await rendered(page);
      const after = await read();
      return {
        LayoutCount: (after["LayoutCount"] ?? 0) - (before["LayoutCount"] ?? 0),
        RecalcStyleCount:
          (after["RecalcStyleCount"] ?? 0) - (before["RecalcStyleCount"] ?? 0),
      };
    });
    expect
      .soft(work.LayoutCount, JSON.stringify(work))
      .toBeLessThanOrEqual(refreshes * 8);
    expect
      .soft(work.RecalcStyleCount, JSON.stringify(work))
      .toBeLessThanOrEqual(refreshes * 30);
  });

  await test.step("margin names", async () => {
    expect
      .soft(await page.locator(".lf-margin-cluster").count(), ".lf-margin-cluster")
      .toBeGreaterThanOrEqual(15);
    const refresh = await marginRefresh.call("refreshesRestateNothing", page, 5);
    expect.soft(refresh.unchanged, JSON.stringify(refresh.unchanged)).toEqual([]);
    expect.soft(refresh.outside, JSON.stringify(refresh)).toBe(0);
    expect.soft(refresh.pageBoxes, JSON.stringify(refresh)).toBeGreaterThan(0);
  });

  await test.step("margin passes", async () => {
    await marginsLaidOut(page);
    await rendered(page);
    const { reading, work } = await withChromiumMetrics(page, async (read) => {
      const before = await read();
      await renderCheck.call("passFiveTimes", page);
      await rendered(page);
      const made = await renderCheck.call("passesMade", page);
      const after = await read();
      return {
        reading: made,
        work: {
          LayoutCount: (after["LayoutCount"] ?? 0) - (before["LayoutCount"] ?? 0),
          RecalcStyleCount:
            (after["RecalcStyleCount"] ?? 0) - (before["RecalcStyleCount"] ?? 0),
        },
      };
    });
    expect.soft(reading.mutations).toBe(0);
    expect.soft(reading.after).toEqual(reading.before);
    expect.soft(work.LayoutCount, JSON.stringify(work)).toBeLessThanOrEqual(35);
    expect.soft(work.RecalcStyleCount, JSON.stringify(work)).toBeLessThanOrEqual(35);
  });

  await resized(page, 1200, 900);
  await page.locator('[role="tab"][aria-controls="corpus-feature-gallery"]').click();
  await page.locator('[role="tab"][aria-controls="bg-view-page"]').click();
  await expect(page.locator("#bg-durable-embedding")).toHaveAttribute("hidden", "");
  expect(await page.locator("#bg-durable-frame").getAttribute("src")).toBe(
    "about:blank",
  );
  await page.locator('[role="tab"][aria-controls="corpus-review-a-plan"]').click();
  await expect(page.locator("#corpus-review-a-plan")).toBeVisible();

  const findings: Record<string, string[]> = {
    "sheet order": await adoptedSheetFindings(page),
    aims: await shortAimFindings(page),
    paper: await pressablePaperFindings(page),
  };
  await resized(page, 390, 844);
  findings["phone aims"] = await shortAimFindingsInEveryTab(page);
  const failed = Object.fromEntries(
    Object.entries(findings).filter(([, found]) => found.length > 0),
  );
  expect(
    failed,
    Object.entries(failed)
      .map(([reading, found]) => `${reading}:\n${found.join("\n")}`)
      .join("\n\n"),
  ).toEqual({});
});

test("a drawing fitted until its labels are unreadable gets advice and still passes", async ({
  page,
  serve,
  watchedBrowser,
}) => {
  const compared = `
<figure id="compare">
  <svg class="lf-drawing" viewBox="0 0 900 120" role="img" aria-label="Before">
    <text x="20" y="40">before</text>
  </svg>
  <svg class="lf-drawing" viewBox="0 0 1600 120" role="img" aria-label="After">
    <text x="20" y="40">canary</text>
    <text x="560" y="40">region</text>
    <text x="1100" y="40">global</text>
  </svg>
</figure>
`;
  const served = await serve(
    DRAWN_LABELS_PAGE.replace("</main>", `${compared}</main>`),
    {
      packages: [],
    },
  );
  await openPage(page, served.url);
  const drawn = await page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll("figure")].map((f) => {
        const labels = [...f.querySelectorAll("text")].map((t) => {
          const m = t.getScreenCTM()!;
          const set = parseFloat(getComputedStyle(t).fontSize);
          return { set, drawn: set * Math.hypot(m.c, m.d) };
        });
        return [f.id, labels];
      }),
    ),
  );
  await page.close();

  for (const figure of ["squeezed", "undrawn"] as const) {
    expect(
      drawn[figure]!.every(
        (label) => label.drawn >= 1 && label.drawn < 0.5 * label.set,
      ),
      JSON.stringify(drawn[figure]),
    ).toBe(true);
  }
  expect(
    drawn["large"]!.every((label) => label.drawn > 10 && label.drawn < label.set),
    JSON.stringify(drawn),
  ).toBe(true);
  expect(
    drawn["natural"]!.some(
      (label) => label.drawn < 10 && Math.abs(label.drawn - label.set) < 0.01,
    ),
    JSON.stringify(drawn),
  ).toBe(true);

  const reading = await renderRevision(watchedBrowser.unwatched, served.url);
  expect(reading.failures).toEqual([]);

  const named = (figure: string) =>
    reading.advice.filter((a) => a.at === `<svg> in <figure id=${figure}>`);

  expect(reading.advice, JSON.stringify(reading.advice)).toHaveLength(4);
  expect(new Set(reading.advice.map((a) => a.code))).toEqual(
    new Set(["shrunk-labels"]),
  );
  expect(new Set(reading.advice.map((a) => a.values["threshold"]))).toEqual(
    new Set([10]),
  );

  const [squeezed] = named("squeezed");
  const [large] = named("large");
  expect(squeezed).toBeDefined();
  expect(large).toBeDefined();
  expect(squeezed!.widths, JSON.stringify(squeezed)).toEqual([360, 1920]);
  expect(
    [squeezed!.values["labels"], squeezed!.values["set"]],
    JSON.stringify(squeezed),
  ).toEqual([3, 11.5]);

  const [low, high] = large!.widths!;
  expect(low, JSON.stringify(large)).toBe(360);
  expect(high, JSON.stringify(large)).toBeGreaterThanOrEqual(540);
  expect(high, JSON.stringify(large)).toBeLessThan(1200);
  expect(
    [large!.values["labels"], large!.values["set"]],
    JSON.stringify(large),
  ).toEqual([2, 28]);

  const compare = named("compare");
  expect(compare, JSON.stringify(reading.advice)).toHaveLength(2);
  expect(
    new Set(compare.map((a) => a.values["words"])),
    JSON.stringify(compare),
  ).toEqual(new Set(["before", "canary"]));
});

test("the render check reads content through bounded pane regions", async ({
  serve,
  watchedBrowser,
}) => {
  const served = await serve(BOUNDED_WORKSPACE_PAGE);
  const reading = await renderRevision(watchedBrowser.unwatched, served.url);
  expect(reading.failures).toEqual([]);
});

test("the gate passes what the renderer draws", async ({ serve, watchedBrowser }) => {
  const extra =
    `<lf-diagram id="authored-life"><pre>
stateDiagram-v2
  [*] --&gt; _start2
  _start2 --&gt; _end2
  _end2 --&gt; [*]
</pre></lf-diagram>
<lf-diagram id="namespaced"><pre>
classDiagram
  namespace Jobs {
    class Job
  }
  Runner --&gt; Job
</pre></lf-diagram>
<lf-diagram id="quoted-name"><pre>
erDiagram
  "Line Item" ||--o{ ORDER : in
</pre></lf-diagram>
` +
    (["true", "false"] as const)
      .map(
        (mode) =>
          `<lf-diagram id="namespace-${mode}"><pre>\n` +
          `---\nconfig:\n  class:\n    hierarchicalNamespaces: ${mode}\n---\n` +
          "classDiagram\n  namespace Org.Unit {\n    class Job\n  }\n" +
          "</pre></lf-diagram>",
      )
      .join("\n") +
    Object.entries(DIAGRAM_FAMILIES)
      .map(
        ([name, source]) =>
          `<lf-diagram id="${name}"><pre>\n${source}\n</pre></lf-diagram>`,
      )
      .join("\n") +
    '\n<lf-diagram id="trend">';

  const markup = TYPED_PARTS_PAGE.replace(
    "stateDiagram-v2",
    "%% Release states\nstateDiagram-v2",
  )
    .replace("    Fetch --&gt; Build", "    [*] --&gt; Fetch\n    Fetch --&gt; Build")
    .replace('<lf-diagram id="trend">', extra);

  const served = await serve(markup);
  const reading = await renderRevision(watchedBrowser.unwatched, served.url);
  expect(reading.failures).toEqual([]);

  const drawn = Object.fromEntries(
    Object.entries(reading.visuals).map(([name, visual]) => [
      name,
      Object.fromEntries((visual.parts ?? []).map((part) => [part.id, part.label])),
    ]),
  );
  expect(drawn["namespaced"]?.["node:Jobs"]).toBe("Jobs");
  expect(drawn["quoted-name"]?.["node:Line%20Item"]).toBe("Line Item");
  expect(new Set(Object.keys(drawn["namespace-true"] ?? {}))).toEqual(
    new Set(["node:Job", "node:Org", "node:Org.Unit"]),
  );
  expect(new Set(Object.keys(drawn["namespace-false"] ?? {}))).toEqual(
    new Set(["node:Job", "node:Org.Unit"]),
  );
});

test("rest watches a frame created by contained arrival", async ({
  browser,
  serve,
}) => {
  const source = leafPage(
    "Nested arrival",
    '<lf-sample id="sample"><template id="content" data-sample>' +
      "<p>Example</p></template></lf-sample>",
  );
  const served = await serve(source);
  const page = await stillPage(browser, served.url);
  const child = page.frames()[1]!;
  await waitUntilReady(child);
  await renderCheck.call(
    "arriveWithFrame",
    child,
    1000,
    `<body><script>
      Object.defineProperty(window, 'lfWrites', {
        configurable: true,
        set(writes) {
          Object.defineProperty(window, 'lfWrites', {
            value: writes, writable: true, configurable: true
          });
          queueMicrotask(() => document.body.setAttribute('data-late', 'yes'));
        }
      });
    </script></body>`,
  );

  const findings = await atRest(page);
  expect(
    findings.some((finding) => finding.includes("data-late")),
    JSON.stringify(findings),
  ).toBe(true);
});

test("closing a surface leaks nothing", async ({
  browser,
  isolatedSession,
  leafHost,
  serve,
}) => {
  const served = await serveAuthoredFixture(
    "log-retention",
    isolatedSession,
    leafHost,
    serve,
  );
  const page = await stillPage(browser, served.url, RESIZE_PATH[0]);
  expect(
    await hasOpenThread(page),
    "the page's log holds no open thread for a card",
  ).toBe(true);
  expect(await surfaceFindings(page, { leaks: true })).toEqual([]);
});

test.describe("Firefox corpus console warnings", () => {
  test.use({ watchShifts: true });

  test(
    "the corpus opens without Firefox console warnings",
    { tag: "@firefox" },
    async ({ browserName, isolatedSession, leafHost, page, serve }) => {
      test.skip(browserName !== "firefox", "reads Firefox's own console warnings");
      test.skip(
        process.platform === "darwin",
        "Firefox's console says the same on Linux, in half the time",
      );
      const served = await serveAuthoredFixture(
        "corpus",
        isolatedSession,
        leafHost,
        serve,
      );
      await openPage(page, served.url);
      await startNearWorkProbe(page);
      for (const sample of await page
        .locator("lf-sample:has(template[data-sample])")
        .all()) {
        await openViewsHolding(page, sample);
        await sample.scrollIntoViewIfNeeded();
        await expect(sample).toHaveAttribute("data-lf-load-state", "ready");
      }
    },
  );
});

test("the runtime holds a declared scroll surface", async ({
  browser,
  isolatedSession,
  leafHost,
  page,
  serve,
}) => {
  const served = await serve(LOOSE_SCROLLER_PAGE);
  await openPage(page, served.url);
  const note = await plantQuietWord(page, "#far", "wider than the box");
  const measured = await note.evaluate((n) => {
    const box = document.querySelector("#loose")!;
    const mark = (el: Element) => ({ position: getComputedStyle(el).position });
    const parent = (n as HTMLElement).offsetParent!;
    return {
      against: parent.id || parent.tagName.toLowerCase(),
      scrolls: box.scrollWidth - box.clientWidth,
      loose: mark(box),
      held: mark(document.querySelector("#held")!),
    };
  });
  const readPos = async (scrolled: boolean) => {
    const pos = await note.evaluate((n, doScroll) => {
      const box = document.querySelector("#loose")!;
      if (doScroll) box.scrollLeft = box.scrollWidth;
      const word = n.getBoundingClientRect();
      const row = document.getElementById("far")!.getBoundingClientRect();
      return { rowAt: row.left, offset: word.left - row.right };
    }, scrolled);
    return { ...pos, sideways: await rootOverflow(page) };
  };
  const rest = await readPos(false);
  const scrolled = await readPos(true);

  expect(measured.scrolls, "this box fits, so it proves nothing").toBeGreaterThan(0);
  expect(
    measured.against,
    `the word is laid out against ${measured.against}, not the box scrolling it`,
  ).toBe("loose");
  expect(measured.loose).toEqual({ position: "relative" });
  expect(measured.held).toEqual({ position: "relative" });
  expect(
    rest.sideways === 0 && scrolled.sideways === 0,
    `the page grew sideways reaching for the word: ${JSON.stringify({ rest, scrolled })}`,
  ).toBe(true);
  expect(
    scrolled.rowAt,
    `the box did not scroll: ${JSON.stringify({ rest, scrolled })}`,
  ).toBeLessThan(rest.rowAt);
  expect(
    scrolled.offset,
    `the word stood still while its row scrolled: ${JSON.stringify({ rest, scrolled })}`,
  ).toBe(rest.offset);
  await page.close();

  const example = await serveAuthoredFixture(
    "pr-walkthrough",
    isolatedSession,
    leafHost,
    serve,
  );
  const examplePage = await openPage(await browser.newPage(), example.url);
  const diffed = await examplePage.evaluate(() =>
    [...document.querySelectorAll("lf-diff")]
      .map((d) => d.querySelector(".lf-text-scroller"))
      .filter((box): box is Element => Boolean(box))
      .map((box) => ({
        scrolls: getComputedStyle(box).overflowX,
        position: getComputedStyle(box).position,
      })),
  );
  expect(
    diffed.length,
    "no diff drew its lines here, so nothing was read",
  ).toBeGreaterThan(0);
  expect(
    diffed.every((d) => d.scrolls === "auto" && d.position === "relative"),
    `the scroll surface did not contain the diff's lines: ${JSON.stringify(diffed)}`,
  ).toBe(true);
});

test("the render check reports a box its container clips away", async ({
  isolatedSession,
  page,
  serve,
  watchedBrowser,
}) => {
  const pkg = writeLayerPackage(
    path.join(isolatedSession.dir, "drawing-control-pkg"),
    {
      "lf-test-drawing-control": {
        description: "A native offered control inside a drawing viewport.",
        attributes: { properties: {}, required: ["id"] },
        content: "empty",
        example: '<lf-test-drawing-control id="control"></lf-test-drawing-control>',
      },
    },
    {
      "lf-test-drawing-control.js": readWidgetFixture("drawing-viewport-control.js"),
    },
  );
  const served = await serve(
    OVER_ITS_CONTAINER.replace("</main>", `${CUT_CONTENT}</main>`),
    { packages: [...EXAMPLE_PACKAGES, pkg] },
  );
  await openPage(page, served.url);
  await expect(page.locator("lf-test-drawing-control [data-lf-offer]")).toHaveCount(2);
  await expect(page.locator("#clipped-drawing-control")).toHaveText("Inspect");
  await expect(page.locator("#clean-drawing-control")).toHaveText("Inspect");
  await page.close();

  const reading = await renderRevision(watchedBrowser.unwatched, served.url);
  const { advice, failures } = reading;
  const clipped = new Set(
    advice
      .filter((f) => f.code === "clipped-out")
      .map((f) => `${f.at}\0${String(f.values["container"])}`),
  );
  const controls = new Set(
    failures
      .filter((f) => f.code === "clipped-control")
      .map((f) => String(f.values["id"])),
  );

  expect(
    clipped.has("<div id=eaten>\0<div id=clipping>"),
    `a box drawn nowhere went unreported: ${JSON.stringify(advice)}`,
  ).toBe(true);
  expect(
    advice.filter((f) => names(f, "reachable", "scrolling")),
    "a box the user scrolls to is where its container means it to be",
  ).toEqual([]);
  expect(
    advice.filter((f) => names(f, "id=hung>") && names(f, "id=holding>")),
    "a placed box was laid at the door of a static box that never held it",
  ).toEqual([]);
  expect(
    advice.filter((f) => f.at === "<span id=told>"),
    `a box that marks its own cut was reported for making it: ${JSON.stringify(advice)}`,
  ).toEqual([]);
  expect(
    advice.filter((f) => names(f, "foreignobject")),
    "a drawing's own accounting inside its svg read as the page losing words",
  ).toEqual([]);
  expect(
    clipped.has("<div id=under-border>\0<div id=bordered>"),
    `a box drawn under a border read as inside it: ${JSON.stringify(advice)}`,
  ).toBe(true);
  expect(
    clipped.has("<div id=over-by-far>\0<div id=inner-box>"),
    `a 3px loss out of one box hid a 400px loss out of another: ${JSON.stringify(advice)}`,
  ).toBe(true);
  expect(
    clipped.has("<div id=cut-by-paint>\0<div id=contained>"),
    `a container that cuts by containment answered for nothing: ${JSON.stringify(advice)}`,
  ).toBe(true);
  expect(
    advice.filter((f) => names(f, "id=drawing-pixels>")),
    JSON.stringify(advice),
  ).toEqual([]);
  expect(
    clipped.has("<div id=outside-viewport>\0<div id=drawing-holder>"),
    `a drawing viewport escaped its page-flow holder: ${JSON.stringify(advice)}`,
  ).toBe(true);
  expect(
    controls.has("clipped-drawing-control"),
    `the drawing declaration concealed a lost control: ${JSON.stringify(failures)}`,
  ).toBe(true);
  expect(controls.has("clean-drawing-control"), JSON.stringify(failures)).toBe(false);

  const cut = new Map(
    advice
      .filter((f) => f.code === "clipped-content")
      .map(
        (f) => [f.at, [Number(f.values["down"]), Number(f.values["across"])]] as const,
      ),
  );
  expect(
    (cut.get("<pre id=capped-log>") ?? [0, 0])[0],
    `a log cut off at a max-height went unreported: ${JSON.stringify(advice)}`,
  ).toBeGreaterThan(500);
  expect(
    (cut.get("<div id=short-box>") ?? [0, 0])[0],
    JSON.stringify(advice),
  ).toBeGreaterThan(0);
  expect(
    (cut.get("<div id=unwrapped>") ?? [0, 0])[1],
    `words with no box of their own ran out of their box unnamed: ${JSON.stringify(advice)}`,
  ).toBeGreaterThan(0);

  const quiet = [
    "<div id=clipping>",
    "<div id=telling>",
    "<pre id=bounded-log>",
    "<pre id=shut-capped>",
    "<p id=clamped>",
    "<p id=tight-line>",
    "<span id=listening>",
  ];
  expect(
    quiet.filter((at) => cut.has(at)),
    `a box that cuts on purpose, or one a lost box already names: ${JSON.stringify(advice)}`,
  ).toEqual([]);
});

test("the render check requires a defined element", async ({
  isolatedSession,
  serve,
  watchedBrowser,
}) => {
  const pkg = writeLayerPackage(
    path.join(isolatedSession.dir, "undefined-element-pkg"),
    {
      "lf-callout": wrapperDeclaration("lf-callout", true),
      "lf-undefined": wrapperDeclaration("lf-undefined", true),
    },
    {
      "lf-callout.js": readWidgetFixture("authored-wrapper.js"),
      "lf-undefined.js": "// Valid JavaScript, but no custom-element definition.\n",
    },
    ["lf-callout", "lf-undefined"],
  );
  const markup = CUSTOM_WIDGET_PAGE.replace(
    "</main>",
    '<lf-undefined id="undefined-note"><strong>Heads up</strong> Never defined.' +
      "</lf-undefined>\n</main>",
  );
  const served = await serve(markup, { packages: [...EXAMPLE_PACKAGES, pkg] });
  const { failures } = await renderRevision(watchedBrowser.unwatched, served.url, {
    includePageCode: true,
  });

  expect(
    failures.filter((f) => f.at.includes("custom-note")),
    JSON.stringify(failures),
  ).toEqual([]);
  expect(
    failures.some(
      (f) =>
        f.code === "page-report" &&
        f.text.includes("lf-undefined") &&
        f.text.includes("defineWidget"),
    ),
    JSON.stringify(failures),
  ).toBe(true);
});

test("the render check reads widgets in the page and in replies alike", async ({
  isolatedSession,
  page,
  serve,
  watchedBrowser,
}) => {
  const pkg = writeLayerPackage(
    path.join(isolatedSession.dir, "paint-pkg"),
    { "lf-paint": wrapperDeclaration("lf-paint", true) },
    { "lf-paint.js": readWidgetFixture("generated-paint.js") },
    ["lf-paint"],
  );
  const source = leafPage(
    "widgets in the page and in replies",
    `
<h1 id="title">Widgets in the page and in replies</h1>
<lf-paint id="flow"></lf-paint>
<svg id="gradient" width="20" height="20" viewBox="0 0 20 20">
  <defs><linearGradient id="blue"><stop stop-color="var(--lf-accent)" /></linearGradient></defs>
  <rect width="20" height="20" fill="var(--diagram-gradient)" />
</svg>
`,
    {
      head: `<style>:root {
  --diagram-safe: var(--not-defined, var(--lf-ok-tint));
  --diagram-gradient: url(#blue) var(--lf-accent);
}</style>`,
    },
  );
  const served = await serve(source, { packages: [...EXAMPLE_PACKAGES, pkg] });
  const replies: Record<string, string> = {
    "r-paint": '<lf-paint id="sent"></lf-paint>',
    "r-list":
      '<lf-group id="an-set-decision" label="What should I carry into the patch?"><h3 id="an-set-decision-h">What should I carry into the patch?</h3>' +
      '<lf-options id="an-set" multiple>' +
      '<lf-option id="an-chase">Chase them monthly</lf-option>' +
      '<lf-option id="an-clear">Clear the stall ourselves</lf-option>' +
      '<lf-option id="an-say">Say what the spinner is</lf-option>' +
      "</lf-options></lf-group>",
  };
  for (const [reply, markup] of Object.entries(replies)) {
    const comment = `c-${reply.replace(/^r-/, "")}`;
    served.appendEvent({
      kind: "comment",
      id: comment,
      author: "user",
      revision: 1,
      text: "Show it in your reply.",
    });
    served.appendEvent({
      kind: "reply",
      id: reply,
      author: "agent",
      parent: comment,
      revision: 1,
      text: `Here it is:\n\n${markup}`,
    });
  }

  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "an-set",
    verb: "choose",
    detail: { value: ["an-chase", "an-say"] },
    answered: false,
  });
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "an-set",
    verb: "answer",
    detail: {},
    answered: true,
  });

  await openPage(page, served.url);
  await resized(page, 1280, 900);
  const current = await renderCheck.call("handedDecisions", page);
  await page.close();
  expect(
    current,
    `the user's decisions are not among what the runtime hands the gate: ${JSON.stringify(current)}`,
  ).toEqual(
    expect.arrayContaining([
      ["an-set", "choose"],
      ["an-set", "answer"],
    ]),
  );

  const { failures } = await renderRevision(watchedBrowser.unwatched, served.url);
  expect(
    failures.filter((f) => f.at.includes("an-set")),
    JSON.stringify(failures),
  ).toEqual([]);

  const unresolved = failures.filter((f) => f.code === "invalid-paint");
  expect(
    unresolved
      .map((f) => [f.at, String(f.values["element"])] as const)
      .sort(([a], [b]) => a.localeCompare(b)),
    JSON.stringify(failures),
  ).toEqual([
    ["<lf-paint id=flow>", "rect"],
    ["<lf-paint id=sent>", "rect"],
  ]);
  for (const f of unresolved) {
    expect({ ...f.values, at: f.at }, JSON.stringify(unresolved)).toEqual({
      at: f.at,
      part: "missing",
      element: "rect",
      property: "fill",
      value: "var(--accent-glow)",
    });
  }
});

test("every table the theme sets honestly passes the gate", async ({
  page,
  serve,
  watchedBrowser,
}) => {
  const tables = (source: string, first: string) =>
    source.slice(source.indexOf(first), source.lastIndexOf("</main>"));
  const without = (source: string, start: string, end: string) => {
    const cut = source.indexOf(start);
    return source.slice(0, cut) + source.slice(source.indexOf(end, cut) + end.length);
  };
  const optStart = INLINE_PAGE.indexOf('<lf-group id="opts-decision"');
  const option = INLINE_PAGE.slice(
    optStart,
    INLINE_PAGE.indexOf("</lf-group>", optStart) + "</lf-group>".length,
  );
  const framed = without(
    tables(FRAMED_TABLES_PAGE, '<table id="bare">'),
    '<lf-group id="figure-asked"',
    "</lf-group>",
  );
  const markup = WIDE_TABLE_PAGE.replace(
    "</main>",
    framed + tables(IDENTIFIERS_IN_CODE_PAGE, '<table id="held">') + option + "</main>",
  );
  const served = await serve(markup, {
    events: [
      anchoredComment("sessions", "value_number_3"),
      anchoredComment("opt-b", "quietly puts one back"),
    ],
  });
  await openPage(page, served.url);
  await expect(page.locator(".lf-mark-note")).toHaveCount(2);

  const reading = await renderRevision(watchedBrowser.unwatched, served.url);
  expect([reading.failures, reading.advice], JSON.stringify(reading)).toEqual([[], []]);
});

test("the render check tells what a column loses from what stands beside it", async ({
  serve,
  watchedBrowser,
}) => {
  const fixed = `
<style>
/* The probe reads what spills past a column with no room beside it. */
body { max-width: 768px; margin-inline: auto; }
#fixed-margin { position: fixed; top: 80px; left: 24px; width: 150px; }
#fixed-half { position: fixed; top: 500px; left: 180px; width: 180px; }
@media (max-width: 1199px) {
  #fixed-margin, #fixed-half { display: none; }
}
</style>
<div id="fixed-margin">A stable route in the margin.</div>
<div id="fixed-half">A route crossing into the argument.</div>
`;
  const holdScroll =
    "<script>addEventListener('DOMContentLoaded', () => {" +
    "  const hold = () => {" +
    "    const box = document.getElementById('rolled');" +
    "    if (box) box.scrollLeft = 400;" +
    "    requestAnimationFrame(hold);" +
    "  };" +
    "  hold();" +
    "});</script>";
  const source = LONG_PAGE.replace(
    "</main>",
    [
      SPILLING_PAGE,
      FLOATING_PAGE,
      UNMARKABLE_PAGE,
      SCROLLED_CONTAINER.replace("width: 900px", "width: 300%"),
    ]
      .map(addedToLongPage)
      .join("") +
      fixed +
      holdScroll +
      "</main>",
  );

  const served = await serve(source);
  const { findings } = await renderRevision(watchedBrowser.unwatched, served.url);
  const reported = (code: string, at: string) =>
    findings.filter((f) => f.code === code && f.at === at);
  const naming = (...words: string[]) => findings.filter((f) => names(f, ...words));

  expect(
    reported("past-column", "<div id=too-wide>"),
    JSON.stringify(findings),
  ).not.toEqual([]);
  expect(
    findings.filter((f) => f.code === "page-scrolls"),
    `the window absorbed it, leaving the column reading the only one seeing it: ${JSON.stringify(findings)}`,
  ).toEqual([]);
  expect(
    reported("past-column", "<div id=half-out>"),
    JSON.stringify(findings),
  ).not.toEqual([]);
  expect(
    naming("in-the-margin", "logical"),
    "a float whose own margin carried it clear of the column is where it meant to be",
  ).toEqual([]);
  expect(
    naming("inner-word"),
    "an element in the margin's own words were named for standing where their parent put them",
  ).toEqual([]);
  expect(
    reported("clipped-out", "<div id=off-window>").filter(
      (f) => f.values["container"] === "<root scrollport>",
    ),
    `a float carried off the edge of the window went out with the handover: ${JSON.stringify(findings)}`,
  ).not.toEqual([]);
  expect(
    naming("fixed-margin"),
    `the fixed margin content was reported for standing where it was put: ${JSON.stringify(findings)}`,
  ).toEqual([]);
  expect(
    reported("past-column", "<div id=fixed-half>"),
    `a fixed box crossing the column was read as a spill: ${JSON.stringify(findings)}`,
  ).toEqual([]);
  expect(
    reported("unmarkable", "<div id=ghost>"),
    `the gate said nothing about words no mark can be shown on: ${JSON.stringify(findings)}`,
  ).not.toEqual([]);
  expect(
    naming("veiled", "seen"),
    `a wrapper whose words are in a box of their own was reported: ${JSON.stringify(findings)}`,
  ).toEqual([]);
  expect(
    naming("riding", "rolled"),
    `a scrolled box was read as having lost what it was scrolled past: ${JSON.stringify(findings)}`,
  ).toEqual([]);
});

test("the render check reports a compact spill", async ({ serve, watchedBrowser }) => {
  const source = leafPage(
    "Compact spill",
    "<h1>Compact route</h1>" +
      '<p id="compact-overflow">This row spills only from compact viewports.</p>',
    { head: "<style>@media(max-width:600px){#compact-overflow{width:700px}}</style>" },
  );
  const served = await serve(source, { packages: [] });
  const reading = await renderRevision(watchedBrowser.unwatched, served.url);
  expect(
    reading.advice.map((f) => [f.code, f.at, f.widths]),
    JSON.stringify(reading.findings),
  ).toEqual([["past-column", "<p id=compact-overflow>", [360, 600]]]);
});

test("the render check reads a page that scrolls sideways only between viewports", async ({
  serve,
  watchedBrowser,
}) => {
  const source = leafPage(
    "mid-width overflow",
    `
<h1>Mid-width spill</h1>
<div id="tracks">
  <div id="body">${panel("plan")}${panel("steps")}</div>
  <div id="rail">${panel("checks")}${panel("log")}</div>
</div>
<p id="mid-spill">${"A line that wraps at both viewports and runs on unbroken between them. ".repeat(4)}</p>
<div id="card"><lf-group id="go-decision" label="Ship it?"><h2 id="go-decision-h">Ship it?</h2>
<p>The release passed its checks.</p><lf-options id="go">
<lf-option id="go-yes" label="Yes"><strong>Yes</strong></lf-option>
</lf-options></lf-group></div>
`,
    {
      head: `<style>
#tracks { display: grid; grid-template-columns: 1fr 1fr; gap: var(--lf-sp-4); }
@media (min-width: 600px) and (max-width: 900px) { #mid-spill { white-space: nowrap; } }
#card { height: 400px; overflow: hidden; }
@media (max-width: 440px) { #card p { margin-bottom: 400px; } }
</style>`,
    },
  );
  const served = await serve(source, { packages: ["default"] });
  const reading = await renderRevision(watchedBrowser.unwatched, served.url, {
    desktop: { width: 1280, height: 900 },
  });

  const clipped = reading.failures.filter((f) => f.code === "clipped-control");
  expect(clipped.length, JSON.stringify(reading.failures)).toBeGreaterThan(0);
  expect(
    new Set(clipped.map((f) => JSON.stringify([f.values["by"], f.widths]))),
    JSON.stringify(clipped),
  ).toEqual(new Set([JSON.stringify(["<div id=card>", [360, 440]])]));

  const cut = new Set(
    reading.advice
      .filter((f) => f.code === "clipped-content")
      .map((f) => JSON.stringify([f.at, f.widths])),
  );
  expect(cut, JSON.stringify(reading.advice)).toEqual(
    new Set(clipped.map((f) => JSON.stringify([f.values["by"], f.widths]))),
  );
  expect(
    new Set(reading.failures.map((f) => JSON.stringify([f.code, f.at, f.widths]))),
    JSON.stringify(reading.failures),
  ).toEqual(new Set(clipped.map((f) => JSON.stringify([f.code, f.at, f.widths]))));

  const scrolls = reading.advice.filter((f) => f.code === "page-scrolls");
  expect(scrolls, JSON.stringify(reading.advice)).toHaveLength(1);
  expect([scrolls[0]!.at, scrolls[0]!.widths], JSON.stringify(reading.advice)).toEqual([
    "",
    [600, 880],
  ]);
});

test("every restore case a user can return to is arrived in", async ({
  browser,
  serve,
  watchedBrowser,
}) => {
  const served = await serve(CHANGE_SHAPES_PAGE, {
    events: [
      {
        kind: "action",
        author: "user",
        revision: 1,
        widget: "sug-rewrite",
        verb: "decide",
        detail: { outcome: "accept" },
        answered: true,
        meaning: {
          scope: "page",
          unit: "sug-rewrite",
          depends: ["sug-rewrite"],
          answer: null,
          state: {
            origin: "lf-suggestion",
            unit: "widget",
            record: null,
            decides: true,
            detail: {
              type: "object",
              properties: { outcome: { enum: ["accept", "reject"] } },
              required: ["outcome"],
              additionalProperties: false,
            },
          },
        },
      },
    ],
  });

  const declared = await browser.newPage();
  await declared.goto(served.url, { waitUntil: "load" });
  await waitUntilReady(declared);
  const cases = await restoreCases.call("declared", declared);
  const suggestionState = await declared
    .locator("#sug-rewrite")
    .getAttribute("data-lf-state");
  const foldTransition = await declared
    .locator("#sug-rewrite lf-old")
    .evaluate((element) => getComputedStyle(element).transitionProperty);
  await declared.close();

  expect(cases.length, "the runtime declares nothing to arrive in").toBeGreaterThan(1);
  expect(suggestionState).toBe("accept");
  expect(foldTransition).toBe("padding, margin");

  const arrived = await arrivalFindings(watchedBrowser.unwatched, served.url, {
    onPage: async (p) => {
      await p.addInitScript(
        "const held = [...Object.keys(localStorage), ...Object.keys(sessionStorage)];" +
          "if (held.length) console.error('returned holding ' + held.join());",
      );
    },
  });
  expect(arrived.map((f) => f.split("]")[0]!.replace(/^\[/, ""))).toEqual(
    cases.map((c) => c.name),
  );
  const arranged = new Set(cases.map((c) => c.key));
  for (let i = 0; i < arrived.length; i += 1) {
    const finding = arrived[i]!;
    const restoreCase = cases[i]!;
    const held = new Set(
      finding.split("returned holding ")[1]!.split(/\s+/)[0]!.split(","),
    );
    const matching = [...held].filter((k) => arranged.has(k));
    expect(matching, finding).toEqual([restoreCase.key]);
  }
});

test("a frame of another live leaf page is checked on its own", async ({
  isolatedSession,
  leafHost,
  serve,
  watchedBrowser,
}) => {
  const framed = await serve(
    LONG_PAGE.replace("<title>long</title>", "<title>Framed</title>"),
    { lifetime: "persistent" },
  );
  const named = await serve(
    LONG_PAGE.replace("<title>long</title>", "<title>Named</title>"),
    { lifetime: "persistent", host: "tail.example" },
  );
  const framedSrc = framed.baseUrl.split("?")[0]!.replace(/\/$/, "");
  const namedPort = new URL(named.baseUrl).port;
  const namedLoopback = `http://127.0.0.1:${namedPort}`;

  let liveOrigins: readonly string[] = [];
  await expect
    .poll(
      async () => {
        liveOrigins = await leafHost.liveOrigins(isolatedSession.env);
        return (
          liveOrigins.includes(new URL(framed.baseUrl).origin) &&
          liveOrigins.includes(namedLoopback)
        );
      },
      { message: "live Leaf pages never published their page listings" },
    )
    .toBe(true);

  const otherServer = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(
      '<!doctype html><title>Other</title><script>console.error("Framed fault")</script>',
    );
  });
  await new Promise<void>((resolve) => otherServer.listen(0, "127.0.0.1", resolve));
  try {
    const address = otherServer.address();
    if (!address || typeof address === "string") throw new Error("no static port");
    const otherUrl = `http://127.0.0.1:${address.port}/`;
    const frames = [
      [framedSrc, "Another Leaf page"],
      [namedLoopback, "Named Leaf page via loopback"],
      [otherUrl, "Another server"],
    ]
      .map(
        ([src, title]) =>
          `<iframe src="${src}" title="${title}" ` +
          'style="display:block;width:100%;height:200px;border:0"></iframe>',
      )
      .join("");
    const framing = await serve(leafPage("Framing", `<h1>Framing</h1>${frames}`), {
      packages: [],
    });
    const { failures } = await renderRevision(watchedBrowser.unwatched, framing.url, {
      liveOrigins,
    });
    expect(failures.length, JSON.stringify(failures)).toBeGreaterThan(0);
    expect(
      failures.every(
        (f) => f.code === "console-error" && f.values["text"] === "Framed fault",
      ),
      JSON.stringify(failures),
    ).toBe(true);
  } finally {
    otherServer.closeAllConnections();
    await new Promise<void>((resolve) => otherServer.close(() => resolve()));
  }
});

test("the render check refuses visual inventories it cannot trust", async ({
  isolatedSession,
  serve,
  watchedBrowser,
}) => {
  const genericVisual = {
    description: "A generic rendered visual used to exercise Leaf's package contract.",
    attributes: {
      properties: {
        staged: { type: "boolean" },
        "outer-part": { type: "string" },
      },
      required: ["id"],
    },
    content: "empty",
    visual: { prefixes: ["out", "inn", "htm"] },
    example: '<lf-test-visual id="visual"></lf-test-visual>',
  };
  const callout = {
    ...wrapperDeclaration("lf-callout", true),
    visual: { prefixes: ["box:"] },
  };
  const visualJs = readWidgetFixture("visual-fixture.js");
  const pkg = writeLayerPackage(
    path.join(isolatedSession.dir, "visual-inventories-pkg"),
    {
      "lf-test-visual": genericVisual,
      "lf-test-visual-prefixed": {
        ...genericVisual,
        visual: { prefixes: ["out", "inn"] },
        example: '<lf-test-visual-prefixed id="example"></lf-test-visual-prefixed>',
      },
      "lf-callout": callout,
    },
    {
      "lf-test-visual.js": visualJs,
      "lf-test-visual-prefixed.js": visualJs,
      "lf-callout.js": readWidgetFixture("authored-wrapper.js"),
    },
    ["lf-callout"],
  );
  const markup = CUSTOM_WIDGET_PAGE.replace(
    "</main>",
    '<lf-test-visual-prefixed id="prefixed"></lf-test-visual-prefixed>\n</main>',
  );
  const served = await serve(markup, { packages: [...EXAMPLE_PACKAGES, pkg] });
  const { failures } = await renderRevision(watchedBrowser.unwatched, served.url);

  const problems = (tag: string) =>
    failures
      .filter((f) => f.code === "visual-parts" && f.at.startsWith(`<${tag} `))
      .flatMap((f) =>
        ((f.values["problems"] as unknown[]) ?? []).map((problem) => [f.at, problem]),
      );

  expect(problems("lf-callout"), JSON.stringify(failures)).toEqual([]);
  expect(problems("lf-test-visual-prefixed")).toEqual([
    [
      "<lf-test-visual-prefixed id=prefixed>",
      { kind: "unadmitted-parts", parts: ["html"] },
    ],
  ]);
});

test("the render check accepts a page script's own shadow root", async ({
  serve,
  watchedBrowser,
}) => {
  const authorCard = `<script type="module">
customElements.define("author-card", class extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" }).innerHTML =
      '<h3>Shown by the root</h3><p><slot name="lead"></slot></p>';
  }
});
</script>`;
  const source = leafPage(
    "Author card",
    '<h1>Author card</h1><author-card id="author-card">' +
      '<span slot="lead">Slotted lead.</span>Unslotted source.</author-card>',
    { head: authorCard },
  );
  const served = await serve(source);
  const reading = await renderRevision(watchedBrowser.unwatched, served.url);
  expect(reading.findings).toEqual([]);
});

test("a user arrives at what they left rather than watching it arrive", async ({
  page,
  serve,
}) => {
  const served = await serve(CHANGE_SHAPES_PAGE);
  await openPage(page, served.url);
  await ignoringResizeNotices(page, async () => {
    await resized(page, 1200, 900);
    const cdp = await openDevtools(page);
    const started: CdpAnimationStartedEvent[] = [];
    cdp.on("Animation.animationStarted", (event) => {
      started.push(event as CdpAnimationStartedEvent);
    });
    await cdp.send("DOM.enable");
    await cdp.send("Animation.enable");

    const moved = async () => {
      await pageAtRest(page);
      await cdp.send("Animation.getPlaybackRate");
      const found = motions(started);
      started.length = 0;
      return found;
    };

    const arrive = async () => {
      await page.goto(served.url, { waitUntil: "load" });
      await waitUntilReady(page);
      return moved();
    };

    try {
      const cases = (await restoreCases.call("declared", page)).map((c) => c.name);
      expect(cases.length, "the runtime declares nothing to arrive in").toBeGreaterThan(
        1,
      );

      await openQuestions(page);
      await panelSettled(page, true, "work-list");
      const gesture = await moved();
      expect(
        gesture.size,
        "a gesture moved nothing the browser reported, so no silence counts",
      ).toBeGreaterThan(0);

      await page.evaluate(() => {
        localStorage.clear();
        sessionStorage.clear();
      });
      const firstVisit = await arrive();

      for (const restored of cases) {
        await restoreCases.call("arrange", page, restored);
        const arrived = await arrive();
        const extra = [...arrived.entries()].filter(([k]) => !firstVisit.has(k));
        if (extra.length > 0) {
          const details = await Promise.all(
            extra.map(async ([k, node]) => `${k} at ${await movedAt(cdp, node)}`),
          );
          expect(
            extra,
            `returning to ${restored} moved what a first visit does not: ${details.join("; ")}`,
          ).toEqual([]);
        }
      }
      expect(takeBrowserErrors(page)).toEqual([]);
    } finally {
      await cdp.detach().catch(() => {});
    }
  });
});

test("a handover waits while arrivals land and ends once they stop", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Arrivals", "<p>Words.</p>"));
  await openPage(page, served.url);
  const stepMs = Math.floor(EXPECTED_STALL_MS / 10);

  await renderCheck.call("arriveInSteps", page, 15, stepMs);
  await waitUntilReadyProbe(page, { timeoutMs: EXPECTED_STALL_MS });

  await renderCheck.call("churnArrivals", page, stepMs);
  let caught: (Error & { stage?: string }) | undefined;
  try {
    await waitUntilReadyProbe(page, { timeoutMs: EXPECTED_STALL_MS });
  } catch (err) {
    caught = err as Error & { stage?: string };
  } finally {
    await renderCheck.call("stopChurn", page);
  }
  expect(caught, "churning arrivals should have stalled").toBeDefined();
  expect(caught!.stage, caught!.message).toBe("arrived");
});

for (const nested of [false, true] as const) {
  test(`the gate reads a sample far below the window (${nested ? "nested" : "far"})`, async ({
    serve,
    watchedBrowser,
  }) => {
    const content = nested
      ? '<p id="outer-words">Outer.</p><div style="height: 400vh"></div>' +
        '<lf-sample id="inner"><template id="inner-source" data-sample>' +
        `${SAMPLE_FAULT}</template></lf-sample>`
      : SAMPLE_FAULT;
    const source = leafPage(
      "Far fault",
      '<p id="words">Words.</p><div style="height: 400vh"></div>' +
        `<lf-sample id="far"${nested ? " window" : ""}>` +
        `<template id="far-source" data-sample>${content}</template></lf-sample>`,
    );
    const served = await serve(source);
    const { failures } = await renderRevision(watchedBrowser.unwatched, served.url, {
      includePageCode: true,
    });
    expect(
      failures.some(
        (f) =>
          f.code === "page-report" &&
          String(f.values["text"]).includes("thrown in the sample"),
      ),
      JSON.stringify(failures),
    ).toBe(true);
  });
}

test("the readiness wait names the widget still asking for a paint", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await page.goto(served.url, { waitUntil: "load" });
  await waitUntilReady(page);
  await renderCheck.call("paintEndlessly", page.locator("#t"));

  let caught: (Error & { stage?: string }) | undefined;
  try {
    await waitUntilReadyProbe(page, { timeoutMs: EXPECTED_STALL_MS });
  } catch (err) {
    caught = err as Error & { stage?: string };
  }
  expect(caught).toBeDefined();
  expect(caught!.stage).toBe("rendering");
  expect(caught!.message).toBe(
    `the page's rendering never settled: no progress in ${EXPECTED_STALL_MS}ms,` +
      " and <h1 id=t> was still asking for a paint",
  );
});

test("the readiness wait names the region still presenting", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await page.goto(served.url, { waitUntil: "load" });
  await waitUntilReady(page);
  await renderCheck.call("presentNever", page, "t");

  let caught: (Error & { stage?: string }) | undefined;
  try {
    await waitUntilReadyProbe(page, { timeoutMs: EXPECTED_STALL_MS });
  } catch (err) {
    caught = err as Error & { stage?: string };
  }
  expect(caught).toBeDefined();
  expect(caught!.stage).toBe("presented");
  expect(caught!.message).toBe(
    "the runtime never presented the page after applying its current state:" +
      ` no progress in ${EXPECTED_STALL_MS}ms,` +
      " and its presentation still waited on widget:t:render",
  );
});

test("arrival reading reports a deterministic transition", async ({
  serve,
  watchedBrowser,
}) => {
  const served = await serve(
    leafPage(
      "arrival transition",
      '<h1 id="title">Arrival transition</h1>' +
        '<p id="arrival" style="transition: color 60s linear !important">' +
        "At rest.</p>",
      { head: "<style>#arrival.lf-arrived { color: rgb(72, 48, 24); }</style>" },
    ),
  );
  const arrival = await arrivalFindings(watchedBrowser.unwatched, served.url, {
    onPage: async (p) => {
      await p.addInitScript(`new MutationObserver((_, observer) => {
        const target = document.querySelector("#arrival");
        if (!target) return;
        observer.disconnect();
        getComputedStyle(target).color;
        target.classList.add("lf-arrived");
      }).observe(document, { childList: true, subtree: true });`);
    },
  });
  expect(arrival).toContain(
    "[first visit] color transitioned on p#arrival before presentation",
  );
});

test("rest runs its timer callbacks before reading", async ({ browser, serve }) => {
  const work = 10;
  const served = await serve(leafPage("Rest clock", "<p>Reading</p>"));
  const page = await stillPage(browser, served.url);
  await page.evaluate((factor) => {
    Object.defineProperty(window, "lfWrites", {
      configurable: true,
      set(writes) {
        Object.defineProperty(window, "lfWrites", {
          value: writes,
          writable: true,
          configurable: true,
        });
        setTimeout(() => {
          let total = 0;
          for (let i = 0; i < 500_000 * factor; i += 1) total += Math.sqrt(i);
          Object.assign(window, { restWork: total });
          document.body.setAttribute("data-late", "yes");
        }, 4000);
      },
    });
  }, work);

  const findings = await atRest(page);
  expect(
    findings.some((finding) => finding.includes("data-late")),
    JSON.stringify(findings),
  ).toBe(true);
});

test("rest waits for contained arrival before arming", async ({ browser, serve }) => {
  const source = leafPage(
    "Contained arrival",
    '<lf-sample id="sample"><template id="content" data-sample>' +
      "<p>Example</p></template></lf-sample>",
  );
  const served = await serve(source);
  const page = await stillPage(browser, served.url);
  const child = page.frames()[1]!;
  await waitUntilReady(child);
  await renderCheck.call("deferArrival", child);

  await page.clock.runFor(1100);
  const stage = await child.evaluate(
    () =>
      document
        .querySelector<HTMLScriptElement>("script[data-lf-entry]")
        ?.lfReadiness?.(null, undefined) ?? null,
  );
  expect(stage).toBe("arrived");

  await renderCheck.call("arriveOnReadinessRead", child);
  expect(await atRest(page)).toEqual([]);
  expect(await child.locator("body").getAttribute("data-arrived")).toBe("yes");
});

test("reader state observes behavior without freezing the DOM", async ({
  page,
  serve,
}) => {
  await page.setContent(
    '<main><h1>Reading</h1><label>Draft <input value="kept words"></label>' +
      "<button>Continue</button><button>Continue</button>" +
      "<div id=scroll>Scrollable words</div>" +
      "<div id=editable contenteditable=true>Editable words</div>" +
      "<div hidden>Cached content</div></main>",
  );
  const field = page.getByRole("textbox", { name: "Draft" });
  await field.focus();
  await field.evaluate((node) => {
    (node as HTMLInputElement).setSelectionRange(2, 5, "backward");
  });
  const first = await readerState(page);

  await page.locator("main").evaluate((node) => {
    (node as HTMLElement).dataset["internalEpoch"] = "next";
    node.querySelector("h1")!.innerHTML = "<span>Reading</span>";
  });
  expect(await readerState(page)).toEqual(first);

  const mutations: ReadonlyArray<
    readonly [string, (el: HTMLInputElement) => void, (el: HTMLInputElement) => void]
  > = [
    [
      "value",
      (el) => {
        el.value = "lost words";
      },
      (el) => {
        el.value = "kept words";
      },
    ],
    [
      "selection",
      (el) => {
        el.setSelectionRange(0, 0);
      },
      (el) => {
        el.setSelectionRange(2, 5, "backward");
      },
    ],
    [
      "disabled",
      (el) => {
        el.disabled = true;
      },
      (el) => {
        el.disabled = false;
      },
    ],
  ];
  for (const [label, change, restore] of mutations) {
    await field.evaluate(change);
    expect(await readerState(page), label).not.toEqual(first);
    await field.evaluate(restore);
    await field.focus();
    await field.evaluate((node) => {
      (node as HTMLInputElement).setSelectionRange(2, 5, "backward");
    });
    expect(await readerState(page), label).toEqual(first);
  }

  const button = page.getByRole("button", { name: "Continue" }).first();
  await button.evaluate((node) => {
    (node as HTMLElement).tabIndex = -1;
  });
  expect(await readerState(page), "losing a Tab route must be observable").not.toEqual(
    first,
  );
  await button.evaluate((node) => node.removeAttribute("tabindex"));
  expect(await readerState(page)).toEqual(first);

  const scroll = page.locator("#scroll");
  for (const tabIndex of [-1, 0]) {
    await scroll.evaluate((node, value) => {
      (node as HTMLElement).tabIndex = value;
    }, tabIndex);
    expect(
      await readerState(page),
      "a stale scroll stop must be observable",
    ).not.toEqual(first);
    await scroll.evaluate((node) => node.removeAttribute("tabindex"));
    expect(await readerState(page)).toEqual(first);
  }

  let editable: Locator = page.locator("#editable");
  await editable.evaluate((node) => node.removeAttribute("contenteditable"));
  expect(
    await readerState(page),
    "losing an editing route must be observable",
  ).not.toEqual(first);
  await editable.evaluate((node) => node.setAttribute("contenteditable", "true"));
  expect(await readerState(page)).toEqual(first);

  await button.focus();
  expect(await readerState(page), "focus loss must be observable").not.toEqual(first);
  const onButton = await readerState(page);
  await page.getByRole("button", { name: "Continue" }).last().focus();
  expect(
    await readerState(page),
    "same-name controls have different focus",
  ).not.toEqual(onButton);

  await field.focus();
  await field.evaluate((node) => {
    (node as HTMLInputElement).setSelectionRange(2, 5, "backward");
  });
  await page.locator("main").evaluate((node) => {
    (node as HTMLElement).style.paddingLeft = "20px";
  });
  expect(await readerState(page), "layout history must be observable").not.toEqual(
    first,
  );

  // Labeled native editable: text & Selection independently of focus.
  await page.setContent(
    '<button>Continue</button><div contenteditable role="textbox" ' +
      'aria-label="Editable draft">kept words</div>',
  );
  editable = page.getByRole("textbox", { name: "Editable draft" });
  const continueBtn = page.getByRole("button", { name: "Continue" });
  await continueBtn.focus();
  await page.evaluate(() => getSelection()?.removeAllRanges());
  let before = await readerState(page);
  await editable.evaluate((node) => {
    node.textContent = "lost words";
  });
  expect(
    await readerState(page),
    "editable source loss alone must be observable",
  ).not.toEqual(before);
  await editable.evaluate((node) => {
    node.textContent = "kept words";
  });
  expect(await readerState(page)).toEqual(before);
  await editable.evaluate((node) => {
    node.innerHTML = "<span>kept words</span>";
  });
  expect(await readerState(page), "an editable wrapper has no user effect").toEqual(
    before,
  );

  const selectWords = async (anchor: number, focus: number) => {
    await editable.evaluate(
      (node, [a, f]) => {
        const text = node.querySelector("span")!.firstChild!;
        getSelection()!.setBaseAndExtent(text, a, text, f);
      },
      [anchor, focus] as const,
    );
  };
  await selectWords(5, 2);
  before = await readerState(page);
  await selectWords(0, 0);
  expect(
    await readerState(page),
    "editable selection loss must be observable",
  ).not.toEqual(before);
  await selectWords(5, 2);
  expect(await readerState(page)).toEqual(before);
  await editable.evaluate((node) => {
    node.innerHTML = "<span><span>kept words</span></span>";
    const text = node.querySelector("span span")!.firstChild!;
    getSelection()!.setBaseAndExtent(text, 5, text, 2);
  });
  expect(
    await readerState(page),
    "selection coordinates must survive equivalent wrappers",
  ).toEqual(before);

  for (const [textOffset, elementOffset] of [
    [0, 0],
    [10, 1],
  ] as const) {
    await editable.evaluate((node, offset) => {
      getSelection()!.collapse(node.querySelector("span span")!.firstChild!, offset);
    }, textOffset);
    const textEndpoint = await readerState(page);
    await editable.evaluate((node, offset) => {
      getSelection()!.collapse(node, offset);
    }, elementOffset);
    expect(
      await readerState(page),
      "equivalent element and text endpoints must have the same caret reading",
    ).toEqual(textEndpoint);
  }

  await editable.evaluate((node) => {
    const text = node.querySelector("span span")!.firstChild!;
    getSelection()!.setBaseAndExtent(text, 5, text, 2);
  });
  await continueBtn.focus();
  expect(await page.evaluate(() => getSelection()?.toString())).toBe("pt ");
  before = await readerState(page);
  await editable.evaluate((node) => {
    const text = node.querySelector("span span")!.firstChild as Text;
    text.data = "lost words";
    getSelection()!.setBaseAndExtent(text, 5, text, 2);
  });
  await continueBtn.focus();
  expect(
    await readerState(page),
    "an unfocused editable source loss must be observable",
  ).not.toEqual(before);
  await editable.evaluate((node) => {
    const text = node.querySelector("span span")!.firstChild as Text;
    text.data = "kept words";
    getSelection()!.setBaseAndExtent(text, 5, text, 2);
  });
  await continueBtn.focus();
  expect(await readerState(page)).toEqual(before);
  await page.evaluate(() => getSelection()!.collapseToStart());
  await continueBtn.focus();
  expect(
    await readerState(page),
    "an unfocused editable caret loss must be observable",
  ).not.toEqual(before);

  await page.setContent(
    '<div contenteditable role="textbox" aria-label="Multiline draft">' +
      "first<br>second</div>",
  );
  editable = page.getByRole("textbox", { name: "Multiline draft" });
  await editable.focus();
  await editable.evaluate((node) => getSelection()!.collapse(node, 1));
  before = await readerState(page);
  await editable.evaluate((node) => getSelection()!.collapse(node, 2));
  expect(
    await readerState(page),
    "a caret crossing an explicit break must be observable",
  ).not.toEqual(before);
  let after = await readerState(page);
  await editable.evaluate((node) => {
    node.innerHTML = "<span>first</span><br><span>second</span>";
    getSelection()!.collapse(node, 2);
  });
  expect(
    await readerState(page),
    "linebreak offsets must permit equivalent wrappers",
  ).toEqual(after);
  await editable.evaluate((node) => getSelection()!.collapse(node, 1));
  expect(await readerState(page)).toEqual(before);

  await editable.evaluate((node) => {
    node.innerHTML = "first<br><br><br>second";
    getSelection()!.collapse(node, 2);
  });
  before = await readerState(page);
  await editable.evaluate((node) => getSelection()!.collapse(node, 3));
  expect(
    await readerState(page),
    "a caret crossing an empty line must be observable",
  ).not.toEqual(before);

  await page.setContent(
    '<div contenteditable role="textbox" aria-label="Multiline draft">' +
      "<div>first</div><div>second</div></div>",
  );
  editable = page.getByRole("textbox", { name: "Multiline draft" });
  await editable.focus();
  await editable.evaluate((node) =>
    getSelection()!.collapse(node.firstChild!.firstChild!, 5),
  );
  before = await readerState(page);
  await editable.evaluate((node) =>
    getSelection()!.collapse(node.lastChild!.firstChild!, 0),
  );
  expect(
    await readerState(page),
    "a caret crossing a block line must be observable",
  ).not.toEqual(before);
  after = await readerState(page);
  await editable.evaluate((node) => {
    (node.firstChild as Element).innerHTML = "<span>first</span>";
    (node.lastChild as Element).innerHTML = "<span>second</span>";
    getSelection()!.collapse(node.lastChild!.firstChild!.firstChild!, 0);
  });
  expect(
    await readerState(page),
    "caret geometry must permit equivalent wrappers",
  ).toEqual(after);
  await editable.evaluate((node) =>
    getSelection()!.collapse(node.firstChild!.firstChild!.firstChild!, 5),
  );
  expect(await readerState(page)).toEqual(before);

  // Served `<leaf-text>` closed-root editor exposes its source through its field API.
  const served = await serve(
    leafPage(
      "Reader state",
      '<button>Continue</button><leaf-text aria-label="Draft" ' +
        'style="display:block;width:400px;height:70px"></leaf-text>',
    ),
  );
  await page.goto(served.url);
  await waitUntilReady(page);
  const draft = page.locator('leaf-text[aria-label="Draft"]');
  await draft.evaluate((el) => {
    const f = el as HTMLInputElement;
    f.value = "kept words";
    f.setSelectionRange(2, 5, "backward");
  });
  await page.getByRole("button", { name: "Continue", exact: true }).focus();

  const readFields = async (target: Page) =>
    (await readerState(target)).filter((line) => line.startsWith("field: "));
  const panelFields = (await readFields(page)).filter(
    (line) => !line.includes('"kept words"'),
  );
  const draftReading = async () =>
    (await readFields(page)).filter((line) => !panelFields.includes(line));

  before = await draftReading();
  expect(before).toHaveLength(1);
  await draft.evaluate((el) => {
    const f = el as HTMLInputElement;
    f.value = "lost words";
    f.setSelectionRange(2, 5, "backward");
  });
  expect(
    await draftReading(),
    "an unfocused draft loss must be observable",
  ).not.toEqual(before);
  await draft.evaluate((el) => {
    const f = el as HTMLInputElement;
    f.value = "kept words";
    f.setSelectionRange(2, 5, "backward");
  });
  expect(await draftReading()).toEqual(before);
  await draft.evaluate((el) => {
    (el as HTMLInputElement).setSelectionRange(0, 0);
  });
  expect(
    await draftReading(),
    "an unfocused caret loss must be observable",
  ).not.toEqual(before);
  await draft.evaluate((el) => {
    (el as HTMLInputElement).setSelectionRange(2, 5, "backward");
  });
  expect(await draftReading()).toEqual(before);
});
