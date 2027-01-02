/** What the check says of boxes and words that leave the column, the page or the box
 *  that holds them. */
import type { Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { evaluateProbe, openPage, resized, rootOverflow } from "../../harness/waits.ts";
import { asFinding, type ProbeFinding, renderRevision, worded } from "./helpers.ts";

test.use({ watchShifts: false });

interface Widest {
  readonly at: string;
  readonly past: number;
}

interface GeometryReading {
  readonly overflow: number;
  readonly misplaced: readonly ProbeFinding[];
  readonly contained: readonly ProbeFinding[];
  readonly widest?: readonly Widest[];
}

const misplacedBoxes = (page: Page) =>
  evaluateProbe<ProbeFinding[]>(page, "misplacedBoxes");
const geometryReading = (page: Page) =>
  evaluateProbe<GeometryReading>(page, "geometryReading", []);

/** Each finding as `code at`, sorted. */
const placed = (found: readonly ProbeFinding[]) =>
  found.map((f) => `${f.code} ${f.at}`).sort();

test("a box past the page is reported, and one an authored scroller reaches is not", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "compact geometry boundaries",
      `
<h1>Migration plan</h1>
<lf-draft id="draft"><pre>Move the readers first.</pre></lf-draft>
<div id="scroller" style="overflow-x: auto; width: 100%">
  <span id="reachable" style="display: block; width: 700px">Reach by scrolling.</span>
</div>
<div id="root-spill" style="width: 700px">This box leaves the page.</div>
`,
    ),
    { packages: [] },
  );
  await openPage(page, served.url);
  await resized(page, 540, 720);
  expect(
    await page
      .locator("#scroller")
      .evaluate((scroller) => scroller.scrollWidth - scroller.clientWidth),
    "the authored scroller must scroll",
  ).toBeGreaterThan(1);
  // Leaf's margin controls stand outside the column, and none of them is reported.
  expect((await misplacedBoxes(page)).map((f) => f.at)).toEqual([
    "<div id=root-spill>",
  ]);
  expect(await rootOverflow(page)).toBeGreaterThan(1);
});

test("a wide block over the page's own margin furniture is advised about, and one over a fixed contents list is not", async ({
  page,
  serve,
}) => {
  const block = '<div id="wide" data-width="available"><p>Wide comparison</p></div>';
  const overMargin = async (body: string, head = "") => {
    const served = await serve(leafPage("Margins", `<h1>Report</h1>${body}`, { head }));
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    return (await misplacedBoxes(page)).filter(({ at, code }) =>
      [at, code].some((said) => said === "over-margin" || said.includes("own-rail")),
    );
  };
  const rail =
    '<div id="own-rail" style="position: absolute; left: 100%; top: 0; width: 160px;' +
    ' margin-left: 22px; height: 600px">Mine.</div>';
  expect(
    await overMargin(
      rail + block,
      "<style>main { position: relative; max-inline-size: var(--lf-col); margin-inline: auto;" +
        " grid-template-columns: [full-start prose-start] minmax(0, 1fr) [prose-end full-end]; }" +
        " #wide { width: 1080px; max-inline-size: none; }</style>",
    ),
  ).toEqual([
    expect.objectContaining({
      code: "over-margin",
      at: "<div id=wide>",
      marginContent: "<div id=own-rail>",
    }),
  ]);
  expect(
    await overMargin(
      `<lf-toc id="contents"></lf-toc><section id="one"><h2>One</h2>${block}</section>` +
        '<section id="two"><h2>Two</h2><p>More reading.</p></section>',
    ),
  ).toEqual([]);
});

