/** The floating panel's views over the page: wheel scrolling an open view moves
 *  only the view's list and returns scrolling to the page once put away. */
import type * as PanelMotion from "../../../in_page/panel_motion.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { LONG_PAGE } from "../../harness/serve.ts";
import { PROBE_POLL_MS } from "../../harness/session.ts";
import { openPage, rendered, resized } from "../../harness/waits.ts";

test.use({ watchShifts: false });

const panelMotion = inPage<typeof PanelMotion>("tests/in_page/panel_motion.js");

test("a wheel over an open view scrolls the view and not the page", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE, { comments: 30 });
  await openPage(page, served.url);
  await resized(page, 400, 600);

  // A reading position first, so surviving the view is observable.
  await page.mouse.move(120, 200);
  await page.mouse.wheel(0, 600);
  await expect
    .poll(() => page.evaluate(() => document.scrollingElement?.scrollTop ?? 0))
    .toBeGreaterThan(0);
  const before = await page.evaluate(() => document.scrollingElement?.scrollTop ?? 0);

  await rendered(page);
  await page.locator(".lf-fp-leaf").click();
  await panelMotion.waitFor("settled", page, [true, "threads"], {
    polling: PROBE_POLL_MS,
  });

  const scroller = await page.evaluateHandle(() => {
    const view = document.querySelector(".lf-fp-view");
    if (!view) return null;
    return (
      [view, ...view.querySelectorAll("*")].find(
        (node) =>
          node.scrollHeight > node.clientHeight + 1 &&
          ["auto", "scroll"].includes(getComputedStyle(node).overflowY),
      ) ?? null
    );
  });
  try {
    expect(
      await scroller.evaluate((node) => Boolean(node)),
      "the open view holds every thread, so nothing is proved",
    ).toBe(true);
    const row = await page.locator(".lf-fp-thread").nth(2).boundingBox();
    expect(row).not.toBeNull();
    if (!row) throw new Error("missing third thread row bounding box");
    await page.mouse.move(row.x + row.width / 2, row.y + row.height / 2);
    await page.mouse.wheel(0, 200);
    await expect
      .poll(() => scroller.evaluate((node) => node?.scrollTop ?? 0))
      .toBeGreaterThan(0);
    expect(
      await page.evaluate(() => document.scrollingElement?.scrollTop ?? 0),
      "the page scrolled behind the open view",
    ).toBe(before);
  } finally {
    await scroller.dispose();
  }

  await page.locator(".lf-fp-close").click();
  await panelMotion.waitFor("settled", page, [false, null], {
    polling: PROBE_POLL_MS,
  });
  await page.mouse.move(120, 200);
  await page.mouse.wheel(0, 200);
  await expect
    .poll(() => page.evaluate(() => document.scrollingElement?.scrollTop ?? 0))
    .toBeGreaterThan(before);
});
