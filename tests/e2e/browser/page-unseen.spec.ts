/** Unseen, the view of what has never been on the user's screen that About this page leads
 *  to (`browser/runtime/panel/page-views/unseen.ts`). */
import type { Page } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import {
  nextControl,
  openPage,
  panelControl,
  rendered,
  told,
} from "../harness/waits.ts";

const ENGINES = { tag: ["@firefox", "@webkit"] };
const GAP = '<div style="height: 200vh"></div>';
const ferry = (boats: string) =>
  leafPage(
    "Ferry",
    `<h1 id="title">Ferry</h1><p id="boats">${boats}</p>${GAP}` +
      '<p id="middle">The crossing takes an hour.</p>' +
      `<details><summary id="more">More</summary><p id="dogs">Dogs travel free.</p></details>${GAP}` +
      '<p id="fares">A return ticket costs nine pounds.</p>',
  );
const SEVEN = "The first boat leaves at seven.";
const EIGHT = "The first boat leaves at eight.";

async function openUnseen(page: Page) {
  await (await panelControl(page, "about")).click();
  await page
    .getByRole("dialog", { name: "About this page", exact: true })
    .getByRole("button", { name: "Unseen", exact: true })
    .click();
  return page.getByRole("dialog", { name: "This page", exact: true });
}

// The map is the page's picture, so what a revision moves on the page moves there.
test.use({ watchShifts: false });

test(
  "what was never on screen, or rewritten since, is marked, read and gone to by key",
  ENGINES,
  async ({ page, serve }) => {
    const served = await serve(ferry(SEVEN));
    await page.clock.install();
    await openPage(page, served.baseUrl);
    await page.clock.runFor(2000);
    await page.locator("#middle").scrollIntoViewIfNeeded();
    await rendered(page);
    await page.clock.runFor(2000);
    await served.publish(2, ferry(EIGHT), "Moved the first boat");
    await told(page);
    await page.clock.runFor(2000);

    const window = await openUnseen(page);
    const reading = window.getByRole("region", { name: "The passage" });
    const mark = (name: string) => window.getByRole("button", { name });
    // The stretch under way counts, though the page hadn't sent it.
    await expect(mark("The crossing takes an hour. (On your screen")).toBeAttached();
    await expect(window).toContainText("About 9 words here have never been on your");
    await expect(mark("nine pounds. (Never on your screen)")).toBeAttached();

    await mark(EIGHT).hover();
    await expect(reading.locator("del")).toHaveText("seven");
    await expect(reading.locator("ins")).toHaveText("eight");
    await mark(EIGHT).click();
    await expect(reading).toContainText("1/3");

    await page.keyboard.press("ArrowDown");
    await expect(reading).toContainText("Dogs travel free.");
    await page.keyboard.press("ArrowDown");
    await expect(mark("nine pounds.")).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await expect(window).toHaveCount(0);
    await expect(page.getByText("Dogs travel free.")).toBeInViewport();
  },
);

test(
  "the walk from Tab reads the passage it reaches, and its own controls keep the user",
  ENGINES,
  async ({ page, serve, browserName }) => {
    const long = Array.from({ length: 400 }, (_, i) => `word${i}`).join(" ");
    const served = await serve(ferry(SEVEN).replace("Dogs travel free.", long));
    await openPage(page, served.baseUrl);
    const window = await openUnseen(page);
    const reading = window.getByRole("region", { name: "The passage" });
    const first = window.getByRole("button", { name: "The crossing takes an hour." });
    await expect(first).toBeAttached();
    await page.getByRole("tab", { name: "Unseen", exact: true }).focus();
    await page.keyboard.press(nextControl(browserName));
    await expect(first).toBeFocused();
    await expect(reading).toContainText("The crossing takes an hour.");
    // Past Previous and Next, the way to the passage it reads.
    for (let i = 0; i < 3; i++) await page.keyboard.press(nextControl(browserName));
    await expect(window.getByRole("button", { name: "Show on page" })).toBeFocused();
    await first.focus();

    await page.keyboard.press("ArrowLeft");
    await expect(reading).toContainText(SEVEN);
    await expect(reading).toContainText("On your screen for");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowDown");
    await expect(reading).toContainText("2/3");

    const next = window.getByRole("button", { name: "Previous passage that is new" });
    await next.press("Enter");
    await next.press("Enter");
    await expect(next).toBeFocused();
    await expect(reading).toContainText("1/3");

    await window.getByRole("button", { name: "word0" }).click();
    const words = reading.locator(".lf-unseen-words");
    await words.focus();
    // The arrows are the box's own here. Playwright's WebKit on a Mac scrolls no box by
    // them, and every engine does by Page Down.
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("PageDown");
    await expect
      .poll(() => words.evaluate((el) => el.scrollTop), { message: "the words scroll" })
      .toBeGreaterThan(0);
    await expect(reading).toContainText("2/3");
  },
);

test("a page nothing was recorded of says so", async ({ page, serve }) => {
  const served = await serve(ferry(SEVEN));
  await page.route("**/api/trace", (route) => route.fulfill({ json: [] }));
  await openPage(page, served.baseUrl);
  const window = await openUnseen(page);
  await expect(window).toContainText(
    "Nothing was recorded of what was on your screen.",
  );
  await expect(window.locator(".lf-page-view-part")).toHaveCount(0);
});

test("the view fits a phone", { tag: "@webkit" }, async ({ page, serve }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const served = await serve(ferry(SEVEN));
  await openPage(page, served.baseUrl);
  const window = await openUnseen(page);
  await window.getByRole("button", { name: "Next passage that is new" }).click();
  await expect(
    window.locator('.lf-page-view-part[aria-pressed="true"]'),
  ).toBeInViewport();
  await window.getByRole("button", { name: "Show on page", exact: true }).click();
  await expect(window).toHaveCount(0);
});
