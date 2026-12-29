/** Root tabs, page tabs, side lists and a page's parts: switching views, fragments and
 *  history, the stuck strip and the headers stacked under it, and queue rows and groups. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as Revealing from "../../../in_page/revealing.ts";
import type * as WalkWords from "../../../in_page/walk_words.ts";
import type * as WidgetsTabs from "../../../in_page/widgets_tabs.ts";
import {
  boxOf,
  centre,
  openPanelThread,
  openThreads,
  PANEL_THREAD,
  undo,
  undoOffered,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { mediaPath, solidSvg } from "../../harness/pages.ts";
import { tokenColour } from "../../harness/rings.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  expectNear,
  holdMatching,
  holdMotion,
  holdRoutes,
  openPage,
  paneScrollBehavior,
  rendered,
  resized,
  rootOverflow,
  roundTrip,
  scrollSettled,
  sending,
  told,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { panelSays } from "../drafts/helpers.ts";
import { scrollInstant } from "../margin/helpers.ts";
import { waitNavIdle } from "../threads/support.ts";
import { displayed, rep } from "./helpers.ts";

const revealing = inPage<typeof Revealing>("tests/in_page/revealing.js");
const tabsInPage = inPage<typeof WidgetsTabs>("tests/in_page/widgets_tabs.js");
const walkWords = inPage<typeof WalkWords>("tests/in_page/walk_words.js");

const capitalise = (word: string) => word[0]!.toUpperCase() + word.slice(1);

async function clickCentre(page: Page, locator: Locator): Promise<void> {
  const [x, y] = await centre(locator);
  await page.mouse.click(x, y);
}

const fixturePage = (name: string) =>
  fs.readFileSync(
    path.join(REPO_ROOT, "tests", "fixtures", "pages", `${name}.html`),
    "utf8",
  );

const ROOT_TABS_HTML = fixturePage("root-tabs");
const ROOT_PARTS_HTML = fixturePage("root-parts");

const READING_VIEWS_PAGE = leafPage(
  "Reading views",
  '<h1>Views</h1><p>Shared context.</p><lf-tabs id="views" list="side">' +
    (["A", "B"] as const)
      .map(
        (name) =>
          `<lf-tab id="view-${name.toLowerCase()}" label="${name}">` +
          `${rep(180, (i) => `<p>${name} paragraph ${i}. Reading continues here.</p>`)}</lf-tab>`,
      )
      .join("") +
    "</lf-tabs>",
);

async function beforeTabsUpgrade<T>(
  page: Page,
  url: string,
  visibleSelector: string,
  measure: () => Promise<T>,
): Promise<T> {
  let first!: T;
  await holdRoutes(page, "**/widgets/lf-tabs.js", async (held) => {
    await Promise.all([held, page.goto(url, { waitUntil: "commit" })]);
    await page.locator(visibleSelector).waitFor({ state: "visible" });
    await displayed(page);
    first = await measure();
  });
  await waitUntilReady(page);
  return first;
}

async function stackedHeaders(
  page: Page,
  serve: ServeFixture,
  flow: "page" | "box",
): Promise<void> {
  const inFlow = flow === "page" ? ' flow="page"' : "";
  const filePath = "src/lib.rs";
  const rows = rep(200, (i) => `+    let value_${i} = ${i};\n`);
  const patch =
    `diff --git a/${filePath} b/${filePath}\n--- a/${filePath}\n+++ b/${filePath}\n` +
    `@@ -1 +1,201 @@\n fn main() {\n${rows}`;
  const wide = `+    let wide = ${rep(60, (i) => `term_${i}`, " + ")};\n`;
  const short =
    "diff --git a/src/wide.rs b/src/wide.rs\n--- a/src/wide.rs\n+++ b/src/wide.rs\n" +
    `@@ -1 +1,11 @@\n fn wide() {\n${wide}${rep(9, (i) => `+    let short_${i} = ${i};\n`)}`;

  const served = await serve(
    leafPage(
      "Stacked headers",
      "<h1>Stacked</h1>" +
        (flow === "box" ? "<section>" : "") +
        `<lf-tabs id="tabs"${inFlow}>` +
        `<lf-tab id="diff-tab" label="Diff"><lf-diff id="patch"><pre>${patch}</pre></lf-diff>` +
        `<lf-diff id="wide"><pre>${short}</pre></lf-diff></lf-tab>` +
        '<lf-tab id="notes-tab" label="Notes"><p>Notes.</p></lf-tab></lf-tabs>' +
        (flow === "box" ? "</section>" : "") +
        `<lf-diff id="after-tabs"><pre>${patch}</pre></lf-diff>`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1280, 720);
  await page.waitForFunction(
    () => document.querySelectorAll("lf-diff[data-lf-rendered]").length === 3,
  );
  await expect(page.locator("#tabs")).toHaveCSS(
    "border-left-width",
    flow === "page" ? "0px" : "1px",
  );
}

const WIDE_TABLE_IN_A_FRAMED_SET = leafPage(
  "A wide table in a framed set",
  '<h1>Framed</h1><section><lf-tabs id="views"><lf-tab id="table-tab" label="Table">' +
    "<p>Reading before the table.</p>".repeat(30) +
    `<table id="wide"><thead><tr><th>Row</th>${rep(12, (c) => `<th>Column ${c}</th>`)}</tr></thead><tbody>` +
    rep(
      30,
      (r) =>
        `<tr><td><a id="row-${r}" href="#views">row ${r}</a></td>` +
        `${rep(12, (c) => `<td>column ${c} with some words</td>`)}</tr>`,
    ) +
    "</tbody></table>" +
    "<p>Reading after the table.</p>".repeat(30) +
    '</lf-tab><lf-tab id="other-tab" label="Other"><p>Other.</p></lf-tab>' +
    "</lf-tabs></section>" +
    "<p>After the set.</p>".repeat(30),
);

test("a URL into a hidden root view lands once the view is built", async ({
  browser,
  serve,
}) => {
  const served = await serve(ROOT_TABS_HTML);
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await openPage(page, `${served.url}#evidence-sign-in`);
  await expect(page.locator("#evidence-tab")).not.toHaveAttribute("hidden", /.*/);
  await scrollSettled(page);
  const landing = await page.evaluate(() => ({
    target: document.querySelector("#evidence-sign-in")!.getBoundingClientRect().top,
    edge: Number.parseFloat(
      getComputedStyle(document.scrollingElement!).scrollPaddingTop,
    ),
  }));
  expectNear(landing.target, landing.edge, 1);
});

test("a stuck root tab strip hides what passes under it", async ({ page, serve }) => {
  const served = await serve(ROOT_TABS_HTML);
  await openPage(page, `${served.url}#plan-tab`);
  await resized(page, 1280, 720);
  await scrollInstant(page, 0);
  await scrollSettled(page);
  const atTop = await tabsInPage.call("stripOverHeading", page);
  expectNear(atTop.shown!, atTop.behind.top, 0.5);

  await scrollInstant(page, 600);
  await scrollSettled(page);
  const at = await tabsInPage.call("stripOverHeading", page);
  const targetY =
    (await page.evaluate(() => scrollY)) +
    at.behind.top -
    at.strip.bottom +
    at.behind.height / 2;
  await scrollInstant(page, targetY);
  await scrollSettled(page);
  const stuck = await tabsInPage.call("stripOverHeading", page);
  expectNear(stuck.strip.top, 0, 0.5);
  expect(stuck.behind.top).toBeLessThan(stuck.strip.bottom);
  expect(stuck.strip.bottom).toBeLessThan(stuck.behind.bottom);
  expectNear(stuck.band!, stuck.strip.bottom, 0.5);
  expectNear(stuck.shown!, stuck.strip.bottom, 0.5);

  await page.emulateMedia({ forcedColors: "active" });
  await page.keyboard.press("Tab");
  await page.locator("#root-tabs > .lf-tabstrip .lf-tab-btn").first().focus();
  const readMarks = () =>
    page.evaluate(() => {
      const strip = document.querySelector("#root-tabs > .lf-tabstrip")!;
      const background = getComputedStyle(strip).backgroundColor;
      return [...strip.querySelectorAll(".lf-tab-btn")].map((tab) => {
        const name = getComputedStyle(tab.querySelector(".lf-tab-name")!);
        return {
          selected: tab.getAttribute("aria-selected") === "true",
          marked:
            Number.parseFloat(name.borderBottomWidth) > 0 &&
            name.borderBottomColor !== background,
        };
      });
    });
  for (let i = 0; i < 2; i += 1) {
    const marks = await readMarks();
    expect(
      marks.some((m) => m.selected),
      JSON.stringify(marks),
    ).toBe(true);
    expect(
      marks.every((m) => m.selected === m.marked),
      JSON.stringify(marks),
    ).toBe(true);
    await page.keyboard.press("ArrowRight");
  }
});

for (const flow of ["page", "box"] as const) {
  test(`sticky headers stack so a diff in a tab pins under the strip (${flow})`, async ({
    page,
    serve,
  }) => {
    await stackedHeaders(page, serve, flow);
    const read = await tabsInPage.call("lineUnderHeader", page);
    expectNear(read.head.top, read.strip.bottom, 0.5);
    const { landed } = read;
    expectNear(landed.head, landed.strip + landed.stated, 0.5);
    expect(landed.row).toBeGreaterThan(landed.head);
    expect(read.row.top).toBeLessThan(read.head.bottom);
    expect(read.head.bottom).toBeLessThan(read.row.bottom);
    expectNear(read.shown!, read.head.bottom, 0.5);
    if (flow !== "page") return;

    const focusIn = (id: string) =>
      page.evaluate(async (diffId) => {
        const scroller = document.scrollingElement!;
        const diff = document.getElementById(diffId)!;
        const row = [...diff.querySelectorAll("[data-line]")][150]!;
        row.scrollIntoView({ block: "start", behavior: "instant" });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const controls: Record<string, HTMLElement> = {
          file: diff.querySelector<HTMLElement>(".lf-diff-file > details > summary")!,
        };
        if (diffId === "patch") {
          controls["tab"] = document.querySelector<HTMLElement>(
            '#tabs > .lf-tabstrip [aria-selected="true"]',
          )!;
        }
        const moved: Record<string, number> = {};
        for (const [name, control] of Object.entries(controls)) {
          const before = scroller.scrollTop;
          control.focus();
          await new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          );
          moved[name] = scroller.scrollTop - before;
        }
        return moved;
      }, id);

    await test.step("focus in a stuck header leaves the page where it is", async () => {
      expect(await focusIn("patch")).toEqual({ file: 0, tab: 0 });
      expect(await focusIn("after-tabs")).toEqual({ file: 0 });
    });

    await test.step("Tab from a stuck file header into its code clears the header", async () => {
      await page.evaluate(async () => {
        const root = document.getElementById("wide")!;
        const code = root.querySelector(".lf-text-scroller")!;
        document.scrollingElement!.scrollTop += code.getBoundingClientRect().top - 60;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        root
          .querySelector<HTMLElement>(".lf-diff-file > details > summary")!
          .focus({ preventScroll: true });
      });
      await page.keyboard.press("Tab");
      await rendered(page);
      const code = await page.evaluate(() => {
        const head = document.querySelector("#wide .lf-diff-file > details > summary")!;
        const focused = document.activeElement;
        return {
          scroller: Boolean(focused?.classList.contains("lf-text-scroller")),
          top: focused?.getBoundingClientRect().top ?? -1,
          head: head.getBoundingClientRect().bottom,
        };
      });
      expect(code.scroller).toBe(true);
      expect(code.top).toBeGreaterThanOrEqual(code.head);
    });
  });
}

test(
  "Tab onto a link in a wide table under a framed strip clears the strip",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(WIDE_TABLE_IN_A_FRAMED_SET);
    await openPage(page, served.url);
    await resized(page, 1280, 720);
    await expect(page.locator("#views")).toHaveCSS("border-left-width", "1px");
    await page.evaluate(() =>
      scrollBy({
        top: document.getElementById("wide")!.getBoundingClientRect().top - 100,
        behavior: "instant",
      }),
    );
    await scrollSettled(page);
    await page.evaluate(() => {
      const strip = document
        .querySelector("#views > .lf-tabstrip")!
        .getBoundingClientRect();
      const link = document.getElementById("row-11")!.getBoundingClientRect();
      scrollBy({ top: link.top - strip.top - 20, behavior: "instant" });
    });
    await scrollSettled(page);
    await page
      .locator("#row-10")
      .evaluate((a) => (a as HTMLElement).focus({ preventScroll: true }));
    await page.keyboard.press("Tab");
    await expect(page.locator("#row-11")).toBeFocused();
    await scrollSettled(page);
    const read = await page.evaluate(() => {
      const strip = document
        .querySelector("#views > .lf-tabstrip")!
        .getBoundingClientRect();
      const link = document.getElementById("row-11")!;
      const style = getComputedStyle(link);
      const ring =
        Number.parseFloat(style.outlineOffset) + Number.parseFloat(style.outlineWidth);
      return {
        strip: [strip.top, strip.bottom] as const,
        ringTop: link.getBoundingClientRect().top - ring,
      };
    });
    expectNear(read.strip[0], 0, 0.5);
    expect(read.ringTop).toBeGreaterThanOrEqual(read.strip[1]);
  },
);

test("embedded tab selection preserves the document reading position", async ({
  page,
  serve,
}) => {
  const source = ROOT_TABS_HTML.replace(
    '<lf-tabs id="root-tabs" flow="page">',
    '<section><lf-tabs id="root-tabs">',
  ).replace("</lf-tabs>", "</lf-tabs></section>");
  const served = await serve(source);
  await openPage(page, served.url);
  await resized(page, 1280, 720);
  const tabs = page.locator("#root-tabs");
  await expect(tabs).toHaveCSS("border-left-width", "1px");
  const evidence = tabs.getByRole("tab", { name: "Evidence", exact: true });
  await evidence.evaluate((el) =>
    el.scrollIntoView({ block: "start", behavior: "instant" }),
  );
  await scrollSettled(page);
  const before = await page.evaluate(() => scrollY);
  expect(before, "The embedded tabs must be below the document origin").toBeGreaterThan(
    0,
  );
  await clickCentre(page, evidence);
  await expect(evidence).toHaveAttribute("aria-selected", "true");
  await scrollSettled(page);
  expectNear(await page.evaluate(() => scrollY), before, 2);
});

for (const targetId of ["x", "two"] as const) {
  test(
    `Back shows a fragment hidden since and returns to the link pressed (${targetId})`,
    { tag: "@firefox" },
    async ({ page, serve }) => {
      const filler = rep(60, (n) => `<p>Filler paragraph ${n}.</p>`);
      const served = await serve(
        leafPage(
          "Back to a hidden fragment",
          `<h1 id="top">Hidden fragment</h1><p><a href="#${targetId}">To target</a></p>` +
            `<details><summary>More</summary>${filler}</details>` +
            '<section><lf-tabs id="views">' +
            '<lf-tab id="one" label="One"><p>One is short.</p></lf-tab>' +
            `<lf-tab id="two" label="Two">${filler}<p id="x">The target.</p></lf-tab>` +
            '</lf-tabs></section><p><a href="#top">To top</a></p>' +
            '<div style="height: 1200px"></div>',
        ),
      );
      await openPage(page, served.url);
      await resized(page, 1280, 720);
      const tabs = page.locator("#views");
      const one = tabs.getByRole("tab", { name: "One", exact: true });
      const two = tabs.getByRole("tab", { name: "Two", exact: true });
      const target = page.locator(`#${targetId}`);

      await page.getByRole("link", { name: "To target" }).click();
      await expect(two).toHaveAttribute("aria-selected", "true");
      await expect(target).toBeInViewport();
      const link = page.getByRole("link", { name: "To top" });
      await link.scrollIntoViewIfNeeded();
      await scrollSettled(page);
      const stood = (await link.boundingBox())!.y;
      await link.click();
      await page.waitForURL(/#top$/);
      await page.getByText("More", { exact: true }).click();
      await one.click();
      await expect(one).toHaveAttribute("aria-selected", "true");

      await page.goBack();
      await expect(two).toHaveAttribute("aria-selected", "true");
      await expect(target).toBeVisible();
      await waitNavIdle(page);
      await scrollSettled(page);
      expectNear((await link.boundingBox())!.y, stood, 2);
    },
  );
}

test(
  "after Back the arrow keys go on from the tab that shows",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const views = ["One", "Two", "Three", "Four"].map(
      (name) => `<lf-tab id="${name}" label="${name}"><p>${name}.</p></lf-tab>`,
    );
    const served = await serve(
      leafPage("Tabs", `<h1>Tabs</h1><lf-tabs id="views">${views.join("")}</lf-tabs>`),
    );
    await openPage(page, served.url);
    const tab = (name: string) => page.getByRole("tab", { name, exact: true });

    await tab("Two").click();
    await tab("Four").click();
    await tab("Four").focus();
    await page.goBack();
    await expect(tab("Two")).toHaveAttribute("aria-selected", "true");
    await expect(tab("Two")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(tab("Three")).toHaveAttribute("aria-selected", "true");
  },
);

test("page tabs take the page width and its one left edge", async ({ page, serve }) => {
  const source = ROOT_TABS_HTML.replace('<main class="layout-column">', "<main>");
  const served = await serve(source);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await expect(page.locator("#root-tabs")).toHaveCSS("border-left-width", "0px");
  const boxes = await page.evaluate(() => {
    const box = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { left: Math.round(r.left), width: Math.round(r.width) };
    };
    const main = document.querySelector("main")!;
    const style = getComputedStyle(main);
    const r = main.getBoundingClientRect();
    return {
      content: {
        left: Math.round(r.left + Number.parseFloat(style.paddingLeft)),
        width: Math.round(
          r.width -
            Number.parseFloat(style.paddingLeft) -
            Number.parseFloat(style.paddingRight),
        ),
      },
      title: box(document.querySelector("main > header h1")!),
      strip: box(document.querySelector("#root-tabs > .lf-tabstrip")!),
      panel: box(document.querySelector("#root-tabs > lf-tab:not([hidden])")!),
    };
  });
  expect(boxes.content.width).toBeGreaterThan(720);
  expect(boxes.panel).toEqual(boxes.content);
  expect(boxes.strip.left).toBe(boxes.content.left);
  expect(boxes.title.left).toBe(boxes.content.left);
});

