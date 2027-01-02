/** Time, the view of a page's life that About this page leads to
 *  (`browser/runtime/panel/page-views/time.ts`). */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage, openTouchPage, panelControl } from "../harness/waits.ts";

const MINUTE = 60_000;
const OPEN = { turn_opened: new Date().toISOString(), turn_closed: null };
const PLAN = leafPage(
  "Ferry plan",
  '<h1>Ferry plan</h1><p id="boats">Two boats.</p><p id="crew">Six crew.</p>',
);

const timeOf = (page: Page) =>
  page.getByRole("dialog", { name: "This page", exact: true });

async function openTime(page: Page) {
  await (await panelControl(page, "about")).click();
  await page
    .getByRole("dialog", { name: "About this page", exact: true })
    .getByRole("button", { name: "Time", exact: true })
    .click();
  const time = timeOf(page);
  await expect(time.getByRole("group", { name: "The page’s history" })).toBeVisible();
  return time;
}

test(
  "a long wait is explained in Time, by pointer and by keyboard",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve, browser }) => {
    const served = await serve(PLAN);
    const began = Date.now() - 60 * MINUTE;
    const at = (minute: number) => new Date(began + minute * MINUTE).toISOString();
    const ask = (id: string, minute: number, element: string, text: string) =>
      served.appendEvent({
        ...{ id, ts: at(minute), kind: "comment", author: "user", revision: 1 },
        ...{ text, anchor: { element } },
      });
    const answer = (to: string, minute: number, text: string) =>
      served.appendEvent({
        ...{ ts: at(minute), kind: "reply", author: "agent", agent: "Claude" },
        ...{ parent: to, responds: to, revision: 1, text },
      });
    await ask("first", 2, "boats", "Which boat is faster?");
    await answer("first", 4, "The blue one.");
    await ask("second", 8, "crew", "Is six enough?");
    await answer("second", 38, "Yes, with one spare.");
    const source = { source: "server", type: "activity", session: "s1" };
    const stand = { presence: "here", state: "idle", reason: null, ...OPEN };
    const screen = {
      source: "client",
      tab: "earlier",
      type: "on_screen",
      focused: true,
    };
    const rows = [
      { ...source, ...stand, ts: at(0), step: "working" },
      { ...source, ...stand, ts: at(10), step: "awaiting_user" },
      { ...screen, ts: at(12), observed_at: at(12), ms: 12 * MINUTE, sequence: 1 },
      { ...source, ...stand, ts: at(34), step: "working" },
      { ...screen, ts: at(40), observed_at: at(40), ms: 7 * MINUTE, sequence: 2 },
    ];
    const trace = path.join(served.pageDir, "observations.jsonl");
    const kept = fs.existsSync(trace) ? fs.readFileSync(trace, "utf8") : "";
    fs.writeFileSync(
      trace,
      rows.map((row) => `${JSON.stringify(row)}\n`).join("") + kept,
    );

    await openPage(page, served.url);
    let traceReads = 0;
    page.on("request", (request) => {
      if (request.url().endsWith("/api/trace")) traceReads++;
    });
    const time = await openTime(page);
    // At a glance, beside the words that waited.
    await expect(time.getByText("waiting for you Is six enough?")).toBeVisible();
    const current = time.locator("[aria-current]");
    await expect(current).toContainText("Is six enough?");
    const halt = time.getByText(/^Waited for you in \S.*, 24 min$/);
    await expect(halt).toBeVisible();

    // The thinned part of the wait reads as what halted it.
    await time.locator(".lf-time-halt").click();
    await expect(current).toContainText("24 min");

    await time.getByRole("group", { name: "The page’s history" }).press("ArrowLeft");
    await expect(current).toContainText("Which boat is faster?");
    await page.keyboard.press("ArrowDown");
    await expect(current).toContainText("The blue one.");
    await page.keyboard.press("ArrowRight");
    await expect(current).toContainText("Is six enough?");
    await expect(
      time.frameLocator("iframe").getByText("Six crew.", { exact: true }),
    ).toBeAttached();

    // A short page is pictured too, in the box it has.
    await expect(time.locator("iframe")).toBeVisible();

    // The words above a mark are that mark's, however near another stands to them.
    await time.getByText("waiting for you Is six enough?").click();
    await expect(current).toContainText("Is six enough?");

    // What happens meanwhile is drawn, and leaves the user where they are.
    const story = await time.locator(".lf-time-story").evaluateHandle((node) => {
      const changes: MutationRecord[] = [];
      new MutationObserver((records) => changes.push(...records)).observe(node, {
        ...{ attributes: true, characterData: true, childList: true, subtree: true },
      });
      return changes;
    });
    await ask("third", 44, "boats", "And the green one?");
    await expect(time.getByText("And the green one?").first()).toBeVisible();
    await expect(current).toContainText("Is six enough?");
    expect(await story.evaluate((changes) => changes.length)).toBe(0);

    // The trace is read as the user comes to Time, and not for what happens meanwhile.
    expect(traceReads).toBe(1);
    await time.getByRole("tab", { name: "Place", exact: true }).click();
    await time.getByRole("tab", { name: "Time", exact: true }).click();
    await expect.poll(() => traceReads).toBe(2);
    await expect(current).toContainText("Is six enough?");

    // The ruler stands over the lines it measures.
    const spans = await time
      .locator(".lf-time-ruler, [data-lf-time-line]")
      .evaluateAll((all) => all.map((one) => one.getBoundingClientRect()))
      .then((all) => all.map(({ left, width }) => [left, width]));
    expect(new Set(spans.map(String)).size).toBe(1);

    await time.getByRole("group", { name: "The page’s history" }).focus();
    await page.keyboard.press("Enter");
    await expect(time).toHaveCount(0);
    await expect(page.getByText("Yes, with one spare.").first()).toBeVisible();

    // On a phone it stays inside the window, each row in reach.
    const phone = await openTouchPage(browser, served.url);
    const small = await openTime(phone);
    await small.locator(".lf-time-halt").tap();
    await expect(small.locator("[aria-current]")).toContainText("24 min");
    expect(await small.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    // The picture of the page fills its box, no more and no less.
    const [box, picture] = await small
      .locator(".lf-time-frame, .lf-time-frame iframe")
      .evaluateAll((all) => all.map((one) => one.getBoundingClientRect().width));
    expect(Math.abs(box! - picture!)).toBeLessThanOrEqual(3);

    // Closing it as it loads is no error.
    await phone.reload();
    await (await openTime(phone)).press("Escape");
    await expect(small).toHaveCount(0);
  },
);
