/** A header the page fixes at the window's top. Leaf doesn't look for it: the page states
 *  its room as its targets' `scroll-margin-top` (page-layout.md), and a pin on the
 *  header's own words stands in the header, which stands still in the window
 *  (pin-seating.js, `stillBox`). */
import type { Page } from "playwright/test";
import type * as LayoutPasses from "../../../dev/leaf_dev/in_page/layout_passes.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage, resized, scrollSettled } from "../harness/waits.ts";

const layoutPasses = inPage<typeof LayoutPasses>(
  "dev/leaf_dev/in_page/layout_passes.js",
);

function filler(start: number, count: number): string {
  return Array.from(
    { length: count },
    (_, i) =>
      `<p>Filler paragraph ${start + i} keeps the page long enough to scroll through several` +
      " screens of prose.</p>",
  ).join("");
}

const HEAD =
  '<header id="site-head"><p id="head-words">Quarterly operations brief from the' +
  ' platform team</p><nav><a id="to-risks" href="#risks">Risks</a></nav></header>';

// A site header fixed at the window's top, in a box of its own in `body` beside `main`,
// on a page that states its landing room for it as its targets' `scroll-margin-top`.
const ROOM = 100;
const STYLE =
  "<style>#site-head { position: fixed; inset-inline: 0; top: 0; z-index: 5;" +
  " padding: 8px 16px; background: var(--lf-paper);" +
  " border-block-end: 1px solid var(--lf-rule); } #site-head > p { margin: 0; }" +
  ` main { padding-block-start: 120px; } [id] { scroll-margin-top: ${ROOM}px; }` +
  "</style>";

const BODY =
  '<h1 id="title">Operations brief</h1>' +
  filler(0, 20) +
  '<section id="risks"><h2>Risks</h2><p>Disk pressure remains the risk.</p></section>' +
  filler(20, 30);

async function marginsLaidOut(page: Page): Promise<void> {
  await layoutPasses.call("layOut", page);
  await layoutPasses.waitFor("passesCounted", page);
}

async function scrollToY(page: Page, y: number): Promise<void> {
  await page.evaluate((top) => {
    window.scrollTo({ top, behavior: "instant" });
  }, y);
  await scrollSettled(page);
}

function readPin(page: Page) {
  return page.evaluate(() => {
    const pinEl = document.querySelector('[data-lf-margin-for="head-words"]');
    const wordsEl = document.getElementById("head-words");
    if (!pinEl || !wordsEl) throw new Error("missing pin or #head-words");
    const pin = pinEl.getBoundingClientRect();
    const words = wordsEl.getBoundingClientRect();
    return {
      dx: Math.round(pin.left - words.left),
      dy: Math.round(pin.top - words.top),
      top: Math.round(pin.top),
    };
  });
}

test("a page's fixed header keeps its pins and lands by its scroll margin", async ({
  page,
  serve,
}) => {
  const html = leafPage("A fixed site header", BODY, { head: STYLE }).replace(
    "<body>",
    `<body><div class="site">${HEAD}</div>`,
  );
  const served = await serve(html);
  await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "A comment on this.",
    anchor: { element: "head-words", quote: "operations brief from the platform" },
  });
  await openPage(page, served.url);
  await resized(page, 1280, 800);

  await test.step("a pin on the head's words keeps its seat on screen", async () => {
    await scrollToY(page, 0);
    await marginsLaidOut(page);
    const rest = await readPin(page);
    await scrollToY(page, 1500);
    await marginsLaidOut(page);
    const scrolled = await readPin(page);
    expect([scrolled.dx, scrolled.dy], JSON.stringify({ rest, scrolled })).toEqual([
      rest.dx,
      rest.dy,
    ]);
    expect(scrolled.top, JSON.stringify(scrolled)).toBeGreaterThanOrEqual(0);
  });

  await test.step("a link in the head lands below it, once", async () => {
    await page.mouse.move(5, 400);
    await scrollToY(page, 0);
    await page.locator("#to-risks").click();
    await expect.poll(() => page.evaluate(() => location.hash)).toBe("#risks");
    await scrollSettled(page);
    const landed = await page.evaluate(() => {
      const head = document.getElementById("site-head");
      const risks = document.getElementById("risks");
      const scroller = document.scrollingElement;
      if (!head || !risks || !scroller) throw new Error("missing layout element");
      return {
        head: head.getBoundingClientRect().bottom,
        risks: risks.getBoundingClientRect().top,
        band: Number.parseFloat(getComputedStyle(scroller).scrollPaddingTop),
        scrolled: window.scrollY,
      };
    });
    expect(landed.scrolled, JSON.stringify(landed)).toBeGreaterThan(0);
    expect(landed.risks, JSON.stringify(landed)).toBeGreaterThanOrEqual(landed.head);
    expect(
      Math.abs(landed.risks - (landed.band + ROOM)),
      JSON.stringify(landed),
    ).toBeLessThanOrEqual(1);
  });
});