test("Tab onto a nested workspace link clears the floating panel", async ({
  page,
  serve,
}) => {
  const source = leafPage(
    "Review evidence",
    '<header><h1>Review evidence</h1></header><lf-tabs id="views">' +
      '<lf-tab id="changes" label="Changes"><lf-tabs id="experiments">' +
      '<lf-tab id="runtime" label="Runtime">' +
      '<div style="height:380px"></div>' +
      '<p style="text-align:center"><a id="output" href="#runtime">Try the output</a></p>' +
      "<p>Further evidence.</p>".repeat(20) +
      "</lf-tab></lf-tabs></lf-tab></lf-tabs>",
    { layout: "workspace" },
  );
  const served = await serve(source);
  await openPage(page, served.url);
  await resized(page, 900, 600);
  await page.getByRole("tab", { name: "Changes", exact: true }).click();
  for (let i = 0; i < 4; i += 1) await page.keyboard.press("Tab");
  const link = page.locator("#output");
  await expect(link).toBeFocused();
  await scrollSettled(page);
  const position = await link.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const hits = [box.top + 1, box.bottom - 1].map((y) =>
      document.elementFromPoint(box.x + box.width / 2, y),
    );
    return {
      exposed: hits.every((hit) => hit === el || el.contains(hit)),
      link: box.toJSON(),
      hits: hits.map((hit) => hit?.tagName),
    };
  });
  expect(position.exposed, JSON.stringify(position)).toBe(true);
});

test("a lazy image in a hidden workspace tab keeps its size", async ({
  browser,
  serve,
}) => {
  const beforeSvg = solidSvg(600, 300, "#d2dceb");
  const src = mediaPath(beforeSvg);
  const source = leafPage(
    "Saved evidence",
    '<header><h1>Saved evidence</h1></header><lf-tabs id="views">' +
      '<lf-tab id="intro" label="Introduction"><p>Introduction.</p></lf-tab>' +
      '<lf-tab id="saved" label="Saved"><lf-tabs id="outputs">' +
      '<lf-tab id="output" label="Output"><figure><details>' +
      "<summary>More screens</summary>" +
      `<img id="capture" src="${src}" alt="Saved screen" loading="lazy" width="600" height="300">` +
      "</details></figure></lf-tab></lf-tabs></lf-tab></lf-tabs>",
    { layout: "workspace" },
  );
  const served = await serve(source, { files: { [src]: beforeSvg } });
  const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
  await page.goto(served.url);
  await waitUntilReady(page);
  await page.getByRole("tab", { name: "Saved", exact: true }).click();
  await page.getByText("More screens", { exact: true }).click();
  const box = await page.locator("#capture").evaluate((image) => {
    const r = image.getBoundingClientRect();
    return { width: r.width, height: r.height };
  });
  expect(box.width).toBeGreaterThan(0);
  expectNear(box.height, box.width / 2, 0.5);
  await page.waitForFunction(
    () => (document.getElementById("capture") as HTMLImageElement).naturalWidth > 0,
  );
});

test("a workspace page tab gives its only block its box before upgrade", async ({
  browser,
  serve,
}) => {
  const source = leafPage(
    "Workspace page tab",
    '<header><h1>Review</h1></header><lf-tabs id="views" flow="page">' +
      '<lf-tab id="work" label="Work"><template></template>' +
      '<section id="surface"><p>Work here.</p>' +
      '</section></lf-tab><lf-tab id="notes" label="Notes"><p>Notes.</p>' +
      "</lf-tab></lf-tabs>",
    { layout: "workspace" },
  );
  const served = await serve(source);
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const heights = () =>
    page.evaluate(() => {
      const panel = document.querySelector("#work")!;
      const tab = panel.getBoundingClientRect();
      const block = document.querySelector("#surface")!.getBoundingClientRect();
      const end = Number.parseFloat(getComputedStyle(panel).paddingBottom);
      return {
        tab: tab.height,
        block: block.height,
        bottom: tab.bottom - end - block.bottom,
        sides: [block.left, block.right] as const,
      };
    });

  const first = await beforeTabsUpgrade(page, served.url, "#work", async () => {
    const reading = await heights();
    expect(reading.tab).toBeGreaterThan(300);
    expect(Math.abs(reading.bottom)).toBeLessThanOrEqual(1);
    return reading;
  });
  const upgraded = await heights();
  expect(Math.abs(upgraded.bottom)).toBeLessThanOrEqual(1);
  expectNear(upgraded.sides[0], first.sides[0], 0.5);
  expectNear(upgraded.sides[1], first.sides[1], 0.5);
  expectNear(upgraded.block, first.block, 0.5);
});

const evidenceTables = (where: string) =>
  (["wide", "available"] as const)
    .map(
      (space) =>
        `<table id="${where}-${space}" data-width="${space}"><thead><tr>${rep(12, (i) => `<th>Case ${i}</th>`)}</tr></thead>` +
        `<tbody><tr>${"<td>Result</td>".repeat(12)}</tr></tbody></table>`,
    )
    .join("");

for (const layout of ["column", "workspace"] as const) {
  test(`wide evidence in a page tab takes the room it would outside one (${layout})`, async ({
    browser,
    serve,
  }) => {
    const content =
      `<h1 id="t">Evidence in page tabs</h1><p id="prose">Prose.</p>${evidenceTables("out")}` +
      `<lf-tabs id="root-tabs" flow="page"><lf-tab id="compare" label="Compare">${evidenceTables("in")}` +
      '</lf-tab><lf-tab id="notes" label="Notes"><p>Notes.</p></lf-tab></lf-tabs>' +
      `<section><lf-tabs id="boxed"><lf-tab id="boxed-open" label="Boxed">${evidenceTables("boxed")}` +
      '</lf-tab><lf-tab id="boxed-other" label="Other"><p>Other.</p></lf-tab></lf-tabs></section>';
    const served = await serve(leafPage("Evidence in page tabs", content, { layout }));
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });

    const measure = () =>
      page.evaluate(() =>
        Object.fromEntries(
          [
            "prose",
            "out-wide",
            "out-available",
            "in-wide",
            "in-available",
            "boxed-open",
            "boxed-wide",
            "boxed-available",
          ].map((id) => {
            const el = document.getElementById(id)!;
            const box = el.getBoundingClientRect();
            return [
              id,
              {
                left: Math.round(box.left),
                width: Math.round(box.width),
                columns: Math.round(
                  el.querySelector("thead")?.getBoundingClientRect().width ?? 0,
                ),
              },
            ];
          }),
        ),
      );

    const twins = async (state: string) => {
      const at = await measure();
      for (const space of ["wide", "available"] as const) {
        expect(at[`in-${space}`], `${state} ${space}`).toEqual(at[`out-${space}`]);
        const boxed = at[`boxed-${space}`]!;
        const panel = at["boxed-open"]!;
        expect(boxed.left, `${state} ${space}`).toBeGreaterThanOrEqual(panel.left);
        expect(boxed.left + boxed.width, `${state} ${space}`).toBeLessThanOrEqual(
          panel.left + panel.width,
        );
      }
      expect(await rootOverflow(page), state).toBe(0);
      return at;
    };

    const first = await beforeTabsUpgrade(page, served.url, "#in-wide", () =>
      twins("first paint"),
    );
    await expect(page.locator("#root-tabs")).toHaveCSS("border-left-width", "0px");
    expect(await twins("desktop")).toEqual(first);
    expect(first["in-wide"]!.width).toBeGreaterThan(720);
    await openThreads(page);
    await twins("threads open");
    await resized(page, 390, 800);
    await twins("phone");
  });
}

for (const { id, side } of [
  { id: "workspace-side-list", side: true },
  { id: "boxed-panel", side: false },
] as const) {
  test(`a scrolling tab panel keeps nested headers on its edge (${id})`, async ({
    page,
    serve,
  }) => {
    const source = leafPage(
      "Inspect output",
      "<header><h1>Inspect output</h1></header>" +
        (side
          ? ""
          : "<style>#output { height: 360px; overflow: auto; }</style><section>") +
        `<lf-tabs id="outputs" ${side ? "list=side" : ""}>` +
        '<lf-tab id="output" label="Alert configuration">' +
        '<lf-tabs id="arms"><lf-tab id="baseline" label="Leaf baseline">' +
        "<h2>Saved configuration</h2><details><summary>Checks passed</summary>" +
        "<p>Both checks passed.</p></details>" +
        rep(40, (n) => `<p id="row-${n}">Configuration row ${n}.</p>`) +
        '</lf-tab><lf-tab id="control" label="Plain HTML"><p>Control output.</p>' +
        "</lf-tab></lf-tabs></lf-tab></lf-tabs>" +
        (side ? "" : "</section>"),
      { layout: side ? "workspace" : "column" },
    );
    const served = await serve(source);
    await openPage(page, served.url);
    await page.locator("#output").hover();
    await page.mouse.wheel(0, 120);
    await page.waitForFunction(
      () => document.querySelector("#output")!.scrollTop >= 100,
    );
    await scrollSettled(page);
    const geometry = await page.evaluate(() => {
      const panel = document.querySelector("#output")!;
      const strip = document.querySelector("#arms > .lf-tabstrip")!;
      return {
        edge: panel.getBoundingClientRect().top + panel.clientTop,
        header: strip.getBoundingClientRect().top,
      };
    });
    expectNear(geometry.header, geometry.edge, 0.5);
  });
}

test("a queue entry shows the face its item opens with", async ({ page, serve }) => {
  const queue = (added: number) =>
    leafPage(
      "Faces",
      '<h1 id="title">Review</h1><lf-tabs id="queue" list="side">' +
        '<lf-tab id="plain" label="Overview" summary="What changed">' +
        '<p id="p-plain">Overview.</p></lf-tab>' +
        '<lf-tab id="file" label="README.md" summary="+120 −45 lines">' +
        `<template><code>README.md</code> <span class="added">+${added}</span></template>` +
        '<p id="p-file">The install section.</p></lf-tab></lf-tabs>',
    );

  const served = await serve(queue(120));
  await openPage(page, served.baseUrl);
  const tabs = page.locator("#queue").getByRole("tab");
  await expect(tabs.nth(1)).toHaveAccessibleName("README.md");
  await expect(tabs.nth(1)).toHaveAccessibleDescription("+120 −45 lines");
  await expect(tabs.nth(1).locator("code")).toHaveText("README.md");
  await expect(tabs.nth(1).locator(".added")).toHaveText("+120");
  await expect(tabs.nth(1).locator(".lf-tab-summary")).toHaveCount(0);
  await expect(tabs.nth(0).locator(".lf-tab-summary")).toHaveText("What changed");
  await tabs.nth(1).click();
  await expect(page.locator("#p-file")).toBeVisible();
  await expect(page.locator("#file")).not.toContainText("+120");

  const next = await served.publish(2, queue(130), "Rerun");
  await waitForRevision(page, next.revision);
  await expect(tabs.nth(1).locator(".added")).toHaveText("+130");
});

test("side tabs distinguish withdrawn questions from answers", async ({
  page,
  serve,
}) => {
  const source = leafPage(
    "Question outcomes",
    '<lf-tabs id="queue" list="side">' +
      '<lf-tab id="only" label="Only withdrawn">' +
      '<lf-group id="only-options-q" label="Keep it?"><lf-options id="only-options"><lf-option id="only-pick">Only</lf-option></lf-options></lf-group>' +
      '</lf-tab><lf-tab id="mixed" label="Answer and withdrawal">' +
      '<lf-group id="answered-options-q" label="Keep it?"><lf-options id="answered-options"><lf-option id="answered-pick">Keep</lf-option></lf-options></lf-group>' +
      '<lf-group id="withdrawn-options-q" label="Retire it?"><lf-options id="withdrawn-options"><lf-option id="withdrawn-pick">Retire</lf-option></lf-options></lf-group>' +
      "</lf-tab></lf-tabs>",
  );
  const served = await serve(source);
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "answered-options",
    verb: "choose",
    detail: { value: ["answered-pick"] },
    answered: true,
  });
  await openPage(page, served.baseUrl);
  const rows = page.locator("#queue").getByRole("tab");
  await expect(rows.locator("[data-lf-symbol=inbox]")).toHaveCount(2);
  await expect(rows.first().locator(".lf-tab-answer")).toHaveCount(0);
  await expect(rows.first()).toHaveAccessibleDescription("Waiting on me");

  await served.publish(
    2,
    source
      .replace('id="only-options"', 'id="only-options" settled')
      .replace('id="withdrawn-options"', 'id="withdrawn-options" settled'),
    "Retire unanswered requests",
  );
  await waitForRevision(page, 2);
  await expect(rows.first().locator(".lf-tab-status")).toHaveCount(0);
  await expect(rows.last().locator("[data-lf-symbol=check]")).toBeVisible();
  await expect(rows.last().locator(".lf-tab-answer")).toHaveText("Keep");
});

test("a set keeps the tab last shown through a revision", async ({ page, serve }) => {
  const pageWith = (tabs: readonly string[]) =>
    leafPage(
      "Kept tab",
      '<h1>Kept tab</h1><lf-tabs id="set">' +
        tabs
          .map(
            (tab) =>
              `<lf-tab id="${tab}" label="${tab.toUpperCase()}"><p>${tab} words.</p></lf-tab>`,
          )
          .join("") +
        "</lf-tabs>",
    );

  const served = await serve(pageWith(["a", "b"]));
  await openPage(page, served.baseUrl);
  await page.locator("#set").getByRole("tab", { name: "B" }).click();
  await expect(page.locator("#b")).toBeVisible();
  await served.publish(2, pageWith(["a", "b", "c"]), "Add a tab");
  await waitForRevision(page, 2);
  await expect(page.locator("#set").getByRole("tab")).toHaveCount(3);
  await expect(page.locator("#b")).toBeVisible();
  await expect(page.locator("#a")).toBeHidden();
});

test("a revision that adds a question marks its side tab open", async ({
  page,
  serve,
}) => {
  const source = leafPage(
    "Questions arrive",
    '<lf-tabs id="queue" list="side">' +
      '<lf-tab id="first" label="First"><p>Nothing to decide.</p></lf-tab>' +
      '<lf-tab id="last" label="Last"><p id="last-words">Nothing yet.</p></lf-tab>' +
      "</lf-tabs>",
  );
  const served = await serve(source);
  await openPage(page, served.baseUrl);
  const rows = page.locator("#queue").getByRole("tab");
  await expect(rows).toHaveCount(2);
  await expect(page.locator("#queue .lf-tab-answer")).toHaveCount(0);
  await served.publish(
    2,
    source.replace(
      '<p id="last-words">Nothing yet.</p>',
      '<lf-group id="ask" label="Go?"><h3 id="ask-h">Go?</h3>' +
        '<lf-options id="pick"><lf-option id="pick-a">Go</lf-option></lf-options></lf-group>',
    ),
    "Ask the first question",
  );
  await waitForRevision(page, 2);
  await expect(rows.nth(1).locator("[data-lf-symbol=inbox]")).toBeVisible();
  await expect(rows.nth(0).locator(".lf-tab-answer")).toHaveCount(0);
});

test("a queue row names an answer whose widget module arrives last", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "a late queue",
      `<lf-tabs id="queue" list="side">
<lf-tab id="t-a" label="ESC-4107 · Northwind Labs" summary="Company-wide SSO outage · Severity 1">
  <lf-group id="ask-a" label="What happens to a?"><h3 id="q-a">What happens to a?</h3>
    <lf-options id="o-a">
      <lf-option id="o-a-fix" label="Fix"><strong>Fix</strong> Ship the patch.</lf-option>
      <lf-option id="o-a-close" label="Escalate to engineering"><strong>Escalate to engineering</strong> Send the logs.</lf-option>
      <lf-option id="o-a-long" label="Escalate to the international engineering incident response team"><strong>Escalate to the international engineering incident response team</strong> Send all logs.</lf-option>
    </lf-options>
  </lf-group>
</lf-tab>
<lf-tab id="t-b" label="Ticket b"><p id="p-b">Nothing to decide.</p></lf-tab>
</lf-tabs>`,
      {
        layout: "workspace",
        head: "<style>#queue {grid-template-columns:14rem minmax(0,1fr)}</style>",
      },
    ),
  );
  await openPage(page, served.baseUrl);
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "o-a",
    verb: "choose",
    detail: { value: ["o-a-fix"] },
    answered: true,
  });
  await holdRoutes(page, "**/widgets/lf-options.js", async (held) => {
    await Promise.all([held, page.reload({ waitUntil: "commit" })]);
  });
  await waitUntilReady(page);

  const row = page.locator("#queue").getByRole("tab").first();
  const answer = row.locator(".lf-tab-answer");
  await expect(answer).toBeVisible();
  await expect(answer).toHaveText("Fix");
  await expect(row.locator(".lf-tab-summary")).toBeHidden();
  await expect(row).toHaveAccessibleDescription(
    "Company-wide SSO outage · Severity 1. Answered",
  );
  const before = await boxOf(row);
  await page.locator("#o-a-close").getByRole("checkbox").click();
  await expect(answer).toHaveText("Escalate to engineering");
  expect(await boxOf(row)).toEqual(before);
  expect(await answer.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

  await undo(page);
  await expect(answer).toHaveText("Fix");
  await expect(page.locator(".lf-live")).toHaveText(
    "Undone: Chose “Escalate to engineering” just now",
  );
  expect(await boxOf(row)).toEqual(before);
  await page.locator("#o-a-long").click();
  await expect(answer).toHaveText(
    "Escalate to the international engineering incident response team",
  );
  expect(await answer.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  expect(await boxOf(row)).toEqual(before);
});

