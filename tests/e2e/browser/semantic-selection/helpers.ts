/** Shared readings for `tests/e2e/browser/semantic-selection/`. */
import type { Page } from "playwright/test";

/** Wait until an open search paints its active match, and `matches` ranges in all. */
export async function searchMarked(page: Page, matches = 1): Promise<void> {
  const handle = await page.waitForFunction(
    (least) =>
      (CSS.highlights.get("lf-search-active")?.size ?? 0) > 0 &&
      (CSS.highlights.get("lf-search-match")?.size ?? 0) >= least,
    matches,
  );
  await handle.dispose();
}
