/** How the page lays out the tables, facts, metrics and comparison grids an author
 *  writes in plain HTML, in the column and on a phone, in both directions. */
import crypto from "node:crypto";
import type { Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { currentLocationRing } from "../../harness/rings.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  marginsLaidOut,
  openPage,
  rendered,
  resized,
  rootOverflow,
} from "../../harness/waits.ts";
import { solidPng } from "../drafts/helpers.ts";
import { expectClose } from "../threads/support.ts";
import {
  type Box,
  boxes,
  CELLS,
  DESKTOP,
  DIRECTIONS,
  PHONE,
  ringFocus,
  show,
  wideWidth,
} from "./helpers.ts";

test.use({ watchShifts: false });

/** `leafPage` with the document set in `direction`. */
const directedPage = (
  direction: (typeof DIRECTIONS)[number],
  ...page: Parameters<typeof leafPage>
): string =>
  leafPage(...page).replace('<html lang="en">', `<html lang="en" dir="${direction}">`);

const MEASURED = Array.from({ length: 8 }, (_, i) => `<td>measured value ${i}</td>`);
const CAPTURE_PNG = solidPng(600, 300, [210, 220, 235]);
const CAPTURE = `/media/${crypto.createHash("sha256").update(CAPTURE_PNG).digest("hex").slice(0, 16)}.png`;

const cut = (page: Page, selector: string) =>
  page.locator(selector).evaluate((node) => node.scrollWidth - node.clientWidth);

test("facts layout belongs to definition lists", async ({ page, serve }) => {
  // Prose and cards named `facts` keep their flow. An option's rail docks its
  // definition list and leaves an ordinary paragraph its width.
  await show(
    page,
    serve,
    leafPage(
      "Facts and prose",
      `<h1>Queue review</h1>
<div class="prose-box"><p class="facts" id="prose-facts"><b>What we know.</b>
The queue recovered after reverting the timeout change.
<b>The owner confirmed that the shorter connection timeout caused the incident.</b></p></div>
<div class="facts prose-box" id="card-facts"><div id="card-title">24 queued requests</div>
<div id="card-note">The oldest request is waiting for review.</div></div>
<dl class="lf-facts" id="pairs"><dt id="term">Owner</dt><dd id="value">Imani</dd>
<dt>Budget</dt><dd id="second-value">Four hours</dd></dl>
<lf-group id="routes-q" label="What happens to the queue?"><lf-options id="routes">
<lf-option id="route-one" label="Keep the queue"><strong id="route-name">Keep the queue</strong> <dl class="lf-facts" id="option-facts"><dt>Owner</dt><dd>Imani</dd>
<dt>Budget</dt><dd>Four hours</dd></dl><p>Keep the current response budget.</p></lf-option>
<lf-option id="route-two" label="Review the queue"><strong>Review the queue</strong> <p class="facts" id="option-prose">Keep this explanation in the option's full reading
width while the owner checks the oldest requests.</p></lf-option>
</lf-options></lf-group>
<dl class="lf-facts authored-facts"><dt id="authored-term">Owner</dt><dd id="authored-value">Imani</dd></dl>`,
      {
        head: `<style>
.prose-box {inline-size:280px;overflow:hidden;}
p.facts, div.facts {font-size:12px;}
.authored-facts {display:block;}
</style>`,
      },
    ),
  );
  const spill = await page.locator("#prose-facts").evaluate((p) => {
    const range = document.createRange();
    range.selectNodeContents(p);
    const box = p.getBoundingClientRect();
    return Math.max(
      ...[...range.getClientRects()].flatMap((r) => [
        box.left - r.left,
        r.right - box.right,
      ]),
    );
  });
  expect(spill).toBeLessThanOrEqual(1);
  const at = await boxes(page, [
    ...(["card-title", "card-note", "term", "value", "second-value"] as const),
    ...(["route-name", "option-facts", "route-two", "option-prose"] as const),
    ...(["authored-term", "authored-value"] as const),
  ]);
  expect(at["card-note"].top).toBeGreaterThanOrEqual(at["card-title"].bottom);
  expect(at.value.left).toBeGreaterThan(at.term.left);
  expectClose(at.value.left, at["second-value"].left, 1);
  expect(at["option-facts"].left).toBeGreaterThan(at["route-name"].left);
  expect(at["option-prose"].width).toBeGreaterThan(at["route-two"].width * 0.75);
  expect(at["authored-value"].top).toBeGreaterThanOrEqual(at["authored-term"].bottom);
});

