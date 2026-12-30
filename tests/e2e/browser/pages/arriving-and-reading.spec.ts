/** Arriving at a page and staying put in it: the link that opens it, the passage a
 *  reader keeps, the views they move between and the controls the page draws. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  expectNear,
  openPage,
  resized,
  rootOverflow,
  scrollSettled,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";
import { askedAgain } from "../startup/helpers.ts";
import { pagesInPage, show } from "./helpers.ts";
import { widgetFiles } from "../../harness/widget-fixture.ts";

test.use({ watchShifts: false });

const NO_KEY = "open the link your agent gave you; it carries the key";

test("the handed-over URL opens the latest version", async ({ page, serve }) => {
  // The key leaves the address bar on arrival, which runs the page once and leaves one
  // history entry. Follow the link from another site, as from a chat, since a browser
  // counts a reload of a page another site opened as another site's request. That site
  // can't send the tab to the page itself: at the server's address, which it can guess,
  // the user is asked first, unless they typed the address.
  const served = await serve(
    leafPage("Handover", "<h1>Handover</h1>", {
      head: "<script>sessionStorage.runs = Number(sessionStorage.runs || 0) + 1</script>",
    }),
  );
  const own = served.baseUrl.split("?")[0]!;
  const guess = `${new URL(own).origin}/`;
  const elsewhere = "https://elsewhere.test/";
  const panel = page.locator(".lf-floating-panel");
  await page.route(elsewhere, (route) =>
    route.fulfill({
      contentType: "text/html",
      body:
        `<!doctype html><a id="handover" href="${served.baseUrl}">the page</a> ` +
        `<a id="guess" href="${guess}">a guess</a>`,
    }),
  );
  await page.goto(elsewhere);
  await page.click("#handover");
  await page.waitForURL(own);
  await waitUntilReady(page);
  expect(await page.evaluate(() => sessionStorage["runs"] as string)).toBe("1");
  await expect(panel).toBeVisible();
  // The poll is the page's own fetch, relative and without the key: it answers only if
  // the cookie rode along.
  expect(await page.evaluate(async () => (await fetch("/api/state")).status)).toBe(200);

  expect((await page.reload())?.status()).toBe(200);
  await waitUntilReady(page);
  await expect(page).toHaveURL(own);
  await expect(panel).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(elsewhere);

  await page.click("#guess");
  await expect(page.locator("body")).toContainText("Open this page?");
  await consumeBrowserErrors(page, httpErrorConsole(401));
  await page.getByRole("link", { name: "Open the page" }).click();
  await waitUntilReady(page);
  await expect(page).toHaveURL(own);
  await page.goto(guess);
  await waitUntilReady(page);
  await expect(page).toHaveURL(own);
});

test("a page refuses a browser that never had the link", async ({ page, serve }) => {
  const served = await serve(leafPage("Private", "<h1>Private</h1>"));
  await page.goto(served.url.split("?")[0]!, { waitUntil: "load" });
  await expect(page.locator("body")).toContainText(NO_KEY);
  await consumeBrowserErrors(page, httpErrorConsole(401));
});

for (const region of [null, "bounded", "flow"] as const) {
  test(`document reading survives width reflow (${region ?? "no"} local region)`, async ({
    page,
    serve,
  }) => {
    // The implicit document keeps its passage as the window's width rewraps it, apart
    // from any reading region of the page's own.
    const pane =
      '<lf-pane id="local-pane" label="Local reading">' +
      `<section id="local-region"${region === "bounded" ? ' style="height: 180px; overflow: auto"' : ""}>` +
      '<button id="local-control">Local control</button>' +
      "<p>Independent supporting material inside a local reading region.</p>".repeat(
        12,
      ) +
      "</section></lf-pane>";
    const phases = Array.from({ length: 8 }, (_, i) => i + 1).map(
      (n) =>
        `<h2 id="heading${n}">Phase ${n}</h2>` +
        `<p id="passage${n}">Phase ${n} begins here. Advance one cohort at a time ` +
        "and keep earlier readers available. The qualification explains this phase.</p>" +
        "<p>The next phase follows a separate approval. Read the supporting material before deciding.</p>" +
        (n === 4 && region ? pane : ""),
    );
    await show(
      page,
      serve,
      leafPage(
        "Reading through reflow",
        `<h1 id="title">Migration</h1><a href="#passage3">Read phase 3</a>${phases.join("")}`,
      ),
    );
    if (region) {
      expect(await pagesInPage.call("regionBody", page.locator("#local-pane"))).toBe(
        "local-region",
      );
    }
    await resized(page, 1440, 900);
    await page.getByRole("link", { name: "Read phase 3", exact: true }).click();
    await page.keyboard.press("Escape");
    await page.mouse.wheel(0, 160);
    await scrollSettled(page);
    if (region === "bounded") {
      await page.getByRole("button", { name: "Local control", exact: true }).click();
      await page.keyboard.press("Escape");
    }
    const before = await pagesInPage.call("place", page);
    expect(before.quote).toBeTruthy();
    // Wrapping changes the line's height and its location within the passage. Native
    // anchoring keeps the reading, and a round trip restores its location.
    await resized(page, 390, 900);
    expect((await pagesInPage.call("place", page)).quote).toBe(before.quote);
    await resized(page, 1440, 900);
    const after = await pagesInPage.call("place", page);
    expect(after.quote).toBe(before.quote);
    expectNear(after.top!, before.top!, 1);
  });
}

test("the keys scroll a checklist inside a region that scrolls", async ({
  page,
  serve,
}) => {
  const items = Array.from({ length: 60 }, (_, n) => `<li>Check ${n}.</li>`).join("");
  await show(
    page,
    serve,
    leafPage(
      "a checklist inside a bounded log",
      '<h1>Cutover</h1><div id="log" data-scrollable="start">' +
        `<ul id="checks" style="height: 200px; overflow: auto">${items}</ul>` +
        `${"<p>The log goes on.</p>".repeat(60)}</div>`,
    ),
  );
  const scrolled = (id: string) =>
    page.locator(`#${id}`).evaluate((node) => node.scrollTop);
  await page.locator("#checks li").first().click();
  for (const key of ["j", "d"]) {
    const stood = await scrolled("checks");
    await page.keyboard.press(key);
    await expect.poll(() => scrolled("checks")).toBeGreaterThan(stood);
    await scrollSettled(page, "#checks");
  }
  expect(await scrolled("log")).toBe(0);
});

test("a revision that reorders a comparison keeps the recording chosen", async ({
  page,
  serve,
}) => {
  const source = fs.readFileSync(
    path.join(REPO_ROOT, "tests/fixtures/pages/playwright-paired-results.html"),
    "utf8",
  );
  const served = await serve(source, { packages: ["playwright"] });
  await openPage(page, served.baseUrl);
  const first = await page.locator("lf-trace-compare").elementHandle();
  const after = page.getByRole("radio", { name: "After", exact: true });
  await after.click();
  await expect(page.locator("#paired-after")).toBeVisible();

  const figures = source.match(/<figure>.*?<\/figure>/gs)!;
  expect(figures).toHaveLength(2);
  const reordered = [...figures].reverse();
  await served.publish(
    2,
    source.replace(/<figure>.*?<\/figure>/gs, () => reordered.shift()!),
    "put After first",
  );
  await waitForRevision(page, 2);
  expect(await first!.evaluate((node) => node.isConnected)).toBe(true);
  await expect(page.locator("#paired-after")).toBeVisible();
  await expect(page.locator("#paired-before")).toBeHidden();
  await expect(after).toBeChecked();
});

test("each view of a views page is laid out as a page of its own", async ({
  browser,
  page,
  serve,
}) => {
  const columnBody = `
<h1>Migration plan</h1>
<lf-toc id="contents"></lf-toc>
<h2 id="move">Move</h2>
<p>Shift one cohort at a time while keeping the old readers available.</p>
<div id="room" data-width="available">Available evidence.</div>
<div style="height: 1200px"></div>
`;
  await show(
    page,
    serve,
    leafPage(
      "parts",
      `<header id="title"><h1>Release review</h1></header>
<lf-tabs id="parts" list="side">
<lf-tab id="plan" label="Plan"><div id="plan-box" class="layout-column">${columnBody}</div></lf-tab>
<lf-tab id="queue" label="Queue"><div id="queue-box" class="layout-workspace">
<header><h1>Queue</h1></header><div id="regions"><p>Work one item at a time.</p></div>
</div></lf-tab>
<lf-tab id="note" label="Note"><div class="layout-column"><p>One line.</p></div></lf-tab>
</lf-tabs>`,
      { layout: null },
    ),
    { width: 1600, height: 900 },
  );
  /** The column's parts, placed from the start of the shell that holds them. */
  const readColumn = (view: Page) =>
    view.evaluate(() => {
      const box =
        document.getElementById("plan-box") ?? document.querySelector("main")!;
      const shell = box.parentElement!;
      const origin = shell.getBoundingClientRect().left + shell.clientLeft;
      const edges = (node: Element) => {
        const { left, right } = node.getBoundingClientRect();
        return [Math.round(left - origin), Math.round(right - origin)];
      };
      const part = (id: string) => {
        const node = document.getElementById(id)!;
        const { float, position } = getComputedStyle(node);
        return { edges: edges(node), float, position };
      };
      return { box: edges(box), room: part("room"), contents: part("contents") };
    });
  const open = (name: string) => page.getByRole("tab", { name }).click();
  const overrun = () =>
    page.evaluate(() => {
      const { scrollHeight, clientHeight } = document.scrollingElement!;
      return scrollHeight - clientHeight;
    });

  await open("Plan");
  const inView = await readColumn(page);
  const width = await page.locator("#plan").evaluate((view) => view.clientWidth);
  const list = (await page.locator("#parts > [role=tablist]").boundingBox())!;
  const header = (await page.locator("#title").boundingBox())!;
  const view = (await page.locator("#plan").boundingBox())!;
  expect(header.y + header.height).toBeLessThanOrEqual(Math.min(list.y, view.y) + 1);
  expect(list.x + list.width).toBeLessThanOrEqual(1600 - width + 1);
  expect(await rootOverflow(page)).toBe(0);

  await test.step("a column view matches a column page as wide as the view", async () => {
    const alone = await browser.newPage();
    await show(alone, serve, leafPage("parts", columnBody), { width, height: 900 });
    expect(await readColumn(alone)).toEqual(inView);
  });

  await test.step("a workspace view fills the room below the header", async () => {
    await open("Queue");
    expect(await pagesInPage.call("layoutBoxId", page)).toBe("queue-box");
    const work = await page.locator("#queue-box").evaluate((node) => {
      const box = node.getBoundingClientRect();
      const main = document.querySelector("main")!.getBoundingClientRect();
      return {
        width: Math.round(box.width),
        top: Math.round(box.top),
        bottom: Math.round(box.bottom),
        mainBottom: Math.round(main.bottom),
      };
    });
    expect(work).toEqual({
      width,
      top: Math.round(view.y),
      bottom: 900,
      mainBottom: 900,
    });
    expect(await overrun()).toBe(0);
    await open("Note");
    expect(await overrun()).toBe(0);
  });

  await test.step("on a phone the header, bar and view stack", async () => {
    await resized(page, 390, 800);
    const [title, bar, note] = await Promise.all(
      ["#title", "#parts > .lf-tabbar", "#note"].map(
        async (part) => (await page.locator(part).boundingBox())!,
      ),
    );
    expect(Math.round(title!.y + title!.height)).toBeLessThanOrEqual(
      Math.round(bar!.y),
    );
    expect(Math.round(bar!.y + bar!.height)).toBeLessThanOrEqual(Math.round(note!.y));
    expect(Math.round(note!.width)).toBe(390);
    expect(await rootOverflow(page)).toBe(0);
  });
});

