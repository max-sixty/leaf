/** A comment the user drew stands by the drawing: its box, and the card Send opens,
 *  level with the ink on a picture taller than the window, and the drawing's picture in
 *  the box's shelf clear of Leaf's own row. */
import type { Locator, Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, rendered, sending } from "../../harness/waits.ts";

test.use({ watchShifts: false });

const screen = (id: string, width: number) => {
  const drawn = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="1400"><rect width="100%" height="100%" fill="#dde"/></svg>`;
  return `<img id="${id}" alt="A screen of the app" src="data:image/svg+xml,${encodeURIComponent(drawn)}">`;
};
const PAGE = (width: number, pictures = 1) =>
  leafPage(
    "Screens",
    `<h1>Screens</h1><div style="display: flex; gap: 24px">${Array.from(
      { length: pictures },
      (_, n) => screen(`screen-${n}`, width),
    ).join("")}</div>${"<p>After the pictures.</p>".repeat(20)}`,
    { layout: null },
  );

const BOX = ".lf-anchored-comment-box .lf-compose-field";
const CARD = ".lf-margin-preview-card";
const INK = ".lf-drawing-mark";

/** Rings a spot of `picture`, brought to `at` in the window. */
async function ring(page: Page, picture: Locator, at: number, down = 0.6) {
  await picture.evaluate(
    (image, [line, part]) => {
      const box = image.getBoundingClientRect();
      scrollBy({
        top: box.top + box.height * part! - line!,
        behavior: "instant",
      });
    },
    [at, down],
  );
  await rendered(page);
  const box = (await picture.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height * down;
  await page.keyboard.down("Alt");
  await page.mouse.move(x - 50, y);
  await page.mouse.down();
  for (let turn = 1; turn <= 12; turn++) {
    const angle = (turn / 6) * Math.PI;
    await page.mouse.move(x - 50 * Math.cos(angle), y - 15 * Math.sin(angle));
  }
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await expect(page.locator(BOX)).toBeVisible();
  await rendered(page);
}

/** How far the surface stands from the ink, down and across; neither is a cover. */
async function apart(page: Page, surface: string) {
  const one = (await page.locator(surface).boundingBox())!;
  const ink = (await page.locator(INK).first().boundingBox())!;
  return {
    down: Math.max(one.y - ink.y - ink.height, ink.y - one.y - one.height),
    across: Math.max(one.x - ink.x - ink.width, ink.x - one.x - one.width),
  };
}

for (const { on, width, pictures, view, at } of [
  { on: "a tall phone picture", width: 390, pictures: 1, view: 1280, at: 400 },
  {
    on: "the first of two phone pictures",
    width: 390,
    pictures: 2,
    view: 1280,
    at: 400,
  },
  {
    on: "a picture as wide as the window",
    width: 900,
    pictures: 1,
    view: 1000,
    at: 400,
  },
  { on: "a picture on a phone", width: 390, pictures: 1, view: 390, at: 400 },
])
  test(
    `a comment drawn on ${on} stands by the ink`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      await page.setViewportSize({ width: view, height: 800 });
      await openPage(page, (await serve(PAGE(width, pictures))).url);
      await ring(page, page.locator("#screen-0"), at);

      const near = async (surface: string) => {
        const { down, across } = await apart(page, surface);
        expect(Math.max(down, across), "it covers the ink").toBeGreaterThan(0);
        expect(down, "it stands away from the ink").toBeLessThan(100);
      };
      await near(BOX);
      if (view < 640) return;
      await page.keyboard.type("These words are wrong");
      await sending(page, "the comment", () =>
        page.keyboard.press("ControlOrMeta+Enter"),
      );
      await expect(page.locator(CARD)).toBeVisible();
      await rendered(page);
      await near(CARD);
    },
  );

test("taking a stroke back leaves the box where it stands", async ({ page, serve }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openPage(page, (await serve(PAGE(390))).url);
  await ring(page, page.locator("#screen-0"), 400);
  const stood = await page.locator(BOX).boundingBox();
  await page.locator(".lf-compose-drawing-undo").click();
  await expect(page.locator(INK)).toHaveCount(0);
  await rendered(page);
  expect(await page.locator(BOX).boundingBox()).toEqual(stood);
});

test(
  "the box of a drawing low in the window shows its picture clear of Leaf's row",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openPage(page, (await serve(PAGE(390))).url);
    await ring(page, page.locator("#screen-0"), 720);
    const covered = await page
      .locator(".lf-anchored-comment-box .lf-compose-drawing canvas")
      .evaluate((canvas) => {
        const { left, top, right, bottom } = canvas.getBoundingClientRect();
        const item = canvas.closest(".lf-compose-drawing")!;
        return [
          [left + 4, top + 4],
          [right - 4, top + 4],
          [left + 4, bottom - 4],
          [right - 4, bottom - 4],
        ].filter(([x, y]) => !item.contains(document.elementFromPoint(x!, y!)));
      });
    expect(covered).toEqual([]);
  },
);
