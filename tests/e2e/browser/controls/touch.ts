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

/** A finger that can hold, made of the mouse: a touch Chromium is sent
 *  (`Input.dispatchTouchEvent`) never becomes a long press. Chromium never says it has
 *  handled what this one does, so a test waits for what comes of it. */
export async function holdingFinger(page: Page) {
  const cdp = await openDevtools(page);
  await cdp.send("Emulation.setEmitTouchEventsForMouse", {
    enabled: true,
    configuration: "mobile",
  });
  const send =
    (type: "mousePressed" | "mouseMoved" | "mouseReleased") =>
    ([x, y]: readonly [number, number]): void => {
      const button = "left" as const;
      cdp
        .send("Input.dispatchMouseEvent", {
          type,
          x,
          y,
          button,
          buttons: 1,
          clickCount: 1,
        })
        .catch(() => {});
    };
  return {
    press: send("mousePressed"),
    move: send("mouseMoved"),
    lift: send("mouseReleased"),
    /** Gives the page its mouse back. */
    leave: async () => {
      await cdp.send("Emulation.setEmitTouchEventsForMouse", { enabled: false });
      await cdp.detach();
    },
  };
}