test("a tab set whose module could not load shows every panel", async ({
  page,
  serve,
}) => {
  // Only the strip the module builds leads to the second panel, so without one every
  // panel stands under its label beside the widget's failure notice.
  const served = await serve(
    leafPage(
      "tabs",
      '<h1 id="t">Tabs</h1>\n<lf-tabs id="views">' +
        '<lf-tab id="one" label="One"><p id="first">First.</p></lf-tab>' +
        '<lf-tab id="two" label="Two"><p id="second">Second.</p></lf-tab></lf-tabs>',
    ),
  );
  await page.route("**/widgets/lf-tabs.js", (route) => route.abort());
  await page.goto(askedAgain(served.url), { waitUntil: "load" });
  const views = page.locator("#views");
  await expect(views).toHaveAttribute("data-lf-failed", "");
  await expect(views.locator("[role=alert]")).toContainText("<lf-tabs> failed");
  await expect(views.locator("[role=tablist]")).toHaveCount(0);
  await expect(page.locator("#first")).toBeVisible();
  await expect(page.locator("#second")).toBeVisible();
  await expect(page.locator("#two")).toHaveCSS("content", '"Two"', {
    pseudo: "before",
  });
  // The set keeps no room for a strip that never comes.
  await expect(views).toHaveCSS("content", "none", { pseudo: "before" });
  await consumeBrowserErrors(page, "lf-tabs.js", "net::ERR_FAILED", "Failed to fetch");
});

