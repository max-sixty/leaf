/** A press away from a surface puts it away: one begun and completed outside it, as the
 *  platform judges its own light dismissal (dom/press.js, `onPressAway`). Every surface
 *  that goes on a press elsewhere is held to that one press, so a drag between it and the
 *  page leaves it standing, a finger's tap away and a mouse's click away both put it away,
 *  a finger scrolling the page does not, and Escape, its keyboard route, puts it away too. */
import type { Locator, Page } from "playwright/test";
import type * as DraftsReplySessions from "../../../in_page/drafts_reply_sessions.ts";
import type * as TabDrafts from "../../../in_page/tab_drafts.ts";
import {
  centre,
  dispatchTouch,
  openDevtools,
  postUserEvent,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { LONG_PAGE, PANEL_PAGE } from "../../harness/pages.ts";
import { leafPage, runLeaf } from "../../harness/serve.ts";
import {
  openPage,
  panelSettled,
  panelTab,
  panelView,
  select,
  told,
} from "../../harness/waits.ts";

const draftsReplySessions = inPage<typeof DraftsReplySessions>(
  "tests/in_page/drafts_reply_sessions.js",
);
const tabDrafts = inPage<typeof TabDrafts>("tests/in_page/tab_drafts.js");

const FOLDING_PAGE = leafPage(
  "a folded pin",
  '<h1 id="t">Notes</h1>' +
    // Justified to 300px, every line but the last ends 324px into a 390px window, which
    // leaves room right of the column for one 44px control but not for a pair.
    '<p id="p" style="width: 300px; text-align: justify">The survey covered the north ' +
    "field, the south field and the orchard, and found the same two dead zones in " +
    "each of them over the three weeks it ran. The status column is the " +
    '<lf-suggestion id="s"><lf-old>release\'s only visual change</lf-old>' +
    "<lf-new>only change anyone will notice in the run list</lf-new></lf-suggestion>" +
    ", and the rest of the release is internal work that nobody should see at all, " +
    "so the notes say nothing about it beyond the one line in the changelog that " +
    "links the pull request for anyone who wants to read the diff.</p>",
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

async function openQuestions(page: Page): Promise<void> {
  const tab = await panelTab(page, "Questions");
  const host = page.locator(".lf-floating-panel");
  if (
    (await host.getAttribute("data-lf-open")) !== "work-list" ||
    (await tab.getAttribute("aria-pressed")) !== "true"
  ) {
    await tab.click();
  }
  await page.locator(panelView("work-list")).waitFor();
}

async function write(box: Locator, text: string): Promise<void> {
  await expect(box).toBeVisible();
  await box.focus();
  await box.evaluate((el: HTMLElement & { select(): void }) => el.select());
  const isFirefox = box.page().context().browser()?.browserType().name() === "firefox";
  if (
    (!text || isFirefox) &&
    (await box.evaluate((el: HTMLElement & { value?: string }) => Boolean(el.value)))
  ) {
    await box.page().keyboard.press("Delete");
  }
  if (text) {
    await box.page().keyboard.insertText(text);
  }
}

async function storedDraftText(page: Page, ctx: string): Promise<string | null> {
  await tabDrafts.waitFor("allSent", page);
  const origin = new URL(page.url()).origin;
  const answer = await page.request.get(`${origin}/api/drafts`);
  try {
    if (!answer.ok()) {
      throw new Error(
        `the server would not say what drafts it holds: ${answer.status()}`,
      );
    }
    const body = (await answer.json()) as {
      drafts: Record<string, { text?: string } | undefined>;
    };
    return body.drafts[ctx]?.text ?? null;
  } finally {
    await answer.dispose();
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
  await write(field, "A reply still being written.");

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
  expect(await storedDraftText(page, `reply:${root.id}`)).toBe(
    "A reply still being written.",
  );
});