test("a scrolling queue brings a group's heading in with its first item", async ({
  page,
  serve,
}) => {
  const groups = ["Merge", "Close", "FYI"] as const;
  const tickets = rep(
    30,
    (n) =>
      `<lf-tab id="t-${n}" label="Ticket ${n}" group="${groups[Math.floor(n / 10)]!}"` +
      ` summary="sev ${n % 3}"><p id="p-${n}">What went wrong with ticket ${n}.</p></lf-tab>`,
  );
  const served = await serve(
    leafPage(
      "a grouped queue",
      `<header><h1>Queue</h1></header><lf-tabs id="queue" list="side">${tickets}</lf-tabs>`,
      { layout: "workspace" },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1280, 500);
  await page.getByRole("tab", { name: "Ticket 11" }).click();
  await page.evaluate(() => {
    const strip = document.querySelector("#queue > .lf-tabstrip")!;
    const first = strip.querySelector('[aria-controls="t-10"]')!;
    strip.scrollTop +=
      first.getBoundingClientRect().top - strip.getBoundingClientRect().top + 10;
  });
  await page.getByRole("tab", { name: "Ticket 11" }).focus();
  await walkWords.call("hear", page);
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("tab", { name: "Ticket 10" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(await walkWords.call("heard", page)).toEqual(["Tab 11 of 30"]);
  await page.waitForFunction(() => {
    const strip = document.querySelector("#queue > .lf-tabstrip")!;
    const band = strip.getBoundingClientRect();
    const tab = strip.querySelector('[aria-selected="true"]')!.getBoundingClientRect();
    const heading = [...strip.querySelectorAll(".lf-tab-group")]
      .find((label) => label.textContent === "Close")!
      .getBoundingClientRect();
    return (
      strip.scrollTop > 0 &&
      heading.top >= band.top - 0.5 &&
      heading.bottom <= tab.top + 0.5 &&
      tab.bottom <= band.bottom + 0.5
    );
  });
});

test("a tab strip's place goes as a press takes the user to another tab", async ({
  page,
  serve,
}) => {
  const views = rep(
    40,
    (i) =>
      `<lf-tab id="view-${i + 1}" label="View ${i + 1}"><p id="view-${i + 1}-p">Words of view ${i + 1}.</p></lf-tab>`,
  );
  const served = await serve(
    leafPage(
      "a long list of tabs",
      `<h1 id="t">Views</h1><lf-tabs id="views" list="side">${views}</lf-tabs>`,
    ),
  );
  await page.clock.install();
  await openPage(page, served.url);
  const tabs = page.locator("#views [role=tab]");
  await tabs.nth(0).click();
  await expect(tabs.nth(0)).toBeFocused();
  await rendered(page);

  await page.clock.pauseAt(Date.now() + 1_000);
  await page.keyboard.press("ArrowRight");
  await page.clock.runFor(100);
  await expect(tabs.nth(1)).toBeFocused();
  expect(await panelSays(page)).toContain("Tab 2 of 40");
  await tabs.nth(3).click();
  await page.clock.runFor(100);
  await expect(tabs.nth(3)).toHaveAttribute("aria-selected", "true");
  expect(
    await panelSays(page),
    "the panel names the tab the keys left the user on, with another tab pressed",
  ).not.toContain("Tab 2 of 40");
});

test("a tab strip shows every name and sticks while they fit one row", async ({
  page,
  serve,
}) => {
  const views = (key: string) =>
    rep(
      5,
      (i) =>
        `<lf-tab id="${key}-${i}" label="View ${key} ${i}">` +
        `<lf-tabs id="${key}-${i}-inner"><lf-tab id="${key}-${i}-a" label="A">` +
        `<div style="height:1600px"><p id="${key}-words-${i}">View ${key} ${i}.</p></div>` +
        `</lf-tab><lf-tab id="${key}-${i}-b" label="B"><p>B</p></lf-tab></lf-tabs></lf-tab>`,
    );

  const served = await serve(
    leafPage(
      "Strips",
      `<h1 id="title">Strips</h1><section id="framed-section"><lf-tabs id="framed">${views("framed")}</lf-tabs></section>` +
        `<section id="rtl-section" dir="rtl"><lf-tabs id="rtl">${views("rtl")}</lf-tabs></section>`,
    ),
  );
  await openPage(page, served.url);

  const names = (key: string) =>
    page.locator(`#${key}`).getByRole("tab", { name: new RegExp(`^View ${key}`) });

  const rows = async (key: string) => {
    await names(key).first().scrollIntoViewIfNeeded();
    const all = await names(key).all();
    const ys = new Set<number>();
    for (const name of all) {
      await expect(name).toBeInViewport({ ratio: 1 });
      ys.add(Math.round((await boxOf(name)).y));
    }
    return ys.size;
  };

  const topsScrolled = async () => {
    await page
      .locator("#framed-0")
      .evaluate((panel) =>
        scrollTo(0, panel.getBoundingClientRect().top + scrollY + 600),
      );
    const outer = await boxOf(names("framed").last());
    const inner = await boxOf(
      page.locator("#framed-0").getByRole("tab", { name: "A" }),
    );
    return [outer.y, outer.y + outer.height, inner.y] as const;
  };

  await resized(page, 1200, 900);
  expect(await rows("framed")).toBe(1);
  expect(await rows("rtl")).toBe(1);
  const [top, foot, inner] = await topsScrolled();
  expect(top).toBeGreaterThanOrEqual(0);
  expect(top).toBeLessThan(20);
  expect(inner).toBeGreaterThanOrEqual(foot);
  expect(inner).toBeLessThan(foot + 20);

  await resized(page, 374, 844);
  expect(await rows("framed")).toBeGreaterThan(1);
  expect(await rows("rtl")).toBeGreaterThan(1);
  const [, narrowFoot, narrowInner] = await topsScrolled();
  expect(narrowFoot).toBeLessThan(0);
  expect(narrowInner).toBeGreaterThanOrEqual(0);
  expect(narrowInner).toBeLessThan(20);

  for (const [key, ahead] of [
    ["framed", "ArrowRight"],
    ["rtl", "ArrowLeft"],
  ] as const) {
    await names(key).first().focus();
    for (let at = 1; at < 5; at += 1) {
      await page.keyboard.press(ahead);
      await expect(names(key).nth(at)).toBeFocused();
      await expect(names(key).nth(at)).toHaveAttribute("aria-selected", "true");
    }
  }

  await resized(page, 1200, 900);
  expect(await rows("framed")).toBe(1);
});

test("a queue of fourteen shows every row in a laptop's window", async ({
  page,
  serve,
}) => {
  const examplesDir = path.join(REPO_ROOT, "examples");
  const html = fs.readFileSync(path.join(examplesDir, "alert-review.html"), "utf8");
  const packages = JSON.parse(
    fs.readFileSync(path.join(examplesDir, "alert-review.layer.json"), "utf8"),
  ) as string[];
  const served = await serve(html, {
    packages,
    reading: packages.includes("reading"),
  });
  await openPage(page, served.url);
  await resized(page, 1280, 900);
  const items = page.locator("#ar-queue").getByRole("tab");
  await expect(items).toHaveCount(14);
  for (const item of await items.all()) {
    await expect(item).toBeInViewport({ ratio: 1 });
  }
  await expect(items.last()).toContainText("1 of 1 was real");
});

test("a phone held sideways shows the open row of a side list", async ({
  browser,
  serve,
}) => {
  const { url } = await serve.authored("alert-review");
  const page = await browser.newPage({
    viewport: { width: 844, height: 390 },
    hasTouch: true,
  });
  const list = page.locator("#ar-queue > .lf-tabstrip");
  // How far the row runs past the list's foot, which a clipped row still states.
  const past = async () => {
    const [row, box] = [
      await boxOf(page.locator("#lf-tab-ar-disputes")),
      await boxOf(list),
    ];
    return row.y + row.height - (box.y + box.height);
  };

  await test.step("as a link opens its last item", async () => {
    await openPage(page, `${url}#ar-disputes`);
    await rendered(page);
    expect(await past()).toBeLessThanOrEqual(0);
  });

  await test.step("as the phone turns from upright", async () => {
    await resized(page, 390, 844);
    await expect(list).toBeHidden();
    await resized(page, 844, 390);
    await rendered(page);
    expect(await past()).toBeLessThanOrEqual(0);
  });

  await test.step("but not over the reader's own scroll", async () => {
    await list.evaluate((list) => (list.scrollTop = 300));
    await resized(page, 844, 340);
    await rendered(page);
    expect(await list.evaluate((list) => list.scrollTop)).toBe(300);
  });
});

test("a side list keeps its open row in view in its column and drawer", async ({
  page,
  serve,
}) => {
  const source = leafPage(
    "Long queue",
    '<h1 id="title">Queue</h1><div style="height:560px"></div>' +
      '<lf-tabs id="queue" list="side">' +
      rep(
        12,
        (i) =>
          `<lf-tab id="queue-${i}" label="View queue ${i}" summary="sev ${i} · suggested fix">` +
          `<p>View queue ${i}.</p><div style="height:900px"></div></lf-tab>`,
      ) +
      "</lf-tabs>",
  );
  const served = await serve(source);
  await openPage(page, served.url);
  await resized(page, 1200, 500);
  const tab = page.getByRole("tab", {
    name: "View queue 11 sev 11 · suggested fix",
    exact: true,
  });
  await tab.click();
  await tab.blur();

  const queueStrip = page.locator("#queue > .lf-tabstrip");
  await expect(queueStrip).toHaveAttribute("aria-orientation", "vertical");

  const grown = (await boxOf(page.locator("#queue-11"))).height;
  await page.evaluate(() => {
    const strip = document.querySelector("#queue > .lf-tabstrip")!;
    strip.scrollTop = 0;
    const spacer = document.createElement("div");
    spacer.id = "panel-growth";
    spacer.style.height = "400px";
    document.querySelector("#queue-11")!.append(spacer);
  });
  await page.waitForFunction(
    (h) => (document.querySelector("#queue-11") as HTMLElement).offsetHeight > h + 300,
    grown,
  );
  expect(await queueStrip.evaluate((el) => el.scrollTop)).toBe(0);
  await page.evaluate(() => document.querySelector("#panel-growth")!.remove());

  await resized(page, 390, 844);
  await page.locator("#queue").evaluate((queue) => queue.scrollIntoView());
  const queueBar = page.locator("#queue > .lf-tabbar");
  await expect(queueBar).toBeVisible();
  await expect(queueStrip).toBeHidden();
  await queueBar.locator(".lf-tabbar-toggle").click();
  await expect(queueStrip).toBeVisible();
  await expect(queueStrip).toHaveAttribute("aria-orientation", "vertical");
  await expect(page.locator("#queue").getByRole("tab").last()).toBeInViewport({
    ratio: 0.9,
  });
  await page.keyboard.press("Escape");
  await expect(queueStrip).toBeHidden();

  await page.evaluate(() => scrollTo(0, 0));
  await queueBar.locator(".lf-tabbar-toggle").click();
  await expect(queueStrip).toBeVisible();
  const flipped = await page.evaluate(() => {
    const bar = document.querySelector("#queue > .lf-tabbar")!.getBoundingClientRect();
    const strip = document
      .querySelector("#queue > .lf-tabstrip")!
      .getBoundingClientRect();
    return {
      barTop: bar.top,
      stripTop: strip.top,
      stripBottom: strip.bottom,
      stripHeight: strip.height,
    };
  });
  expect(flipped.stripTop).toBeGreaterThanOrEqual(0);
  expectNear(flipped.barTop - flipped.stripBottom, 4, 1);
  expect(flipped.stripHeight).toBeGreaterThan(150);
  await page.keyboard.press("Escape");
  await expect(queueStrip).toBeHidden();
});

test("Tab reaches the open panel and no closed one", async ({ page, serve }) => {
  const views = rep(
    4,
    (i) =>
      `<lf-tab id="item-${i}" label="Item ${i}"><p>Item ${i} is prose.</p></lf-tab>`,
  );
  const served = await serve(
    leafPage(
      "Queue walk",
      `<h1 id="title">Queue</h1><lf-tabs id="queue" list="side">${views}</lf-tabs>` +
        '<p><button id="after">After the queue</button></p>',
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1200, 900);
  const tabs = page.locator("#queue").getByRole("tab");

  for (const opened of [0, 2]) {
    await tabs.nth(opened).click();
    await expect(tabs.nth(opened)).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.locator(`#item-${opened}`)).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.locator("#after")).toBeFocused();
  }
});

test("a tab strip is named as the chrome names its set", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Kitchen plan",
      '<h1>Redo the kitchen</h1><lf-tabs id="views">' +
        '<lf-tab id="view-plan" label="Plan"><p>Cabinets first.</p></lf-tab>' +
        '<lf-tab id="view-costs" label="Costs"><p>Under budget.</p></lf-tab></lf-tabs>' +
        '<section id="finishes"><h2>Finishes</h2><lf-tabs id="finish-sets">' +
        '<lf-tab id="finish-oak" label="Oak"><p>Warm.</p></lf-tab>' +
        '<lf-tab id="finish-ash" label="Ash"><p>Pale.</p></lf-tab></lf-tabs>' +
        '<lf-tabs id="handle-sets" aria-label="Handles">' +
        '<lf-tab id="handle-bar" label="Bar"><p>Long.</p></lf-tab>' +
        '<lf-tab id="handle-knob" label="Knob"><p>Round.</p></lf-tab></lf-tabs></section>',
    ),
  );
  await openPage(page, served.url);
  for (const name of ["Kitchen plan", "Finishes", "Handles"]) {
    await expect(page.getByRole("tablist", { name, exact: true })).toHaveCount(1);
  }
});