test("a deck whose module could not load shows its cards one after another", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "deck",
      '<h1 id="t">Deck</h1>\n<lf-deck id="cards">' +
        '<section id="one"><h2>One</h2><p>First.</p></section>' +
        '<section id="two"><h2>Two</h2><p>Second.</p></section></lf-deck>',
    ),
    { packages: ["deck"] },
  );
  await page.route("**/widgets/lf-deck.js", (route) => route.abort());
  await page.goto(askedAgain(served.url), { waitUntil: "load" });
  await expect(page.locator("#cards")).toHaveAttribute("data-lf-failed", "");
  const one = (await page.locator("#one").boundingBox())!;
  const two = (await page.locator("#two").boundingBox())!;
  expect(two.y).toBeGreaterThanOrEqual(one.y + one.height);
  await consumeBrowserErrors(page, "lf-deck.js", "net::ERR_FAILED", "Failed to fetch");
});

for (const [id, write] of [
  [
    "restatement",
    (body: HTMLElement) => {
      body.setAttribute("style", body.getAttribute("style")!);
      body.setAttribute("style", body.getAttribute("style")!);
    },
  ],
  [
    "other-cycle",
    (body: HTMLElement) => {
      body.style.setProperty("color", "red");
      body.style.removeProperty("color");
    },
  ],
  [
    "priority-cycle",
    (body: HTMLElement) => {
      body.style.setProperty("--probe-stable", "1", "important");
      body.style.setProperty("--probe-stable", "1");
    },
  ],
] as const) {
  test(`the write watch reports an unchanged write to an authored style (${id})`, async ({
    page,
    serve,
  }) => {
    await show(
      page,
      serve,
      leafPage("Style gate", "<h1>Migration</h1>").replace(
        "<body",
        '<body style="--probe-stable: 1;"',
      ),
    );
    await page.locator("body").evaluate(write);
    const found = await consumeBrowserErrors(page, { code: "unchanged-write" });
    expect(found).toHaveLength(1);
    expect(found[0]!.values["what"]).toBe("style");
    expect((found[0]!.values["node"] as string[])[0]).toMatch(/^body/);
  });
}

