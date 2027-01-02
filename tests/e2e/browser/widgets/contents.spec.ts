/** The table of contents: a disclosure in the text, and a map in a column's margin. */
import fs from "node:fs";
import path from "node:path";
import type { JSHandle, Locator, Page } from "playwright/test";
import type * as Focus from "../../../in_page/focus.ts";
import type * as WidgetsContents from "../../../in_page/widgets_contents.ts";
import { boxOf, saveSource } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, type ServedPage } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  contentFrameOf,
  dwelt,
  expectNear,
  holdRoutes,
  openPage,
  openTouchPage,
  previewParts,
  rendered,
  resized,
  scrollSettled,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";

test.use({ watchShifts: false });

const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");
const contentsInPage = inPage<typeof WidgetsContents>(
  "tests/in_page/widgets_contents.js",
);

interface TocWindow extends Window {
  folded?: Promise<void>;
  landings?: number[];
  presented?: number;
}

function readAllRows(toc: Locator) {
  return toc.evaluate((el) =>
    [...el.querySelectorAll("li")].map((row) => {
      const link = row.querySelector("a")!;
      const marker = row.querySelector(".lf-toc-marker")!;
      const words = getComputedStyle(link);
      const dot = getComputedStyle(marker);
      const box = link.getBoundingClientRect();
      const at = marker.getBoundingClientRect();
      const stretch = getComputedStyle(row, "::after");
      return {
        label: (link.textContent ?? "").trim(),
        href: link.getAttribute("href"),
        current: link.getAttribute("aria-current") === "location",
        on: link.checkVisibility({ visibilityProperty: true }),
        top: box.top,
        bottom: box.bottom,
        x: at.x + at.width / 2,
        y: at.y + at.height / 2,
        words:
          box.top +
          Number.parseFloat(words.paddingTop) +
          Number.parseFloat(words.lineHeight) / 2,
        size: at.width,
        fill: dot.backgroundColor,
        ring: dot.borderTopColor,
        halo: dot.boxShadow !== "none",
        stretch: stretch.content === "none" ? null : stretch.backgroundColor,
      };
    }),
  );
}

const rows = async (page: Page) => {
  await rendered(page);
  return (await readAllRows(page.locator("#contents"))).filter((r) => r.on);
};

const contents = (title: string, body: string, opts?: Parameters<typeof leafPage>[2]) =>
  leafPage(title, `<lf-toc id="contents"></lf-toc>${body}`, opts);

const sections = (names: readonly string[], tall = 700) =>
  names
    .map(
      (n) =>
        `<section><h2 id="${n.toLowerCase()}">${n}</h2>` +
        `<p id="${n.toLowerCase()}-words">Words.</p>` +
        `<div style="height: ${tall}px"></div></section>`,
    )
    .join("");

async function reveal(page: Page): Promise<void> {
  const box = await boxOf(page.locator("#contents .lf-toc-rows"));
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await expect(page.locator("#contents a[data-lf-toc-on]").first()).toHaveCSS(
    "opacity",
    "1",
  );
}

async function scrolled(page: Page, top: number): Promise<void> {
  await page.evaluate((y) => scrollTo({ top: y, behavior: "instant" }), top);
  await scrollSettled(page);
}

async function revise(served: ServedPage, page: Page, source: string): Promise<void> {
  await saveSource(served, page, source);
  await rendered(page);
}

const pairwise = <T>(xs: readonly T[]) =>
  xs.slice(0, -1).map((x, i) => [x, xs[i + 1]!] as const);

const DOCS_DIR = path.join(REPO_ROOT, "docs");
const DOCS_PACKAGES = JSON.parse(
  fs.readFileSync(path.join(DOCS_DIR, "layer.json"), "utf8"),
) as readonly string[];
const DOCS_WITH_TOC = fs
  .readdirSync(DOCS_DIR)
  .filter((name) => name.endsWith(".html"))
  .sort()
  .filter((name) =>
    fs.readFileSync(path.join(DOCS_DIR, name), "utf8").includes("<lf-toc"),
  )
  .map((name) => ({ stem: name.slice(0, -5), file: path.join(DOCS_DIR, name) }));

