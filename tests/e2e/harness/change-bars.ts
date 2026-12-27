import { type Page } from "playwright/test";

/** The bars a comparison stands beside the blocks that changed, but for those in a gap
 *  where blocks were taken out. One stands while its block is near the window. */
export const changeBars = (page: Page) =>
  page.locator(".lf-change-bar:not([data-lf-gap])");

/** The bar beside the changed block whose id is `id`. */
export const changeBar = (page: Page, id: string) =>
  page.locator(`.lf-change-bar:not([data-lf-gap])[data-lf-for="${id}"]`);

/** The ids of the blocks with a bar beside them, sorted, "" for one with no id. */
export const barredIds = (page: Page) =>
  changeBars(page).evaluateAll((bars) =>
    bars.map((bar) => bar.getAttribute("data-lf-for") ?? "").sort(),
  );
