/** Comments on a screenshot comparison: which picture each one names, where its mark
 *  stands in each view, and how going to it shows that picture. */
import { boxOf, openPanelThread, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { expectNear, rendered, sending } from "../../harness/waits.ts";
import { altClick, COMMENT_FIELD, lastComment } from "../aim/helpers.ts";
import { boxesOf, openShots, shotOf, shotPage, view } from "./helpers.ts";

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
  const pictures = shot.locator(".lf-shotviewport");
  const [before, after] = [pictures.nth(0), pictures.nth(1)];
  const slider = shot.locator(".lf-shotcomparison");
  const onPicture = (side: "before" | "after", label: string) => ({
    element: "rail",
    part: `image:${side}`,
    shown: { label: `${label} — a pair` },
  });
  /** Write `text` in the open comment box, send it, and return the comment. */
  const send = async (text: string) => {
    await writeField(page.locator(COMMENT_FIELD), text);
    await sending(page, "comment", () => page.keyboard.press("Enter"));
    const comment = await lastComment(served);
    expect(comment["text"]).toBe(text);
    return comment;
  };

  await altClick(before);
  const pale = await send("Why so pale?");
  expect(pale.anchor).toEqual(onPicture("before", "Before"));
  await expect(before).toHaveAttribute("data-lf-mark");
  await expect(after).not.toHaveAttribute("data-lf-mark");

  await test.step("the picture the keyboard is on", async () => {
    await after.getByRole("link").focus();
    await page.keyboard.press("c");
    const { anchor } = await send("Warmer, good.");
    expect(anchor).toEqual(onPicture("after", "After"));
  });

  await test.step("the side of the slider pressed", async () => {
    await view(shot, "Slider").click();
    const whole = await boxOf(slider);
    await altClick(slider, { x: whole.width * 0.75, y: 40 });
    const { anchor } = await send("Same width?");
    expect(anchor).toEqual(onPicture("after", "After"));
    // Each picture's mark closes on what the slider shows of it.
    const [left, right] = await boxesOf(pictures);
    expectNear(left!.x + left!.width, whole.x + whole.width / 2, 1);
    expectNear(right!.x, whole.x + whole.width / 2, 1);
    expectNear(right!.x + right!.width, whole.x + whole.width, 1);
  });

  await test.step("a picture the divider hides", async () => {
    await slider.getByRole("slider").focus();
    await page.keyboard.press("Home");
    await expect(slider).toHaveAttribute("data-lf-position", "0");
    await openPanelThread(page, pale.id);
    await expect(slider).toHaveAttribute("data-lf-position", "100");
    await expect(before).toHaveAttribute("data-lf-mark");
    await page.keyboard.press("Escape");
  });

  await test.step("both at once, where Pixels draws neither", async () => {
    await view(shot, "Pixels").click();
    await altClick(shot.locator(".lf-shotpixels"));
    const { anchor } = await send("All of it changed?");
    expect(anchor).toEqual({ element: "rail" });
    await openPanelThread(page, pale.id);
    await expect(shot).toHaveAttribute("data-lf-shot-mode", "pair");
    await rendered(page);
    await expect(before).toBeInViewport();
  });
});
