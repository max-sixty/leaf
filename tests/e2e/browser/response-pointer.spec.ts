/** One anchored response picker preserves the anchored comment box across every seat
 *  and input route. */
import { type Browser, devices, type Page, webkit } from "playwright/test";
import type * as RenderFloatingPanel from "../../in_page/render_floating_panel.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import {
  createTempPackage,
  PANEL_PAGE,
  panelField,
  runLeaf,
  selectionField,
  writeField,
} from "../harness/page-doors.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage, rendered, select } from "../harness/waits.ts";
import { createWatchedBrowser } from "../harness/watches.ts";

const renderFloatingPanel = inPage<typeof RenderFloatingPanel>(
  "tests/in_page/render_floating_panel.js",
);

async function selectParagraph(page: Page, selector: string): Promise<void> {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`missing ${selector} bounding box`);
  await select(
    page,
    [box.x + 4, box.y + 6],
    [box.x + box.width - 8, box.y + box.height - 6],
    16,
  );
}

async function pendingText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const highlight = CSS.highlights.get("lf-pending");
    if (!highlight) return "";
    return [...highlight]
      .map((entry) => {
        if (entry instanceof Range) return entry.toString();
        const live = document.createRange();
        live.setStart(entry.startContainer, entry.startOffset);
        live.setEnd(entry.endContainer, entry.endOffset);
        return live.toString();
      })
      .join("")
      .trim()
      .replace(/\s+/g, " ");
  });
}

// What Safari on iOS 27 tells a page of a tap made after it held back an earlier finger's
// release: a pointer that isn't primary, no release of its own until the next finger lands,
// and a selection already let go when the click comes.
const HELD_RELEASE = `(() => {
  const touch = (event) => event.pointerType === "touch";
  let late = null;
  const hold = (event) => {
    if (!touch(event) || !event.isTrusted) return;
    event.stopImmediatePropagation();
    const [target] = event.composedPath();
    late = () => target.dispatchEvent(new PointerEvent(event.type, event));
  };
  for (const type of ["pointerup", "pointercancel"]) addEventListener(type, hold, true);
  addEventListener("touchend", (event) => event.stopImmediatePropagation(), true);
  addEventListener("pointerdown", (event) => {
    if (!touch(event) || !(window.__held || late)) return;
    Object.defineProperty(event, "isPrimary", { value: false });
    late?.();
    late = null;
  }, true);
  // A finger dragging a selection's handle sends the page no mouse event either.
  for (const type of ["mousedown", "mouseup", "click"])
    addEventListener(type, (event) => {
      if (window.__dragging) event.stopImmediatePropagation();
    }, true);
  addEventListener("mouseup", () => getSelection().removeAllRanges(), true);
})()`;

interface HeldTouchWindow extends Window {
  __dragging?: boolean;
  __held?: boolean;
}