test("root tab targets remain global", async ({ browser, serve }) => {
  const served = await serve(ROOT_TABS_HTML);
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await openPage(page, `${served.url}#plan-stages`);
  const tabs = page.locator("#root-tabs");
  await scrollSettled(page);
  await expect(page.locator("#plan-stages")).toBeInViewport();
  const arrival = await page.evaluate(() => ({
    target: document.querySelector("#plan-stages")!.getBoundingClientRect().top,
    strip: document.querySelector("#root-tabs > .lf-tabstrip")!.getBoundingClientRect()
      .bottom,
  }));
  expect(arrival.target).toBeGreaterThanOrEqual(arrival.strip - 1);
  await page.keyboard.press("q");
  await expect(
    tabs.getByRole("tab", { name: "Evidence", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#evidence-question")).toBeInViewport();
  await page.locator('a[href="#plan-return"]').first().click();
  await expect(tabs.getByRole("tab", { name: "Plan", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.locator("#plan-return")).toBeInViewport();
  await tabs.getByRole("tab", { name: "Workbench", exact: true }).click();
  await paneScrollBehavior(page.locator("#queue-pane"), "flow");
});

test("a workspace view fills the window from first paint", async ({
  browser,
  serve,
}) => {
  const source = leafPage(
    "Workspace view",
    '<header><h1>Review</h1></header><lf-tabs id="parts" list="side">' +
      '<lf-tab id="work-tab" label="Work"><div id="work" class="layout-workspace">' +
      "<p>Work here.</p></div></lf-tab>" +
      '<lf-tab id="notes" label="Notes"><div class="layout-column"><p>Notes.</p></div></lf-tab></lf-tabs>',
    { layout: null },
  );
  const served = await serve(source);
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const heights = () =>
    page.evaluate(() => {
      const part = document.querySelector("#work")!.getBoundingClientRect();
      const scroller = document.scrollingElement!;
      return {
        top: Math.round(part.top),
        height: Math.round(part.height),
        foot: Math.round(innerHeight - part.bottom),
        scrolls: scroller.scrollHeight - scroller.clientHeight,
      };
    });

  const first = await beforeTabsUpgrade(page, served.url, "#work", async () => {
    const reading = await heights();
    expect(reading.height).toBeGreaterThan(400);
    expect(reading.foot).toBe(0);
    expect(reading.scrolls).toBeLessThanOrEqual(0);
    return reading;
  });
  expect(await heights()).toEqual(first);
});

test("the list of parts stays in reach in every window", async ({ page, serve }) => {
  const served = await serve(ROOT_PARTS_HTML);
  await openPage(page, served.url);
  const tabs = page.locator("#root-parts");
  const plan = tabs.getByRole("tab", { name: "Plan", exact: true });
  const evidence = tabs.getByRole("tab", { name: "Evidence", exact: true });
  const last = tabs.getByRole("tab", { name: "Summary", exact: true });
  const strip = page.locator("#root-parts > .lf-tabstrip");

  await test.step("its last name comes into the window", async () => {
    await resized(page, 800, 900);
    const title = await boxOf(page.locator("main > header"));
    await resized(page, 800, Math.round(title.y + title.height + 100));
    await plan.focus();
    await page.keyboard.press("End");
    await expect(last).toBeFocused();
    await scrollSettled(page);
    const box = await boxOf(last);
    expect(box.y + box.height).toBeLessThanOrEqual(
      await page.evaluate(() => innerHeight),
    );
  });

  await test.step("a short window leaves it a few names' room", async () => {
    await resized(page, 1280, 300);
    await last.focus();
    await page.keyboard.press("Home");
    await expect(plan).toBeFocused();
    await scrollSettled(page);
    await page.keyboard.press("End");
    await expect(last).toBeFocused();
    await scrollSettled(page);
    const box = await boxOf(last);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(300);
  });

  await test.step("a thin window keeps the bar stuck, drawer reachable, and each part's place", async () => {
    await resized(page, 390, 800);
    const bar = page.locator("#root-parts > .lf-tabbar");
    const toggle = bar.locator(".lf-tabbar-toggle");

    const settled = async () => {
      await scrollSettled(page);
      return page.evaluate(() => scrollY);
    };
    const pickFromDrawer = async (tab: Locator) => {
      await toggle.click();
      await expect(strip).toBeVisible();
      await tab.click();
      await expect(strip).toBeHidden();
    };

    await pickFromDrawer(evidence);
    await expect(bar.locator(".lf-tabbar-label")).toHaveText("Evidence");
    await expect(page.locator("#evidence-part")).toBeVisible();
    await scrollInstant(page, 1000);
    const read = await settled();
    expect(read).toBe(1000);
    const row = await boxOf(bar);
    expect(row.y).toBeGreaterThanOrEqual(0);
    expect(row.y).toBeLessThan(40);

    await clickCentre(page, bar.getByRole("button", { name: "Previous tab" }));
    await expect(bar.locator(".lf-tabbar-label")).toHaveText("Plan");
    await expect(page.locator("#plan-part")).toBeVisible();
    await settled();
    await clickCentre(page, bar.getByRole("button", { name: "Next tab" }));
    await expect(bar.locator(".lf-tabbar-label")).toHaveText("Evidence");
    await expect(page.locator("#evidence-part")).toBeVisible();
    expectNear(await settled(), read, 2);

    await page.evaluate(() => {
      location.hash = "part-plan-rollback";
    });
    await expect(bar.locator(".lf-tabbar-label")).toHaveText("Plan");
    await expect(page.locator("#plan-part")).toBeVisible();
    await settled();
    const stuckRow = await boxOf(bar);
    const heading = await boxOf(page.locator("#part-plan-rollback h2"));
    expect(heading.y).toBeGreaterThanOrEqual(stuckRow.y + stuckRow.height - 1);

    await toggle.click();
    await expect(strip).toBeVisible();
    await resized(page, 1000, 800);
    await expect(bar).toBeHidden();
    await expect(strip).toBeVisible();
    await expect(plan).toHaveAttribute("aria-selected", "true");
    expect(await strip.evaluate((el) => !el.matches(":popover-open"))).toBe(true);
    expect(
      await page.evaluate(() =>
        getComputedStyle(document.documentElement)
          .getPropertyValue("--lf-root-headers")
          .trim(),
      ),
    ).toBe("");
    const stripBox = await boxOf(strip);
    const partBox = await boxOf(page.locator("#plan-part"));
    expect(stripBox.x + stripBox.width).toBeLessThanOrEqual(partBox.x + 1);
  });
});

test("each part's row says where its question stands", async ({ page, serve }) => {
  const part = (key: string) => {
    const title = capitalise(key);
    return (
      `<lf-tab id="part-${key}" label="${title}" summary="Two routes">` +
      `<div class="layout-column"><h2>${title}</h2>` +
      `<lf-group id="${key}-ask" label="Pick the ${key} route">` +
      `<lf-options id="${key}"><lf-option id="${key}-alpha">Alpha</lf-option>` +
      `<lf-option id="${key}-beta">Beta</lf-option></lf-options></lf-group></div></lf-tab>`
    );
  };
  const served = await serve(
    leafPage(
      "Views to answer",
      '<header><h1>Route review</h1></header><lf-tabs id="parts" list="side">' +
        ["untouched", "answered", "sent", "reopened"].map(part).join("") +
        '<lf-tab id="part-notes" label="Notes"><div class="layout-column">' +
        "<p>Nothing to decide here.</p></div></lf-tab></lf-tabs>",
      { layout: null },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1280, 800);

  const row = (key: string) =>
    page
      .locator("#parts")
      .getByRole("tab", { name: new RegExp(`^${capitalise(key)}( |$)`) });
  const answer = (key: string) => row(key).locator(".lf-tab-answer");
  const summary = (key: string) => row(key).locator(".lf-tab-summary");
  const status = async (key: string, icon: string) => {
    const symbol = row(key).locator(".lf-tab-status svg");
    await expect(symbol).toHaveAttribute("data-lf-symbol", icon);
    await expect(symbol).toBeVisible();
    const name = await boxOf(row(key).locator(".lf-tab-name"));
    const box = await boxOf(symbol);
    const middle = box.y + box.height / 2;
    expect(middle).toBeGreaterThanOrEqual(name.y);
    expect(middle).toBeLessThanOrEqual(name.y + name.height);
    return symbol;
  };
  const oneColumn = async () => {
    const positions = await page
      .locator("#parts > .lf-tabstrip .lf-tab-status")
      .evaluateAll((icons) => icons.map((icon) => icon.getBoundingClientRect().x));
    expect(positions).toHaveLength(4);
    expect(new Set(positions).size, JSON.stringify(positions)).toBe(1);
  };

  for (const key of ["untouched", "answered", "sent", "reopened"]) {
    await status(key, "inbox");
    await expect(answer(key)).toHaveCount(0);
    await expect(summary(key)).toHaveText("Two routes");
  }
  await expect(row("untouched")).toHaveAccessibleDescription("Waiting on me");
  await expect(row("notes").locator(".lf-tab-status")).toHaveCount(0);
  await expect(answer("notes")).toHaveCount(0);
  const height = (await boxOf(row("untouched"))).height;
  expect((await boxOf(row("notes"))).height).toBeLessThan(height);

  await row("answered").click();
  await sending(page, "the answered part's pick", () =>
    page.locator("#answered .lf-pick").first().click(),
  );
  await status("answered", "check");
  await expect(answer("answered")).toHaveText("Alpha");
  await expect(summary("answered")).toBeHidden();
  await expect(row("answered")).toHaveAccessibleName("Answered Alpha");
  await expect(row("answered")).toHaveAccessibleDescription("Two routes. Answered");
  const nameBox = await boxOf(row("answered").locator(".lf-tab-name"));
  expect((await boxOf(answer("answered"))).y).toBeGreaterThanOrEqual(
    nameBox.y + nameBox.height - 0.5,
  );
  // Row heights match to within Firefox's float32 bounding-box rounding (0.01px).
  expectNear((await boxOf(row("answered"))).height, height, 0.01);

  await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "Why only two routes?",
    anchor: { element: "sent-ask" },
  });
  await status("sent", "waiting");
  await expect(answer("sent")).toHaveCount(0);
  await expect(row("sent")).toHaveAccessibleName("Sent Two routes");
  await expect(row("sent")).toHaveAccessibleDescription("Waiting on Claude");
  expectNear((await boxOf(row("sent"))).height, height, 0.01);
  await oneColumn();

  await row("reopened").click();
  await sending(page, "the reopened part's pick", () =>
    page.locator("#reopened .lf-pick").first().click(),
  );
  await expect(answer("reopened")).toHaveText("Alpha");
  // The row reopens from the press, before the log admits the undo.
  const withdrawal = await holdMatching(page, () => true);
  await undoOffered(page);
  await page.keyboard.press("ControlOrMeta+z");
  const sent = await withdrawal.next();
  await status("reopened", "inbox");
  await expect(answer("reopened")).toHaveCount(0);
  await sent.continue();
  await withdrawal.release();
  await roundTrip(page);
  await status("reopened", "inbox");
  await expect(answer("reopened")).toHaveCount(0);
  await expect(summary("reopened")).toHaveText("Two routes");
  expectNear((await boxOf(row("reopened"))).height, height, 0.01);

  await resized(page, 390, 800);
  const bar = page.locator("#parts > .lf-tabbar");
  await expect(bar).toBeVisible();
  await expect(bar.locator(".lf-tabbar-question")).toBeVisible();
  await bar.locator(".lf-tabbar-toggle").click();
  const strip = page.locator("#parts > .lf-tabstrip");
  await expect(strip).toBeVisible();
  await expect(strip).toHaveCSS("flex-direction", "column");
  await expect(answer("answered")).toBeVisible();
  for (const [key, icon, token] of [
    ["untouched", "inbox", "--lf-ok"],
    ["answered", "check", "--lf-muted"],
    ["sent", "waiting", "--lf-accent"],
  ] as const) {
    const symbol = await status(key, icon);
    await expect(symbol).toHaveCSS("color", await tokenColour(page, token));
  }
  await oneColumn();
});

test("a search step onto a name in a shut drawer opens it at its bar", async ({
  browser,
  serve,
}) => {
  const source = leafPage(
    "Drawer search",
    '<h1 id="title">Triage</h1><p id="near">Quartz near the top.</p>' +
      rep(60, (n) => `<p>Reading context ${n}.</p>`) +
      '<lf-tabs id="outer"><lf-tab id="o-a" label="Overview"><p>Overview.</p>' +
      '</lf-tab><lf-tab id="o-b" label="Queue"><lf-tabs id="queue" list="side">' +
      '<lf-tab id="i-a" label="Alpha quartz"><p>Item a.</p></lf-tab>' +
      '<lf-tab id="i-b" label="Zircon quartz"><p>Item b.</p></lf-tab></lf-tabs>' +
      "</lf-tab></lf-tabs>",
  );
  const served = await serve(source);
  const page = await browser.newPage({ viewport: { width: 603, height: 800 } });
  await openPage(page, served.url);
  const strip = page.locator("#queue > .lf-tabstrip");
  const toggle = page.locator("#queue > .lf-tabbar .lf-tabbar-toggle");

  await page.keyboard.press("/");
  const search = page.getByRole("searchbox", { name: "Search page text" });
  await search.fill("Zircon");
  await expect(page.locator(".lf-page-search-status")).toHaveText("1 of 1");
  await expect(strip).toBeVisible();
  await expect(toggle).toBeInViewport();
  await expect(strip.getByRole("tab", { name: /Zircon/ })).toBeInViewport();
  await expect(search).toBeFocused();
  await search.fill("");
  await expect(strip).toBeHidden();
  await search.fill("Zircon");
  await expect(strip).toBeVisible();
  await search.press("Escape");
  await expect(strip).toBeHidden();

  await page.keyboard.press("/");
  const status = page.locator(".lf-page-search-status");
  await search.fill("quartz");
  await expect(status).toHaveText("1 of 3");
  await search.press("Tab");
  await expect(strip).toBeVisible();
  await search.press("Shift+Tab");
  await expect(strip).toBeHidden();
  await search.press("Tab");
  await search.press("Tab");
  await expect(status).toHaveText("3 of 3");
  await expect(strip).toBeVisible();
  await search.press("Escape");
  await expect(strip).toBeHidden();
});

for (const route of ["pointer", "keyboard", "touch"] as const) {
  test(`side list history restores the reading offset of each entry (${route})`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(READING_VIEWS_PAGE);
    const page = await browser.newPage({ hasTouch: route === "touch" });
    await openPage(page, served.url);
    await resized(page, 1600, 1000);
    const a = page.getByRole("tab", { name: "A", exact: true });
    const b = page.getByRole("tab", { name: "B", exact: true });
    await scrollInstant(page, 3000);
    await scrollSettled(page);
    const box = await boxOf(b);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeLessThan(1000);

    if (route === "keyboard") {
      await a.click();
      await scrollInstant(page, 3000);
      await page.keyboard.press("ArrowDown");
    } else if (route === "touch") {
      await b.tap();
    } else {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    }
    await expect(b).toHaveAttribute("aria-selected", "true");
    await rendered(page);
    await scrollInstant(page, 4000);
    await scrollSettled(page);

    for (const [direction, tab, offset] of [
      ["back", a, 3000],
      ["forward", b, 4000],
      ["back", a, 3000],
    ] as const) {
      if (direction === "back") await page.goBack();
      else await page.goForward();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await page.evaluate(() => window.navigation?.transition?.finished);
      await scrollSettled(page);
      expectNear(await page.evaluate(() => scrollY), offset, 2);
    }
  });
}

test("Back to another view with a thread returns to both", async ({ page, serve }) => {
  const served = await serve(READING_VIEWS_PAGE);
  const root = (
    await served.appendEvent({
      kind: "comment",
      author: "user",
      revision: 1,
      text: "About the whole page.",
    })
  ).id;
  await openPage(page, served.url);
  await resized(page, 1600, 1000);
  const a = page.getByRole("tab", { name: "A", exact: true });
  const b = page.getByRole("tab", { name: "B", exact: true });
  await openPanelThread(page, root);
  const thread = page.locator(`${PANEL_THREAD}[data-lf-thread="${root}"]`);
  await scrollInstant(page, 3000);
  await scrollSettled(page);

  await a.focus();
  await page.keyboard.press("ArrowDown");
  await expect(b).toHaveAttribute("aria-selected", "true");
  await expect(thread).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(thread).toBeHidden();
  await page.waitForFunction(() => window.navigation?.transition === null);
  await page.goBack();
  await expect(a).toHaveAttribute("aria-selected", "true");
  await expect(thread).toBeVisible();
  await page.evaluate(() => window.navigation?.transition?.finished);
  await scrollSettled(page);
  expectNear(await page.evaluate(() => scrollY), 3000, 2);
});

test("authored page tabs share the column's prose beside boxed tabs", async ({
  page,
  serve,
}) => {
  const source = leafPage(
    "Authored tab flow",
    '<p id="reading">The document prose track.</p>' +
      '<section><lf-tabs id="flow" flow="page">' +
      '<lf-tab id="flow-first" label="First">' +
      '<section><p id="first-prose">First reading.</p></section>' +
      '<table data-width="wide"><tr><th>Context</th></tr><tr><td>First.</td></tr></table></lf-tab>' +
      '<lf-tab id="flow-second" label="Second">' +
      '<section><p id="second-prose">Second reading.</p></section>' +
      '<table data-width="available"><tr><th>Context</th></tr><tr><td>Second.</td></tr></table>' +
      "</lf-tab></lf-tabs></section>" +
      '<section><lf-tabs id="boxed"><lf-tab id="boxed-first" label="Boxed first">' +
      '<p>Boxed reading.</p></lf-tab><lf-tab id="boxed-second" label="Boxed second">' +
      "<p>Other boxed reading.</p></lf-tab></lf-tabs></section>",
  );
  const served = await serve(source);
  await openPage(page, served.url);
  const flow = page.locator("#flow");
  const boxed = page.locator("#boxed");
  for (const width of [1600, 900, 390]) {
    await test.step(`width ${width}`, async () => {
      await resized(page, width, 900);
      await expect(flow).toHaveCSS("border-left-width", "0px");
      await expect(boxed).toHaveCSS("border-left-width", "1px");
      const active = flow.locator(":scope > lf-tab:not([hidden])");
      await expect(active).toHaveCSS("container-type", "normal");
      const prose = await boxOf(active.locator("p"));
      const reading = await boxOf(page.locator("#reading"));
      expectNear(prose.x, reading.x, 0.5);
      expectNear(prose.width, reading.width, 0.5);
      await expect(boxed.locator(":scope > lf-tab:not([hidden])")).toHaveCSS(
        "container-type",
        "inline-size",
      );
      await flow.getByRole("tab", { name: "First", exact: true }).click();
      await page.keyboard.press("ArrowRight");
      await expect(
        flow.getByRole("tab", { name: "Second", exact: true }),
      ).toHaveAttribute("aria-selected", "true");
      await boxed.getByRole("tab", { name: "Boxed first", exact: true }).click();
      await page.keyboard.press("ArrowRight");
      await expect(
        boxed.getByRole("tab", { name: "Boxed second", exact: true }),
      ).toHaveAttribute("aria-selected", "true");
      expect(await rootOverflow(page)).toBe(0);
    });
  }
});

test("an anchored question thread marks its side tab waiting", async ({
  page,
  serve,
}) => {
  const source = leafPage(
    "Anchored question tabs",
    '<lf-tally id="queue-tally" for="queue" next></lf-tally>' +
      '<lf-tabs id="queue" list="side">' +
      '<lf-tab id="prose-ask" label="Prose ask"><p id="p-ask">Check the rollout window.</p></lf-tab>' +
      '<lf-tab id="answered-plus" label="Answered plus">' +
      '<lf-group id="keep-q" label="Keep it?"><lf-options id="keep-opt">' +
      '<lf-option id="keep-yes" label="Keep">Keep</lf-option></lf-options></lf-group>' +
      '<p id="p-plus">Follow-up question.</p></lf-tab>' +
      '<lf-tab id="prose-fyi" label="Prose FYI"><p id="p-fyi">Background notes.</p></lf-tab>' +
      "</lf-tabs>",
  );
  const comment = (id: string, element: string, text: string, question?: boolean) => ({
    id,
    kind: "comment" as const,
    author: "agent" as const,
    agent: "Claude",
    revision: 1,
    anchor: { element },
    ...(question ? { question: true } : {}),
    text,
  });
  const served = await serve(source, {
    events: [
      comment("tab-ask", "p-ask", "Does Friday work?", true),
      comment("tab-plus-ask", "p-plus", "Confirm the rollback step too?", true),
      comment("tab-fyi", "p-fyi", "FYI: benchmarks are green."),
    ],
  });
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "keep-opt",
    verb: "choose",
    detail: { value: ["keep-yes"] },
    answered: true,
  });
  await openPage(page, served.baseUrl);
  const tabs = page.locator("#queue").getByRole("tab");
  const tallyCount = page.locator("#queue-tally .lf-tally-count");
  const nextQuestion = page.locator("#queue-tally .lf-tally-next");

  await expect(tallyCount).toHaveText("2 left to answer");
  await expect(nextQuestion).toBeEnabled();

  await expect(tabs.nth(0).locator("[data-lf-symbol=inbox]")).toBeVisible();
  await expect(tabs.nth(0).locator(".lf-tab-answer")).toHaveCount(0);
  await expect(tabs.nth(0)).toHaveAccessibleDescription("Waiting on me");

  await expect(tabs.nth(1).locator("[data-lf-symbol=inbox]")).toBeVisible();
  await expect(tabs.nth(1).locator(".lf-tab-answer")).toHaveText("Keep");
  await expect(tabs.nth(1)).toHaveAccessibleDescription("Waiting on me");

  await expect(tabs.nth(2).locator(".lf-tab-status")).toHaveCount(0);

  await nextQuestion.click();
  await expect(page.locator('[data-lf-thread="tab-ask"]')).toBeVisible();
  await nextQuestion.click();
  await expect(page.locator('[data-lf-thread="tab-plus-ask"]')).toBeVisible();
  await page.keyboard.press("Escape");
  for (let i = 0; i < 12; i += 1) {
    if (await nextQuestion.evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press("Shift+Tab");
  }
  await expect(nextQuestion).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-lf-thread="tab-ask"]')).toBeVisible();

  await served.postEvent({
    id: "tab-ask-reply",
    kind: "reply",
    parent: "tab-ask",
    revision: 1,
    text: "Friday works.",
  });
  await told(page);
  await expect(tabs.nth(0).locator(".lf-tab-status")).toHaveCount(0);
  await expect(tabs.nth(1).locator("[data-lf-symbol=inbox]")).toBeVisible();
  await expect(tallyCount).toHaveText("1 left to answer");

  await served.postEvent({
    id: "tab-plus-reply",
    kind: "reply",
    parent: "tab-plus-ask",
    revision: 1,
    text: "Confirmed.",
  });
  await told(page);
  await expect(tabs.nth(1).locator("[data-lf-symbol=check]")).toBeVisible();
  await expect(tabs.nth(1).locator(".lf-tab-answer")).toHaveText("Keep");
  await expect(tabs.nth(1)).toHaveAccessibleDescription("Answered");
  await expect(tallyCount).toHaveText("Answered");
  await expect(nextQuestion).toHaveCount(0);
});

test("page search marks matching tabs without moving them", async ({ page, serve }) => {
  const source = leafPage(
    "Search nested tabs",
    '<lf-tabs id="page-parts" list="side">' +
      '<lf-tab id="part-a" label="Overview"><div class="layout-column">' +
      "<h1>Overview</h1>" +
      '<lf-tabs id="demo-tabs">' +
      '<lf-tab id="tab-a" label="First"><p>copper one and copper two</p></lf-tab>' +
      '<lf-tab id="tab-b" label="Second"><p>nothing here</p></lf-tab>' +
      '<lf-tab id="tab-c" label="Third"><p>copper three</p></lf-tab>' +
      "</lf-tabs></div></lf-tab>" +
      '<lf-tab id="part-b" label="Details"><div class="layout-column">' +
      "<h1>Details</h1><p>copper four</p></div></lf-tab></lf-tabs>",
    { layout: null },
  );
  const served = await serve(source);
  await openPage(page, served.url);
  await rendered(page);

  const partsStrip = page.locator("#page-parts > .lf-tabstrip");
  await expect(page.locator("#page-parts")).toHaveAttribute("list", "side");
  const partsTabs = partsStrip.getByRole("tab");
  const innerTabs = page.locator("#demo-tabs > .lf-tabstrip .lf-tab-btn");
  await expect(partsTabs).toHaveCount(2);
  await expect(innerTabs).toHaveCount(3);

  const boxes = () =>
    page.getByRole("tab").evaluateAll((tabs) =>
      tabs.map((tab) => {
        const { x, y, width, height } = tab.getBoundingClientRect();
        return [tab.id, x, y + scrollY, width, height];
      }),
    );

  const atRest = await boxes();
  await page.keyboard.press("/");
  const field = page.getByRole("searchbox", { name: "Search page text" });
  await expect(field).toBeVisible();
  await field.fill("copper");
  await expect(page.locator(".lf-page-search-status")).toHaveText("1 of 4");

  const marks = (tabs: Locator) =>
    tabs.evaluateAll((els) =>
      els.map((tab) => (tab as HTMLElement).dataset["lfTabMark"] ?? null),
    );

  await expect(partsTabs.nth(0)).toHaveAccessibleName("Overview");
  await expect(partsTabs.nth(0)).toHaveAccessibleDescription("3 matches");
  await expect(partsTabs.nth(1)).toHaveAccessibleDescription("1 match");
  expect(await marks(partsTabs)).toEqual(["active", "match"]);
  expect(await marks(innerTabs)).toEqual(["active", null, "match"]);
  expect(await boxes()).toEqual(atRest);
  const warn = await tokenColour(page, "--lf-warn");
  await expect(partsTabs.nth(1).locator(".lf-tab-name")).toHaveCSS(
    "border-left",
    `2px solid ${warn}`,
  );
  await expect(innerTabs.nth(2).locator(".lf-tab-name")).toHaveCSS(
    "border-top",
    `2px solid ${warn}`,
  );

  await page.keyboard.press("Tab");
  await expect(page.locator(".lf-page-search-status")).toHaveText("2 of 4");
  expect(await marks(innerTabs)).toEqual(["active", null, "match"]);

  await page.keyboard.press("Tab");
  await expect(page.locator(".lf-page-search-status")).toHaveText("3 of 4");
  await expect(innerTabs.nth(2)).toHaveAttribute("aria-selected", "true");
  expect(await marks(innerTabs)).toEqual(["match", null, "active"]);
  expect(await boxes()).toEqual(atRest);

  await page.keyboard.press("Tab");
  await expect(page.locator(".lf-page-search-status")).toHaveText("4 of 4");
  await expect(partsTabs.nth(1)).toHaveAttribute("aria-selected", "true");
  expect(await marks(partsTabs)).toEqual(["match", "active"]);

  await page.keyboard.press("Escape");
  await expect(field).toBeHidden();
  await expect(page.locator("[data-lf-tab-mark]")).toHaveCount(0);
});

test("horizontal tabs mark waiting questions without growing the strip", async ({
  page,
  serve,
}) => {
  const source = leafPage(
    "Horizontal question",
    '<header><h1>Review</h1></header><lf-tabs id="views">' +
      '<lf-tab id="ask-tab" label="Decide"><div class="layout-column">' +
      '<lf-group id="route-ask" label="Pick a route">' +
      '<lf-options id="route"><lf-option id="route-a">Alpha</lf-option>' +
      '<lf-option id="route-b">Beta</lf-option></lf-options></lf-group></div></lf-tab>' +
      '<lf-tab id="notes-tab" label="Notes"><div class="layout-column">' +
      "<p>Nothing waiting here.</p></div></lf-tab></lf-tabs>",
    { layout: null },
  );
  const served = await serve(source);
  await openPage(page, served.url);
  await resized(page, 1200, 800);
  const decide = page.getByRole("tab", { name: "Decide" });
  const notes = page.getByRole("tab", { name: "Notes" });

  await expect(decide.locator("[data-lf-symbol=inbox]")).toBeVisible();
  await expect(notes.locator(".lf-tab-status")).toHaveCount(0);
  await expect(decide).toHaveAccessibleDescription("Waiting on me");
  expectNear((await boxOf(decide)).height, (await boxOf(notes)).height, 1);

  await sending(page, "horizontal tab pick", () =>
    page.locator("#route .lf-pick").first().click(),
  );
  await expect(decide.locator(".lf-tab-status")).toHaveCount(0);
  await expect(decide).toHaveAccessibleDescription("");
});

test("views shell pins header on desktop and scrolls it on phones", async ({
  page,
  serve,
}) => {
  const body = rep(60, (n) => `<p>Essay paragraph ${n}.</p>`);
  const source = leafPage(
    "Mixed page views",
    '<header id="page-head"><h1>Launch review</h1></header>' +
      '<lf-tabs id="views">' +
      '<lf-tab id="work-tab" label="Queue"><div id="work" class="layout-workspace">' +
      '<div id="work-body"><p>Workspace queue.</p></div></div></lf-tab>' +
      `<lf-tab id="essay-tab" label="Essay"><article class="layout-column"><h2>Essay</h2>${body}</article></lf-tab>` +
      '<lf-tab id="notes-tab" label="Notes"><p id="bare-note">Bare view.</p></lf-tab></lf-tabs>',
    { layout: null },
  );
  const served = await serve(source, { packages: ["ui"], reading: false });
  await openPage(page, served.url);
  await resized(page, 1280, 800);

  const ws = await page.evaluate(() => {
    const head = document.getElementById("page-head")!.getBoundingClientRect();
    const strip = document
      .querySelector("#views > .lf-tabstrip")!
      .getBoundingClientRect();
    const work = document.getElementById("work")!.getBoundingClientRect();
    const scroller = document.scrollingElement!;
    return {
      headBottom: head.bottom,
      stripTop: strip.top,
      stripBottom: strip.bottom,
      workTop: work.top,
      workBottom: Math.round(work.bottom),
      window: innerHeight,
      scrolls: scroller.scrollHeight - scroller.clientHeight,
    };
  });
  expectNear(ws.stripTop, ws.headBottom, 0.5);
  expectNear(ws.workTop, ws.stripBottom, 0.5);
  expect(ws.workBottom).toBe(ws.window);
  expect(ws.scrolls).toBeLessThanOrEqual(0);

  await page.getByRole("tab", { name: "Essay" }).click();
  await scrollInstant(page, 400);
  await scrollSettled(page);
  const scrolled = await page.evaluate(() => {
    const head = document.getElementById("page-head")!;
    const strip = document.querySelector("#views > .lf-tabstrip")!;
    return {
      headPos: getComputedStyle(head).position,
      headTop: Math.round(head.getBoundingClientRect().top),
      headBottom: head.getBoundingClientRect().bottom,
      stripTop: strip.getBoundingClientRect().top,
    };
  });
  expect(scrolled.headPos).toBe("sticky");
  expect(scrolled.headTop).toBe(0);
  expectNear(scrolled.stripTop, scrolled.headBottom, 0.5);

  await page.getByRole("tab", { name: "Notes" }).click();
  await expect(page.locator("#bare-note")).toBeVisible();
  const readWordEdges = () =>
    page.evaluate(() =>
      ["#page-head h1", "#views [role=tab]", "#bare-note"].map((s) => {
        const walk = document.createTreeWalker(
          document.querySelector(s)!,
          NodeFilter.SHOW_TEXT,
          {
            acceptNode: (text) =>
              (text.textContent ?? "").trim()
                ? NodeFilter.FILTER_ACCEPT
                : NodeFilter.FILTER_SKIP,
          },
        );
        const range = document.createRange();
        range.selectNodeContents(walk.nextNode()!);
        return Math.round(range.getBoundingClientRect().left);
      }),
    );
  for (const width of [1280, 540]) {
    await resized(page, width, 800);
    const [title, tab, bare] = await readWordEdges();
    expect(bare, `width=${width}`).toBe(title);
    expectNear(tab!, title!, 2, `width=${width}`);
  }

  await page.getByRole("tab", { name: "Essay" }).click();
  await resized(page, 540, 800);
  await scrollInstant(page, 400);
  await scrollSettled(page);
  const phone = await page.evaluate(() => {
    const head = document.getElementById("page-head")!;
    const strip = document.querySelector("#views > .lf-tabstrip")!;
    return {
      headPos: getComputedStyle(head).position,
      headBottom: Math.round(head.getBoundingClientRect().bottom),
      stripTop: Math.round(strip.getBoundingClientRect().top),
    };
  });
  expect(phone.headPos).toBe("static");
  expect(phone.headBottom).toBeLessThanOrEqual(0);
  expect(phone.stripTop).toBe(0);
});

test("two side lists each open their own drawer", async ({ browser, serve }) => {
  const sets = (["first", "second"] as const)
    .map(
      (name) =>
        `<lf-tabs id="${name}" list="side">` +
        `<lf-tab id="${name}-a" label="${name} one"><p>${name} one.</p></lf-tab>` +
        `<lf-tab id="${name}-b" label="${name} two"><p>${name} two.</p></lf-tab></lf-tabs>`,
    )
    .join("");
  const served = await serve(leafPage("Two side lists", sets, { layout: null }));
  const page = await browser.newPage({ viewport: { width: 543, height: 996 } });
  await openPage(page, served.url);
  for (const [opened, other] of [
    ["first", "second"],
    ["second", "first"],
  ] as const) {
    await page.locator(`#${opened} > .lf-tabbar .lf-tabbar-toggle`).click();
    await expect(page.locator(`#${opened} > .lf-tabstrip`)).toBeVisible();
    await expect(page.locator(`#${other} > .lf-tabstrip`)).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(page.locator(`#${opened} > .lf-tabstrip`)).toBeHidden();
  }
});

test(
  "a tap on the page a side list's drawer shades only closes the drawer",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(
      leafPage(
        "A drawer over a question",
        '<lf-tabs id="views" list="side"><lf-tab id="one" label="One">' +
          '<lf-group id="when" label="When?"><lf-options id="when-picks">' +
          '<lf-option id="today">Today</lf-option>' +
          '<lf-option id="later">Later</lf-option></lf-options></lf-group>' +
          "</lf-tab></lf-tabs>",
        { layout: null },
      ),
    );
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    });
    await openPage(page, served.url);
    const strip = page.locator("#views > .lf-tabstrip");
    const later = page.locator("#later");
    await page.locator("#views > .lf-tabbar .lf-tabbar-toggle").tap();
    await expect(strip).toBeVisible();
    const { x, y, width, height } = await boxOf(later);
    await page.touchscreen.tap(x + width - 12, y + height / 2);
    await expect(strip).toBeHidden();
    await rendered(page);
    await expect(later).not.toHaveAttribute("selected");
    await sending(page, "the pick", () =>
      page.touchscreen.tap(x + width - 12, y + height / 2),
    );
    await expect(later).toHaveAttribute("selected");
  },
);

