/** Comments on what a finger holds that has no words under it, such as a picture or a
 *  chart's bar: the floating panel offers it, and the next press lets it go
 *  (runtime/annotations/composing/long-press.ts). Held words are selection-and-marks.spec.ts's. */
import fs from "node:fs";
import path from "node:path";
import type { Locator } from "playwright/test";
import { selectionField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { exampleMediaDir } from "../../harness/session.ts";
import { openPage, sending } from "../../harness/waits.ts";
import { holdingFinger } from "../controls/touch.ts";
import { COMMENT_BAR, COMMENT_FIELD } from "./helpers.ts";

const PICTURE = "051bee487bfb5d13.png";
const PAGE = leafPage(
  "Where the heat goes",
  `<h1 id="t">Where the heat goes</h1>
<lf-chart id="losses" data-height="200"><pre>{ariaLabel: "Watts lost", marks: [Plot.barX([{place: "loft", watts: 265}, {place: "floor", watts: 240}], {x: "watts", y: "place"})]}</pre></lf-chart>
<p><img id="plan" src="/media/${PICTURE}" alt="The floor plan" style="width: 100%; height: 180px"></p>
<p id="note">The loft has no insulation.</p>
<lf-timeline id="works" label="Works"><lf-lane label="Loft"><lf-event id="works-lay" at="0" end="4000" label="Lay wool"></lf-event></lf-lane></lf-timeline><div style="height: 1200px"></div>`,
);

const MEDIA = {
  files: {
    [`media/${PICTURE}`]: fs.readFileSync(path.join(exampleMediaDir(), PICTURE)),
  },
};
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const middleOf = async (target: Locator) => {
  const { x, y, width, height } = (await target.boundingBox())!;
  return [x + width / 2, y + height / 2] as const;
};

test("a finger held on a picture or a bar offers it, and moving on or a tap lets it go", async ({
  browser,
  serve,
}) => {
  const served = await serve(PAGE, MEDIA);
  const context = await browser.newContext(PHONE);
  const page = await context.newPage();
  await openPage(page, served.url);
  const finger = await holdingFinger(page);
  const offer = selectionField(page);
  const plan = page.locator("#plan");

  const picture = await middleOf(plan);
  finger.press(picture);
  await expect(offer).toHaveAttribute(
    "placeholder",
    "Comment on image: The floor plan",
  );
  await expect(plan).toHaveAttribute("data-lf-aimed");
  finger.lift(picture);

  // The finger goes on to scroll, however long it rested.
  finger.press(picture);
  await expect(offer).toBeHidden();
  await expect(offer).toBeVisible();
  await expect
    .poll(() => {
      finger.move([picture[0], picture[1] - 60]);
      return offer.isHidden();
    })
    .toBe(true);
  finger.lift([picture[0], picture[1] - 60]);
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));

  // A part a widget draws as an HTML box, off its words.
  const wool = await middleOf(page.locator("#works .lf-timeline-mark"));
  finger.press(wool);
  await expect(offer).toHaveAttribute("placeholder", /^Comment on .*Lay wool/);
  finger.lift(wool);

  const bar = page.locator("#losses svg rect").last();
  const at = await middleOf(bar);
  finger.press(at);
  await expect(offer).toHaveAttribute("placeholder", /^Comment on .*floor/);
  finger.lift(at);
  await finger.leave();
  await offer.tap();
  await expect(page.locator(`${COMMENT_BAR} ${COMMENT_FIELD}`)).toBeFocused();
  await page.keyboard.insertText("Is this with the rug down?");
  await sending(page, "a comment on the bar", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  const sent = (await served.readEvents()).findLast(({ kind }) => kind === "comment");
  expect(sent).toMatchObject({
    anchor: { element: "losses", part: expect.any(String) },
    text: "Is this with the rug down?",
  });
  await expect(offer).toBeHidden();
  await context.close();
});

test("a comment begun on a picture is still on it once its box has scrolled away", async ({
  browser,
  serve,
}) => {
  const served = await serve(PAGE, MEDIA);
  const context = await browser.newContext(PHONE);
  const page = await context.newPage();
  await openPage(page, served.url);
  const finger = await holdingFinger(page);
  const offer = selectionField(page);
  const picture = await middleOf(page.locator("#plan"));
  finger.press(picture);
  await expect(offer).toBeVisible();
  finger.lift(picture);
  await finger.leave();
  await offer.tap();
  const field = page.locator(`${COMMENT_BAR} ${COMMENT_FIELD}`);
  await expect(field).toBeFocused();
  await page.evaluate(() => scrollBy({ top: 1000, behavior: "instant" }));
  await expect(field).not.toBeInViewport();

  await expect(offer).toHaveAttribute("placeholder", /^Comment on .*The floor plan/);
  await offer.tap();
  await expect(field).toBeInViewport();
  await expect(field).toBeFocused();
  await page.keyboard.insertText("Which way is north?");
  await sending(page, "a comment on the picture", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  const sent = (await served.readEvents()).findLast(({ kind }) => kind === "comment");
  expect(sent).toMatchObject({
    anchor: { element: "plan" },
    text: "Which way is north?",
  });
  await context.close();
});
