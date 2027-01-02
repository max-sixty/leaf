/** Pointing reads; pressing acts: tooltips, link previews, commented-word previews,
 *  and localized clock times under pointer rest, Tab arrival, and Escape. */
import crypto from "node:crypto";
import type { Locator, Page } from "playwright/test";
import type * as ControlsPreviews from "../../../in_page/controls_previews.ts";
import type * as Focus from "../../../in_page/focus.ts";
import {
  appendComment,
  openPanelThread,
  openQuestions,
  PANEL_THREAD,
  textField,
  threadRow,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { PANEL } from "../../harness/panel.ts";
import { mediaPath, PANEL_PAGE, solidSvg } from "../../harness/pages.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import {
  backGesture,
  dwelt,
  nextControl,
  openPage,
  PREVIEW,
  previewParts,
  putPreviewAway,
  rendered,
  tabOnto,
  told,
  wordPoint,
} from "../../harness/waits.ts";
import { CHIPS } from "../navigation/helpers.ts";
import { markerFor } from "../threads/support.ts";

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

test("modal tooltips take Escape before the modal and placed focus opens no tooltip until hover or Tab", async ({
  page,
  serve,
}) => {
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
});

test("walk landings open no tooltip until Tab steps back onto the row", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await served.run([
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
  ]);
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

test(
  "a title shows its words in Leaf's tooltip, and the page still reads the title it wrote",
  { tag: ["@firefox", "@webkit"] },
  async ({ browserName, page, serve }) => {
    const served = await serve(
      leafPage(
        "Titles",
        '<p id="lede">The lede.</p>' +
          '<section title="Outer words"><p id="inside">Inside.</p>' +
          '<p id="quiet" title="">Quiet.</p>' +
          '<p><button id="before">Before</button> ' +
          '<button id="only" title="Settings">⚙</button> ' +
          '<button id="pencil" title="Edit"><span aria-hidden="true">✎</span></button> ' +
          '<a id="link" href="#lede" title="Where it opens">The lede</a> ' +
          '<button id="icon" title="Close\nKeeps your draft"><svg width="16" height="16"></svg></button> ' +
          '<button id="off" title="Needs a name" disabled>Save</button></p></section>' +
          '<p style="block-size: 3em"><button id="by-pointer" title="Pointed at">Point</button> ' +
          '<button id="by-key" title="Tabbed onto">Tab</button></p>' +
          '<p id="away">Away.</p><div id="host"></div>',
      ),
    );
    await page.clock.install();
    await openPage(page, served.url);
    const tip = page.locator(PREVIEW);
    const at = (id: string) => page.locator(`#${id}`);
    const rests = async (on: Locator, words: string | null) => {
      await at("away").hover();
      await dwelt(page);
      await expect(tip).toHaveCount(0);
      await on.hover({ force: true });
      await dwelt(page);
      if (words === null) await expect(tip).toHaveCount(0);
      else await expect(tip).toHaveText(words);
    };

    await test.step("the innermost title answers, an empty one and a disabled control's included", async () => {
      await rests(at("inside"), "Outer words");
      await rests(at("only"), "Settings");
      await rests(at("quiet"), null);
      await rests(at("off"), "Needs a name");
      // A link's card says where it goes, and its title stays quiet beside it.
      await rests(at("link"), "The lede.");
      await expect(at("link")).toHaveAttribute("title", "");
      await at("host").evaluate((host) => {
        host.attachShadow({ mode: "open" }).innerHTML =
          '<span title="In the shadow">Shadow</span>';
      });
      await rests(at("host").locator("span"), "In the shadow");
    });

    await test.step("it stands by the pointer on a wide row, and goes as the pointer leaves", async () => {
      const row = (await at("inside").boundingBox())!;
      await page.mouse.move(row.x + 20, row.y + 4);
      await page.mouse.move(row.x + 22, row.y + 4);
      await dwelt(page);
      const box = (await tip.boundingBox())!;
      expect(box.x).toBeLessThan(row.x + 22);
      expect(box.y + box.height).toBeLessThanOrEqual(row.y);
      await at("only").hover();
      await expect(tip).toHaveCount(0);
      await dwelt(page);
      await expect(tip).toHaveText("Settings");
    });

    await test.step("the browser has no title to draw, and a listener keeps the words", async () => {
      await rests(at("icon"), "CloseKeeps your draft");
      await expect(at("icon")).toHaveAttribute("title", "");
      await expect(at("icon")).toHaveAccessibleName("Close Keeps your draft");
      await rests(at("pencil"), "Edit");
      await expect(at("pencil")).toHaveAccessibleName("Edit");
      await rests(at("only"), "Settings");
      await expect(at("only")).toHaveAccessibleName("⚙");
      await expect(at("only")).toHaveAccessibleDescription("Settings");
      await at("away").hover();
      await expect(at("only")).toHaveAttribute("title", "Settings");
      await expect(at("only")).not.toHaveAttribute("aria-description");
      await expect(at("icon")).not.toHaveAttribute("aria-label");
    });

    await test.step("a Tab shows it too, beside what it lands on, and Escape puts it away", async () => {
      await at("away").hover();
      await tabOnto(at("only"));
      await expect(tip).toHaveText("Settings");
      await expect(at("only")).toHaveAttribute("title", "Settings");
      await page.keyboard.press(nextControl(browserName));
      await expect(tip).toHaveText("Edit");
      const [pencil, box] = [await at("pencil").boundingBox(), await tip.boundingBox()];
      expect(box!.x + box!.width / 2).toBeCloseTo(pencil!.x + pencil!.width / 2, 0);
      await page.keyboard.press("Escape");
      await expect(tip).toHaveCount(0);
      await expect(at("pencil")).toBeFocused();
    });

    await test.step("what the page writes meanwhile shows and stands, and its click reads the title", async () => {
      await rests(at("only"), "Settings");
      await at("only").evaluate((node) => node.setAttribute("title", "Preferences"));
      await expect(tip).toHaveCount(0);
      await rests(at("only"), "Preferences");
      await expect(at("only")).toHaveAccessibleDescription("Preferences");
      await at("only").evaluate((node) => node.removeAttribute("title"));
      await expect(tip).toHaveCount(0);
      await at("away").hover();
      await expect(at("only")).not.toHaveAttribute("title");
      await at("icon").evaluate((node) =>
        node.addEventListener("click", () => {
          document.title = node.getAttribute("title") ?? "";
        }),
      );
      await at("icon").click();
      await expect(page).toHaveTitle(/Close Keeps your draft/);
    });

    await test.step("it goes as its element leaves the page", async () => {
      await at("away").hover();
      // Their line keeps its height, and the last goes first, so what leaves moves nothing.
      await tabOnto(at("by-key"));
      await expect(tip).toHaveText("Tabbed onto");
      await at("by-key").evaluate((node) => node.remove());
      await expect(tip).toHaveCount(0);
      await rests(at("by-pointer"), "Pointed at");
      await at("by-pointer").evaluate((node) => node.remove());
      await expect(tip).toHaveCount(0);
    });
  },
);

test(
  "a recommended answer keeps its button's size, and says the word as the user points",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const answer = (name: string) => `<span class="lf-recommended">${name}</span>`;
    const served = await serve(
      leafPage(
        "Recommended",
        '<p id="away">Away.</p>' +
          '<p><button id="twin">Merge</button> <button id="before">Before</button> ' +
          `<button id="button">${answer("Merge")}</button> ` +
          `<button id="titled" title="Once it passes">${answer("Wait")}</button> ` +
          '<button id="itself" class="lf-recommended">Merge</button></p>' +
          `<p><button id="described">${answer("Merge")}<br><small>Once it passes</small></button> ` +
          `<button id="wrapped"><strong>${answer("Merge")}</strong><br><small>Once it passes</small></button></p>` +
          '<fieldset class="lf-radio-group"><legend>Ring</legend>' +
          `<label id="option"><input type="radio" name="ring" checked> ${answer("Still")}</label>` +
          '<label id="option-twin"><input type="radio" name="ring"> Still</label></fieldset>' +
          `<p><label id="plain"><input type="radio" name="plain"> ${answer("Slow")}</label></p>`,
      ),
    );
    await page.clock.install();
    await openPage(page, served.url);
    const tip = page.locator(PREVIEW);
    const at = (id: string) => page.locator(`#${id}`);
    const width = async (id: string) => (await at(id).boundingBox())!.width;
    const rests = async (id: string, words: string | null) => {
      await at("away").hover();
      await dwelt(page);
      await expect(tip).toHaveCount(0);
      await at(id).hover();
      await dwelt(page);
      if (words === null) await expect(tip).toHaveCount(0);
      else await expect(tip).toHaveText(words);
    };

    expect(await width("button")).toBeCloseTo(await width("twin"), 0);
    expect(await width("option")).toBeCloseTo(await width("option-twin"), 0);
    await expect(at("button")).toHaveAccessibleName("Merge recommended");

    await rests("button", "Recommended");
    await rests("option", "Recommended");
    await rests("titled", "Once it passesRecommended");
    // Their chips already say the word.
    await rests("plain", null);
    await rests("itself", null);
    // A notch under the name would cover the description.
    await rests("described", null);
    await rests("wrapped", null);
    expect(await width("itself")).toBeGreaterThan((await width("twin")) + 40);
    expect(await width("described")).toBeGreaterThan((await width("twin")) + 40);
    expect(await width("wrapped")).toBeGreaterThan((await width("twin")) + 40);

    await at("away").hover();
    await tabOnto(at("button"));
    await expect(tip).toHaveText("Recommended");
    await page.keyboard.press("Escape");
    await tabOnto(at("option").locator("input"));
    await expect(tip).toHaveText("Recommended");

    // Paper has no tooltip, so the word is on it.
    await page.emulateMedia({ media: "print" });
    expect(await width("button")).toBeGreaterThan((await width("twin")) + 40);
  },
);

