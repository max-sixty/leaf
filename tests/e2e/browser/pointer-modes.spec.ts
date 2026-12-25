/** Draw mode and Capture area, which take every press on the page
 *  (`annotations/composing/pointer-claim.ts`). */
import type { Page } from "playwright/test";
import { dispatchTouch, openDevtools } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage, panelControl, rendered, told, wordPoint } from "../harness/waits.ts";
import { draftMarkId } from "./aim/helpers.ts";
import { openCaptureArea } from "./threads/support.ts";

const SLIDER = leafPage(
  "A slider",
  '<p><input id="level" type="range" value="0" aria-label="Level" /></p>' +
    '<p id="words">Words under the slider.</p>',
  { head: "<style>#level { width: 300px; margin-block: 60px }</style>" },
);
const level = (page: Page) =>
  page.locator("#level").evaluate((input: HTMLInputElement) => input.value);

const openCapture = async (page: Page) => {
  await (await panelControl(page, "group:annotate")).press("Enter");
  await page
    .locator('.lf-fp-item[data-lf-row="command:capture.area.open"]')
    .press("Enter");
  const area = page.getByRole("region", { name: "Capture area" });
  await expect(area).toBeFocused();
  return area;
};
const WORDS = leafPage(
  "Words",
  '<p id="one">The first needle.</p><p id="two">The second line.</p>' +
    '<p id="three"><a id="link" href="#one">A link home</a></p>',
  { head: "<style>p { margin-block: 60px }</style>" },
);
const cursor = (page: Page, id: string) =>
  page.locator(`#${id}`).evaluate((node) => getComputedStyle(node).cursor);
const dragOver = async (page: Page, id: string) => {
  const box = (await page.locator(`#${id}`).boundingBox())!;
  await page.mouse.move(box.x + 5, box.y + 5);
  await page.mouse.down();
  await page.mouse.move(box.x + 80, box.y + 12, { steps: 4 });
};

test.describe("by touch", () => {
  test.use({ hasTouch: true });

  test("a finger on a slider in Draw mode leaves the slider where it was", async ({
    page,
    serve,
    browserName,
  }) => {
    await openPage(page, (await serve(SLIDER)).url);
    const box = (await page.locator("#level").boundingBox())!;
    const y = box.y + box.height / 2;
    // Only Chromium's driver can drag a finger.
    const touch = browserName === "chromium" ? await openDevtools(page) : null;
    const across = async () => {
      if (!touch) return page.touchscreen.tap(box.x + 200, y);
      await dispatchTouch(touch, "touchStart", [[box.x + 20, y]]);
      for (let x = 40; x <= 200; x += 20)
        await dispatchTouch(touch, "touchMove", [[box.x + x, y]]);
      await dispatchTouch(touch, "touchEnd", []);
    };
    await page.keyboard.press("w");
    await across();
    if (touch) await expect(page.locator(".lf-drawing-mark")).toHaveCount(1);
    expect(await level(page)).toBe("0");
    // The first Escape puts away the box the stroke opened.
    if (touch) await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.locator("html")).not.toHaveAttribute("data-lf-draw-mode");
    await across();
    expect(await level(page)).not.toBe("0");
  });

  test("a finger draws across a table that scrolls sideways", async ({
    page,
    serve,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "only Chromium's driver can drag a finger");
    const wide = leafPage(
      "A wide table",
      '<div id="scroller"><table><tbody><tr><td>Retries</td><td>Refunds</td></tr></tbody></table></div>',
      {
        head: "<style>#scroller { overflow-x: auto; margin-block: 60px } td { min-width: 1500px }</style>",
      },
    );
    await openPage(page, (await serve(wide)).url);
    const box = (await page.locator("#scroller").boundingBox())!;
    const y = box.y + box.height / 2;
    const touch = await openDevtools(page);
    await page.keyboard.press("w");
    await dispatchTouch(touch, "touchStart", [[box.x + 200, y]]);
    for (let x = 180; x >= 20; x -= 20)
      await dispatchTouch(touch, "touchMove", [[box.x + x, y]]);
    await dispatchTouch(touch, "touchEnd", []);
    await expect(page.locator(".lf-drawing-mark")).toHaveCount(1);
    expect(await page.locator("#scroller").evaluate((node) => node.scrollLeft)).toBe(0);
  });
});

