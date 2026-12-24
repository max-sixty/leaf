/** Glosses: the widget that explains a phrase in place. */
import type * as Focus from "../../../in_page/focus.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, select, wordPoint } from "../../harness/waits.ts";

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
  await expect(page.locator(".lf-preview .lf-preview-detail")).toHaveText(
    "An explanation.",
  );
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
