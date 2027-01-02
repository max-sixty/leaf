/** Document geometry the Layouts give natively, complete before runtime modules
 *  activate. */
import type { Page, Route } from "playwright/test";
import type * as NativeDocumentLayout from "../../in_page/native_document_layout.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage, startWork } from "../harness/serve.ts";
import {
  evaluateProbe,
  expectNear,
  openPage,
  rendered,
  resized,
  rootOverflow,
  scrollSettled,
  waitUntilReady,
} from "../harness/waits.ts";
import { claimPage } from "./margin/helpers.ts";
import { pagePath } from "./startup/helpers.ts";
import { commentOn } from "../harness/actions.ts";

const nativeDocumentLayout = inPage<typeof NativeDocumentLayout>(
  "tests/in_page/native_document_layout.js",
);
const ALL_ENGINES = { tag: ["@firefox", "@webkit"] };

const DOCUMENT =
  '<h1>Review</h1><section id="evidence"><h2>Evidence</h2>' +
  '<p id="prose">The passage keeps its reading measure.</p>' +
  '<lf-worktree-diffs id="wide"><lf-worktree id="tree" label="Changes" path="/work/leaf"' +
  ' status="clean" files="0" additions="0" deletions="0" open><p>Readable before JavaScript.</p>' +
  '</lf-worktree></lf-worktree-diffs></section><p id="after">The next paragraph keeps its place.</p>';

const SHOTS = {
  before:
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300"><rect width="600" height="300" fill="#d2dceb"/></svg>',
  after:
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300"><rect width="600" height="300" fill="#ebd7cd"/></svg>',
};
const SHOT_SRC = {
  before: "/media/0000000000000001.svg",
  after: "/media/0000000000000002.svg",
};

const readMainIdEdges = (page: Page) =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll("main [id]")].map((el) => {
        const b = el.getBoundingClientRect();
        return [el.id, [Math.round(b.left), Math.round(b.right)] as const];
      }),
    ),
  );

test("the native column is placed before widget activation", async ({
  browser,
  serve,
}) => {
  const served = await serve(leafPage("native startup", DOCUMENT));
  const modules = "**/widgets/*.js";
  for (const width of [1600, 720] as const) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const held: Route[] = [];
    const hold = (route: Route) => {
      held.push(route);
    };
    await page.route(modules, hold);
    await page.goto(served.url, { waitUntil: "commit" });
    await page.locator("#prose").waitFor({ state: "visible" });
    await page.locator("#after").waitFor({ state: "attached" });
    await page.waitForFunction(() =>
      performance
        .getEntriesByType("paint")
        .some((e) => e.name === "first-contentful-paint"),
    );

    const readBoxes = () =>
      page.evaluate(() =>
        Object.fromEntries(
          ["prose", "wide", "after"].map((id) => {
            const b = document.getElementById(id)!.getBoundingClientRect();
            return [
              id,
              {
                left: b.left,
                width: b.width,
                ...(id === "after" ? {} : { top: b.top }),
              },
            ];
          }),
        ),
      );
    const before = await readBoxes();
    expect(await page.locator("#tree > p").count(), "the worktree drew early").toBe(1);
    expect(before["prose"]!.width).toBe(Math.min(720, width - 48));
    expect(before["wide"]!.width > before["prose"]!.width).toBe(width === 1600);

    for (const route of held) await route.continue();
    await page.unroute(modules, hold);
    await waitUntilReady(page);
    expect(await page.locator("#tree > p").count(), "the worktree never drew").toBe(0);
    expect(await readBoxes()).toEqual(before);
  }
});