test("truncated panel rows expand in tooltips while untruncated menu rows stay quiet", async ({
  page,
  serve,
}) => {
  const words =
    "Should the rollout wait for " +
    ["first", "second", "third", "fourth"]
      .map((n) => `the ${n} region's sign-off`)
      .join(" and ") +
    "?";
  const served = await serve(leafPage("Rows", '<p id="lede">The lede.</p>'));
  await served.postEvent({
    kind: "comment",
    revision: 1,
    text: words,
    anchor: { element: "lede" },
  });
  await page.clock.install();
  await openPage(page, served.url);

  // Truncated work-line row shows its whole text; untruncated menu row shows no tooltip.
  await page.locator(".lf-fp-icon").click();
  await page.locator(".lf-fp-tab[data-lf-tab=agent]").click();
  await page.locator(".lf-fp-work-line").hover();
  await dwelt(page);
  await expect(page.locator(NAME)).toHaveText(words);
  await page.locator(".lf-fp-tab[data-lf-tab=menu]").click();
  await page.locator(".lf-fp-item[data-lf-opens]").first().hover();
  await dwelt(page);
  await expect(page.locator(PREVIEW)).toHaveCount(0);
});

test("commented words preview their thread beside the line and clear on Escape, scroll, or card open", async ({
  page,
  serve,
}) => {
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
});