test("the list links every heading and opens what hides one", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serve(
    contents(
      "contents",
      '<h1>Plan</h1><section><h2 id="prepare">Prepare</h2><p>Copy.</p></section>' +
        '<details style="margin-top: 110vh"><summary>Detail</summary>' +
        "<h3>Move the readers</h3><p>One at a time.</p></details>" +
        '<div style="height: 110vh"></div>',
      { layout: null },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 760, 900);

  const nav = page.getByRole("navigation", { name: "On this page" });
  await expect(nav.getByRole("link")).toHaveCount(0);
  await nav.locator("summary").click();
  await expect(nav.getByRole("link")).toHaveText(["Prepare", "Move the readers"]);
  for (const r of await rows(page)) {
    expect(r.bottom - r.top).toBeGreaterThanOrEqual(24);
    expect(r.bottom - r.top).toBeLessThan(30);
  }
  const [rowLeft, wordsLeft, rule] = await nav.evaluate((el) => {
    const said = document.createRange();
    said.selectNodeContents(el.querySelector("summary")!);
    const shown = [...el.querySelectorAll("li a")].find((a) => a.checkVisibility())!;
    return [
      shown.getBoundingClientRect().left,
      said.getBoundingClientRect().left,
      getComputedStyle(el.querySelector(".lf-toc-rows")!, "::before").content,
    ] as const;
  });
  expect(Math.abs(rowLeft - wordsLeft)).toBeLessThan(1);
  expect(rule).toBe("none");

  const address = page.url();
  await nav.getByRole("link", { name: "Move the readers" }).click();
  await expect(page.locator("main > details")).toHaveAttribute("open", "");
  await scrollSettled(page);
  const heading = page.locator("main h3");
  const y = (await boxOf(heading)).y;
  expect(y >= 0 && y < 150).toBe(true);
  await expect(heading).toBeFocused();
  expect(await heading.getAttribute("id")).toBeNull();
  expect(
    (await contentsInPage.call("spoken", page.locator("main"))).split("Prepare")
      .length - 1,
  ).toBe(1);
  await page.goBack();
  await expect(page).toHaveURL(address);
  await expect(page.getByRole("heading", { name: "Plan" })).toBeInViewport();

  const touchPage = await openPage(
    await browser.newPage({ viewport: { width: 1400, height: 900 }, hasTouch: true }),
    served.url,
  );
  await expect(touchPage.locator("#contents")).toHaveCSS("position", "static");
  await touchPage.locator("#contents summary").tap();
  for (const r of await rows(touchPage)) {
    expect(r.bottom - r.top).toBeGreaterThanOrEqual(43.9);
  }
  await touchPage.locator("#contents").getByRole("link", { name: "Prepare" }).tap();
  await expect(touchPage).toHaveURL(/#prepare$/);
});

for (const doc of DOCS_WITH_TOC) {
  test(`every row on docs/${doc.stem} links to a part of it`, async ({
    isolatedSession,
    leafHost,
    page,
    serve,
  }) => {
    const { html, media } = await leafHost.composeDoc(doc.file, isolatedSession.env);
    const served = await serve(html, {
      packages: DOCS_PACKAGES,
      reading: DOCS_PACKAGES.includes("reading"),
      files: Object.fromEntries(
        Object.entries(media).map(([url, file]) => [url, fs.readFileSync(file)]),
      ),
    });
    await openPage(page, served.url);
    await rendered(page);
    const linked = await page.locator("lf-toc").evaluateAll((tocs) =>
      tocs.map((toc) =>
        [...toc.querySelectorAll("li > a")].map((link) => {
          const href = link.getAttribute("href") ?? "";
          return {
            label: (link.textContent ?? "").trim(),
            linked: Boolean(
              href.startsWith("#") && document.getElementById(href.slice(1)),
            ),
          };
        }),
      ),
    );
    expect(linked.length > 0 && linked.every((t) => t.length > 0)).toBe(true);
    expect(
      linked.flatMap((t) => t.filter((r) => !r.linked).map((r) => r.label)),
    ).toEqual([]);
    if (doc.stem === "website") {
      await resized(page, 390, 844);
      const brand = await boxOf(page.locator("nav.sitenav .brand"));
      expect(Math.min(brand.width, brand.height)).toBeGreaterThanOrEqual(24);
    }
  });
}

test("the list keeps the reader's fold and focus", async ({ page, serve }) => {
  const served = await serve(
    contents("fold", `<h1>Report</h1>${sections(["Evidence", "Decision"])}`),
  );
  await openPage(page, served.baseUrl);
  const toc = page.locator("#contents");
  const fold = toc.locator("details");
  const link = toc.getByRole("link", { name: "Evidence" });
  const press = async () => {
    await fold.evaluate((d) => {
      (window as TocWindow).folded = new Promise((res) =>
        d.addEventListener("toggle", () => setTimeout(res), { once: true }),
      );
    });
    await toc.locator("summary").click();
    await page.evaluate(() => (window as TocWindow).folded);
  };

  for (const isOpen of [true, false]) {
    await resized(page, 390, 844);
    await press();
    for (const width of [1440, 390]) {
      await resized(page, width, 900);
      expect((await fold.getAttribute("open")) !== null).toBe(isOpen);
      await (isOpen || width === 1440
        ? expect(link).toBeVisible()
        : expect(link).toBeHidden());
      await page.reload();
      await rendered(page);
    }
  }
  await page.emulateMedia({ media: "print" });
  await expect(link).toBeVisible();
  await page.emulateMedia({ media: "screen" });
  await expect(link).toBeHidden();
  await resized(page, 1440, 900);
  await link.focus();
  await resized(page, 390, 844);
  await expect(link).toBeVisible();
  await expect(link).toBeFocused();
  await press();
  await expect(link).toBeHidden();
  await resized(page, 1440, 900);
  await link.focus();
  await focusInPage.call("releaseFocus", page);
  await resized(page, 390, 844);
  await expect(link).toBeHidden();
});

test("on a phone the list stays at the window's top and folds once a row is pressed", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    contents(
      "Long page",
      `${sections(["One", "Two"])}<section id="table-section"><h2 id="three">Three</h2>
<div id="stuck" style="position: sticky; top: var(--lf-top); height: 30px"></div>
<div style="height: 900px"></div></section>${sections(["Four", "Five"])}`,
    ),
  );
  const page = await openTouchPage(browser, served.url, { isMobile: true });
  const strip = page.locator("#contents");
  const toggle = strip.locator("summary");
  const list = strip.locator(".lf-toc-rows");
  const topOf = async (at: Locator) => (await boxOf(at)).y;
  const foot = async (at: Locator) => {
    const box = await boxOf(at);
    return box.y + box.height;
  };

  await page.evaluate(() =>
    document.getElementById("three")!.scrollIntoView({ block: "start" }),
  );
  await scrollSettled(page);
  expect(await topOf(strip)).toBe(0);
  // A landing and what the page sticks both clear it.
  expect(await topOf(page.locator("#three"))).toBeGreaterThanOrEqual(await foot(strip));
  await scrolled(page, (await page.evaluate(() => scrollY)) + 300);
  expect(await topOf(page.locator("#stuck"))).toBeCloseTo(await foot(strip), 0);

  // The list opens over the page, which stays where it is.
  const held = await topOf(page.locator("#four"));
  // Playwright's own tap would scroll the strip clear of the landing room first.
  const face = await boxOf(toggle);
  await page.touchscreen.tap(face.x + 40, face.y + face.height / 2);
  await expect(list).toBeVisible();
  expect(await topOf(page.locator("#four"))).toBe(held);
  await strip.getByRole("link", { name: "Two" }).tap();
  await expect(list).toBeHidden();
  await scrollSettled(page);
  const landed = await topOf(page.locator("#two"));
  expect(landed).toBeGreaterThanOrEqual(await foot(strip));
  expect(landed).toBeLessThan((await foot(strip)) + 40);
});