test("a question's words keep the column beside a wider block", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const q = (id: string, held: string) =>
    `<lf-group id="${id}" label="Ship it?"><h2 id="${id}-head">Ship it?</h2>` +
    `<p id="${id}-premise">Because it fits.</p>${held}` +
    `<lf-options id="${id}-options"><lf-option id="${id}-yes">Yes</lf-option></lf-options></lf-group>`;
  const ev = (id: string) =>
    `<div id="${id}-evidence" data-width="available">Evidence.</div>`;
  const served = await serve(
    leafPage(
      "Questions in the flow",
      '<h1>Questions in the flow</h1><p id="prose">Prose sets the column.</p>' +
        `<section>${q("plain", "")}${q("holds", ev("holds"))}${q("wrapped", `<div>${ev("wrapped")}</div>`)}</section>` +
        `<div>${q("kept", ev("kept"))}</div>` +
        `<details open><summary>More</summary><section id="disclosed"><h2 id="disclosed-head">Held in a disclosure</h2>${ev("disclosed")}</section></details>`,
    ),
    { events: [commentOn("disclosed-head")] },
  );
  await openPage(page, served.url);
  await resized(page, 1728, 900);

  const boxes = await readMainIdEdges(page);
  const column = boxes["prose"]!;
  expect(column).toEqual([384, 1104]);
  for (const id of ["plain", "holds", "wrapped", "kept"] as const) {
    for (const part of ["head", "premise", "options"] as const)
      expect(boxes[`${id}-${part}`]).toEqual(column);
  }
  expect(boxes["plain"]).toEqual(column);
  expect(boxes["holds-evidence"]![0]).toBeLessThan(100);
  expect(boxes["holds-evidence"]![1]).toBeGreaterThan(1628);
  expect(boxes["holds"]).toEqual(boxes["holds-evidence"]);
  for (const id of ["wrapped", "kept"] as const) {
    expect(boxes[`${id}-evidence`]).toEqual(column);
    expect(boxes[id]).toEqual(column);
  }
  await claimPage(served, isolatedSession.env);
  await startWork(served, "checking that it fits", { subject: "holds" });
  const marker = page.locator('[data-lf-margin-for="holds"]');
  await expect(marker).toHaveAttribute("data-lf-place", "rail");
  expect((await marker.boundingBox())!.x).toBeLessThan(column[1] + 100);
  expect(boxes["disclosed-evidence"]![1]).toBeGreaterThan(1628);
  await expect(page.locator('[data-lf-margin-for="disclosed-head"]')).toHaveAttribute(
    "data-lf-place",
    "rail",
  );
});

test("a flow written the other way stays in the column", async ({ browser, serve }) => {
  for (const direction of ["ltr", "rtl"] as const) {
    await test.step(direction, async () => {
      const other = direction === "ltr" ? "rtl" : "ltr";
      const q = (id: string, width: string) =>
        `<lf-group id="${id}" dir="${other}" label="Ship it?"><h3 id="${id}-h">Ship it?</h3>` +
        `<div id="${id}-block" data-width="${width}">Evidence.</div>` +
        `<lf-options id="${id}-o"><lf-option id="${id}-y">Yes</lf-option></lf-options></lf-group>`;
      const source = leafPage(
        "Flows written the other way",
        '<h1>Flows written the other way</h1><p id="prose">Prose sets the column.</p>' +
          `<div id="room" data-width="available">Room.</div>${q("reaches", "available")}${q("widens", "wide")}` +
          `<section dir="${other}"><div id="section-block" data-width="available">Evidence.</div></section>`,
      ).replace('<html lang="en">', `<html lang="en" dir="${direction}">`);

      const served = await serve(source);
      const page = await openPage(await browser.newPage(), served.url);
      await resized(page, 1726, 900);
      const boxes = await readMainIdEdges(page);
      const [prose, room] = [boxes["prose"]!, boxes["room"]!];
      expect(room).not.toEqual(prose);
      expect(room[0]).toBeGreaterThanOrEqual(0);
      expect(room[1]).toBeLessThanOrEqual(1726);
      for (const held of [
        "reaches-block",
        "reaches",
        "widens-block",
        "widens",
        "section-block",
        "reaches-h",
        "widens-h",
      ]) {
        expect(boxes[held], held).toEqual(prose);
      }
      expect(await rootOverflow(page)).toBe(0);
    });
  }
});

test("a block in a workspace question fills its region", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Question in a workspace",
      `<header><h1>Question in a workspace</h1><p id="head-bar" style="white-space: nowrap">${"status-token ".repeat(14)}</p></header>` +
        '<div id="region"><lf-toc id="ws-toc"></lf-toc><lf-group id="asked" label="Ship it?"><h2 id="asked-h">Ship it?</h2>' +
        '<p id="prose">Prose inside a wide workspace region stays within the reading measure.</p>' +
        '<div id="wide-evidence" data-width="wide">Evidence.</div>' +
        '<lf-prose-diff id="prose-diff" before="draft-before" after="draft-after"></lf-prose-diff>' +
        '<lf-options id="choice"><lf-option id="yes">Yes</lf-option></lf-options>' +
        '<lf-options id="choice-across" across><lf-option id="a">Option A</lf-option><lf-option id="b">Option B</lf-option></lf-options>' +
        "</lf-group></div>",
      { layout: "workspace" },
    ),
  );
  await served.setData("draft-before", { name: "notes.md", text: "Ship it.\n" });
  await served.setData("draft-after", { name: "notes.md", text: "Ship it now.\n" });
  await openPage(page, served.url);
  await resized(page, 1728, 900);

  const readings = await page.evaluate(() => ({
    width: document.getElementById("region")!.getBoundingClientRect().width,
    measure: Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--lf-col"),
    ),
    tocPosition: getComputedStyle(document.getElementById("ws-toc")!).position,
  }));
  expect(readings.tocPosition).not.toBe("fixed");
  for (const id of ["asked", "wide-evidence", "choice-across"]) {
    expectNear(
      (await page.locator(`#${id}`).boundingBox())!.width,
      readings.width,
      1,
      id,
    );
  }
  for (const id of ["prose", "prose-diff", "choice"]) {
    expectNear(
      (await page.locator(`#${id}`).boundingBox())!.width,
      readings.measure,
      1,
      id,
    );
  }
  expect((await page.locator("#head-bar").boundingBox())!.width).toBeGreaterThan(
    readings.measure,
  );
});

