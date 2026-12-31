/** Glosses: the widget that explains a phrase in place. */
import type * as Focus from "../../../in_page/focus.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import { boxOf, commentOn } from "../../harness/actions.ts";
import {
  dwelt,
  expectNear,
  openPage,
  PREVIEW,
  select,
  wordPoint,
} from "../../harness/waits.ts";

test.use({ watchShifts: false });

const focus = inPage<typeof Focus>("tests/in_page/focus.js");

// Enough reading to stand a gloss out of the window, below or above it.
const GLOSS_FILLER = Array.from(
  { length: 60 },
  (_, n) => `<p>Reading context ${n}.</p>`,
).join("");

test("another auto popover can dismiss a gloss before its open is reported", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Gloss beside another popover",
      '<h1>Rollout</h1><p><lf-gloss id="term">cohort' +
        "<span popover>A group of users.</span></lf-gloss></p>" +
        '<div id="other" popover>Rollout options</div>',
    ),
  );
  await openPage(page, served.url);

  const card = page.locator("#term [popover]");
  const mark = page.getByRole("button", { name: "Explain “cohort”" });
  await expect(mark).toHaveAttribute("aria-expanded", "false");

  await card.evaluate(async (el: HTMLElement) => {
    const toggled = new Promise<void>((resolve) => {
      el.addEventListener("toggle", () => resolve(), { once: true });
    });
    el.showPopover();
    const other = document.querySelector<HTMLElement>("#other");
    if (!other) throw new Error("missing #other");
    other.showPopover();
    await toggled;
  });

  const openIds = await page
    .locator(":popover-open")
    .evaluateAll((popovers) => popovers.map((popover) => popover.id));
  expect(openIds).toEqual(["other"]);
  await expect(mark).toHaveAttribute("aria-expanded", "false");

  await card.evaluate((el: HTMLElement) => el.showPopover());
  await expect(mark).toHaveAttribute("aria-expanded", "true");

  await card.evaluate((el: HTMLElement) => {
    el.hidePopover();
    const button = el.closest("lf-gloss")?.querySelector("button");
    if (!button) throw new Error("missing gloss toggle button");
    button.click();
  });
  await expect(card).toBeVisible();
  await expect(mark).toHaveAttribute("aria-expanded", "true");
});

test("a nested platform control does not pin its gloss", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "gloss control",
      "<h1>Term</h1><p><lf-gloss>" +
        'term <span role="button" tabindex="0">work it</span>' +
        "<span popover>An explanation.</span></lf-gloss></p>",
    ),
  );
  await openPage(page, served.url);

  const control = page.getByRole("button", { name: "work it", exact: true });
  const bubble = page.getByRole("note");
  await control.hover();
  await expect(bubble).toHaveText("An explanation.");
  await control.click();
  await page.mouse.move(0, 0);
  await focus.call("releaseFocus", page);
  await expect(bubble).toBeHidden();
});

test("a closed gloss's explanation is no part of its sentence", async ({
  page,
  serve,
}) => {
  const sentence = "static analysis of the orchestration file";
  const served = await serve(
    leafPage(
      "gloss sentence",
      '<h1>Call view</h1><p id="intro">The call view is a scoped <lf-gloss>static ' +
        "analysis<span popover>CallDiff is syntax-derived. Runtime scheduling can add " +
        "edges the static tree cannot see.</span></lf-gloss> of the orchestration " +
        "file. Its source coordinates open lines in the patch.</p>",
    ),
  );
  await openPage(page, served.url);

  await page.keyboard.press("/");
  const search = page.getByRole("searchbox", { name: "Search page text" });
  const status = page.locator(".lf-page-search-status");
  await search.fill(sentence);
  await expect(status).toHaveText("1 of 1");
  await search.fill("runtime scheduling");
  await expect(status).toHaveText("0 of 0");
  await search.press("Escape");
  await expect(status).toBeHidden();

  const intro = page.locator("#intro");
  const start = await wordPoint(intro, "static");
  const end = await wordPoint(intro, "file");
  await select(page, [start.x, start.y], [end.x, end.y]);
  await page.locator(".lf-response-control").click();
  await expect(page.locator("#lf-anchored-comment-box-quote")).toHaveText(
    new RegExp(`^“${sentence}\\.?”$`),
  );
});

