/** Wait until the shift watch has judged every frame painted so far, so the moves it
 *  reports after this are of what the test does next. */
import type { Page } from "playwright/test";

export const shiftsJudged = (page: Page): Promise<void> =>
  page.evaluate(() =>
    (window as Window & { lfShiftsJudged?: () => Promise<void> }).lfShiftsJudged?.(),
  );