for (const [typing, key] of [
  ["a comment", "c"],
  ["a search", "/"],
] as const)
  test(`Escape leaves ${typing} being typed while the pointer rests on commented words`, async ({
    page,
    serve,
  }) => {
    const served = await serveThreadOnPassage(serve, 80);
    await page.clock.install();
    await openPage(page, served.url);
    const tip = page.locator(PREVIEW);
    await page.keyboard.press(key);
    const field = page.locator("leaf-text:focus, input:focus");
    await expect(field).toHaveCount(1);
    await page.keyboard.type("ship");
    const line = await markLine(page, MARKED);
    await page.mouse.move(line.left - 20, line.top - 20);
    await page.mouse.move(line.left + 10, line.top + line.height / 2, { steps: 3 });
    await dwelt(page);
    await expect(tip).toBeVisible();
    await expect(field).toHaveJSProperty("value", "ship");

    await page.keyboard.press("Escape");
    await expect(field).toHaveCount(0);
  });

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

test("a thread arriving under a stationary pointer previews nothing until the pointer moves", async ({
  page,
  serve,
}) => {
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
  await page.mouse.move(line.left + 10, line.top + line.height / 2, {
    steps: 3,
  });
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

  await page.mouse.move(line.left + 30, line.top + line.height / 2, {
    steps: 3,
  });
  await dwelt(page);
  await expect(preview.locator(".lf-preview-word")).toHaveText("Why ship with that?");
});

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
  await page.mouse.move(line.left + 6, line.top + line.height / 2, {
    steps: 3,
  });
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

// A comment inside another, and a second on the same words, so one marker holds two.
test(
  "a press on words several threads share opens the unread one, and again the next",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, browserName, page, serve }) => {
    const served = await serve(
      leafPage(
        "Shared",
        '<p id="passage">First one two three four last.</p>' + "<p>More.</p>".repeat(6),
      ),
    );
    const asks: { id: string }[] = [];
    for (const [text, quote] of [
      ["About the longer words?", "one two three four"],
      ["About two three?", "two three"],
      ["And about two three?", "two three"],
    ] as const)
      asks.push(
        await served.postEvent({
          kind: "comment",
          revision: 1,
          text,
          anchor: { element: "passage", quote },
        }),
      );
    let answers = 0;
    const answer = async (at: number) => {
      const text = `Answer ${++answers}.`;
      await served.appendEvent({
        kind: "reply",
        author: "agent",
        agent: "Claude",
        parent: asks[at]!.id,
        text,
      });
      return text;
    };
    // The marker the two comments on the same words share, whose dot tells of the answer.
    const shared = (on: Page) =>
      markerFor(on, "passage").filter({ has: on.locator(".lf-badge-count") });
    const arrived = (on: Page) =>
      expect(shared(on).locator(".lf-unread-dot")).toHaveCount(1);
    await openPage(page, served.url);
    const card = page.locator(CARD);

    await test.step("by mouse", async () => {
      const said = await answer(2);
      await arrived(page);
      const line = await markLine(page, "two");
      const press = () => page.mouse.click(line.left + 6, line.top + line.height / 2);
      await press();
      await expect(card).toContainText(said);
      for (const next of ["About the longer words?", "About two three?", said]) {
        await press();
        await expect(card).toContainText(next);
      }
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await expect(card).toHaveCount(0);
    });

    await test.step("by the keyboard, on the marker", async () => {
      const said = await answer(2);
      await arrived(page);
      await page.keyboard.press(nextControl(browserName));
      await expect(markerFor(page, "passage").first()).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(shared(page)).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(card).toContainText(said);
    });

    await test.step("by a tap on a phone", async () => {
      const context = await browser.newContext({
        viewport: { width: 393, height: 760 },
        hasTouch: true,
        ...(browserName === "firefox" ? {} : { isMobile: true }),
      });
      try {
        const phone = await context.newPage();
        await openPage(phone, served.url);
        const said = await answer(2);
        await arrived(phone);
        const line = await markLine(phone, "two");
        await phone.touchscreen.tap(line.left + 6, line.top + line.height / 2);
        await expect(phone.locator(PANEL)).toContainText(said);
      } finally {
        await context.close();
      }
    });
  },
);