test(
  "a framed image keeps its height as it loads",
  ALL_ENGINES,
  async ({ browser, serve }) => {
    const src = SHOT_SRC.before;
    const img = `<img src="${src}" loading="lazy" width="600" height="300" alt="Wide">`;
    const served = await serve(
      leafPage(
        "Loading",
        `<h1>Loading</h1><div id="room" style="width: 320px"><p>${img}</p><table><tr><td>${img}</td><td>Beside it</td></tr></table><span style="display: inline-block">${img}</span></div>`,
        { head: "<style>#room img { border: 2px solid; padding: 12px; }</style>" },
      ),
      { files: { [src.slice(1)]: SHOTS.before } },
    );
    const context = await browser.newContext();
    const held: Route[] = [];
    await context.route(`**${src}`, (route) => {
      held.push(route);
    });
    // WebKit holds `load` for the second copy of a lazy picture, so wait for Leaf alone.
    const page = await context.newPage();
    await page.goto(served.url, { waitUntil: "commit" });
    await waitUntilReady(page);

    const sizes = () =>
      page.evaluate(() =>
        [...document.querySelectorAll<HTMLImageElement>("#room img")].map(
          (el) => [el.offsetWidth, el.offsetHeight, el.naturalWidth] as const,
        ),
      );
    const before = await sizes();
    expect(before.every(([w, , nat]) => w > 0 && w <= 348 && nat === 0)).toBe(true);
    for (const route of held) await route.continue();
    await page.waitForFunction(() =>
      [...document.querySelectorAll<HTMLImageElement>("#room img")].every(
        (el) => el.naturalWidth > 0,
      ),
    );
    expect((await sizes()).map((s) => s.slice(0, 2))).toEqual(
      before.map((s) => s.slice(0, 2)),
    );
  },
);

test(
  "a lazy image far down the page waits for the reader",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const [near, far] = [SHOT_SRC.before, SHOT_SRC.after];
    const served = await serve(
      leafPage(
        "Pictures",
        `<h1>Pictures</h1><p><img id="near" src="${near}" alt="Near"></p><div style="height: 20000px"></div><p><img id="far" src="${far}" loading="lazy" alt="Far"></p>`,
      ),
      { files: { [near.slice(1)]: SHOTS.before, [far.slice(1)]: SHOTS.after } },
    );
    const context = await browser.newContext();
    const asked: string[] = [];
    context.on("request", (sent) => asked.push(pagePath(sent.url())));
    const page = await openPage(await context.newPage(), served.url);

    const drawn = (id: string) =>
      (document.getElementById(id) as HTMLImageElement).naturalWidth > 0;
    await page.waitForFunction(drawn, "near");
    expect(asked).toContain(near);
    expect(asked).not.toContain(far);
    await page.locator("#far").scrollIntoViewIfNeeded();
    await page.waitForFunction(drawn, "far");
  },
);

test("media keeps its written size until a theme fits it", async ({
  browser,
  serve,
}) => {
  const picture =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='300' height='100'/%3E";
  const source = leafPage(
    "Sizes",
    `<h1>Sizes</h1><div style="width: 800px"><svg id="full" width="100%" height="400" viewBox="0 0 100 100"></svg>` +
      `<svg id="wide" width="1000" height="50" viewBox="0 0 1000 50"></svg>` +
      `<img id="square" width="200" height="200" src="${picture}" alt="Square" />` +
      `<svg id="drawing" class="lf-drawing" width="1000" viewBox="0 0 1000 50"></svg></div>` +
      `<lf-group id="pick"><h2>Which?</h2><lf-options id="screens" across>` +
      `<lf-option id="one"><h3>One</h3><svg id="screen" width="1400" height="300" viewBox="0 0 1400 300"></svg></lf-option>` +
      `<lf-option id="two"><h3>Two</h3></lf-option></lf-options></lf-group>`,
    { layout: null },
  );
  for (const [packages, sizes] of [
    [[], { full: [800, 400], wide: [1000, 50], square: [200, 200] }],
    [["ui"], { full: [800, 800], wide: [800, 40], square: [200, 67] }],
  ] as const) {
    const served = await serve(source, { packages, reading: false });
    const page = await openPage(await browser.newPage(), served.url);
    for (const [name, size] of Object.entries(sizes)) {
      const b = (await page.locator(`#${name}`).boundingBox())!;
      expect([Math.round(b.width), Math.round(b.height)], name).toEqual(size);
    }
    const [card, screen, drawing] = await Promise.all(
      ["#one", "#screen", "#drawing"].map(
        async (s) => (await page.locator(s).boundingBox())!,
      ),
    );
    expect(screen!.x + screen!.width).toBeLessThanOrEqual(card!.x + card!.width);
    expect([drawing!.width, drawing!.height]).toEqual([800, 40]);
  }
});