// Shared flows, room already allocated, ordinary tables, code listings and workspace
// cells keep their containment without a word.
test("declared width names the containers that withhold it, as advice", async ({
  page,
  serve,
  watchedBrowser,
}) => {
  const served = await serve(
    leafPage(
      "Contained exhibits",
      `<div class="layout-column">
          <h1>Evidence</h1>
          <div id="plain">
            <table id="wide-table" data-width="wide"><tr><td>Wide evidence</td></tr></table>
            <lf-diff id="declared-wide"><pre>diff --git a/count.py b/count.py
--- a/count.py
+++ b/count.py
@@ -1 +1 @@
-old
+new
</pre></lf-diff>
            <table id="ordinary-table"><tr><td>Ordinary evidence</td></tr></table>
            <lf-code id="listing"><pre>return "cedar"</pre></lf-code>
          </div>
          <aside id="framed" class="lf-callout">
            <table id="framed-table" data-width="wide"><tr><td>Framed evidence.</td></tr></table>
          </aside>
          <div id="wrapper"><section>
            <table id="nested-table" data-width="wide"><tr><td>Nested evidence.</td></tr></table>
          </section></div>
          <section id="flow">
            <div id="wide-flow" data-width="wide">Shared tracks.</div>
            <div id="allocated" data-width="available"><section id="inside-wide">
              <div id="nested-wide" data-width="wide">Already has room.</div>
            </section></div>
          </section>
          <div id="custom-grid" style="display:grid;grid-template-columns:1fr 1fr">
            <p>A companion.</p><div id="grid-wide" data-width="wide">Contained.</div>
          </div>
        </div>
        <div class="layout-workspace"><section id="workspace-cell">
          <div id="workspace-wide" data-width="wide">Uses its workspace cell.</div>
        </section></div>`,
      { layout: null },
    ),
  );
  await openPage(page, served.url);
  const { contained } = await geometryReading(page);
  expect(Object.fromEntries(contained.map((f) => [f.at, f["holders"]]))).toEqual({
    "<table id=wide-table>": ["<div id=plain>"],
    "<lf-diff id=declared-wide>": ["<div id=plain>"],
    "<div id=grid-wide>": ["<div id=custom-grid>"],
    "<table id=framed-table>": ["<aside id=framed>"],
    "<table id=nested-table>": ["<div id=wrapper>"],
  });
  const { findings } = await renderRevision(watchedBrowser.unwatched, served.url);
  const advice = findings.filter((f) => f.code === "contained-space");
  expect(advice.map((f) => f.severity)).toEqual(Array(5).fill("warning"));
  expect(advice[0]!.text).toContain("as a section, article, details or figure");
  expect(advice[0]!.text).toContain("put data-width on the frame");
});

// A wide wrapper keeps the prose's start edge, a figure's caption is exempt, and a
// widget in a figure that declares a width of its own is no words.
test("a widened wrapper that takes its words off the column is advised about", async ({
  page,
  serve,
  watchedBrowser,
}) => {
  const served = await serve(
    leafPage(
      "Words off the column",
      `<h1>Words off the column</h1><p>Prose sets the column.</p>
        <section id="words" data-width="available"><h2>Off</h2><p>Words.</p></section>
        <details id="more" data-width="available" open><summary>More</summary>
          <p>Words.</p></details>
        <section id="flowing"><section id="inner" data-width="available">
          <p>Words.</p></section></section>
        <section id="wide" data-width="wide"><p>Keeps its start edge.</p></section>
        <figure id="pictured" data-width="available"><div>Picture.</div>
          <figcaption>Caption.</figcaption></figure>
        <figure id="drawn" data-width="available">
          <lf-board id="board"><lf-column id="ready" label="Ready"></lf-column></lf-board>
          <figcaption>Caption.</figcaption></figure>
        <section id="boxed" data-width="available"><div data-width="available">
          <p>Words.</p></div></section>
        <div id="exhibit" data-width="available"><table><tr><td>Cell</td></tr></table></div>`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const { contained } = await geometryReading(page);
  expect(
    contained.filter((f) => f.code === "words-off-column").map((f) => f.at),
  ).toEqual([
    "<section id=words>",
    "<details id=more>",
    "<section id=inner>",
    "<section id=boxed>",
  ]);
  const { findings } = await renderRevision(watchedBrowser.unwatched, served.url, {
    desktop: { width: 1440, height: 900 },
  });
  const advice = findings.filter((f) => f.code === "words-off-column");
  expect(advice.map((f) => f.severity)).toEqual(Array(4).fill("warning"));
  expect(advice[0]!.text).toContain("move data-width to the block inside");
});

test("the width sweep reads each width settled, not partway through a transition", async ({
  serve,
  watchedBrowser,
}) => {
  const served = await serve(
    leafPage(
      "Settling",
      `<div id="stage"><p id="prose">Words a fading label passes over.</p>
        <p id="label">A label that fades out</p></div>`,
      {
        head: `<style>
#stage { position: relative; }
#stage > p { margin: 0; }
#label { transition: opacity 60s linear; }
@media (min-width: 1000px) {
  #label { position: absolute; inset: 0 auto auto 0; opacity: 0; }
}
</style>`,
      },
    ),
  );
  const { findings } = await renderRevision(watchedBrowser.unwatched, served.url, {
    desktop: { width: 800, height: 720 },
  });
  expect(findings).toEqual([]);
});

test("blank padding may cross the content edge, and paint and words may not; a clip may cut paint", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Room for focus",
      `
<header><h1>Room for focus</h1></header>
<div id="focus-room" class="probe" style="overflow: auto"><p>Reading stays in the content box.</p></div>
<div id="offscreen-room" class="probe" style="overflow: auto"><div id="offscreen" style="margin-left: 2000px; width: 100px; background: red">Reach by scrolling.</div></div>
<div id="tinted" class="probe" style="background: #eee">Tint.</div>
<div id="bordered" class="probe" style="border: 1px solid">Border.</div>
<div id="indented" class="probe" style="text-indent: -16px">Words outside.</div>
<div id="child-room" class="probe" style="overflow: auto"><p id="child" style="transform: translateX(-16px)">Child outside.</p></div>
<div style="overflow: hidden"><div id="held-room" class="probe"><p>Reading stays in the box.</p></div>
<div id="held-tint" class="probe" style="background: #eee">Tint.</div></div>
`,
      {
        layout: "workspace",
        head: "<style>.probe { margin-inline: -8px; padding-inline: 8px; }</style>",
      },
    ),
  );
  await openPage(page, served.url);
  expect(placed(await misplacedBoxes(page))).toEqual([
    "clipped-out <p id=child>",
    "past-column <div id=bordered>",
    "past-column <div id=indented>",
    "past-column <div id=tinted>",
    "past-column <p id=child>",
  ]);
});

