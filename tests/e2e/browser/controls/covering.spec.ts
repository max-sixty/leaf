/** The floating panel's views over the page: wheel scrolling an open view moves
 *  only the view's list and returns scrolling to the page once put away. */
import type { Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  openPage,
  panelSettled,
  panelView,
  rendered,
  resized,
} from "../../harness/waits.ts";

test.use({ watchShifts: false });

const LONG_PAGE = leafPage(
  "long",
  `
<h1 id="t">Long</h1>
${Array.from(
  { length: 60 },
  (_, i) => `<p id='p${i}'>Paragraph ${i}. ${"Filler. ".repeat(20)}</p>`,
).join("\n")}
`,
);

async function openThreads(page: Page): Promise<void> {
  const host = page.locator(".lf-floating-panel");
  if ((await host.getAttribute("data-lf-open")) === "threads") {
    await panelSettled(page, true, "threads");
    return;
  }
  const back = page.getByRole("button", { name: "Back to Threads" });
  if ((await back.count()) > 0) {
    await back.click();
  } else {
    await rendered(page);
    const open = await host.getAttribute("data-lf-open");
    if (open !== "menu" && open !== "on-list" && open !== "threads") {
      const leaf = page.locator(".lf-fp-leaf");
      await leaf.click();
      if ((await host.getAttribute("data-lf-open")) === null) {
        await leaf.click();
      }
    }
    if ((await host.getAttribute("data-lf-open")) !== "threads") {
      await page
        .locator(".lf-fp-controls .lf-fp-filters button")
        .filter({ hasText: "Threads" })
        .click();
    }
  }
  await page.locator(panelView("threads")).waitFor();
  await panelSettled(page, true, "threads");
}

test("a wheel over an open view scrolls the view and not the page", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  for (let i = 0; i < 30; i += 1) {
    await served.postEvent({
      kind: "comment",
      revision: 1,
      text: `Comment ${i}. ${"Long enough to wrap. ".repeat(4)}`,
    });
  }
  await openPage(page, served.url);
  await resized(page, 400, 600);

  // A reading position first, so surviving the view is observable.
  await page.mouse.move(120, 200);
  await page.mouse.wheel(0, 600);
  await expect
    .poll(() => page.evaluate(() => document.scrollingElement?.scrollTop ?? 0))
    .toBeGreaterThan(0);
  const before = await page.evaluate(() => document.scrollingElement?.scrollTop ?? 0);

  await openThreads(page);
  const scroller = await page.evaluateHandle(() => {
    const view = document.querySelector(".lf-fp-view");
    if (!view) return null;
    return (
      [view, ...view.querySelectorAll("*")].find(
        (node) =>
          node.scrollHeight > node.clientHeight + 1 &&
          ["auto", "scroll"].includes(getComputedStyle(node).overflowY),
      ) ?? null
    );
  });
  try {
    expect(
      await scroller.evaluate((node) => Boolean(node)),
      "the open view holds every thread, so nothing is proved",
    ).toBe(true);
    const row = await page.locator(".lf-fp-thread").nth(2).boundingBox();
    expect(row).not.toBeNull();
    if (!row) throw new Error("missing third thread row bounding box");
    await page.mouse.move(row.x + row.width / 2, row.y + row.height / 2);
    await page.mouse.wheel(0, 200);
    await expect
      .poll(() => scroller.evaluate((node) => node?.scrollTop ?? 0))
      .toBeGreaterThan(0);
    expect(
      await page.evaluate(() => document.scrollingElement?.scrollTop ?? 0),
      "the page scrolled behind the open view",
    ).toBe(before);
  } finally {
    await scroller.dispose();
  }

  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);
  await page.mouse.move(120, 200);
  await page.mouse.wheel(0, 200);
  await expect
    .poll(() => page.evaluate(() => document.scrollingElement?.scrollTop ?? 0))
    .toBeGreaterThan(before);
});