test("revisions change the rows and keep the focused one", async ({ page, serve }) => {
  const title = '<p>Stage</p><h1 id="title">Report</h1>';
  const body = '<h2 id="body">Body</h2>';
  const sec = (n: string) =>
    `<section id="${n}"><h2>${n[0]!.toUpperCase()}${n.slice(1)}</h2><div style="height: 1200px"></div></section>`;
  const first = sec("first");
  const last = sec("last");
  const empty = contents("live", title);
  const served = await serve(empty);
  await openPage(page, served.baseUrl);
  await resized(page, 1400, 900);

  const toc = page.locator("#contents");
  await expect(toc).toBeHidden();
  const grouped = '<hgroup id="body-group"><p>One</p><h2 id="body">Named</h2></hgroup>';
  let focused: JSHandle<Element | null> | null = null;
  for (const [markup, hrefs] of [
    [title + body + first + last, ["#title", "#body", "#first", "#last"]],
    [title + body + last + first, ["#title", "#body", "#last", "#first"]],
    [
      `<hgroup id="group">${title}</hgroup>${grouped}${last}`,
      ["#group", "#body-group", "#last"],
    ],
    [
      title + body.replaceAll("h2", "h3") + last.replaceAll("section", "article"),
      ["#title", "#body", "#last"],
    ],
  ] as const) {
    await revise(served, page, contents("live", markup));
    expect((await rows(page)).map((r) => r.href)).toEqual(hrefs);
    if (!focused) {
      await toc.locator("a[href='#body']").focus();
      focused = await page.evaluateHandle(() => document.activeElement);
    }
    expect(await focused.evaluate((el) => el === document.activeElement)).toBe(true);
  }
  await page.locator("#last").evaluate((n) => n.scrollIntoView());
  await expect(toc.locator("a[href='#last']")).toHaveAttribute(
    "aria-current",
    "location",
  );
  await revise(served, page, empty);
  await expect(toc).toBeHidden();
});

test("a widget drawn after the page keeps its sections and marks in place", async ({
  page,
  serve,
}) => {
  const before = `<h1>Plan</h1>${sections(["One"])}`;
  const tabs =
    '<lf-tabs id="tabs"><lf-tab id="a" label="A"><p>Words.</p>' +
    '<h2 id="alpha">Alpha</h2><div style="height: 700px"></div></lf-tab>' +
    '<lf-tab id="b" label="B"><p>Words.</p></lf-tab></lf-tabs>';
  const served = await serve(contents("late", before));
  await openPage(page, served.baseUrl);
  await resized(page, 1400, 900);
  await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "Why?",
    anchor: { element: "one-words" },
  });
  await told(page);
  await revise(
    served,
    page,
    contents("late", before.replace("<section>", `${tabs}<section>`)),
  );
  const toc = page.locator("#contents");
  await expect(toc.locator("li:not([data-lf-toc-off])")).toHaveText([
    "Plan",
    "Alpha",
    "One",
  ]);
  await expect(toc.locator("li[data-lf-toc-mark]")).toHaveText(["One"]);
  await page.locator("#alpha").evaluate((n) => n.scrollIntoView());
  await expect(toc.locator("[aria-current]")).toHaveText("Alpha");
});

const COLUMN = `<h1>Review</h1>${sections(["One", "Two"])}`;
const GUTTER_CASES = [
  [
    "column",
    `<lf-toc id="contents"></lf-toc>${COLUMN}`,
    undefined,
    [
      [879, false],
      [880, true],
      [1440, true],
    ],
  ],
  [
    "wrapped",
    `<header><h1>Review</h1><lf-toc id="contents"></lf-toc></header>${COLUMN}`,
    { head: "<style>main.layout-column { margin-inline-start: 140px; }</style>" },
    [[1440, true]],
  ],
  [
    "page-flow",
    `<lf-tabs id="views" flow="page"><lf-tab id="view" label="One"><lf-toc id="contents"></lf-toc>${COLUMN}</lf-tab></lf-tabs>`,
    undefined,
    [[1440, true]],
  ],
] as const;

for (const direction of ["ltr", "rtl"] as const) {
  for (const [name, body, opts, widths] of GUTTER_CASES) {
    test(`the map stands in the gutter where there is room (${name}, ${direction})`, async ({
      page,
      serve,
    }) => {
      const source = leafPage("gutter", body, opts).replace(
        '<html lang="en">',
        `<html lang="en" dir="${direction}">`,
      );
      const served = await serve(source);
      await openPage(page, served.baseUrl);
      for (const [width, mapped] of widths) {
        await resized(page, width, 900);
        const toc = page.locator("#contents");
        await expect(toc).toHaveCSS("position", mapped ? "fixed" : "static");
        if (!mapped) continue;
        const [box, prose] = await Promise.all([
          boxOf(toc),
          boxOf(page.locator("#one-words")),
        ]);
        const start = (b: { x: number; width: number }) =>
          direction === "rtl" ? width - b.x - b.width : b.x;
        expectNear(start(box), 16, 1, { box, prose });
        expect(start(box) + box.width).toBeLessThanOrEqual(start(prose));
      }
    });
  }
}

for (const direction of ["ltr", "rtl"] as const) {
  test(
    `a view's map stands inside its panel (${direction})`,
    { tag: direction === "rtl" ? ["@firefox", "@webkit"] : [] },
    async ({ page, serve }) => {
      const view = (name: string, body: string) =>
        `<lf-tab id="${name}" label="${name[0]!.toUpperCase()}${name.slice(1)}"><div class="layout-column">` +
        `<lf-toc id="${name}-contents"></lf-toc><p>Intro.</p>${body}</div></lf-tab>`;
      const source = leafPage(
        "views",
        '<header><h1>Study</h1></header><lf-tabs id="views" list="side">' +
          view("short", '<h2 id="only">Only heading</h2>') +
          view(
            "closed",
            '<details id="fold"><summary>More</summary><h2 id="hidden">Hidden</h2>' +
              '<div style="height: 1200px"></div></details>',
          ) +
          "</lf-tabs>",
        { layout: null },
      ).replace('<html lang="en">', `<html lang="en" dir="${direction}">`);
      const served = await serve(source);
      await openPage(page, served.baseUrl);
      await resized(page, 1440, 900);

      const stands = async (name: string) => {
        await rendered(page);
        return page.evaluate((tabName) => {
          const rect = (el: Element) => el.getBoundingClientRect();
          const toc = document.getElementById(`${tabName}-contents`)!;
          const at = rect(toc);
          const panel = rect(document.getElementById(tabName)!);
          const rtl = getComputedStyle(toc).direction === "rtl";
          return {
            inset: Math.round(rtl ? panel.right - at.right : at.left - panel.left),
            below: Math.round(at.top - rect(document.querySelector("header")!).bottom),
            inWindow: at.bottom <= innerHeight,
          };
        }, name);
      };

      const placed = { inset: 16, below: 24, inWindow: true };
      expect(await stands("short")).toEqual(placed);
      expect(
        await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight),
      ).toBe(true);
      expect(
        (await readAllRows(page.locator("#short-contents"))).map((r) => r.label),
      ).toEqual(["Short", "Only heading"]);

      await page.getByRole("tab", { name: "Closed" }).click();
      const toc = page.locator("#closed-contents");
      const hidden = toc.locator("a[href='#hidden']");
      await expect(hidden).toBeHidden();
      await expect(toc.locator("[aria-current]")).toHaveText("Closed");
      await page.locator("#fold summary").click();
      await expect(hidden).toBeVisible();
      await page.mouse.wheel(0, 300);
      await scrollSettled(page);
      await expect(hidden).toHaveAttribute("aria-current", "location");
      expect(await stands("closed")).toEqual(placed);
    },
  );
}

