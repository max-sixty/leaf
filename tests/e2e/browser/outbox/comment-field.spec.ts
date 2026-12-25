/** Where an open comment field stands, and the words it keeps as the page moves. */
import type { Page } from "playwright/test";
import { openThreads, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { SETTLED_PAGE } from "../../harness/pages.ts";
import { leafPage, LONG_PAGE } from "../../harness/serve.ts";
import {
  openPage,
  panelControl,
  panelSettled,
  paneScrollBehavior,
  rendered,
  resized,
  rootOverflow,
  scrollSettled,
  told,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";
import { pendingText } from "../drafts/helpers.ts";
import { expectNear } from "../margin/helpers.ts";
import { INLINE_PAGE } from "../navigation/helpers.ts";
import { expectPanelOffers } from "../projection/helpers.ts";
import { boxOf } from "../widgets/helpers.ts";

test.use({ watchShifts: false });

const BOX = ".lf-anchored-comment-box";
const DRAFT = ".lf-anchored-comment-box-draft";
const FIELD = ".lf-response-control";

/** Select all of `selector` and open the comment field on it. */
async function openField(page: Page, selector: string) {
  await page.locator(selector).scrollIntoViewIfNeeded();
  await page.locator(selector).click({ clickCount: 3 });
  await page.locator(FIELD).click();
  await expect(page.locator(DRAFT)).toBeVisible();
}

/** Whether any of the open comment box's own mark is on screen and not behind the box. */
const markShowsBesideBox = (page: Page) =>
  page.locator(BOX).evaluate((node) => {
    const box = node.getBoundingClientRect();
    const rects = [
      ...[...(CSS.highlights.get("lf-pending") ?? [])].flatMap((range) => [
        ...(range as Range).getClientRects(),
      ]),
      ...[...document.querySelectorAll("[data-lf-mark~=pending]")].map((el) =>
        el.getBoundingClientRect(),
      ),
    ];
    return rects.some(
      (r) =>
        r.right > 0 &&
        r.left < innerWidth &&
        r.bottom > 48 &&
        r.top < innerHeight &&
        !(
          r.left >= box.left &&
          r.right <= box.right &&
          r.top >= box.top &&
          r.bottom <= box.bottom
        ),
    );
  });

test("the anchored comment box never stands on its own mark", async ({
  page,
  serve,
}) => {
  // The mark alone names the passage the box is about. The box may cover a long passage's
  // tail, but not every rect at once.
  const filler = Array.from(
    { length: 30 },
    (_, i) => `<p id='f${i}'>Filler ${i}. ${"Words. ".repeat(20)}</p>`,
  ).join("\n");
  const served = await serve(SETTLED_PAGE.replace("</main>", `${filler}\n</main>`));
  await openPage(page, served.url);
  await page.locator(".lf-settled").click();
  const option = page.locator("#opt-strict");
  await expect(option).toBeVisible();
  // Near the window's head, and narrower than the 320px box and centred on it, which is
  // the geometry the box can swallow whole.
  await option.evaluate((el) =>
    document.scrollingElement!.scrollBy({
      top: el.getBoundingClientRect().top - 60,
      behavior: "instant",
    }),
  );
  await option.click({ clickCount: 3 });
  await page.locator(FIELD).click();
  await writeField(
    page.locator(`${DRAFT} leaf-text`),
    "what did the trial actually show?",
  );
  expect(await markShowsBesideBox(page), "the box covered its passage").toBe(true);

  await page.reload();
  await expect(page.locator(DRAFT)).toBeAttached();
  await expect.poll(() => pendingText(page)).not.toBe("");
  expect(
    await markShowsBesideBox(page),
    "the restored box came back on top of its own mark",
  ).toBe(true);
});

test("the comment field follows its passage out of view", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  await openField(page, "#p30");
  const tops = () =>
    page.evaluate((box) => {
      const top = (selector: string) =>
        document.querySelector(selector)!.getBoundingClientRect().top;
      return { box: top(box), passage: top("#p30") };
    }, BOX);
  const before = await tops();
  await page.evaluate(() => {
    document.scrollingElement!.scrollTop += 80;
  });
  await expect
    .poll(async () => {
      const now = await tops();
      return (
        now.passage < before.passage &&
        now.box - before.box === now.passage - before.passage
      );
    })
    .toBe(true);
  await page.evaluate(() => {
    document.scrollingElement!.scrollTop += 2 * innerHeight;
  });
  await expect(page.locator("#p30")).not.toBeInViewport();
  await rendered(page);
  await expect(page.locator(BOX)).toHaveAttribute("data-lf-plane", "page");
  await expect(page.locator(FIELD)).toBeFocused();
});

const PANED_LONG_PAGE = leafPage(
  "paned long",
  `<header><h1 id="t">Paned</h1></header>
<lf-pane id="reading" label="Reading"><div id="reading-body">${Array.from(
    { length: 60 },
    (_, i) => `<p id='p${i}'>Paragraph ${i}. ${"Filler. ".repeat(20)}</p>`,
  ).join("\n")}</div></lf-pane>`,
  { layout: "workspace" },
);

// The item field is the one at risk of retiring; the passage field rides the pane.
for (const [target, scroller] of [
  ["item", "page"],
  ["item", "pane"],
  ["passage", "pane"],
] as const) {
  test(`a comment field on ${target === "item" ? "an item" : "a passage"} scrolled away and back in a ${scroller} is still there`, async ({
    page,
    serve,
  }) => {
    const served = await serve(scroller === "page" ? LONG_PAGE : PANED_LONG_PAGE);
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    if (scroller === "pane")
      await paneScrollBehavior(page.locator("#reading"), "bounded");
    const paragraph = page.locator("#p30");
    if (target === "passage") await openField(page, "#p30");
    else {
      await paragraph.scrollIntoViewIfNeeded();
      await paragraph.click({ modifiers: ["Alt"] });
    }
    const field = page.locator(FIELD);
    await writeField(field, "Half a thought");
    await expect(field).toBeFocused();
    await rendered(page);
    const box = page.locator(BOX);
    const { width } = await boxOf(box);
    // Read against the target: the offset that brings it back is not this one once
    // anything above reflows, which scroll anchoring then absorbs.
    const beside = async () => (await boxOf(box)).y - (await boxOf(paragraph)).y;
    const at = await beside();
    const away = page.locator(scroller === "page" ? "html" : "#reading-body");
    const start = await away.evaluate((el) => el.scrollTop);
    await away.evaluate((el) => el.scrollBy({ top: 2000, behavior: "instant" }));
    await scrollSettled(page);
    await rendered(page);
    const gone = await boxOf(paragraph);
    expect(gone.y + gone.height).toBeLessThan(0);
    await expect(box).toBeVisible();
    await expect(box).toHaveAttribute("data-lf-plane", "page");
    const awayBox = await boxOf(box);
    expect(awayBox.y + awayBox.height).toBeLessThan(0);
    expectNear(awayBox.width, width, 1);
    await expect(field).toBeFocused();
    await expect(field).toHaveJSProperty("value", "Half a thought");

    await away.evaluate((el, top) => el.scrollTo({ top, behavior: "instant" }), start);
    await scrollSettled(page);
    await rendered(page);
    await expect(box).toBeVisible();
    await expect(field).toHaveJSProperty("value", "Half a thought");
    await expect(field).toBeFocused();
    expectNear(await beside(), at, 1);
    await page.keyboard.type(" more");
    await expect(field).toHaveJSProperty("value", "Half a thought more");
  });
}

test("the comment field stands in the margin beside the passage", async ({
  page,
  serve,
}) => {
  // Wide enough that the box and its gaps fit beside the column whatever the platform
  // spends on a scrollbar; at 1440 a 15px gutter decides it.
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  await resized(page, 1600, 900);
  await openField(page, "#p30");
  const touching = await page.locator(BOX).evaluate((node) => {
    const box = node.getBoundingClientRect();
    return [...document.querySelectorAll("main p, main h1")]
      .filter((el) => {
        if (!el.checkVisibility()) return false;
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let text = walk.nextNode(); text; text = walk.nextNode()) {
          const range = document.createRange();
          range.selectNodeContents(text);
          if (
            [...range.getClientRects()].some(
              (r) =>
                r.left < box.right &&
                box.left < r.right &&
                r.top < box.bottom &&
                box.top < r.bottom,
            )
          )
            return true;
        }
        return false;
      })
      .map((el) => el.id || el.tagName);
  });
  expect(touching, "the box stands on the page's own text").toEqual([]);
});

