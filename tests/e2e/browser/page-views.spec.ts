/** The window of the page's views, and Place in it, read from the page's real revisions. */
import type { Page } from "playwright/test";
import type * as PageViews from "../../in_page/page_views.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage, type ServedPage } from "../harness/serve.ts";
import { openPage, panelControl, refuse } from "../harness/waits.ts";

const ENGINES = { tag: ["@firefox", "@webkit"] };
const pageViews = inPage<typeof PageViews>("tests/in_page/page_views.js");

const ferry = (boats: string, more = "") =>
  leafPage(
    "Ferry",
    `<h1 id="title">Ferry</h1><p id="boats">${boats}</p>` +
      `<p id="fares">A return ticket costs nine pounds.</p>${more}`,
  );
const SEVEN = "The first boat leaves at seven every morning.";
const EIGHT = "The first boat leaves at eight every morning.";

const viewsOf = (page: Page) =>
  page.getByRole("dialog", { name: "This page", exact: true });

async function openPlace(page: Page, how: "click" | "Enter" = "click") {
  await (await panelControl(page, "about")).click();
  const way = page
    .getByRole("dialog", { name: "About this page", exact: true })
    .getByRole("button", { name: "Place", exact: true });
  if (how === "click") await way.click();
  else await way.press(how);
  await expect(viewsOf(page)).toBeVisible();
  return viewsOf(page);
}

/** A page rewritten once, in answer to a comment. */
async function rewritten(served: ServedPage) {
  const { id } = await served.postEvent({
    kind: "comment",
    text: "Nobody is up at seven",
    revision: 1,
    anchor: { element: "boats", quote: "seven", prefix: "", suffix: "" },
  });
  await served.appendEvent({
    kind: "task_status",
    author: "agent",
    item: id,
    state: "running",
  });
  await served.publish(2, ferry(EIGHT), "Moved the first boat");
}

test(
  "a part's story says how its words changed and why, and leads to the thread and the page",
  ENGINES,
  async ({ page, serve }) => {
    const served = await serve(ferry(SEVEN));
    await rewritten(served);
    await openPage(page, served.baseUrl);
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));

    const window = await openPlace(page, "Enter");
    await expect(window).toContainText("1 of 3 parts rewritten, in 2 revisions");
    const story = window.getByRole("region", { name: "Its story" });
    const part = (name: string) => window.getByRole("button", { name, exact: true });

    await test.step("the most rewritten part's story shows first, as a redline", async () => {
      await expect(part(EIGHT)).toHaveAttribute("aria-pressed", "true");
      await expect(story.locator("del")).toHaveText("seven");
      await expect(story.locator("ins")).toHaveText("eight");
      await expect(story).toContainText("Answering “Nobody is up at seven”");
      await expect(story.getByRole("link").first()).toHaveAttribute(
        "href",
        /revisions\/r2-[0-9a-f]{16}\.html\?pin$/,
      );
    });

    await test.step("the arrows walk the parts, and Escape puts the user back", async () => {
      await part(EIGHT).press("ArrowDown");
      await expect(part("A return ticket costs nine pounds.")).toBeFocused();
      await expect(story).toContainText("Never rewritten");
      await page.keyboard.press("Home");
      await expect(part("Ferry")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(window).toHaveCount(0);
      await expect(page.locator(".lf-fp-icon")).toBeFocused();
    });

    await test.step("the comment it answered opens its thread", async () => {
      await openPlace(page);
      await story.getByRole("link", { name: "Nobody is up at seven" }).click();
      await expect(window).toHaveCount(0);
      await expect(page).toHaveURL(/[?&]thread=/);
    });

    await test.step("Show on page lands on the part", async () => {
      await openPlace(page);
      await story.getByRole("button", { name: "Show on page", exact: true }).click();
      await expect(window).toHaveCount(0);
      await expect(page.locator("#boats")).toBeInViewport();
    });
  },
);

test(
  "the history says each passage in the words the page shows",
  ENGINES,
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Words",
        "<h1>Words <em>and</em> spaces</h1><p>One<br>two<span>three</span><span>four</span>  five</p>" +
          "<ul><li>Outer <ul><li>inner</li></ul> again</li></ul><blockquote><p>Quoted</p></blockquote>" +
          "<table><tbody><tr><th>Boat</th><td><code>x</code>, y</td></tr></tbody></table>" +
          "<details><summary>More</summary><p>Folded <b>words</b>.</p></details>" +
          '<lf-draft id="note"><pre>Some *marked* text\n\n- a\n- b</pre></lf-draft>',
      ),
    );
    await openPage(page, served.baseUrl);
    const read = await page.evaluate(async () =>
      (await fetch(new URL("api/history", location.href))).text(),
    );
    const { splices } = JSON.parse(read) as {
      splices: { add: { tag: string; words: string; says?: string }[] }[];
    };
    const kept = [];
    for (const { tag, words, says } of splices.flatMap(({ add }) => add))
      if (await pageViews.call("isTextBlock", page, tag)) kept.push(says ?? words);
    expect(kept.length).toBeGreaterThan(10);
    expect(await pageViews.call("textBlocks", page)).toEqual(kept);
  },
);

test("a history that can't be read says so, and a new revision joins an open window", async ({
  page,
  serve,
}) => {
  const served = await serve(ferry(SEVEN));
  await openPage(page, served.baseUrl);
  await page.route("**/api/history", refuse);
  const window = await openPlace(page);
  await expect(window).toContainText("The page’s history could not be read.");
  await page.unroute("**/api/history", refuse);

  await served.publish(2, ferry(EIGHT), "Moved the first boat");
  await expect(window).toContainText("1 of 3 parts rewritten, in 2 revisions");
});

test("the window fits a phone", { tag: "@webkit" }, async ({ page, serve }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const served = await serve(ferry(SEVEN));
  await rewritten(served);
  await openPage(page, served.baseUrl);
  const window = await openPlace(page);
  await expect(window.locator("del")).toBeInViewport();
  expect(
    await window.evaluate((el) =>
      [
        el,
        ...el.querySelectorAll(".lf-page-views-stage, .lf-place, .lf-place-map"),
      ].map((box) => box.scrollWidth - box.clientWidth),
    ),
  ).toEqual([0, 0, 0, 0]);
});
