/** Scroll settling and the floating panel's selectors and opening, shared by these specs
 *  and `leaf-dev` (`dev/ts/lib/browser.ts`). Imports no `playwright/test` value, so a
 *  tool that runs no test can load it. */
import type { Locator, Page } from "playwright/test";
import { rendered, SERVED_TIMEOUT_MS } from "../../../server/render/readiness.ts";

const SCROLL_STILL_FRAMES = 3;
export const PANEL_ICON = ".lf-fp-icon";
export const PANEL = ".lf-floating-panel";

export const panelView = (name: string): string =>
  `.lf-fp-view[data-lf-route="${name}"]`;

export const panelTabButton = (page: Page, name: string): Locator =>
  page.locator(".lf-fp-controls .lf-fp-filters button", { hasText: name });

/** Open a line of the work lists that stands folded, and return it. */
export async function openLine(line: Locator): Promise<Locator> {
  const row = line.locator(":scope > .lf-row");
  if ((await row.getAttribute("aria-expanded")) === "false") await row.click();
  return line;
}

interface ScrollWindow extends Window {
  __lfScrollStill?: { at: number; frames: number };
}

export async function scrollSettled(
  page: Page,
  scroller: string | null = null,
  axis: "x" | "y" = "y",
): Promise<void> {
  await page.evaluate(() => {
    delete (window as ScrollWindow).__lfScrollStill;
  });
  try {
    const handle = await page.waitForFunction(
      ([selector, dir, frames]: [string | null, "x" | "y", number]) => {
        const box = selector
          ? document.querySelector(selector)
          : document.scrollingElement;
        if (!box) return false;
        const at = dir === "x" ? box.scrollLeft : box.scrollTop;
        const win = window as ScrollWindow;
        const held = win.__lfScrollStill;
        win.__lfScrollStill =
          held && held.at === at ? { at, frames: held.frames + 1 } : { at, frames: 0 };
        return win.__lfScrollStill.frames >= frames;
      },
      [scroller, axis, SCROLL_STILL_FRAMES] as [string | null, "x" | "y", number],
      { timeout: SERVED_TIMEOUT_MS },
    );
    await handle.dispose();
  } catch (cause) {
    const held = await page
      .evaluate(() => (window as ScrollWindow).__lfScrollStill ?? null)
      .catch(() => null);
    throw new Error(
      `${scroller ?? "the document"} never held one position for ${SCROLL_STILL_FRAMES} frames: gave up on ${JSON.stringify(held)}`,
      { cause },
    );
  }
}

type Press = (control: Locator) => Promise<void>;
const click: Press = (control) => control.click();

/** Open the floating panel on a view that shows its tabs, if none stands. */
export async function openPanel(page: Page, press: Press = click): Promise<void> {
  await rendered(page, { facts: ["updatesSettled"] });
  const host = page.locator(PANEL);
  const open = await host.getAttribute("data-lf-open");
  if (open === "menu" || open === "work-list" || open === "threads") return;
  const icon = page.locator(PANEL_ICON);
  await press(icon);
  if ((await host.getAttribute("data-lf-open")) === null) await press(icon);
}

/** Open the Leaf menu from whatever the panel shows and return the menu's view. */
export async function openMenu(page: Page, press: Press = click): Promise<Locator> {
  const menu = page.locator(panelView("menu"));
  if ((await page.locator(PANEL).getAttribute("data-lf-open")) !== "menu") {
    const back = page
      .locator(".lf-fp-head")
      .getByRole("button", { name: "Back to Menu", exact: true });
    if ((await back.count()) > 0) {
      await press(back);
    } else {
      await openPanel(page, press);
      await press(panelTabButton(page, "Menu"));
    }
  }
  await menu.waitFor();
  return menu;
}