test("Threads rows preview their thread and omit status and age once the row shows On it", async ({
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
  await served.run(["page", "claim", served.pageDir]);
  await served.run([
    "task",
    "status",
    served.pageDir,
    newest.id,
    "running",
    "--text",
    "Reading the lede",
  ]);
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
    const onAge = await readFace(tip.locator(".lf-preview-face"));
    await expect(age).toHaveAttribute(
      "aria-description",
      "Thu, Nov 19, 2026, 6:10 PM PT",
    );
    await page.mouse.move(2, 2);
    await expect(tip).toHaveCount(0);
    await expect(age).toHaveAttribute("title", "Thu, Nov 19, 2026, 6:10 PM PT");

    const view = await openPanelThread(page, listed);
    await view.locator(".lf-msg-head time").first().hover();
    await expect(tip).toHaveText("Sat, Aug 15, 2026, 2:02 PM PT");
    expect(await readFace(tip.locator(".lf-preview-face"))).toEqual(onAge);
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
  await page.locator("#feed .lf-activity-toggle").click();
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

test("a section link's preview names the section", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "A link to a section",
      `<h2>Link previews</h2>
<p><a id="to-stall" href="#stall">the reconnect stall</a></p>
<section id="stall"><h3>iOS reconnect stall</h3>
<p>One reconnect in about 40 stalls until the app is backgrounded.</p></section>`,
    ),
  );
  await openPage(page, served.url);
  await page.locator("#to-stall").hover();
  await expect(page.locator(`${PREVIEW} .lf-preview-name`)).toHaveText(
    "iOS reconnect stall",
  );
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

const LINKS_PAGE = leafPage(
  "Links into the page",
  `
<p id="lede">The patch decision is <a id="to-decision" href="#decision">below</a>,
after <a id="to-stall" href="#stall">the reconnect stall</a>; the vendor's notes are
<a id="to-site" href="https://example.com/notes">on their site</a>; the group meets
at <a id="to-meeting" href="#meeting">the settled meeting point</a>, and support
has <a id="to-support" href="#support">its own heading</a>.</p>
<section id="stall"><hgroup><p>offline editing</p><h2>iOS reconnect stall</h2></hgroup>
<p id="stall-detail">One reconnect in about 40 stalls until the app is backgrounded.</p>
</section>
<lf-group id="decision" label="Patch decision"><h3 id="decision-h">Patch decision</h3>
<lf-options id="decision-options">
  <lf-option id="decision-ship" selected>Ship with the resend.</lf-option>
  <lf-option id="decision-hold">Hold the patch.</lf-option>
</lf-options></lf-group>
<section id="meeting"><h3>Where should the group meet?</h3>
<lf-options id="meeting-options" settled>
  <lf-option id="meeting-door">At the door</lf-option>
  <lf-option id="meeting-desk" selected>At reception</lf-option>
</lf-options></section>
<h2 id="support">Support</h2>
<p id="support-playbook">The playbook covers the spinner.</p>
<h2 id="first-sibling">First section</h2><p>First words.</p>
<h2 id="second-sibling">Second section</h2><p>Second words.</p>
<p><a id="to-first" href="#first-sibling">first</a>,
<a id="to-second" href="#second-sibling">second</a></p>
` + "<p>More of the page.</p>".repeat(30),
);

const DRAWN_PAGE = leafPage(
  "What a place draws",
  `
<p id="lede" style="margin-block-end: 5em"><a id="to-closed" href="#closed">a closed disclosure</a>,
<a id="to-held" href="#held">a block holding one</a>,
<a id="to-spans" href="#spans">a paragraph with hidden words</a>,
<a id="to-titled" href="#titled">a section with a hidden word in its title</a>,
<a id="to-skipped" href="#skipped">a block skipping its rest</a>,
<a id="to-shown" href="#shown">words shown inside hidden ones</a>,
<a id="to-contents" href="#contents">a block that makes no box</a>,
<a id="to-untitled" href="#untitled">a section whose title is hidden</a>,
<a id="to-code" href="#code">code with hidden words and a control</a>,
<a id="to-broken" href="#broken">a line broken before hidden words</a>,
<a id="to-skipping" href="#skipping">a block skipping its own words</a>,
<a id="to-folded" href="#folded">a folded panel</a>,
<a id="to-far" href="#far">words out of view</a> and
<a id="to-joined" href="#joined">code joined over a hidden break</a>.</p>
<details id="closed"><summary>Method</summary>Secret text<p>Hidden paragraph.</p></details>
<div id="held">Intro <details><summary>More</summary><p>Hidden words.</p></details></div>
<p id="spans">Before <span style="display: none">Gone</span> <span hidden>Attr</span>
After<script type="application/json">{"secret": 1}</script></p>
<section id="titled"><h2>Public <span hidden>SECRET</span></h2><p>Body words.</p></section>
<div id="skipped"><p>Shown words.</p>
<div style="content-visibility: hidden"><p>Skipped words.</p></div></div>
<p id="shown">Plain <span style="visibility: hidden">masked
<b style="visibility: visible">Shown</b> masked</span> words.</p>
<div id="contents" style="display: contents"><p>Boxed <span style="display: none">Gone</span>
words.</p></div>
<section id="untitled"><h2 style="display: none">SECRET TITLE</h2><p>Visible body.</p>
</section>
<pre id="code">one <span style="display: none">HIDDEN</span>
two
three
four
five</pre>
<p id="broken">first<br><span hidden>HIDDEN</span>second</p>
<div id="skipping"><p>Shown words.</p><div style="content-visibility: hidden">SECRET
CV</div><div hidden="until-found">SECRET FOUND</div></div>
<section id="folded" hidden="until-found"><h3>Folded title</h3><p>Folded body.</p>
</section>
<pre id="joined"><code>con<br hidden>st value = 1;</code></pre>
` +
    "<p>More of the page.</p>".repeat(40) +
    `<div style="content-visibility: auto; contain-intrinsic-size: auto 40px">
<p id="far">Far <span style="visibility: hidden">SECRET VISIBILITY</span>
<span style="display: none">SECRET DISPLAY</span> words.</p></div>`,
);

const WIDGET_WORDS =
  '<lf-code id="code"><pre><code class="language-python">marked_code = 1</code></pre></lf-code>' +
  '<lf-group id="opts-q" label="How should the rollout start?"><lf-options id="opts"><lf-option id="o1" label="Start small"><small class="lf-tag">small cohort' +
  "</small> <strong>Start small</strong> Then widen.</lf-option>" +
  '<lf-option id="o2" label="Start wide"><strong>Start wide</strong> Then ' +
  '<a id="o2-link" href="#destination">trim the list</a>.</lf-option></lf-options></lf-group>' +
  '<lf-suggestion id="sug"><lf-old><p id="old">Refill every feeder each morning.' +
  "</p></lf-old><lf-new><p>Refill a feeder when its camera shows it half-empty.</p>" +
  "</lf-new></lf-suggestion>" +
  '<lf-group id="pg-q" label="Which tone?">' +
  '<lf-playground id="pg" controls="top"><form><fieldset id="tone"><legend>Tone</legend>' +
  '<label id="tone-quiet"><input type="radio" name="tone"' +
  ' value="quiet" checked> Quiet</label><label id="tone-bold">' +
  '<input type="radio" name="tone" value="bold"> Bold</label></fieldset><button>Use these settings</button></form>' +
  '<p id="pg-words">The candidate banner reads well.</p>' +
  "<output name='summary'>Use <output for=\"tone\"></output></output>" +
  "</lf-playground></lf-group>" +
  "<p>More words.</p>".repeat(4) +
  '<section id="destination"><h2>Destination details</h2>' +
  "<p>The list once it is trimmed.</p></section>";

async function readsHoverWord(
  page: Page,
  selector: string,
  words: string,
): Promise<string | null> {
  const tip = page.locator(PREVIEW);
  await page.locator(selector).scrollIntoViewIfNeeded();
  await page.mouse.move(2, 2);
  await dwelt(page);
  await expect(tip).toHaveCount(0);
  const at = await wordPoint(page.locator(selector), words);
  await page.mouse.move(at.x, at.y, { steps: 3 });
  await dwelt(page);
  return (await tip.isVisible())
    ? await tip.locator(".lf-preview-word").innerText()
    : null;
}

test("a link into the page previews where it points", async ({ page, serve }) => {
  const served = await serve(LINKS_PAGE);
  // A question is answered by the user's pick in the log, never by the markup's own.
  await served.postEvent({
    kind: "action",
    author: "user",
    revision: 1,
    widget: "decision-options",
    verb: "choose",
    detail: { value: ["decision-ship"] },
    summary: "Ship with the resend.",
  });
  await appendComment(served, "Should this wait for the vendor's release?", {
    author: "agent",
    question: true,
    anchor: { element: "stall" },
  });
  await appendComment(served, "Does backgrounding always clear it?", {
    anchor: { element: "stall-detail" },
  });
  await appendComment(served, "Does it cover queued edits?", {
    anchor: { element: "support-playbook" },
  });
  await appendComment(served, "Is this the right title?", {
    anchor: { element: "second-sibling" },
  });

  await page.clock.install();
  await openPage(page, served.url);
  const preview = page.locator(PREVIEW);
  const name = preview.locator(".lf-preview-name");

  await page.locator("#to-stall").hover();
  await dwelt(page);
  await expect(name).toHaveText("iOS reconnect stall");
  await expect(preview).toHaveAttribute("data-lf-face", "excerpt");
  await expect(preview.locator(".lf-place-text")).toHaveText(
    "One reconnect in about 40 stalls until the app is backgrounded.",
  );
  await expect(preview).not.toContainText("offline editing");
  await expect(preview.locator(".lf-place-foot")).toHaveText("Your turn2 threads");
  await expect(
    preview.locator(
      ".lf-preview-face :is([id], a, button, input, [tabindex], lf-options)",
    ),
  ).toHaveCount(0);

  await page.locator("#to-decision").hover();
  await dwelt(page);
  await expect(name).toHaveText("Patch decision");
  await expect(preview.locator(".lf-place-state")).toHaveText(
    "Answered: Ship with the resend.",
  );

  await page.locator("#to-support").hover();
  await dwelt(page);
  await expect(name).toHaveText("Support");
  await expect(preview.locator(".lf-place-text").first()).toHaveText(
    "The playbook covers the spinner.",
  );
  await expect(preview.locator(".lf-place-foot")).toHaveText("1 thread");

  // A conversation about a heading is its own part's, not the part before it.
  await page.locator("#to-second").hover();
  await dwelt(page);
  await expect(name).toHaveText("Second section");
  await expect(preview.locator(".lf-place-foot")).toHaveText("1 thread");
  await page.locator("#to-first").hover();
  await dwelt(page);
  await expect(name).toHaveText("First section");
  await expect(preview.locator(".lf-place-foot")).toHaveCount(0);

  await page.locator("#to-meeting").hover();
  await dwelt(page);
  await expect(name).toHaveText("Where should the group meet?");
  await expect(preview.locator(".lf-place-item[data-lf-chosen]")).toHaveText(
    "At reception",
  );
  await expect(preview.locator(".lf-place-item:not([data-lf-chosen])")).toHaveText(
    "At the door",
  );
  // Each option stands on a line of its own.
  const chosen = await preview.locator(".lf-place-item[data-lf-chosen]").boundingBox();
  const other = await preview
    .locator(".lf-place-item:not([data-lf-chosen])")
    .boundingBox();
  expect(chosen).not.toBeNull();
  expect(other).not.toBeNull();
  expect(Math.abs(other!.y - chosen!.y)).toBeGreaterThanOrEqual(chosen!.height - 0.5);

  await page.locator("#to-site").hover();
  await dwelt(page);
  await expect(preview).toBeHidden();

  // The keyboard's focus reads it at once, and Enter follows the link.
  await page.locator("#to-site").focus();
  await page.keyboard.press("Shift+Tab");
  await expect(page.locator("#to-stall")).toBeFocused();
  await expect(name).toHaveText("iOS reconnect stall");
  await page.keyboard.press("Enter");
  await expect(preview).toBeHidden();
  await page.waitForFunction(() => location.hash === "#stall");
});

test("a link's preview shows only what the page draws", async ({ page, serve }) => {
  const served = await serve(DRAWN_PAGE);
  await page.clock.install();
  await openPage(page, served.url);
  // Words Leaf writes into a block, as the paint pass writes a comment's count.
  await page.evaluate(() => {
    const words = document.createElement("span");
    words.className = "lf-ui";
    words.textContent = "COPY CONTROL";
    const hidden = [...document.querySelectorAll("#code span")].find(
      (span) => span.textContent === "HIDDEN",
    );
    hidden!.after(words);
  });

  const preview = page.locator(PREVIEW);
  const parts = preview.locator(".lf-preview-detail");
  for (const [link, expectedName, said] of [
    ["#to-closed", "Method", null],
    ["#to-held", null, "Intro More"],
    ["#to-spans", null, "Before After"],
    ["#to-titled", "Public", "Body words."],
    ["#to-skipped", null, "Shown words."],
    ["#to-shown", null, "Plain Shown words."],
    ["#to-contents", null, "Boxed words."],
    ["#to-untitled", null, "Visible body."],
    ["#to-code", null, "one two three four…"],
    ["#to-broken", null, "first second"],
    ["#to-skipping", null, "Shown words."],
    ["#to-folded", "Folded title", "Folded body."],
    ["#to-far", null, "Far words."],
    ["#to-joined", null, "const value = 1;"],
  ] as const) {
    await page.mouse.move(0, 0);
    await dwelt(page);
    await expect(preview).toBeHidden();
    await page.locator(link).hover();
    await dwelt(page);
    await expect(preview).toBeVisible();
    if (expectedName) {
      await expect(preview.locator(".lf-preview-word")).toHaveText(expectedName);
    }
    if (said) {
      const text = (await parts.allInnerTexts()).join(" ").replace(/\s+/g, " ").trim();
      expect(text, link).toBe(said);
    } else {
      await expect(parts).toHaveCount(0);
    }
    const words = new Set((await preview.innerText()).split(/\s+/));
    for (const secret of ["SECRET", "HIDDEN", "CONTROL"]) {
      expect(words.has(secret), `${link} leaked ${secret}`).toBe(false);
    }
  }
});

test("a thread's words where something else takes the pointer preview that", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Takers",
      '<p id="inside">Read <a id="holder" href="#destination">the plan for the ' +
        "small cohort today</a> first.</p>" +
        '<p id="equal">Then <a id="whole" href="#destination">the whole link</a>' +
        " again.</p>" +
        '<p id="titled-block"><button id="titled" type="button" ' +
        'title="Inspect the rollout">Inspect the small group</button></p>' +
        '<p id="glossed">Roll out behind <lf-gloss id="gloss">a gate<span ' +
        "popover>Check every gate before expanding.</span></lf-gloss> today.</p>" +
        '<p id="prose">Plain prose with marked words in it.</p>' +
        "<p>More words.</p>".repeat(6) +
        '<section id="destination"><h2>Destination details</h2>' +
        "<p>The second stage starts once the cohort remains healthy.</p></section>",
    ),
  );
  for (const anchor of [
    { element: "inside", quote: "small cohort" },
    { element: "equal", quote: "the whole link" },
    { element: "titled-block", quote: "small group" },
    { element: "glossed", quote: "a gate" },
    { element: "prose", quote: "marked words" },
  ]) {
    await appendComment(served, `On ${anchor.element}`, { anchor });
  }
  await page.clock.install();
  await openPage(page, served.url);

  const readings = {
    inside: await readsHoverWord(page, "#holder", "cohort"),
    equal: await readsHoverWord(page, "#whole", "whole"),
    titled: await readsHoverWord(page, "#titled", "small"),
    gloss: await readsHoverWord(page, "#gloss", "gate"),
    prose: null as string | null,
  };
  // The gloss's own card is what pointing at it reads.
  const explained = await page
    .locator("#gloss > .lf-gloss-popover:popover-open")
    .allInnerTexts();
  readings.prose = await readsHoverWord(page, "#prose", "marked");
  expect(readings).toEqual({
    inside: "Destination details",
    equal: "Destination details",
    titled: "Inspect the rollout",
    gloss: null,
    prose: "On prose",
  });
  expect(explained).toEqual(["Check every gate before expanding."]);
});

