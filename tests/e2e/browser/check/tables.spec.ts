/** How wide a table's columns stand, and where a table too wide for its room scrolls. */
import type { Locator } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  expectNear,
  openPage,
  resized,
  rootOverflow,
  scrollSettled,
} from "../../harness/waits.ts";
import { WIDE_TABLE_PAGE } from "./helpers.ts";

test.use({ watchShifts: false });

const scrollsBy = (box: Locator) =>
  box.evaluate((box) => box.scrollWidth - box.clientWidth);

test("a scrolling table keeps its caption on screen and a status word whole", async ({
  page,
  serve,
}) => {
  const caption =
    "What the final revision demonstrates and what remains to be measured";
  const served = await serve(
    WIDE_TABLE_PAGE.replace(
      '<table id="sessions">',
      `<table id="sessions"><caption>${caption}</caption>`,
    ).replace(
      "</table>",
      "</table><table id='statuses'><tr><td><span class='lf-tag ok'>passed</span></td><td>" +
        "The replay covers every legacy export and the importer's output. ".repeat(3) +
        "</td></tr></table>",
    ),
  );
  await openPage(page, served.url);
  await resized(page, 360, 740);
  const table = page.locator("#sessions");
  const captionShown = () =>
    table.evaluate((t: HTMLTableElement) => {
      const box = t.getBoundingClientRect();
      const cap = t.caption!.getBoundingClientRect();
      return cap.left >= box.left - 1 && cap.right <= box.right + 1;
    });
  expect(await scrollsBy(table), "the table must scroll").toBeGreaterThan(0);
  expect(await captionShown()).toBe(true);
  // `overflow-wrap: anywhere` would let the table squeeze "passed" to "pas" over "sed".
  expect(
    await page
      .locator("#statuses .lf-tag")
      .evaluate((tag) =>
        Math.round(
          tag.getBoundingClientRect().height /
            parseFloat(getComputedStyle(tag).lineHeight),
        ),
      ),
  ).toBe(1);
  await table.evaluate((t) => {
    t.scrollLeft = t.scrollWidth;
  });
  expect(await table.evaluate((t) => t.scrollLeft)).toBeGreaterThan(0);
  await expect.poll(captionShown).toBe(true);
});

test("a table too wide to wrap scrolls inside the wide room", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(WIDE_TABLE_PAGE)).url);
  const table = page.locator("#sessions");

  await test.step("it grows from the prose's start edge no further than the room", async () => {
    const { start, width, room } = await table.evaluate((t) => {
      const main = t.closest("main")!;
      // Its box holds room past its columns for the marks on its rows.
      const { paddingLeft, paddingRight } = getComputedStyle(t);
      const [before, after] = [parseFloat(paddingLeft), parseFloat(paddingRight)];
      const box = t.getBoundingClientRect();
      const edge =
        main.getBoundingClientRect().left +
        parseFloat(getComputedStyle(main).paddingLeft);
      return {
        start: Math.round(box.left + before - edge),
        width: Math.round(box.width - before - after),
        room: parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue("--lf-wide"),
        ),
      };
    });
    expect(start).toBe(0);
    expect(width).toBeLessThanOrEqual(room + 1);
    expect(await scrollsBy(table), "the table must scroll").toBeGreaterThan(0);
    expect(await rootOverflow(page)).toBe(0);
  });

  // A widget's word for a screen reader is out of flow. Were it placed against the page
  // rather than the table that scrolls it, one in a column past the window would widen
  // the page toward a box nobody can see.
  await test.step("a quiet word in its far column stays on its cell", async () => {
    await page.evaluate(() => {
      const cell = [...document.querySelectorAll("#sessions td")].find((td) =>
        td.textContent!.includes("value_number_7"),
      )!;
      const word = Object.assign(document.createElement("span"), {
        id: "planted-quiet",
        className: "lf-ui lf-quiet",
        textContent: "quiet word",
      });
      word.dataset["lfGen"] = "1";
      cell.append(word);
    });
    const read = () =>
      page.locator("#planted-quiet").evaluate((n) => {
        const word = n.getBoundingClientRect();
        const cell = n.closest("td")!.getBoundingClientRect();
        const shown = n.closest("table")!.getBoundingClientRect();
        return {
          onItsCell:
            word.left >= Math.floor(cell.left) && word.right <= Math.ceil(cell.right),
          // The table scrolls to a whole pixel, so a cell ending on a fraction stands
          // that fraction past the box at the end.
          cellShown: cell.left >= shown.left - 1 && cell.right <= shown.right + 1,
        };
      });
    expect(await read()).toEqual({ onItsCell: true, cellShown: false });
    expect(await rootOverflow(page)).toBe(0);
    await table.evaluate((t) => {
      t.scrollLeft = t.scrollWidth;
    });
    expect(await read()).toEqual({ onItsCell: true, cellShown: true });
    expect(await rootOverflow(page)).toBe(0);
  });
});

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