for (const direction of DIRECTIONS) {
  test(
    `a table granted room grows from the prose's start edge (${direction})`,
    { tag: direction === "rtl" ? ["@firefox", "@webkit"] : [] },
    async ({ page, serve }) => {
      // Where the page arranges the box itself, as in a cell of its own two-track grid
      // or as an item of that grid, the room beside it is the page's other track, so
      // the table stays in its box and scrolls its columns there. A table written in
      // the other direction stays flush at its holder's start edge, not its own.
      const cells = (tag: string, words: string) =>
        Array.from({ length: 12 }, (_, i) => `<${tag}>${words} ${i}</${tag}>`).join("");
      const grid = `<thead><tr>${cells("th", "Column")}</tr></thead><tbody><tr>${cells("td", "measured value")}</tr></tbody>`;
      const other = direction === "ltr" ? "rtl" : "ltr";
      await show(
        page,
        serve,
        directedPage(
          direction,
          "Tables granted room",
          "<h1>Tables</h1>" +
            '<p id="prose">A paragraph at the measure, long enough to fill the column it ' +
            "stands in from one edge to the other.</p>" +
            `<table id="available" data-width="available">${grid}</table>` +
            `<table id="wide" data-width="wide">${grid}</table>` +
            '<div id="room" data-width="available">The room.</div>' +
            '<table id="narrow" data-width="available"><tr><th>Plan</th><td>60</td></tr></table>' +
            `<table id="turned" dir="${other}" data-width="available">${grid}</table>` +
            '<div class="pair"><div id="beside"><p>Left cell.</p></div>' +
            '<div id="cell"><p>Right cell.</p>' +
            `<table id="celled" data-width="available">${grid}</table></div></div>` +
            '<div class="pair"><p>Left cell.</p>' +
            `<table id="itemed" data-width="available">${grid}</table></div>`,
          {
            head: "<style>.pair { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }</style>",
          },
        ),
        DESKTOP,
      );
      await marginsLaidOut(page);
      const at = await boxes(page, [
        ...(["prose", "room", "available", "wide", "narrow", "turned"] as const),
        ...(["celled", "itemed", "beside", "cell"] as const),
      ]);
      const [start, end] =
        direction === "ltr"
          ? (["left", "right"] as const)
          : (["right", "left"] as const);
      for (const id of ["narrow", "wide", "available", "turned"] as const) {
        expectClose(at[id][start], at.prose[start], 1);
      }
      const wide = await wideWidth(page);
      expectClose(at.wide.width, wide, 1);
      expect(at.available.width).toBeGreaterThan(wide + 50);
      expectClose(at.available[end], at.room[end], 1);
      for (const edge of ["left", "right"] as const) {
        expectClose(at.turned[edge], at.available[edge], 1);
        expectClose(at.celled[edge], at.cell[edge], 1);
        expectClose(at.itemed[edge], at.cell[edge], 1);
      }
      expectClose(at.beside.width, at.cell.width, 1);
      expect(await rootOverflow(page)).toBe(0);
      // A focus ring beside the tables leaves nothing to scroll sideways either.
      await ringFocus(page, "prose");
      expect(await rootOverflow(page)).toBe(0);
    },
  );

  test(
    `a scrolling breakout table keeps its caption in its scrollport (${direction})`,
    { tag: direction === "rtl" ? ["@firefox", "@webkit"] : [] },
    async ({ page, serve }) => {
      // A list item and a quotation hold a table to their own width. Each holder's
      // table scrolls alone, so one page holds all three.
      const table = (holder: string) =>
        `<table id="${holder}" data-width="available">` +
        "<caption>Services in the migration, by stage, with their owners and windows</caption>" +
        `<tr>${MEASURED.join("")}</tr></table>`;
      await show(
        page,
        serve,
        directedPage(
          direction,
          "Caption",
          "<h1>Tables</h1><p>A paragraph at the measure.</p>" +
            table("flow") +
            `<ol><li>An item holding the table.${table("list-item")}</li></ol>` +
            "<blockquote><p>A quotation holding the table.</p>" +
            `${table("quotation")}</blockquote>`,
        ),
        PHONE,
      );
      for (const holder of ["flow", "list-item", "quotation"]) {
        await test.step(holder, async () => {
          expect(await cut(page, `#${holder}`)).toBeGreaterThan(0);
          for (const end of [0, direction === "rtl" ? -10_000 : 10_000]) {
            const table = page.locator(`#${holder}`);
            await table.evaluate((node, x) => {
              node.scrollLeft = x;
            }, end);
            await rendered(page);
            const past = await table.evaluate((node) => {
              const box = node.getBoundingClientRect();
              const caption = node.querySelector("caption")!.getBoundingClientRect();
              return Math.max(box.left - caption.left, caption.right - box.right);
            });
            expect(past).toBeLessThanOrEqual(1);
          }
        });
      }
      expect(await rootOverflow(page)).toBe(0);
    },
  );
}