test("opening the panel stands down the field without losing its draft", async ({
  page,
  serve,
}) => {
  // Room for the field beside the passage, which opening the panel then changes.
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  await resized(page, 1600, 900);
  await openField(page, "#p30");
  const words = "held open across the panel opening";
  await writeField(page.locator(`${DRAFT} leaf-text`), words);
  await openThreads(page);
  await expect(page.locator(DRAFT)).toBeHidden();
  expect(await rootOverflow(page)).toBe(0);

  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);
  await page.locator("#p30").click({ clickCount: 3 });
  const field = page.locator(FIELD);
  await expect(field).toBeVisible();
  await expect(field).not.toBeFocused();
  await expect(field).toHaveJSProperty("value", words);
});

test("a draft that outlives its passage returns with that passage", async ({
  page,
  serve,
}) => {
  const served = await serve(INLINE_PAGE);
  await openPage(page, served.url);
  await openField(page, "#p");
  const words = "half-written when the version turned over";
  await writeField(page.locator(`${DRAFT} leaf-text`), words);
  const passage = (await page.locator("#p").innerText()).split(/\s+/).join(" ").trim();
  const quote = page.locator("#lf-anchored-comment-box-quote");
  const field = page.locator(FIELD);

  // A draft is mid-composition, so the page holds still and offers the version that
  // rewrites the passage out in the Leaf menu, which the user takes.
  const rewritten = INLINE_PAGE.replace(
    /<p id="p">.*?<\/p>/s,
    '<p id="p">Rewritten, with nothing left of the sentence the draft was about.</p>',
  );
  expect(rewritten).not.toBe(INLINE_PAGE);
  await served.publish(2, rewritten, "two");
  await told(page);
  await expectPanelOffers(page, "latest");
  await (await panelControl(page, "latest")).click();
  await waitForRevision(page, 2);
  await expect(page).not.toHaveURL(/\/versions\//);
  await waitUntilReady(page);
  await page.keyboard.press("t");
  await expect(page.locator(DRAFT)).toBeVisible();
  await expect(field).toHaveJSProperty("value", words);
  await expect(quote).toHaveText(`“${passage}”`);
  expect(await pendingText(page), "the page marked the rewritten passage").toBe("");

  await openPage(page, served.url);
  await page.locator("#p").click({ clickCount: 3 });
  await expect(quote).toHaveText(`“${passage}”`);
  await expect(field).toHaveJSProperty("value", words);
  // The words come back; the user's keyboard does not go with them.
  await expect(field).not.toBeFocused();
  expect(await quote.textContent()).toBe(`“${passage}”`);
});
