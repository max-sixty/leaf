/** Real-browser `<lf-inbox>` and `?focus=` iframe checks. Pure state-machine tests
 *  live in `tests/runtime/lf-inbox-story.test.mjs`.
 *
 * Cross-frame user gestures cross a `postMessage` boundary that the shift watch cannot
 * attribute to input in the receiving frame; `write_watch` stays strict across frames. */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "../harness/fixtures.ts";
import { openPage, resized, tabOnto } from "../harness/waits.ts";
import { consumeBrowserErrors } from "../harness/watches.ts";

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
  const frameLoc = page.frameLocator("lf-inbox iframe:not([inert])");
  const badge = page.locator("lf-inbox .lf-inbox-brand .lf-badge-count");
  const provenance = page.locator("lf-inbox .lf-inbox-provenance");

  // 1. Default Queue layout: the first open lands keyboard focus on the question so `1`
  //    answers natively and Mod+Z undoes in place.
  await openPage(page, queue.baseUrl);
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

  // 4. Park hides the item into the Parked group; Unpark restores it.
  await rows.filter({ hasText: "Enable zstd block compression?" }).click();
  await expect(frameLoc.locator("#dec-zstd")).toBeVisible();
  await page.getByRole("button", { name: "Park" }).click();
  await expect(badge).toHaveText("2");
  const parkedToggle = page.locator("lf-inbox .lf-inbox-group-toggle", {
    hasText: "Parked",
  });
  await expect(parkedToggle).toBeVisible();
  await expect(parkedToggle).toHaveAccessibleName("Parked 1");
  await parkedToggle.click();
  await rows.filter({ hasText: "Enable zstd block compression?" }).click();
  await page.getByRole("button", { name: "Unpark" }).click();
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

  const frameHandle = page.locator("lf-inbox iframe:not([inert])");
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

test("a question asked in a thread is answered in the thread", async ({
  browser,
  serve,
}) => {
  const open = (html: string, ...extra: string[]) =>
    serve(html, { packages: ["ui", ...extra], reading: false, lifetime: "persistent" });
  const review = await open(MULTI_PAGE_HTML);
  const { id } = await review.appendEvent({
    kind: "comment",
    author: "agent",
    agent: "Claude",
    revision: 1,
    title: "Release notes",
    text: "Who signs off the release notes?",
    question: true,
  });
  const queue = await open(INBOX_QUEUE_HTML, "inbox");
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await openPage(page, queue.baseUrl);
  const frame = page.frameLocator("lf-inbox iframe:not([inert])");
  const back = page.getByRole("button", { name: "Queue", exact: true });
  const thread = frame.locator(".lf-fp-view");
  const row = (text: string) =>
    page.locator("lf-inbox .lf-inbox-row").filter({ hasText: text });

  // The page's first question stands behind the thread. Its digits must not reach it.
  await row("Release notes").click();
  await expect(thread).toContainText("Who signs off the release notes?");
  await expect(thread).toBeFocused();
  await page.keyboard.press("1");
  await page.keyboard.press("c");
  await page.keyboard.type("Priya");

  await back.click();
  await row("Default client timeout?").click();
  await expect(frame.locator("#dec-timeout")).toBeFocused();
  await expect(thread).toBeHidden();
  // The press that left the thread was in the page around the frame.
  await consumeBrowserErrors(page, { code: "words-left-screen", words: "Priya" });

  await back.click();
  await row("Release notes").click();
  await expect(thread).toBeFocused();
  await page.keyboard.press("c");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.locator("lf-inbox .lf-inbox-provenance")).toContainText(
    "Left queue",
  );
  const events = await review.readEvents();
  expect(events.filter(({ verb }) => verb === "choose")).toEqual([]);
  expect(events.filter(({ parent }) => parent === id).map(({ text }) => text)).toEqual([
    "Priya",
  ]);
});

test("the question stays in place as its page is shown in full", async ({
  browser,
  serve,
}) => {
  const open = (html: string, ...extra: string[]) =>
    serve(html, { packages: ["ui", ...extra], reading: false, lifetime: "persistent" });
  const filler = "<p>The budget covers three attempts.</p>".repeat(30);
  await open(
    MULTI_PAGE_HTML.replace("</header>", `</header>${filler}`).replace(
      "</main>",
      `${filler}</main>`,
    ),
  );
  const queue = await open(INBOX_QUEUE_HTML, "inbox");
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await openPage(page, queue.baseUrl);
  await page
    .locator("lf-inbox .lf-inbox-row")
    .filter({ hasText: "Default client timeout?" })
    .click();
  const frame = page.frameLocator("lf-inbox iframe:not([inert])");
  const question = frame.locator("#dec-timeout");
  await expect(question).toBeFocused();
  const top = async () => (await question.boundingBox())!.y;
  const stood = await top();
  for (const [press, shows] of [
    ["Show full page", true],
    ["Show question", false],
  ] as const) {
    await page.getByRole("button", { name: press }).click();
    await expect(frame.locator("#dec-backoff")).toBeVisible({ visible: shows });
    await expect.poll(async () => Math.abs((await top()) - stood)).toBeLessThan(2);
    // The place is the user's own, so the window's new width keeps it.
    const width = shows ? 1000 : 1280;
    await resized(page, width, 900);
    await frame.locator("html").evaluate(async (_, wide) => {
      const drawn = () => new Promise((resolve) => requestAnimationFrame(resolve));
      while (innerWidth !== wide) await drawn();
      await drawn();
      await drawn();
    }, width);
    expect(Math.abs((await top()) - stood)).toBeLessThan(2);
  }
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

  const options = page.getByRole("button", { name: "Inbox options" });
  await tabOnto(options);
  await page.keyboard.press("Tab");
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(options).toBeFocused();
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
    await expect(body).toHaveText("No questions.", { useInnerText: true });
    await page.getByRole("button", { name: "Find a question" }).click();
    await expect(page.getByRole("searchbox")).toBeFocused();
    await page.keyboard.type("retry");
    await expect(body).toHaveText("Nothing matches.", { useInnerText: true });
    await page.close();
  }
});