test("Escape from a capture opened in the Leaf menu returns the user to the page's control", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(SLIDER)).url);
  await page.locator("#level").focus();
  const area = await openCapture(page);
  await page.keyboard.press("Escape");
  await expect(area).toBeHidden();
  await expect(page.locator("#level")).toBeFocused();
});

test("the crosshair of a capture opened in the Leaf menu follows the pointer", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(WORDS)).url);
  await page.locator("#one").hover();
  await openCapture(page);
  await page.locator("#two").hover();
  expect(await cursor(page, "two")).toBe("crosshair");
  expect(await cursor(page, "one")).not.toBe("crosshair");
});

test("a stroke keeps the crosshair of the element it began on, whose cursor shows", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(WORDS)).url);
  await page.keyboard.press("w");
  await dragOver(page, "one");
  await page.locator("#two").hover();
  expect(await cursor(page, "one")).toBe("crosshair");
  await page.mouse.up();
  await expect.poll(() => cursor(page, "two")).toBe("crosshair");
});

test("a version arriving during a stroke waits for the stroke to end", async ({
  page,
  serve,
}) => {
  const served = await serve(WORDS);
  await openPage(page, served.baseUrl);
  await page.keyboard.press("w");
  await dragOver(page, "one");
  await served.publish(
    2,
    WORDS.replace("second line", "revised line"),
    "Revise a line",
  );
  await told(page);
  await rendered(page);
  await expect(page.locator("#two")).toHaveText("The second line.");
  const box = (await page.locator("#one").boundingBox())!;
  await page.mouse.move(box.x + 140, box.y + 12);
  await page.mouse.up();
  await expect(page.locator("#two")).toHaveText("The revised line.");
  await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode");
  await expect(page.locator(".lf-drawing-mark")).toHaveCount(1);
  await expect(
    page.locator(".lf-anchored-comment-box .lf-response-control"),
  ).toBeFocused();
});

test("a click with no press before it reaches the page once a stroke is over", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(WORDS)).url);
  await page.keyboard.press("w");
  await dragOver(page, "one");
  await page.mouse.up();
  await expect(page.locator(".lf-drawing-mark")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.locator("html")).not.toHaveAttribute("data-lf-draw-mode");
  // Safari sends one to a link for a tap beside it.
  await page
    .locator("#link")
    .evaluate((link) =>
      link.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }),
      ),
    );
  expect(new URL(page.url()).hash).toBe("#one");
});

/** Takes a press away from the page, as a native menu does. */
const losePress = (page: Page) =>
  page.evaluate(() => document.body.dispatchEvent(new MouseEvent("contextmenu")));
/** Sends the page the events of a touch or a press at the middle of `id`, as a browser
 *  would where Playwright can't. */
const send = (page: Page, id: string, types: string[], isPrimary = true) =>
  page.locator(`#${id}`).evaluate(
    (node, { types, isPrimary }) => {
      const box = node.getBoundingClientRect();
      const init = {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: box.left + 20,
        clientY: box.top + box.height / 2,
        detail: 1,
        isPrimary,
        pointerId: isPrimary ? 41 : 42,
        pointerType: "touch",
      };
      for (const type of types)
        node.dispatchEvent(
          type.startsWith("pointer")
            ? new PointerEvent(type, init)
            : new MouseEvent(type, init),
        );
    },
    { types, isPrimary },
  );

test("a second finger leaves the first one's press what it took", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(WORDS)).url);
  await page.keyboard.press("s");
  await expect(page.locator(".lf-select-mode-hint").first()).toBeVisible();
  await send(page, "one", ["pointerdown"]);
  await send(page, "two", ["pointerdown"], false);
  await send(page, "one", ["pointerup", "mousedown", "mouseup", "click"]);
  await expect(page.locator(".lf-anchored-comment-box")).toBeVisible();
  expect(await draftMarkId(page)).toBe("one");
});

