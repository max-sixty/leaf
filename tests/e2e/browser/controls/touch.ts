/** A finger's gestures, sent through Chromium's DevTools protocol. */
import type { Page } from "playwright/test";
import { dispatchTouch, openDevtools } from "../../harness/actions.ts";

/** A finger dragging the page, which the browser takes for a scroll and cancels. */
export async function swipe(
  page: Page,
  start: readonly [number, number],
  end: readonly [number, number],
): Promise<void> {
  // By the times its touches carry, the finger rests a second before lifting so the
  // page stops where the finger left it however fast the runner sends the events.
  const cdp = await openDevtools(page);
  const began = Date.now() / 1000;
  try {
    await dispatchTouch(cdp, "touchStart", [start], began);
    for (let step = 1; step <= 8; step += 1) {
      const at: readonly [number, number] = [
        start[0] + ((end[0] - start[0]) * step) / 8,
        start[1] + ((end[1] - start[1]) * step) / 8,
      ];
      await dispatchTouch(cdp, "touchMove", [at], began + step / 50);
    }
    await dispatchTouch(cdp, "touchEnd", [], began + 1.2);
  } finally {
    await cdp.detach();
  }
}