test("a thread's words in a widget preview it unless the widget draws them", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Widget words", WIDGET_WORDS));
  for (const anchor of [
    { element: "code", quote: "marked_code" },
    { element: "o1", quote: "small cohort" },
    { element: "o2", quote: "trim the list" },
    { element: "old", quote: "every feeder" },
    { element: "pg-words", quote: "candidate banner" },
  ]) {
    await appendComment(served, `On ${anchor.element}`, { anchor });
  }
  await page.clock.install();
  await openPage(page, served.url);
  await rendered(page);

  expect({
    code: await readsHoverWord(page, "#code .lf-code-source", "marked_code"),
    chip: await readsHoverWord(page, "#o1", "cohort"),
    link: await readsHoverWord(page, "#o2-link", "trim"),
    old: await readsHoverWord(page, "#old", "feeder"),
    preview: await readsHoverWord(page, "#pg-words", "banner"),
  }).toEqual({
    code: null,
    chip: "On o1",
    link: "Destination details",
    old: "On old",
    preview: "On pg-words",
  });
});

test("a message's parts follow its accepted edit", async ({ page, serve }) => {
  const served = await serve(PANEL_PAGE);
  const thread = await appendComment(
    served,
    "## Original heading\n\nWords after the heading.",
  );
  await openPage(page, served.url);
  const view = await openPanelThread(page, thread);
  const part = () =>
    controlsPreviews.call("partOverWords", page, "body", "Words after the heading");

  await expect(view.locator("h2")).toHaveText("Original heading");
  expect(await part()).toBe("Original heading");

  await view.locator(".lf-msg-text").dblclick();
  await expect(view.locator(".lf-msg-editor leaf-text")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("### Changed heading");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("Words after the heading.");
  await page.keyboard.press("Enter");
  await expect(view.locator(".lf-msg-editor")).toHaveCount(0);
  await expect(view.locator(".lf-edited")).toHaveText("edited");
  await told(page);
  await expect(view.locator("h3")).toHaveText("Changed heading");
  expect(await part()).toBe("Changed heading");
});

test("a control previews its word and every key that presses it", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const thread = await appendComment(served, "Could the mobile cohort wait a week?");
  await page.clock.install();
  await openPage(page, served.url);
  const view = await openPanelThread(page, thread);
  const resolve = page.locator(".lf-fp-thread-controls .lf-resolve");
  const reply = textField(page, {
    name: "Reply to Could the mobile cohort wait a week?",
  });
  const preview = page.locator(PREVIEW);
  await expect(resolve).toBeVisible();
  expect(
    await resolve.getAttribute("title"),
    "the browser's tooltip would show too",
  ).toBeNull();
  await expect(reply).toBeFocused();
  await rendered(page);

  const readBoxes = () =>
    page.evaluate(() =>
      [
        ...document.querySelectorAll(
          ".lf-fp-view[data-lf-route=thread] *, .lf-fp-row *",
        ),
      ]
        .filter((node) => node.checkVisibility() && !node.closest(".lf-preview"))
        .map((node) => {
          const box = node.getBoundingClientRect();
          return [box.x, box.y, box.width, box.height].map(Math.round).join(",");
        }),
    );
  const before = await readBoxes();

  await resolve.hover();
  await dwelt(page);
  await expect(preview).toBeVisible();
  await expect(preview.locator(".lf-preview-word")).toHaveText("Resolve thread");
  await expect(preview.locator("kbd.lf-key-badge")).toHaveCount(0);
  expect(
    ((await resolve.getAttribute("aria-keyshortcuts")) ?? "").split(/\s+/),
  ).not.toContain("r");
  await rendered(page);
  expect(await readBoxes(), "showing the preview moved the thread").toEqual(before);

  await page.mouse.move(0, 0);
  await dwelt(page);
  await expect(preview).toBeHidden();

  // Out of the reply, on the thread, `r` presses Resolve, and the preview says so.
  await page.keyboard.press("Escape");
  await expect(reply).not.toBeFocused();
  await expect(view).toBeVisible();
  await resolve.hover();
  await dwelt(page);
  await expect(preview.locator("kbd.lf-key-badge")).toHaveText(["r"]);
  expect(
    ((await resolve.getAttribute("aria-keyshortcuts")) ?? "").split(/\s+/),
  ).toContain("r");

  const tip = (await preview.boundingBox())!;
  // The pointer onto the preview keeps it, and reads it there (WCAG 1.4.13).
  await page.mouse.move(tip.x + tip.width / 2, tip.y + tip.height / 2);
  await dwelt(page);
  expect(
    await preview.isVisible(),
    "the pointer moving onto the preview put it away",
  ).toBe(true);
  await expect(preview.locator(".lf-preview-word")).toHaveText("Resolve thread");

  const close = page.locator(".lf-fp-head .lf-fp-close");
  await close.hover();
  await dwelt(page);
  await expect(preview.locator(".lf-preview-word")).toHaveText(
    (await close.getAttribute("aria-label"))!,
  );
  await page.mouse.move(0, 0);
  await dwelt(page);
  await expect(preview).toBeHidden();

  // The keyboard's focus reads it at once, and Escape hides it.
  await tabOnto(resolve);
  await expect(preview.locator("kbd.lf-key-badge")).toHaveText(["r"]);
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(resolve).toBeFocused();
  await expect(view).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(view).toBeHidden();
});