test(
  "a scrolling table keeps a minus with its money on a phone",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const cells = ["-$2,345,678", "−£1,111,111", "+$1,234,567", "-€9,876,543"];
    await show(
      page,
      serve,
      leafPage(
        "Money",
        '<h1>Money</h1><table id="money"><caption>' +
          "Average takings a day in each quarter, before and since 12 October" +
          '</caption><tbody><tr><th scope="row">Quarter</th>' +
          cells.map((cell) => `<td align="right">${cell}</td>`).join("") +
          "</tr></tbody></table>",
      ),
      PHONE,
    );
    await expect(page.locator("#money")).toHaveAttribute("data-lf-more-after", "");
    const read = await page.locator("#money").evaluate((table) => {
      const lines = (element: Element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return [...range.getClientRects()];
      };
      return {
        lines: [...table.querySelectorAll("td")].map((cell) => lines(cell).length),
        spare:
          table.getBoundingClientRect().right -
          Math.max(...lines(table.querySelector("caption")!).map((line) => line.right)),
      };
    });
    expect(read.lines).toEqual([1, 1, 1, 1]);
    expect(read.spare).toBeGreaterThanOrEqual(24);
  },
);

test("a table's caption reads at its cells' size and colour", async ({
  page,
  serve,
}) => {
  await show(
    page,
    serve,
    leafPage(
      "Captions",
      "<h1>Captions</h1><table><caption>Agents that set no working " +
        "directory</caption><thead><tr><th>Agent</th><th>Result</th></tr>" +
        "</thead><tbody><tr><td>Codex</td><td>Refused</td></tr></tbody></table>",
    ),
  );
  const type = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((node) => {
        const { fontSize, color } = getComputedStyle(node);
        return { size: parseFloat(fontSize), color };
      });
  const [caption, cell] = [await type("caption"), await type("td")];
  expect(caption.size).toBeGreaterThanOrEqual(cell.size);
  expect(caption.color).toBe(cell.color);
});