for (const { touch, width } of [
  { touch: false, width: 1280 },
  { touch: true, width: 390 },
]) {
  for (const { seat, reactions } of [
    { seat: "floating" as const, reactions: true },
    { seat: "panel" as const, reactions: true },
    { seat: "inline" as const, reactions: true },
    { seat: "inline" as const, reactions: false },
  ]) {
    test(`response picker keeps the comment in place (touch=${touch}, width=${width}, seat=${seat}, reactions=${reactions})`, async ({
      browser,
      isolatedSession,
      serve,
    }) => {
      const context = await browser.newContext({
        hasTouch: touch,
        viewport: { width, height: 900 },
      });
      const page = await context.newPage();

      if (seat === "floating" || seat === "panel") {
        const source =
          seat === "panel"
            ? PANEL_PAGE.replace("<body>", '<body data-annotations="page">')
            : PANEL_PAGE;
        const served = await serve(source);
        await openPage(page, served.url);
        await selectParagraph(page, "#how-cap");
        if (touch) {
          await selectionField(page).tap();
        } else if (seat === "panel") {
          await selectionField(page).click();
        }
      } else {
        const packages = reactions
          ? undefined
          : createTempPackage(isolatedSession.dir, "no-reactions", {
              $reactions: { emoji: [] },
            });
        const served = await serve(
          leafPage(
            "Review",
            '<h1>Review</h1><lf-diff id="patch" source="patch-data"></lf-diff>',
          ),
          packages ? { packages } : undefined,
        );
        await runLeaf(
          [
            "data",
            "set",
            served.pageDir,
            "patch-data",
            "--raw",
            "--text",
            "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n" +
              "@@ -1 +1 @@\n-old\n+new\n",
          ],
          isolatedSession.env,
        );
        await openPage(page, served.url);
        const control = page.locator("#patch .lf-diff-line-comment").first();
        if (touch) await control.tap();
        else await control.click();
      }

      const bar = page.locator(".lf-anchored-comment-box");
      const field = bar.locator(".lf-response-control");
      const trigger = bar.getByRole("button", { name: "Other responses", exact: true });
      // The empty field holds the ⋯ in its corner, and the draft's first word takes it
      // away without widening the field.
      let empty: NonNullable<Awaited<ReturnType<typeof field.boundingBox>>> | undefined;
      if (reactions) {
        await expect(trigger).toBeVisible();
        const emptyBox = await field.boundingBox();
        const corner = await trigger.boundingBox();
        if (!emptyBox || !corner) throw new Error("missing field or trigger box");
        empty = emptyBox;
        expect(empty.x).toBeLessThan(corner.x);
        expect(corner.x + corner.width).toBeLessThanOrEqual(empty.x + empty.width);
      } else {
        await expect(trigger).toBeHidden();
      }

      await writeField(field, "Keep this draft");
      const before = await field.boundingBox();
      if (!before) throw new Error("missing field bounding box");
      await expect(trigger).toBeHidden();
      if (reactions && empty) {
        expect(Math.abs(before.width - empty.width)).toBeLessThanOrEqual(1);
      }
      await expect(bar.locator(".lf-compose-field button:visible")).toHaveCount(1);
      await expect(bar.locator(".lf-compose-submit")).toBeVisible();
      await field.press("Tab");
      if (!reactions) {
        await expect(bar.locator(".lf-response-options")).toBeHidden();
        await expect(field).toHaveJSProperty("value", "Keep this draft");
        return;
      }

      await rendered(page);
      await expect(bar.locator(".lf-response-options")).toBeVisible();
      await expect(field).toHaveJSProperty("value", "Keep this draft");
      const after = await field.boundingBox();
      if (!after) throw new Error("missing field bounding box after Tab");
      expect(Math.abs(after.width - before.width)).toBeLessThanOrEqual(1);
      expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);
      expect(Math.abs(after.height - before.height)).toBeLessThanOrEqual(1);
      if (seat === "floating") {
        await expect(
          bar.getByRole("button", { name: "Suggest", exact: true }),
        ).toBeVisible();
      }
      await expect(bar.getByRole("button", { name: "👍", exact: true })).toBeVisible();

      await page.keyboard.press("Escape");
      await expect(bar.locator(".lf-response-options")).toBeHidden();
      await expect(field).toBeFocused();
      await expect(field).toHaveJSProperty("value", "Keep this draft");

      await writeField(field, "");
      if (touch) await trigger.tap();
      else await trigger.click();
      await expect(bar.locator(".lf-response-options")).toBeVisible();
      const picker = await bar.locator(".lf-response-options").boundingBox();
      if (!picker) throw new Error("missing picker bounding box");
      expect(picker.x).toBeGreaterThanOrEqual(0);
      expect(picker.x + picker.width).toBeLessThanOrEqual(width);

      // The options stand just over the field, or just under it where the box floats under
      // the words it is about, as on a phone, so they never cover those words.
      const box = await field.boundingBox();
      if (!box) throw new Error("missing field bounding box for picker check");
      let gap: number;
      if (seat === "floating" && touch) {
        const words = await page.locator("#how-cap").boundingBox();
        if (!words) throw new Error("missing #how-cap bounding box");
        expect(words.y + words.height).toBeLessThanOrEqual(box.y);
        gap = picker.y - (box.y + box.height);
      } else {
        gap = box.y - (picker.y + picker.height);
      }
      expect(gap).toBeGreaterThanOrEqual(-1);
      expect(gap).toBeLessThanOrEqual(12);
      expect(picker.x).toBeLessThan(box.x + box.width);
      expect(picker.x + picker.width).toBeGreaterThan(box.x);

      if (touch) await trigger.tap();
      else await trigger.click();
      await expect(bar.locator(".lf-response-options")).toBeHidden();
      await expect(field).toHaveJSProperty("value", "");
    });
  }
}

