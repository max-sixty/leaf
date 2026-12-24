/** Page search (`annotations/composing/page-search.ts`) as the page changes under it, and
 *  a step that waits for it. Each slice of a search takes one step and waits to be run,
 *  so a search stands unfinished for as long as a test needs. */
import type { Page } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage } from "../harness/waits.ts";

declare global {
  interface Window {
    __held: (() => void)[];
    __release: () => void;
  }
}

const NOTES = leafPage(
  "Notes",
  Array.from({ length: 5 }, (_, n) => `<p id="p${n}">Note ${n} on the needle.</p>`)
    .concat('<p id="end">The end.</p>')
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
    window.__held = [];
    scheduler.postTask = (task) => {
      window.__held.push(task);
      return Promise.resolve();
    };
    window.__release = () => {
      delete scheduler.postTask;
      for (const task of window.__held.splice(0)) void post(task);
    };
  });
const release = (page: Page) => page.evaluate(() => window.__release());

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
  const { status } = await searching(page, await serve(NOTES));
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(status).toHaveText("3 of 5");
  await holdSlices(page);
  await page.evaluate(() => {
    const added = document.createElement("p");
    added.id = "added";
    added.textContent = "A needle the agent added.";
    document.getElementById("p0")!.before(added);
  });
  await page.waitForFunction(() => window.__held.length > 0);
  await page.evaluate(() => window.__held.shift()!());
  await expect(status).toHaveAttribute("aria-busy", "true");
  await expect(status).toHaveText("3 of 5");
  expect(await marks(page)).toEqual({
    all: ["p0", "p1", "p2", "p3", "p4"],
    active: ["p2"],
  });
  await release(page);
  await expect(status).toHaveText("4 of 6");
  expect(await marks(page)).toEqual({
    all: ["added", "p0", "p1", "p2", "p3", "p4"],
    active: ["p2"],
  });
});

test("Enter selects nothing where the page has lost the match stood on", async ({
  page,
  serve,
}) => {
  const { field, status } = await searching(page, await serve(NOTES));
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(status).toHaveText("3 of 5");
  await holdSlices(page);
  await page.evaluate(() => {
    document.getElementById("p2")!.textContent = "Note 2 lost the word.";
  });
  await page.waitForFunction(() => window.__held.length > 0);
  await page.evaluate(() => window.__held.shift()!());
  await expect(status).toHaveAttribute("aria-busy", "true");
  await page.keyboard.press("Enter");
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
  await openPage(page, await serve(NOTES));
  await page.keyboard.press("/");
  const field = page.getByRole("searchbox", { name: "Search page text" });
  await expect(field).toBeFocused();
  await holdSlices(page);
  await field.fill("needle");
  const status = page.locator(".lf-page-search-status");
  await page.waitForFunction(() => {
    if (/ of /.test(document.querySelector(".lf-page-search-status")!.textContent))
      return true;
    window.__held.shift()?.();
    return false;
  });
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