const face = (control: Locator): Promise<[string, string]> =>
  control.evaluate((node) => {
    const { fontFamily, fontSize } = getComputedStyle(node);
    return [fontFamily, fontSize];
  });

test("a control the page writes takes Leaf's type and yields to page CSS", async ({
  page,
  serve,
}) => {
  await show(
    page,
    serve,
    leafPage(
      "Authored controls",
      `<h1>Authored controls</h1>
<p><button id="bare" type="button">Bare</button>
<input id="bare-field" type="text" aria-label="Bare field">
</p>
<section><button id="dressed" type="button">Dressed</button></section>`,
      { head: "<style>section button { font: 20px Georgia; }</style>" },
    ),
  );
  const leaf = await pagesInPage.call("leafPressType", page);
  expect(await face(page.locator("#bare"))).toEqual(leaf);
  expect(await face(page.locator("#bare-field"))).toEqual(leaf);
  expect(await face(page.locator("#dressed"))).toEqual(["Georgia", "20px"]);
});

test("a control a widget draws in its shadow tree yields to the widget's rules", async ({
  page,
  serve,
}) => {
  // Those of a library the widget layers inside `lf-base` included.
  const served = await serve(
    leafPage(
      "Widget controls",
      '<h1>Widget controls</h1>\n<lf-own-controls id="own"></lf-own-controls>',
    ),
    {
      files: widgetFiles(
        "lf-own-controls",
        {
          description: "A dedicated block for own controls content.",
          attributes: { properties: {}, required: ["id"] },
          verbatim: true,
          shadow: true,
          content: "markup",
          example: '<lf-own-controls id="own-controls"><p>Three.</p></lf-own-controls>',
        },
        "own-controls-stage",
      ),
    },
  );
  await openPage(page, served.url);
  const leaf = await pagesInPage.call("leafPressType", page);
  const own = page.locator("#own");
  expect(await face(own.locator("button.bare"))).toEqual(leaf);
  expect(await face(own.locator("button.own"))).toEqual(["Georgia", "20px"]);
  expect(await face(own.locator("button.library"))).toEqual(["Georgia", "18px"]);
});