test("a passage entered by bold words lets the link and gloss in it preview", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Rollout",
      '<p id="marked"><strong id="lead">The rollout starts with</strong> ' +
        '<a id="linked" href="#destination">a small cohort</a> and uses ' +
        '<lf-gloss id="gloss">a gate<span popover>Check every gate before ' +
        "expanding.</span></lf-gloss> before expanding.</p>" +
        '<p id="partial">This section keeps <a id="partial-link" ' +
        'href="#destination">the first group and the remaining group</a> ' +
        "together.</p>" +
        "<p>More words.</p>".repeat(6) +
        '<section id="destination"><h2>Destination details</h2>' +
        "<p>The second stage starts once the cohort remains healthy.</p></section>",
    ),
  );
  for (const [text, element, quote] of [
    [
      "Should we expand this rollout?",
      "marked",
      "The rollout starts with a small cohort and uses a gate",
    ],
    ["Check the first group only.", "partial", "This section keeps the first"],
  ] as const)
    await appendComment(served, text, { anchor: { element, quote } });
  await page.clock.install();
  await openPage(page, served.url);
  const word = page.locator(PREVIEW).locator(".lf-preview-word");
  await rendered(page);

  const onto = async (selector: string, words: string) => {
    const at = await wordPoint(page.locator(selector), words);
    await page.mouse.move(at.x, at.y, { steps: 3 });
    await dwelt(page);
  };

  await page.mouse.move(2, 2);
  await onto("#lead", "rollout");
  await expect(word).toHaveText("Should we expand this rollout?");
  await onto("#linked", "cohort");
  await expect(word).toHaveText("Destination details");
  await onto("#gloss", "gate");
  await expect(word).toHaveCount(0);
  await expect(page.locator("#gloss > .lf-gloss-popover")).toBeVisible();
  await onto("#lead", "rollout");
  await expect(word).toHaveText("Should we expand this rollout?");

  // The card under the first line covers the next one, so it goes first.
  await page.mouse.move(2, 2);
  await dwelt(page);
  await expect(word).toHaveCount(0);
  await onto("#partial-link", "first");
  await expect(word).toHaveText("Destination details");
  await onto("#partial", "section");
  await expect(word).toHaveText("Check the first group only.");
  await onto("#partial-link", "first");
  await expect(word).toHaveText("Destination details");
});

