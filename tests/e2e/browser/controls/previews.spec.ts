/** Pointing reads; pressing acts: tooltips, link previews, commented-word previews,
 *  and localized clock times under pointer rest, Tab arrival, and Escape. */
import crypto from "node:crypto";
import type { Locator, Page } from "playwright/test";
import type * as ControlsPreviews from "../../../in_page/controls_previews.ts";
import type * as Focus from "../../../in_page/focus.ts";
import { openPanelThread, openQuestions, PANEL_THREAD } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { PANEL_PAGE } from "../../harness/pages.ts";
import { leafPage, runLeaf, type ServeFixture } from "../../harness/serve.ts";
import {
  backGesture,
  dwelt,
  openPage,
  PREVIEW,
  previewParts,
  putPreviewAway,
  rendered,
  tabOnto,
  told,
} from "../../harness/waits.ts";

import { CHIPS } from "../navigation/helpers.ts";

const controlsPreviews = inPage<typeof ControlsPreviews>(
  "tests/in_page/controls_previews.js",
);

const focus = inPage<typeof Focus>("tests/in_page/focus.js");

const NAME = `${PREVIEW} .lf-preview-word`;
const CARD = ".lf-margin-preview:not([hidden])";

const PASSAGE =
  "Nothing is lost, and the edits stay queued, but the user sees a spinner until " +
  "they background the app: one reconnect in about 40.";
const MARKED = "one reconnect in about 40";

async function markLine(page: Page, words: string) {
  return page.evaluate((sought: string) => {
    const text = document.getElementById("passage")!.firstChild as Text;
    const at = text.data.indexOf(sought);
    const range = document.createRange();
    range.setStart(text, at);
    range.setEnd(text, at + sought.length);
    const rect = range.getClientRects()[0]!;
    return {
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
    };
  }, words);
}

async function serveThreadOnPassage(serve: ServeFixture, more: number = 12) {
  const then = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
  const root = "passage-root";
  return serve(
    leafPage(
      "Passages",
      `<p id="passage">${PASSAGE}</p>${"<p>More words.</p>".repeat(more)}`,
    ),
    {
      events: [
        {
          id: root,
          kind: "comment",
          revision: 1,
          author: "user",
          ts: then,
          text: "Why ship with that?",
          anchor: { element: "passage", quote: MARKED },
        },
        {
          kind: "reply",
          revision: 1,
          author: "agent",
          agent: "Claude",
          ts: then,
          parent: root,
          responds: root,
          text: "No edits were lost in 8,412 sessions.\nWhich stall do I chase?",
          question: true,
        },
      ],
    },
  );
}

function bandOver(row: Locator): Locator {
  return row.locator(
    "xpath=preceding-sibling::*[contains(concat(' ', @class, ' '), ' lf-rows-head ')][1]",
  );
}

