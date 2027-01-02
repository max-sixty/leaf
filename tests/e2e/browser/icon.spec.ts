/** Where the icon stands on an iPhone while a page's `<lf-icon>` seat is out of
 *  sight: in its seat behind the on-screen keyboard, and in the window's corner once the
 *  page scrolls the seat away. */
import { devices, type Page } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import {
  contentFrameOf,
  openPage,
  rendered,
  waitUntilReady,
} from "../harness/waits.ts";

test.use({ ...devices["iPhone 15"], browserName: "webkit", watchShifts: false });
test.skip(
  () => test.info().project.name !== "browser",
  "iPhone WebKit tests run once under browser project",
);

const SEATED = "lf-icon .lf-fp-icon";
const FLOATING = ".lf-floating-panel .lf-fp-icon";

/** Safari with its keyboard up, before iOS 27.3: the window has slid up behind the keyboard,
 *  so every box reads higher by the slide, while the window that fixed boxes and observers
 *  keep to stays where the page laid it out. */
async function slideUpForKeyboard(page: Page): Promise<void> {
  await page.evaluate(() => {
    const slide = 303;
    const read = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const { x, y, width, height } = read.call(this);
      return new DOMRect(x, y - slide, width, height);
    };
    const shown = innerHeight - slide;
    Object.defineProperty(visualViewport!, "height", { get: () => shown });
    Object.defineProperty(visualViewport!, "offsetTop", { get: () => slide });
    visualViewport!.dispatchEvent(new Event("resize"));
  });
  await rendered(page);
}

const WATERING = leafPage(
  "Watering",
  `<h1>Watering</h1><lf-group id="tank"><h2>When do we fill the tank?</h2>
<lf-options id="fills"><lf-option id="sunday">On Sunday</lf-option>
<lf-option id="daily">Every day</lf-option></lf-options></lf-group>`,
);

/** What brings the framed page's own row into view, on each page that frames others. */
const HOSTS = {
  fleet: async () => {},
  inbox: async (page: Page) => {
    await page.locator(".lf-inbox-row").tap();
    await page.getByRole("button", { name: "Show full page" }).tap();
  },
};

test("typing in a framed page leaves that page's icon uncovered", async ({
  page,
  serve,
}) => {
  // Persistent servers share the host's key, whose cookie a frame can't set in WebKit.
  await serve(WATERING, { lifetime: "persistent" });
  for (const [host, open] of Object.entries(HOSTS))
    await test.step(host, async () => {
      const served = await serve(
        leafPage(host, `<lf-${host} id="host"><lf-icon></lf-icon></lf-${host}>`, {
          layout: "workspace",
          head: `<style>main { --lf-full-height: 1; display: flex;
              flex-direction: column; block-size: 100dvh; padding: 0; }</style>`,
        }),
        { packages: ["ui", host], reading: false, lifetime: "persistent" },
      );
      await openPage(page, served.url);
      await open(page);
      const framed = await contentFrameOf(page.locator("iframe:not([inert])"));
      await waitUntilReady(framed);
      await framed.locator(".lf-fp-field leaf-text").tap();
      await page.keyboard.type("Who fills it?");

      await slideUpForKeyboard(page);

      await framed.locator(".lf-fp-icon").tap();
      await expect(framed.locator(".lf-floating-panel")).toHaveAttribute(
        "data-lf-open",
        "threads",
      );
    });
});

test("a seat scrolled out of the window leaves the icon in the corner", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Rota",
      `<header><lf-icon></lf-icon></header>
<h1>Rota</h1>${"<p>One person goes on Wednesday.</p>".repeat(60)}`,
    ),
  );
  await openPage(page, served.url);
  await expect(page.locator(SEATED)).toBeInViewport();

  // A sliver of the seat left at the window's edge holds no button the user can press.
  await page.locator("lf-icon").evaluate((seat) => {
    scrollBy({ top: seat.getBoundingClientRect().bottom - 4, behavior: "instant" });
  });
  await expect(page.locator(FLOATING)).toBeInViewport();

  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await expect(page.locator(SEATED)).toBeInViewport();
});
