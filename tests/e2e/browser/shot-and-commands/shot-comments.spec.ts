/** Comments on a screenshot comparison: which picture each one names and where on it,
 *  where its mark stands in each view, and how going to it shows that picture. */
import type { Locator } from "playwright/test";
import type { Anchor } from "../../../../browser/types/domain.ts";
import { boxOf, openPanelThread, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import {
  expectDesignMode,
  expectNear,
  rendered,
  sending,
  waitForRevision,
} from "../../harness/waits.ts";
import { altClick, COMMENT_FIELD, lastComment } from "../aim/helpers.ts";
import { BEFORE, boxesOf, openShots, shotOf, shotPage, view } from "./helpers.ts";

/** Check that `anchor` says the press was this far across and down a 600 × 300 capture
 *  of the first revision, and return the rest of it. */
const pressedAt = (anchor: Anchor, across: number, down: number) => {
  const { excerpt, ...shown } = anchor.shown!;
  const said = /^Pressed at \((\d+), (\d+)\) of 600 × 300 on revision 1$/;
  const [, x, y] = excerpt!.match(said)!;
  expectNear(Number(x), across * 600, 3);
  expectNear(Number(y), down * 300, 3);
  return { ...anchor, shown };
};
const pressAt = async (target: Locator, across: number, down: number) => {
  const { width, height } = await boxOf(target);
  await altClick(target, { x: width * across, y: height * down });
};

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

  await pressAt(before, 0.25, 0.75);
  const pale = await send("Why so pale?");
  expect(pressedAt(pale.anchor, 0.25, 0.75)).toEqual(onPicture("before", "Before"));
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
    await pressAt(slider, 0.75, 0.2);
    const { anchor } = await send("Same width?");
    expect(pressedAt(anchor, 0.75, 0.2)).toEqual(onPicture("after", "After"));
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
    await pressAt(shot.locator(".lf-shotpixels"), 0.6, 0.4);
    const { anchor } = await send("All of it changed?");
    expect(pressedAt(anchor, 0.6, 0.4)).toEqual({
      element: "rail",
      shown: { label: "a pair" },
    });
    await openPanelThread(page, pale.id);
    await expect(shot).toHaveAttribute("data-lf-shot-mode", "pair");
    await rendered(page);
    await expect(before).toBeInViewport();
  });
});

test(
  "a press in Design mode keeps its place as a version replaces the picture",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, serve }) => {
    const { page, served } = await openShots(
      browser,
      serve,
      shotPage("Pictures", shotOf("rail")),
    );
    const after = page.locator("#rail .lf-shotviewport").nth(1);
    await page.keyboard.press("l");
    await expectDesignMode(page);
    const press = async (across: number, down: number) => {
      const { width, height } = await boxOf(after);
      await after.click({ position: { x: width * across, y: height * down } });
    };
    const field = page.locator(COMMENT_FIELD);
    await press(0.6, 0.3);
    await writeField(field, "This one gray");
    await page.keyboard.press("Escape");
    await served.publish(
      2,
      shotPage("Pictures", shotOf("rail", [BEFORE, BEFORE])),
      "two",
    );
    await waitForRevision(page, 2);
    await press(0.2, 0.8);
    await expect(field).toHaveJSProperty("value", "This one gray");
    await sending(page, "comment", () => field.press("Enter"));
    const { anchor, revision } = await lastComment(served);
    expect(revision).toBe(2);
    expect(pressedAt(anchor, 0.6, 0.3)).toMatchObject({ element: "rail" });
  },
);