test("a view that scrolls itself is mapped whole", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "workspace",
      '<header><h1>Study</h1></header><lf-tabs id="views" list="side">' +
        '<lf-tab id="view" label="Queue"><div class="layout-column">' +
        `<lf-toc id="contents"></lf-toc><p>Intro.</p>${sections(["One", "Two", "Three"])}` +
        "</div></lf-tab></lf-tabs>",
      { layout: "workspace" },
    ),
  );
  await openPage(page, served.baseUrl);
  await resized(page, 1440, 900);

  expect(
    await page.locator("#view").evaluate((n) => n.scrollHeight > n.clientHeight + 1000),
  ).toBe(true);
  const before = (await rows(page)).map((r) => r.y);
  const [one, two, three] = pairwise(before).map(([a, b]) => b - a) as [
    number,
    number,
    number,
  ];
  expectNear(two, three, 1, before);
  expect(one).toBeLessThan(two / 3);
  for (const name of ["Three", "Two"]) {
    await page.locator(`#${name.toLowerCase()}`).evaluate((n) => n.scrollIntoView());
    await expect(page.locator("#contents [aria-current]")).toHaveText(name);
  }
  await page.locator("#two + p").evaluate((n: HTMLElement) => {
    n.style.paddingBottom = "1px";
  });
  const after = (await rows(page)).map((r) => r.y);
  before.forEach((y, i) => expectNear(after[i]!, y, 1, { before, after }));
});

test("pointing at the map shows its words over the page", async ({ page, serve }) => {
  const word = "unbroken_identifier_".repeat(8);
  const served = await serve(
    contents(
      "reveal",
      '<h1>Study</h1><section><h2 id="one">One</h2>' +
        '<ul><li id="drain" style="position: relative">Drain</li></ul>' +
        '<p id="lifted" style="position: relative; z-index: 3">Lifted.</p></section>' +
        '<div id="breakout" data-width="available" style="padding-inline: 16px">' +
        '<button id="edge" type="button">Edge</button></div>' +
        `<section><h2 id="long">${word}</h2><div style="height: 900px"></div></section>`,
      { head: "<style>main { overflow-wrap: normal; }</style>" },
    ),
  );
  await openPage(page, served.baseUrl);
  await resized(page, 960, 900);

  const toc = page.locator("#contents");
  const wordOn = toc.locator("a[href='#long']");
  const everything = ["#drain", "#lifted", "#edge"];
  const covered = () =>
    page.evaluate(
      (sels) =>
        sels.filter((sel) => {
          const box = document.querySelector(sel)!.getBoundingClientRect();
          return document
            .getElementById("contents")!
            .contains(
              document.elementFromPoint(box.left + 4, box.top + box.height / 2),
            );
        }),
      everything,
    );
  expect(await covered()).toEqual([]);
  await page.locator("#edge").click({ position: { x: 4, y: 8 } });
  await expect(page.locator("#edge")).toBeFocused();
  await page.mouse.move(900, 60);

  for (const [show, putAway] of [
    [
      () => page.keyboard.press("Shift+Tab"),
      () => focusInPage.call("releaseFocus", page),
    ],
    [() => page.keyboard.press("g"), () => page.keyboard.press("Escape")],
    [() => page.mouse.move(34, 60), () => page.mouse.move(900, 60)],
    [() => page.mouse.move(0, 400), () => page.mouse.move(900, 60)],
  ] as const) {
    await expect(wordOn).toHaveCSS("opacity", "0");
    await show();
    await expect(wordOn).toHaveCSS("opacity", "1");
    expect(await covered()).toEqual(everything);
    await putAway();
    expect([[], ["#edge"]]).toContainEqual(await covered());
    await expect(toc).toHaveCSS("z-index", "0");
    expect(await covered()).toEqual([]);
  }

  await page.mouse.move(34, 60);
  expect(
    await page.evaluate(() =>
      Boolean(document.elementFromPoint(34, 50)?.matches("#contents a")),
    ),
  ).toBe(true);
  await page.mouse.click(34, 50);
  await expect(page.locator("h1")).toBeFocused();
  const fades = await toc.evaluate((el) =>
    [...el.querySelectorAll("a")].map((a) => getComputedStyle(a).transitionDuration),
  );
  expect(new Set(fades).size === 1 && fades[0] !== "0s").toBe(true);

  const lines = await wordOn.evaluate((link) => {
    const r = document.createRange();
    r.selectNodeContents(link);
    return [...r.getClientRects()].map((line) => line.right);
  });
  expect(lines.length).toBeGreaterThan(1);
  expect(Math.max(...lines)).toBeLessThanOrEqual(16 + 320);
});