test.describe("iPhone WebKit touch selection", () => {
  let webkitBrowser: Browser | undefined;

  test.beforeAll(async ({}, testInfo) => {
    if (testInfo.project.name !== "browser") return;
    webkitBrowser = await webkit.launch();
  });

  test.afterAll(async () => {
    if (webkitBrowser) {
      await webkitBrowser.close();
      webkitBrowser = undefined;
    }
  });

  async function withIphonePage(
    url: string,
    options: { readonly initScript?: string },
    body: (page: Page) => Promise<void>,
  ): Promise<void> {
    if (!webkitBrowser) throw new Error("WebKit browser not launched");
    const watched = createWatchedBrowser(webkitBrowser, {
      watchShifts: true,
      cpuThrottle: null,
    });
    let bodyPassed = false;
    try {
      const context = await watched.newContext(devices["iPhone 15"]);
      const page = await context.newPage();
      if (options.initScript) {
        await page.addInitScript(options.initScript);
      }
      await openPage(page, url);
      await body(page);
      bodyPassed = true;
    } finally {
      await watched.finish({ drainWatches: bodyPassed });
    }
  }

  test("words a finger selects are offered before it lifts", async ({
    serve,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== "browser",
      "iPhone WebKit tests run once under browser project",
    );
    const served = await serve(
      leafPage("Harbour", '<p id="passage">The ferry leaves at noon.</p>'),
    );
    await withIphonePage(served.url, { initScript: HELD_RELEASE }, async (page) => {
      await page.evaluate(() => {
        (window as HeldTouchWindow).__dragging = true;
      });
      await page.locator("#passage").tap();
      await page.evaluate(() => {
        const words = document.querySelector("#passage")!.firstChild!;
        getSelection()!.setBaseAndExtent(words, 4, words, 16);
      });
      await expect(selectionField(page)).toHaveAttribute(
        "placeholder",
        "Comment on “ferry leaves”",
      );
    });
  });

  test("words a finger selects are offered over a standing error", async ({
    serve,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== "browser",
      "iPhone WebKit tests run once under browser project",
    );
    const served = await serve(
      leafPage("Harbour", '<p id="passage">The ferry leaves at noon.</p>'),
    );
    await withIphonePage(served.url, {}, async (page) => {
      const selectFerry = async () => {
        await page.evaluate(() => {
          const words = document.querySelector("#passage")!.firstChild!;
          getSelection()!.setBaseAndExtent(words, 4, words, 16);
        });
        await expect(selectionField(page)).toHaveAttribute(
          "placeholder",
          "Comment on “ferry leaves”",
        );
      };

      const dot = page.locator(".lf-fp-leaf .lf-fp-error-dot");
      await renderFloatingPanel.call(
        "raiseError",
        page,
        "Unable to copy draft",
        false,
      );
      await expect(panelField(page)).toHaveAttribute(
        "placeholder",
        "Unable to copy draft",
      );

      await selectFerry();
      await expect(dot).toBeVisible();
      await page.evaluate(() => getSelection()?.removeAllRanges());
      await expect(panelField(page)).toHaveAttribute(
        "placeholder",
        "Unable to copy draft",
      );
      await expect(dot).toBeHidden();

      await selectFerry();
      await selectionField(page).tap();
      await expect(
        page.locator(".lf-anchored-comment-box .lf-response-control"),
      ).toBeFocused();
      expect(await pendingText(page)).toBe("ferry leaves");
    });
  });

  test("a tap comments on the offered words without the fingers release", async ({
    serve,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== "browser",
      "iPhone WebKit tests run once under browser project",
    );
    const served = await serve(
      leafPage("Harbour", '<p id="passage">The ferry leaves at noon.</p>'),
    );
    await withIphonePage(served.url, { initScript: HELD_RELEASE }, async (page) => {
      await page.evaluate(() => {
        const words = document.querySelector("#passage")!.firstChild!;
        getSelection()!.setBaseAndExtent(words, 4, words, 16);
      });
      await expect(selectionField(page)).toBeVisible();
      await page.evaluate(() => {
        (window as HeldTouchWindow).__held = true;
      });
      await selectionField(page).tap();
      await expect(
        page.locator(".lf-anchored-comment-box .lf-response-control"),
      ).toBeFocused();
      expect(await pendingText(page)).toBe("ferry leaves");
    });
  });

  test("a tap whose release comes late keeps the box it opened", async ({
    serve,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== "browser",
      "iPhone WebKit tests run once under browser project",
    );
    const served = await serve(
      leafPage("Harbour", '<p id="passage">The ferry leaves at noon.</p>'),
    );
    await withIphonePage(served.url, { initScript: HELD_RELEASE }, async (page) => {
      await page.evaluate(() => {
        const words = document.querySelector("#passage")!.firstChild!;
        getSelection()!.setBaseAndExtent(words, 4, words, 16);
      });
      await selectionField(page).tap();
      const field = page.locator(".lf-anchored-comment-box .lf-response-control");
      await expect(field).toBeFocused();
      await page.keyboard.type("Which pier?");
      await field.tap();
      await rendered(page);
      await expect(field).toBeFocused();
      await expect(field).toHaveJSProperty("value", "Which pier?");
    });
  });
});

test("a press let go off the field leaves no words for a later click", async ({
  page,
  serve,
}) => {
  const served = await serve(
    PANEL_PAGE.replace("<body>", '<body data-annotations="page">'),
  );
  await openPage(page, served.url);
  await selectParagraph(page, "#how-cap");
  await expect(selectionField(page)).toBeVisible();
  await rendered(page);
  await selectionField(page).hover();
  await page.mouse.down();
  await page.locator("#how-cap").hover();
  await page.mouse.up();
  await page.evaluate(() => getSelection()?.removeAllRanges());
  await expect(selectionField(page)).toBeHidden();
  await panelField(page).evaluate((el: HTMLElement) => el.click());
  await rendered(page);
  await expect(
    page.locator(".lf-anchored-comment-box .lf-response-control"),
  ).toBeHidden();
});