for (const direction of DIRECTIONS) {
  test(`a scrolling table keeps its row names in view (${direction})`, async ({
    page,
    serve,
  }) => {
    const heads = MEASURED.map((_, i) => `<th>Measure ${i}</th>`).join("");
    const rows = [0, 1, 2].map(
      (n) =>
        `<tr><th scope="row" id="name-${n}">run ${n}</th>${MEASURED.join("")}</tr>`,
    );
    await show(
      page,
      serve,
      directedPage(
        direction,
        "Runs",
        `<h1>Runs</h1><table id="runs"><thead><tr><th id="corner">Run</th>${heads}</tr></thead>` +
          `<tbody>${rows.join("")}</tbody></table>`,
      ),
      PHONE,
    );
    const table = page.locator("#runs");
    expect(await cut(page, "#runs")).toBeGreaterThan(0);
    await table.evaluate(
      (node, x) => {
        node.scrollLeft = x;
      },
      direction === "rtl" ? -10_000 : 10_000,
    );
    await rendered(page);
    const names = await table.evaluate((node) => {
      const box = node.getBoundingClientRect();
      const start = getComputedStyle(node).direction === "rtl" ? "right" : "left";
      return [...node.querySelectorAll("tr > :first-child")].map((name) => {
        const r = name.getBoundingClientRect();
        const hit = document.elementFromPoint(
          r.left + r.width / 2,
          r.top + r.height / 2,
        );
        return {
          id: name.id,
          pinned: Math.abs(r[start] - box[start]) <= 0.5,
          onTop: name.contains(hit),
        };
      });
    });
    expect(names).toEqual(
      ["corner", "name-0", "name-1", "name-2"].map((id) => ({
        id,
        pinned: true,
        onTop: true,
      })),
    );

    // The fade past the names clears toward the columns. It goes while focus is in the
    // table, as the table's mask does, for a control holding focus in its own shadow
    // tree too, which `:has()` can't see into.
    const fade = () =>
      page.locator("#name-0").evaluate((name) => {
        const { content, backgroundImage } = getComputedStyle(name, "::after");
        return { content, backgroundImage };
      });
    const toward = direction === "ltr" ? "to right" : "to left";
    const drawn = await fade();
    expect(drawn.content).not.toBe("none");
    expect(drawn.backgroundImage.startsWith(`linear-gradient(${toward}`)).toBe(true);
    await table.evaluate((node) => {
      const cell = node.querySelector("tbody td:last-child")!;
      const root = cell
        .appendChild(document.createElement("div"))
        .attachShadow({ mode: "open" });
      root.innerHTML = "<button>Open</button>";
      root.querySelector("button")!.focus({ preventScroll: true });
    });
    await rendered(page);
    await expect(table).toHaveAttribute("data-lf-more-before", "");
    expect((await fade()).content).toBe("none");
    await expect(table).toHaveCSS("mask-image", "none");
  });
}

test(
  "a control at the end of a scrolled table takes a press",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    // Focus entering a table takes away the fade past its row names. A heading that
    // spans the table has columns under none of it, and its fade must not widen the
    // table, or the control pressed at the table's end slides from under the pointer.
    await show(
      page,
      serve,
      leafPage(
        "Runs",
        `<h1>Runs</h1><table id="runs"><tbody>
<tr><th colspan="10" scope="rowgroup">Overnight</th></tr>
<tr><th scope="row">run 0</th>${MEASURED.join("")}<td><input type="checkbox" aria-label="Keep"></td></tr>
</tbody></table>`,
      ),
      PHONE,
    );
    const table = page.locator("#runs");
    // The fade shows once the table has scrolled, and the end is read with it there.
    for (let pass = 0; pass < 2; pass += 1) {
      await table.evaluate((node) => {
        node.scrollLeft = 10_000;
      });
      await expect(table).toHaveAttribute("data-lf-more-before", "");
      await rendered(page);
    }
    const keep = table.getByRole("checkbox");
    const before = (await keep.boundingBox())!;
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.mouse.down();
    await rendered(page);
    await page.mouse.up();
    await expect(keep).toBeChecked();
    expect(await keep.boundingBox()).toEqual(before);
  },
);