// Turned a quarter, a box shows across what it holds down. One that isn't shown cuts
// nothing.
test("a turned box clips its contents to its turned band", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Turned column",
      `<h1>Turned column</h1>
<div id="turned"><p id="whole">Words the turned box shows whole.</p>
<p id="cut">Words past its foot.</p></div>
<p id="unseen" style="visibility: hidden; overflow: hidden; width: 4em; white-space: nowrap">
Words that aren't shown at all.</p>`,
      {
        head: `<style>
#turned { box-sizing: content-box; width: 100px; height: 400px; border: 10px solid;
  overflow: hidden; rotate: 90deg; margin: -140px auto; }
#turned p { margin: 0; }
#turned #cut { margin-top: 360px; }
</style>`,
      },
    ),
  );
  await openPage(page, served.url);
  expect(placed(await misplacedBoxes(page))).toEqual([
    "hidden-at-first <div id=turned>",
  ]);
});

test("a clipped box a module built is marked as the module's", async ({
  page,
  serve,
}) => {
  const row = "lint → build → unit tests → integration tests → package → release";
  const served = await serve(
    leafPage(
      "Built row",
      `<h1>Built row</h1>
<stage-row id="stages"></stage-row>
<div id="own" class="cut">${row}</div>`,
      {
        head: `<style>.cut { overflow: hidden; white-space: nowrap; font-size: 2rem }
stage-row { display: block }</style>
<script type="module">
customElements.define('stage-row', class extends HTMLElement {
  connectedCallback() {
    const built = document.createElement('div');
    built.className = 'cut';
    built.textContent = ${JSON.stringify(row)};
    this.replaceChildren(built);
  }
});
</script>`,
      },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 400, 800);
  const clipped = (await misplacedBoxes(page)).filter(
    (f) => f.code === "clipped-content",
  );
  expect(Object.fromEntries(clipped.map((f) => [f.at, f["built"] ?? false]))).toEqual({
    "<div id=own>": false,
    "<div> in <stage-row id=stages>": true,
  });
});

// Nothing tells a lost column or row from a carousel's next slide, so each is named as
// hidden at first. A line an edge crosses is lost, and a cropped picture or a fill isn't.
test("the check tells content an edge cuts from content hidden at first", async ({
  serve,
  watchedBrowser,
}) => {
  const slides = (style: string) =>
    ["First", "Second", "Third"]
      .map((n) => `<div style="${style}">${n} slide.</div>`)
      .join("");
  const served = await serve(
    leafPage(
      "Crops and cuts",
      `<h1>Crops and cuts</h1>
<div id="bar" style="overflow: hidden; height: 12px"><div style="height: 12px; background: teal; transform: translateX(-40%)"></div></div>
<div id="crop" style="overflow: hidden; width: 200px; height: 90px"><svg viewBox="0 0 2 1" style="display: block; max-width: none; width: 400px; margin: -50px 0 0 -150px"><rect width="2" height="1"/></svg></div>
<div id="across" style="overflow: hidden"><div style="display: flex">${slides("flex: 0 0 100%")}</div></div>
<div id="down" style="overflow: hidden; height: 60px">${slides("height: 60px")}</div>
<div id="box" style="overflow: hidden"><div id="sales" style="display: flex; width: 660px">
<div style="flex: 0 0 410px">West</div><div>$412 <button id="csv">Export</button></div></div></div>
<div id="column" style="overflow: hidden; max-width: 600px"><div style="display: flex; width: 900px">
<div style="flex: 0 0 300px">Region</div><div style="flex: 0 0 300px">Units</div><div>Revenue</div></div></div>
<div id="rows" style="overflow: hidden; height: 2.5lh"><p style="margin: 0">One.<br>Two.<br>Three.</p></div>`,
    ),
  );
  const { advice } = await renderRevision(watchedBrowser.unwatched, served.url);
  const first = advice.filter((f) => f.code === "hidden-at-first");
  const hides = (id: string) =>
    first
      .filter((f) => f.at === `<div id=${id}>`)
      .map((f) => [f.widths, f.values["content"]]);
  expect(hides("across")).toEqual([
    [
      [360, 1920],
      ["Second slide.", "Third slide."],
    ],
  ]);
  expect(hides("down")).toEqual([
    [
      [360, 1920],
      ["Second slide.", "Third slide."],
    ],
  ]);
  expect(hides("box").at(-1)).toEqual([
    [360, 440],
    ["$412", "<button id=csv>", "Export"],
  ]);
  expect(hides("column")).toEqual([[[360, 1920], ["Revenue"]]]);
  expect(hides("bar").concat(hides("crop"))).toEqual([]);
  expect(
    advice.filter((f) => f.code !== "hidden-at-first").map((f) => [f.code, f.at]),
  ).toEqual([
    ["clipped-content", "<div id=rows>"],
    ["clipped-out", "<div id=sales>"],
    ["clipped-out", "<div> in <div id=column>"],
  ]);
});

// A cell or a slide that clips its own words doesn't answer for the box that hides it.
test("content hidden at first is named though it clips itself", async ({
  serve,
  watchedBrowser,
}) => {
  const own = "overflow: hidden; text-overflow: ellipsis; white-space: nowrap";
  const served = await serve(
    leafPage(
      "Clips within clips",
      `<h1>Clips within clips</h1>
<div id="box" style="overflow: hidden"><table id="sales" style="display: table; width: 660px; table-layout: fixed">
<tr><td style="width: 410px; ${own}">West</td><td style="${own}">$412</td></tr></table></div>
<div id="slides" style="overflow: hidden"><div style="display: flex">${[
        "One",
        "Two",
        "Three",
        "Four",
      ]
        .map((n) => `<div style="flex: 0 0 33.333%; overflow: hidden">${n}</div>`)
        .join("")}</div></div>
<p id="trip" style="height: 1lh; max-width: 20em; overflow: hidden">The trip includes meals
and a hut. Cancellation costs an extra $250.</p>
<p id="address" style="white-space: pre; overflow: hidden">12 Ash Lane
York</p>
<div id="card" style="overflow: hidden"><div class="lf-scroll" style="overflow-x: auto">
<div style="width: 2000px; text-align: end">Scrolled to</div></div></div>`,
    ),
  );
  const { advice } = await renderRevision(watchedBrowser.unwatched, served.url);
  expect(advice.map((f) => [f.code, f.at, f.widths, f.values["content"]])).toEqual([
    ["hidden-at-first", "<div id=slides>", [360, 1920], ["Four"]],
    ["hidden-at-first", "<p id=trip>", [360, 1920], ["a line of <p id=trip>"]],
    ["clipped-out", "<table id=sales>", [480, 480], undefined],
    ["hidden-at-first", "<div id=box>", [360, 440], ["$412"]],
  ]);
});

test("the check names the widths at which the page hides Leaf's controls", async ({
  serve,
  watchedBrowser,
}) => {
  for (const rule of [
    "display: none",
    "translate: 0 50vh",
    "height: 0; overflow: hidden",
  ]) {
    const served = await serve(
      leafPage("Bare on a phone", "<h1>Bare on a phone</h1><p>Words.</p>", {
        head: `<style>@media (max-width: 600px) { .lf-floating-panel { ${rule.replaceAll(/;|$/g, " !important;")} } }</style>`,
      }),
    );
    const { advice } = await renderRevision(watchedBrowser.unwatched, served.url);
    expect(
      advice.map((f) => [f.code, f.widths]),
      rule,
    ).toEqual([["controls-hidden", [360, 600]]]);
  }
});

test("the check finds Leaf's icon where the page seats it", async ({
  serve,
  watchedBrowser,
}) => {
  const served = await serve(
    leafPage(
      "Seated icon",
      "<header><h1>Seated icon</h1><lf-icon></lf-icon></header><p>Words.</p>",
    ),
  );
  const { advice } = await renderRevision(watchedBrowser.unwatched, served.url);
  expect(advice).toEqual([]);
});

interface ClippedControl {
  readonly code: string;
  readonly id: string;
}

test("a boxless wrapper's clip cuts nothing and hides no clip above it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Boxless overflow clip",
      `<h1>Boxless overflow clip</h1>
<div id="boxless-free" style="display: contents; overflow: clip">
  <p id="free-text">Visible words through boxless wrapper.</p>
  <button id="free-btn" type="button">Visible button</button>
</div>
<div id="real-clip" style="width: 120px; height: 60px; overflow: hidden">
  <div id="boxless-inside" style="display: contents; overflow: clip">
    <p id="really-cut" style="width: 240px; margin: 0">Hidden past real clip.</p>
    <button id="really-cut-btn" type="button" style="margin-left: 160px">Hidden button</button>
  </div>
</div>`,
    ),
  );
  await openPage(page, served.url);
  await page.evaluate(() => {
    for (const el of document.querySelectorAll("#free-btn, #really-cut-btn"))
      el.setAttribute("data-lf-offer", "");
  });
  const clippedOut = (await misplacedBoxes(page))
    .filter((f) => f.code === "clipped-out")
    .map((f) => f.at);
  expect(clippedOut).toContain("<p id=really-cut>");
  expect(clippedOut).not.toContain("<p id=free-text>");
  expect(clippedOut).not.toContain("<button id=free-btn>");

  const controls = (await evaluateProbe<ClippedControl[]>(page, "clippedControls"))
    .filter((f) => f.code === "clipped-control")
    .map((f) => f.id);
  expect(controls).toContain("really-cut-btn");
  expect(controls).not.toContain("free-btn");
});