test("a table keeps its columns' natural width wherever it stands", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(FRAMED_TABLES_PAGE)).url);
  const measured = await page.evaluate(() => {
    const at = (id: string) => document.getElementById(id)!;
    const inner = (box: Element) => {
      const s = getComputedStyle(box);
      return (
        box.getBoundingClientRect().right -
        parseFloat(s.paddingRight) -
        parseFloat(s.borderRightWidth)
      );
    };
    /** How far a table's rows stop short of the end of the box that holds them. */
    const short = (id: string, holder: Element = at(id).parentElement!) =>
      Math.round(
        inner(holder) -
          at(id).querySelector("tr:last-child")!.getBoundingClientRect().right,
      );
    const left = (id: string) =>
      at(id).querySelector("tr")!.getBoundingClientRect().left;
    const size = (el: Element) => parseFloat(getComputedStyle(el).fontSize);
    const cell = at("framed").querySelector("td")!;
    const wide = at("wide-framed");
    return {
      short: {
        bare: short("bare"),
        framed: short("framed"),
        allocated: short("allocated", at("allocated")),
        figure: short("figure-table", at("figure-table")),
        asked: short("asked-table"),
        "figure asked": short("figure-asked-table"),
      },
      askedScrolls: ["asked-table", "figure-asked-table"].map(
        (id) => at(id).scrollWidth - at(id).clientWidth,
      ),
      allocatedStart: Math.round(left("allocated") - left("bare")),
      wideScrolls: wide.scrollWidth - wide.clientWidth,
      wideInside: Math.round(
        wide.parentElement!.getBoundingClientRect().right - inner(wide),
      ),
      codeRatio: size(cell.querySelector("code")!) / size(cell),
    };
  });
  for (const [where, short] of Object.entries(measured.short))
    expect.soft(short, where).toBeGreaterThan(100);
  expect(measured.askedScrolls).toEqual([0, 0]);
  expect(measured.allocatedStart).toBe(0);
  expect(measured.wideScrolls).toBeGreaterThan(0);
  expect(measured.wideInside).toBeGreaterThanOrEqual(0);
  expectNear(measured.codeRatio, 0.9, 0.01);
  expect(await rootOverflow(page)).toBe(0);
});

test("a breakout table on a page with no theme keeps its columns' width", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Breakout tables",
      '<p id="prose">The prose column.</p>' +
        '<table id="short" data-width="wide">' +
        "<tr><th>Key</th><th>Value</th></tr><tr><td>name</td><td>leaf</td></tr>" +
        "</table>",
    ),
    { reading: false },
  );
  await openPage(page, served.url);
  const measured = await page.evaluate(() => {
    const prose = document.querySelector("#prose")!.getBoundingClientRect();
    const table = document.querySelector("#short")!;
    const row = table.querySelector("tr")!.getBoundingClientRect();
    return {
      display: getComputedStyle(table).display,
      row: row.width,
      column: prose.width,
      start: row.left - prose.left,
    };
  });
  expect(measured.display).toBe("table");
  expect(measured.row).toBeLessThan(measured.column / 2);
  expect(measured.start).toBeGreaterThanOrEqual(0);
  expect(measured.start).toBeLessThanOrEqual(4);
});

// A page with no theme keeps the browser's table, so on a phone its last column stands
// past the window's edge, where a wheel reaches it as on the open web.
test("a page wider than the window scrolls sideways to its far side", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Shard runs",
      '<table id="runs" style="white-space: nowrap">' +
        "<tr><th>Shard</th><th>Region</th><th>Started</th><th>Duration</th>" +
        '<th>Status</th><th id="owner">Owner</th></tr>' +
        "<tr><td>shard-a</td><td>us-east-1</td><td>2026-11-01 09:14</td>" +
        "<td>14 min 05 s</td><td>passed</td><td>platform-team</td></tr></table>",
      { layout: null },
    ),
    { reading: false },
  );
  await openPage(page, served.url);
  await resized(page, 390, 844);
  const owner = () =>
    page.evaluate(() => {
      const { left, right } = document.querySelector("#owner")!.getBoundingClientRect();
      return { left, past: right - document.scrollingElement!.clientWidth };
    });
  expect((await owner()).past, "the table must outrun the window").toBeGreaterThan(0);
  expect(await rootOverflow(page)).toBeGreaterThan(0);
  await page.locator("#runs td").first().hover();
  await page.mouse.wheel(1000, 0);
  await expect.poll(() => page.evaluate(() => scrollX)).toBeGreaterThan(0);
  await scrollSettled(page, null, "x");
  const after = await owner();
  expect(after.left).toBeGreaterThanOrEqual(0);
  expect(after.past).toBeLessThanOrEqual(0.5);
});

