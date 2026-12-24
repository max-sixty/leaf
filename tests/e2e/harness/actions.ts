/** Shared HTTP event admission, panel navigation, and CDP touch helpers for
 *  Playwright browser specs. */
import {
  type CDPSession,
  expect,
  type Locator,
  type Page,
  test,
} from "playwright/test";
import type * as ThreadsInPanel from "../../../dev/leaf_dev/in_page/threads_in_panel.ts";
import type * as ThreadReading from "../../in_page/thread_reading.ts";
import { inPage } from "./in-page.ts";
import { panelSettled, panelTab, panelView, scrollSettled } from "./waits.ts";

const PANEL = ".lf-floating-panel";

export const PANEL_THREAD = panelView("thread");

const threadReading = inPage<typeof ThreadReading>("tests/in_page/thread_reading.js");
const threadsInPanel = inPage<typeof ThreadsInPanel>(
  "dev/leaf_dev/in_page/threads_in_panel.js",
);

export interface AdmittedEvent {
  readonly id: string;
  readonly kind: string;
  readonly [key: string]: unknown;
}

/** Admit a user event through the served page's `/api/event` endpoint without going
 *  through browser page routes or the traffic watcher. */
export async function postUserEvent(
  baseUrl: string,
  event: Readonly<Record<string, unknown>>,
): Promise<AdmittedEvent> {
  const parsed = new URL(baseUrl);
  const endpoint = new URL("/api/event", parsed.origin);
  const token = parsed.searchParams.get("t");
  if (token !== null) endpoint.searchParams.set("t", token);
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(event),
  });
  const body = (await response.json()) as {
    ok?: boolean;
    error?: string;
    event?: AdmittedEvent;
  };
  if (!response.ok || !body.ok || !body.event) {
    throw new Error(
      `POST /api/event failed (${response.status}): ${body.error ?? JSON.stringify(body)}`,
    );
  }
  return body.event;
}

/** The editor standing in the floating panel's field (page comment or thread reply). */
export function panelField(page: Page): Locator {
  return page.locator(".lf-fp-field leaf-text");
}

/** The anchored selection-comment editor inside the floating panel's field. */
export function selectionField(page: Page): Locator {
  return page.locator(
    '.lf-fp-field leaf-text[name="comment"][data-lf-says="selection"]',
  );
}

/** Replace a text field's value the way typing would, supporting `leaf-text`'s
 *  closed shadow root in both Chromium and Firefox. */
export async function writeField(box: Locator, text: string): Promise<void> {
  await expect(box).toBeVisible();
  await box.focus();
  await box.evaluate((el) => {
    (el as HTMLInputElement & { select(): void }).select();
  });
  // Firefox's driver inserts words as an IME composition, and the field commits a
  // replacement in two steps, so clear any standing value before inserting text.
  const isFirefox = box.page().context().browser()?.browserType().name() === "firefox";
  const hasValue = await box.evaluate((el) => Boolean((el as HTMLInputElement).value));
  if ((!text || isFirefox) && hasValue) {
    await box.page().keyboard.press("Delete");
  }
  if (text) {
    await box.page().keyboard.insertText(text);
  }
}

export async function openThreads(page: Page): Promise<void> {
  const host = page.locator(PANEL);
  if ((await host.getAttribute("data-lf-open")) === "threads") return;
  const back = page.getByRole("button", { name: "Back to Threads" });
  if ((await back.count()) > 0) {
    await back.click();
  } else {
    const tab = await panelTab(page, "Threads");
    if ((await host.getAttribute("data-lf-open")) !== "threads") {
      await tab.click();
    }
  }
  await page.locator(panelView("threads")).waitFor();
  await panelSettled(page, true, "threads");
}

export async function openQuestions(page: Page): Promise<void> {
  const tab = await panelTab(page, "Questions");
  const host = page.locator(PANEL);
  if (
    (await host.getAttribute("data-lf-open")) !== "work-list" ||
    (await tab.getAttribute("aria-pressed")) !== "true"
  ) {
    await tab.click();
  }
  await page.locator(panelView("work-list")).waitFor();
  await panelSettled(page, true, "work-list");
}

/** Open `threadId` in the floating panel as a reader finds it through Threads, and
 *  return its settled view. */
export async function openPanelThread(page: Page, threadId: string): Promise<Locator> {
  const view = page.locator(`${PANEL_THREAD}[data-lf-thread="${threadId}"]`);
  if ((await view.count()) > 0) return view;

  let rowInfo: { key: string; resolved: boolean; anchored: boolean } | null = null;
  await expect
    .poll(
      async () => {
        rowInfo = await threadReading.call("threadRow", page, threadId);
        return rowInfo !== null;
      },
      { message: `the page holds no thread ${threadId}` },
    )
    .toBe(true);
  const { key, resolved, anchored } = rowInfo!;
  if (anchored) {
    await threadsInPanel.call("choose", page);
  }
  await openThreads(page);
  const row = page.locator(`.lf-fp-thread[data-lf-key="${key}"]`);
  if (resolved && (await row.count()) === 0) {
    const heading = page.locator(`${panelView("threads")} .lf-fp-settled`);
    if ((await heading.getAttribute("aria-expanded")) !== "true") {
      await heading.click();
    }
    await panelSettled(page, true, "threads");
  }
  await row.click();
  await expect(view).toBeVisible();
  await panelSettled(page, true, "thread");
  await scrollSettled(page);
  return view;
}

/** Center coordinates of `locator`'s current bounding box. */
export async function centre(locator: Locator): Promise<readonly [number, number]> {
  const box = await locator.boundingBox();
  if (!box) throw new Error("locator has no bounding box");
  return [box.x + box.width / 2, box.y + box.height / 2];
}

/** Open a Chromium DevTools session on `page`, skipping on non-Chromium engines so
 *  earlier engine-independent assertions still run on Firefox. */
export async function openDevtools(page: Page): Promise<CDPSession> {
  test.skip(
    page.context().browser()?.browserType().name() !== "chromium",
    "reads Chromium's DevTools protocol",
  );
  return page.context().newCDPSession(page);
}

/** Dispatch one real Chromium CDP touch event with zero or more touch points. */
export async function dispatchTouch(
  cdp: CDPSession,
  type: "touchStart" | "touchMove" | "touchEnd",
  points: readonly (readonly [number, number])[],
  timestamp?: number,
): Promise<void> {
  await cdp.send("Input.dispatchTouchEvent", {
    type,
    touchPoints: points.map(([x, y]) => ({ x, y })),
    ...(timestamp !== undefined ? { timestamp } : {}),
  });
}