test("lf-scroll uncaps direct media but keeps table images fitted", async ({
  page,
  serve,
}) => {
  const imgUri =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1200' height='900'%3E%3Crect width='1200' height='900'/%3E%3C/svg%3E";
  const served = await serve(
    leafPage(
      "Scroll media scoping",
      '<h1>Scroll media</h1><div id="direct" class="lf-scroll"><svg id="wide-svg" width="1600" height="80" role="img" aria-label="Wide timeline"></svg></div>' +
        `<div id="table-scroll" class="lf-scroll"><table><tbody><tr><td><img id="cell-before" src="${imgUri}" alt="Before" /></td>` +
        `<td><img id="cell-after" src="${imgUri}" alt="After" /></td></tr></tbody></table></div>`,
    ),
    { packages: ["ui"], reading: false },
  );
  await openPage(page, served.url);
  await resized(page, 1280, 900);

  const r = await page.evaluate(() => {
    const direct = document.getElementById("direct")!;
    const table = document.getElementById("table-scroll")!;
    return {
      directScrollW: direct.scrollWidth,
      directClientW: direct.clientWidth,
      svgW: Math.round(
        document.getElementById("wide-svg")!.getBoundingClientRect().width,
      ),
      tableScrollW: table.scrollWidth,
      tableClientW: table.clientWidth,
      imgW: Math.round(
        document.getElementById("cell-before")!.getBoundingClientRect().width,
      ),
    };
  });
  expect(r.svgW).toBe(1600);
  expect(r.directScrollW).toBeGreaterThan(r.directClientW);
  expect(r.tableScrollW).toBeLessThanOrEqual(r.tableClientW + 1);
  expect(r.imgW).toBeLessThan(r.tableClientW / 2);
});

test("a column on a child of main measures main as its shell", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Layout box",
      '<section id="box" class="layout-column"><h1>Migration plan</h1>' +
        '<p id="prose">Shift one cohort at a time.</p>' +
        '<div id="room" data-width="available">Available evidence.</div>' +
        '<div style="height: 1200px"></div></section>',
      {
        layout: null,
        head:
          "<style>main { max-width: 1200px; margin-inline: auto; border-inline: 100px solid;" +
          " height: 700px; overflow-y: auto; scrollbar-gutter: stable both-edges; }" +
          " main::-webkit-scrollbar { width: 40px; }</style>",
      },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1440, 800);
  const { prose, room } = await readMainIdEdges(page);
  const shell = await page.locator("main").evaluate((main) => {
    const left = main.getBoundingClientRect().left + main.clientLeft;
    return [left, left + main.clientWidth] as const;
  });
  // Each edge holds a gutter: 40px where `::-webkit-scrollbar` sets the bar's width, and
  // none in Firefox, whose bars there take no room.
  expect([1120, 1200]).toContain(shell[1] - shell[0]);
  expect(room).toEqual([shell[0] + 24, shell[1] - 24]);
  expect(prose![1] - prose![0]).toBe(720);
  expect(prose![0]).toBeGreaterThan(room![0]);
  expect(await rootOverflow(page)).toBe(0);
});

test("annotations read the native prose track with authored geometry", async ({
  browser,
  serve,
}) => {
  for (const direction of ["ltr", "rtl"] as const) {
    await test.step(direction, async () => {
      const served = await serve(
        leafPage(
          "authored tracks",
          '<h1>Reading</h1><p id="prose">A paragraph on the prose track.</p>',
          {
            head: `<style>main {direction:${direction};width:1000px;max-width:100%;box-sizing:border-box;padding-inline:43px;--lf-col:34rem;transform:scale(.85);transform-origin:top left}</style>`,
          },
        ),
      );
      const page = await openPage(await browser.newPage(), served.url);
      const reading = await nativeDocumentLayout.call(
        "proseTrack",
        page.locator("#prose"),
      );
      expectNear(reading.computed.left, reading.actual.left, 0.5, reading);
      expectNear(reading.computed.right, reading.actual.right, 0.5, reading);
    });
  }
});

