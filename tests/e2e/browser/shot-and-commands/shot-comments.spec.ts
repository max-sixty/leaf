/** Comments on a screenshot comparison: which picture each one names, where its mark
 *  stands in each view, and how going to it shows that picture. */
import type { Locator, Page } from "playwright/test";
import { boxOf, openPanelThread, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import type { ServedPage } from "../../harness/serve.ts";
import { expectNear, rendered, sending } from "../../harness/waits.ts";
import { FIELD } from "../send-placement/helpers.ts";
import { boxesOf, openShots, shotOf, shotPage, view } from "./helpers.ts";

const pictures = (shot: Locator) => shot.locator(".lf-shotviewport");

/** Write `text` in the comment box `open` opens, send it, and return its anchor and id. */
async function comment(
  page: Page,
  served: ServedPage,
  text: string,
  open: () => Promise<void>,
) {
  await open();
  await writeField(page.locator(FIELD), text);
  await sending(page, "comment", () => page.keyboard.press("Enter"));
  const sent = (await served.readEvents()).find((event) => event["text"] === text)!;
  const { element, part } = sent["anchor"] as { element: string; part?: string };
  return { id: String(sent["id"]), anchor: part ? { element, part } : { element } };
}

test("each picture of a shot takes its own comment, and going to one shows it", async ({
  browser,
  serve,
}) => {
  const { page, served } = await openShots(
    browser,
    serve,
    shotPage("Pictures", shotOf("rail")),
  );
  const shot = page.locator("#rail");
  const [before, after] = [pictures(shot).nth(0), pictures(shot).nth(1)];
  const alt = (at: Locator, position?: { x: number; y: number }) => () =>
    at.click({ modifiers: ["Alt"], ...(position && { position }) });

  const onBefore = await comment(page, served, "Why so pale?", alt(before));
  expect(onBefore.anchor).toEqual({ element: "rail", part: "image:before" });
  await expect(before).toHaveAttribute("data-lf-mark");
  await expect(after).not.toHaveAttribute("data-lf-mark");

  await test.step("the picture the keyboard is on", async () => {
    const { anchor } = await comment(page, served, "Warmer, good.", async () => {
      await after.getByRole("link").focus();
      await page.keyboard.press("c");
    });
    expect(anchor).toEqual({ element: "rail", part: "image:after" });
  });

  await test.step("the side of the slider pressed", async () => {
    await view(shot, "Slider").click();
    const slider = shot.locator(".lf-shotcomparison");
    const whole = await boxOf(slider);
    const { anchor } = await comment(
      page,
      served,
      "Same width?",
      alt(slider, { x: whole.width * 0.75, y: 40 }),
    );
    expect(anchor).toEqual({ element: "rail", part: "image:after" });
    // Each picture's mark closes on what the slider shows of it.
    const [left, right] = await boxesOf(pictures(shot));
    expectNear(left!.x + left!.width, whole.x + whole.width / 2, 1);
    expectNear(right!.x, whole.x + whole.width / 2, 1);
    expectNear(right!.x + right!.width, whole.x + whole.width, 1);
  });

  await test.step("a picture the divider hides", async () => {
    const slider = shot.locator(".lf-shotcomparison");
    await slider.getByRole("slider").focus();
    await page.keyboard.press("Home");
    await expect(slider).toHaveAttribute("data-lf-position", "0");
    await openPanelThread(page, onBefore.id);
    await expect(slider).toHaveAttribute("data-lf-position", "100");
    await expect(before).toHaveAttribute("data-lf-mark");
    await page.keyboard.press("Escape");
  });

  await test.step("both at once, where Pixels draws neither", async () => {
    await view(shot, "Pixels").click();
    const { anchor } = await comment(
      page,
      served,
      "All of it changed?",
      alt(shot.locator(".lf-shotpixels")),
    );
    expect(anchor).toEqual({ element: "rail" });
    await openPanelThread(page, onBefore.id);
    await expect(shot).toHaveAttribute("data-lf-shot-mode", "pair");
    await rendered(page);
    await expect(before).toBeInViewport();
  });
});