/** The line of each of a code element's drawn pieces, by its top, and the widths. */
const pieces = (code: Locator) =>
  code.evaluate((c) => {
    const range = document.createRange();
    range.selectNodeContents(c.firstChild!);
    const rects = [...range.getClientRects()];
    return {
      lines: new Set(rects.map((r) => Math.round(r.top))).size,
      narrowest: Math.min(...rects.map((r) => r.width)),
    };
  });

// Inline code breaks anywhere in prose. In a table, whose layout measures a column by
// its words, that would squeeze a code column beside prose to a letter a line.
for (const { theme, packages, reading } of [
  { theme: "ui", packages: ["ui"], reading: false },
  { theme: "reading", packages: [], reading: true },
]) {
  test(
    `inline code in a table keeps its words whole beside prose (${theme} theme)`,
    { tag: theme === "reading" ? ["@firefox", "@webkit"] : [] },
    async ({ page, serve }) => {
      const prose =
        "Full-width bottom dock squeezes diff to 551 px (cuts lines 15-19, checks below " +
        "fold); 16 px outer overflow when the footer pin pushes past 800 px; floating " +
        "arrow covers decision header across every run in the comparison.";
      const served = await serve(
        leafPage(
          "Table code",
          `<h1>Table code</h1>
<p>Outside tables <code id="outside">very_long_identifier_name</code> keeps anywhere.</p>
<table id="campaign"><thead><tr><th>Leaf seed</th><th><code id="h-decisive">decisive</code></th><th><code id="h-careful">careful</code></th><th>Recurring defects</th></tr></thead>
<tbody><tr><th scope="row"><code id="r-seed">t-b0</code> (<code id="r-sample">sample-onxb6ql_</code>)</th><td><code id="c-score">Hc</code></td><td><code>Hc</code></td><td>${prose}</td></tr></tbody></table>
<table id="options"><thead><tr><th>Option</th><th>By</th><th>What it does</th></tr></thead>
<tbody><tr><th scope="row"><code>plugin</code></th><td><code id="c-widget">lf-options</code></td><td>${prose}</td></tr>
<tr><th scope="row"><code>output</code></th><td><code>lf-ask</code></td><td>${prose}</td></tr></tbody></table>
<table id="long-sticky"><thead><tr><th>Test</th><th>Status</th><th>Notes</th></tr></thead>
<tbody><tr><th scope="row" id="sticky-long-th"><code>test_every_table_the_theme_sets_honestly_passes_the_gate_and_more_0</code></th><td id="sticky-long-val">ok</td><td>${prose}</td></tr></tbody></table>`,
        ),
        { packages, reading },
      );
      await openPage(page, served.url);
      await expect(page.locator("#outside")).toHaveCSS("overflow-wrap", "anywhere");

      const options = page.locator("#options th[scope=row] > code");
      await expect(options).toHaveCount(2);
      for (const width of [1280, 780]) {
        await resized(page, width, 900);
        const whole = ["#h-decisive", "#h-careful", "#r-seed", "#c-score"].map((id) =>
          page.locator(id),
        );
        for (const code of [...whole, ...(await options.all())])
          expect((await pieces(code)).lines, `${code} at ${width}px`).toBe(1);
        // These two may break, though never mid-word.
        for (const [id, floor] of [
          ["#r-sample", 30],
          ["#c-widget", 15],
        ] as const)
          expect(
            (await pieces(page.locator(id))).narrowest,
            `${id} at ${width}px`,
          ).toBeGreaterThanOrEqual(floor);
      }

      await resized(page, 390, 844);
      const sticky = await page.evaluate(() => {
        const t = document.querySelector("#long-sticky")!;
        t.scrollLeft = t.scrollWidth;
        const th = document.querySelector("#sticky-long-th")!.getBoundingClientRect();
        const td = document.querySelector("#sticky-long-val")!.getBoundingClientRect();
        return {
          room: t.clientWidth,
          name: Math.round(th.width),
          gap: Math.round(td.left) - Math.round(th.right),
        };
      });
      expect(sticky.name, "a row's name leaves its cells room").toBeLessThan(
        sticky.room / 2,
      );
      expect(sticky.gap, "a row's name covers no cell").toBeGreaterThanOrEqual(-1);
    },
  );
}