test("column centers its wide band with start floor and isolates nested and print", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Wide band spine",
      '<h1>Spine</h1><p id="prose">Prose at 720px.</p><div id="wide" data-width="wide">Wide band.</div>' +
        '<div id="wrap" data-width="available"><div id="nested" class="layout-column">' +
        '<p id="nested-prose">Nested column.</p><div id="nested-wide" data-width="wide">Nested wide.</div></div></div>',
    ),
  );
  await openPage(page, served.url);
  const read = () =>
    page.evaluate(() => {
      const box = (sel: string) => {
        const r = document.querySelector(sel)!.getBoundingClientRect();
        return {
          left: Math.round(r.left),
          right: Math.round(r.right),
          width: Math.round(r.width),
        };
      };
      return {
        prose: box("#prose"),
        wide: box("#wide"),
        wrap: box("#wrap"),
        nestedProse: box("#nested-prose"),
        nestedWide: box("#nested-wide"),
        panel: box(".lf-floating-panel"),
        overflow:
          document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });

  await resized(page, 600, 900);
  let at = await read();
  expect(at.prose.left).toBe(16);
  expect(at.overflow).toBe(0);

  await resized(page, 964, 900);
  at = await read();
  expect(at.prose).toEqual({ left: 80, right: 800, width: 720 });
  expect(at.wide).toEqual({ left: 80, right: 940, width: 860 });

  await resized(page, 1728, 900);
  at = await read();
  expect(at.prose).toEqual({ left: 384, right: 1104, width: 720 });
  expect(at.wide).toEqual({ left: 384, right: 1344, width: 960 });
  expect(at.wide.left).toBe(1728 - at.wide.right);
  expect(at.overflow).toBe(0);
  expect(at.nestedProse.left - at.wrap.left).toBe(at.wrap.right - at.nestedProse.right);
  expect(at.nestedWide).toEqual(at.nestedProse);
  expectNear(
    (at.panel.left + at.panel.right) / 2,
    (at.prose.left + at.prose.right) / 2,
    1,
    at,
  );

  await page.emulateMedia({ media: "print" });
  const printed = await read();
  expect(printed.prose.left).toBe(1728 - printed.prose.right);
  expect(printed.wide).toEqual(printed.prose);
});

test(
  "a box hidden until-found takes no room until opened",
  ALL_ENGINES,
  async ({ browser, serve }) => {
    const listed = (id: string, body: string) =>
      `<div class="list" id="${id}"><p>One.</p><div class="card" ${body}</div><p>Two.</p></div>`;
    const served = await serve(
      leafPage(
        "Folded",
        '<h1>Report</h1><p><a href="#inside">Box</a> <a href="#:~:text=quokka">Words</a></p>' +
          listed(
            "until-found",
            'id="folded" hidden="until-found"><p id="inside">A quokka.</p>',
          ) +
          listed("plain", "hidden>") +
          '<p id="end">End.</p>',
        {
          head:
            "<style>p { margin: 0; } #end { margin-block: 2000px; } .card { display: grid; box-sizing: content-box;" +
            " block-size: 240px; min-block-size: 170px; margin: 30px; padding: 16px; border: 4px solid; }</style>",
        },
      ),
    );
    const height = (p: Page, id: string) =>
      p.locator(`#${id}`).evaluate((el) => (el as HTMLElement).offsetHeight);

    const first = await openPage(await browser.newPage(), served.url);
    expect(await height(first, "until-found")).toBe(await height(first, "plain"));
    await first.emulateMedia({ media: "print" });
    expect(await height(first, "folded")).toBe(280);

    for (const link of ["Box", "Words"] as const) {
      const p = await openPage(await browser.newPage(), served.url);
      await p.getByRole("link", { name: link }).click();
      await expect(p.locator("#folded")).toBeVisible();
      expect(await height(p, "folded")).toBe(280);
    }
  },
);

for (const hidden of ["", "until-found"] as const) {
  test(
    `hiding a box above the reader leaves what they read in place (hidden=${hidden || "empty"})`,
    ALL_ENGINES,
    async ({ browserName, page, serve }) => {
      test.fail(
        browserName === "webkit" && process.platform === "darwin",
        "browser/browser-support.md, 'An anchored box ends scroll anchoring in WebKit'",
      );
      const served = await serve(
        leafPage(
          "Hidden above",
          '<h1>Report</h1><div id="box"><p>A quokka.</p></div><p id="end">End.</p>',
          {
            head: "<style>#box { block-size: 240px; } #end { margin-block: 2000px; }</style>",
          },
        ),
      );
      await openPage(page, served.url);
      const end = page.locator("#end");
      await end.scrollIntoViewIfNeeded();
      await scrollSettled(page);
      await rendered(page);
      const read = await end.boundingBox();
      await page
        .locator("#box")
        .evaluate((el, value) => el.setAttribute("hidden", value), hidden);
      await rendered(page);
      expect(await end.boundingBox()).toEqual(read);
    },
  );
}