for (const direction of DIRECTIONS) {
  test(`what an outer column draws outside itself stays whole (${direction})`, async ({
    page,
    serve,
  }) => {
    // A table clips to its own edges, so its outer cells keep room for what they draw
    // outside themselves: a capture's shadow, which reaches 8px, and a focus ring.
    const capture = `<img src="${CAPTURE}" width="300" height="150" alt="A capture.">`;
    const served = await serve(
      directedPage(
        direction,
        "Captures",
        "<h1>Captures</h1><p>A paragraph at the measure.</p>" +
          `<table id="captures"><tr><td>${capture}</td>` +
          `<td><a href="${CAPTURE}">${capture}</a></td>` +
          `<td><figure>${capture}<figcaption>After.</figcaption></figure></td></tr></table>` +
          '<table id="links"><tr><td><a id="first" href="#a">#3189</a></td>' +
          '<td>A note on the change.</td><td><a id="last" href="#b">#3190</a></td></tr></table>',
      ),
      { files: { [CAPTURE.slice(1)]: CAPTURE_PNG } },
    );
    await openPage(page, served.url);
    expect(await cut(page, "#captures")).toBeLessThanOrEqual(0);
    const room = await page.locator("#captures").evaluate((table) => {
      const box = table.getBoundingClientRect();
      const images = [...table.querySelectorAll("img")].map((image) =>
        image.getBoundingClientRect(),
      );
      return [
        Math.min(...images.map((image) => image.left)) - box.left,
        box.right - Math.max(...images.map((image) => image.right)),
      ];
    });
    expect(Math.min(...room)).toBeGreaterThanOrEqual(8 - 0.5);

    await page.keyboard.press("Tab"); // keyboard modality, so focus draws its ring
    for (const link of ["#first", "#last"]) {
      await page.locator(link).focus();
      expect(await currentLocationRing(page)).toMatchObject({ cuts: [] });
    }
  });

  test(`a table's rows span the prose and its outer words stand in alike (${direction})`, async ({
    page,
    serve,
  }) => {
    const words = "Each column holds enough words to fill its share of the measure. ";
    await show(
      page,
      serve,
      directedPage(
        direction,
        "Columns",
        `<h1>Columns</h1><p id='prose'>${words.repeat(4)}</p>` +
          '<div><table id="columns"><thead><tr><th scope="col">Name</th>' +
          '<th scope="col">Note</th><th scope="col">More</th></tr></thead>' +
          `<tbody><tr><td>${words}</td><td>${words}</td><td>${words}</td></tr></tbody></table></div>`,
      ),
    );
    // Each distance is measured inward from the prose's edge on that side.
    const rows = await page.locator("#columns").evaluate((table) => {
      const rtl = getComputedStyle(table).direction === "rtl";
      const prose = document.getElementById("prose")!.getBoundingClientRect();
      const inward = (box: { left: number; right: number }) => {
        const [left, right] = [box.left - prose.left, prose.right - box.right];
        return rtl ? { start: right, end: left } : { start: left, end: right };
      };
      return [...table.querySelectorAll("tr")].map((row) => {
        const [first, last] = [row.firstElementChild!, row.lastElementChild!];
        const range = document.createRange();
        range.selectNodeContents(first);
        const cell = last.getBoundingClientRect();
        const { paddingLeft, paddingRight } = getComputedStyle(last);
        return {
          line: [
            inward(first.getBoundingClientRect()).start,
            inward(last.getBoundingClientRect()).end,
          ] as const,
          words: [
            inward(range.getBoundingClientRect()).start,
            inward({
              left: cell.left + parseFloat(paddingLeft),
              right: cell.right - parseFloat(paddingRight),
            }).end,
          ] as const,
        };
      });
    });
    expect(rows).toHaveLength(2);
    for (const { line, words: inset } of rows) {
      expectClose(line[0], 0, 0.5);
      expectClose(line[1], 0, 0.5);
      expect(inset[0]).toBeGreaterThan(0.5);
      expectClose(inset[0], inset[1], 0.5);
    }
  });
}

