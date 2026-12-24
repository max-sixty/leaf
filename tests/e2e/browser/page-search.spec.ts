/** Page search (`annotations/composing/page-search.ts`) as the page changes under it, and
 *  a step that waits for it. Each slice of a search takes one step and waits to be run,
 *  so a search stands unfinished for as long as a test needs. */
import type { Page } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage } from "../harness/waits.ts";

declare global {
  interface Window {
    __slices: (() => void)[];
    __release: () => void;
  }
}

const NOTES = leafPage(
  "Notes",
  ['<p id="opening">An opening line.</p>']
    .concat(
      Array.from({ length: 5 }, (_, n) => `<p id="p${n}">Note ${n} on the needle.</p>`),
    )
    .join("\n"),
);

const holdSlices = (page: Page) =>
  page.evaluate(() => {
    const now = performance.now.bind(performance);
    let ahead = 0;
    performance.now = () => now() + (ahead += 20);
    const { scheduler } = window as unknown as {
      scheduler: { postTask?: (task: () => void) => Promise<unknown> };
    };
    const post = scheduler.postTask!.bind(scheduler);
    window.__slices = [];
    scheduler.postTask = (task) => {
      window.__slices.push(task);
      return Promise.resolve();
    };
    window.__release = () => {
      delete scheduler.postTask;
      for (const task of window.__slices.splice(0)) void post(task);
    };
  });
const release = (page: Page) => page.evaluate(() => window.__release());
/** Runs one held slice a poll until the search lands: the count draws a microtask after the
 *  slice that moves it. */
const runUntilLanded = (page: Page) =>
  page.waitForFunction(() => {
    if (/ of /.test(document.querySelector(".lf-page-search-status")!.textContent))
      return true;
    window.__slices.shift()?.();
    return false;
  });

/** The words each search mark covers, and the paragraph of the one the user stands on. */
const marks = (page: Page) =>
  page.evaluate(() => {
    const at = (name: string) =>
      [...(CSS.highlights.get(name) ?? [])].map(
        ({ startContainer }) => startContainer.parentElement?.closest("p")?.id,
      );
    return { all: at("lf-search-match"), active: at("lf-search-active") };
  });
const selection = (page: Page) => page.evaluate(() => String(getSelection()));

async function searching(page: Page, url: string) {
  await openPage(page, url);
  await page.keyboard.press("/");
  const field = page.getByRole("searchbox", { name: "Search page text" });
  await field.fill("needle");
  const status = page.locator(".lf-page-search-status");
  await expect(status).toHaveText("1 of 5");
  return { field, status };
}

test("matches and their marks stay while a changed page is searched again", async ({
  page,
  serve,
}) => {
  const { status } = await searching(page, (await serve(NOTES)).url);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(status).toHaveText("3 of 5");
  await holdSlices(page);
  await page.evaluate(() => {
    document.getElementById("opening")!.textContent = "An opening needle.";
  });
  await page.waitForFunction(() => window.__slices.length > 0);
  await page.evaluate(() => window.__slices.shift()!());
  await expect(status).toHaveAttribute("aria-busy", "true");
  await expect(status).toHaveText("3 of 5");
  expect(await marks(page)).toEqual({
    all: ["p0", "p1", "p2", "p3", "p4"],
    active: ["p2"],
  });
  await release(page);
  await expect(status).toHaveText("4 of 6");
  expect(await marks(page)).toEqual({
    all: ["opening", "p0", "p1", "p2", "p3", "p4"],
    active: ["p2"],
  });
});

test("Enter selects nothing where the page has lost the match stood on", async ({
  page,
  serve,
}) => {
  const { field, status } = await searching(page, (await serve(NOTES)).url);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(status).toHaveText("3 of 5");
  await holdSlices(page);
  await page.evaluate(() => {
    (document.getElementById("p2")!.firstChild as Text).data = "Note 2 on the noodle.";
  });
  await page.waitForFunction(() => window.__slices.length > 0);
  await page.evaluate(() => window.__slices.shift()!());
  await expect(status).toHaveAttribute("aria-busy", "true");
  await page.keyboard.press("Enter");
  await expect(status).toHaveText("…");
  await expect(field).toBeFocused();
  expect(await selection(page)).toBe("");
  await release(page);
  await expect(status).toHaveText("3 of 4");
  await expect(status).not.toHaveAttribute("aria-busy", /.*/);
  expect((await marks(page)).active).toEqual(["p3"]);
  expect(await selection(page)).toBe("");
  await page.keyboard.press("Enter");
  await expect.poll(() => selection(page)).toBe("needle");
});

test("a newer press replaces a step that waits, and typing ends it", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(NOTES)).url);
  await page.keyboard.press("/");
  const field = page.getByRole("searchbox", { name: "Search page text" });
  await expect(field).toBeFocused();
  await holdSlices(page);
  await field.fill("needle");
  const status = page.locator(".lf-page-search-status");
  await runUntilLanded(page);
  await page.keyboard.press("Shift+Tab");
  await expect(status).toHaveText("…");
  await page.keyboard.press("Tab");
  await release(page);
  await expect(status).toHaveText("2 of 5");

  await holdSlices(page);
  await field.fill("the needle");
  await page.keyboard.press("Shift+Tab");
  await expect(status).toHaveText("…");
  await field.fill("Note 4");
  await release(page);
  await expect(status).toHaveText("1 of 1");
});

test("a step ends as the user scrolls instead", async ({ page, serve }) => {
  const { field, status } = await searching(page, (await serve(NOTES)).url);
  await holdSlices(page);
  await field.fill("the needle");
  await runUntilLanded(page);
  await expect(status).toHaveText("1 of 1");
  await page.keyboard.press("Shift+Tab");
  await expect(status).toHaveText("…");
  await page.mouse.move(300, 300);
  await page.mouse.wheel(0, 10);
  await expect(status).toHaveText("1 of 1");
  await release(page);
  await expect(status).toHaveText("1 of 5");
});

test("n goes on to the next match though the page changes while it waits", async ({
  page,
  serve,
}) => {
  await searching(page, (await serve(NOTES)).url);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect.poll(() => selection(page)).toBe("needle");
  const change = (words: string) =>
    page.evaluate((text) => {
      document.getElementById("opening")!.textContent = text;
    }, words);
  await holdSlices(page);
  await change("Opening line two.");
  await page.keyboard.press("n");
  await page.waitForFunction(() => window.__slices.length > 0);
  await change("Opening line three.");
  await release(page);
  await expect
    .poll(() =>
      page.evaluate(() => getSelection()?.anchorNode?.parentElement?.closest("p")?.id),
    )
    .toBe("p2");
});