// A wheel or a key that scrolls still loses the place in WebKit (browser-support.md, "A
// layout during a scroll event in WebKit").
test(
  "a box growing above a passage a link opened leaves it in place",
  ALL_ENGINES,
  async ({ page, serve }) => {
    const paragraphs = Array.from(
      { length: 60 },
      (_, i) => `<p id="p${i}">Paragraph ${i}.</p>`,
    ).join("");
    const served = await serve(
      leafPage(
        "Grown above",
        '<h1>Report</h1><p><a id="link" href="#p30">See paragraph 30</a></p>' +
          '<div id="box"></div><lf-toc id="contents"></lf-toc>' +
          `<h2 id="results">Results</h2>${paragraphs}`,
      ),
    );
    await openPage(page, served.url);
    await page.locator("#link").click();
    const reading = page.locator("#p30");
    await expect.poll(async () => (await reading.boundingBox())!.y).toBeLessThan(200);
    await scrollSettled(page);
    const read = await reading.boundingBox();
    await page.locator("#box").evaluate((el) => {
      el.style.blockSize = "400px";
    });
    await rendered(page);
    expect(await reading.boundingBox()).toEqual(read);
  },
);

test(
  "overflow a page sets on its body goes to the window",
  ALL_ENGINES,
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Body overflow",
        '<header id="top">Header</header>' +
          Array.from(
            { length: 80 },
            (_, i) => `<p>Paragraph ${i} of the text.</p>`,
          ).join(""),
        {
          layout: null,
          head:
            "<style>html, body { height: 100%; } body { margin: 0; overflow-x: hidden; } body.modal-open { overflow: hidden; } #top { position: sticky; top: 0; }</style>" +
            '<script>addEventListener("scroll", () => { window.heard = true; }); addEventListener("wheel", () => { window.wheeled = true; });</script>',
        },
      ),
    );
    await openPage(page, served.url);
    await page.mouse.move(300, 300);
    await page.mouse.wheel(0, 400);
    await page.waitForFunction(
      () => scrollY >= 300 && Boolean((window as Window & { heard?: boolean }).heard),
    );
    await scrollSettled(page);
    expect(
      await page.evaluate(
        () => document.getElementById("top")!.getBoundingClientRect().top,
      ),
    ).toBe(0);

    await page.mouse.click(300, 300);
    const before = await page.evaluate(() => scrollY);
    await page.keyboard.press("d");
    await page.waitForFunction((prev) => scrollY > prev + 100, before);
    await scrollSettled(page);

    const left = await page.evaluate(() => scrollY);
    await page.reload();
    await waitUntilReady(page);
    expectNear(await page.evaluate(() => scrollY), left, 2);

    await page.evaluate(() => {
      document.body.className = "modal-open";
      (window as Window & { wheeled?: boolean }).wheeled = false;
    });
    // Wait for macOS WebKit's threaded ScrollingTree to commit `overflow: hidden`
    // before sending the wheel event.
    await rendered(page);
    await page.mouse.wheel(0, 400);
    await page.waitForFunction(() =>
      Boolean((window as Window & { wheeled?: boolean }).wheeled),
    );
    await rendered(page);
    expectNear(await page.evaluate(() => scrollY), left, 2);
  },
);

test("the check reports no sideways scroll where the page hides it", async ({
  browser,
  serve,
}) => {
  const wide = '<div style="width: 3000px; text-align: right">Wide</div>';
  for (const [head, past] of [
    ["", true],
    ["<style>body { overflow-x: hidden; }</style>", false],
  ] as const) {
    const served = await serve(leafPage("Wide", wide, { layout: null, head }));
    const page = await openPage(await browser.newPage(), served.url);
    expect((await rootOverflow(page)) > 0).toBe(past);
    const boxes = await evaluateProbe<Array<{ code: string }>>(page, "misplacedBoxes");
    expect(boxes.some((box) => box.code === "hidden-at-first")).toBe(!past);
  }
});

test("a page's own motion is the page's to stop for a reader who prefers less", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Motion",
      '<h1>Motion</h1><div class="spinner" id="busy"></div>' +
        "<style>@keyframes turn { to { rotate: 1turn } }" +
        ".spinner { width: 20px; height: 20px; animation: turn 1s linear infinite }</style>",
    ),
  );
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator("#busy")).toHaveCSS(
    "animation-iteration-count",
    "infinite",
  );
});

test("paper keeps a heading with what follows and wraps plain preformatted text", async ({
  browserName,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Paper",
      `<h1>Paper</h1><h2 id="heading">Output</h2><pre id="log">${"word ".repeat(80)}</pre>` +
        '<lf-group id="which" label="Which?"><lf-options id="pick"><lf-option id="one">One</lf-option><lf-option id="two">Two</lf-option></lf-options></lf-group>' +
        '<div id="rest"></div>',
    ),
  );
  await openPage(page, served.url);
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("#heading")).toHaveCSS("break-after", "avoid");
  await expect(page.locator("#one")).toHaveCSS("break-inside", "avoid");
  const log = page.locator("#log");
  expect(await log.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);

  test.skip(browserName !== "chromium", "Only Chromium prints to a PDF");
  await page.setViewportSize({ width: 800, height: 1000 });
  await page.locator("#rest").evaluate((rest) => {
    const { bottom } = document.querySelector("main")!.getBoundingClientRect();
    rest.style.blockSize = `${950 - (bottom + scrollY)}px`;
  });
  const pdf = (await page.pdf({ width: "800px", height: "1000px" })).toString("latin1");
  expect(pdf.match(/\/Type\s*\/Page\b(?!s)/g)).toHaveLength(1);
});