test("the map draws the page to scale", { tag: "@webkit" }, async ({ page, serve }) => {
  const served = await serve(
    contents(
      "scale",
      '<hgroup id="title"><p>Eyebrow</p><h1>Plan</h1></hgroup>' +
        '<div style="height: 400px"></div>' +
        '<h2 id="near">Near</h2><h3 id="nearer">Nearer</h3>' +
        '<div id="grows" style="height: 1100px"></div><h2 id="far">Far</h2>' +
        '<div style="height: 1300px"></div><section id="last"><hgroup><p>Last of all</p>' +
        '<h2>Last</h2></hgroup><div style="height: 1000px"></div></section>',
    ),
  );
  await openPage(page, served.baseUrl);
  await resized(page, 1400, 900);

  const mapBox = await boxOf(page.locator("#contents .lf-toc-rows"));
  const lens = page.locator("#contents .lf-toc-window");
  const drawn = await rows(page);
  expect(drawn.map((r) => r.size)).toEqual([9, 7, 3, 7, 7]);
  expect(drawn.at(-1)?.href).toBe("#last");
  for (const r of drawn) {
    expectNear(r.words, r.y, 1, r);
    expectNear(r.x, 16.5, 0.02, r);
  }
  for (const [up, down] of pairwise(drawn)) {
    expect(up.bottom).toBeLessThanOrEqual(down.top + 1);
  }
  const [title, , , far] = drawn;
  expectNear(title!.y, mapBox.y, 1, { title, mapBox });
  const end = await page
    .locator("main")
    .evaluate(
      (m) =>
        m.getBoundingClientRect().bottom -
        Number.parseFloat(getComputedStyle(m).paddingBottom),
    );
  const titleTop = (await boxOf(page.locator("#title"))).y;
  const farTop = (await boxOf(page.locator("#far"))).y;
  expectNear(
    far!.y - title!.y,
    ((farTop - titleTop) / (end - titleTop)) * mapBox.height,
    1,
  );

  const heights: number[] = [];
  for (const name of ["title", "far", "last"]) {
    const targetTop = await page
      .locator(`#${name}`)
      .evaluate(
        (node) =>
          node.getBoundingClientRect().top +
          scrollY -
          Number.parseFloat(
            getComputedStyle(document.scrollingElement!).scrollPaddingTop,
          ),
      );
    await scrolled(page, targetTop);
    const row = (await rows(page)).find((r) => r.href === `#${name}`)!;
    const box = await boxOf(lens);
    expect(row.current && row.fill === row.ring, JSON.stringify(row)).toBe(true);
    expectNear(box.y, row.y, 2, { name, box, row });
    expect(await boxOf(page.locator("#contents .lf-toc-rows"))).toEqual(mapBox);
    heights.push(box.height);
  }
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(14);
  expect(Math.max(...heights)).toBeLessThan(mapBox.height);
  // Firefox draws every frame while an animation runs on a scroller's timeline, even
  // over a scroller that stands still.
  const scrollDriven = await page.evaluate(
    () =>
      document.getAnimations().filter((a) => a.timeline instanceof ScrollTimeline)
        .length,
  );
  expect(scrollDriven).toBe(0);

  await scrolled(page, 0);
  await page.locator("#grows").evaluate((n: HTMLElement) => {
    n.style.height = "3000px";
  });
  await expect
    .poll(async () => (await readAllRows(page.locator("#contents")))[3]!.y)
    .toBeGreaterThan(far!.y + 20);
  await page.mouse.move(34, mapBox.y + 300);
  await page.mouse.wheel(0, 300);
  await page.waitForFunction(() => scrollY >= 290);
});

test("a widget reaching round a wide block leaves the map its presses", async ({
  page,
  serve,
}) => {
  const served = await serve(
    contents(
      "reach",
      `<h1>Plan</h1><lf-group id="plan">${sections(["One", "Two"])}` +
        '<div data-width="available"><button id="wide" type="button">Wide</button></div>' +
        `${sections(["Three"])}</lf-group>`,
    ),
  );
  await openPage(page, served.baseUrl);
  await resized(page, 1400, 900);

  const group = page.locator("#plan");
  await scrolled(page, 420);
  const lane = await boxOf(page.locator("#contents .lf-toc-rows"));
  expect((await boxOf(group)).x).toBeLessThan(lane.x + lane.width);
  await reveal(page);
  await page.locator("#contents").getByRole("link", { name: "Three" }).click();
  await expect(page).toHaveURL(/#three$/);
  await scrolled(page, (await page.evaluate(() => scrollY)) - 200);
  await page.locator("#wide").click();
  await expect(page.locator("#wide")).toBeFocused();
});

test("the map hides while a wide block crosses it", async ({ page, serve }) => {
  const served = await serve(
    contents(
      "wide",
      `<h1>Plan</h1>${sections(["One"], 1200)}` +
        '<table id="narrow" data-width="available"><tr><td>Cell</td></tr></table>' +
        '<div id="wide" data-width="available" style="height: 300px">Wide</div>' +
        sections(["Two", "Three"], 1200),
    ),
  );
  await openPage(page, served.baseUrl);
  await resized(page, 1400, 900);
  const toc = page.locator("#contents");
  const map = await boxOf(toc);
  const wide = await boxOf(page.locator("#wide"));
  expect(wide.x).toBeLessThan(map.x + map.width);
  const enters = wide.y - map.y - map.height;
  const leaves = wide.y + wide.height - map.y;

  for (const [top, shows] of [
    [enters - 20, true],
    [enters + 20, false],
    [leaves - 20, false],
    [leaves + 20, true],
  ] as const) {
    await scrolled(page, top);
    await expect(toc).toHaveCSS("opacity", shows ? "1" : "0");
  }

  await reveal(page);
  await scrolled(page, leaves - 100);
  await expect(toc).toHaveAttribute("data-lf-toc-covered", "");
  await expect(toc).toHaveCSS("opacity", "1");
  await page.mouse.move(700, 60);
  await expect(toc).toHaveCSS("opacity", "0");
  await toc.getByRole("link", { name: "Three" }).focus();
  await expect(toc).toHaveCSS("opacity", "1");
});

test("a label goes to its section and Back returns", async ({ page, serve }) => {
  const served = await serve(
    contents(
      "travel",
      "<h1>Plan</h1><style>html { scroll-behavior: smooth; }</style>" +
        '<div style="height: 900px"></div><section style="position: relative">' +
        '<h2 id="move" style="position: absolute; margin: 0">Move</h2>' +
        '<h3 id="checks" style="position: absolute; margin: 0">Checks</h3>' +
        '<div style="height: 1800px"></div></section>',
    ),
  );
  await openPage(page, served.baseUrl);
  await resized(page, 1400, 900);
  await scrolled(page, 420);
  await reveal(page);

  await page.evaluate(() => {
    const win = window as TocWindow;
    win.landings = [];
    addEventListener("scroll", () => win.landings!.push(scrollY));
  });
  await page.locator("#contents").getByRole("link", { name: "Move" }).click();
  await expect(page).toHaveURL(/#move$/);
  await scrollSettled(page);
  const landed = await page.evaluate(() => scrollY);
  expect(await page.evaluate(() => (window as TocWindow).landings)).toEqual([landed]);
  const moveTop = (await boxOf(page.locator("#move"))).y;
  expect(moveTop > 0 && moveTop < 60).toBe(true);
  await expect(page.locator("#contents [aria-current]")).toHaveText("Checks");

  for (const [travel, top] of [
    ["back", 420],
    ["forward", landed],
  ] as const) {
    await page.evaluate((dir) => history[dir](), travel);
    await page.waitForFunction((target) => Math.abs(scrollY - target) <= 2, top);
  }
});

test("a route too long for the map keeps the sections that fit", async ({
  page,
  serve,
}) => {
  const pageOf = (parts: number, steps: number) =>
    contents(
      "long",
      "<h1>Plan</h1>" +
        Array.from(
          { length: parts },
          (_, p) =>
            `<h2 id="p${p}">Part ${p}</h2><p>Words.</p>` +
            Array.from(
              { length: steps },
              (__, s) => `<h3 id="p${p}-${s}">Step ${p}.${s}</h3><p>Words.</p>`,
            ).join(""),
        ).join("") +
        '<div style="height: 1000px"></div>',
    );
  const served = await serve(pageOf(20, 3));
  await openPage(page, served.baseUrl);
  await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "Who runs this?",
    anchor: { element: "p7-1" },
  });
  await told(page);

  const marked = page.locator("#contents [data-lf-toc-mark='thread'] > a");
  for (const [height, count, name] of [
    [1800, 81, "Step 7.1"],
    [900, 21, "Part 7"],
  ] as const) {
    await resized(page, 1400, height);
    expect(await rows(page)).toHaveLength(count);
    await expect(marked).toHaveText(name);
    await page.locator("#p7-1").evaluate((n) => n.scrollIntoView());
    await expect(page.locator("#contents [aria-current]")).toHaveText(name);
  }
  const filled = (await rows(page)).filter((r) => r.current).map((r) => r.fill);
  expect(await previewParts(marked, "focus")).toEqual(["1 thread"]);
  expect((await rows(page)).filter((r) => r.current).map((r) => r.fill)).toEqual(
    filled,
  );

  await revise(served, page, pageOf(120, 0));
  const kept = await rows(page);
  await expect(page.locator("#contents li")).toHaveCount(121);
  expect(kept.length > 30 && kept.length < 121).toBe(true);
  expect(kept.at(-1)?.label).toBe("Part 119");
  for (const [up, down] of pairwise(kept)) {
    expect(up.bottom).toBeLessThanOrEqual(down.top + 1);
    expectNear(down.words, down.y, 1, down);
  }
});

