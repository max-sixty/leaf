/** End-to-end Decision Inbox (`<lf-inbox>`) and `?focus=` scoped live-page behavior.
 *
 * Cross-frame user gestures (clicking `Show full page` in the parent inbox, or picking an
 * option inside a framed page to remove its row from the parent queue) cross a
 * `postMessage` boundary that the shift watch cannot attribute to input in the receiving
 * frame; `write_watch` remains active and strict across every frame. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import { openPage, refuse, sending, tabOnto } from "../harness/waits.ts";
import { appendComment } from "./threads/support.ts";

test.use({ watchShifts: false });

const MULTI_PAGE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Retry Backoff Review</title>
    <style>
      .custom-pill { font-family: var(--lf-mono); }
    </style>
  </head>
  <body>
    <main class="layout-column">
      <header id="page-banner"><h1>Retry Backoff Review</h1><p>Intro narrative that stays hidden in focus mode.</p></header>
      <lf-group id="dec-backoff">
        <h2>Which retry schedule should ship?</h2>
        <p class="custom-pill" id="script-probe">pending</p>
        <lf-options id="backoff-choice">
          <lf-option id="exp-jitter" label="Exponential jitter">
            <strong class="lf-recommended">Exponential jitter</strong>
          </lf-option>
          <lf-option id="fixed-5s" label="Fixed 5s cap">
            <strong>Fixed 5s cap</strong>
          </lf-option>
        </lf-options>
      </lf-group>
      <lf-group id="dec-timeout">
        <h2>Default client timeout?</h2>
        <p>Sets the per-attempt RPC deadline.</p>
        <lf-options id="timeout-choice">
          <lf-option id="t-15s" label="15 seconds">
            <strong class="lf-recommended">15 seconds</strong>
          </lf-option>
          <lf-option id="t-30s" label="30 seconds">
            <strong>30 seconds</strong>
          </lf-option>
        </lf-options>
      </lf-group>
      <script>
        document.getElementById("script-probe").textContent = "script-alive";
      </script>
    </main>
  </body>
</html>`;

const SECTION_PAGE_HTML = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Indexer Benchmark</title></head>
  <body>
    <main class="layout-column">
      <header id="bench-banner"><h1>Indexer Benchmark</h1><p>Hidden intro.</p></header>
      <section id="sec-roaring">
        <h2>Roaring bitmap benchmark</h2>
        <figure id="roaring-fig"><p>15 ms vs 48 ms intersection latency.</p></figure>
        <lf-group id="dec-roaring">
          <h3>Promote roaring bitmaps to default?</h3>
          <lf-options id="roaring-choice">
            <lf-option id="ship-roaring" label="Ship roaring">
              <strong class="lf-recommended">Ship roaring</strong>
            </lf-option>
            <lf-option id="keep-flag" label="Keep flag">
              <strong>Keep flag</strong>
            </lf-option>
          </lf-options>
        </lf-group>
      </section>
    </main>
  </body>
</html>`;

const SECTION_PAGE_REPLACED_HTML = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Indexer Benchmark</title></head>
  <body>
    <main class="layout-column">
      <header id="bench-banner"><h1>Indexer Benchmark</h1></header>
      <section id="sec-compression">
        <lf-group id="dec-zstd">
          <h3>Enable zstd block compression?</h3>
          <lf-options id="zstd-choice">
            <lf-option id="enable-zstd" label="Enable zstd">
              <strong class="lf-recommended">Enable zstd</strong>
            </lf-option>
            <lf-option id="stay-lz4" label="Stay on lz4">
              <strong>Stay on lz4</strong>
            </lf-option>
          </lf-options>
        </lf-group>
      </section>
    </main>
  </body>
</html>`;

const SECTION_PAGE_WITHDRAWN_HTML = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Indexer Benchmark</title></head>
  <body>
    <main class="layout-column">
      <header id="bench-banner"><h1>Indexer Benchmark</h1></header>
      <section id="sec-compression"><p>Decision resolved offline.</p></section>
    </main>
  </body>
</html>`;

const INBOX_QUEUE_HTML = `<!doctype html>
<html lang="en" class="inbox-page">
  <head>
    <meta charset="utf-8" />
    <title>Decision Inbox</title>
    <style>
      main.layout-workspace {
        --lf-full-height: 1;
        display: flex;
        flex-direction: column;
        block-size: 100dvh;
        padding: 0;
        overflow: hidden;
      }
    </style>
  </head>
  <body>
    <main class="layout-workspace">
      <lf-inbox id="inbox" layout="queue">
        <lf-icon id="inbox-icon"></lf-icon>
      </lf-inbox>
    </main>
  </body>
</html>`;

const INBOX_SPLIT_HTML = INBOX_QUEUE_HTML.replace('layout="queue"', 'layout="split"');

test("inbox focus slice and native triage", async ({ browser, serve }) => {
  const open = (html: string, ...extra: string[]) =>
    serve(html, {
      packages: ["ui", ...extra],
      reading: false,
      lifetime: "persistent",
    });
  await open(MULTI_PAGE_HTML);
  const bench = await open(SECTION_PAGE_HTML);
  const queue = await open(INBOX_QUEUE_HTML, "inbox");
  const split = await open(INBOX_SPLIT_HTML, "inbox");

  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const rows = page.locator("lf-inbox .lf-inbox-row");
  const frameLoc = page.frameLocator('lf-inbox iframe[data-lf-active="1"]');
  const badge = page.locator("lf-inbox .lf-inbox-badge");
  const provenance = page.locator("lf-inbox .lf-inbox-provenance");

  // 1. Default Queue layout: the first open lands keyboard focus on the question so `1`
  //    answers natively and Mod+Z undoes in place.
  await openPage(page, queue.baseUrl);
  const find = page.getByRole("searchbox", { name: "Find a question" });
  await expect(find).toHaveAttribute("placeholder", "Find…");
  await expect(rows).toHaveCount(3);
  await rows.filter({ hasText: "Promote roaring bitmaps to default?" }).click();
  await expect(frameLoc.locator("#roaring-fig")).toBeVisible();
  await expect(frameLoc.locator("#bench-banner")).toBeHidden();
  await expect(frameLoc.locator("#dec-roaring")).toBeFocused();
  await page.keyboard.press("1");
  await expect(badge).toHaveText("2");
  await expect(provenance).toContainText("Left queue");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(badge).toHaveText("3");

  // 2. Split layout cold open: answering keeps that pane open with no highlighted
  //    sibling row and working Mod+Z.
  await openPage(page, split.baseUrl);
  await expect(rows).toHaveCount(3);
  await expect(frameLoc.locator("#roaring-fig")).toBeVisible();
  await frameLoc.locator("#ship-roaring").click();
  await expect(badge).toHaveText("2");
  await expect(provenance).toContainText("Left queue");
  await expect(page.locator("lf-inbox .lf-inbox-row[aria-current='true']")).toHaveCount(
    0,
  );
  await page.keyboard.press("ControlOrMeta+z");
  await expect(badge).toHaveText("3");

  // 3. Replacing a question at the same count (1 -> 1) updates immediately.
  const benchIndex = path.join(bench.pageDir, "index.html");
  fs.writeFileSync(benchIndex, SECTION_PAGE_REPLACED_HTML, "utf8");
  await expect(rows.filter({ hasText: "Enable zstd block compression?" })).toHaveCount(
    1,
  );
  await expect(
    rows.filter({ hasText: "Promote roaring bitmaps to default?" }),
  ).toHaveCount(0);

  // 4. Snooze hides the item into the Snoozed group; Unsnooze restores it.
  await rows.filter({ hasText: "Enable zstd block compression?" }).click();
  await expect(frameLoc.locator("#dec-zstd")).toBeVisible();
  await page.getByRole("button", { name: "Snooze" }).click();
  await expect(badge).toHaveText("2");
  const snoozedToggle = page.locator("lf-inbox .lf-inbox-group-toggle", {
    hasText: "Snoozed",
  });
  await expect(snoozedToggle).toBeVisible();
  await expect(snoozedToggle).toHaveAccessibleName("Snoozed 1");
  await snoozedToggle.click();
  await rows.filter({ hasText: "Enable zstd block compression?" }).click();
  await page.getByRole("button", { name: "Unsnooze" }).click();
  await expect(badge).toHaveText("3");

  // 5. Keyboard `j` + `Enter` -> digit `1`, `Show full page` without reload, `Next →`
  //    preserves order, and `Escape` twice returns focus to the queue.
  await rows.first().focus();
  await page.keyboard.press("j");
  await page.keyboard.press("Enter");
  await expect(frameLoc.locator("#script-probe")).toHaveText("script-alive");
  await expect(frameLoc.locator("#dec-backoff")).toBeVisible();
  await expect(frameLoc.locator("#page-banner")).toBeHidden();
  await expect(frameLoc.locator("#dec-timeout")).toBeHidden();
  await expect(frameLoc.locator("#dec-backoff")).toBeFocused();

  const frameHandle = page.locator('lf-inbox iframe[data-lf-active="1"]');
  await page.getByRole("button", { name: "Show full page" }).click();
  await expect(frameLoc.locator("#page-banner")).toBeVisible();
  await expect(frameLoc.locator("#dec-timeout")).toBeVisible();
  await page.getByRole("button", { name: "Show question" }).click();
  await expect(frameLoc.locator("#page-banner")).toBeHidden();
  await expect(frameHandle).toHaveCount(1);

  await rows.filter({ hasText: "Which retry schedule should ship?" }).focus();
  await page.keyboard.press("Enter");
  await expect(frameLoc.locator("#dec-backoff")).toBeFocused();
  await page.keyboard.press("1");
  await expect(badge).toHaveText("2");
  await expect(provenance).toContainText("Left queue");

  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(frameLoc.locator("#dec-timeout")).toBeVisible();
  await expect(frameLoc.locator("#dec-timeout")).toBeFocused();

  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(
    page.locator("lf-inbox .lf-inbox-row[aria-current='true']"),
  ).toBeFocused();

  // 6. Withdrawing a question while typing keeps the frame open and preserves words.
  await rows.filter({ hasText: "Enable zstd block compression?" }).click();
  await expect(frameLoc.locator("#dec-zstd")).toBeVisible();
  await frameLoc.locator("#zstd-choice leaf-text").click();
  await page.keyboard.type("Need benchmarks on cold cache");
  fs.writeFileSync(benchIndex, SECTION_PAGE_WITHDRAWN_HTML, "utf8");
  await expect(badge).toHaveText("1");
  await expect(page.locator("lf-inbox .lf-inbox-prov-title")).toContainText(
    "Indexer Benchmark",
  );
  await expect(provenance).toContainText("Left queue");
});

test("the queue is one Tab stop, on the row the user is at", async ({
  browser,
  serve,
}) => {
  const open = (html: string, ...extra: string[]) =>
    serve(html, {
      packages: ["ui", ...extra],
      reading: false,
      lifetime: "persistent",
    });
  await open(MULTI_PAGE_HTML);
  await open(SECTION_PAGE_HTML);
  const queue = await open(INBOX_QUEUE_HTML, "inbox");
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await openPage(page, queue.baseUrl);
  const rows = page.locator("lf-inbox .lf-inbox-row");
  await expect(rows).toHaveCount(3);

  const search = page.locator("lf-inbox .lf-inbox-search");
  await tabOnto(search);
  await page.keyboard.press("Tab");
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(search).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(rows.nth(1)).toBeFocused();
});

test("an inbox with nothing to show says so once", async ({ browser, serve }) => {
  const split = await serve(INBOX_SPLIT_HTML, {
    packages: ["ui", "inbox"],
    reading: false,
    lifetime: "persistent",
  });
  // A phone shows one pane at a time, and the one that says so is the queue.
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 760 } });
    await openPage(page, split.baseUrl);
    const body = page.locator("lf-inbox .lf-inbox-body");
    await expect(body).toHaveText("No questions", { useInnerText: true });
    await page.getByRole("searchbox").fill("retry");
    await expect(body).toHaveText("Nothing matches.", { useInnerText: true });
    await page.close();
  }
});

test("the badge counts what waits, whatever the search shows", async ({
  browser,
  serve,
}) => {
  const open = (html: string, ...extra: string[]) =>
    serve(html, { packages: ["ui", ...extra], reading: false, lifetime: "persistent" });
  await open(MULTI_PAGE_HTML);
  await open(SECTION_PAGE_HTML);
  const split = await open(INBOX_SPLIT_HTML, "inbox");
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await openPage(page, split.baseUrl);
  const rows = page.locator("lf-inbox .lf-inbox-row");
  const badge = page.locator("lf-inbox .lf-inbox-badge");
  const find = page.getByRole("searchbox");
  await expect(rows).toHaveCount(3);

  for (const [words, shown] of [
    ["timeout", 1],
    ["nothing like it", 0],
  ] as const) {
    await find.fill(words);
    await expect(rows).toHaveCount(shown);
    await expect(badge).toHaveText("3");
    await expect(badge).not.toHaveAttribute("data-lf-zero");
  }
  // A question put aside no longer waits, and the search hides that one too.
  await find.fill("");
  await page.getByRole("button", { name: "Snooze" }).click();
  await expect(badge).toHaveText("2");
  await find.fill("nothing like it");
  await expect(rows).toHaveCount(0);
  await expect(badge).toHaveText("2");
});

test("a row says whether it takes a reply or the message sent again", async ({
  browser,
  serve,
}) => {
  const open = (html: string, ...extra: string[]) =>
    serve(html, { packages: ["ui", ...extra], reading: false, lifetime: "persistent" });
  const bench = await open(SECTION_PAGE_HTML);
  const comment = (text: string) =>
    appendComment(bench, text, { anchor: { element: "roaring-fig" } });
  await bench.postReply({ responds: comment("Is it warm?") }, "Which run?", {
    question: true,
  });
  await bench.failAnswer(comment("Is it cold?"));
  const queue = await open(INBOX_QUEUE_HTML, "inbox");
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await openPage(page, queue.baseUrl);
  await expect(page.locator("lf-inbox .lf-inbox-chip")).toHaveText([
    "Reply",
    "Send it again",
  ]);
});

test("a double tap that opens a question answers nothing in it", async ({
  browser,
  serve,
}) => {
  const open = (html: string, ...extra: string[]) =>
    serve(html, { packages: ["ui", ...extra], reading: false, lifetime: "persistent" });
  const review = await open(MULTI_PAGE_HTML);
  await open(SECTION_PAGE_HTML);
  const queue = await open(INBOX_QUEUE_HTML, "inbox");
  const page = await browser.newPage({
    viewport: { width: 390, height: 760 },
    hasTouch: true,
  });
  await openPage(page, queue.baseUrl);
  const rows = page.locator("lf-inbox .lf-inbox-row");
  await expect(rows).toHaveCount(3);
  const row = rows.filter({ hasText: "Default client timeout?" });
  const spot = (await row.boundingBox())!;
  await row.tap();
  const option = page
    .frameLocator('lf-inbox iframe[data-lf-active="1"]')
    .locator("#timeout-choice");
  await expect(option).toBeVisible();
  // The question's options come up where its row stood.
  const y = spot.y + spot.height - 6;
  await expect
    .poll(async () => {
      const options = await option.boundingBox();
      return options !== null && options.y < y && y < options.y + options.height;
    })
    .toBe(true);
  await page.getByRole("button", { name: "Queue", exact: true }).tap();

  await page.touchscreen.tap(spot.x + 60, y);
  await page.touchscreen.tap(spot.x + 60, y);
  await expect(option).toBeVisible();
  // Once a second tap can't be the double one's, it answers.
  await expect(page.locator("lf-inbox iframe[data-lf-active='1']")).toHaveCSS(
    "pointer-events",
    "auto",
  );
  const answers = async () =>
    (await review.readEvents()).filter(({ verb }) => verb === "choose").length;
  expect(await answers()).toBe(0);
  await option.locator("#t-30s").tap();
  await expect.poll(answers).toBe(1);
});

for (const [act, where] of [
  ["snooze", "tab"],
  ["snooze", "device"],
  ["unsnooze", "device"],
] as const)
  test(`${act} with no signal stands beside a snooze made meanwhile in another ${where}`, async ({
    browser,
    page,
    serve,
  }) => {
    const packages = ["ui", "inbox"];
    const lasting = { packages, reading: false, lifetime: "persistent" } as const;
    await serve(MULTI_PAGE_HTML, lasting);
    const queue = await serve(INBOX_SPLIT_HTML, lasting);
    const RETRY = "Which retry schedule should ship?";
    const TIMEOUT = "Default client timeout?";
    const rows = (on: Page) => on.locator("lf-inbox .lf-inbox-row");
    const press = async (on: Page, name: "Snooze" | "Unsnooze", title: string) => {
      await rows(on).filter({ hasText: title }).click();
      await on.getByRole("button", { name, exact: true }).click();
    };

    await openPage(page, queue.baseUrl);
    if (act === "unsnooze")
      await sending(page, "a snooze", () => press(page, "Snooze", RETRY));
    const context = where === "tab" ? page.context() : await browser.newContext();
    const other = await openPage(await context.newPage(), queue.baseUrl);
    await other.route("**/api/event", refuse);
    if (act === "unsnooze") {
      await other.locator("lf-inbox .lf-inbox-group-toggle").click();
      await press(other, "Unsnooze", RETRY);
    } else await press(other, "Snooze", RETRY);
    await sending(page, "a snooze", () => press(page, "Snooze", TIMEOUT));
    await other.unroute("**/api/event", refuse);

    const open = act === "unsnooze" ? [RETRY] : [];
    await expect(page.locator("lf-inbox .lf-inbox-group-count")).toHaveText(
      String(2 - open.length),
    );
    await expect(rows(page)).toHaveCount(open.length);
    await expect(rows(page)).toContainText(open);
  });