test("a click with no press before it is Select mode's after a drag no click ended", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(WORDS)).url);
  await page.keyboard.press("s");
  await expect(page.locator(".lf-select-mode-hint").first()).toBeVisible();
  await send(page, "one", ["pointerdown", "mousedown", "pointercancel", "mouseup"]);
  await page.locator("#link").hover();
  await send(page, "link", ["click"]);
  expect(new URL(page.url()).hash).toBe("");
  await expect(page.locator(".lf-anchored-comment-box")).toBeVisible();
});

test("a click with no press before it opens no Design box over Capture area", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(SLIDER)).url);
  await page.keyboard.press("l");
  await expect(page.locator(".lf-fp-mode")).toHaveText("Design");
  const area = await openCaptureArea(page, true);
  await dragOver(page, "level");
  await losePress(page);
  await rendered(page);
  await send(page, "level", ["click"]);
  await rendered(page);
  await expect(page.locator(".lf-anchored-comment-box")).toBeHidden();
  await page.mouse.up();
  await page.keyboard.press("Escape");
  await expect(area).toBeHidden();
  await expect(page.locator(".lf-fp-mode")).toHaveText("Design");
});

test("a triple click chooses its target once", async ({ page, serve }) => {
  await openPage(page, (await serve(WORDS)).url);
  await page.keyboard.press("s");
  await expect(page.locator(".lf-select-mode-hint").first()).toBeVisible();
  const { x, y } = await wordPoint(page.locator("#one"), "needle");
  await page.mouse.click(x, y, { clickCount: 3 });
  const box = page.locator(".lf-anchored-comment-box");
  await expect(box).toBeVisible();
  await rendered(page);
  await expect(box).toBeVisible();
  expect(await draftMarkId(page)).toBe("one");
  expect(await page.evaluate(() => String(getSelection()))).toBe("");
});

test("a double click on the marked match selects it once", async ({ page, serve }) => {
  await openPage(page, (await serve(WORDS)).url);
  await page.keyboard.press("/");
  await page.getByRole("searchbox", { name: "Search page text" }).fill("needle");
  await expect(page.locator(".lf-page-search-status")).toHaveText("1 of 1");
  await page.evaluate(() => {
    const said: string[] = [];
    Object.assign(window, { said });
    new MutationObserver((records) => {
      for (const { addedNodes } of records)
        for (const node of addedNodes) said.push(node.textContent ?? "");
    }).observe(document.querySelector(".lf-live[aria-live]")!, { childList: true });
  });
  const { x, y } = await wordPoint(page.locator("#one"), "needle");
  await page.mouse.dblclick(x, y);
  const box = page.locator(".lf-anchored-comment-box");
  await expect(box).toBeVisible();
  await rendered(page);
  await expect(box).toBeVisible();
  expect(await page.evaluate(() => String(getSelection()))).toBe("needle");
  const said = await page.evaluate(
    () => (window as unknown as { said: string[] }).said,
  );
  expect(said.filter((words) => words.includes("Selected."))).toHaveLength(1);
});

test("a stroke or an area whose press the browser takes away ends there", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(WORDS)).url);
  await page.keyboard.press("w");
  await dragOver(page, "one");
  await expect(page.locator(".lf-drawing-mark")).toHaveCount(1);
  await losePress(page);
  await expect(page.locator(".lf-drawing-mark")).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode");
  await page.mouse.up();
  await page.keyboard.press("Escape");

  const area = await openCapture(page);
  await dragOver(page, "one");
  const drawn = area.locator(".lf-region-selection");
  await expect(drawn).toBeVisible();
  await losePress(page);
  await expect(drawn).toBeHidden();
  await page.mouse.up();
  await expect(area).toBeVisible();
});