const INLINE_IMAGE_SVG = solidSvg(400, 300, "rgb(200, 210, 220)");
const INLINE_IMAGE_PATH = mediaPath(INLINE_IMAGE_SVG);

for (const theme of ["reading", "ui"] as const) {
  test(`echoed inline markup matches authored styling across surfaces (${theme})`, async ({
    page,
    serve,
  }) => {
    const body = `
      <h1>Inline markup audit</h1>
      <lf-toc id="toc" open></lf-toc>
      <section id="sec-render">
        <h2>What <code>page check --render</code> shows</h2>
        <figure id="fig-render">
          <img id="img-render" src="${INLINE_IMAGE_PATH}" alt="Render output">
          <figcaption>1280×720 (what <code>page check --render</code> shows — fits)</figcaption>
        </figure>
        <p>
          Jump to <a id="to-fig" href="#fig-render">the figure</a>, read
          <lf-gloss id="gloss-render"><code>--render</code><span popover>Runs <code>page check --render</code> in Chromium.</span></lf-gloss>,
          or check x<sup id="prose-sup">2</sup>.
        </p>
        <lf-options id="opt-render" settled>
          <lf-option id="opt-a" selected>Use <code>page check --render</code></lf-option>
          <lf-option id="opt-b">Skip render</lf-option>
        </lf-options>
        <lf-group id="q-build">
          <h3>Use <code>page check --render</code>?</h3>
          <lf-options id="opt-open">
            <lf-option id="opt-run">Run <code>page check --render</code></lf-option>
            <lf-option id="opt-skip">Skip</lf-option>
          </lf-options>
        </lf-group>
        <lf-activity id="act"></lf-activity>
      </section>
    `;
    const served = await serve(leafPage("Inline markup", body), {
      files: { [INLINE_IMAGE_PATH.slice(1)]: INLINE_IMAGE_SVG },
      packages: ["default", theme],
      reading: theme === "reading",
    });
    const threadId = await appendComment(
      served,
      "Why does `page check --render` differ?",
      {
        anchor: { element: "fig-render" },
      },
    );
    const passageThreadId = await appendComment(served, "Quoted inline code", {
      anchor: {
        element: "fig-render",
        quote: "what page check --render shows",
      },
    });
    await page.clock.install();
    await openPage(page, served.url);

    /** A code span's face. Leaf's boxes have a paper of their own, so its ground is read
     *  against the chip color where it stands. */
    const faceOf = (code: Locator) =>
      code.first().evaluate((el) => {
        const style = getComputedStyle(el);
        const probe = el.parentElement!.appendChild(document.createElement("span"));
        probe.style.backgroundColor = "var(--lf-chip)";
        const chip = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return [
          el.textContent,
          style.fontFamily,
          style.backgroundColor === chip ? "--lf-chip" : style.backgroundColor,
          style.padding,
          style.borderRadius,
        ];
      });
    const authored = await faceOf(page.locator("#fig-render figcaption code"));
    expect(authored[0]).toBe("page check --render");
    expect(authored[1]!.toLowerCase()).toContain("mono");
    expect(authored[2]).toBe("--lf-chip");
    /** The echo `within` draws wears the authored code's face. */
    const echoes = (within: Locator) =>
      expect.poll(() => faceOf(within.locator(".lf-phrasing code"))).toEqual(authored);

    // Contents outline and a settled question's answer.
    await echoes(page.locator('#toc a[href="#sec-render"]'));
    await echoes(page.locator("#opt-render .lf-settled"));

    // The image viewer's caption and its details.
    await page.locator("#img-render").click();
    const viewer = page.getByRole("dialog", { name: "Image viewer" });
    await echoes(viewer.locator(".lf-media-viewer-caption"));
    await viewer.getByRole("button", { name: "Image details" }).click();
    await echoes(viewer.locator(".lf-media-viewer-details-caption"));
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(viewer).toBeHidden();

    // A link's preview, and a gloss's card, which shows the author's own markup.
    await page.locator("#to-fig").hover();
    await dwelt(page);
    await echoes(page.locator(PREVIEW));
    await putPreviewAway(page);
    await page.locator("#gloss-render").hover();
    await dwelt(page);
    await expect
      .poll(() => faceOf(page.locator("#gloss-render > .lf-gloss-popover code")))
      .toEqual(authored);
    await page.keyboard.press("Escape");
    await expect(page.locator("#gloss-render > .lf-gloss-popover")).toBeHidden();

    // A thread's row, its heading, and the passage it quotes.
    await echoes(await threadRow(page, threadId));
    await echoes((await openPanelThread(page, threadId)).locator(".lf-quote-label"));
    await echoes(
      (await openPanelThread(page, passageThreadId)).locator(".lf-thread-quote"),
    );

    // A question's prompt; the answer given is the plain words its press logged.
    await page.locator(".lf-fp-exit").click();
    const card = (await openQuestions(page)).locator('[data-lf-key="widget:opt-open"]');
    await echoes(card.locator(".lf-fp-work-name"));
    await page.locator("#opt-open .lf-pick").first().dispatchEvent("click");
    await expect(card.locator(".lf-fp-said")).toHaveText(
      "Answered: Run page check --render",
    );
    await page.locator(".lf-fp-exit").click();

    // The activity feed.
    await page.locator("#act .lf-activity-toggle").click();
    await echoes(page.locator("#act .lf-activity-target"));

    // Authored prose `<sup>` keeps normal line-height (`sub, sup { line-height: 0 }` stays scoped to `.lf-phrasing`).
    expect(
      await page.evaluate(
        () => getComputedStyle(document.querySelector("#prose-sup")!).lineHeight,
      ),
    ).not.toBe("0px");
  });
}