test(
  "modal tooltips take Escape before the modal and placed focus opens no tooltip until hover or Tab",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const image = await page.screenshot({
      clip: { x: 0, y: 0, width: 400, height: 300 },
    });
    const mediaRel = `media/${crypto.createHash("sha256").update(image).digest("hex").slice(0, 16)}.png`;
    const imageUrl = `/${mediaRel}`;
    const served = await serve(
      leafPage(
        "Image",
        `<p><a href="${imageUrl}"><img src="${imageUrl}" alt="A chart"></a></p>`,
      ),
      { files: { [mediaRel]: image } },
    );
    await page.clock.install();
    await openPage(page, served.url);

    const picture = page.getByRole("link", { name: "A chart" });
    const viewer = page.getByRole("dialog", { name: "Image viewer" });
    const close = viewer.getByRole("button", { name: "Close image viewer" });
    const tip = page.locator(PREVIEW);

    // Clicking opens the viewer; hovering Close shows its tooltip, which takes the first Escape.
    await picture.click();
    await expect(viewer).toBeVisible();
    await close.hover();
    await dwelt(page);
    await expect(page.locator(NAME)).toHaveText("Close image viewer");
    await page.keyboard.press("Escape");
    await expect(tip).toHaveCount(0);
    await expect(viewer).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(viewer).toBeHidden();

    // Focus placed by pressing Enter on the image opens no tooltip, so one Escape closes the viewer.
    const openByEnter = async () => {
      await picture.focus();
      await page.keyboard.press("Enter");
      await expect(viewer).toBeVisible();
      await expect(viewer.locator(":focus")).toHaveCount(1);
      await page.mouse.move(40, 500);
      await page.mouse.move(60, 520, { steps: 3 });
      await dwelt(page);
      await expect(tip).toHaveCount(0);
    };

    await openByEnter();
    await page.keyboard.press("Escape");
    await expect(viewer).toBeHidden();

    // Hovering Close while focused opens the tooltip; Escape hides it; Tab onto Close opens it too.
    await openByEnter();
    await close.focus();
    await dwelt(page);
    await expect(tip).toHaveCount(0);
    await close.hover();
    await dwelt(page);
    await expect(page.locator(NAME)).toHaveText("Close image viewer");
    await putPreviewAway(page);
    await expect(viewer).toBeVisible();
    await page.mouse.move(60, 520);
    await tabOnto(close);
    await expect(page.locator(NAME)).toHaveText("Close image viewer");
  },
);

test("walk landings open no tooltip until Tab steps back onto the row", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await runLeaf(
    [
      "thread",
      "create",
      served.pageDir,
      "--element",
      "lede",
      "--title",
      "Which day suits the launch?",
      "--text",
      "Which day suits the launch?",
      "--question",
    ],
    isolatedSession.env,
  );
  await page.clock.install();
  await openPage(page, served.url);

  const tip = page.locator(PREVIEW);
  await page.locator("body").focus();
  await page.keyboard.press("q");
  await expect(page.locator(CARD)).toBeVisible();
  await dwelt(page);
  await expect(tip).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.locator(CARD)).toHaveCount(0);

  await page.keyboard.press("g");
  await page.keyboard.press("Shift+T");
  const row = page.locator(".lf-fp-thread[data-lf-key]").first();
  await expect(row).toBeFocused();
  await dwelt(page);
  await expect(tip).toHaveCount(0);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(row).toBeFocused();
  await expect(page.locator(NAME)).toHaveText("Which day suits the launch?");
});

test("a back gesture after dismissing a tooltip closes the native popover under it", async ({
  browserName,
  page,
  serve,
}) => {
  test.skip(browserName !== "chromium", "CloseWatcher back gesture is Chromium-only");
  const served = await serve(
    leafPage(
      "Popover",
      '<button id="open" popovertarget="pop">Open</button>' +
        '<div id="pop" popover="auto"><p>Words to copy.</p>' +
        '<lf-code id="code"><pre><code>x = 1</code></pre>' +
        '<lf-note at="1">Sets it.</lf-note></lf-code></div>',
    ),
  );
  await openPage(page, served.url);
  await page.locator("#open").click();
  const popover = page.locator("#pop");
  await expect(popover).toBeVisible();
  const notes = popover.locator(".lf-code-notes-toggle");
  await tabOnto(notes);
  const tip = page.locator(PREVIEW);
  await expect(tip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);
  await expect(popover).toBeVisible();
  await backGesture(page);
  await expect(popover).toBeHidden();
});

test("Escape while typing dismisses a hovered tooltip without losing focus or words", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const thread = await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "Could the mobile cohort wait a week?",
  });
  await openPage(page, served.url);
  const view = await openPanelThread(page, thread.id);
  await page.keyboard.type("One week is");
  const box = page.locator("leaf-text:focus");
  await expect(box).toHaveJSProperty("value", "One week is");
  await page.locator(".lf-fp-thread-controls .lf-resolve").hover();
  await expect(page.locator(NAME)).toHaveText("Resolve thread");
  await page.keyboard.press("Escape");
  await expect(page.locator(PREVIEW)).toHaveCount(0);
  await expect(view).toBeVisible();
  await page.keyboard.type(" fine");
  await expect(box).toHaveJSProperty("value", "One week is fine");
});

