/** Shared readings for `tests/e2e/browser/semantic-selection/`. */
import type { Page } from "playwright/test";

export interface Edges {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

export const overlap = (one: Edges, other: Edges): boolean =>
  one.left < other.right &&
  other.left < one.right &&
  one.top < other.bottom &&
  other.top < one.bottom;

export const selectedText = (page: Page): Promise<string> =>
  page.evaluate(() => String(getSelection()));

/** The box of the first element `selector` matches, as the page draws it. */
export const edgesOf = (page: Page, selector: string): Promise<Edges> =>
  page
    .locator(selector)
    .first()
    .evaluate((node) => node.getBoundingClientRect().toJSON() as Edges);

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
