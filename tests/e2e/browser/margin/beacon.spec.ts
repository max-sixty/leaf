/** Where the comment box the user's keys type into stands, once a scroll carries it
 *  out of the window. */
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, resized, scrollSettled } from "../../harness/waits.ts";

const PAGE = leafPage(
  "Beacon",
  `<h1 id="title">Beacon</h1>
<p id="early">The early paragraph, with a thread on it.</p>
<div style="height: 250vh"></div>
<p id="end">The end.</p>`,
);
const BEACON = ".lf-writing-beacon";

test(
  "a comment box holding the caret off the window shows a beacon toward it",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(PAGE);
    await served.postEvent({
      kind: "comment",
      revision: 1,
      text: "Why here?",
      anchor: { element: "early" },
    });
    await openPage(page, served.url);
    await resized(page, 1440, 800);

    await page.locator('[data-lf-margin-for="early"] .lf-margin-marker').click();
    const card = page.locator(".lf-margin-preview");
    const reply = card.locator("leaf-text");
    await expect(reply).toBeFocused();
    const beacon = page.locator(BEACON);
    await expect(beacon).toBeHidden();

    await page.mouse.move(700, 400);
    await page.mouse.wheel(0, 1600);
    await scrollSettled(page);
    await expect(card).not.toBeInViewport();
    await expect(beacon).toBeVisible();
    await expect(beacon).toHaveAttribute("data-lf-towards", "up");

    const box = await beacon.boundingBox();
    const column = await card.boundingBox();
    expect(box).not.toBeNull();
    expect(column).not.toBeNull();
    if (box && column) {
      expect(box.y, JSON.stringify(box)).toBeGreaterThanOrEqual(0);
      expect(box.y, JSON.stringify(box)).toBeLessThanOrEqual(12);
      expect(box.x, JSON.stringify({ box, column })).toBeGreaterThanOrEqual(
        column.x - 1,
      );
      expect(box.x, JSON.stringify({ box, column })).toBeLessThanOrEqual(column.x + 1);
    }

    await beacon.click();
    await scrollSettled(page);
    await expect(card).toBeInViewport();
    await expect(reply).toBeFocused();
    await expect(beacon).toBeHidden();

    await page.keyboard.press("Escape");
    await expect(card.locator(".lf-page-thread")).toBeFocused();
    await page.mouse.wheel(0, 1600);
    await scrollSettled(page);
    await expect(card).not.toBeInViewport();
    await expect(beacon).toBeHidden();
  },
);

test(
  "the beacon stands once the comment box's field leaves the window",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(PAGE);
    await openPage(page, served.url);
    await resized(page, 1440, 800);

    await page
      .locator("#early")
      .click({ modifiers: ["Alt"], position: { x: 40, y: 8 } });
    await expect(page.locator(".lf-response-control")).toBeFocused();
    const beacon = page.locator(BEACON);
    await expect(beacon).toBeHidden();

    // The box waits at the window's top while its paragraph is in sight
    // (annotations/annotation-overlay/floating.js), so a scroll first carries the paragraph out,
    // then the field after it.
    const field = page.locator(".lf-anchored-comment-box .lf-compose-field");
    const early = page.locator("#early");
    await page.mouse.move(700, 400);
    const earlyBox = await early.boundingBox();
    if (!earlyBox) throw new Error("missing #early bounding box");
    await page.mouse.wheel(0, earlyBox.y + earlyBox.height + 1);
    await expect(early).not.toBeInViewport();
    await scrollSettled(page);

    const fieldBox = await field.boundingBox();
    if (!fieldBox) throw new Error("missing .lf-compose-field bounding box");
    await page.mouse.wheel(0, fieldBox.y + fieldBox.height + 2);
    await expect(field).not.toBeInViewport();
    await scrollSettled(page);

    const bar = await page.locator(".lf-anchored-comment-box").boundingBox();
    expect(bar).not.toBeNull();
    if (bar) {
      expect(bar.y + bar.height, JSON.stringify(bar)).toBeGreaterThan(0);
    }
    await expect(beacon).toBeVisible();
    await expect(beacon).toHaveAttribute("data-lf-towards", "up");
  },
);