test("truncated panel rows expand in tooltips while untruncated menu rows and authored titles stay quiet", async ({
  page,
  serve,
}) => {
  const words =
    "Should the rollout wait for " +
    ["first", "second", "third", "fourth"]
      .map((n) => `the ${n} region's sign-off`)
      .join(" and ") +
    "?";
  const served = await serve(
    leafPage(
      "Titles and rows",
      '<p id="lede">The lede.</p>' +
        '<p><button id="before">Before</button> ' +
        '<button id="titled" title="The author\'s words">⚙</button></p>',
    ),
  );
  await served.postEvent({
    kind: "comment",
    revision: 1,
    text: words,
    anchor: { element: "lede" },
  });
  await page.clock.install();
  await openPage(page, served.url);

  // Authored `title` stays the browser's and triggers no Leaf tooltip on hover or Tab.
  const titled = page.locator("#titled");
  await titled.hover();
  await dwelt(page);
  await expect(page.locator(PREVIEW)).toHaveCount(0);
  await page.mouse.move(2, 2);
  await tabOnto(titled);
  await dwelt(page);
  await expect(page.locator(PREVIEW)).toHaveCount(0);
  await expect(titled).toHaveAttribute("title", "The author's words");

  // Truncated work-line row shows its whole text; untruncated menu row shows no tooltip.
  await page.locator(".lf-fp-leaf").click();
  await page.locator(".lf-fp-tab[data-lf-tab=agent]").click();
  await page.locator(".lf-fp-work-line").hover();
  await dwelt(page);
  await expect(page.locator(NAME)).toHaveText(words);
  await page.locator(".lf-fp-tab[data-lf-tab=menu]").click();
  await page.locator(".lf-fp-item[data-lf-opens]").first().hover();
  await dwelt(page);
  await expect(page.locator(PREVIEW)).toHaveCount(0);
});

test(
  "commented words preview their thread beside the line and clear on Escape, scroll, or card open",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serveThreadOnPassage(serve, 80);
    await page.clock.install();
    await openPage(page, served.url);

    const tip = page.locator(PREVIEW);
    const line = await markLine(page, MARKED);
    await rendered(page);
    const x = line.left + 10;
    const y = line.top + line.height / 2;

    await page.mouse.move(line.left - 20, line.top - 20);
    await page.mouse.move(x, y, { steps: 3 });
    await dwelt(page);
    await expect(tip.locator(".lf-preview-word")).toHaveText("Why ship with that?");
    const lines = tip.locator(".lf-preview-detail");
    await expect(lines).toHaveText([
      "Claude · 3h ago",
      "No edits were lost in 8,412 sessions.",
      "Your turn · 1 unread · 2 messages",
    ]);
    await expect(lines.last().locator("[data-lf-turn]")).toHaveAttribute(
      "data-lf-turn",
      "user",
    );

    const box = await tip.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(line.bottom - 1);
    expect(
      Math.abs(box!.x + box!.width / 2 - (line.left + line.width / 2)),
    ).toBeLessThanOrEqual(1);

    // Moving onto the preview keeps it visible (WCAG 1.4.13); Escape puts it away.
    await page.mouse.move(box!.x + 10, box!.y + box!.height / 2, { steps: 3 });
    await dwelt(page);
    await expect(tip).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tip).toHaveCount(0);

    // Scrolling the words out from under the pointer puts the preview away and leaves it closed.
    await page.mouse.move(2, 2);
    await dwelt(page);
    await page.mouse.move(x, y, { steps: 3 });
    await dwelt(page);
    await expect(tip).toBeVisible();
    await page.mouse.wheel(0, 400);
    await expect(tip).toHaveCount(0);
    await dwelt(page);
    await expect(tip).toHaveCount(0);

    // Scrolling back and clicking the words opens the card and suppresses hover preview while open.
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    await rendered(page);
    await page.mouse.move(2, 2);
    await dwelt(page);
    await page.mouse.move(x, y, { steps: 3 });
    await dwelt(page);
    await expect(tip).toBeVisible();
    await page.mouse.click(x, y);
    await expect(page.locator(CARD)).toBeVisible();
    await expect(tip).toHaveCount(0);
    await page.mouse.move(x + 20, y, { steps: 3 });
    await dwelt(page);
    await expect(tip).toHaveCount(0);
  },
);