// A closed disclosure draws only its summary. A control in its body, or one a slot
// takes into a fold laid out unseen, is drawn nowhere.
test("a clipped control is reported where the user could be offered it", async ({
  page,
  serve,
}) => {
  const row = (id: string) =>
    `<div style='width: 120px; overflow: hidden'><div id='${id}'></div></div>`;
  const served = await serve(
    leafPage(
      "Clipped in a summary",
      '<h1 id="t">Clipped in a summary</h1>' +
        `<details id="shut"><summary>${row("in-summary")}</summary>${row("in-body")}</details>` +
        `<div inert>${row("in-inert")}</div>` +
        '<div id="slotted"></div>',
    ),
  );
  await openPage(page, served.url);
  await page.evaluate(() => {
    const control = (id: string) => {
      const button = document.createElement("button");
      button.id = `${id}-control`;
      button.dataset["lfOffer"] = "";
      button.textContent = "Pick";
      button.style.cssText = "display: block; width: 300px";
      return button;
    };
    for (const id of ["in-summary", "in-body", "in-inert"])
      document.getElementById(id)!.attachShadow({ mode: "open" }).append(control(id));
    const host = document.getElementById("slotted")!;
    host.attachShadow({ mode: "open" }).innerHTML =
      '<div hidden="until-found" style="content-visibility: visible;' +
      ' visibility: hidden; width: 120px; overflow: hidden"><slot></slot></div>';
    host.append(control("slotted"));
  });
  const clipped = await evaluateProbe<ClippedControl[]>(page, "clippedControls");
  expect(clipped.map((f) => f.id)).toEqual(["in-summary-control"]);
});