test(
  "paper shows all that scrolls on screen, and the page comes back as it was",
  ALL_ENGINES,
  async ({ browserName, page, serve }) => {
    const cells = (tag: string) =>
      Array.from({ length: 20 }, (_, i) => `<${tag}>Trampolining ${i}</${tag}>`).join(
        "",
      );
    const served = await serve(
      leafPage(
        "Paper",
        `<table id="table"><thead><tr>${cells("th")}</tr></thead><tbody><tr>${cells("td")}</tr></tbody></table>
      <div id="board" style="overflow-x:auto"><div style="display:flex">${'<p class="column" style="min-width:260px;overflow-y:auto">Column</p>'.repeat(5)}</div></div>
      <div style="display:grid;grid-template-columns:1fr 100px"><div id="across" style="overflow-x:auto;zoom:0.9"><p style="width:2000px;text-align:end"><span>The far end</span></p></div><p id="beside">Beside</p></div>
      <div id="floated" style="overflow-x:auto;float:left;max-width:300px"><p style="width:900px;text-align:end"><span>The far end</span></p></div>
      <div id="panel" style="display:flex;flex-direction:column;height:60px;min-height:50px"><div id="held" style="flex:1;min-height:0;overflow-y:auto"><p>One</p><p>Two</p><p>Three</p></div><p id="after">After</p></div>
      <div id="row" style="display:flex;height:200px;min-height:100px"><div style="overflow-y:auto;flex:1"><p>A note</p></div><i id="bar" style="width:40px;height:90%"></i></div>
      <div style="position:relative;min-height:200px" id="framed"><div id="placed" style="position:absolute;inset:10px;overflow:auto"><p>Placed</p></div></div>
      <div id="down" style="overflow-y:auto;height:60px"><p>First</p><p>Second</p><p><span>The last line</span></p></div>
      <div id="narrow" style="overflow-x:auto;max-width:300px"><p style="width:900px;text-align:end"><span>The far end</span></p></div>`,
      ),
    );
    // A print dialog opens once and lays the page out for each setting tried in it: the
    // first `beforeprint` and the last `afterprint` are all the page hears of it.
    await page.addInitScript(() => {
      Object.assign(window, { dialog: "" });
      for (const name of ["beforeprint", "afterprint"])
        addEventListener(name, (event) => {
          if ("dialog" in window && window.dialog === name)
            event.stopImmediatePropagation();
        });
    });
    await openPage(page, served.url);
    const author = await page.locator("#across").getAttribute("style");

    await page.evaluate(() => dispatchEvent(new Event("beforeprint")));
    await page.emulateMedia({ media: "print" });
    for (const id of ["table", "across", "down"])
      await expect(page.locator(`#${id}`)).toHaveCSS("overflow-y", "visible");
    await expect(page.locator("#placed")).toHaveCSS("overflow-y", "auto");
    await page.emulateMedia({ media: null });
    await page.evaluate(() => dispatchEvent(new Event("afterprint")));
    await expect(page.locator("#across")).toHaveCSS("overflow-x", "auto");
    await expect(page.locator("#across")).toHaveAttribute("style", author!);
    await expect(page.locator("#down")).toHaveCSS("height", "60px");
    const scrolled = () =>
      page.evaluate(() =>
        ["#table", "#across", "#down", "#narrow"].map((selector) => {
          const { scrollLeft, scrollTop } = document.querySelector(selector)!;
          return [scrollLeft, scrollTop];
        }),
      );
    await page.evaluate(() => {
      document.querySelector("#table")!.scrollLeft = 150;
      document.querySelector("#across")!.scrollLeft = 180;
      document.querySelector("#down")!.scrollTop = 20;
      document.querySelector("#narrow")!.scrollLeft = 90;
    });
    const reading = await scrolled();
    expect(reading.every(([x, y]) => x! + y! >= 20)).toBe(true);

    test.skip(browserName !== "chromium", "Only Chromium prints to a PDF");
    // What the sheet shows is read in its own layout, which the query's change brings: how
    // wide it is, where a browser shrinking the whole page lays out a wider one, and how
    // far the last words of the two wide boxes stand past the room they have.
    const print = async (width: number, silenced: string) => {
      await page.evaluate((dialog) => Object.assign(window, { dialog }), silenced);
      const printed = page.evaluate(
        () =>
          new Promise<{
            sheet: number;
            past: number[];
            down: number;
            over: number;
            own: number[];
            zoom: string;
          }>((done) => {
            const right = (selector: string) =>
              document.querySelector(selector)!.getBoundingClientRect().right;
            const over = (above: string, below: string) =>
              document.querySelector(above)!.getBoundingClientRect().bottom -
              document.querySelector(below)!.getBoundingClientRect().top;
            const read = () =>
              done({
                sheet: document.documentElement.clientWidth,
                past: [
                  right("#table td:last-child") - document.documentElement.clientWidth,
                  right("#across span") - right("#across"),
                  right("#beside") - document.documentElement.clientWidth,
                  right("#floated span") - document.documentElement.clientWidth,
                  right("#board .column:last-child") - right("#board"),
                  right("#narrow span") - right("#narrow"),
                ],
                down: document.querySelector("#down")!.clientHeight,
                own: ["#bar", "#framed"].map(
                  (selector) => document.querySelector(selector)!.clientHeight,
                ),
                over: Math.max(
                  over("#held p:last-child", "#after"),
                  over("#after", "#row"),
                ),
                zoom: getComputedStyle(document.querySelector("#narrow")!).zoom,
              });
            matchMedia("print").addEventListener("change", read, { once: true });
          }),
      );
      await page.pdf({ width: `${width}px`, height: "1000px" });
      const { sheet, past, down, over, own, zoom } = await printed;
      expect(sheet).toBe(width);
      expect(Math.max(...past)).toBeLessThanOrEqual(1);
      expect(down).toBeGreaterThan(60);
      expect(over).toBeLessThanOrEqual(0);
      expect(own).toEqual([180, 200]);
      return Number(zoom);
    };
    const portrait = await print(600, "afterprint");
    const landscape = await print(800, "beforeprint");
    // The narrow box takes the sheet's room, and is measured for each sheet.
    expect(portrait).toBeGreaterThan(0.5);
    expect(landscape).toBeGreaterThan(portrait);
    await expect(page.locator("[data-lf-opens-on-paper]")).toHaveCount(0);
    await expect(page.locator("#across")).toHaveAttribute("style", author!);
    await expect.poll(scrolled).toEqual(reading);
  },
);