test("tapping commented words on a phone opens their thread with no hover preview", async ({
  browser,
  browserName,
  serve,
}) => {
  test.skip(browserName === "firefox", "Playwright Firefox emulates no mobile touch");
  const served = await serveThreadOnPassage(serve);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  await context.clock.install();
  const page = await openPage(await context.newPage(), served.url);
  const line = await markLine(page, MARKED);
  await rendered(page);
  await page.touchscreen.tap(line.left + 10, line.top + line.height / 2);
  await expect(page.locator(".lf-page-thread, .lf-fp-view").first()).toBeVisible();
  await dwelt(page);
  await expect(page.locator(PREVIEW)).toHaveCount(0);
});

test(
  "a thread arriving under a stationary pointer previews nothing until the pointer moves",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Passages",
        `<p id="passage">${PASSAGE}</p>${"<p>More words.</p>".repeat(12)}`,
      ),
    );
    await page.clock.install();
    await openPage(page, served.url);
    const preview = page.locator(PREVIEW);
    const line = await markLine(page, MARKED);
    await rendered(page);
    await page.mouse.move(line.left - 20, line.top - 20);
    await page.mouse.move(line.left + 10, line.top + line.height / 2, { steps: 3 });
    await dwelt(page);

    await served.postEvent({
      kind: "comment",
      revision: 1,
      text: "Why ship with that?",
      anchor: { element: "passage", quote: MARKED },
    });
    await expect
      .poll(() => page.evaluate(() => CSS.highlights.get("lf-mark")?.size ?? 0))
      .toBeGreaterThan(0);
    await dwelt(page);
    await expect(preview).toHaveCount(0);

    await page.mouse.move(line.left + 30, line.top + line.height / 2, { steps: 3 });
    await dwelt(page);
    await expect(preview.locator(".lf-preview-word")).toHaveText("Why ship with that?");
  },
);

test("overlapping passages list their threads in reading order and click opens the first", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Overlap",
      '<p id="passage">A short marked phrase near the end.</p>' +
        "<p>More.</p>".repeat(6),
    ),
  );
  for (const [text, quote] of [
    ["About the phrase?", "marked phrase"],
    ["About the longer words?", "short marked phrase near"],
  ] as const) {
    await served.postEvent({
      kind: "comment",
      revision: 1,
      text,
      anchor: { element: "passage", quote },
    });
  }
  await openPage(page, served.url);
  const line = await markLine(page, "marked");
  await rendered(page);
  await page.mouse.move(line.left - 20, line.top - 20);
  await page.mouse.move(line.left + 6, line.top + line.height / 2, { steps: 3 });
  await expect(page.locator(NAME)).toHaveText("2 threads");
  const lines = page.locator(`${PREVIEW} .lf-preview-detail`);
  await expect(lines).toHaveCount(2);
  await expect(lines.first()).toContainText("About the longer words?");
  await expect(lines.nth(1)).toContainText("About the phrase?");
  await page.mouse.click(line.left + 6, line.top + line.height / 2);
  await expect(page.locator(`${CARD} .lf-page-thread`).first()).toContainText(
    "About the longer words?",
  );
});

