/** A press away from a surface puts it away: one begun and completed outside it, as the
 *  platform judges its own light dismissal (dom/press.js, `onPressAway`). Every surface
 *  that goes on a press elsewhere is held to that one press, so a drag between it and the
 *  page leaves it standing, a finger's tap away and a mouse's click away both put it away,
 *  a finger scrolling the page does not, and Escape, its keyboard route, puts it away too. */
import type { Page } from "playwright/test";
import type * as DraftsReplySessions from "../../../in_page/drafts_reply_sessions.ts";
import {
  centre,
  dispatchTouch,
  openDevtools,
  openQuestions,
  pageComment,
  postUserEvent,
  storedDrafts,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { FOLDING_PAGE, PANEL_PAGE } from "../../harness/pages.ts";
import { leafPage, LONG_PAGE, runLeaf } from "../../harness/serve.ts";
import { openPage, panelSettled, select, told } from "../../harness/waits.ts";

const draftsReplySessions = inPage<typeof DraftsReplySessions>(
  "tests/in_page/drafts_reply_sessions.js",
);

async function tap(page: Page, at: readonly [number, number]): Promise<void> {
  const cdp = await openDevtools(page);
  try {
    await dispatchTouch(cdp, "touchStart", [at]);
    await dispatchTouch(cdp, "touchEnd", []);
  } finally {
    await cdp.detach();
  }
}

async function swipe(
  page: Page,
  start: readonly [number, number],
  end: readonly [number, number],
): Promise<void> {
  // By the times its touches carry, the finger rests a second before lifting so the
  // page stops where the finger left it however fast the runner sends the events.
  const cdp = await openDevtools(page);
  const began = Date.now() / 1000;
  try {
    await dispatchTouch(cdp, "touchStart", [start], began);
    for (let step = 1; step <= 8; step += 1) {
      const at: readonly [number, number] = [
        start[0] + ((end[0] - start[0]) * step) / 8,
        start[1] + ((end[1] - start[1]) * step) / 8,
      ];
      await dispatchTouch(cdp, "touchMove", [at], began + step / 50);
    }
    await dispatchTouch(cdp, "touchEnd", [], began + 1.2);
  } finally {
    await cdp.detach();
  }
}

test("a press away puts the panel's view away", async ({ page, serve }) => {
  const served = await serve(PANEL_PAGE);
  await openPage(page, served.url);
  const outside = await centre(page.locator("h1"));
  await openQuestions(page);
  await panelSettled(page, true, "work-list");
  const view = page.locator(".lf-fp-view");

  // A drag that ends in the view, as a selection overshooting into it does, began on
  // the page but did not end there.
  await select(page, outside, await centre(view));
  await panelSettled(page, true, "work-list");
  await select(page, await centre(view), outside);
  await panelSettled(page, true, "work-list");
  await swipe(page, outside, [outside[0], outside[1] + 200]);
  await panelSettled(page, true, "work-list");

  await tap(page, outside);
  await panelSettled(page, false);

  await openQuestions(page);
  await panelSettled(page, true, "work-list");
  await page.mouse.click(outside[0], outside[1]);
  await panelSettled(page, false);

  await openQuestions(page);
  await panelSettled(page, true, "work-list");
  await page.keyboard.press("Escape");
  await panelSettled(page, false);
});

test("a finger that scrolls from a heading leaves the box being written in", async ({
  browserName,
  page,
  serve,
}) => {
  test.skip(browserName !== "chromium", "touches are sent through Chromium's DevTools");
  const served = await serve(
    leafPage(
      "Rates",
      '<section id="rates"><h2>Rates</h2><p style="height:3000px">Words.</p></section>',
    ),
  );
  await openPage(page, served.url);
  const box = await pageComment(page);
  await writeField(box, "Half a thought");

  const heading = await centre(page.locator("h2"));
  await swipe(page, heading, [heading[0], heading[1] - 60]);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
  await expect(box).toBeFocused();
});

test("a press away folds a pin's unfolded actions", async ({
  browser,
  browserName,
  serve,
}) => {
  test.skip(browserName !== "chromium", "isMobile touch context is Chromium-only");
  const served = await serve(FOLDING_PAGE);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await openPage(await context.newPage(), served.url);
  const row = page.locator('.lf-margin-cluster[data-lf-margin-for="s"]');
  const toggle = row.locator(".lf-margin-more");
  const accept = row.locator("[data-lf-margin-entry-key=accept]");
  const outside = await centre(page.locator("h1"));

  await toggle.tap();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  // A press on the page takes focus out of the pin, which folds it as leaving it by
  // any route does, so only a drag out of it can show the press alone.
  await select(page, await centre(accept), outside);
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await tap(page, outside);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");

  await toggle.tap();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await page.mouse.click(outside[0], outside[1]);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");

  // Arriving by Tab unfolds the pin onto Accept.
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press("Tab");
    if (await row.evaluate((el) => el.contains(document.activeElement))) break;
  }
  await expect(accept).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
});

test("a press away ends a reply's composition", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const root = await postUserEvent(served.baseUrl, {
    kind: "comment",
    revision: 1,
    text: "About this bit.",
    anchor: { element: "p3", quote: "Paragraph 3." },
  });
  await openPage(page, served.url);

  await page.keyboard.press("t");
  const thread = page.locator(
    `.lf-margin-preview .lf-page-thread[data-lf-thread="${root.id}"]`,
  );
  await page.keyboard.press("c");
  const field = thread.locator("leaf-text");
  await expect(field).toBeFocused();
  await writeField(field, "A reply still being written.");

  // A resolved thread draws its reply box only while the reply's composition lasts.
  await runLeaf(["thread", "resolve", served.pageDir, root.id], isolatedSession.env);
  await told(page);
  await expect(field).toBeVisible();

  // The passage the card is about keeps the card, so a press there is away from the
  // reply alone.
  const passage = page.locator("#p3");
  await select(page, await centre(field), await centre(passage));
  await expect(field).toBeVisible();
  await tap(page, await centre(passage));

  // The press ends the reply's composition. The resolved thread still stands while it
  // holds the unsent words, so its card stays beside the passage until a press away
  // from the card puts it away.
  expect(await draftsReplySessions.call("replyEditing", page, root.id)).toBe(false);
  await expect(field).not.toBeFocused();
  await expect(field).toHaveJSProperty("value", "A reply still being written.");

  await tap(page, await centre(page.locator("#p4")));
  await expect(field).toBeHidden();
  expect((await storedDrafts(page))[`reply:${root.id}`]?.text).toBe(
    "A reply still being written.",
  );
});