test("dragging a capture past the window's edge keeps the corner it began at", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(WORDS)).url);
  const area = await openCapture(page);
  const pressed = page.evaluate(
    () =>
      new Promise<number>((resolve) =>
        addEventListener("pointerdown", (event) => resolve(event.pointerId), true),
      ),
  );
  await rendered(page);
  await page.mouse.move(200, 150);
  await page.mouse.down();
  // Playwright's Firefox reports no button down past the edge, where a hand's drag does.
  await page.evaluate(
    (pointerId) =>
      document.body.dispatchEvent(
        new PointerEvent("pointermove", {
          pointerId,
          clientX: -60,
          clientY: -40,
          buttons: 1,
          isPrimary: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    await pressed,
  );
  await expect(area.locator(".lf-region-selection")).toBeVisible();
  const box = await area.locator(".lf-region-selection").boundingBox();
  await page.mouse.move(200, 150);
  await page.mouse.up();
  expect(box).toEqual({ x: 0, y: 0, width: 200, height: 150 });
});

test.describe("a box that stands late", () => {
  // Taking out the style that hides the box shows it with no input behind it.
  test.use({ watchShifts: false });

  for (const by of ["Select mode", "Alt"] as const) {
    test(`a double click by ${by} puts the user in the box when it stands late`, async ({
      page,
      serve,
    }) => {
      const served = await serve(WORDS);
      await openPage(page, served.url);
      const box = (await page.locator("#two").boundingBox())!;
      const at = [box.x + 40, box.y + box.height / 2] as const;
      await page.mouse.move(...at);
      if (by === "Alt") await page.keyboard.down("Alt");
      else {
        await page.keyboard.press("s");
        await expect(page.locator(".lf-select-mode-hint").first()).toBeVisible();
      }
      // The box can't stand until both presses are over.
      const hides = await page.addStyleTag({
        content: ".lf-anchored-comment-box { display: none !important }",
      });
      await page.mouse.click(...at);
      if (by === "Alt") await page.keyboard.up("Alt");
      const field = page.locator(".lf-response-control");
      await expect(field).toHaveCount(1);
      await page.mouse.down({ clickCount: 2 });
      await page.mouse.up({ clickCount: 2 });
      await expect(field).not.toBeFocused();
      await hides.evaluate((style) => (style as HTMLElement).remove());
      await expect(field).toBeFocused();
      await page.keyboard.type("Kept");
      await expect(field).toHaveJSProperty("value", "Kept");
    });
  }
});

for (const clicks of [2, 3]) {
  test(`${clicks} clicks in Design mode put the user in a box that opens under them`, async ({
    page,
    serve,
  }) => {
    await page.setViewportSize({ width: 420, height: 300 });
    const served = await serve(
      leafPage("Long", `<p id="long">${"Words to press. ".repeat(400)}</p>`),
    );
    await openPage(page, served.url);
    await page.locator("#long").evaluate((long) => long.scrollIntoView());
    await rendered(page);
    await page.keyboard.press("l");
    await expect(page.locator(".lf-fp-mode")).toHaveText("Design");
    const hides = await page.addStyleTag({
      content: ".lf-anchored-comment-box { display: none !important }",
    });
    await page.mouse.click(126, 45);
    const field = page.locator(".lf-response-control");
    await expect(field).toHaveCount(1);
    // The page is busy as the box is drawn, so the next presses reach it before the user.
    const busy = page.waitForEvent("console");
    const free = hides.evaluate((style) => {
      (style as HTMLElement).remove();
      document.querySelector(".lf-anchored-comment-box")!.getBoundingClientRect();
      console.log("busy");
      const began = performance.now();
      while (performance.now() - began < 400);
    });
    await busy;
    for (let clickCount = 2; clickCount <= clicks; clickCount++) {
      await page.mouse.down({ clickCount });
      await page.mouse.up({ clickCount });
    }
    await free;
    await expect(field).toBeFocused();
    await page.keyboard.type("Kept");
    await expect(field).toHaveJSProperty("value", "Kept");
  });
}

test("a stroke's box ends the offer of the words still selected", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(WORDS)).url);
  const at = await wordPoint(page.locator("#one"), "needle");
  await page.mouse.dblclick(at.x, at.y);
  await page.keyboard.press("w");
  const offer = page.locator(".lf-fp-row").getByText(/“needle\.?”/);
  await expect(offer).toBeVisible();
  await dragOver(page, "two");
  await page.mouse.up();
  await expect(page.locator(".lf-anchored-comment-box")).toBeVisible();
  await expect(offer).toHaveCount(0);
  expect(await page.evaluate(() => String(getSelection()))).toContain("needle");
});