test("Threads rows preview their thread and omit status and age once the row shows On it", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "Question two on the lede?",
    anchor: { element: "lede" },
  });
  const newest = await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "Question one on the lede?",
    anchor: { element: "lede" },
  });
  await openPage(page, served.url);

  await page.keyboard.press("g");
  await page.keyboard.press("Shift+T");
  const rows = page.locator(".lf-fp-thread[data-lf-key]");
  await expect(rows.first()).toBeFocused();
  const stepped = await previewParts(rows.first(), "focus");
  await putPreviewAway(page);
  const hovered = await previewParts(rows.nth(1));

  for (const [parts, name] of [
    [stepped, "Question one on the lede?"],
    [hovered, "Question two on the lede?"],
  ] as const) {
    expect(parts[0]).toBe(name);
    expect(parts[1]?.startsWith("Me · ")).toBe(true);
    expect(parts.at(-1)).toBe("1 message");
  }

  // Once the agent claims and marks the thread running ("On it"), the preview drops On it and age.
  await runLeaf(["page", "claim", served.pageDir], isolatedSession.env);
  await runLeaf(
    [
      "task",
      "status",
      served.pageDir,
      newest.id,
      "running",
      "--text",
      "Reading the lede",
    ],
    isolatedSession.env,
  );
  await told(page);
  await expect(rows.first()).toContainText("On it");
  const runningParts = await previewParts(rows.first(), "focus");
  expect(runningParts.at(-1)).toBe("Reading the lede · 1 message");
});

test(
  "an age shows its clock time in the reader's timezone across shadow and message times",
  { tag: "@firefox" },
  async ({ browser, serve }) => {
    const listed = "agent-stalls";
    const served = await serve(
      leafPage(
        "Ages",
        '<p id="ran">The import last ran <lf-age datetime="2026-11-20T02:10:00Z">' +
          "20 Nov, 02:10 UTC</lf-age>, and nothing has failed since.</p>",
      ),
      {
        events: [
          {
            id: listed,
            kind: "comment",
            revision: 1,
            author: "agent",
            agent: "Claude",
            ts: "2026-08-15T21:02:00Z",
            text: "Here are the stalls I found.",
          },
        ],
      },
    );
    const context = await browser.newContext({
      viewport: { width: 1200, height: 900 },
      timezoneId: "America/Los_Angeles",
      locale: "en-US",
    });
    const page = await openPage(await context.newPage(), served.url);
    const tip = page.locator(PREVIEW);
    const readFace = (locator: Locator) =>
      locator.evaluate((face) => {
        const s = getComputedStyle(face);
        return [s.backgroundColor, s.padding, s.fontSize, s.fontWeight, s.borderRadius];
      });

    const age = page.locator("#ran lf-age");
    await age.hover();
    await expect(tip).toHaveText("Thu, Nov 19, 2026, 6:10 PM PT");
    const inShadow = await readFace(tip.locator(".lf-preview-face"));
    await expect(age).toHaveAttribute(
      "aria-description",
      "Thu, Nov 19, 2026, 6:10 PM PT",
    );
    await page.mouse.move(2, 2);
    await expect(tip).toHaveCount(0);
    await expect(age).not.toHaveAttribute("aria-description", /Thu/);

    const view = await openPanelThread(page, listed);
    await view.locator(".lf-msg-head time").first().hover();
    await expect(tip).toHaveText("Sat, Aug 15, 2026, 2:02 PM PT");
    expect(await readFace(tip.locator(".lf-preview-face"))).toEqual(inShadow);
  },
);

test("an age scrolled under a stationary pointer stays quiet until pointer leaves and returns", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Ages",
      "<p>Nothing had failed before.</p>".repeat(10) +
        '<p id="ran" tabindex="-1">The import last ran ' +
        '<lf-age datetime="2026-11-20T02:10:00Z">20 Nov, 02:10 UTC</lf-age>.</p>' +
        "<p>Nothing has failed since.</p>".repeat(30),
    ),
  );
  await page.clock.install();
  await openPage(page, served.url);
  const tip = page.locator(PREVIEW);
  await rendered(page);
  const age = await page.locator("#ran lf-age").boundingBox();
  expect(age).not.toBeNull();
  const x = age!.x + age!.width / 2;
  const y = age!.y + age!.height / 2;

  await page.mouse.move(x, y - 200, { steps: 3 });
  await dwelt(page);
  await page
    .locator("#ran")
    .evaluate((el: HTMLElement) => el.focus({ preventScroll: true }));
  await page.evaluate(() => window.scrollBy({ top: 200, behavior: "instant" }));
  await dwelt(page);
  await expect(tip).toHaveCount(0);

  await page.mouse.move(x, y - 260, { steps: 3 });
  await page.mouse.move(x, y - 200, { steps: 3 });
  await dwelt(page);
  await expect(tip).not.toHaveText("");
});