test("Find and the layouts wait in the bar until the user reaches for them", async ({
  browser,
  serve,
}) => {
  const open = (html: string, ...extra: string[]) =>
    serve(html, { packages: ["ui", ...extra], reading: false, lifetime: "persistent" });
  await open(MULTI_PAGE_HTML);
  await open(SECTION_PAGE_HTML);
  const queue = await open(INBOX_QUEUE_HTML, "inbox");
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await openPage(page, queue.baseUrl);
  const rows = page.locator("lf-inbox .lf-inbox-row");
  const shell = page.locator("lf-inbox .lf-inbox-shell");
  const find = page.getByRole("button", { name: "Find a question" });
  const field = page.getByRole("searchbox", { name: "Find a question" });
  const options = page.getByRole("button", { name: "Inbox options" });
  const split = page.getByRole("radio", { name: "Split" });
  await expect(rows).toHaveCount(3);
  await expect(field).toHaveCount(0);
  await expect(split).toHaveCount(0);

  // Find's field opens beside it and moves neither symbol.
  const stood = await find.boundingBox();
  await find.click();
  await expect(field).toBeFocused();
  expect(await find.boundingBox()).toEqual(stood);
  await page.keyboard.type("timeout");
  await expect(rows).toHaveCount(1);
  await page.keyboard.press("ArrowDown");
  await expect(rows.first()).toBeFocused();
  await field.click();
  await page.keyboard.press("Enter");
  await expect(shell).toHaveAttribute("data-lf-inbox-view", "focus");
  await page.getByRole("button", { name: "Queue", exact: true }).click();
  await field.click();
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(3);
  await page.keyboard.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(rows.filter({ hasText: "Default client timeout?" })).toBeFocused();

  await options.click();
  const controls = options.or(page.getByRole("radio"));
  const places = () => Promise.all([0, 1, 2].map((n) => controls.nth(n).boundingBox()));
  const held = await places();
  await split.click();
  await expect(shell).toHaveAttribute("data-lf-inbox-layout", "split");
  await expect(page.locator("lf-inbox iframe:not([inert])")).toBeVisible();
  await expect(split).toBeFocused();
  expect(await places()).toEqual(held);
  await page.getByRole("radio", { name: "Queue" }).click();
  await expect(shell).toHaveAttribute("data-lf-inbox-layout", "queue");
  expect(await places()).toEqual(held);
  await page.keyboard.press("Escape");
  await expect(split).toHaveCount(0);
  await expect(options).toBeFocused();

  // Queue shows the question that Split had open, with no list to filter.
  await expect(shell).toHaveAttribute("data-lf-inbox-view", "focus");
  await expect(find).toBeHidden();

  const phone = await browser.newPage({
    viewport: { width: 320, height: 700 },
    hasTouch: true,
  });
  await openPage(phone, queue.baseUrl);
  await phone.getByRole("button", { name: "Find a question" }).tap();
  const search = phone.getByRole("searchbox", { name: "Find a question" });
  await expect(search).toBeFocused();
  await phone.keyboard.type("timeout");
  await expect(phone.locator("lf-inbox .lf-inbox-row")).toHaveCount(1);
  expect((await search.boundingBox())!.width).toBeGreaterThan(100);
});

test("a double tap that opens a question answers nothing in it", async ({
  browser,
  serve,
}) => {
  const open = (html: string, ...extra: string[]) =>
    serve(html, { packages: ["ui", ...extra], reading: false, lifetime: "persistent" });
  // Without the words over them, the options stand at the height of the queue's rows.
  const review = await open(
    MULTI_PAGE_HTML.replace("<p>Sets the per-attempt RPC deadline.</p>", ""),
  );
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
    .frameLocator("lf-inbox iframe:not([inert])")
    .locator("#timeout-choice");
  await expect(option).toBeVisible();
  // The question's options come up where its row stood.
  const y = spot.y + spot.height - 2;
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
  await expect(page.locator("lf-inbox iframe:not([inert])")).toHaveCSS(
    "pointer-events",
    "auto",
  );
  const answers = async () =>
    (await review.readEvents()).filter(({ verb }) => verb === "choose").length;
  expect(await answers()).toBe(0);
  await option.locator("#t-30s").tap();
  await expect.poll(answers).toBe(1);
});