test("the current section is the one that fills the window", async ({
  page,
  serve,
}) => {
  const served = await serve(
    contents(
      "current",
      "<h1>Plan</h1>" +
        sections(["Prepare"], 1400) +
        sections(["Move"], 60) +
        sections(["Verify"], 1400) +
        sections(["End"], 20),
    ),
  );
  await openPage(page, served.baseUrl);
  await resized(page, 1728, 999);

  const current = page.locator("#contents [aria-current='location']");
  const scrollHeadingTo = (id: string, offset: number) =>
    page.locator(`#${id}`).evaluate((node, off) => {
      scrollTo({
        behavior: "instant",
        top: node.getBoundingClientRect().top + scrollY - off,
      });
    }, offset);
  for (const [heading, top, name] of [
    ["move", 147, "Move"],
    ["move", 700, "Prepare"],
    ["verify", -300, "Verify"],
    ["end", 0, "End"],
  ] as const) {
    await scrollHeadingTo(heading, top);
    await expect(current).toHaveText(name);
  }
  await page
    .locator("#contents a[href='#move']")
    .evaluate((n: HTMLElement) => n.click());
  await expect(current).toHaveText("Move");
  await resized(page, 700, 1000);
  await scrollHeadingTo("move", 400);
  await expect(current).toHaveText("Move");
  await resized(page, 700, 500);
  await expect(current).toHaveText("Prepare");
  await resized(page, 1728, 999);

  await page.evaluate(() => {
    const frame = document.body.appendChild(document.createElement("iframe"));
    frame.style.cssText = "position: fixed; top: 600px; width: 1600px; height: 800px";
    frame.src = location.pathname;
  });
  const framed = await contentFrameOf(page.locator("iframe"));
  await waitUntilReady(framed);
  await framed
    .locator("#move")
    .evaluate((n) => scrollBy(0, n.getBoundingClientRect().top));
  await expect(framed.locator("#contents [aria-current]")).toHaveText("Move");
});

test("the map follows what the page shows", async ({ page, serve }) => {
  const served = await serve(
    contents(
      "shown",
      '<h1>Routes</h1><lf-tabs id="routes">' +
        '<lf-tab id="a" label="First"><h2 id="first">Alpha</h2><div style="height: 1400px"></div></lf-tab>' +
        '<lf-tab id="b" label="Second"><div style="height: 700px"></div>' +
        '<h2 id="second">Beta</h2><div style="height: 700px"></div></lf-tab></lf-tabs>',
      {
        head: "<style>@media (max-width: 1000px) { #contents { display: none; } }</style>",
      },
    ),
  );
  await openPage(page, served.baseUrl);
  await resized(page, 1400, 900);

  const before = await rows(page);
  expect(before.map((r) => r.label)).toEqual(["Routes", "Alpha"]);
  await page.getByRole("tab", { name: "Second" }).click();
  const after = await rows(page);
  expect(after.map((r) => r.label)).toEqual(["Routes", "Beta"]);
  expect(after[1]!.y).toBeGreaterThan(before[1]!.y + 100);
  await resized(page, 900, 900);
  await expect(page.locator("#contents")).toBeHidden();
  await resized(page, 1400, 900);
  expect((await rows(page)).map((r) => [r.label, r.y])).toEqual(
    after.map((r) => [r.label, r.y]),
  );

  const folded = await serve(
    contents(
      "folded",
      `<details><summary>All</summary><h1>Plan</h1>${sections(["One", "Two"], 60)}</details>`,
    ),
  );
  await openPage(page, folded.baseUrl);
  await resized(page, 1400, 900);
  const lens = page.locator("#contents .lf-toc-window");
  for (const count of [0, 3, 0]) {
    expect(await rows(page)).toHaveLength(count);
    expect((await boxOf(lens)).height > 1).toBe(Boolean(count));
    await page.locator("main summary").last().click();
  }
});