test("Go-to hints reach page and message times while activity rows show time on their target", async ({
  browser,
  serve,
}) => {
  const thread = "ran-question";
  const served = await serve(
    leafPage(
      "Ages",
      '<p id="ran">The import last ran <lf-age datetime="2026-11-20T02:10:00Z">' +
        "20 Nov, 02:10 UTC</lf-age>.</p>" +
        '<section id="recent"><h2>Recent</h2>' +
        '<lf-activity id="feed"></lf-activity></section>',
    ),
    {
      events: [
        {
          id: thread,
          kind: "comment",
          revision: 1,
          author: "user",
          ts: "2026-11-21T17:05:00Z",
          text: "What failed last week?",
          anchor: { element: "ran" },
        },
      ],
    },
  );
  const context = await browser.newContext({
    viewport: { width: 1200, height: 900 },
    timezoneId: "America/Los_Angeles",
    locale: "en-US",
  });
  const page = await openPage(await context.newPage(), served.url);
  const preview = page.locator(PREVIEW);
  await page.locator("#feed .lf-activity-news").click();
  const target = page.locator("#feed .lf-activity-target").first();
  await expect(target).toBeVisible();
  await page.mouse.move(2, 2);
  await focus.call("releaseFocus", page);

  await page.keyboard.press("g");
  const ages = page.locator(`${CHIPS}[data-lf-go-to-kind="Time"]`);
  await expect(ages).toHaveCount(1);
  const code = await ages.getAttribute("data-lf-hint-code");
  await page.keyboard.type(code!);
  await expect(page.locator("#ran lf-age")).toBeFocused();
  await expect(preview).toHaveText("Thu, Nov 19, 2026, 6:10 PM PT");
  await page.locator("#ran lf-age").blur();
  await expect(preview).toHaveCount(0);

  await openPanelThread(page, thread);
  const messageTime = page.locator(`${PANEL_THREAD} .lf-msg-meta > time`).first();
  await expect(messageTime).toBeVisible();
  await page.mouse.move(2, 2);
  await focus.call("releaseFocus", page);
  await page.keyboard.press("g");
  await expect(ages).toHaveCount(2);
  const nearCode = await messageTime.evaluate((time) => {
    const at = time.getBoundingClientRect();
    const far = (chip: Element) => {
      const box = chip.getBoundingClientRect();
      return Math.hypot(box.x - at.x, box.y - at.y);
    };
    return [
      ...document.querySelectorAll<HTMLElement>('[data-lf-go-to-kind="Time"]'),
    ].sort((a, b) => far(a) - far(b))[0]!.dataset["lfHintCode"]!;
  });
  await page.keyboard.type(nearCode);
  await expect(messageTime).toBeFocused();
  await expect(preview).toHaveText("Sat, Nov 21, 2026, 9:05 AM PT");

  const targetParts = await previewParts(target, "focus");
  expect(targetParts.at(-1)).toBe("Sat, Nov 21, 2026, 9:05 AM PT");
});

test("section link previews name the section while Questions groups whole-section threads under its parent part", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "A thread on a section",
      `<h2>Link previews</h2>
<p><a id="to-stall" href="#stall">the reconnect stall</a></p>
<section id="stall"><h3>iOS reconnect stall</h3>
<p>One reconnect in about 40 stalls until the app is backgrounded.</p></section>
${"<p>More of the page.</p>".repeat(20)}`,
    ),
  );
  await runLeaf(
    [
      "thread",
      "create",
      served.pageDir,
      "--element",
      "stall",
      "--title",
      "Wait for vendor?",
      "--text",
      "Should this wait for the vendor's release?",
      "--question",
    ],
    isolatedSession.env,
  );
  await openPage(page, served.url);
  await page.locator("#to-stall").hover();
  await expect(page.locator(`${PREVIEW} .lf-preview-name`)).toHaveText(
    "iOS reconnect stall",
  );
  await page.mouse.move(1, 1);
  await controlsPreviews.call("groupQuestionsBy", page, "place");
  await openQuestions(page);
  const card = page
    .locator(".lf-fp-work-item")
    .filter({ hasText: "Should this wait for the vendor's release?" });
  await expect(bandOver(card).locator(".lf-row-main")).toHaveText("Link previews");
});