test(
  "an unbreakable label stays in its header, tile or facts",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const url =
      "https://metrics.example.com/d/9f8b7c6d5e4a3b2c1d0e/payments-api_checkout_p95";
    await show(
      page,
      serve,
      leafPage(
        "long labels",
        `<header><h1>This week</h1><p>${url}</p></header>` +
          '<div><div class="cells">' +
          `<dl id="long" class="lf-metric"><dt>${url}</dt><dd><strong>1</strong> ` +
          `<small>${url}</small></dd></dl>` +
          '<dl id="next" class="lf-metric"><dt>errors</dt><dd><strong>2</strong>' +
          "</dd></dl></div>" +
          `<dl id="facts" class="lf-facts"><dt>${url}</dt><dd>Imani</dd></dl></div>`,
        { head: CELLS, layout: "workspace" },
      ),
      PHONE,
    );
    const read = await page.evaluate(() => {
      const box = (selector: string) =>
        document.querySelector(selector)!.getBoundingClientRect();
      const words = document.createRange();
      words.selectNodeContents(document.getElementById("long")!);
      return {
        wide: document.documentElement.scrollWidth,
        spare: box("#next").left - words.getBoundingClientRect().right,
        value: box("#facts dd").width / box("#facts").width,
      };
    });
    expect(read.wide).toBe(390);
    expect(read.spare).toBeGreaterThanOrEqual(0);
    expect(read.value).toBeGreaterThan(0.5);
  },
);

test(
  "a row of metrics sets every figure on one line",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const tile = (id: string, label: string, figure: string, change = "") =>
      `<dl id="${id}" class="lf-metric"><dt>${label}</dt><dd><strong>${figure}</strong>${change}</dd></dl>`;
    await show(
      page,
      serve,
      leafPage(
        "metrics",
        '<h1>This week</h1><div class="cells">' +
          tile("short", "checks", "12", " <small>change: +3</small>") +
          tile(
            "long",
            "open failures across every regional cluster since the last release",
            "2",
          ) +
          tile("plain", "duration", "4 min") +
          "</div>" +
          '<div id="custom-metrics"><div class="metric" id="custom-metric">' +
          '<div>Pages per month</div><div class="number">37</div>' +
          "<small>Today’s configuration</small></div>" +
          '<dl class="lf-metric" id="qualified-metric"><dt>Error rate</dt>' +
          "<dd><strong>0.42%</strong></dd><small>Baseline 0.31%</small></dl></div>",
        {
          head: `${CELLS}<style>
#custom-metrics { display: grid; grid-template-columns: repeat(2, 1fr); }
#custom-metrics .metric { padding: 12px; background: var(--lf-card); }
#custom-metrics .number { font-size: 29px; }
</style>`,
        },
      ),
      DESKTOP,
    );
    const [short, long, plain] = await page
      .locator(".cells > dl")
      .evaluateAll((tiles) =>
        tiles.map((node) => {
          const label = document.createRange();
          label.selectNodeContents(node.querySelector("dt")!);
          return {
            lines: new Set([...label.getClientRects()].map((r) => Math.round(r.top)))
              .size,
            figure: Math.round(
              node.querySelector("strong")!.getBoundingClientRect().top,
            ),
          };
        }),
      );
    expect(long!.lines).toBeGreaterThan(short!.lines);
    expect([short!.figure, plain!.figure]).toEqual([long!.figure, long!.figure]);
    // Neither a page's div.metric card nor an extra qualification fits the
    // definition-list idiom's two-row subgrid.
    for (const id of ["custom-metric", "qualified-metric"]) {
      const parts = await page
        .locator(`#${id} > *`)
        .evaluateAll((nodes) =>
          nodes.map((node) => node.getBoundingClientRect().toJSON() as Box),
        );
      expect(parts).toHaveLength(3);
      expect(parts[0]!.bottom).toBeLessThanOrEqual(parts[1]!.top + 1);
      expect(parts[1]!.bottom).toBeLessThanOrEqual(parts[2]!.top + 1);
    }
  },
);