test("a side list's drawer takes focus only from inside its set", async ({
  browser,
  serve,
}) => {
  const source = leafPage(
    "Side list drawer focus",
    '<button id="outside">Outside</button>' +
      '<lf-tabs id="views" list="side">' +
      '<lf-tab id="one" label="One"><p>One.</p></lf-tab>' +
      '<lf-tab id="two" label="Two"><p>Two.</p></lf-tab></lf-tabs>',
    { layout: null },
  );
  const served = await serve(source);
  const page = await browser.newPage({ viewport: { width: 543, height: 996 } });
  await openPage(page, served.url);
  const toggle = page.locator("#views > .lf-tabbar .lf-tabbar-toggle");
  const strip = page.locator("#views > .lf-tabstrip");
  const openTab = strip.getByRole("tab", { name: "One" });

  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(strip).toBeVisible();
  await expect(openTab).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(strip).toBeHidden();

  const outside = page.locator("#outside");
  await outside.focus();
  await strip.evaluate((node) => (node as HTMLElement).showPopover());
  await expect(strip).toBeVisible();
  await rendered(page);
  await expect(outside).toBeFocused();
});

test("narrow side list keeps panel flush and toggle still on press", async ({
  browser,
  serve,
}) => {
  const source = leafPage(
    "Narrow side views",
    "<header><h1>Screen review</h1></header>" +
      '<lf-tabs id="views" list="side">' +
      '<lf-tab id="short-tab" label="Short"><div class="layout-column">' +
      "<h2>Short</h2><p>One brief paragraph.</p></div></lf-tab>" +
      '<lf-tab id="taller-tab" label="Taller"><div class="layout-column"><h2>Taller</h2>' +
      rep(10, (n) => `<p>Paragraph ${n}.</p>`) +
      "</div></lf-tab></lf-tabs>",
    { layout: null },
  );
  const served = await serve(source);
  const page = await browser.newPage({ viewport: { width: 543, height: 996 } });
  await openPage(page, served.url);
  const bar = page.locator("#views > .lf-tabbar");
  const toggle = bar.locator(".lf-tabbar-toggle");
  await expect(bar).toBeVisible();

  for (const [tabId, switchNext] of [
    ["#short-tab", true],
    ["#taller-tab", false],
  ] as const) {
    const barBox = await boxOf(bar);
    const panelBox = await boxOf(page.locator(tabId));
    expectNear(panelBox.y, barBox.y + barBox.height, 1, tabId);
    if (switchNext) {
      await bar.getByRole("button", { name: "Next tab" }).click();
      await expect(page.locator("#taller-tab")).toBeVisible();
    }
  }

  const beforeLabel = await boxOf(toggle.locator(".lf-tabbar-label"));
  const beforeChev = await boxOf(toggle.locator(".lf-tabbar-chevron"));
  const togBox = await boxOf(toggle);
  await page.mouse.move(togBox.x + togBox.width - 10, togBox.y + togBox.height / 2);
  await page.mouse.down();
  await rendered(page);
  const downLabel = await boxOf(toggle.locator(".lf-tabbar-label"));
  const downChev = await boxOf(toggle.locator(".lf-tabbar-chevron"));
  await page.mouse.up();
  expectNear(downLabel.x, beforeLabel.x, 0.5);
  expectNear(downChev.x, beforeChev.x, 0.5);

  const drawer = page.locator("#views > .lf-tabstrip");
  await expect(drawer).toBeVisible();
  expect((await boxOf(drawer)).x).toBeGreaterThanOrEqual(5);
});