test(
  "an open card leaves the window with its phrase",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "gloss scrolled away",
        `
<h1>Rollout</h1>${GLOSS_FILLER}
<p>Start with a <lf-gloss id="gloss-path">walking skeleton<span popover>A thin,
end-to-end path through the real system.</span></lf-gloss>.</p>${GLOSS_FILLER}
`,
      ),
    );
    await openPage(page, served.url);

    const phrase = page.locator("#gloss-path");
    await phrase.scrollIntoViewIfNeeded();
    await phrase.click({ position: { x: 20, y: 8 } });
    const mark = page.getByRole("button", { name: "Explain “walking skeleton”" });
    await expect(mark).toHaveAttribute("aria-expanded", "true");

    // Retain the card handle across the scroll loop so a replaced card fails.
    const held = await page.locator("#gloss-path [popover]").elementHandle();
    try {
      // Whether the card takes a press in the window: a card hidden by its anchor's
      // visibility takes none in every engine, though Chromium's computed `visibility`
      // does not report it.
      const waitCardDrawn = async (expected: boolean) => {
        const handle = await page.waitForFunction(
          ({ card, drawn }) => {
            const box = card.getBoundingClientRect();
            const left = Math.max(box.left, 0);
            const right = Math.min(box.right, window.innerWidth);
            const top = Math.max(box.top, 0);
            const bottom = Math.min(box.bottom, window.innerHeight);
            const visible =
              left < right &&
              top < bottom &&
              document
                .elementsFromPoint((left + right) / 2, (top + bottom) / 2)
                .some((hit) => card.contains(hit));
            return visible === drawn;
          },
          { card: held, drawn: expected },
        );
        await handle.dispose();
      };

      await waitCardDrawn(true);

      // Past the phrase, so it stands above the window, then back before it, so it stands below.
      for (const away of [2000, -2000]) {
        await page.mouse.move(5, 300);
        await page.mouse.wheel(0, away);
        await expect(phrase).not.toBeInViewport();
        await waitCardDrawn(false);
        await page.mouse.wheel(0, -away);
        await expect(phrase).toBeInViewport();
        await waitCardDrawn(true);
        const apart = await phrase.evaluate((pEl, cEl) => {
          const p = pEl.getBoundingClientRect();
          const c = cEl.getBoundingClientRect();
          return Math.min(Math.abs(c.top - p.bottom), Math.abs(p.top - c.bottom));
        }, held);
        expect(apart, `the card stands ${apart}px from its phrase`).toBeLessThan(16);
      }
    } finally {
      await held.dispose();
    }
    await expect(mark).toHaveAttribute("aria-expanded", "true");
  },
);

test("a card longer than the window scrolls to its last words", async ({
  page,
  serve,
}) => {
  const repeated = "A thin, end-to-end path through the real system. ".repeat(40);
  const served = await serve(
    leafPage(
      "long gloss",
      `
<h1>Rollout</h1>
<p>Start with a <lf-gloss id="long">walking skeleton<span popover>${repeated}
<strong>The last words.</strong></span></lf-gloss>.</p>
`,
    ),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await openPage(page, served.url);

  await page.locator("#long").click({ position: { x: 20, y: 8 } });
  const card = page.locator("#long [popover]");
  await expect(card).toBeVisible();
  const box = await card.boundingBox();
  expect(box).not.toBeNull();
  if (box) {
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
  }
  const last = card.getByText("The last words.");
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 1 });
});

/** The width `el`'s words take: a `display: contents` span has no box of its own. */
const textWidth = (el: Element) => {
  const words = document.createRange();
  words.selectNodeContents(el);
  return words.getBoundingClientRect().width;
};