test("an incoming edit held behind card news updates the message outline once shown", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Message outline",
      '<section id="stall"><h2>iOS reconnect stall</h2><p>Details.</p></section>',
    ),
  );
  const thread = await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "## Original heading\n\nOriginal paragraph.",
    anchor: { element: "stall" },
  });
  await openPage(page, served.url);
  await page.locator('[data-lf-margin-for="stall"] .lf-margin-marker').click();
  const card = page.locator(".lf-margin-preview");
  await expect(card.locator(".lf-msg-body")).toContainText("Original paragraph.");
  expect(
    await controlsPreviews.call(
      "partOverWords",
      page,
      ".lf-margin-preview",
      "Original paragraph.",
    ),
  ).toBe("Original heading");

  await served.postEvent({
    kind: "edit",
    message: thread.id,
    base: thread.id,
    text: "### Changed heading\n\nChanged paragraph.",
  });
  await told(page);
  const news = card.locator(".lf-thread-news");
  await expect(news).toBeVisible();
  expect(
    await controlsPreviews.call(
      "partOverWords",
      page,
      ".lf-margin-preview",
      "Original paragraph.",
    ),
  ).toBe("Original heading");

  await news.click();
  await expect(card.locator(".lf-msg-body")).toContainText("Changed paragraph.");
  expect(
    await controlsPreviews.call(
      "partOverWords",
      page,
      ".lf-margin-preview",
      "Changed paragraph.",
    ),
  ).toBe("Changed heading");
  expect(
    await controlsPreviews.call(
      "placeName",
      page,
      ".lf-margin-preview",
      "Changed paragraph.",
    ),
  ).toBe("Changed heading");
});

test("clicking a sticky fragment link suppresses hover preview until pointer leaves and returns", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Sticky nav",
      '<nav id="nav"><a id="nav-first" href="#first">First</a> ' +
        '<a id="nav-target" href="#target">Target</a></nav>' +
        '<section id="first"><h2>First section</h2>' +
        "<p>Spacer words.</p>".repeat(40) +
        '</section><section id="target"><h2>Target section</h2>' +
        "<p>Details the reader jumped down to inspect.</p></section>" +
        "<p>Trailing words.</p>".repeat(30),
      {
        head:
          "<style>main { padding-block-start: 0; } " +
          "#nav { position: sticky; top: 0; background: var(--lf-bg); " +
          "padding: 8px 12px; z-index: 2; }</style>",
      },
    ),
  );
  await page.clock.install();
  await openPage(page, served.url);

  const preview = page.locator(PREVIEW);
  const navTarget = page.locator("#nav-target");
  await page.evaluate(() => window.scrollTo({ top: 120, behavior: "instant" }));
  await rendered(page);
  const before = await navTarget.boundingBox();

  await navTarget.click();
  await expect(page.locator("#target")).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(120);
  expect(await navTarget.boundingBox()).toEqual(before);
  await dwelt(page);
  await expect(preview).toHaveCount(0);

  await tabOnto(navTarget);
  await dwelt(page);
  await expect(preview.locator(".lf-preview-word")).toHaveText("Target section");
  await putPreviewAway(page);
  await expect(preview).toHaveCount(0);

  await page.mouse.move(2, 200);
  await dwelt(page);
  await navTarget.hover();
  await dwelt(page);
  await expect(preview.locator(".lf-preview-word")).toHaveText("Target section");

  await navTarget.click();
  await expect(preview).toHaveCount(0);
  await dwelt(page);
  await expect(preview).toHaveCount(0);
});