test(
  "a comparison grid aligns matching rows across columns",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    // Matching bands stay level where one side wraps, whatever the grid's own
    // alignment or frame. Children that aren't rendered add no row, tags and samples
    // keep their own size, and seven or more children fall back to ordinary flow.
    await show(
      page,
      serve,
      leafPage(
        "compare",
        `<h1>Comparison</h1>
<div id="pair" class="lf-compare">
  <section class="pane">
    <header id="pair-a-h">Current</header>
    <div id="pair-a-b" style="height:40px">Short body</div>
  </section>
  <section class="pane">
    <header id="pair-b-h">Candidate with a much longer metadata line that wraps across several rows inside a narrow pane</header>
    <div id="pair-b-b" style="height:120px">Tall body</div>
  </section>
  <section hidden><div>1</div><div>2</div><div>3</div><div>4</div><div>5</div><div>6</div><div>7</div></section>
</div>
<fieldset id="choices" class="lf-compare">
  <legend>Timing</legend>
  <article id="ch-a" class="card">
    <label><input type="radio" name="t" value="a" checked> Crisp</label>
    <small class="lf-tag" id="ch-a-tag">220 ms</small>
    <template><p>ignored</p></template>
    <div id="ch-a-b" style="height:30px">A</div>
  </article>
  <article id="ch-b" class="card">
    <label><input type="radio" name="t" value="b"> Much longer candidate label wrapping onto another line here</label>
    <small class="lf-tag">300 ms</small>
    <template><p>ignored</p></template>
    <div id="ch-b-b" style="height:60px">B</div>
  </article>
</fieldset>
<div id="samples" class="lf-compare">
  <figure><figcaption>Short</figcaption><lf-sample id="smp-a" label="a"><div style="height:40px">A</div></lf-sample></figure>
  <figure><figcaption>Longer sample caption wrapping onto multiple lines here right now</figcaption><lf-sample id="smp-b" label="b"><div style="height:140px">B</div></lf-sample></figure>
</div>
<div id="seven" class="lf-compare">
  <div><div>1</div><div>2</div><div>3</div><div>4</div><div>5</div><div id="s7-6">6</div><div id="s7-7">7</div></div>
  <div><div>1</div><div>2</div></div>
</div>
<aside class="lf-callout">
  <div id="framed" class="lf-compare">
    <div><p id="fr-a">First</p><div>A</div></div>
    <div><p id="fr-b">Second</p><div>B</div></div>
  </div>
</aside>
<div class="lf-compare" data-width="available">
  <div id="auto-a"><div>Short</div><div>A</div></div>
  <div id="auto-b"><div>Longer</div><div>B</div></div>
</div>`,
        {
          head: `<style>
#pair, #choices, #samples, #seven, #framed {
  max-inline-size: 520px;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
#pair { align-items: start; }
.pane { border: 1px solid var(--lf-rule); }
.pane > header { padding: 6px; border-bottom: 1px solid var(--lf-rule); }
.card { row-gap: 8px; }
</style>`,
        },
      ),
      { width: 1024, height: 900 },
    );
    await rendered(page);
    const at = await boxes(page, [
      ...(["pair-a-h", "pair-b-h", "pair-a-b", "pair-b-b"] as const),
      ...(["ch-a", "ch-b", "ch-a-b", "ch-b-b", "ch-a-tag"] as const),
      ...(["smp-a", "smp-b", "s7-6", "s7-7", "fr-a", "fr-b"] as const),
      ...(["auto-a", "auto-b"] as const),
    ]);
    expectClose(at["pair-a-h"].bottom, at["pair-b-h"].bottom, 0.5);
    expectClose(at["pair-a-b"].top, at["pair-b-b"].top, 0.5);
    expect(at["pair-a-h"].height, "the longer header wraps").toBeGreaterThan(45);
    expectClose(at["ch-a-b"].top, at["ch-b-b"].top, 0.5);
    expectClose(at["ch-b"].bottom, at["ch-b-b"].bottom, 0.5);
    expect(at["ch-a-tag"].width).toBeLessThan(at["ch-a"].width * 0.6);
    await expect(page.locator("#choices")).toHaveCSS("border-top-width", "0px");
    expectClose(at["smp-a"].top, at["smp-b"].top, 0.5);
    expect(at["smp-a"].height).toBeLessThan(at["smp-b"].height - 40);
    expect(at["s7-6"].height).toBeGreaterThan(0);
    expectClose(at["s7-7"].left, at["s7-6"].left, 0.5);
    expect(at["s7-7"].top).toBeGreaterThanOrEqual(at["s7-6"].bottom - 0.5);
    expectClose(at["fr-a"].top, at["fr-b"].top, 0.5);
    expect(at["auto-b"].left).toBeGreaterThanOrEqual(at["auto-a"].right);

    await resized(page, PHONE.width, PHONE.height);
    await rendered(page);
    const narrow = await boxes(page, ["auto-a", "auto-b"]);
    expect(narrow["auto-b"].top).toBeGreaterThanOrEqual(narrow["auto-a"].bottom);
  },
);