// The root's sideways scroll reaches a box sized past the trailing edge, and none
// reaches one pulled off the leading edge.
test("a question spanning its block is a breakout, and a box past the page is not", async ({
  page,
  serve,
}) => {
  const question = (
    id: string,
  ) => `<lf-group id="${id}" label="Which one?"><h2 id="${id}-h">Which one?</h2>
  <figure data-width="wide"><p>Evidence the room holds.</p></figure>
  <lf-options id="${id}-o"><lf-option id="${id}-a">This one</lf-option></lf-options>
</lf-group>`;
  const served = await serve(
    leafPage(
      "Reaching past the column",
      `
<h1>Reaching past the column</h1>
<style>#sized-ask { max-width: 36rem; }</style>
<p>Prose sets the column.</p>
${question("ask")}
${question("sized-ask")}
<div id="bare" style="margin: 0 -600px; padding: 0 600px; text-indent: -600px">Out.</div>
<div id="tinted" style="margin: 0 -600px; padding: 0 600px; background: #eee">Tint.</div>
<div id="sized" style="width: calc(100% + 600px); background: #eee; --lf-block-frame: 1">
  <figure data-width="wide"><p>Evidence that fills the box.</p></figure>
</div>
`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  expect(
    await page.evaluate(
      () =>
        document.getElementById("ask")!.getBoundingClientRect().right -
        document.querySelector("main > p")!.getBoundingClientRect().right,
    ),
    "the question must span its block",
  ).toBeGreaterThan(100);
  expect(placed(await misplacedBoxes(page))).toEqual([
    "hidden-at-first the window",
    "past-column <div id=bare>",
    "past-column <div id=sized>",
    "past-column <div id=tinted>",
  ]);
});

// Inline elements and an SVG's own shapes carry `kind`, so their remedy is one that
// applies to them; a root `<svg>` and other replaced elements don't.
test("an item its content holds past the column is told to drop its minimum", async ({
  page,
  serve,
}) => {
  const line =
    '<div style="overflow-x: auto"><span style="white-space: nowrap">' +
    "2026-11-05T13:04:22Z INFO worker-7 shipped batch 4412 to the export bucket" +
    "</span></div>";
  const served = await serve(
    leafPage(
      "Held out by their content",
      `<h1>Held out by their content</h1>
<div class="row"><div id="flexed"><h2>Log</h2>${line}</div><p id="beside">Beside it.</p></div>
<div class="tracks"><div id="tracked">${line}</div><p id="track-beside">Beside it.</p></div>
<div class="row"><div id="minimum">An item whose minimum the page set.</div></div>
<div id="sized" style="width: 600px">A box the page sized past the column.</div>
<p id="alerts"><a id="long-link" href="https://example.com" style="white-space: nowrap">
  https://example.com/a-very-long-unwrapped-link-segment-past-the-column-edge</a></p>
<p><a id="nowrap-child" href="#"><code style="white-space: nowrap">unbroken-token-inside-inline-code-past-the-column-edge-here</code></a></p>
<p><a id="link-with-icon" href="#" style="white-space: nowrap">https://example.com/unwrapped-link-with-a-trailing-icon-past-column <svg width="14" height="14"></svg></a></p>
<div style="display: contents"><a id="contents-link" href="#" style="white-space: nowrap">https://example.com/unwrapped-link-inside-display-contents-past-col <svg width="14" height="14"></svg></a></div>
<p><a id="img-link" href="#"><img style="width: 900px; height: 20px; max-width: none"></a></p>
<p><span id="inline-block-wrap"><span style="display: inline-block; width: 900px">x</span></span></p>
<p><a id="nested-atomic" href="#"><span style="display: inline"><canvas width="900" height="20" style="max-width: none; width: 900px"></canvas></span></a></p>
<svg id="diagram" width="200" height="40" viewBox="0 0 200 40" style="overflow: visible">
  <text id="edge-label" x="180" y="24">Label sticking far past the column edge</text>
</svg>
<svg id="wide-svg" width="900" height="20" style="max-width: none; width: 900px"></svg>
<canvas id="wide-canvas" width="900" height="20" style="max-width: none; width: 900px"></canvas>`,
      {
        head:
          "<style>.row { display: flex; gap: 16px; }" +
          " .tracks { display: grid; grid-template-columns: auto 1fr; gap: 16px; }" +
          " #minimum { min-width: 600px; }</style>",
      },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 390, 844);
  const past = (await misplacedBoxes(page)).filter((f) => f.code === "past-column");
  expect(
    Object.fromEntries(past.map((f) => [f.at, f["item"] ?? f["kind"] ?? null])),
  ).toEqual({
    "<div id=flexed>": "flex",
    "<p id=beside>": "flex",
    "<div id=tracked>": "grid",
    "<p id=track-beside>": "grid",
    "<div id=minimum>": null,
    "<div id=sized>": null,
    "<a id=long-link>": "inline",
    "<a id=nowrap-child>": "inline",
    "<a id=link-with-icon>": "inline",
    "<a id=contents-link>": "inline",
    "<a id=img-link>": "inline",
    "<span id=inline-block-wrap>": "inline",
    "<a id=nested-atomic>": "inline",
    "<text id=edge-label>": "svg-child",
    "<svg id=wide-svg>": null,
    "<canvas id=wide-canvas>": null,
  });
  expect(past.filter((f) => f["item"] && f["kind"])).toEqual([]);

  const words = worded(past.map(asFinding));
  const said = (at: string) => words.find((f) => f.at === at)!.text;
  expect(said("<div id=flexed>")).toMatch(/min-width: 0.*data-width="wide"/s);
  expect(said("<div id=sized>")).not.toContain("min-width: 0");
});

test("a page that scrolls sideways names the deepest elements that take it there", async ({
  browser,
  page,
  serve,
}) => {
  const nowrap = "unbroken-overflow-token-".repeat(4);
  const served = await serve(
    leafPage(
      "Sideways culprits",
      `<h1>Sideways culprits</h1>
<div id="scroller" style="overflow-x: auto; width: 100%">
  <div id="clipped-huge">Inside a scroller.</div>
</div>
<div id="pinned-wide">Fixed to the viewport.</div>
<div id="leading-off">Past the leading edge.</div>
<svg id="ink-svg" width="200" height="40" viewBox="0 0 200 40" style="overflow: visible">
  <text id="svg-ink" x="1500" y="24">SVG ink overflow</text>
  <foreignObject x="0" y="0" width="200" height="40" style="overflow: visible">
    <div id="foreign-ink" style="width: 1600px">ForeignObject ink overflow</div>
  </foreignObject>
</svg>
<x-overflow-cap id="cap"></x-overflow-cap>
<div id="padded-wrap"><div id="deep-child">Deep child.</div></div>
<p id="nowrap-line">${nowrap}</p>
<div id="fourth-spill">Fourth smaller spill.</div>`,
      {
        head: `<style>
#pinned-wide { position: fixed; top: 0; left: 0; }
@media (max-width: 600px) {
  #clipped-huge { width: 2400px; }
  #pinned-wide { left: 500px; width: 2000px; }
  #leading-off { margin-left: -1500px; width: 200px; }
  #padded-wrap { display: inline-block; padding-right: 20px; }
  #deep-child { width: 900px; }
  #nowrap-line { white-space: nowrap; width: 100%; }
  #fourth-spill { width: 420px; }
}
</style>
<script type="module">
customElements.define("x-overflow-cap", class extends HTMLElement {
  connectedCallback() {
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = \`<style>
      @media (max-width: 600px) {
        .clip { overflow-x: auto; width: 100%; }
        #shadow-clipped { width: 3000px; }
        #capture-lines { width: 1100px; margin: 0; }
      }
    </style>
    <div class="clip"><div id="shadow-clipped">Clipped in shadow.</div></div>
    <div><pre id="capture-lines">capture</pre></div>\`;
  }
});
</script>`,
      },
    ),
    { packages: [] },
  );
  await openPage(page, served.url);
  const clean = await geometryReading(page);
  expect(clean.overflow).toBe(0);
  expect(clean).not.toHaveProperty("widest");

  await resized(page, 390, 844);
  const reading = await geometryReading(page);
  expect(reading.overflow).toBeGreaterThan(0);
  expect(await rootOverflow(page)).toBe(reading.overflow);
  // A child a scroller clips, a box fixed to the window, a drawing's ink and an overhang
  // off the leading edge take the page nowhere.
  const widest = reading.widest!;
  expect(widest.map((f) => f.at)).toEqual([
    "<pre id=capture-lines>",
    "<p id=nowrap-line>",
  ]);
  expect(widest[0]!.past).toBeGreaterThanOrEqual(widest[1]!.past);
  expect(widest[1]!.past).toBeGreaterThan(0);
  // Each box that stands out itself is told to the author as `past-column` instead.
  const misplaced = reading.misplaced.map((f) => f.at);
  expect(misplaced).toContain("<div id=padded-wrap>");
  expect(misplaced).toContain("<div id=fourth-spill>");

  await test.step("a page only misplaced boxes take out names none", async () => {
    const hide = (hidden: boolean) =>
      page.evaluate((hidden) => {
        for (const id of ["cap", "nowrap-line"])
          document.getElementById(id)!.hidden = hidden;
      }, hidden);
    await hide(true);
    const named = await geometryReading(page);
    expect(named.overflow).toBeGreaterThan(0);
    expect(named).not.toHaveProperty("widest");
    await hide(false);
  });

  await test.step("a page scrolled sideways keeps the same reach", async () => {
    await page.evaluate(() => window.scrollTo({ left: 120, behavior: "instant" }));
    expect((await geometryReading(page)).widest).toEqual(widest);
  });

  await test.step("right to left reads the left edge, and a box fixed in a transform", async () => {
    const rtl = await browser.newPage();
    const rtlServed = await serve(
      leafPage(
        "RTL spill",
        `<h1>RTL spill</h1>
<div id="rtl-right" style="margin-right: -1500px; width: 200px">Leading edge.</div>
<div id="rtl-left" style="width: 900px">Scrollable edge.</div>
<div style="transform: translateX(0)">
  <div id="fixed-in-transform" style="position: fixed; right: 0; width: 700px">Fixed.</div>
</div>`,
      ).replace("<html", '<html dir="rtl"'),
      { packages: [] },
    );
    await openPage(rtl, rtlServed.url);
    await resized(rtl, 390, 844);
    const rtlReading = await geometryReading(rtl);
    expect(rtlReading.overflow).toBeGreaterThan(0);
    expect(rtlReading.widest!.map((f) => f.at)).toEqual([
      "<div id=fixed-in-transform>",
    ]);
  });
});

test("text past a misplaced box is a finding of its own", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Text past its box",
      `<h1>Text past its box</h1><p id="line">${"unbroken-overflow-token-".repeat(6)}</p>`,
      { head: "<style>#line { white-space: nowrap; width: 700px; }</style>" },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 390, 844);
  const style = (cssText: string) =>
    page.locator("#line").evaluate((line, cssText) => {
      line.style.cssText = cssText;
    }, cssText);

  const both = await geometryReading(page);
  expect(placed(both.misplaced)).toEqual(["past-column <p id=line>"]);
  expect(both.widest!.map((f) => f.at)).toEqual(["<p id=line>"]);
  await style("width: auto");
  const fitted = await geometryReading(page);
  expect(fitted.misplaced).toEqual([]);
  expect(fitted.widest).toEqual(both.widest);
  await style("width: 700px; white-space: normal");
  const box = await geometryReading(page);
  expect(placed(box.misplaced)).toEqual(["past-column <p id=line>"]);
  expect(box).not.toHaveProperty("widest");
});

// A child can be wider than a narrow authored body and still fit on screen.
test("sideways room is measured at the root scrollport, not the body", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "root scrollport width",
      `
<style>
body { width: 40vw; }
#wide-inside-window { width: 70vw; }
</style>
<h1>Capacity plan</h1>
<div id="wide-inside-window">This box still fits in the viewport.</div>
`,
    ),
  );
  await openPage(page, served.url);
  for (const [width, height] of [
    [1200, 900],
    [540, 720],
  ] as const) {
    await resized(page, width, height);
    expect(
      await page.evaluate(() => document.body.scrollWidth - document.body.clientWidth),
      "the body must be narrower than what it holds",
    ).toBeGreaterThan(0);
    expect(await rootOverflow(page), `${width}px`).toBe(0);
  }
});