test("the map opens on the page as the record leaves it", async ({ page, serve }) => {
  const served = await serve(
    contents(
      "replayed",
      '<h1>Plan</h1><h2 id="prepare">Prepare</h2>' +
        '<lf-draft id="notes"><pre>One line.</pre></lf-draft>' +
        '<h2 id="verify">Verify</h2><div style="height: 600px"></div>',
    ),
  );
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "notes",
    verb: "edit",
    detail: {
      value: Array.from({ length: 16 }, (_, n) => `Checkpoint ${n}.`).join("\n"),
    },
  });

  await page.setViewportSize({ width: 1400, height: 900 });
  const verifyExpr =
    "Math.round(document.querySelectorAll('#contents .lf-toc-marker')[2].getBoundingClientRect().top)";
  await page.addInitScript(
    `new MutationObserver((_, observer) => {
      if (document.body?.dataset.lfPresented !== "1") return;
      observer.disconnect();
      new ResizeObserver(() => { window.presented ??= ${verifyExpr}; }).observe(document.body);
    }).observe(document, { subtree: true, attributes: true });`,
  );

  let authored!: number;
  await holdRoutes(page, "**/widgets/lf-draft.js", async (held) => {
    await Promise.all([held, page.goto(served.url, { waitUntil: "commit" })]);
    await page.waitForFunction(() =>
      Boolean(
        document
          .querySelectorAll<HTMLElement>("#contents li")[2]
          ?.style.getPropertyValue("--lf-toc-at"),
      ),
    );
    authored = (await page.evaluate(verifyExpr)) as number;
  });
  await waitUntilReady(page);
  await page.waitForFunction(() => (window as TocWindow).presented !== undefined);
  const finalPos = (await page.evaluate(verifyExpr)) as number;
  expect(authored).not.toBe(finalPos);
  expect(finalPos).toBe(await page.evaluate(() => (window as TocWindow).presented));
});

test("a section's marker says what waits in it", async ({ page, serve }) => {
  const quote = "The canary runs for twenty minutes.";
  const served = await serve(
    contents(
      "marks",
      '<h1>Release</h1><div style="height: 1000px"></div>' +
        '<section id="outer"><h2>Rollout</h2><p id="ask">Cut over?</p>' +
        `<section><h3>Canary</h3><p>${quote}</p></section></section>` +
        '<section><h2>Notes</h2><p id="fyi">Logs rotate.</p></section>',
    ),
    {
      events: (
        [
          ["whole", { element: "ask" }, true],
          ["both", { element: "ask" }, false],
          ["quoted", { element: "outer", quote }, true],
          ["told", { element: "fyi" }, false],
        ] as const
      ).map(([id, anchor, question]) => ({
        kind: "comment",
        author: "agent" as const,
        agent: "Claude",
        revision: 1,
        id,
        anchor,
        text: "Say so.",
        question,
      })),
    },
  );
  await page.clock.install();
  await openPage(page, served.url);
  await resized(page, 1440, 900);

  const marks = async () =>
    Object.fromEntries(
      (await rows(page)).slice(1).map((r) => [r.label, [r.halo, r.ring, r.size]]),
    );
  const link = page.locator("#contents").getByRole("link", { name: "Rollout" });
  const before = await marks();
  const me = before["Rollout"]![1];
  const thread = before["Notes"]![1];
  expect(me).not.toBe(thread);
  expect(before).toEqual({
    Rollout: [true, me, 7],
    Canary: [true, me, 5],
    Notes: [false, thread, 7],
  });
  expect(await previewParts(link, "focus")).toEqual(["1 question · 1 thread"]);
  await page.keyboard.press("Escape");

  await served.postEvent({
    kind: "reply",
    parent: "whole",
    revision: 1,
    text: "Yes.",
  });
  await told(page);
  expect(await marks()).toEqual({ ...before, Rollout: [false, thread, 7] });
  expect(await previewParts(link, "focus")).toEqual(["2 threads"]);

  await page.emulateMedia({ forcedColors: "active" });
  expect((await rows(page)).slice(1).map((r) => r.halo)).toEqual([false, true, false]);
});

test("a change colors the stretch it was made in", async ({ page, serve }) => {
  const source = contents(
    "changes",
    "<h1>Plan</h1>" +
      ["edited", "cut", "same", "moved"]
        .map(
          (n) =>
            `<section id="${n}"><h2>${n[0]!.toUpperCase()}${n.slice(1)}</h2>` +
            `<p id="${n}-first">Words of ${n}.</p><p id="${n}-last">The end of ${n}.</p></section>`,
        )
        .join(""),
  );
  const served = await serve(source);
  await openPage(page, served.baseUrl);
  await resized(page, 1440, 900);

  await revise(
    served,
    page,
    source
      .replace("Words of edited", "New words of edited")
      .replace('<p id="cut-last">The end of cut.</p>', ""),
  );
  for (const key of ["g", "Shift+V", "v"]) await page.keyboard.press(key);
  await expect(page.locator("#contents li[data-lf-toc-changed]")).toHaveText([
    "Edited",
    "Cut",
  ]);
  expect((await rows(page)).filter((r) => r.stretch).map((r) => r.label)).toEqual([
    "Edited",
    "Cut",
  ]);
});

test("the map keeps its parts apart in forced colors", async ({ page, serve }) => {
  const served = await serve(
    contents("forced", `<h1>Plan</h1>${sections(["One", "Two"])}<h3 id="sub">Sub</h3>`),
  );
  await openPage(page, served.baseUrl);
  await resized(page, 1400, 900);
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });

  const [title, one, , sub] = await rows(page);
  const colors = await page
    .locator("#contents")
    .evaluate((toc) =>
      [
        getComputedStyle(toc.querySelector(".lf-toc-rows")!, "::before"),
        getComputedStyle(toc.querySelector(".lf-toc-window")!),
        getComputedStyle(document.body),
      ].map((s) => s.backgroundColor),
    );
  const [rule, lens, paper] = colors as [string, string, string];
  expect(new Set(colors).size, JSON.stringify(colors)).toBe(3);
  expect([title!.fill, one!.fill, sub!.fill]).toEqual([lens, paper, rule]);
  expect(one!.ring === rule && sub!.ring === rule).toBe(true);
  await expect(page.locator("#contents a").first()).toHaveCSS(
    "transition-duration",
    "0s",
  );
});