test(
  "paper keeps the colors that say something and saves the ink of large grounds",
  ALL_ENGINES,
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Paper",
        `<style>body { background: #faf7ef; }</style>
      <p id="tint" style="background:#f6e2a8">Free</p>
      <p id="dark" style="background:#111;color:#fff">Dark words</p>
      <div id="panel" style="background:#1d2b4a;color:#fff"><p>Words</p><i id="chip" style="background:#b33">Late</i></div>`,
      ),
    );
    await openPage(page, served.url);
    await page.evaluate(() => dispatchEvent(new Event("beforeprint")));
    await page.emulateMedia({ media: "print" });
    const adjust = (selector: string) =>
      page
        .locator(selector)
        .evaluate((el) => getComputedStyle(el).getPropertyValue("print-color-adjust"));
    expect(await adjust("#tint")).toBe("exact");
    expect(await adjust("#dark")).toBe("economy");
    expect(await adjust("#panel")).toBe("economy");
    expect(await adjust("#chip")).toBe("exact");
    await expect(page.locator("body")).toHaveCSS(
      "background-color",
      "rgba(0, 0, 0, 0)",
    );
    await page.emulateMedia({ media: null });
    await page.evaluate(() => dispatchEvent(new Event("afterprint")));
    await expect(page.locator("body")).toHaveCSS(
      "background-color",
      "rgb(250, 247, 239)",
    );
  },
);

test(
  "the title leaves out what waits on the user while the page prints",
  ALL_ENGINES,
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "(1) Paper",
        '<lf-group id="which" label="Which?"><lf-options id="pick"><lf-option id="one">One</lf-option><lf-option id="two">Two</lf-option></lf-options></lf-group>',
      ),
    );
    await openPage(page, served.url);
    await expect(page).toHaveTitle("(1) (1) Paper");
    const printing = (name: string) =>
      page.evaluate((name) => {
        dispatchEvent(new Event(name));
        return document.title;
      }, name);
    expect(await printing("beforeprint")).toBe("(1) Paper");
    expect(await printing("afterprint")).toBe("(1) (1) Paper");
    await printing("beforeprint");
    await page.emulateMedia({ media: "print" });
    await page.evaluate(() => (document.title = "Renamed"));
    await rendered(page);
    await expect(page).toHaveTitle("Renamed");
    await printing("afterprint");
    await expect(page).toHaveTitle("(1) Renamed");
    await page.emulateMedia({ media: null });
  },
);