test(
  "a table of prose wraps inside its box",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    // A long caption takes its width from the table's box, not the window's, in a
    // question, in a panel and in a figure granted the page's room.
    const sentence =
      "When a new copy is installed, the update copies each commit and records it. ";
    const row = `<tr><td>${sentence.repeat(2)}</td><td>${sentence}</td></tr>`;
    const table = (id: string) =>
      `<table id="${id}"><caption>${sentence.repeat(3)}</caption>` +
      "<thead><tr><th>Decides</th><th>Can do</th></tr></thead>" +
      `<tbody>${row.repeat(2)}</tbody></table>`;
    await show(
      page,
      serve,
      leafPage(
        "Prose",
        "<h1>Tables of prose</h1>" +
          '<lf-group id="asked" label="Which copy should a session read?"><h2 id="asked-h">Which copy should a session read?</h2>' +
          table("in-ask") +
          '<lf-options id="asked-choice">' +
          '<lf-option id="asked-reload" label="Reload"><strong>Reload</strong> Ask for a reload.</lf-option>' +
          '<lf-option id="asked-leave" label="Leave"><strong>Leave</strong> Keep the old copy.</lf-option>' +
          "</lf-options></lf-group>" +
          `<section id="panel"><h2>Framed</h2>${table("in-panel")}</section>` +
          `<figure data-width="available">${table("in-figure")}</figure>`,
      ),
      DESKTOP,
    );
    for (const id of ["in-ask", "in-panel", "in-figure"]) {
      expect(await cut(page, `#${id}`)).toBeLessThanOrEqual(1);
      const past = await page
        .locator(`#${id}`)
        .evaluate(
          (node) =>
            node.querySelector("tbody tr")!.getBoundingClientRect().right -
            node.getBoundingClientRect().right,
        );
      expect(Math.round(past)).toBeLessThanOrEqual(1);
    }
    expect(await rootOverflow(page)).toBe(0);
  },
);

test(
  "a box sized to its content gives a table its columns' width",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    // A table that were an inline-size container would ask a flex item or an `auto`
    // track for no width.
    const table = (id: string) =>
      `<table id="${id}"><thead><tr><th>Region</th><th>Hosts</th></tr></thead>` +
      "<tbody><tr><td>us-east-1</td><td>14</td></tr></tbody></table>";
    const note = "<p>The compute line is up a fifth since September.</p>";
    await show(
      page,
      serve,
      leafPage(
        "Sized",
        "<h1>Tables in boxes sized to them</h1>" +
          `<div class="row">${table("flexed")}${table("flexed-too")}</div>` +
          `<div class="row"><div><h2>Budget</h2>${table("headed")}</div>${note}</div>` +
          `<div class="tracks">${table("tracked")}${note}</div>`,
        {
          head:
            "<style>.row { display: flex; gap: 16px; align-items: start; }" +
            " .tracks { display: grid; grid-template-columns: auto 1fr; gap: 16px; }</style>",
        },
      ),
      DESKTOP,
    );
    for (const id of ["flexed", "flexed-too", "headed", "tracked"]) {
      expect(await cut(page, `#${id}`)).toBeLessThanOrEqual(1);
      const spare = await page
        .locator(`#${id}`)
        .evaluate(
          (node) =>
            node.getBoundingClientRect().width -
            node.querySelector("tr")!.getBoundingClientRect().width,
        );
      expect(spare).toBeGreaterThanOrEqual(-1);
    }
  },
);