test("pane page tabs track their pane scroller and pin strip flush", async ({
  page,
  serve,
}) => {
  const prose = (
    prefix: string,
    count = 30,
    extra?: Readonly<Record<number, string>>,
  ) =>
    rep(
      count,
      (i) =>
        `<p>Unique ${prefix}-${String(i + 1).padStart(2, "0")} paragraph in pane.</p>` +
        (extra?.[i + 1] ?? ""),
    );

  const source = leafPage(
    "Pane page tabs",
    '<header><h1>Review</h1></header><div id="grid">' +
      '<lf-pane id="direct-pane" label="Direct"><lf-tabs id="direct-tabs" flow="page">' +
      `<lf-tab id="d-one" label="Findings"><h2>Findings</h2>${prose("alpha", 30, { 15: "<p><a id=jump-three href=#d-target>To target</a></p>" })}</lf-tab>` +
      `<lf-tab id="d-two" label="Contracts"><h2>Contracts</h2>${prose("beta")}</lf-tab>` +
      `<lf-tab id="d-three" label="Timing"><h2>Timing</h2>${prose("gamma", 30, { 5: "<h3 id=d-target>Target</h3>" })}</lf-tab>` +
      `<lf-tab id="d-four" label="Fourth"><h2>Fourth</h2>${prose("delta", 20)}</lf-tab>` +
      "</lf-tabs></lf-pane>" +
      '<lf-pane id="wrapped-pane" label="Wrapped">' +
      '<div id="wrapped-body"><p id="wrapped-intro">Intro above tabs.</p>' +
      '<lf-tabs id="wrapped-tabs" flow="page">' +
      `<lf-tab id="w-one" label="One">${prose("w1")}</lf-tab>` +
      `<lf-tab id="w-two" label="Two">${prose("w2")}</lf-tab>` +
      `<lf-tab id="w-three" label="Three">${prose("w3")}</lf-tab>` +
      "</lf-tabs></div></lf-pane></div>",
    {
      layout: "workspace",
      head:
        "<style>#grid { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }" +
        " #wrapped-intro { height: 180px; }</style>",
    },
  );
  const served = await serve(source);
  await openPage(page, served.url);
  await resized(page, 1280, 720);
  await paneScrollBehavior(page.locator("#direct-pane"), "bounded");

  const scrollToPos = async (scroller: string, top: number) => {
    await page.evaluate(
      ([s, y]) => document.querySelector(s)!.scrollTo({ top: y, behavior: "instant" }),
      [scroller, top] as const,
    );
    await scrollSettled(page, scroller);
  };
  const switchTo = async (
    scroller: string,
    panel: string,
    act: () => Promise<void>,
  ) => {
    await act();
    await expect(page.locator(panel)).toBeVisible();
    await rendered(page);
    await scrollSettled(page, scroller);
    return page.evaluate((s) => document.querySelector(s)!.scrollTop, scroller);
  };
  const stripDelta = (scroller: string, tabs: string) =>
    page.evaluate(
      ([s, t]) => {
        const sc = document.querySelector(s)!;
        const st = document.querySelector(`${t} > .lf-tabstrip`)!;
        return (
          st.getBoundingClientRect().top - sc.getBoundingClientRect().top - sc.clientTop
        );
      },
      [scroller, tabs] as const,
    );

  const direct = page.locator("#direct-tabs");
  await scrollToPos("#direct-tabs", 500);
  expectNear(await stripDelta("#direct-tabs", "#direct-tabs"), 0, 0.5);

  expect(
    await switchTo("#direct-tabs", "#d-two", () =>
      clickCentre(page, direct.getByRole("tab", { name: "Contracts", exact: true })),
    ),
  ).toBe(0);

  await scrollToPos("#direct-tabs", 250);
  expectNear(
    await switchTo("#direct-tabs", "#d-one", () =>
      clickCentre(page, direct.getByRole("tab", { name: "Findings", exact: true })),
    ),
    500,
    1,
  );

  const timingTop = await switchTo("#direct-tabs", "#d-three", () =>
    clickCentre(page, page.locator("#jump-three")),
  );
  expect(timingTop).toBeGreaterThan(0);
  expect(timingTop).toBeLessThan(400);
  const targetGap = await page.evaluate(
    () =>
      document.querySelector("#d-target")!.getBoundingClientRect().top -
      document.querySelector("#direct-tabs > .lf-tabstrip")!.getBoundingClientRect()
        .bottom,
  );
  expect(targetGap).toBeGreaterThanOrEqual(0);
  expect(targetGap).toBeLessThanOrEqual(24);

  await clickCentre(page, direct.getByRole("tab", { name: "Timing", exact: true }));
  expect(
    await switchTo("#direct-tabs", "#d-four", () => page.keyboard.press("ArrowRight")),
  ).toBe(0);

  const wrapped = page.locator("#wrapped-tabs");
  const stripStart = await stripDelta("#wrapped-body", "#wrapped-tabs");
  expect(stripStart).toBeGreaterThan(100);
  await scrollToPos("#wrapped-body", 50);
  expectNear(
    await switchTo("#wrapped-body", "#w-two", () =>
      clickCentre(page, wrapped.getByRole("tab", { name: "Two", exact: true })),
    ),
    50,
    1,
  );

  await scrollToPos("#wrapped-body", 550);
  expectNear(
    await switchTo("#wrapped-body", "#w-three", () =>
      clickCentre(page, wrapped.getByRole("tab", { name: "Three", exact: true })),
    ),
    stripStart,
    1,
  );
});

test("side tab reveal flashes the whole row not the name", async ({ page, serve }) => {
  const tabsHtml = (tabsId: string, prefix: string, attrs = "") =>
    `<lf-tabs id="${tabsId}"${attrs}>` +
    (["one", "two"] as const)
      .map((n) => {
        const title = capitalise(n);
        return (
          `<lf-tab id="${prefix}-${n}" label="${title}" summary="Summary ${n}">` +
          `<lf-group id="ask-${prefix}-${n}" label="Pick ${n}?"><h2>Pick ${n}?</h2>` +
          `<lf-options id="opt-${prefix}-${n}"><lf-option id="y-${prefix}-${n}">Yes</lf-option>` +
          `<lf-option id="n-${prefix}-${n}">No</lf-option></lf-options></lf-group></lf-tab>`
        );
      })
      .join("") +
    "</lf-tabs>";

  const served = await serve(
    leafPage(
      "Tab reveal cues",
      `<h1>Review</h1>${tabsHtml("side-tabs", "s", ' list="side"')}${tabsHtml("horiz-tabs", "h")}`,
    ),
  );
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await holdMotion(page);

  const flashCounts = (tabsId: string, panelId: string) =>
    page.locator(`#${tabsId} [aria-controls="${panelId}"]`).evaluate((tab) => ({
      row: tab.getAnimations().length,
      name: tab.querySelector(".lf-tab-name")!.getAnimations().length,
    }));

  await page.keyboard.press("q");
  await expect(page.locator("#ask-s-one")).toBeFocused();
  await page.keyboard.press("q");
  await expect(page.locator("#ask-s-two")).toBeFocused();
  await expect(page.locator('#side-tabs [aria-controls="s-two"]')).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(await flashCounts("side-tabs", "s-two")).toEqual({ row: 1, name: 0 });

  await page.keyboard.press("q");
  await expect(page.locator("#ask-h-one")).toBeFocused();
  await page.keyboard.press("q");
  await expect(page.locator("#ask-h-two")).toBeFocused();
  await expect(page.locator('#horiz-tabs [aria-controls="h-two"]')).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(await flashCounts("horiz-tabs", "h-two")).toEqual({ row: 0, name: 1 });
});

test("counts in Leaf's words read in order on a right-to-left page", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Right to left",
      `<div dir="rtl"><h1>مراجعة</h1>
<p><lf-tally id="left" for="ask"></lf-tally></p>
<lf-group id="ask"><h2>هل ننشر؟</h2><lf-options id="pick">
<lf-option id="yes">نعم</lf-option><lf-option id="no">لا</lf-option></lf-options></lf-group>
<lf-tabs id="queue" list="side"><lf-tab id="first" label="الأول"><p>أول</p></lf-tab>
<lf-tab id="second" label="الثاني"><p>ثان</p></lf-tab></lf-tabs>
<lf-filter id="rows"><p>واحد</p><p>اثنان</p></lf-filter></div>`,
    ),
  );
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  await openPage(page, served.url);
  for (const selector of [
    ".lf-tally-count",
    ".lf-tabbar-count",
    ".lf-filter-results > [role=status]",
  ]) {
    const words = page.locator(selector);
    await expect(words).toBeVisible();
    const [first, last] = await words.evaluate((count) => {
      const text = document
        .createTreeWalker(count, NodeFilter.SHOW_TEXT)
        .nextNode() as Text;
      return [0, text.length - 1].map((at) => {
        const glyph = document.createRange();
        glyph.setStart(text, at);
        glyph.setEnd(text, at + 1);
        return glyph.getBoundingClientRect().left;
      }) as [number, number];
    });
    expect(first, selector).toBeLessThan(last);
  }
});

test("a walk down a drawer keeps the open tab in it", async ({ page, serve }) => {
  const items = rep(
    20,
    (n) =>
      `<lf-tab id="item-${n}" label="Item ${n}" summary="Summary ${n}"><p>Item ${n}.</p></lf-tab>`,
  );
  const served = await serve(
    leafPage(
      "Long drawer",
      `<h1 id="title">Queue</h1><lf-tabs id="queue" list="side">${items}</lf-tabs>`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 390, 700);
  await page.locator("#queue .lf-tabbar-toggle").focus();
  await page.keyboard.press("Enter");
  const tabs = page.locator("#queue").getByRole("tab");
  await expect(tabs.first()).toBeFocused();
  const walk: [string, number][] = [
    ...Array.from({ length: 13 }, (_, n): [string, number] => ["ArrowDown", n + 1]),
    ["ArrowUp", 12],
  ];
  for (const [key, landing] of walk) {
    await page.keyboard.press(key);
    await expect(tabs.nth(landing)).toBeFocused();
    await expect(tabs.nth(landing)).toBeInViewport({ ratio: 0.99 });
  }
  await page.keyboard.press("Enter");
  await expect(page.locator("#queue > .lf-tabstrip")).toBeHidden();
  await expect(page.locator("#item-12")).toBeVisible();
});

test("a reload keeps the reader's place under a wrapped row", async ({
  page,
  serve,
}) => {
  const tabs = rep(
    4,
    (n) =>
      `<lf-tab id="view-${n}" label="A long view name ${n}">` +
      `${rep(60, (at) => `<p id="p-${n}-${at}">View ${n}, line ${at}.</p>`)}</lf-tab>`,
  );
  const served = await serve(
    leafPage(
      "Wrapped page tabs",
      `<h1 id="title">Views</h1><lf-tabs id="views" flow="page">${tabs}</lf-tabs>`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 390, 844);
  const line = page.locator("#p-0-30");
  await line.evaluate((el) =>
    scrollTo({ top: el.getBoundingClientRect().top + scrollY - 300 }),
  );
  await scrollSettled(page);
  for (let i = 0; i < 2; i += 1) {
    await page.reload();
    await waitUntilReady(page);
    await scrollSettled(page);
    expectNear((await boxOf(line)).y, 300, 8);
  }
});

test("a boxed set in a box that shrinks to fit keeps its content's width", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Shrunk box",
      '<h1 id="title">Fit</h1><section style="width: fit-content"><lf-tabs id="fit">' +
        '<lf-tab id="fit-a" label="First"><p id="words">Several words on one line.</p>' +
        '</lf-tab><lf-tab id="fit-b" label="Second"><p>B</p></lf-tab></lf-tabs></section>',
    ),
  );
  await openPage(page, served.url);
  expect((await boxOf(page.locator("#fit"))).width).toBeGreaterThan(100);
});

test("page views' first tab stands under the page's title on a phone", async ({
  page,
  serve,
}) => {
  const served = await serve(ROOT_PARTS_HTML.replace(' list="side"', ""));
  await openPage(page, served.url);
  for (const width of [1200, 390]) {
    await resized(page, width, 844);
    const title = await boxOf(page.locator("h1"));
    const tab = await boxOf(page.locator("#root-parts").getByRole("tab").first());
    expectNear(tab.x, title.x, 1);
  }
});

test("a side list's summary starts where its name does on a right-to-left page", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Queue",
      '<h1 id="title">Queue</h1><section id="rtl" dir="rtl"><lf-tabs id="queue" list="side">' +
        '<lf-tab id="item-a" label="Canary" summary="0 of 47 real"><p>A</p></lf-tab>' +
        '<lf-tab id="item-b" label="Latency"><p>B</p></lf-tab></lf-tabs></section>',
    ),
  );
  await openPage(page, served.url);
  const row = page.locator("#queue").getByRole("tab").first();
  const right = async (part: string) => {
    const box = await boxOf(row.locator(part));
    return box.x + box.width;
  };
  expectNear(await right(".lf-tab-name"), await right(".lf-tab-summary"), 1);
  expect((await boxOf(row.locator(".lf-tab-summary"))).width).toBeLessThan(
    (await boxOf(row)).width - 20,
  );
});

test(
  "a drawer a finger opens shows the open tab",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const items = rep(
      30,
      (n) => `<lf-tab id="item-${n}" label="Item ${n}"><p>Item ${n}.</p></lf-tab>`,
    );
    const served = await serve(
      leafPage(
        "Long drawer",
        `<h1 id="title">Queue</h1><lf-tabs id="queue" list="side">${items}</lf-tabs>`,
      ),
    );
    const page = await browser.newPage({
      viewport: { width: 390, height: 700 },
      hasTouch: true,
    });
    await openPage(page, `${served.url}#item-24`);
    await expect(page.locator("#item-24")).toBeVisible();
    await page.locator("#queue .lf-tabbar-toggle").tap();
    await expect(page.locator("#queue").getByRole("tab").nth(24)).toBeInViewport({
      ratio: 0.99,
    });
  },
);