test("a gloss opens at its phrase for pointer, keyboard, and touch", async ({
  browser,
  browserName,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "gloss",
      `
<h1>Rollout</h1>
<p style="margin-top: 110vh; text-align: right">
  Start with a
  <lf-gloss id="gloss-path"
    >walking skeleton<span popover>A thin, end-to-end path through the real system.</span></lf-gloss
  >.
</p>
`,
    ),
  );
  await page.clock.install();
  await openPage(page, served.url);

  const gloss = page.locator("#gloss-path");
  const mark = gloss.getByRole("button", { name: "Explain “walking skeleton”" });
  const bubble = page.locator("#gloss-path > .lf-gloss-popover");

  const phrase = gloss.locator(':scope > [data-lf-authored="text"]');
  const words = "A thin, end-to-end path through the real system.";

  await expect(bubble).toBeHidden();
  // An accent underline is the phrase's only mark: its button draws nothing and takes
  // no room.
  await expect(gloss).toHaveCSS("cursor", "help");
  await expect(gloss.locator(".lf-gloss-mark")).toHaveCSS("opacity", "0");
  expectNear((await boxOf(gloss)).width, await phrase.evaluate(textWidth), 1);
  const [underline, accent] = await gloss.evaluate((el) => {
    const drawn = getComputedStyle(el).textDecorationColor;
    el.style.color = "var(--lf-accent)";
    const token = getComputedStyle(el).color;
    el.style.color = "";
    return [drawn, token];
  });
  expect(underline).toBe(accent);

  expect(
    await mark.evaluate(
      (button) =>
        (button as HTMLElement & { ariaDescribedByElements?: Element[] | null })
          .ariaDescribedByElements?.[0] ===
        button.closest("lf-gloss")?.querySelector(":scope > .lf-gloss-popover"),
    ),
  ).toBe(true);

  // Resting the pointer opens the page's own card, the one drawing of the explanation,
  // and no tooltip beside it.
  await gloss.hover();
  await dwelt(page);
  await expect(bubble).toBeVisible();
  await expect(bubble).toHaveText(words);
  await expect(page.locator(PREVIEW)).toHaveCount(0);
  await expect(bubble).toBeInViewport({ ratio: 1 });
  const [phraseBox, cardBox] = [await boxOf(gloss), await boxOf(bubble)];
  expect(cardBox.y).toBeGreaterThanOrEqual(phraseBox.y + phraseBox.height);

  // The pointer can move from the phrase onto its explanation, which stays (WCAG
  // 1.4.13), and leaving both puts it away.
  await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2, {
    steps: 40,
  });
  // Past the wait after which leaving the phrase alone would put it away.
  await dwelt(page);
  await expect(bubble).toBeVisible();
  await page.mouse.move(0, 0);
  await dwelt(page);
  await expect(bubble).toBeHidden();
  await gloss.hover();
  await dwelt(page);
  await expect(bubble).toBeVisible();
  // WCAG's hover-content route: Escape dismisses it without the pointer moving or
  // focus going to a control the user never used.
  await page.keyboard.press("Escape");
  await expect(bubble).toBeHidden();

  // A press pins the card, which then stays as the pointer leaves. Auto popovers
  // light-dismiss on a press outside the card. The phrase is outside the card too, so
  // the click that pins must reconcile the browser's just-closed popover with the
  // widget state before the pointer leaves.
  await gloss.click({ position: { x: 20, y: 8 } });
  await page.mouse.move(0, 0);
  await dwelt(page);
  await expect(bubble).toBeVisible();
  await expect(bubble).toHaveText(words);
  await expect(bubble).toBeInViewport({ ratio: 1 });
  await gloss.click({ position: { x: 20, y: 8 } });
  await expect(bubble).toBeHidden();
  await expect(mark).toHaveAttribute("aria-expanded", "false");
  await gloss.click({ position: { x: 20, y: 8 } });
  await expect(bubble).toBeVisible();
  await page.locator("h1").click();
  await expect(bubble).toBeHidden();

  // A press on a card the pointer opened pins it rather than putting it away.
  await gloss.hover();
  await dwelt(page);
  await expect(bubble).toBeVisible();
  await gloss.click({ position: { x: 20, y: 8 } });
  await page.mouse.move(0, 0);
  await dwelt(page);
  await expect(bubble).toBeVisible();
  await expect(mark).toHaveAttribute("aria-expanded", "true");
  await page.locator("h1").click();
  await expect(bubble).toBeHidden();

  await page.mouse.move(0, 0);
  await focus.call("releaseFocus", page);
  await page.keyboard.press("Tab");
  await expect(mark).toBeFocused();
  await expect(bubble).toHaveText(words);
  await expect(bubble).toBeVisible();
  await expect(gloss).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Escape");
  await expect(bubble).toBeHidden();

  // Enter pins the card while the phrase's words stand selected: a press from the
  // keyboard ends no selection, so the selected words don't refuse it.
  await phrase.evaluate((el) => getSelection()!.selectAllChildren(el));
  await expect(mark).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(bubble).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(bubble).toBeHidden();

  await expect(phrase).toHaveText("walking skeleton");
  await page.close();

  // Playwright's Firefox tap on words a widget draws in a `display: contents` span
  // gives no click, where a real touch in Firefox does (#10214).
  if (browserName === "chromium") {
    const context = await browser.newContext({
      viewport: { width: 420, height: 900 },
      hasTouch: true,
    });
    const touch = await openPage(await context.newPage(), served.url);
    const touchGloss = touch.locator("#gloss-path");
    const touchBubble = touchGloss.locator(":scope > .lf-gloss-popover");
    await touchGloss.tap({ position: { x: 20, y: 8 } });
    await expect(touchBubble).toBeVisible();
    const pop = await boxOf(touchBubble);
    expect(pop.x, JSON.stringify(pop)).toBeGreaterThanOrEqual(11);
    expect(pop.x + pop.width, JSON.stringify(pop)).toBeLessThanOrEqual(409);
    await touchGloss.tap({ position: { x: 20, y: 8 } });
    await expect(touchBubble).toBeHidden();
    await touchGloss.tap({ position: { x: 20, y: 8 } });
    await expect(touchBubble).toBeVisible();
    await touch.locator("h1").tap();
    await expect(touchBubble).toBeHidden();
  }
});

test("a gloss opens at its phrase once a thread on it has been open", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Rollout",
      '<h1>Rollout</h1><p>Start with a <lf-gloss id="term">cohort' +
        "<span popover>A group of users.</span></lf-gloss>.</p>",
    ),
    { events: [commentOn("term")] },
  );
  await openPage(page, served.url);
  await page.keyboard.press("t");
  const thread = page.locator(".lf-page-thread");
  await expect(thread).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(thread).toBeHidden();

  const gloss = page.locator("#term");
  await gloss.click();
  const card = page.locator("#term > .lf-gloss-popover");
  await expect(card).toBeVisible();
  const [phrase, box] = [await boxOf(gloss), await boxOf(card)];
  // Below the phrase by the gap between them, and centered on it.
  expectNear(box.y, phrase.y + phrase.height, 12);
  expectNear(box.x + box.width / 2, phrase.x + phrase.width / 2, 2);
});