// With one column beside it, a row's heading isn't pinned, so the cap that a pinned one
// needs would only squeeze it to a strip.
for (const { theme, packages, reading } of [
  { theme: "ui", packages: ["ui"], reading: false },
  { theme: "reading", packages: [], reading: true },
]) {
  test(
    `a two-column table's row headings keep their room on a phone (${theme} theme)`,
    { tag: theme === "reading" ? ["@firefox", "@webkit"] : [] },
    async ({ page, serve }) => {
      const served = await serve(
        leafPage(
          "Checks",
          `<h1>Checks</h1>
<table><thead><tr><th>Try</th><th>Expect</th></tr></thead><tbody>
<tr><th scope="row">Delete an account, then sign in on day 13</th><td>Keep my account brings everything back. The subscription stays cancelled.</td></tr>
<tr><th scope="row" id="stop-job">Stop the job halfway through 40,000 pages</th><td>The next run finishes the rest.</td></tr>
</tbody></table>`,
        ),
        { packages, reading },
      );
      await openPage(page, served.url);
      await resized(page, 402, 714);
      const heading = page.locator("#stop-job");
      await expect(heading).toHaveCSS("position", "static");
      expect(
        await heading.evaluate((th) => th.getBoundingClientRect().width),
      ).toBeGreaterThanOrEqual(115);
      expect((await pieces(heading)).lines).toBeLessThanOrEqual(4);
    },
  );
}

test("the ui theme's tables scroll inside themselves and never widen the page", async ({
  browser,
  page,
  serve,
}) => {
  const ui = { packages: ["ui"], reading: false };
  const columns = Array.from({ length: 7 }, (_, i) => i + 1);
  const served = await serve(
    leafPage(
      "UI tables",
      `<h1>UI tables</h1>
<section><table id="flow-tbl"><caption id="flow-cap">Service latency across regions</caption>
<thead><tr><th>Service</th>${columns.map((i) => `<th>Col ${i}</th>`).join("")}</tr></thead>
<tbody><tr><th scope="row" id="flow-row">checkout-api</th>${columns.map((i) => `<td>value_${i}_data</td>`).join("")}</tr></tbody></table></section>
<div id="card-box" style="max-width:360px"><table id="card-tbl"><tbody><tr>
<td><code>test_every_table_the_theme_sets_honestly_passes_the_gate_and_more</code></td>
<td>Short note explaining what the card checks across viewports.</td></tr></tbody></table></div>
<div id="full-box"><table id="full-tbl" style="display:table;width:100%"><thead><tr><th>Check</th><th>Status</th></tr></thead>
<tbody><tr><td>smoke</td><td>passed</td></tr></tbody></table></div>`,
    ),
    ui,
  );
  await openPage(page, served.url);
  const width = (selector: string) =>
    page.locator(selector).evaluate((box) => box.getBoundingClientRect().width);

  const card = page.locator("#card-tbl");
  for (const window of [1280, 390]) {
    await resized(page, window, 844);
    expect(await rootOverflow(page), `${window}px`).toBe(0);
    await expect(card).toHaveCSS("display", "block");
    expect(await scrollsBy(card), `${window}px`).toBeGreaterThan(0);
    // Past the card by the 2px each side holds for the marks on its rows.
    expect(await width("#card-tbl")).toBeLessThanOrEqual(
      (await width("#card-box")) + 5,
    );
  }

  const flow = page.locator("#flow-tbl");
  await expect(flow).toHaveCSS("display", "block");
  expect(await scrollsBy(flow)).toBeGreaterThan(0);
  await expect(page.locator("#flow-row")).toHaveCSS("position", "sticky");
  expect(
    await flow.evaluate((table) => {
      table.scrollLeft = table.scrollWidth;
      return (
        document.querySelector("#flow-cap")!.getBoundingClientRect().left -
        table.getBoundingClientRect().left
      );
    }),
    "the caption stays on screen",
  ).toBeGreaterThanOrEqual(-1);

  // A page may take the browser's own table to fill a box.
  await expect(page.locator("#full-tbl")).toHaveCSS("display", "table");
  expectNear(await width("#full-tbl > tbody"), await width("#full-box"), 2);

  const workspace = await browser.newPage();
  const workspaceServed = await serve(
    leafPage(
      "UI workspace",
      "<header><h1>Workspace</h1></header>" +
        '<div><table id="ws-tbl"><thead><tr><th>Check</th><th>Status</th></tr></thead>' +
        "<tbody><tr><td>smoke</td><td>passed</td></tr></tbody></table></div>",
      { layout: "workspace" },
    ),
    ui,
  );
  await openPage(workspace, workspaceServed.url);
  await expect(workspace.locator("#ws-tbl")).toHaveCSS("display", "block");
});