test("a side list workspace scrolls its list and its item apart", async ({
  browser,
  page,
  serve,
}) => {
  const tickets = rep(
    30,
    (n) =>
      `<lf-tab id="t-${n}" label="Ticket ${n}" summary="sev ${n % 3}">` +
      rep(
        40,
        (line) =>
          `<p id="p-${n}-${line}">Line ${line} of what went wrong with ticket ${n}.</p>`,
      ) +
      "</lf-tab>",
  );
  const source = leafPage(
    "a long queue",
    `<header><h1>Queue</h1></header><lf-tabs id="queue" list="side">${tickets}</lf-tabs>`,
    { layout: "workspace" },
  );
  const served = await serve(source);
  await openPage(page, served.url);
  await resized(page, 1280, 720);

  const readState = (target: Page) =>
    target.evaluate(() => {
      const strip = document.querySelector("#queue > .lf-tabstrip")!;
      const item = document.querySelector("#queue lf-tab:not([hidden])")!;
      const selected = strip
        .querySelector('[aria-selected="true"]')!
        .getBoundingClientRect();
      const room = strip.getBoundingClientRect();
      return {
        page: document.scrollingElement!.scrollHeight - innerHeight,
        list: [strip.scrollTop, strip.scrollHeight - strip.clientHeight] as const,
        item: [item.scrollTop, item.scrollHeight - item.clientHeight] as const,
        itemTop: item.getBoundingClientRect().top,
        stripBottom: room.bottom,
        selectedShown:
          selected.top >= room.top - 1 && selected.bottom <= room.bottom + 1,
      };
    });

  const before = await readState(page);
  expect(before.page).toBeLessThanOrEqual(0);
  expect(before.list[1]).toBeGreaterThan(0);
  expect(before.item[1]).toBeGreaterThan(0);

  await page.locator("#p-0-2").click();
  await page.keyboard.press("d");
  await page.waitForFunction(() => document.querySelector("#t-0")!.scrollTop > 0);
  const read = await readState(page);
  expect(read.list[0]).toBe(0);
  expect(read.page).toBeLessThanOrEqual(0);

  // Reading on while the window is too narrow to fill preserves the reading line on widen.
  const topLine = () =>
    page.evaluate(() => {
      const item = document.querySelector("#t-0")!;
      const top = Math.max(item.getBoundingClientRect().top, 60);
      return [...item.querySelectorAll("p")].findIndex(
        (p) => p.getBoundingClientRect().bottom > top + 2,
      );
    });
  await resized(page, 700, 720);
  await rendered(page);
  const narrow = await topLine();
  await page.keyboard.press("d");
  await expect.poll(topLine).toBeGreaterThan(narrow + 4);
  await scrollSettled(page);
  await rendered(page);
  const readOn = await topLine();
  await resized(page, 1280, 720);
  await rendered(page);
  const widened = await topLine();
  expect(Math.abs(widened - readOn)).toBeLessThanOrEqual(2);

  await page.getByRole("tab", { name: "Ticket 0" }).focus();
  for (let i = 0; i < 20; i += 1) await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("tab", { name: "Ticket 20" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const walked = await readState(page);
  expect(walked.list[0]).toBeGreaterThan(0);
  expect(walked.selectedShown).toBe(true);
  expect(walked.itemTop).toBe(before.itemTop);
  expect(walked.page).toBeLessThanOrEqual(0);

  // Below 41.5rem in a filled workspace, the queue bar stacks over the scrolling item.
  const narrowSource = source.replace(
    "</head>",
    "<style>#queue { max-inline-size: 36rem }</style></head>",
  );
  const narrowPage = await browser.newPage();
  await openPage(narrowPage, (await serve(narrowSource)).url);
  await resized(narrowPage, 1280, 600);
  await narrowPage.waitForFunction(() => {
    const bar = document.querySelector("#queue > .lf-tabbar")!.getBoundingClientRect();
    const item = document
      .querySelector("#queue lf-tab:not([hidden])")!
      .getBoundingClientRect();
    return bar.width > 0 && bar.right > item.left + 1 && item.top >= bar.bottom - 1;
  });
  const stacked = await readState(narrowPage);
  expect(stacked.page).toBeLessThanOrEqual(0);
  expect(stacked.item[1]).toBeGreaterThan(0);
});

async function verifyViewsNavigationAndHistory(
  page: Page,
  url: string,
  config: {
    readonly rootId: string;
    readonly planId: string;
    readonly evidenceId: string;
    readonly rollbackId: string;
    readonly signInId: string;
    readonly backKey: "ArrowLeft" | "ArrowUp";
    readonly resizeWidth: number;
    readonly stripHoldsStill: boolean;
    readonly checkPlanStart: (planStart: number, evidenceRead: number) => Promise<void>;
    readonly checkShortSummary: (summaryY: number) => Promise<void>;
  },
): Promise<void> {
  await openPage(page, url);
  await resized(page, 1280, 720);
  const tabs = page.locator(`#${config.rootId}`);
  const plan = tabs.getByRole("tab", { name: "Plan", exact: true });
  const evidence = tabs.getByRole("tab", { name: "Evidence", exact: true });
  const summary = tabs.getByRole("tab", { name: "Summary", exact: true });
  const strip = page.locator(`#${config.rootId} > .lf-tabstrip`);

  const settled = async () => {
    await scrollSettled(page);
    return page.evaluate(() => scrollY);
  };
  const switchTo = async (tab: Locator) => {
    const before = config.stripHoldsStill ? await boxOf(strip) : null;
    await clickCentre(page, tab);
    await expect(tab).toHaveAttribute("aria-selected", "true");
    const at = await settled();
    if (before) {
      const after = await boxOf(strip);
      expectNear(after.x, before.x, 1);
      expectNear(after.y, before.y, 1);
      expectNear(after.width, before.width, 1);
      expectNear(after.height, before.height, 1);
    }
    return at;
  };
  const readAt = async (y: number) => {
    await scrollInstant(page, y);
    return settled();
  };

  await expect(plan).toHaveAttribute("aria-selected", "true");
  expect(await settled()).toBe(0);
  expect(await switchTo(summary)).toBe(0);
  expect(await switchTo(evidence)).toBe(0);
  expect(page.url().endsWith(`#${config.evidenceId}`)).toBe(true);

  const evidenceRead = await readAt(450);
  const planStart = await switchTo(plan);
  await config.checkPlanStart(planStart, evidenceRead);
  await config.checkShortSummary(await switchTo(summary));

  expectNear(await switchTo(evidence), evidenceRead, 2);
  expectNear(await switchTo(evidence), evidenceRead, 2);

  await expect(evidence).toBeFocused();
  await page.keyboard.press(config.backKey);
  await expect(plan).toHaveAttribute("aria-selected", "true");
  await expect(plan).toBeFocused();
  expectNear(await settled(), planStart, 2);
  await page.keyboard.press("ArrowRight");
  await expect(evidence).toHaveAttribute("aria-selected", "true");
  await expect(evidence).toBeFocused();
  expectNear(await settled(), evidenceRead, 2);

  await page.goBack();
  await expect(plan).toHaveAttribute("aria-selected", "true");
  expect(page.url().endsWith(`#${config.planId}`)).toBe(true);
  expectNear(await settled(), planStart, 2);
  await page.goForward();
  await expect(evidence).toHaveAttribute("aria-selected", "true");
  expect(page.url().endsWith(`#${config.evidenceId}`)).toBe(true);
  expectNear(await settled(), evidenceRead, 2);

  // Fragment jump into a hidden view lands on target and returns on Back.
  await page.evaluate((id) => {
    location.hash = id;
  }, config.rollbackId);
  await expect(plan).toHaveAttribute("aria-selected", "true");
  await settled();
  await expect(page.locator(`#${config.rollbackId} h2`)).toBeInViewport();
  await switchTo(evidence);
  await page.goBack();
  await expect(plan).toHaveAttribute("aria-selected", "true");
  expect(page.url().endsWith(`#${config.rollbackId}`)).toBe(true);

  // Reveal updates the history entry so stepping away and going Back returns there.
  await revealing.call("revealHeld", page.locator(`#${config.evidenceId}`));
  await rendered(page);
  await expect(evidence).toHaveAttribute("aria-selected", "true");
  expect(page.url().endsWith(`#${config.evidenceId}`)).toBe(true);
  await switchTo(plan);
  await page.goBack();
  await expect(evidence).toHaveAttribute("aria-selected", "true");

  // A fresh load restoring the remembered view opens at the page's top.
  await switchTo(evidence);
  await page.goto(url);
  await expect(evidence).toHaveAttribute("aria-selected", "true");
  expect(page.url().endsWith(`#${config.evidenceId}`)).toBe(true);
  expect(await settled()).toBe(0);

  // Passage place in a hidden view survives rewrapping across a resize.
  const passage = page.locator(`#${config.signInId} p`).first();
  const belowLandingEdge = () =>
    passage.evaluate(
      (element) =>
        element.getBoundingClientRect().top -
        Number.parseFloat(
          getComputedStyle(document.scrollingElement!).scrollPaddingTop,
        ),
    );
  await passage.evaluate((element) => element.scrollIntoView({ block: "start" }));
  await page.evaluate(() => scrollBy({ top: -40, behavior: "instant" }));
  await settled();
  const left = await belowLandingEdge();
  expectNear(left, 40, 2);
  await switchTo(plan);
  await resized(page, config.resizeWidth, 720);
  await switchTo(evidence);
  expectNear(await belowLandingEdge(), left, 2);
}

test("root tabs switch views without moving the strip and follow history", async ({
  page,
  serve,
}) => {
  const served = await serve(ROOT_TABS_HTML);
  await verifyViewsNavigationAndHistory(page, served.url, {
    rootId: "root-tabs",
    planId: "plan-tab",
    evidenceId: "evidence-tab",
    rollbackId: "plan-rollback",
    signInId: "evidence-sign-in",
    backKey: "ArrowLeft",
    resizeWidth: 520,
    stripHoldsStill: false,
    checkPlanStart: async (planStart, evidenceRead) => {
      expect(planStart).toBeGreaterThan(0);
      expect(planStart).toBeLessThan(evidenceRead);
      const geometry = await page.evaluate(() => {
        const strip = document.querySelector("#root-tabs > .lf-tabstrip")!;
        return {
          panel: document.querySelector("#plan-tab")!.getBoundingClientRect().top,
          strip: strip.getBoundingClientRect().toJSON() as DOMRect,
          inset: Number.parseFloat(getComputedStyle(strip).top),
        };
      });
      expectNear(geometry.strip.top, geometry.inset, 1);
      expectNear(geometry.panel, geometry.strip.bottom, 1);
    },
    checkShortSummary: async (summaryY) => {
      expect(summaryY).toBe(
        await page.evaluate(() =>
          Math.max(0, document.scrollingElement!.scrollHeight - innerHeight),
        ),
      );
      await expect(page.locator("#release-summary")).toBeInViewport({ ratio: 1 });
    },
  });
});

test("parts switch without moving the list and follow history", async ({
  page,
  serve,
}) => {
  const served = await serve(ROOT_PARTS_HTML);
  await verifyViewsNavigationAndHistory(page, served.url, {
    rootId: "root-parts",
    planId: "plan-part",
    evidenceId: "evidence-part",
    rollbackId: "part-plan-rollback",
    signInId: "part-evidence-sign-in",
    backKey: "ArrowUp",
    resizeWidth: 900,
    stripHoldsStill: true,
    checkPlanStart: async (planStart) => {
      expect(planStart).toBe(0);
      const top = await page
        .locator("#plan-part")
        .evaluate((el) => el.getBoundingClientRect().top);
      const header = await boxOf(page.locator("main > header"));
      expectNear(top, header.y + header.height, 1);
    },
    checkShortSummary: async (summaryY) => {
      expect(summaryY).toBe(0);
      expect(
        await page.evaluate(
          () => document.scrollingElement!.scrollHeight - innerHeight,
        ),
      ).toBeLessThanOrEqual(0);
    },
  });
});

test("a strip marks its open tab by the way it runs", async ({ browser, serve }) => {
  const queue = leafPage(
    "Queue",
    '<h1 id="title">Queue</h1><section id="queue-section"><lf-tabs id="queue" list="side">' +
      rep(
        3,
        (i) =>
          `<lf-tab id="q-${i}" label="Item ${i}" summary="sev ${i}">` +
          `<p id="q-words-${i}">Item ${i}.</p></lf-tab>`,
      ) +
      "</lf-tabs></section>",
  );
  const readMark = (strip: Locator) =>
    strip.evaluate((el) => {
      const tab = el.querySelector('[aria-selected="true"]')!;
      const name = getComputedStyle(tab.querySelector(".lf-tab-name")!);
      const edge = (row: Element) => getComputedStyle(row).borderInlineStartColor;
      const other = el.querySelector('[aria-selected="false"]')!;
      return {
        flow: getComputedStyle(el).flexDirection,
        filledRow:
          getComputedStyle(tab).backgroundColor !==
          getComputedStyle(other).backgroundColor,
        linedRow:
          Number.parseFloat(getComputedStyle(tab).borderInlineStartWidth) > 0 &&
          edge(tab) !== edge(other),
        rule: Number.parseFloat(name.borderBottomWidth),
        ruleInk: name.borderBottomColor === name.color,
      };
    });

  for (const [source, stripId] of [
    [ROOT_PARTS_HTML, "#root-parts"],
    [queue, "#queue"],
  ] as const) {
    const page = await browser.newPage();
    await openPage(page, (await serve(source)).url);
    await resized(page, 1280, 720);
    const strip = page.locator(`${stripId} > .lf-tabstrip`);
    const column = await readMark(strip);
    expect(column.flow).toBe("column");
    expect(column.filledRow).toBe(true);
    expect(column.linedRow).toBe(false);
    expect(column.rule).toBe(0);

    await page.emulateMedia({ forcedColors: "active" });
    expect((await readMark(strip)).linedRow).toBe(true);
    await page.emulateMedia({ forcedColors: "none" });

    await resized(page, 390, 800);
    await page.locator(`${stripId} > .lf-tabbar .lf-tabbar-toggle`).click();
    const drawer = await readMark(strip);
    expect(drawer.flow).toBe("column");
    expect(drawer.filledRow).toBe(true);
    expect(drawer.linedRow).toBe(false);
    expect(drawer.rule).toBe(0);
  }

  // A horizontal strip runs across a row and draws only the open tab's rule under forced colors.
  const page = await browser.newPage();
  await openPage(page, (await serve(ROOT_TABS_HTML)).url);
  await resized(page, 390, 800);
  const strip = page.locator("#root-tabs > .lf-tabstrip");
  const row = await readMark(strip);
  expect(row.flow).toBe("row");
  expect(row.linedRow).toBe(false);
  expect(row.rule).toBe(2);
  expect(row.ruleInk).toBe(true);
  await page.emulateMedia({ forcedColors: "active" });
  const ruled = await strip.evaluate((el) => {
    const ground = getComputedStyle(el).backgroundColor;
    return [...el.querySelectorAll(".lf-tab-name")].map((name) => {
      const style = getComputedStyle(name);
      return (
        Number.parseFloat(style.borderBottomWidth) > 0 &&
        style.borderBottomColor !== ground
      );
    });
  });
  expect(ruled.filter(Boolean)).toHaveLength(1);
});

for (const layout of ["column", "workspace"] as const) {
  test(`wide evidence in a part takes the room it would on a page of its own (${layout})`, async ({
    browser,
    serve,
  }) => {
    const content =
      `<h1 id="t">Evidence</h1><p id="prose">Prose.</p>${evidenceTables("in")}` +
      `<section><lf-tabs id="boxed"><lf-tab id="boxed-open" label="Boxed">${evidenceTables("boxed")}` +
      '</lf-tab><lf-tab id="boxed-other" label="Other"><p>Other.</p></lf-tab></lf-tabs></section>';
    const parts = leafPage(
      "Evidence in a view",
      '<header><h1>Evidence</h1></header><lf-tabs id="parts" list="side">' +
        `<lf-tab id="compare-tab" label="Compare"><div id="compare" class="layout-${layout}">` +
        `${content}</div></lf-tab><lf-tab id="notes" label="Notes"><div class="layout-column">` +
        "<p>Notes.</p></div></lf-tab></lf-tabs>",
      { layout: null },
    );
    const alone = leafPage("Evidence on a page", content, { layout });

    type BoxMeasure = { left: number; width: number; columns: number };
    const measure = (target: Page) =>
      target.evaluate(() => {
        const box =
          document.getElementById("compare") ?? document.querySelector("main")!;
        const shell = box.parentElement!;
        const origin = shell.getBoundingClientRect().left + shell.clientLeft;
        const ids = [
          "prose",
          "in-wide",
          "in-available",
          "boxed-open",
          "boxed-wide",
          "boxed-available",
        ];
        return {
          width: Math.round(shell.clientWidth),
          boxes: Object.fromEntries(
            ids.map((id) => {
              const el = document.getElementById(id)!;
              const rect = el.getBoundingClientRect();
              return [
                id,
                {
                  left: Math.round(rect.left - origin),
                  width: Math.round(rect.width),
                  columns: Math.round(
                    el.querySelector("thead")?.getBoundingClientRect().width ?? 0,
                  ),
                },
              ];
            }),
          ) as Record<string, BoxMeasure>,
        };
      });

    const checkBoxed = (
      state: string,
      at: { width: number; boxes: Record<string, BoxMeasure> },
    ) => {
      for (const space of ["wide", "available"] as const) {
        const table = at.boxes[`boxed-${space}`]!;
        const panel = at.boxes["boxed-open"]!;
        expect(table.left, `${state} ${space}`).toBeGreaterThanOrEqual(panel.left);
        expect(table.left + table.width, `${state} ${space}`).toBeLessThanOrEqual(
          panel.left + panel.width,
        );
      }
    };

    const aloneServed = await serve(alone);
    const checkTwin = async (
      at: { width: number; boxes: Record<string, BoxMeasure> },
      state: string,
    ) => {
      const twin = await browser.newPage();
      await openPage(twin, aloneServed.url);
      await resized(twin, at.width, 900);
      expect(await measure(twin), state).toEqual(at);
      await twin.close();
    };

    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
    await openPage(page, (await serve(parts)).url);
    const desktop = await measure(page);
    checkBoxed("desktop", desktop);
    await checkTwin(desktop, "desktop");
    expect(await rootOverflow(page)).toBe(0);
    expect(desktop.boxes["in-wide"]!.width).toBeGreaterThan(720);

    await resized(page, 390, 800);
    const phone = await measure(page);
    checkBoxed("phone", phone);
    expect(await rootOverflow(page)).toBe(0);
    await checkTwin(phone, "phone");
  });
}

test("a side list longer than the window keeps its tab and open item in view", async ({
  page,
  serve,
}) => {
  const items = (key: string, count: number) =>
    rep(
      count,
      (i) =>
        `<lf-tab id="${key}-${i}" label="${capitalise(key)} ${i}">` +
        rep(30, (n) => `<p>${key} ${i} reads on, paragraph ${n}.</p>`) +
        "</lf-tab>",
    );
  const served = await serve(
    leafPage(
      "Long queue",
      `<h1 id="title">Queue</h1><lf-tabs id="queue" list="side">${items("item", 20)}` +
        `</lf-tabs><lf-tabs id="brief" list="side">${items("brief", 4)}</lf-tabs>` +
        rep(20, (n) => `<p>What follows, paragraph ${n}.</p>`),
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1200, 500);
  const tabs = page.locator("#queue").getByRole("tab");
  const itemStartsInView = (id: string) =>
    page.waitForFunction((targetId) => {
      const top = document.getElementById(targetId)!.getBoundingClientRect().top;
      return top >= 0 && top < innerHeight / 2;
    }, id);

  await expect(tabs.last()).not.toBeInViewport();
  await tabs.first().click();
  await expect(tabs.first()).toBeFocused();
  const panel = page.locator(".lf-floating-panel");
  await expect(panel).toHaveAttribute("data-lf-rest", "row");

  const walk: readonly [string, number][] = [
    ...Array.from({ length: 20 }, (_, i): [string, number] => [
      "ArrowDown",
      (i + 1) % 20,
    ]),
    ["ArrowUp", 19],
    ...Array.from({ length: 9 }, (_, i): [string, number] => ["ArrowUp", 18 - i]),
  ];
  for (const [key, landing] of walk) {
    await page.keyboard.press(key);
    const tab = tabs.nth(landing);
    await expect(tab).toBeFocused();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    await expect(tab).toBeInViewport({ ratio: 0.99 });
    const ahead = key === "ArrowDown" ? landing + 1 : landing - 1;
    if (ahead >= 0 && ahead < 20) {
      await expect(tabs.nth(ahead)).toBeInViewport({ ratio: 0.99 });
    }
    await itemStartsInView(`item-${landing}`);
  }
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");

  // Read down the open item, then walk on from the list.
  const item = await boxOf(page.locator("#item-10"));
  await page.mouse.move(item.x + item.width / 2, 300);
  await page.mouse.wheel(0, 400);
  await scrollSettled(page);
  await expect(page.locator("#item-10")).not.toBeInViewport({ ratio: 0.9 });
  await expect(tabs.nth(10)).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press("ArrowDown");
  await expect(tabs.nth(11)).toBeFocused();
  await expect(tabs.nth(11)).toHaveAttribute("aria-selected", "true");
  await itemStartsInView("item-11");

  // Read the short list's item to near its end: the list still stands beside it.
  await page.evaluate(() => {
    const brief = document.getElementById("brief-0")!;
    scrollTo({
      top: scrollY + brief.getBoundingClientRect().bottom - 200,
      behavior: "instant",
    });
  });
  await scrollSettled(page);
  await expect(page.locator("#brief").getByRole("tab").first()).toBeInViewport({
    ratio: 0.99,
  });
});

test("a workspace inside views flows when its view or root font is narrow", async ({
  browser,
  page,
  serve,
}) => {
  const body =
    "<header><h1>Release check</h1></header>" +
    '<lf-tabs id="root-parts" list="side">' +
    '<lf-tab id="ws-tab" label="Board"><div id="ws-part" class="layout-workspace">' +
    '<header id="ws-head"><h2>Board</h2></header>' +
    '<div id="ws-body" style="height: 1200px">Tall workspace body</div>' +
    "</div></lf-tab>" +
    '<lf-tab id="notes-part" label="Notes"><div class="layout-column">' +
    "<h2>Notes</h2><p>Context.</p></div></lf-tab></lf-tabs>";

  const readState = (target: Page) =>
    target.evaluate(() => {
      const part = document.getElementById("ws-part")!;
      const head = document.getElementById("ws-head")!;
      const bar = document.querySelector("#root-parts > .lf-tabbar");
      const rect = part.getBoundingClientRect();
      return {
        partHeight: Math.round(rect.height),
        partBottom: Math.round(rect.bottom),
        fullHeight: getComputedStyle(part).getPropertyValue("--lf-full-height").trim(),
        headPos: getComputedStyle(head).position,
        barVisible: bar ? getComputedStyle(bar).display !== "none" : false,
      };
    });

  const expectFlowing = async (target: Page, width: number, label: string) => {
    await resized(target, width, 720);
    const flowed = await readState(target);
    expect(flowed.fullHeight, label).toBe("");
    expect(flowed.headPos, label).toBe("static");
    expect(flowed.partHeight, label).toBeGreaterThanOrEqual(1200);
    expect(flowed.barVisible, label).toBe(false);
  };

  await openPage(
    page,
    (await serve(leafPage("Release check", body, { layout: null }))).url,
  );

  for (const width of [1280, 952]) {
    await resized(page, width, 720);
    const full = await readState(page);
    expect(full.fullHeight, `width=${width}`).toBe("1");
    expect(full.partBottom, `width=${width}`).toBe(720);
    expect(full.headPos, `width=${width}`).toBe("static");
    expect(full.barVisible, `width=${width}`).toBe(false);
  }
  for (const width of [951, 800]) {
    await expectFlowing(page, width, `width=${width}`);
  }

  // Padded `main` narrows the shell container below 44rem at 1015px viewport width.
  const paddedPage = await browser.newPage();
  await openPage(
    paddedPage,
    (
      await serve(
        leafPage("Release check", body, {
          layout: null,
          head: "<style>main { padding-inline: 32px; }</style>",
        }),
      )
    ).url,
  );
  await expectFlowing(paddedPage, 1015, "padded 1015");

  // Larger root font (20px) collapses both the 41.5rem side rail and 44rem workspace.
  const zoomedPage = await browser.newPage();
  await openPage(
    zoomedPage,
    (
      await serve(
        leafPage("Release check", body, {
          layout: null,
          head: "<style>html { font-size: 20px; }</style>",
        }),
      )
    ).url,
  );
  await resized(zoomedPage, 730, 600);
  const zoomed = await readState(zoomedPage);
  expect(zoomed.barVisible).toBe(true);
  expect(zoomed.fullHeight).toBe("");
  expect(zoomed.headPos).toBe("sticky");
  expect(zoomed.partHeight).toBeGreaterThanOrEqual(1200);
});

test("a queue stands its items under their groups", async ({
  browser,
  page,
  serve,
}) => {
  const item = (key: string, group: string | null) => {
    const name =
      `Item ${key} with a long name` +
      (key === "c" ? " that no label can share a phone's row with" : "");
    return (
      `<lf-tab id="i-${key}" label="${name}"` +
      (group ? ` group="${group}"` : "") +
      ` summary="${key} summary"><p id="p-${key}">Item ${key}.</p></lf-tab>`
    );
  };
  const queue = (groups: readonly (string | null)[]) =>
    leafPage(
      "Grouped queue",
      '<h1 id="title">Triage</h1><lf-tabs id="queue" list="side">' +
        ["a", "b", "c", "d", "e", "f"].map((key, i) => item(key, groups[i]!)).join("") +
        "</lf-tabs>",
    );

  const served = await serve(queue(["Merge", "Merge", "Close", null, "FYI", "FYI"]));
  await openPage(page, served.baseUrl);
  await resized(page, 1200, 900);

  const readRuns = (target: Page) =>
    target.evaluate(() => {
      const box = (el: Element) => el.getBoundingClientRect();
      return [...document.querySelectorAll("#queue > .lf-tabstrip > .lf-tab-run")].map(
        (run) => {
          const label = run.querySelector<HTMLElement>(":scope > .lf-tab-group");
          const first = run.querySelector('[role="tab"]')!;
          const style = getComputedStyle(run);
          return {
            label: label?.textContent ?? null,
            placed:
              !label ||
              (label.getAttribute("aria-hidden") === "true" &&
                label.tabIndex === -1 &&
                (box(label).bottom <= box(first).top + 0.5 ||
                  box(label).right <= box(first).left + 0.5)),
            ruled:
              Number.parseFloat(style.borderTopWidth) +
                Number.parseFloat(style.borderLeftWidth) >
              0,
            tabs: [...run.querySelectorAll('[role="tab"]')].map((tab) =>
              tab.getAttribute("aria-controls"),
            ),
          };
        },
      );
    });

  expect(await readRuns(page)).toEqual([
    { label: "Merge", placed: true, ruled: false, tabs: ["i-a", "i-b"] },
    { label: "Close", placed: true, ruled: true, tabs: ["i-c"] },
    { label: null, placed: true, ruled: true, tabs: ["i-d"] },
    { label: "FYI", placed: true, ruled: true, tabs: ["i-e", "i-f"] },
  ]);
  expect(
    await page.evaluate(
      () => getComputedStyle(document.getElementById("i-a")!, "::before").content,
    ),
  ).toMatch(/^(?:none|normal)$/);

  const tabs = page.locator("#queue").getByRole("tab");
  await expect(tabs).toHaveCount(6);
  await expect(tabs.nth(2)).toHaveAccessibleName(/ c summary$/);
  await expect(tabs.nth(2)).toHaveAccessibleDescription("Close group");
  await expect(tabs.nth(3)).toHaveAccessibleDescription("");
  await tabs.nth(1).focus();
  await page.keyboard.press("ArrowDown");
  await expect(tabs.nth(2)).toHaveAttribute("aria-selected", "true");
  await expect(tabs.nth(2)).toBeFocused();

  const revised = queue(["Merge", "Merge", "Merge", null, "FYI", "FYI"]);
  const stamped = await served.publish(2, revised, "Regroup");
  await waitForRevision(page, stamped.revision);
  await expect(page.locator("#queue > .lf-tabstrip .lf-tab-group")).toHaveText([
    "Merge",
    "FYI",
  ]);
  await expect(tabs.nth(2)).toHaveAccessibleDescription("Merge group");
  // Removing the Close heading moves only rows below it straight up by its height.
  await page.evaluate(() =>
    (window as Window & { lfShiftsJudged?: () => Promise<void> }).lfShiftsJudged?.(),
  );
  const moves = await consumeBrowserErrors(
    page,
    (problem) => problem.code === "moved-without-input",
  );
  const rises = new Set(moves.map((problem) => JSON.stringify(problem.values["by"])));
  expect(rises.size).toBe(1);
  for (const problem of moves) {
    const [dx, dy] = problem.values["by"] as [number, number];
    expect(dx).toBe(0);
    expect(dy).toBeLessThan(0);
  }

  // Below 41.5rem, the grouped list opens as an anchored overlay drawer from the bar.
  const thin = await browser.newPage({ viewport: { width: 603, height: 800 } });
  await openPage(thin, served.baseUrl);
  const bar = thin.locator("#queue > .lf-tabbar");
  const toggle = bar.locator(".lf-tabbar-toggle");
  const thinStrip = thin.locator("#queue > .lf-tabstrip");
  await expect(bar).toBeVisible();
  await expect(thinStrip).toBeHidden();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(bar.locator(".lf-tabbar-group")).toHaveText("Merge");
  await expect(bar.locator(".lf-tabbar-label")).toHaveText("Item a with a long name");
  await expect(bar.locator(".lf-tabbar-count")).toHaveText("1 / 6");

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(thinStrip).toBeVisible();
  expect(await readRuns(thin)).toEqual([
    { label: "Merge", placed: true, ruled: false, tabs: ["i-a", "i-b", "i-c"] },
    { label: null, placed: true, ruled: true, tabs: ["i-d"] },
    { label: "FYI", placed: true, ruled: true, tabs: ["i-e", "i-f"] },
  ]);
  const barBox = await boxOf(bar);
  const stripBox = await boxOf(thinStrip);
  const thinPanel = thin.locator("#queue > lf-tab:not([hidden])");
  expectNear((await boxOf(thinPanel)).width, barBox.width, 1);
  expectNear(stripBox.y, barBox.y + barBox.height + 4, 1);
  expect(stripBox.y + stripBox.height).toBeLessThanOrEqual(800);

  const thinTabs = thin.locator("#queue").getByRole("tab");
  await expect(thinTabs.first()).toBeFocused();
  await thin.keyboard.press("ArrowDown");
  await expect(thinTabs.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(thinTabs.nth(1)).toBeFocused();
  await expect(thinStrip).toBeVisible();
  await thin.keyboard.press("Enter");
  await expect(thinStrip).toBeHidden();
  await expect(toggle).toBeFocused();
  await expect(bar.locator(".lf-tabbar-count")).toHaveText("2 / 6");

  await toggle.click();
  await expect(thinStrip).toBeVisible();
  await thin.keyboard.press("Escape");
  await expect(thinStrip).toBeHidden();
  await expect(toggle).toBeFocused();

  await toggle.click();
  await expect(thinStrip).toBeVisible();
  await expect(thinTabs.nth(1)).toBeFocused();
  await thin.keyboard.press("Tab");
  await expect(thinStrip).toBeHidden();
  await expect(bar.getByRole("button", { name: "Previous tab" })).toBeFocused();

  await toggle.click();
  await thinTabs.nth(4).click();
  await expect(thinStrip).toBeHidden();
  await expect(bar.locator(".lf-tabbar-group")).toHaveText("FYI");
  await expect(bar.locator(".lf-tabbar-count")).toHaveText("5 / 6");

  await toggle.click();
  await expect(thinStrip).toBeVisible();
  await thin.mouse.click(550, 400);
  await expect(thinStrip).toBeHidden();

  await bar.getByRole("button", { name: "Next tab" }).click();
  await expect(bar.locator(".lf-tabbar-count")).toHaveText("6 / 6");
  await bar.getByRole("button", { name: "Next tab" }).click();
  await expect(bar.locator(".lf-tabbar-count")).toHaveText("1 / 6");
  await bar.getByRole("button", { name: "Previous tab" }).click();
  await expect(bar.locator(".lf-tabbar-count")).toHaveText("6 / 6");

  await toggle.click();
  await expect(thinStrip).toBeVisible();
  await resized(thin, 800, 800);
  await expect(bar).toBeHidden();
  await expect(thinStrip).toBeVisible();
  await thin.waitForFunction(
    () => !document.querySelector("#queue > .lf-tabstrip")!.matches(":popover-open"),
  );
  const rail = (await boxOf(thinStrip)).width;
  expect(rail).toBeGreaterThanOrEqual(190);
  expect(rail).toBeLessThan(230);
  expect((await boxOf(thinPanel)).width).toBeGreaterThan(480);
});

test("side views keep reading place across workspace round trips", async ({
  browser,
  page,
  serve,
}) => {
  const paragraphs = rep(
    49,
    (n) =>
      `<p id="p-${n + 1}">Paragraph ${n + 1} with enough prose to keep reading down the column.</p>`,
  );
  const source = leafPage(
    "Place round trip",
    "<header><h1>Release</h1><p>Status summary.</p></header>" +
      '<lf-tabs id="views" list="side">' +
      `<lf-tab id="read-tab" label="Read"><article class="layout-column"><h2>Read</h2>${paragraphs}</article></lf-tab>` +
      '<lf-tab id="work-tab" label="Work"><div class="layout-workspace"><div><p>Workspace body.</p></div></div></lf-tab>' +
      "</lf-tabs>",
    { layout: null },
  );
  await openPage(page, (await serve(source)).url);
  await resized(page, 1280, 800);
  await scrollInstant(page, 900);
  await scrollSettled(page);
  const before = await page.evaluate(() => Math.round(scrollY));
  expect(before).toBe(900);

  for (let i = 0; i < 2; i += 1) {
    await page.getByRole("tab", { name: "Work" }).click();
    await expect(page.locator("#work-tab")).toBeVisible();
    await page.getByRole("tab", { name: "Read" }).click();
    await expect(page.locator("#read-tab")).toBeVisible();
    await scrollSettled(page);
    expectNear(await page.evaluate(() => Math.round(scrollY)), before, 2);
  }

  // With an in-flow tab strip, returning by keyboard restores reading place rather than scrolling up to the focused tab.
  const inFlowParagraphs = rep(
    49,
    (n) =>
      `<p id="ip-${n + 1}">Paragraph ${n + 1} with enough prose to keep reading down the column.` +
      (n + 1 === 20 ? ' <a id="go-work" href="#work-tab">Jump to Work</a>' : "") +
      "</p>",
  );
  const inFlowSource = leafPage(
    "In-flow strip place",
    "<header><h1>Release</h1></header>" +
      '<lf-tabs id="views" list="side">' +
      `<lf-tab id="read-tab" label="Read"><article class="layout-column"><h2>Read</h2>${inFlowParagraphs}</article></lf-tab>` +
      '<lf-tab id="work-tab" label="Work"><div class="layout-column"><h2>Work</h2><p>Short view.</p></div></lf-tab>' +
      "</lf-tabs>",
    {
      layout: null,
      head: "<style>#views > .lf-tabstrip { position: static; }</style>",
    },
  );
  const inFlow = await browser.newPage();
  await openPage(inFlow, (await serve(inFlowSource)).url);
  await resized(inFlow, 1280, 300);
  await inFlow.locator("#go-work").scrollIntoViewIfNeeded();
  await scrollSettled(inFlow);
  const savedY = await inFlow.evaluate(() => Math.round(scrollY));
  expect(savedY).toBeGreaterThanOrEqual(500);
  await inFlow.locator("#go-work").click();
  await expect(inFlow.locator("#work-tab")).toBeVisible();
  await scrollSettled(inFlow);
  const workTab = inFlow.getByRole("tab", { name: "Work" });
  await workTab.focus();
  await expect(workTab).toBeFocused();
  await inFlow.keyboard.press("ArrowUp");
  await expect(inFlow.locator("#read-tab")).toBeVisible();
  await scrollSettled(inFlow);
  expectNear(await inFlow.evaluate(() => Math.round(scrollY)), savedY, 2);
});