test.describe("page search contents marks", () => {
  test.use({ watchShifts: true });

  test("page search marks matching contents sections and tracks the active match", async ({
    page,
    serve,
  }) => {
    const body = (
      [
        ["First", "Copper and copper"],
        ["Second", "Words"],
        ["Third", "Copper"],
      ] as const
    )
      .map(
        ([name, words]) =>
          `<section><h2 id="${name.toLowerCase()}">${name}</h2>` +
          `<p id="${name.toLowerCase()}-words">${words}.</p>` +
          '<div style="height: 700px"></div></section>',
      )
      .join("");
    const served = await serve(
      contents("search", `<h1>Title</h1><p>Copper leads.</p>${body}`),
    );
    await openPage(page, served.url);
    await resized(page, 1440, 900);

    const before = await rows(page);
    const toc = page.locator("#contents");
    await page.keyboard.press("/");
    const field = page.getByRole("searchbox", { name: "Search page text" });
    await field.fill("copper");
    const status = page.locator(".lf-page-search-status");

    const stretches = async () => {
      await rendered(page);
      return (await readAllRows(toc)).map((r) => r.stretch);
    };

    await expect(status).toHaveText("1 of 4");
    const [active, match, none] = await stretches();
    expect(new Set([active, match, none]).size).toBe(3);
    expect(none).toBeNull();
    await toc.getByRole("link", { name: "Second" }).focus();
    expect(await previewParts(toc.getByRole("link", { name: "First" }))).toEqual([
      "2 matches",
    ]);
    await focusInPage.call("releaseFocus", page);
    await field.focus();
    for (const [step, drawn] of [
      ["2 of 4", [match, active, null, match]],
      ["3 of 4", [match, active, null, match]],
      ["4 of 4", [match, match, null, active]],
    ] as const) {
      await page.keyboard.press("Tab");
      await expect(status).toHaveText(step);
      expect(await stretches()).toEqual(drawn);
    }
    await page.keyboard.press("Escape");
    await expect(field).toBeHidden();
    expect(await stretches()).toEqual([null, null, null, null]);
    expect((await rows(page)).map((r) => r.y)).toEqual(before.map((r) => r.y));

    await resized(page, 700, 900);
    await toc.locator("summary").click();
    const title = toc.getByRole("link", { name: "Title" });
    await expect(title).toBeHidden();
    await page.keyboard.press("/");
    await field.fill("leads");
    await expect(title).toBeVisible();
    const narrowed = (await stretches())[0];
    expect(narrowed).not.toBeNull();
    expect(narrowed).not.toBe(active);
  });
});

test("each contents row marks where its section's threads, questions, and changes stand", async ({
  page,
  serve,
}) => {
  const served = await serve.authored("contents-map");

  await page.clock.install();
  await openPage(page, served.baseUrl);
  const toc = page.locator("lf-toc");
  const held: Record<string, string> = {
    "Record the baseline": "thread",
    "Create the new credentials": "thread",
    "Switch the services": "question",
    Ledger: "thread",
    "Retire the old password": "question",
  };

  const marks = async () => {
    await rendered(page);
    return toc.evaluate((el) =>
      Object.fromEntries(
        [...el.querySelectorAll<HTMLElement>("li[data-lf-toc-mark]")]
          .slice(1)
          .map((row) => [
            row.querySelector("a")!.textContent!.trim(),
            row.dataset["lfTocMark"]!,
          ]),
      ),
    );
  };
  const places = async () => (await readAllRows(toc)).map((r) => [r.top, r.y] as const);
  const showChanges = async () => {
    for (const key of ["g", "Shift+V", "v"]) await page.keyboard.press(key);
  };

  const title = toc.locator("li").first();
  await expect(title).toHaveAttribute("data-lf-toc-mark", "thread");
  expect(await marks()).toEqual(held);
  let stood = await places();
  const ledger = toc.getByRole("link", { name: "Ledger" });
  expect(await previewParts(ledger, "focus")).toEqual(["2 threads"]);
  expect(
    await ledger.evaluate((link) =>
      (
        (link as HTMLElement & { ariaDescribedByElements?: Element[] | null })
          .ariaDescribedByElements ?? []
      ).map((tip) => tip.textContent),
    ),
  ).toEqual(["2 threads"]);
  await page.keyboard.press("Escape");
  await toc.getByRole("link", { name: "Confirm access" }).hover();
  await dwelt(page);
  await expect(page.locator(".lf-preview")).toHaveCount(0);

  await served.postEvent({
    kind: "comment",
    author: "user",
    revision: 2,
    text: "Who grants the vault access?",
    anchor: { element: "rotation-access" },
  });
  await told(page);
  held["Confirm access"] = "thread";
  expect(await marks()).toEqual(held);

  await showChanges();
  const changed = toc.locator("li[data-lf-toc-changed]");
  await expect(changed).toHaveCount(3);
  expect(await places()).toEqual(stood);
  await ledger.focus();
  expect(
    await previewParts(toc.getByRole("link", { name: "Switch the services" })),
  ).toEqual(["1 question · 1 thread · 1 change"]);
  await focusInPage.call("releaseFocus", page);

  const readColor = () =>
    changed.first().evaluate((row) => getComputedStyle(row, "::after").backgroundColor);
  const drawn = await readColor();
  for (const colorNow of ["rgba(0, 0, 0, 0)", drawn] as const) {
    await page.keyboard.press("g");
    await page.keyboard.press("Shift+H");
    await rendered(page);
    expect(await readColor()).toBe(colorNow);
  }

  await resized(page, 700, 900);
  await toc.locator("summary").click();
  await expect(title).toBeVisible();
  expect(await marks()).toEqual(held);
  await expect(changed).toHaveCount(3);
  stood = await places();
  await showChanges();
  await expect(changed).toHaveCount(0);
  expect(await places()).toEqual(stood);
});
